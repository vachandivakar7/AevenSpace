"""Block operations — the heart of the editor.

Three things in here are worth reading before changing anything:

**Loading a page is one query.** Because ``page_id`` is denormalised onto every
block, the whole document comes back as a flat indexed read and is assembled
into a tree in memory. No recursive CTE, no N+1, no depth limit.

**Ordering never renumbers.** Positions are fractional ranks (``core.ranking``),
so inserting or dragging writes exactly one row regardless of document size.

**Moves are cycle-checked.** Dropping a block into its own descendant would
detach that subtree from the document permanently — it would still exist, but
nothing would reach it. The check is a recursive CTE, which is the one place
the recursion is genuinely needed.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Iterable, Sequence

from fastapi import HTTPException, status
from sqlalchemy import Select, func, select, update
from sqlalchemy.orm import Session

from app.core.ranking import RankError, rank_between
from app.errors import HTTP_422
from app.models import LEAF_TYPES, Block, BlockType, Page, User, utcnow
from app.schemas.block import (
    BlockCreateRequest,
    BlockMoveRequest,
    BlockUpdateRequest,
    extract_plain_text,
    validate_content,
)

logger = logging.getLogger(__name__)

#: A page with more blocks than this refuses further inserts. Notion has a
#: comparable ceiling; without one, a runaway client can make a page that no
#: browser can render and no query can load in reasonable time.
MAX_BLOCKS_PER_PAGE = 10_000

#: How deep blocks may nest. Guards the tree assembly and, more importantly,
#: the clients that render it recursively.
MAX_NESTING_DEPTH = 32


class ConflictError(HTTPException):
    """409 — the caller's view of the row is stale."""

    def __init__(self, message: str) -> None:
        super().__init__(status_code=status.HTTP_409_CONFLICT, detail=message)


def _live(statement: Select) -> Select:
    """Apply the soft-delete filter.

    Every read goes through this rather than each call site remembering
    ``deleted_at IS NULL`` — forgetting it once resurrects trashed content.
    """
    return statement.where(Block.deleted_at.is_(None))


# ── reads ────────────────────────────────────────────────────────────────────


def get_block(db: Session, block_id: str, workspace_id: str) -> Block | None:
    """One live block, scoped to a workspace.

    The ``workspace_id`` predicate is not decoration: it is what stops a valid
    block id from another tenant being readable by guessing.
    """
    return db.execute(
        _live(
            select(Block).where(Block.id == block_id, Block.workspace_id == workspace_id)
        )
    ).scalar_one_or_none()


def list_page_blocks(db: Session, page_id: str) -> list[Block]:
    """Every live block on a page, ordered so parents precede their children."""
    return list(
        db.execute(
            _live(select(Block).where(Block.page_id == page_id)).order_by(Block.rank)
        )
        .scalars()
        .all()
    )


def build_tree(blocks: Sequence[Block]) -> list[Block]:
    """Assemble a flat block list into a tree, in place.

    Sets ``.children`` on each block and returns the roots. Runs in O(n): one
    pass to index by id, one to attach each block to its parent.

    Blocks whose parent is missing (deleted mid-read, or a corrupt row) are
    promoted to roots rather than silently dropped — losing a user's content
    because of a dangling pointer is the worse failure.
    """
    by_id: dict[str, Block] = {}
    for block in blocks:
        block.children = []  # type: ignore[assignment]
        by_id[block.id] = block

    roots: list[Block] = []
    for block in blocks:
        parent = by_id.get(block.parent_block_id) if block.parent_block_id else None
        if parent is None:
            roots.append(block)
        else:
            parent.children.append(block)

    # The flat query was ordered by rank globally; siblings need ordering
    # within each parent.
    roots.sort(key=lambda item: item.rank)
    for block in blocks:
        block.children.sort(key=lambda item: item.rank)
    return roots


def load_page_tree(db: Session, page_id: str) -> list[Block]:
    """A page's blocks as a tree. One query."""
    return build_tree(list_page_blocks(db, page_id))


def descendant_ids(db: Session, root_id: str, *, include_self: bool = True) -> set[str]:
    """Every block beneath ``root_id``, via a recursive CTE.

    Needed for subtree deletes and cross-page moves — the two operations that
    cannot be expressed as a flat page query.
    """
    table = Block.__table__

    anchor = (
        select(table.c.id).where(table.c.id == root_id).cte("subtree", recursive=True)
    )
    branch = select(table.c.id).join(anchor, table.c.parent_block_id == anchor.c.id)
    subtree = anchor.union_all(branch)

    found = set(db.execute(select(subtree.c.id)).scalars().all())
    if not include_self:
        found.discard(root_id)
    return found


# ── ordering ─────────────────────────────────────────────────────────────────


def _siblings(db: Session, page_id: str, parent_block_id: str | None) -> list[Block]:
    statement = _live(
        select(Block).where(Block.page_id == page_id, Block.parent_block_id.is_(None))
        if parent_block_id is None
        else select(Block).where(Block.parent_block_id == parent_block_id)
    ).order_by(Block.rank)
    return list(db.execute(statement).scalars().all())


def rank_for_position(
    db: Session,
    *,
    page_id: str,
    parent_block_id: str | None,
    after_id: str | None,
    moving_id: str | None = None,
    append: bool = False,
) -> str:
    """The rank a block needs to sit after ``after_id`` among its siblings.

    ``append`` means no position was named, so the block goes last — the
    ordinary case of typing at the bottom of a document. ``after_id`` of
    ``None`` (with ``append`` false) means explicitly first.

    A block being moved is excluded from its own neighbour calculation,
    otherwise moving a block one position down would compute a rank against
    itself.
    """
    siblings = [block for block in _siblings(db, page_id, parent_block_id) if block.id != moving_id]

    if append:
        return _safe_rank(siblings[-1].rank if siblings else None, None)

    if after_id is None:
        following = siblings[0].rank if siblings else None
        return _safe_rank(None, following)

    for index, sibling in enumerate(siblings):
        if sibling.id == after_id:
            following = siblings[index + 1].rank if index + 1 < len(siblings) else None
            return _safe_rank(sibling.rank, following)

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"after_id {after_id!r} is not a sibling at the requested position.",
    )


def _safe_rank(before: str | None, after: str | None) -> str:
    try:
        return rank_between(before, after)
    except RankError as exc:
        # Exhausted precision, or neighbours that are not actually adjacent.
        # Either way the caller cannot fix it by retrying, so say so plainly.
        logger.warning("Rank generation failed between %r and %r: %s", before, after, exc)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not order the block at that position. Reload the page and retry.",
        ) from exc


def _depth_of(db: Session, parent_block_id: str | None, workspace_id: str) -> int:
    """How deeply nested a child of ``parent_block_id`` would be."""
    depth = 0
    current = parent_block_id
    seen: set[str] = set()
    while current is not None:
        if current in seen or depth > MAX_NESTING_DEPTH:
            break  # a cycle already in the data; the caller's check will reject
        seen.add(current)
        parent = get_block(db, current, workspace_id)
        if parent is None:
            break
        current = parent.parent_block_id
        depth += 1
    return depth


# ── writes ───────────────────────────────────────────────────────────────────


def _validate_parent(db: Session, page: Page, parent_block_id: str | None) -> None:
    if parent_block_id is None:
        return
    parent = get_block(db, parent_block_id, page.workspace_id)
    if parent is None or parent.page_id != page.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The parent block does not exist on this page.",
        )
    if parent.type in LEAF_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A {parent.type.value} block cannot contain children.",
        )
    if _depth_of(db, parent_block_id, page.workspace_id) >= MAX_NESTING_DEPTH:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Blocks may not nest deeper than {MAX_NESTING_DEPTH} levels.",
        )


def create_block(db: Session, page: Page, user: User, request: BlockCreateRequest) -> Block:
    """Insert one block. Does not commit — the router owns the transaction."""
    if request.id and get_block(db, request.id, page.workspace_id) is not None:
        raise ConflictError(f"A block with id {request.id} already exists.")

    live_count = db.execute(
        _live(select(func.count()).select_from(Block).where(Block.page_id == page.id))
    ).scalar_one()
    if live_count >= MAX_BLOCKS_PER_PAGE:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A page may hold at most {MAX_BLOCKS_PER_PAGE} blocks.",
        )

    _validate_parent(db, page, request.position.parent_block_id)

    rank = rank_for_position(
        db,
        page_id=page.id,
        parent_block_id=request.position.parent_block_id,
        after_id=request.position.after_id,
        append=request.position.appends,
    )

    now = utcnow()
    block = Block(
        page_id=page.id,
        workspace_id=page.workspace_id,
        parent_block_id=request.position.parent_block_id,
        type=request.type,
        content=request.content,
        rank=rank,
        plain_text=extract_plain_text(request.content) or None,
        created_by=user.id,
        last_edited_by=user.id,
        last_edited_at=now,
    )
    if request.id:
        block.id = request.id

    db.add(block)
    _touch_page(page, user, now)
    return block


def update_block(db: Session, block: Block, user: User, request: BlockUpdateRequest) -> Block:
    """Change a block's type and/or content, honouring optimistic concurrency."""
    if request.expected_version is not None and request.expected_version != block.version:
        raise ConflictError(
            f"This block has changed since you loaded it "
            f"(you have version {request.expected_version}, current is {block.version}). "
            "Reload and reapply your edit."
        )

    new_type = request.type or block.type
    if request.content is not None:
        # Re-validate against the effective type: changing a paragraph into a
        # to_do without sending new content must still produce valid content.
        try:
            content = validate_content(new_type, request.content)
        except ValueError as exc:
            raise HTTPException(status_code=HTTP_422, detail=str(exc)) from exc
        block.content = content
        block.plain_text = extract_plain_text(content) or None
    elif request.type is not None and request.type != block.type:
        # Type changed with no new content: coerce what is there into the new
        # shape rather than leaving a to_do without its `checked` field.
        try:
            content = validate_content(new_type, dict(block.content or {}))
        except ValueError:
            content = validate_content(new_type, {})
        block.content = content
        block.plain_text = extract_plain_text(content) or None

    block.type = new_type
    block.version += 1
    block.last_edited_by = user.id
    block.last_edited_at = utcnow()
    return block


def move_block(db: Session, block: Block, user: User, request: BlockMoveRequest) -> Block:
    """Reparent and/or reorder a block, taking its subtree with it.

    One row is written unless the block changes page, in which case the
    descendants' denormalised ``page_id`` is corrected in a single statement.
    """
    target_page_id = request.page_id or block.page_id

    page = db.execute(
        select(Page).where(
            Page.id == target_page_id,
            Page.workspace_id == block.workspace_id,
            Page.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if page is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Target page not found."
        )

    # A block cannot become its own descendant. Without this the subtree is
    # detached from the document forever: the rows survive, nothing reaches them.
    if request.parent_block_id is not None:
        if request.parent_block_id == block.id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A block cannot be its own parent.",
            )
        if request.parent_block_id in descendant_ids(db, block.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A block cannot be moved inside one of its own descendants.",
            )
        _validate_parent(db, page, request.parent_block_id)

    block.rank = rank_for_position(
        db,
        page_id=target_page_id,
        parent_block_id=request.parent_block_id,
        after_id=request.after_id,
        moving_id=block.id,
    )
    block.parent_block_id = request.parent_block_id

    if target_page_id != block.page_id:
        # The subtree follows. This is the write the denormalised page_id costs
        # us, and it is one statement rather than a walk.
        moving = descendant_ids(db, block.id)
        db.execute(
            update(Block).where(Block.id.in_(moving)).values(page_id=target_page_id)
        )
        block.page_id = target_page_id

    block.version += 1
    block.last_edited_by = user.id
    block.last_edited_at = utcnow()
    _touch_page(page, user, block.last_edited_at)
    return block


def delete_block(db: Session, block: Block, user: User) -> int:
    """Soft-delete a block and everything under it. Returns the count."""
    doomed = descendant_ids(db, block.id)
    now = utcnow()
    db.execute(
        update(Block)
        .where(Block.id.in_(doomed), Block.deleted_at.is_(None))
        .values(deleted_at=now, last_edited_by=user.id, last_edited_at=now)
    )
    return len(doomed)


def apply_batch(
    db: Session,
    page: Page,
    user: User,
    creates: Iterable[BlockCreateRequest],
    deletes: Iterable[str],
) -> tuple[list[Block], int]:
    """Apply several writes as one unit.

    An editor produces bursts — Enter splits a paragraph and creates another —
    and sending them together keeps the document consistent rather than
    briefly showing half of an operation.
    """
    created: list[Block] = []
    for request in creates:
        created.append(create_block(db, page, user, request))
        # Flush so the next create in the batch can position itself relative to
        # this one; without it, `after_id` pointing at a sibling created moments
        # ago in the same batch would not be found.
        db.flush()

    removed = 0
    for block_id in deletes:
        block = get_block(db, block_id, page.workspace_id)
        if block is not None:
            removed += delete_block(db, block, user)
    return created, removed


def _touch_page(page: Page, user: User, when: datetime) -> None:
    page.last_edited_by = user.id
    page.last_edited_at = when
