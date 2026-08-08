"""Workspace and membership endpoints."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response, status

from app.core.permissions import not_found, require_owner
from app.deps import CurrentUser, DbSession, WorkspaceDep
from app.models import WorkspaceMember
from app.schemas.common import ErrorResponse
from app.schemas.workspace import (
    MemberInviteRequest,
    MemberResponse,
    MemberRoleUpdateRequest,
    WorkspaceCreateRequest,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)
from app.services import workspace_service
from app.models import utcnow

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/workspaces",
    tags=["workspaces"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse},
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
    },
)


@router.get("", response_model=list[WorkspaceResponse], summary="Your workspaces")
def list_workspaces(user: CurrentUser, db: DbSession) -> list[WorkspaceResponse]:
    return [
        WorkspaceResponse(
            id=workspace.id,
            name=workspace.name,
            slug=workspace.slug,
            icon=workspace.icon,
            created_at=workspace.created_at,
            role=role,
        )
        for workspace, role in workspace_service.list_for_user(db, user)
    ]


@router.post(
    "",
    response_model=WorkspaceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a workspace",
)
def create_workspace(
    payload: WorkspaceCreateRequest, user: CurrentUser, db: DbSession
) -> WorkspaceResponse:
    from app.models import Role

    workspace = workspace_service.create_workspace(db, user, payload)
    db.commit()
    db.refresh(workspace)
    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        slug=workspace.slug,
        icon=workspace.icon,
        created_at=workspace.created_at,
        role=Role.OWNER,
    )


@router.get("/{workspace_id}", response_model=WorkspaceResponse, summary="One workspace")
def get_workspace(context: WorkspaceDep) -> WorkspaceResponse:
    return WorkspaceResponse(
        id=context.workspace.id,
        name=context.workspace.name,
        slug=context.workspace.slug,
        icon=context.workspace.icon,
        created_at=context.workspace.created_at,
        role=context.role,
    )


@router.patch(
    "/{workspace_id}",
    response_model=WorkspaceResponse,
    summary="Rename or re-icon a workspace",
)
def update_workspace(
    payload: WorkspaceUpdateRequest, context: WorkspaceDep, db: DbSession
) -> WorkspaceResponse:
    require_owner(context.role, "rename this workspace")

    if payload.name is not None:
        context.workspace.name = payload.name
    if payload.icon is not None:
        context.workspace.icon = payload.icon
    db.commit()
    db.refresh(context.workspace)

    return WorkspaceResponse(
        id=context.workspace.id,
        name=context.workspace.name,
        slug=context.workspace.slug,
        icon=context.workspace.icon,
        created_at=context.workspace.created_at,
        role=context.role,
    )


@router.delete(
    "/{workspace_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a workspace",
    description="Soft delete — the rows survive so an operator can restore them.",
)
def delete_workspace(context: WorkspaceDep, db: DbSession) -> Response:
    require_owner(context.role, "delete this workspace")
    context.workspace.deleted_at = utcnow()
    db.commit()
    logger.info("Workspace %s soft-deleted by %s", context.workspace.id, context.user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ── members ──────────────────────────────────────────────────────────────────


@router.get(
    "/{workspace_id}/members",
    response_model=list[MemberResponse],
    summary="Workspace members",
)
def list_members(context: WorkspaceDep, db: DbSession) -> list[MemberResponse]:
    return [
        MemberResponse.model_validate(member)
        for member in workspace_service.list_members(db, context.workspace_id)
    ]


@router.post(
    "/{workspace_id}/members",
    response_model=MemberResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a member",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
def add_member(
    payload: MemberInviteRequest, context: WorkspaceDep, db: DbSession
) -> MemberResponse:
    member = workspace_service.add_member(db, context.workspace, context.role, payload)
    db.commit()
    db.refresh(member)
    logger.info(
        "User %s added to workspace %s as %s", member.user_id, context.workspace_id, member.role.value
    )
    return MemberResponse.model_validate(member)


def _load_member(db: DbSession, workspace_id: str, member_id: str) -> WorkspaceMember:
    from sqlalchemy import select

    member = db.execute(
        select(WorkspaceMember).where(
            WorkspaceMember.id == member_id, WorkspaceMember.workspace_id == workspace_id
        )
    ).scalar_one_or_none()
    if member is None:
        raise not_found("Member")
    return member


@router.patch(
    "/{workspace_id}/members/{member_id}",
    response_model=MemberResponse,
    summary="Change a member's role",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
def change_member_role(
    payload: MemberRoleUpdateRequest,
    context: WorkspaceDep,
    db: DbSession,
    member_id: Annotated[str, Path(max_length=36)],
) -> MemberResponse:
    member = _load_member(db, context.workspace_id, member_id)
    workspace_service.change_role(db, context.workspace, context.member, member, payload.role)
    db.commit()
    db.refresh(member)
    return MemberResponse.model_validate(member)


@router.delete(
    "/{workspace_id}/members/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a member (or leave)",
)
def remove_member(
    context: WorkspaceDep,
    db: DbSession,
    member_id: Annotated[str, Path(max_length=36)],
) -> Response:
    member = _load_member(db, context.workspace_id, member_id)
    workspace_service.remove_member(db, context.workspace, context.member, member)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
