"""ORM models — the database schema in Python.

Currently one table, ``tasks``, which is the sample structure the rest of the
stack is built around. New models go in this module (or a package of modules
importing the same ``Base``) so ``Base.metadata`` sees all of them.

Portability rules followed here, so the same models run on PostgreSQL and
MySQL without edits:

* ``BigInteger`` gets an ``Integer`` variant for SQLite, whose AUTOINCREMENT
  only works on ``INTEGER PRIMARY KEY``.
* Enums are stored as ``VARCHAR`` plus a CHECK constraint (``native_enum=False``)
  rather than a native PostgreSQL ``ENUM`` type — native enums need a DDL
  migration to add a single value.
* Timestamps are ``DateTime(timezone=True)`` and **always written in UTC**.
  PostgreSQL stores them as ``timestamptz``; MySQL has no timezone-aware type
  and stores the UTC instant, which is why the application, not the database,
  owns the conversion.
"""

from __future__ import annotations

import enum
from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Enum,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def utcnow() -> datetime:
    """Timezone-aware current time. Never use ``datetime.utcnow()`` — it
    returns a naive value that silently compares wrong against aware ones."""
    return datetime.now(timezone.utc)


class TaskStatus(str, enum.Enum):
    """Lifecycle of a task. Inherits ``str`` so it serialises as its value."""

    TODO = "todo"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    ARCHIVED = "archived"


class TaskPriority(str, enum.Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


def _portable_enum(enum_cls: type[enum.Enum], name: str) -> Enum:
    """VARCHAR + CHECK constraint storing the enum's *values*.

    ``values_callable`` matters: without it SQLAlchemy persists the member
    *names* (``IN_PROGRESS``) while the API speaks in values (``in_progress``),
    and every raw SQL query written against the table is subtly wrong.
    """
    return Enum(
        enum_cls,
        name=name,
        native_enum=False,
        length=20,
        validate_strings=True,
        values_callable=lambda cls: [member.value for member in cls],
    )


class Task(Base):
    """A single unit of work belonging to one user.

    ``owner_id`` is an opaque external user identifier — for AevenSpace that is
    the Firebase Auth uid the frontend already holds. Keeping it a plain
    indexed string means this service does not need its own users table to be
    useful, and can grow one later without a data migration.
    """

    __tablename__ = "tasks"

    # BigInteger on the real databases (a site that outgrows 2^31 rows should
    # not need a migration); plain Integer on SQLite so AUTOINCREMENT applies.
    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )

    owner_id: Mapped[str] = mapped_column(
        String(128),
        nullable=False,
        index=True,
        comment="External user id (Firebase Auth uid).",
    )

    title: Mapped[str] = mapped_column(String(200), nullable=False)

    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    status: Mapped[TaskStatus] = mapped_column(
        _portable_enum(TaskStatus, "task_status"),
        nullable=False,
        default=TaskStatus.TODO,
        server_default=TaskStatus.TODO.value,
    )

    priority: Mapped[TaskPriority] = mapped_column(
        _portable_enum(TaskPriority, "task_priority"),
        nullable=False,
        default=TaskPriority.MEDIUM,
        server_default=TaskPriority.MEDIUM.value,
    )

    due_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        comment="When the task is due, in UTC.",
    )

    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # Python-side defaults so the value is known before the INSERT (no refresh
    # needed to read it back); server-side defaults so rows written by a
    # migration or by hand are still correct.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        server_default=func.now(),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
        server_default=func.now(),
    )

    __table_args__ = (
        # The two access patterns the API actually has: "this user's open
        # tasks" and "this user's tasks by due date". Composite indexes led by
        # owner_id serve both and make the single-column owner index above
        # redundant on PostgreSQL — kept for MySQL, where the optimiser is
        # less willing to use a prefix.
        Index("ix_tasks_owner_status", "owner_id", "status"),
        Index("ix_tasks_owner_due_at", "owner_id", "due_at"),
        CheckConstraint("length(title) > 0", name="ck_tasks_title_not_blank"),
    )

    def __repr__(self) -> str:  # pragma: no cover — debugging aid
        return f"<Task id={self.id} owner_id={self.owner_id!r} status={self.status.value!r}>"
