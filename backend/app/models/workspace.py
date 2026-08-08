"""Workspaces and membership — the tenancy boundary.

Every page and block belongs to exactly one workspace, and every read is scoped
by the caller's membership. This is the line that stops one customer's
documents reaching another, so the check lives in one place (``core.permissions``)
rather than being re-derived per endpoint.
"""

from __future__ import annotations

import enum

from sqlalchemy import Enum, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, SoftDeleteMixin, TimestampMixin, id_column, id_reference


class Role(str, enum.Enum):
    """What a member may do. Ordered by power — see ``core.permissions``."""

    OWNER = "owner"      # everything, including deleting the workspace
    ADMIN = "admin"      # manage members and all content
    MEMBER = "member"    # create and edit content
    GUEST = "guest"      # read only


def portable_enum(enum_cls: type[enum.Enum], name: str) -> Enum:
    """VARCHAR + CHECK rather than a native PostgreSQL enum.

    ``values_callable`` matters: without it SQLAlchemy stores the member
    *names* (``IN_PROGRESS``) while the API speaks values (``in_progress``),
    and every hand-written query against the table is subtly wrong.
    """
    return Enum(
        enum_cls,
        name=name,
        native_enum=False,
        length=32,
        validate_strings=True,
        values_callable=lambda cls: [member.value for member in cls],
    )


class Workspace(Base, TimestampMixin, SoftDeleteMixin):
    """A team's container: its members, pages and settings."""

    __tablename__ = "workspaces"

    id: Mapped[str] = id_column()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    icon: Mapped[str | None] = mapped_column(String(64), nullable=True)

    # Human-readable URL segment, unique across the installation.
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)

    created_by: Mapped[str] = id_reference("users.id", nullable=False)

    members: Mapped[list["WorkspaceMember"]] = relationship(
        back_populates="workspace", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<Workspace id={self.id} slug={self.slug!r}>"


class WorkspaceMember(Base, TimestampMixin):
    """A user's role in a workspace.

    The ``(workspace_id, user_id)`` uniqueness is enforced by the database, not
    only by application logic — two concurrent invites would otherwise create
    duplicate rows and an ambiguous role.
    """

    __tablename__ = "workspace_members"

    id: Mapped[str] = id_column()
    workspace_id: Mapped[str] = id_reference("workspaces.id", nullable=False)
    user_id: Mapped[str] = id_reference("users.id", nullable=False)

    role: Mapped[Role] = mapped_column(
        portable_enum(Role, "workspace_role"),
        nullable=False,
        default=Role.MEMBER,
        server_default=Role.MEMBER.value,
    )

    workspace: Mapped[Workspace] = relationship(back_populates="members", lazy="joined")
    user: Mapped["User"] = relationship(back_populates="memberships", lazy="joined")  # noqa: F821

    __table_args__ = (
        UniqueConstraint("workspace_id", "user_id", name="uq_workspace_member"),
        Index("ix_members_user_workspace", "user_id", "workspace_id"),
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<WorkspaceMember workspace={self.workspace_id} user={self.user_id} role={self.role.value}>"
