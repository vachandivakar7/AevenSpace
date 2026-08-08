"""Authentication endpoints."""

from __future__ import annotations

import logging
import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.config import get_settings
from app.core import passwords
from app.deps import CurrentUser, DbSession, client_ip, user_agent
from app.schemas.auth import (
    LoginRequest,
    PasswordChangeRequest,
    RefreshRequest,
    SignupRequest,
    TokenResponse,
    UserResponse,
    UserUpdateRequest,
)
from app.schemas.common import ErrorResponse
from app.services import auth_service

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/auth",
    tags=["auth"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)


# ── brute-force throttle ─────────────────────────────────────────────────────
# Credential stuffing is the attack these endpoints actually face, and an
# unthrottled login is a free oracle. Per-process, in-memory: it stops a script
# hammering one instance, which is the realistic threat here, and it is honestly
# not a distributed defence — that needs Redis. Same trade as the rate limiter
# in _ratelimit.py, documented for the same reason.

_ATTEMPT_LIMIT = 10
_ATTEMPT_WINDOW_SECONDS = 300
_attempts: dict[str, list[float]] = {}
_MAX_TRACKED = 5_000


def _throttle(key: str) -> None:
    now = time.monotonic()
    cutoff = now - _ATTEMPT_WINDOW_SECONDS

    if len(_attempts) > _MAX_TRACKED:
        # A runaway dict is its own outage. Drop everything stale.
        for tracked in [k for k, v in _attempts.items() if not v or v[-1] < cutoff]:
            _attempts.pop(tracked, None)

    recent = [stamp for stamp in _attempts.get(key, ()) if stamp > cutoff]
    if len(recent) >= _ATTEMPT_LIMIT:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Wait a few minutes and try again.",
            headers={"Retry-After": str(_ATTEMPT_WINDOW_SECONDS)},
        )
    recent.append(now)
    _attempts[key] = recent


def _clear_throttle(key: str) -> None:
    _attempts.pop(key, None)


# ── endpoints ────────────────────────────────────────────────────────────────


@router.post(
    "/signup",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create an account",
    description="Registers a user, creates their first workspace, and returns tokens.",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
def signup(payload: SignupRequest, request: Request, db: DbSession) -> TokenResponse:
    settings = get_settings()
    if not settings.signups_open:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Signups are currently closed."
        )

    _throttle(f"signup:{client_ip(request)}")

    user, workspace = auth_service.create_user(db, payload)
    access_token, refresh_token, expires_at = auth_service.issue_tokens(
        db, user, user_agent=user_agent(request), ip_address=client_ip(request)
    )
    db.commit()

    logger.info("New account %s with workspace %s", user.id, workspace.id)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_at=expires_at,
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Sign in",
    responses={status.HTTP_429_TOO_MANY_REQUESTS: {"model": ErrorResponse}},
)
def login(payload: LoginRequest, request: Request, db: DbSession) -> TokenResponse:
    # Throttle on address *and* account: one key alone lets an attacker spread
    # across accounts from one IP, or across IPs against one account.
    throttle_key = f"login:{client_ip(request)}"
    account_key = f"login-account:{payload.email.lower()}"
    _throttle(throttle_key)
    _throttle(account_key)

    user = auth_service.authenticate(db, payload)
    access_token, refresh_token, expires_at = auth_service.issue_tokens(
        db, user, user_agent=user_agent(request), ip_address=client_ip(request)
    )
    db.commit()

    _clear_throttle(throttle_key)
    _clear_throttle(account_key)

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_at=expires_at,
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Exchange a refresh token for a new pair",
    description=(
        "Rotates the refresh token: the one presented is revoked and a new one "
        "returned. Presenting an already-revoked token revokes every session "
        "for that user, since replay means it leaked."
    ),
)
def refresh(payload: RefreshRequest, request: Request, db: DbSession) -> TokenResponse:
    user, access_token, refresh_token, expires_at = auth_service.rotate_refresh_token(
        db, payload.refresh_token, user_agent=user_agent(request), ip_address=client_ip(request)
    )
    db.commit()
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_at=expires_at,
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Sign out of this session",
)
def logout(payload: RefreshRequest, db: DbSession) -> Response:
    auth_service.revoke_refresh_token(db, payload.refresh_token)
    db.commit()
    # 204 whether or not a session was found: logging out of an already-dead
    # session is a success from the caller's point of view.
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/logout-all",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Sign out everywhere",
)
def logout_all(user: CurrentUser, db: DbSession) -> Response:
    count = auth_service.revoke_all_sessions(db, user.id)
    db.commit()
    logger.info("Revoked %d sessions for user %s", count, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=UserResponse, summary="The signed-in user")
def me(user: CurrentUser) -> UserResponse:
    return UserResponse.model_validate(user)


@router.patch("/me", response_model=UserResponse, summary="Update your profile")
def update_me(payload: UserUpdateRequest, user: CurrentUser, db: DbSession) -> UserResponse:
    if payload.display_name is not None:
        user.display_name = payload.display_name
    if payload.avatar_url is not None:
        user.avatar_url = payload.avatar_url
    db.commit()
    db.refresh(user)
    return UserResponse.model_validate(user)


@router.post(
    "/change-password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Change your password",
    description="Requires the current password and signs out every other session.",
)
def change_password(
    payload: PasswordChangeRequest, user: CurrentUser, db: DbSession
) -> Response:
    if not passwords.verify_password(payload.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Current password is incorrect."
        )

    user.password_hash = passwords.hash_password(payload.new_password)
    # A password change usually means "someone may have my old one". Leaving
    # existing refresh tokens alive would leave the attacker signed in.
    auth_service.revoke_all_sessions(db, user.id)
    db.commit()

    logger.info("Password changed for user %s; all sessions revoked.", user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
