"""Task endpoints.

Every route here is behind ``require_api_key`` — declared once on the router
rather than repeated per handler, so a route added later is authenticated by
default rather than by remembering.

The handlers are thin on purpose: validate (Pydantic, before the function is
even called), delegate (``crud``), shape the response. Database failures are
not caught here; they propagate to the handlers in ``errors.py``, which is the
only place that decides what a client is told about them.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from sqlalchemy.orm import Session

from app import crud
from app.database import get_db
from app.errors import HTTP_422
from app.models import TaskStatus
from app.schemas import (
    ErrorResponse,
    TaskCreate,
    TaskCreatedResponse,
    TaskListResponse,
    TaskRead,
)
from app.security import require_api_key

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/tasks",
    tags=["tasks"],
    dependencies=[Depends(require_api_key)],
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
    db: Annotated[Session, Depends(get_db)],
    caller: Annotated[str, Depends(require_api_key)],
) -> TaskCreatedResponse:
    """``POST /api/tasks``.

    ``payload`` is already validated by the time this runs — FastAPI rejects a
    malformed body with a 422 before entering the function. ``caller`` is the
    API key's fingerprint, logged so a bad write can be traced to a client
    without the key ever appearing in a log line.
    """
    task = crud.create_task(db, payload)
    logger.info("Task %s created by client %s", task.id, caller)
    return TaskCreatedResponse(data=TaskRead.model_validate(task))


@router.get(
    "",
    response_model=TaskListResponse,
    summary="List tasks",
    description="Paginated tasks, newest first, optionally filtered by owner and status.",
)
def list_tasks(
    db: Annotated[Session, Depends(get_db)],
    owner_id: Annotated[
        str | None, Query(max_length=128, description="Restrict to one user's tasks.")
    ] = None,
    task_status: Annotated[
        TaskStatus | None, Query(alias="status", description="Restrict to one lifecycle state.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=crud.MAX_PAGE_SIZE)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TaskListResponse:
    """``GET /api/tasks``."""
    items, total = crud.list_tasks(
        db, owner_id=owner_id, status=task_status, limit=limit, offset=offset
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
    db: Annotated[Session, Depends(get_db)],
    task_id: Annotated[int, Path(ge=1, description="The task's primary key.")],
) -> TaskRead:
    """``GET /api/tasks/{task_id}``."""
    task = crud.get_task(db, task_id)
    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"No task with id {task_id}."
        )
    return TaskRead.model_validate(task)
