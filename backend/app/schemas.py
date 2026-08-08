"""Pydantic v2 schemas — the API's contract.

These are what turn "validates incoming JSON data" into something enforced
rather than hoped for. FastAPI uses them to parse and validate every request
body, to shape every response, and to generate the OpenAPI schema behind
``/docs``.

The request models and the ORM models are kept separate on purpose. A client
must not be able to set ``id``, ``created_at`` or ``updated_at`` just by
including them in the JSON body, and the response model decides what leaves
the process rather than the table definition doing it by accident.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import TaskPriority, TaskStatus

# Reusable constrained types, so the same rule is not re-spelled per model.
Title = Annotated[str, Field(min_length=1, max_length=200)]
OwnerId = Annotated[str, Field(min_length=1, max_length=128)]
Description = Annotated[str | None, Field(default=None, max_length=5_000)]


def _to_utc(value: datetime | None) -> datetime | None:
    """Normalise any datetime to UTC.

    A naive datetime is *assumed* to be UTC rather than rejected — clients send
    ``2026-05-01T09:00:00`` constantly. Everything stored is UTC, so comparisons
    and sorting behave.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class TaskCreate(BaseModel):
    """Request body for ``POST /api/tasks``.

    ``extra="forbid"`` makes a typo'd field a 422 instead of a silently
    ignored one — the difference between "why didn't my priority save?" and an
    error message naming the field.
    """

    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        json_schema_extra={
            "example": {
                "owner_id": "K3nQ8yZt1aRcV0pLmXsE",
                "title": "Finish AP Bio lab report",
                "description": "Sections 3 and 4, plus the graph.",
                "status": "todo",
                "priority": "high",
                "due_at": "2026-05-01T23:59:00Z",
            }
        },
    )

    owner_id: OwnerId
    title: Title
    description: Description
    status: TaskStatus = TaskStatus.TODO
    priority: TaskPriority = TaskPriority.MEDIUM
    due_at: datetime | None = None

    @field_validator("due_at")
    @classmethod
    def normalise_due_at(cls, value: datetime | None) -> datetime | None:
        return _to_utc(value)

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value: str) -> str:
        # str_strip_whitespace runs first, so a whitespace-only title arrives
        # here as "" and min_length would already have rejected it. This guards
        # the case where stripping is ever turned off.
        if not value.strip():
            raise ValueError("title must not be blank")
        return value


class TaskRead(BaseModel):
    """A task as returned to clients. ``from_attributes`` lets FastAPI build it
    straight from the SQLAlchemy row."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_id: str
    title: str
    description: str | None
    status: TaskStatus
    priority: TaskPriority
    due_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @field_validator("due_at", "completed_at", "created_at", "updated_at")
    @classmethod
    def ensure_utc_on_output(cls, value: datetime | None) -> datetime | None:
        """Always emit an offset-aware timestamp.

        Only PostgreSQL has a timezone-aware column type. MySQL's ``DATETIME``
        and SQLite's text storage hand back a *naive* value, which Pydantic
        would serialise as ``2026-05-01T23:59:00`` — no offset, so the client
        has to guess the zone and inevitably guesses local. Everything is
        written in UTC (see models.utcnow), so re-attaching UTC here makes the
        wire format identical on every engine: ``2026-05-01T23:59:00Z``.
        """
        return _to_utc(value)


class TaskCreatedResponse(BaseModel):
    """Envelope for a successful create, so the client gets an explicit
    success signal alongside the resource."""

    success: Literal[True] = True
    message: str = "Task created."
    data: TaskRead


class TaskListResponse(BaseModel):
    """Paginated list. ``total`` is the count matching the filters, not the
    length of ``items``, so a client can render "showing 20 of 143"."""

    success: Literal[True] = True
    total: int
    limit: int
    offset: int
    items: list[TaskRead]


class HealthResponse(BaseModel):
    """Body of ``GET /api/health``."""

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "status": "ok",
                "service": "AevenSpace API",
                "version": "1.0.0",
                "environment": "production",
                "database": "connected",
                "uptime_seconds": 8213.4,
                "timestamp": "2026-08-08T12:00:00Z",
            }
        }
    )

    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    database: Literal["connected", "unavailable"]
    uptime_seconds: float
    timestamp: datetime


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
    """Every non-2xx response from this API has this shape.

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
                    "message": "The request body failed validation.",
                    "request_id": "9f1c7a2e-6b41-4d0a-9f2e-3c5b8d1a7e40",
                    "details": [{"field": "body.title", "message": "Field required"}],
                },
            }
        }
    )

    success: Literal[False] = False
    error: ErrorBody
