"""Comment contracts."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.auth import UserResponse
from app.schemas.common import ORMModel

CommentBody = Annotated[str, Field(min_length=1, max_length=10_000)]


class CommentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    body: CommentBody
    block_id: Annotated[str, Field(max_length=36)] | None = None
    parent_comment_id: Annotated[str, Field(max_length=36)] | None = None


class CommentUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    body: CommentBody | None = None
    resolved: bool | None = None


class CommentResponse(ORMModel):
    id: str
    page_id: str
    block_id: str | None
    parent_comment_id: str | None
    body: str
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime
    author: UserResponse | None = None

    @field_validator("resolved_at", "created_at", "updated_at")
    @classmethod
    def _utc(cls, value: datetime | None) -> datetime | None:
        return cls._normalise_timestamps(value)
