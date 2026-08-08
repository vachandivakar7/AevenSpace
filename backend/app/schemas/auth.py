"""Auth request/response contracts."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.core.passwords import MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH
from app.schemas.common import ORMModel

Password = Annotated[str, Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_BYTES)]
DisplayName = Annotated[str, Field(min_length=1, max_length=120)]

# Deliberately not a complexity rule ("one uppercase, one symbol"). Those push
# people toward Password1! and measurably weaken passwords. Length plus a
# common-password check is the current guidance (NIST SP 800-63B).
_COMMON_PASSWORDS = frozenset(
    {
        "password", "password1", "password123", "12345678", "123456789",
        "qwerty123", "letmein", "welcome1", "iloveyou", "admin123",
        "changeme", "notion123", "aevenspace",
    }
)


def _check_password_strength(value: str) -> str:
    if value.lower() in _COMMON_PASSWORDS:
        raise ValueError("That password is too common. Choose something less guessable.")
    if len(set(value)) < 4:
        raise ValueError("That password repeats too few distinct characters.")
    return value


class SignupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    email: EmailStr
    password: Password
    display_name: DisplayName
    # Created alongside the account so a new user lands somewhere usable rather
    # than on an empty state with a "create a workspace" prompt.
    workspace_name: Annotated[str, Field(min_length=1, max_length=120)] = "My Workspace"

    @field_validator("password")
    @classmethod
    def password_is_strong(cls, value: str) -> str:
        return _check_password_strength(value)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    email: EmailStr
    password: Annotated[str, Field(min_length=1, max_length=MAX_PASSWORD_BYTES)]


class RefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    refresh_token: Annotated[str, Field(min_length=1, max_length=4096)]


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: Annotated[str, Field(min_length=1, max_length=MAX_PASSWORD_BYTES)]
    new_password: Password

    @field_validator("new_password")
    @classmethod
    def password_is_strong(cls, value: str) -> str:
        return _check_password_strength(value)


class UserResponse(ORMModel):
    id: str
    email: str
    display_name: str
    avatar_url: str | None
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return cls._normalise_timestamps(value)  # type: ignore[return-value]


class TokenResponse(BaseModel):
    """What a successful signup, login or refresh returns.

    ``token_type: bearer`` so the value drops straight into an
    ``Authorization: Bearer …`` header.
    """

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: UserResponse


class UserUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    display_name: DisplayName | None = None
    avatar_url: Annotated[str, Field(max_length=2048)] | None = None

    @field_validator("avatar_url")
    @classmethod
    def only_http_urls(cls, value: str | None) -> str | None:
        """Reject javascript: and data: URLs.

        This string ends up in an ``<img src>`` on every client. Letting a
        ``javascript:`` URL through would make the profile editor a stored-XSS
        vector for everyone who views the workspace.
        """
        if value and not re.match(r"^https?://", value, re.IGNORECASE):
            raise ValueError("avatar_url must be an http(s) URL.")
        return value
