"""Search contracts."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class SearchHit(BaseModel):
    """One result. ``snippet`` is the matching text with surrounding context,
    which is what makes a result list scannable rather than a list of titles."""

    page_id: str
    title: str
    icon: str | None
    snippet: str
    block_id: str | None = None
    matched_in: Literal["title", "body"]
    last_edited_at: datetime | None


class SearchResponse(BaseModel):
    query: str
    total: int
    items: list[SearchHit]
