"""JWT access and refresh tokens.

Two token types, deliberately different in lifetime and power:

* **access** — short-lived (minutes), sent on every request, never stored
  server-side. Losing one is survivable because it expires on its own.
* **refresh** — long-lived (days), used only to mint access tokens. Its ``jti``
  is recorded in the database so a session can be revoked on logout, which is
  the part a stateless-only design cannot do.

Both carry a ``type`` claim and it is *checked*. Without that check a refresh
token would be accepted as an access token, handing an attacker a credential
that outlives the short expiry entirely.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import jwt

from app.config import get_settings

ALGORITHM = "HS256"

TokenType = Literal["access", "refresh"]


class TokenError(ValueError):
    """Raised when a token is missing, malformed, expired or of the wrong type."""


@dataclass(frozen=True, slots=True)
class TokenPayload:
    """The claims this application cares about."""

    user_id: str
    token_type: TokenType
    jti: str
    expires_at: datetime


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_token(
    user_id: str,
    token_type: TokenType,
    *,
    expires_in: timedelta,
    extra_claims: dict[str, Any] | None = None,
) -> tuple[str, str, datetime]:
    """Sign a token. Returns ``(encoded, jti, expires_at)``.

    The ``jti`` is returned so a refresh token can be recorded for revocation.
    """
    settings = get_settings()
    issued_at = _now()
    expires_at = issued_at + expires_in
    jti = str(uuid.uuid4())

    claims: dict[str, Any] = {
        "sub": user_id,
        "type": token_type,
        "jti": jti,
        "iat": issued_at,
        "exp": expires_at,
        "iss": settings.app_name,
    }
    if extra_claims:
        claims.update(extra_claims)

    return jwt.encode(claims, settings.jwt_secret, algorithm=ALGORITHM), jti, expires_at


def create_access_token(user_id: str) -> tuple[str, datetime]:
    settings = get_settings()
    token, _, expires_at = create_token(
        user_id, "access", expires_in=timedelta(minutes=settings.access_token_minutes)
    )
    return token, expires_at


def create_refresh_token(user_id: str) -> tuple[str, str, datetime]:
    settings = get_settings()
    return create_token(
        user_id, "refresh", expires_in=timedelta(days=settings.refresh_token_days)
    )


def decode_token(token: str, *, expected_type: TokenType) -> TokenPayload:
    """Verify a token's signature, expiry and type.

    Raises ``TokenError`` for anything wrong. The caller turns that into a 401;
    the reason is never echoed to the client verbatim.
    """
    settings = get_settings()
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[ALGORITHM],  # a list, so "alg": "none" is never honoured
            issuer=settings.app_name,
            options={"require": ["sub", "exp", "iat", "type", "jti"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("Token has expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenError("Token is invalid.") from exc

    if claims.get("type") != expected_type:
        raise TokenError(f"Expected a {expected_type} token.")

    return TokenPayload(
        user_id=str(claims["sub"]),
        token_type=expected_type,
        jti=str(claims["jti"]),
        expires_at=datetime.fromtimestamp(claims["exp"], tz=timezone.utc),
    )
