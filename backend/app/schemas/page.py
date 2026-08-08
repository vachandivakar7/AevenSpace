"""Page contracts."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.block import BlockResponse
from app.schemas.common import ORMModel

PageTitle = Annotated[str, Field(min_length=0, max_length=500)]
PageId = Annotated[str, Field(min_length=1, max_length=36)]


class PageCreateRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        json_schema_extra={
            "example": {"title": "Product roadmap", "icon": "🗺️", "parent_page_id": None}
        },
    )

    id: PageId | None = None
    title: PageTitle = "Untitled"
    icon: Annotated[str, Field(max_length=64)] | None = None
    cover_url: Annotated[str, Field(max_length=2048)] | None = None
    parent_page_id: PageId | None = None
    #: Sibling this page follows in the sidebar. Omit the field to append to
    #: the end; send an explicit null to place it first. See
    #: schemas.block.BlockPosition for why the two must stay distinguishable.
    after_id: PageId | None = None

    @property
    def appends(self) -> bool:
        return "after_id" not in self.model_fields_set


class PageUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: PageTitle | None = None
    icon: Annotated[str, Field(max_length=64)] | None = None
    cover_url: Annotated[str, Field(max_length=2048)] | None = None
    is_archived: bool | None = None
    expected_version: int | None = Field(default=None, ge=1)


class PageMoveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    parent_page_id: PageId | None = None
    after_id: PageId | None = None


class PageSummary(ORMModel):
    """A page without its content — what the sidebar and search results need."""

    id: str
    workspace_id: str
    parent_page_id: str | None
    title: str
    icon: str | None
    cover_url: str | None
    rank: str
    is_archived: bool
    version: int
    created_by: str
    last_edited_by: str | None
    last_edited_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @field_validator("last_edited_at", "created_at", "updated_at")
    @classmethod
    def _utc(cls, value: datetime | None) -> datetime | None:
        return cls._normalise_timestamps(value)


class PageNode(PageSummary):
    """A sidebar entry with its nested children."""

    children: list["PageNode"] = Field(default_factory=list)


PageNode.model_rebuild()


class PageDetail(PageSummary):
    """A page and its whole block tree — one request loads a document."""

    blocks: list[BlockResponse] = Field(default_factory=list)


class PageDeleteResponse(BaseModel):
    success: bool = True
    id: str
    #: Trashed pages are restorable; permanently deleted ones are not.
    permanent: bool = False
    #: How many descendant pages and blocks went with it.
    affected_pages: int = 0
    affected_blocks: int = 0
