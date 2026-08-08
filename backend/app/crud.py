"""Data-access layer.

All SQL lives here. The routers deal in Pydantic models and HTTP status codes;
this module deals in ORM objects and transactions. Keeping them apart means the
query logic is unit-testable without an HTTP client, and a route never
accidentally leaves a transaction open.

Transaction policy: each function owns its transaction and commits or rolls
back before returning. On failure it re-raises the ``SQLAlchemyError`` so the
handlers in ``errors.py`` turn it into a 409 or a 503 — the router does not
need a try/except of its own.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy import Select, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models import Task, TaskStatus
from app.schemas.legacy_task import TaskCreate

logger = logging.getLogger(__name__)

# Hard ceiling on page size regardless of what the client asks for — an
# unbounded LIMIT is how one client turns a healthy database into a slow one.
MAX_PAGE_SIZE = 100


def create_task(db: Session, payload: TaskCreate, *, owner_id: str) -> Task:
    """Insert one task and return it, fully populated.

    ``owner_id`` is a parameter rather than a body field on purpose: the caller
    passes the authenticated user's id, so a client cannot write a task onto
    someone else's list by naming them.

    The client also cannot set ``id``/``created_at``/``updated_at``: they are
    not on ``TaskCreate``, and only fields listed there are copied across.
    """
    task = Task(
        owner_id=owner_id,
        title=payload.title,
        description=payload.description,
        status=payload.status,
        priority=payload.priority,
        due_at=payload.due_at,
        # A task created as already-done still needs a completion timestamp.
        completed_at=(
            datetime.now(timezone.utc) if payload.status is TaskStatus.DONE else None
        ),
    )

    try:
        db.add(task)
        db.commit()
        # Pulls back server-generated values (the primary key, and any column
        # whose default was evaluated by the database).
        db.refresh(task)
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Failed to insert task for owner_id=%s", owner_id)
        raise

    logger.info("Created task id=%s for owner_id=%s", task.id, task.owner_id)
    return task


def get_task(db: Session, task_id: int) -> Task | None:
    """One task by primary key, or ``None``."""
    try:
        return db.get(Task, task_id)
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Failed to load task id=%s", task_id)
        raise


def _filtered(owner_id: str | None, status: TaskStatus | None) -> Select:
    """Shared WHERE clause for the list query and its count."""
    statement = select(Task)
    if owner_id:
        statement = statement.where(Task.owner_id == owner_id)
    if status is not None:
        statement = statement.where(Task.status == status)
    return statement


def list_tasks(
    db: Session,
    *,
    owner_id: str | None = None,
    status: TaskStatus | None = None,
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[Task], int]:
    """A page of tasks plus the total number matching the filters.

    Ordered newest-first with ``id`` as a tiebreaker — without it, rows sharing
    a ``created_at`` can appear on two consecutive pages or on neither.
    """
    limit = max(1, min(limit, MAX_PAGE_SIZE))
    offset = max(0, offset)

    try:
        page = (
            db.execute(
                _filtered(owner_id, status)
                .order_by(Task.created_at.desc(), Task.id.desc())
                .limit(limit)
                .offset(offset)
            )
            .scalars()
            .all()
        )
        total = db.execute(
            select(func.count()).select_from(_filtered(owner_id, status).subquery())
        ).scalar_one()
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Failed to list tasks (owner_id=%s, status=%s)", owner_id, status)
        raise

    return list(page), int(total)
