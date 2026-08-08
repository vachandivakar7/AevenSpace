"""Task endpoints — a user's standalone to-do list.

A checkbox inside a document is a ``to_do`` block; this is the other thing, a
personal list that is not anchored to a page.

Every route is behind the same user authentication as the rest of the API —
declared once on the router, so a route added later is authenticated by
default rather than by remembering.

**Ownership comes from the token, never from the body.** An earlier version
took ``owner_id`` as a request field, which meant any caller could read or
write another user's tasks by changing one string. The field is gone; the
signed-in user is the owner.

The handlers are thin on purpose: validate (Pydantic, before the function is
even called), delegate (``crud``), shape the response. Database failures are
not caught here; they propagate to the handlers in ``errors.py``, which is the
only place that decides what a client is told about them.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, status
from app import crud
from app.deps import CurrentUser, DbSession
from app.errors import HTTP_422
from app.models import TaskStatus
from app.schemas.common import ErrorResponse
from app.schemas.legacy_task import (
    TaskCreate,
    TaskCreatedResponse,
    TaskListResponse,
    TaskRead,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/tasks",
    tags=["tasks"],
    responses={
        status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse, "description": "Missing or invalid API key"},
        HTTP_422: {"model": ErrorResponse, "description": "Validation failed"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)


@router.post(
    "",
    response_model=TaskCreatedResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a task",
    description=(
        "Validates the JSON body, persists one task, and returns the stored "
        "record including its generated id and timestamps."
    ),
    responses={status.HTTP_409_CONFLICT: {"model": ErrorResponse, "description": "Conflicts with existing data"}},
)
def create_task(
    payload: TaskCreate,
    user: CurrentUser,
    db: DbSession,
) -> TaskCreatedResponse:
    """``POST /api/tasks``.

    ``payload`` is already validated by the time this runs — FastAPI rejects a
    malformed body with a 422 before entering the function. The owner is taken
    from the access token, so a caller can only ever create their own tasks.
    """
    task = crud.create_task(db, payload, owner_id=user.id)
    logger.info("Task %s created by user %s", task.id, user.id)
    return TaskCreatedResponse(data=TaskRead.model_validate(task))


@router.get(
    "",
    response_model=TaskListResponse,
    summary="List tasks",
    description="Paginated tasks, newest first, optionally filtered by owner and status.",
)
def list_tasks(
    user: CurrentUser,
    db: DbSession,
    task_status: Annotated[
        TaskStatus | None, Query(alias="status", description="Restrict to one lifecycle state.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=crud.MAX_PAGE_SIZE)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TaskListResponse:
    """``GET /api/tasks``."""
    # Scoped to the caller unconditionally — there is no parameter that widens it.
    items, total = crud.list_tasks(
        db, owner_id=user.id, status=task_status, limit=limit, offset=offset
    )
    return TaskListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[TaskRead.model_validate(item) for item in items],
    )


@router.get(
    "/{task_id}",
    response_model=TaskRead,
    summary="Get one task",
    responses={status.HTTP_404_NOT_FOUND: {"model": ErrorResponse, "description": "No such task"}},
)
def get_task(
    user: CurrentUser,
    db: DbSession,
    task_id: Annotated[int, Path(ge=1, description="The task's primary key.")],
) -> TaskRead:
    """``GET /api/tasks/{task_id}``.

    A task belonging to someone else is reported as missing rather than
    forbidden — a 403 would confirm the id exists.
    """
    task = crud.get_task(db, task_id)
    if task is None or task.owner_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"No task with id {task_id}."
        )
    return TaskRead.model_validate(task)
