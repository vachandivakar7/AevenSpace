"""Block endpoints — what the editor calls on every keystroke burst.

Each write commits and then broadcasts to everyone else watching the page. The
order matters: broadcast after commit, never before, or a collaborator can
render a change that then fails to persist.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Path, Response, status

from app.core.permissions import not_found, require_can_edit
from app.deps import DbSession, PageDep, WorkspaceDep
from app.realtime import publish
from app.schemas.block import (
    BlockBatchRequest,
    BlockCreateRequest,
    BlockMoveRequest,
    BlockResponse,
    BlockUpdateRequest,
)
from app.schemas.common import ErrorResponse
from app.services import block_service

logger = logging.getLogger(__name__)

router = APIRouter(
    tags=["blocks"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse},
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
        status.HTTP_409_CONFLICT: {"model": ErrorResponse},
    },
)


def _to_response(block) -> BlockResponse:
    response = BlockResponse.model_validate(block)
    response.children = [_to_response(child) for child in getattr(block, "children", [])]
    return response


@router.get(
    "/pages/{page_id}/blocks",
    response_model=list[BlockResponse],
    summary="A page's block tree",
)
def list_blocks(context: PageDep, db: DbSession) -> list[BlockResponse]:
    return [_to_response(block) for block in block_service.load_page_tree(db, context.page.id)]


@router.post(
    "/pages/{page_id}/blocks",
    response_model=BlockResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a block",
    description=(
        "Position is given as `after_id` — the sibling this block follows, or "
        "null for first. Never an index: indices go stale the moment a "
        "collaborator inserts something."
    ),
)
async def create_block(
    payload: BlockCreateRequest, context: PageDep, db: DbSession
) -> BlockResponse:
    require_can_edit(context.role, "add blocks")
    block = block_service.create_block(db, context.page, context.user, payload)
    db.commit()
    db.refresh(block)

    response = _to_response(block)
    await publish(
        "block.created",
        page_id=context.page.id,
        actor_id=context.user.id,
        block_id=block.id,
        block=response.model_dump(mode="json"),
    )
    return response


@router.post(
    "/pages/{page_id}/blocks/batch",
    response_model=list[BlockResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Apply several block writes atomically",
    description=(
        "One transaction for a burst of edits — pressing Enter splits a "
        "paragraph and creates another, and both should land together or not "
        "at all."
    ),
)
async def batch(
    payload: BlockBatchRequest, context: PageDep, db: DbSession
) -> list[BlockResponse]:
    require_can_edit(context.role, "edit blocks")
    created, removed = block_service.apply_batch(
        db, context.page, context.user, payload.creates, payload.deletes
    )
    db.commit()

    responses = []
    for block in created:
        db.refresh(block)
        responses.append(_to_response(block))

    for response in responses:
        await publish(
            "block.created",
            page_id=context.page.id,
            actor_id=context.user.id,
            block_id=response.id,
            block=response.model_dump(mode="json"),
        )
    for block_id in payload.deletes:
        await publish(
            "block.deleted",
            page_id=context.page.id,
            actor_id=context.user.id,
            block_id=block_id,
        )

    logger.info(
        "Batch on page %s: %d created, %d deleted", context.page.id, len(created), removed
    )
    return responses


@router.patch(
    "/workspaces/{workspace_id}/blocks/{block_id}",
    response_model=BlockResponse,
    summary="Edit a block",
    description=(
        "Send `expected_version` to make the write conditional: if someone else "
        "edited the block since you read it, this returns 409 instead of "
        "overwriting them."
    ),
)
async def update_block(
    payload: BlockUpdateRequest,
    context: WorkspaceDep,
    db: DbSession,
    block_id: Annotated[str, Path(max_length=36)],
) -> BlockResponse:
    require_can_edit(context.role, "edit blocks")
    block = block_service.get_block(db, block_id, context.workspace_id)
    if block is None:
        raise not_found("Block")

    block = block_service.update_block(db, block, context.user, payload)
    db.commit()
    db.refresh(block)

    response = _to_response(block)
    await publish(
        "block.updated",
        page_id=block.page_id,
        actor_id=context.user.id,
        block_id=block.id,
        block=response.model_dump(mode="json"),
    )
    return response


@router.post(
    "/workspaces/{workspace_id}/blocks/{block_id}/move",
    response_model=BlockResponse,
    summary="Move a block",
    description=(
        "Reparent, reorder, or move to another page. The subtree follows. One "
        "row is written unless the page changes."
    ),
)
async def move_block(
    payload: BlockMoveRequest,
    context: WorkspaceDep,
    db: DbSession,
    block_id: Annotated[str, Path(max_length=36)],
) -> BlockResponse:
    require_can_edit(context.role, "move blocks")
    block = block_service.get_block(db, block_id, context.workspace_id)
    if block is None:
        raise not_found("Block")

    origin_page_id = block.page_id
    block = block_service.move_block(db, block, context.user, payload)
    db.commit()
    db.refresh(block)

    response = _to_response(block)
    await publish(
        "block.moved",
        page_id=block.page_id,
        actor_id=context.user.id,
        block_id=block.id,
        block=response.model_dump(mode="json"),
    )
    if origin_page_id != block.page_id:
        # Watchers of the page it left need to drop it from their view.
        await publish(
            "block.deleted",
            page_id=origin_page_id,
            actor_id=context.user.id,
            block_id=block.id,
        )
    return response


@router.delete(
    "/workspaces/{workspace_id}/blocks/{block_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a block and its children",
)
async def delete_block(
    context: WorkspaceDep,
    db: DbSession,
    block_id: Annotated[str, Path(max_length=36)],
) -> Response:
    require_can_edit(context.role, "delete blocks")
    block = block_service.get_block(db, block_id, context.workspace_id)
    if block is None:
        raise not_found("Block")

    page_id = block.page_id
    count = block_service.delete_block(db, block, context.user)
    db.commit()

    await publish(
        "block.deleted", page_id=page_id, actor_id=context.user.id, block_id=block_id
    )
    logger.info("Deleted block %s and %d descendants", block_id, count - 1)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
