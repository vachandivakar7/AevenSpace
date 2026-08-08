"""Page endpoints — the sidebar, documents, and the trash."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.core.permissions import require_can_edit
from app.deps import DbSession, PageDep, WorkspaceDep
from app.models import Page, utcnow
from app.realtime import publish
from app.schemas.block import BlockResponse
from app.schemas.common import ErrorResponse
from app.schemas.page import (
    PageCreateRequest,
    PageDeleteResponse,
    PageDetail,
    PageMoveRequest,
    PageNode,
    PageSummary,
    PageUpdateRequest,
)
from app.services import block_service, page_service

logger = logging.getLogger(__name__)

router = APIRouter(
    tags=["pages"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse},
        status.HTTP_404_NOT_FOUND: {"model": ErrorResponse},
    },
)


def _to_node(entry: tuple[Page, list]) -> PageNode:
    page, children = entry
    node = PageNode.model_validate(page)
    node.children = [_to_node(child) for child in children]
    return node


def _to_block_response(block) -> BlockResponse:
    """Convert a block and its assembled children into the response tree."""
    response = BlockResponse.model_validate(block)
    response.children = [_to_block_response(child) for child in getattr(block, "children", [])]
    return response


# ── workspace-scoped ─────────────────────────────────────────────────────────


@router.get(
    "/workspaces/{workspace_id}/pages",
    response_model=list[PageNode],
    summary="The sidebar tree",
    description="Every page in the workspace, nested. One query, assembled in memory.",
)
def list_pages(
    context: WorkspaceDep,
    db: DbSession,
    include_archived: Annotated[bool, Query()] = False,
) -> list[PageNode]:
    pages = page_service.list_pages(db, context.workspace_id, include_archived=include_archived)
    return [_to_node(entry) for entry in page_service.build_page_tree(pages)]


@router.post(
    "/workspaces/{workspace_id}/pages",
    response_model=PageSummary,
    status_code=status.HTTP_201_CREATED,
    summary="Create a page",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
def create_page(
    payload: PageCreateRequest, context: WorkspaceDep, db: DbSession
) -> PageSummary:
    require_can_edit(context.role, "create pages")
    page = page_service.create_page(db, context.workspace, context.user, payload)
    db.commit()
    db.refresh(page)
    logger.info("Page %s created in workspace %s", page.id, context.workspace_id)
    return PageSummary.model_validate(page)


@router.get(
    "/workspaces/{workspace_id}/trash",
    response_model=list[PageSummary],
    summary="Trashed pages",
)
def list_trash(context: WorkspaceDep, db: DbSession) -> list[PageSummary]:
    from sqlalchemy import select

    pages = db.execute(
        select(Page)
        .where(Page.workspace_id == context.workspace_id, Page.deleted_at.is_not(None))
        .order_by(Page.deleted_at.desc())
        .limit(200)
    ).scalars().all()
    return [PageSummary.model_validate(page) for page in pages]


# ── page-scoped ──────────────────────────────────────────────────────────────


@router.get(
    "/pages/{page_id}",
    response_model=PageDetail,
    summary="A page and its whole block tree",
    description="One request loads a document: the page row plus every live block, nested.",
)
def get_page(context: PageDep, db: DbSession) -> PageDetail:
    detail = PageDetail.model_validate(context.page)
    roots = block_service.load_page_tree(db, context.page.id)
    detail.blocks = [_to_block_response(block) for block in roots]
    return detail


@router.patch(
    "/pages/{page_id}",
    response_model=PageSummary,
    summary="Update a page's title, icon, cover or archive state",
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse}},
)
async def update_page(
    payload: PageUpdateRequest, context: PageDep, db: DbSession
) -> PageSummary:
    require_can_edit(context.role, "edit pages")
    page = page_service.update_page(db, context.page, context.user, payload)
    db.commit()
    db.refresh(page)

    await publish(
        "page.updated",
        page_id=page.id,
        actor_id=context.user.id,
        extra={"title": page.title, "icon": page.icon, "version": page.version},
    )
    return PageSummary.model_validate(page)


@router.post(
    "/pages/{page_id}/move",
    response_model=PageSummary,
    summary="Move a page in the sidebar",
)
def move_page(payload: PageMoveRequest, context: PageDep, db: DbSession) -> PageSummary:
    require_can_edit(context.role, "move pages")
    page = page_service.move_page(db, context.page, context.user, payload)
    db.commit()
    db.refresh(page)
    return PageSummary.model_validate(page)


@router.delete(
    "/pages/{page_id}",
    response_model=PageDeleteResponse,
    summary="Move a page to the trash",
    description=(
        "Reversible by default — subpages go with it. Pass `permanent=true` to "
        "destroy it, which an owner or admin may do and which cannot be undone."
    ),
)
def delete_page(
    context: PageDep,
    db: DbSession,
    permanent: Annotated[bool, Query()] = False,
) -> PageDeleteResponse:
    require_can_edit(context.role, "delete pages")

    if permanent:
        from app.models import Role
        from app.core.permissions import require_role

        require_role(context.role, Role.ADMIN, "permanently delete pages")
        pages, blocks = page_service.purge_page(db, context.page)
    else:
        pages, blocks = page_service.trash_page(db, context.page, context.user)

    db.commit()
    logger.info(
        "Page %s %s by %s (%d pages, %d blocks)",
        context.page.id,
        "purged" if permanent else "trashed",
        context.user.id,
        pages,
        blocks,
    )
    return PageDeleteResponse(
        id=context.page.id, permanent=permanent, affected_pages=pages, affected_blocks=blocks
    )


@router.post(
    "/workspaces/{workspace_id}/trash/{page_id}/restore",
    response_model=PageSummary,
    summary="Restore a trashed page",
    description="Brings the page and its subpages back out of the trash.",
)
def restore_page(
    context: WorkspaceDep,
    db: DbSession,
    page_id: Annotated[str, Path(max_length=36)],
) -> PageSummary:
    """Lives under the workspace, not under ``/pages/{id}``, because ``PageDep``
    only resolves *live* pages — a trashed one would 404 before reaching here."""
    from sqlalchemy import select

    require_can_edit(context.role, "restore pages")
    page = db.execute(
        select(Page).where(
            Page.id == page_id,
            Page.workspace_id == context.workspace_id,
            Page.deleted_at.is_not(None),
        )
    ).scalar_one_or_none()

    if page is None:
        from app.core.permissions import not_found

        raise not_found("Trashed page")

    page_service.restore_page(db, page, context.user)
    db.commit()
    db.refresh(page)
    return PageSummary.model_validate(page)
