"""Signup, login, refresh and revocation."""

from __future__ import annotations

import logging
import secrets
import time
from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import passwords, tokens
from app.models import Role, Session as SessionRow, User, Workspace, WorkspaceMember, utcnow
from app.schemas.auth import LoginRequest, SignupRequest
from app.services.page_service import create_welcome_page, slugify

logger = logging.getLogger(__name__)


def normalise_email(email: str) -> str:
    """Lowercase and trim.

    Case-insensitive uniqueness lives on a dedicated column; without it
    "Alex@example.com" and "alex@example.com" are two accounts, which is an
    account-takeover vector rather than a cosmetic issue.
    """
    return email.strip().lower()


def get_user_by_email(db: Session, email: str) -> User | None:
    return db.execute(
        select(User).where(
            User.email_normalised == normalise_email(email), User.deleted_at.is_(None)
        )
    ).scalar_one_or_none()


def unique_slug(db: Session, name: str) -> str:
    """A workspace slug nobody is using yet."""
    base = slugify(name)
    candidate = base
    for _ in range(5):
        taken = db.execute(
            select(Workspace.id).where(Workspace.slug == candidate)
        ).scalar_one_or_none()
        if taken is None:
            return candidate
        candidate = f"{base}-{secrets.token_hex(3)}"
    return f"{base}-{secrets.token_hex(6)}"


def create_user(db: Session, request: SignupRequest) -> tuple[User, Workspace]:
    """Register an account and its first workspace.

    The workspace is created here rather than on first use so a new account
    lands somewhere it can immediately write.
    """
    if get_user_by_email(db, request.email) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email already exists.",
        )

    user = User(
        email=request.email.strip(),
        email_normalised=normalise_email(request.email),
        password_hash=passwords.hash_password(request.password),
        display_name=request.display_name.strip(),
    )
    db.add(user)
    db.flush()  # assigns user.id for the membership below

    workspace = Workspace(
        name=request.workspace_name.strip(),
        slug=unique_slug(db, request.workspace_name),
        created_by=user.id,
    )
    db.add(workspace)
    db.flush()

    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=Role.OWNER))

    try:
        db.flush()
    except IntegrityError as exc:
        # Two signups for the same address racing past the check above. The
        # unique index is the real guard; this turns it into a clean 409.
        db.rollback()
        logger.info("Signup lost a race on a unique constraint: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email already exists.",
        ) from exc

    create_welcome_page(db, workspace, user)
    return user, workspace


def authenticate(db: Session, request: LoginRequest) -> User:
    """Verify credentials, or raise a deliberately vague 401.

    Two details that matter:

    * The error never distinguishes "no such account" from "wrong password".
      Doing so turns the login form into an account-enumeration oracle.
    * When the account does not exist, a hash is still computed against a dummy
      value. Otherwise a missing account returns in microseconds and a real one
      takes ~60 ms, which leaks the same information through timing.
    """
    user = get_user_by_email(db, request.email)

    if user is None:
        passwords.verify_password(request.password, _DUMMY_HASH)
        raise _invalid_credentials()

    if not passwords.verify_password(request.password, user.password_hash):
        raise _invalid_credentials()

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="This account has been disabled."
        )

    # Transparently strengthen an old hash while the plaintext is in hand.
    if passwords.needs_rehash(user.password_hash):
        user.password_hash = passwords.hash_password(request.password)
        logger.info("Upgraded password hash parameters for user %s", user.id)

    user.last_seen_at = utcnow()
    return user


def _invalid_credentials() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Incorrect email or password.",
        headers={"WWW-Authenticate": "Bearer"},
    )


# Computed once at import: a real hash to compare against when the account does
# not exist, so the timing of a failed login does not reveal whether the
# address is registered.
_DUMMY_HASH = passwords.hash_password("not-a-real-password-" + secrets.token_hex(8))


def issue_tokens(
    db: Session, user: User, *, user_agent: str | None = None, ip_address: str | None = None
) -> tuple[str, str, datetime]:
    """Mint an access/refresh pair and record the refresh token's id."""
    access_token, expires_at = tokens.create_access_token(user.id)
    refresh_token, jti, refresh_expires = tokens.create_refresh_token(user.id)

    db.add(
        SessionRow(
            user_id=user.id,
            token_id=jti,
            expires_at=refresh_expires,
            user_agent=(user_agent or "")[:400] or None,
            ip_address=(ip_address or "")[:45] or None,
        )
    )
    return access_token, refresh_token, expires_at


def rotate_refresh_token(
    db: Session, refresh_token: str, *, user_agent: str | None = None, ip_address: str | None = None
) -> tuple[User, str, str, datetime]:
    """Exchange a refresh token for a new pair, invalidating the old one.

    Rotation is what limits the damage of a stolen refresh token: the thief and
    the real user cannot both keep using it, so one of them is cut off and the
    theft becomes visible rather than silent and indefinite.
    """
    try:
        payload = tokens.decode_token(refresh_token, expected_type="refresh")
    except tokens.TokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token."
        ) from exc

    session_row = db.execute(
        select(SessionRow).where(SessionRow.token_id == payload.jti)
    ).scalar_one_or_none()

    if session_row is None or not session_row.is_active:
        # A revoked token being presented again means it was replayed. Cut every
        # session for that user rather than only refusing this one.
        if session_row is not None:
            logger.warning(
                "Refresh token replay for user %s; revoking all sessions.", session_row.user_id
            )
            revoke_all_sessions(db, session_row.user_id)
            # Commit *before* raising. The router's commit is never reached on
            # an exception and get_db rolls the transaction back, so without
            # this the revocation is silently discarded and the attacker keeps
            # every session — the defence would log success and do nothing.
            db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="This session is no longer valid."
        )

    user = db.execute(
        select(User).where(User.id == payload.user_id, User.deleted_at.is_(None))
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="This session is no longer valid."
        )

    session_row.revoked_at = utcnow()
    access_token, new_refresh, expires_at = issue_tokens(
        db, user, user_agent=user_agent, ip_address=ip_address
    )
    return user, access_token, new_refresh, expires_at


def revoke_refresh_token(db: Session, refresh_token: str) -> bool:
    """Sign out one session. Returns whether anything was revoked."""
    try:
        payload = tokens.decode_token(refresh_token, expected_type="refresh")
    except tokens.TokenError:
        # An expired or malformed token is already unusable; logout succeeds.
        return False

    result = db.execute(
        update(SessionRow)
        .where(SessionRow.token_id == payload.jti, SessionRow.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    return bool(result.rowcount)


def revoke_all_sessions(db: Session, user_id: str) -> int:
    """Sign out everywhere — after a password change, or on a detected replay."""
    result = db.execute(
        update(SessionRow)
        .where(SessionRow.user_id == user_id, SessionRow.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    return int(result.rowcount or 0)


def purge_expired_sessions(db: Session) -> int:
    """Drop session rows whose refresh token expired. Housekeeping."""
    result = db.execute(
        SessionRow.__table__.delete().where(SessionRow.expires_at < utcnow())
    )
    return int(result.rowcount or 0)
