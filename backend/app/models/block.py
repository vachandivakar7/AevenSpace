"""Blocks — the primitive everything else is built from.

Notion's central idea: a paragraph, a heading, a to-do, a toggle and an image
are all the same kind of thing. They differ in ``type`` and in the shape of
``content``; they share identity, ordering, nesting and permissions. Modelling
it that way is what lets a toggle contain a to-do list containing an image
without a table per combination.

Two structural decisions worth understanding:

**``page_id`` is denormalised onto every block, not just the roots.** A block's
true parent is ``parent_block_id``, but carrying the page down the tree means
loading a whole document is one flat indexed query which is then assembled in
memory — no recursive CTE, no N+1. The cost is that moving a subtree between
pages must rewrite the descendants' ``page_id``; ``block_service`` does that in
one statement using a recursive CTE, which is the one place the recursion is
genuinely needed.

**Order is a string, not an integer.** See ``core/ranking.py``.
"""

from __future__ import annotations

import enum
from datetime import datetime

from sqlalchemy import DateTime, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    JSONType,
    SoftDeleteMixin,
    TimestampMixin,
    VersionMixin,
    id_column,
    id_reference,
)
from app.models.workspace import portable_enum

# Ranks must sort byte-by-byte or the document order scrambles. MySQL's default
# collation is case-insensitive and PostgreSQL's en_US.UTF-8 applies dictionary
# rules that ignore case and punctuation — either would break the sequence, so
# pin a binary collation per dialect. (SQLite's default is already binary.)
RANK_TYPE = (
    String(64)
    .with_variant(String(64, collation="C"), "postgresql")
    .with_variant(String(64, collation="utf8mb4_bin"), "mysql")
)


class BlockType(str, enum.Enum):
    """The block palette.

    Adding one is a code change only — because the enum is stored as VARCHAR +
    CHECK rather than a native database enum, no migration is needed to widen
    it, and ``content`` is schemaless so a new type brings its own shape.
    """

    PARAGRAPH = "paragraph"
    HEADING_1 = "heading_1"
    HEADING_2 = "heading_2"
    HEADING_3 = "heading_3"
    BULLETED_LIST_ITEM = "bulleted_list_item"
    NUMBERED_LIST_ITEM = "numbered_list_item"
    TO_DO = "to_do"
    TOGGLE = "toggle"
    QUOTE = "quote"
    CALLOUT = "callout"
    CODE = "code"
    DIVIDER = "divider"
    IMAGE = "image"
    BOOKMARK = "bookmark"
    TABLE = "table"
    TABLE_ROW = "table_row"
    COLUMN_LIST = "column_list"
    COLUMN = "column"
    # A page nested inline in another page's body.
    CHILD_PAGE = "child_page"


#: Types that may not contain children, enforced in ``block_service``.
LEAF_TYPES: frozenset[BlockType] = frozenset(
    {
        BlockType.DIVIDER,
        BlockType.IMAGE,
        BlockType.BOOKMARK,
        BlockType.CODE,
        BlockType.CHILD_PAGE,
    }
)


class Block(Base, TimestampMixin, SoftDeleteMixin, VersionMixin):
    """One node in a page's content tree."""

    __tablename__ = "blocks"

    # Client-generated. An editor creates the block the moment Enter is pressed
    # and syncs afterwards, so the id has to exist before the server sees it —
    # which also makes a retried create idempotent rather than duplicating.
    id: Mapped[str] = id_column()

    page_id: Mapped[str] = id_reference("pages.id", nullable=False, index=True)
    workspace_id: Mapped[str] = id_reference("workspaces.id", nullable=False, index=True)

    # NULL means a top-level block in the page body.
    parent_block_id: Mapped[str | None] = id_reference("blocks.id", nullable=True, index=True)

    type: Mapped[BlockType] = mapped_column(
        portable_enum(BlockType, "block_type"),
        nullable=False,
        default=BlockType.PARAGRAPH,
        server_default=BlockType.PARAGRAPH.value,
    )

    # Shape depends on `type`: a paragraph carries rich text, a to_do adds
    # `checked`, an image carries a url. Validated per type in schemas/block.py
    # — schemaless in the database, not unvalidated at the edge.
    content: Mapped[dict] = mapped_column(JSONType, nullable=False, default=dict)

    # Order among siblings sharing the same parent. See core/ranking.py.
    rank: Mapped[str] = mapped_column(RANK_TYPE, nullable=False)

    # Flattened text of `content`, maintained on write. Search reads this; the
    # editor never does.
    plain_text: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_by: Mapped[str] = id_reference("users.id", nullable=False)
    last_edited_by: Mapped[str | None] = id_reference("users.id", nullable=True)
    last_edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    page: Mapped["Page"] = relationship(back_populates="blocks")  # noqa: F821
    children: Mapped[list["Block"]] = relationship(
        back_populates="parent",
        remote_side=None,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    parent: Mapped["Block | None"] = relationship(
        back_populates="children", remote_side="Block.id"
    )

    __table_args__ = (
        # The load-a-document query: every live block on a page, in tree order.
        Index("ix_blocks_page_parent_rank", "page_id", "parent_block_id", "rank"),
        # Sibling lookups when inserting or moving.
        Index("ix_blocks_parent_rank", "parent_block_id", "rank"),
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Block id={self.id} type={self.type.value} page={self.page_id}>"


class Comment(Base, TimestampMixin, SoftDeleteMixin):
    """A comment thread anchored to a block.

    ``parent_comment_id`` gives one level of replies, which is what a thread
    needs; deeper nesting is a UI that nobody wants.
    """

    __tablename__ = "comments"

    id: Mapped[str] = id_column()
    workspace_id: Mapped[str] = id_reference("workspaces.id", nullable=False, index=True)
    page_id: Mapped[str] = id_reference("pages.id", nullable=False, index=True)
    block_id: Mapped[str | None] = id_reference("blocks.id", nullable=True, index=True)
    parent_comment_id: Mapped[str | None] = id_reference("comments.id", nullable=True)

    body: Mapped[str] = mapped_column(Text, nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_by: Mapped[str] = id_reference("users.id", nullable=False)

    __table_args__ = (Index("ix_comments_page_created", "page_id", "created_at"),)
