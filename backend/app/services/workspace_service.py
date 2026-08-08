"""Workspace and membership operations."""

from __future__ import annotations

import logging

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.permissions import require_can_assign_role, require_can_manage_members
from app.models import Role, User, Workspace, WorkspaceMember
from app.schemas.workspace import MemberInviteRequest, WorkspaceCreateRequest
from app.services.auth_service import get_user_by_email, unique_slug

logger = logging.getLogger(__name__)


def list_for_user(db: Session, user: User) -> list[tuple[Workspace, Role]]:
    """Every workspace this user belongs to, with their role in each."""
    rows = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id, Workspace.deleted_at.is_(None))
        .order_by(Workspace.created_at)
    ).all()
    return [(workspace, role) for workspace, role in rows]


def get_membership(db: Session, workspace_id: str, user_id: str) -> WorkspaceMember | None:
    return db.execute(
        select(WorkspaceMember)
        .join(Workspace, Workspace.id == WorkspaceMember.workspace_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
            Workspace.deleted_at.is_(None),
        )
    ).scalar_one_or_none()


def create_workspace(db: Session, user: User, request: WorkspaceCreateRequest) -> Workspace:
    """Create a workspace with the caller as its owner."""
    workspace = Workspace(
        name=request.name.strip(),
        slug=unique_slug(db, request.name),
        icon=request.icon,
        created_by=user.id,
    )
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=Role.OWNER))
    return workspace


def list_members(db: Session, workspace_id: str) -> list[WorkspaceMember]:
    return list(
        db.execute(
            select(WorkspaceMember)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(WorkspaceMember.created_at)
        )
        .scalars()
        .all()
    )


def add_member(
    db: Session, workspace: Workspace, actor_role: Role, request: MemberInviteRequest
) -> WorkspaceMember:
    """Add an existing account to a workspace."""
    require_can_manage_members(actor_role)
    require_can_assign_role(actor_role, request.role)

    user = get_user_by_email(db, request.email)
    if user is None:
        # No email delivery in this service, so there is nothing to send an
        # invitation to. Say that plainly rather than pretending it worked.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No account with that email. They need to sign up first.",
        )

    if get_membership(db, workspace.id, user.id) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That person is already a member of this workspace.",
        )

    member = WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=request.role)
    db.add(member)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That person is already a member of this workspace.",
        ) from exc
    return member


def change_role(
    db: Session,
    workspace: Workspace,
    actor: WorkspaceMember,
    member: WorkspaceMember,
    new_role: Role,
) -> WorkspaceMember:
    """Change a member's role, refusing the moves that would strand a workspace."""
    require_can_manage_members(actor.role)
    # Both directions are checked: an admin may not demote an owner (target's
    # current role) and may not create one (target's new role).
    require_can_assign_role(actor.role, member.role)
    require_can_assign_role(actor.role, new_role)

    if member.user_id == actor.user_id and member.role is Role.OWNER:
        _refuse_if_last_owner(db, workspace.id, member)

    if member.role is Role.OWNER and new_role is not Role.OWNER:
        _refuse_if_last_owner(db, workspace.id, member)

    member.role = new_role
    return member


def remove_member(
    db: Session, workspace: Workspace, actor: WorkspaceMember, member: WorkspaceMember
) -> None:
    """Remove someone, or let them remove themselves."""
    leaving_voluntarily = member.user_id == actor.user_id
    if not leaving_voluntarily:
        require_can_manage_members(actor.role)
        require_can_assign_role(actor.role, member.role)

    if member.role is Role.OWNER:
        _refuse_if_last_owner(db, workspace.id, member)

    db.delete(member)


def _refuse_if_last_owner(db: Session, workspace_id: str, member: WorkspaceMember) -> None:
    """A workspace with no owner can never be administered again.

    Nobody could add members, change roles or delete it — the data would be
    stranded. Cheaper to refuse the last step than to build a recovery path.
    """
    owners = db.execute(
        select(WorkspaceMember.id).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.role == Role.OWNER,
        )
    ).scalars().all()

    if len(owners) <= 1 and member.id in owners:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This is the workspace's only owner. Promote someone else to owner first."
            ),
        )
