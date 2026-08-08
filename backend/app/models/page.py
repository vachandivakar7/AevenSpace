"""Pages — documents, and the nodes of the sidebar tree.

A page is both a document and a folder: in Notion a page nests inside another
page, and the sidebar is that hierarchy. So ``parent_page_id`` is a
self-reference, and ``rank`` orders siblings using the same fractional
indexing the blocks use.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    SoftDeleteMixin,
    TimestampMixin,
    VersionMixin,
    id_column,
    id_reference,
)
from app.models.block import RANK_TYPE


class Page(Base, TimestampMixin, SoftDeleteMixin, VersionMixin):
    """A document in a workspace."""

    __tablename__ = "pages"

    id: Mapped[str] = id_column()
    workspace_id: Mapped[str] = id_reference("workspaces.id", nullable=False, index=True)

    # Self-referencing: NULL means a top-level page in the sidebar.
    parent_page_id: Mapped[str | None] = id_reference("pages.id", nullable=True, index=True)

    title: Mapped[str] = mapped_column(String(500), nullable=False, default="Untitled")

    # Emoji or short identifier, and a cover image URL — the two pieces of
    # chrome that make a page feel like a document rather than a row.
    icon: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cover_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)

    # Sidebar ordering among siblings. See core/ranking.py.
    rank: Mapped[str] = mapped_column(RANK_TYPE, nullable=False)

    # Archived is not deleted: an archived page leaves the sidebar but stays
    # reachable by link and in search, which is how Notion's archive behaves.
    # Deleted (trash) is the separate soft-delete state from SoftDeleteMixin.
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0", index=True
    )

    created_by: Mapped[str] = id_reference("users.id", nullable=False)
    last_edited_by: Mapped[str | None] = id_reference("users.id", nullable=True)
    last_edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    blocks: Mapped[list["Block"]] = relationship(  # noqa: F821
        back_populates="page",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    __table_args__ = (
        # The sidebar query: this workspace's children of a given parent, in order.
        Index("ix_pages_workspace_parent_rank", "workspace_id", "parent_page_id", "rank"),
        # "Recently edited" on the workspace home.
        Index("ix_pages_workspace_edited", "workspace_id", "last_edited_at"),
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Page id={self.id} title={self.title!r}>"
