"""Page operations — documents and the sidebar hierarchy."""

from __future__ import annotations

import logging
import re
from typing import Sequence

from fastapi import HTTPException, status
from sqlalchemy import Select, func, select, update
from sqlalchemy.orm import Session

from app.core.ranking import RankError, rank_between
from app.models import Block, BlockType, Page, User, Workspace, utcnow
from app.schemas.block import extract_plain_text, validate_content
from app.schemas.page import PageCreateRequest, PageMoveRequest, PageUpdateRequest
from app.services.block_service import ConflictError

logger = logging.getLogger(__name__)

#: Sidebar nesting limit. Deeper than this and no sidebar can render it usefully.
MAX_PAGE_DEPTH = 16


def _live(statement: Select) -> Select:
    return statement.where(Page.deleted_at.is_(None))


def slugify(name: str) -> str:
    """A URL-safe workspace slug."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug[:60] or "workspace"


# ── reads ────────────────────────────────────────────────────────────────────


def get_page(db: Session, page_id: str, workspace_id: str) -> Page | None:
    """One live page, scoped to its workspace.

    The workspace predicate is what stops a page id from another tenant
    resolving; without it, a leaked id is a readable document.
    """
    return db.execute(
        _live(select(Page).where(Page.id == page_id, Page.workspace_id == workspace_id))
    ).scalar_one_or_none()


def list_pages(
    db: Session, workspace_id: str, *, include_archived: bool = False
) -> list[Page]:
    statement = _live(select(Page).where(Page.workspace_id == workspace_id))
    if not include_archived:
        statement = statement.where(Page.is_archived.is_(False))
    return list(db.execute(statement.order_by(Page.rank)).scalars().all())


def build_page_tree(pages: Sequence[Page]) -> list[tuple[Page, list]]:
    """Assemble pages into the sidebar hierarchy.

    Returns ``(page, children)`` pairs rather than mutating the ORM objects,
    because ``Page`` has no ``children`` relationship — the tree is a view of
    the data, not part of it.
    """
    children: dict[str | None, list[Page]] = {}
    known = {page.id for page in pages}
    for page in pages:
        # A page whose parent is archived or trashed is promoted to the root
        # rather than vanishing from the sidebar with its subtree.
        parent = page.parent_page_id if page.parent_page_id in known else None
        children.setdefault(parent, []).append(page)

    for bucket in children.values():
        bucket.sort(key=lambda item: item.rank)

    def assemble(parent_id: str | None) -> list[tuple[Page, list]]:
        return [(page, assemble(page.id)) for page in children.get(parent_id, [])]

    return assemble(None)


def ancestor_ids(db: Session, page_id: str) -> set[str]:
    """Every page above this one, via a recursive CTE — used for cycle checks."""
    table = Page.__table__
    anchor = select(table.c.id, table.c.parent_page_id).where(table.c.id == page_id).cte(
        "ancestors", recursive=True
    )
    branch = select(table.c.id, table.c.parent_page_id).join(
        anchor, table.c.id == anchor.c.parent_page_id
    )
    tree = anchor.union_all(branch)
    return set(db.execute(select(tree.c.id)).scalars().all())


def descendant_page_ids(db: Session, page_id: str) -> set[str]:
    """Every page beneath this one, inclusive."""
    table = Page.__table__
    anchor = select(table.c.id).where(table.c.id == page_id).cte("page_subtree", recursive=True)
    branch = select(table.c.id).join(anchor, table.c.parent_page_id == anchor.c.id)
    tree = anchor.union_all(branch)
    return set(db.execute(select(tree.c.id)).scalars().all())


# ── ordering ─────────────────────────────────────────────────────────────────


def _rank_for_position(
    db: Session,
    *,
    workspace_id: str,
    parent_page_id: str | None,
    after_id: str | None,
    moving_id: str | None = None,
    append: bool = False,
) -> str:
    statement = _live(
        select(Page).where(
            Page.workspace_id == workspace_id,
            Page.parent_page_id.is_(None) if parent_page_id is None else Page.parent_page_id == parent_page_id,
        )
    ).order_by(Page.rank)
    siblings = [page for page in db.execute(statement).scalars().all() if page.id != moving_id]

    try:
        if append:
            return rank_between(siblings[-1].rank if siblings else None, None)
        if after_id is None:
            return rank_between(None, siblings[0].rank if siblings else None)
        for index, sibling in enumerate(siblings):
            if sibling.id == after_id:
                following = siblings[index + 1].rank if index + 1 < len(siblings) else None
                return rank_between(sibling.rank, following)
    except RankError as exc:
        logger.warning("Page rank generation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not order the page at that position. Reload and retry.",
        ) from exc

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"after_id {after_id!r} is not a sibling at the requested position.",
    )


def _depth_of(db: Session, parent_page_id: str | None) -> int:
    return len(ancestor_ids(db, parent_page_id)) if parent_page_id else 0


# ── writes ───────────────────────────────────────────────────────────────────


def create_page(
    db: Session, workspace: Workspace, user: User, request: PageCreateRequest
) -> Page:
    """Create a page. Does not commit."""
    if request.id and get_page(db, request.id, workspace.id) is not None:
        raise ConflictError(f"A page with id {request.id} already exists.")

    if request.parent_page_id is not None:
        parent = get_page(db, request.parent_page_id, workspace.id)
        if parent is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Parent page not found."
            )
        if _depth_of(db, request.parent_page_id) >= MAX_PAGE_DEPTH:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Pages may not nest deeper than {MAX_PAGE_DEPTH} levels.",
            )

    rank = _rank_for_position(
        db,
        workspace_id=workspace.id,
        parent_page_id=request.parent_page_id,
        after_id=request.after_id,
        append=request.appends,
    )

    now = utcnow()
    page = Page(
        workspace_id=workspace.id,
        parent_page_id=request.parent_page_id,
        title=request.title or "Untitled",
        icon=request.icon,
        cover_url=request.cover_url,
        rank=rank,
        created_by=user.id,
        last_edited_by=user.id,
        last_edited_at=now,
    )
    if request.id:
        page.id = request.id

    db.add(page)
    return page


def create_welcome_page(db: Session, workspace: Workspace, user: User) -> Page:
    """The page a brand-new account lands on.

    Same reasoning as creating the workspace at signup: an empty state with a
    "create your first page" prompt is a worse first thirty seconds than a
    document that is already there and already shows what the blocks do.
    """
    page = create_page(
        db,
        workspace,
        user,
        PageCreateRequest(title="Getting started", icon="👋"),
    )
    db.flush()

    starter: list[tuple[BlockType, dict]] = [
        (BlockType.HEADING_1, {"rich_text": [{"text": f"Welcome, {user.display_name}"}]}),
        (
            BlockType.PARAGRAPH,
            {
                "rich_text": [
                    {"text": "Everything here is a "},
                    {"text": "block", "annotations": {"bold": True}},
                    {"text": ". Press Enter to make another one."},
                ]
            },
        ),
        (BlockType.TO_DO, {"rich_text": [{"text": "Try typing '# ' for a heading"}], "checked": False}),
        (BlockType.TO_DO, {"rich_text": [{"text": "Try '[] ' for a checkbox"}], "checked": False}),
        (BlockType.TO_DO, {"rich_text": [{"text": "Press Tab to nest this under the one above"}], "checked": False}),
        (
            BlockType.CALLOUT,
            {"rich_text": [{"text": "Invite someone and you will see their edits live."}], "icon": "💡"},
        ),
    ]

    previous: str | None = None
    for block_type, raw in starter:
        content = validate_content(block_type, raw)
        block = Block(
            page_id=page.id,
            workspace_id=workspace.id,
            type=block_type,
            content=content,
            rank=rank_between(previous, None),
            plain_text=extract_plain_text(content) or None,
            created_by=user.id,
            last_edited_by=user.id,
            last_edited_at=utcnow(),
        )
        db.add(block)
        previous = block.rank

    return page


def update_page(db: Session, page: Page, user: User, request: PageUpdateRequest) -> Page:
    if request.expected_version is not None and request.expected_version != page.version:
        raise ConflictError(
            f"This page has changed since you loaded it "
            f"(you have version {request.expected_version}, current is {page.version})."
        )

    if request.title is not None:
        page.title = request.title or "Untitled"
    if request.icon is not None:
        page.icon = request.icon
    if request.cover_url is not None:
        page.cover_url = request.cover_url
    if request.is_archived is not None:
        page.is_archived = request.is_archived

    page.version += 1
    page.last_edited_by = user.id
    page.last_edited_at = utcnow()
    return page


def move_page(db: Session, page: Page, user: User, request: PageMoveRequest) -> Page:
    """Reparent and/or reorder in the sidebar."""
    if request.parent_page_id is not None:
        if request.parent_page_id == page.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="A page cannot be its own parent."
            )
        # Same hazard as blocks: a page moved inside its own subtree detaches
        # that whole branch from the sidebar with no way back.
        if request.parent_page_id in descendant_page_ids(db, page.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A page cannot be moved inside one of its own subpages.",
            )
        if get_page(db, request.parent_page_id, page.workspace_id) is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Parent page not found."
            )

    page.rank = _rank_for_position(
        db,
        workspace_id=page.workspace_id,
        parent_page_id=request.parent_page_id,
        after_id=request.after_id,
        moving_id=page.id,
    )
    page.parent_page_id = request.parent_page_id
    page.version += 1
    page.last_edited_by = user.id
    page.last_edited_at = utcnow()
    return page


def trash_page(db: Session, page: Page, user: User) -> tuple[int, int]:
    """Soft-delete a page and its subpages. Returns ``(pages, blocks)``.

    Reversible — see ``restore_page``. Sub*pages* go with it, which is what a
    user expects when trashing a section.
    """
    doomed = descendant_page_ids(db, page.id)
    now = utcnow()

    block_count = db.execute(
        select(func.count())
        .select_from(Block)
        .where(Block.page_id.in_(doomed), Block.deleted_at.is_(None))
    ).scalar_one()

    db.execute(
        update(Page).where(Page.id.in_(doomed), Page.deleted_at.is_(None)).values(deleted_at=now)
    )
    db.execute(
        update(Block)
        .where(Block.page_id.in_(doomed), Block.deleted_at.is_(None))
        .values(deleted_at=now)
    )
    return len(doomed), int(block_count)


def restore_page(db: Session, page: Page, user: User) -> tuple[int, int]:
    """Bring a trashed page and its subtree back.

    If the parent is still in the trash the page comes back at the top level
    rather than into an invisible branch.
    """
    table = Page.__table__
    anchor = select(table.c.id).where(table.c.id == page.id).cte("restore_tree", recursive=True)
    branch = select(table.c.id).join(anchor, table.c.parent_page_id == anchor.c.id)
    subtree = anchor.union_all(branch)
    ids = set(db.execute(select(subtree.c.id)).scalars().all())

    db.execute(update(Page).where(Page.id.in_(ids)).values(deleted_at=None))
    block_count = db.execute(
        select(func.count()).select_from(Block).where(Block.page_id.in_(ids))
    ).scalar_one()
    db.execute(update(Block).where(Block.page_id.in_(ids)).values(deleted_at=None))

    if page.parent_page_id is not None:
        parent = db.execute(
            select(Page).where(Page.id == page.parent_page_id)
        ).scalar_one_or_none()
        if parent is None or parent.deleted_at is not None:
            page.parent_page_id = None
            page.rank = _rank_for_position(
                db, workspace_id=page.workspace_id, parent_page_id=None, after_id=None,
                moving_id=page.id,
            )

    page.deleted_at = None
    return len(ids), int(block_count)


def purge_page(db: Session, page: Page) -> tuple[int, int]:
    """Delete permanently. Not reversible.

    Blocks go first: the foreign key is ``ON DELETE CASCADE``, but SQLite only
    enforces that with ``PRAGMA foreign_keys=ON``, so relying on it would make
    behaviour differ by engine.
    """
    ids = descendant_page_ids(db, page.id)
    block_count = db.execute(
        select(func.count()).select_from(Block).where(Block.page_id.in_(ids))
    ).scalar_one()

    db.execute(Block.__table__.delete().where(Block.page_id.in_(ids)))
    db.execute(Page.__table__.delete().where(Page.id.in_(ids)))
    return len(ids), int(block_count)
