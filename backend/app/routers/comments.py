"""Comment endpoints — discussion anchored to a page or a block."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Path, Response, status
from sqlalchemy import select

from app.core.permissions import not_found, require_can_edit
from app.deps import DbSession, PageDep, WorkspaceDep
from app.models import Comment, User, utcnow
from app.schemas.auth import UserResponse
from app.schemas.comment import CommentCreateRequest, CommentResponse, CommentUpdateRequest
from app.schemas.common import ErrorResponse
from app.services import block_service

logger = logging.getLogger(__name__)

router = APIRouter(
    tags=["comments"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse},
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
    },
)


def _with_author(db, comment: Comment) -> CommentResponse:
    response = CommentResponse.model_validate(comment)
    author = db.execute(select(User).where(User.id == comment.created_by)).scalar_one_or_none()
    if author is not None:
        response.author = UserResponse.model_validate(author)
    return response


@router.get(
    "/pages/{page_id}/comments",
    response_model=list[CommentResponse],
    summary="Comments on a page",
)
def list_comments(
    context: PageDep,
    db: DbSession,
    include_resolved: bool = False,
) -> list[CommentResponse]:
    statement = select(Comment).where(
        Comment.page_id == context.page.id, Comment.deleted_at.is_(None)
    )
    if not include_resolved:
        statement = statement.where(Comment.resolved_at.is_(None))

    comments = db.execute(statement.order_by(Comment.created_at)).scalars().all()
    return [_with_author(db, comment) for comment in comments]


@router.post(
    "/pages/{page_id}/comments",
    response_model=CommentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Comment on a page or block",
)
def create_comment(
    payload: CommentCreateRequest, context: PageDep, db: DbSession
) -> CommentResponse:
    require_can_edit(context.role, "comment")

    if payload.block_id is not None:
        block = block_service.get_block(db, payload.block_id, context.workspace.id)
        if block is None or block.page_id != context.page.id:
            raise not_found("Block")

    comment = Comment(
        workspace_id=context.workspace.id,
        page_id=context.page.id,
        block_id=payload.block_id,
        parent_comment_id=payload.parent_comment_id,
        body=payload.body,
        created_by=context.user.id,
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return _with_author(db, comment)


@router.patch(
    "/workspaces/{workspace_id}/comments/{comment_id}",
    response_model=CommentResponse,
    summary="Edit or resolve a comment",
)
def update_comment(
    payload: CommentUpdateRequest,
    context: WorkspaceDep,
    db: DbSession,
    comment_id: Annotated[str, Path(max_length=36)],
) -> CommentResponse:
    comment = db.execute(
        select(Comment).where(
            Comment.id == comment_id,
            Comment.workspace_id == context.workspace_id,
            Comment.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if comment is None:
        raise not_found("Comment")

    # Anyone who can edit may resolve a thread — that is a workflow action.
    # Changing the words is only ever the author's to do.
    if payload.body is not None:
        if comment.created_by != context.user.id:
            from app.core.permissions import forbidden

            raise forbidden("Only the author can edit a comment's text.")
        comment.body = payload.body

    if payload.resolved is not None:
        require_can_edit(context.role, "resolve comments")
        comment.resolved_at = utcnow() if payload.resolved else None

    db.commit()
    db.refresh(comment)
    return _with_author(db, comment)


@router.delete(
    "/workspaces/{workspace_id}/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a comment",
)
def delete_comment(
    context: WorkspaceDep,
    db: DbSession,
    comment_id: Annotated[str, Path(max_length=36)],
) -> Response:
    comment = db.execute(
        select(Comment).where(
            Comment.id == comment_id,
            Comment.workspace_id == context.workspace_id,
            Comment.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if comment is None:
        raise not_found("Comment")

    from app.core.permissions import forbidden
    from app.models import Role
    from app.core.permissions import has_role

    if comment.created_by != context.user.id and not has_role(context.role, Role.ADMIN):
        raise forbidden("Only the author or an admin can delete a comment.")

    comment.deleted_at = utcnow()
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
