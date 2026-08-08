"""Shared schema pieces: the error envelope, health, and pagination."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field

ItemT = TypeVar("ItemT")


def to_utc(value: datetime | None) -> datetime | None:
    """Normalise a datetime to UTC.

    A naive value is *assumed* to be UTC rather than rejected — clients send
    them constantly — and everything is stored in UTC, so this is the one
    interpretation that is never wrong for our own data.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class ORMModel(BaseModel):
    """Base for anything built from a SQLAlchemy row.

    The validator is here rather than repeated per model: only PostgreSQL has a
    timezone-aware column type, so MySQL and SQLite hand back naive datetimes
    that would serialise without an offset and be read as local time by the
    client. Re-attaching UTC makes the wire format identical on every engine.
    """

    model_config = ConfigDict(from_attributes=True)

    @classmethod
    def _normalise_timestamps(cls, value: datetime | None) -> datetime | None:
        return to_utc(value)


class Page_(BaseModel, Generic[ItemT]):
    """A page of results. Named with a trailing underscore to leave the name
    ``Page`` free for the document model, which is the one people mean."""

    total: int = Field(description="Rows matching the filters, ignoring pagination.")
    limit: int
    offset: int
    items: list[ItemT]


class ErrorDetail(BaseModel):
    """One field-level validation failure."""

    field: str
    message: str


class ErrorBody(BaseModel):
    code: str
    message: str
    request_id: str | None = None
    details: list[ErrorDetail] | None = None


class ErrorResponse(BaseModel):
    """Every non-2xx response has this shape.

    One envelope for all failures means the frontend writes one error handler
    rather than guessing between FastAPI's ``detail`` string, its validation
    array, and whatever a 500 produces.
    """

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "success": False,
                "error": {
                    "code": "validation_error",
                    "message": "The request failed validation.",
                    "request_id": "9f1c7a2e-6b41-4d0a-9f2e-3c5b8d1a7e40",
                    "details": [{"field": "body.title", "message": "Field required"}],
                },
            }
        }
    )

    success: Literal[False] = False
    error: ErrorBody


class HealthResponse(BaseModel):
    """Body of ``GET /api/health``."""

    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    database: Literal["connected", "unavailable"]
    uptime_seconds: float
    timestamp: datetime
