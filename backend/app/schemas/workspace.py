"""Workspace and membership contracts."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models import Role
from app.schemas.auth import UserResponse
from app.schemas.common import ORMModel

WorkspaceName = Annotated[str, Field(min_length=1, max_length=120)]


class WorkspaceCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: WorkspaceName
    icon: Annotated[str, Field(max_length=64)] | None = None


class WorkspaceUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: WorkspaceName | None = None
    icon: Annotated[str, Field(max_length=64)] | None = None


class WorkspaceResponse(ORMModel):
    id: str
    name: str
    slug: str
    icon: str | None
    created_at: datetime
    #: The requesting user's role. Lets a client hide controls it cannot use —
    #: presentation only; the server enforces the same rule independently.
    role: Role | None = None

    @field_validator("created_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return cls._normalise_timestamps(value)  # type: ignore[return-value]


class MemberResponse(ORMModel):
    id: str
    role: Role
    created_at: datetime
    user: UserResponse

    @field_validator("created_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return cls._normalise_timestamps(value)  # type: ignore[return-value]


class MemberInviteRequest(BaseModel):
    """Add an existing account to a workspace.

    Invitations to addresses with no account yet need an email delivery path,
    which this service does not have — see the roadmap in backend/README.md.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    email: EmailStr
    role: Role = Role.MEMBER


class MemberRoleUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Role
