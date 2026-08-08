"""ORM models — the database schema in Python.

Imported as a package so ``Base.metadata`` sees every table; anything that
calls ``create_all`` only needs ``import app.models``.

    users ──< workspace_members >── workspaces
                                        │
                                        ├──< pages ──< blocks (self-nesting)
                                        │                 │
                                        └──────────────< comments
"""

from app.models.base import Base, SoftDeleteMixin, TimestampMixin, VersionMixin, new_id, utcnow
from app.models.block import LEAF_TYPES, RANK_TYPE, Block, BlockType, Comment
from app.models.page import Page
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.user import Session, User
from app.models.workspace import Role, Workspace, WorkspaceMember, portable_enum

__all__ = [
    "Base",
    "Block",
    "BlockType",
    "Comment",
    "LEAF_TYPES",
    "Page",
    "RANK_TYPE",
    "Role",
    "Session",
    "SoftDeleteMixin",
    "Task",
    "TaskPriority",
    "TaskStatus",
    "TimestampMixin",
    "User",
    "VersionMixin",
    "Workspace",
    "WorkspaceMember",
    "new_id",
    "portable_enum",
    "utcnow",
]
