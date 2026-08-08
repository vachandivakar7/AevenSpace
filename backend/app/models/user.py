"""Accounts and sessions."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Index, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, SoftDeleteMixin, TimestampMixin, id_column, id_reference


class User(Base, TimestampMixin, SoftDeleteMixin):
    """A person.

    ``email_normalised`` carries the uniqueness constraint rather than
    ``email``: addresses are case-insensitive in practice, and without a
    normalised column "Alex@example.com" and "alex@example.com" are two
    accounts, which is an account-takeover vector as much as a nuisance.
    """

    __tablename__ = "users"

    id: Mapped[str] = id_column()

    email: Mapped[str] = mapped_column(String(320), nullable=False)
    email_normalised: Mapped[str] = mapped_column(String(320), nullable=False, unique=True)

    # Never the password itself. See core/passwords.py for the format.
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)

    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    avatar_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)

    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="1")
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    memberships: Mapped[list["WorkspaceMember"]] = relationship(  # noqa: F821
        back_populates="user", cascade="all, delete-orphan", lazy="selectin"
    )

    def __repr__(self) -> str:  # pragma: no cover
        return f"<User id={self.id} email={self.email!r}>"


class Session(Base, TimestampMixin):
    """A refresh token's server-side record.

    Access tokens are stateless and short-lived; refresh tokens are long-lived,
    so they need somewhere revocable to live. Storing the ``jti`` rather than
    the token means a database leak does not hand over usable credentials.
    """

    __tablename__ = "sessions"

    id: Mapped[str] = id_column()
    user_id: Mapped[str] = id_reference("users.id", nullable=False, index=True)

    # The refresh token's jti claim. Unique so a token cannot be registered twice.
    token_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)

    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Recorded so a user can recognise their own sessions in a "signed in on"
    # list, and so an unexpected one stands out.
    user_agent: Mapped[str | None] = mapped_column(String(400), nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(45), nullable=True)  # fits IPv6

    __table_args__ = (Index("ix_sessions_user_active", "user_id", "revoked_at"),)

    @property
    def is_active(self) -> bool:
        return self.revoked_at is None
