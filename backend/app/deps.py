"""Shared FastAPI dependencies.

The authentication and tenancy chain lives here so a router declares what it
needs rather than re-deriving it:

    current_user  ->  workspace_context  ->  page_context

Each step narrows access and each one can only be satisfied by passing the
previous. A handler that asks for ``PageContext`` cannot be reached without a
valid token, a membership in that page's workspace, and a live page.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Path, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import tokens
from app.core.permissions import not_found
from app.database import get_db
from app.models import Page, Role, User, Workspace, WorkspaceMember
from app.services import workspace_service

logger = logging.getLogger(__name__)

# auto_error=False so a missing header produces this module's error envelope
# rather than FastAPI's differently-shaped default.
_bearer = HTTPBearer(auto_error=False, description="Bearer <access token>")

DbSession = Annotated[Session, Depends(get_db)]


def _unauthorised(message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=message,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)] = None,
) -> User:
    """Resolve the bearer token to a live, active account.

    The failure message is intentionally uniform. Distinguishing "expired" from
    "malformed" from "no such user" tells an attacker which of their guesses
    was closest.
    """
    if credentials is None or not credentials.credentials:
        raise _unauthorised("Not authenticated.")

    try:
        payload = tokens.decode_token(credentials.credentials, expected_type="access")
    except tokens.TokenError as exc:
        logger.debug("Rejected an access token: %s", exc)
        raise _unauthorised("Invalid or expired token.") from exc

    user = db.execute(
        select(User).where(User.id == payload.user_id, User.deleted_at.is_(None))
    ).scalar_one_or_none()

    if user is None or not user.is_active:
        # The token verified, but the account is gone or disabled. Same message
        # as every other auth failure.
        raise _unauthorised("Invalid or expired token.")

    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@dataclass(frozen=True, slots=True)
class WorkspaceContext:
    """A workspace the caller is provably a member of, plus their role."""

    workspace: Workspace
    member: WorkspaceMember
    user: User

    @property
    def role(self) -> Role:
        return self.member.role

    @property
    def workspace_id(self) -> str:
        return self.workspace.id


def get_workspace_context(
    db: DbSession,
    user: CurrentUser,
    workspace_id: Annotated[str, Path(max_length=36)],
) -> WorkspaceContext:
    """Load a workspace, or 404.

    Non-membership returns 404 rather than 403 on purpose: a 403 confirms the
    workspace exists, which is enough to enumerate other tenants.
    """
    member = workspace_service.get_membership(db, workspace_id, user.id)
    if member is None:
        raise not_found("Workspace")
    return WorkspaceContext(workspace=member.workspace, member=member, user=user)


WorkspaceDep = Annotated[WorkspaceContext, Depends(get_workspace_context)]


@dataclass(frozen=True, slots=True)
class PageContext:
    """A live page inside a workspace the caller belongs to."""

    page: Page
    workspace: Workspace
    member: WorkspaceMember
    user: User

    @property
    def role(self) -> Role:
        return self.member.role


def get_page_context(
    db: DbSession,
    user: CurrentUser,
    page_id: Annotated[str, Path(max_length=36)],
) -> PageContext:
    """Resolve a page id to a page the caller may see.

    Note the order: the page is loaded first to find its workspace, then
    membership is checked. Both a missing page and a page in someone else's
    workspace produce the same 404.
    """
    page = db.execute(
        select(Page).where(Page.id == page_id, Page.deleted_at.is_(None))
    ).scalar_one_or_none()
    if page is None:
        raise not_found("Page")

    member = workspace_service.get_membership(db, page.workspace_id, user.id)
    if member is None:
        raise not_found("Page")

    return PageContext(page=page, workspace=member.workspace, member=member, user=user)


PageDep = Annotated[PageContext, Depends(get_page_context)]


def client_ip(request: Request) -> str | None:
    """The caller's address.

    ``x-forwarded-for`` is a chain and the original client is the **first**
    entry; taking the last gives you the proxy's own address, which makes every
    request look like it came from one machine.
    """
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:45]
    return request.client.host if request.client else None


def user_agent(request: Request) -> str | None:
    return request.headers.get("user-agent", "")[:400] or None
