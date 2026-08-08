"""Runtime configuration, loaded once from the environment.

Nothing sensitive is ever hard-coded here. Every credential — the database
URL, the API keys — is read from the process environment, which in local
development is populated from ``backend/.env`` via python-dotenv and in
production comes from the host's secret store (Render/Railway/Fly/Cloud Run
environment variables, a Kubernetes Secret, etc.).

``.env`` is git-ignored. ``.env.example`` documents the shape of it and is the
only one of the two that is committed.

The settings object is built once, validated eagerly, and cached. A bad
configuration therefore fails at startup with a precise message rather than at
2 a.m. inside a request handler.
"""

from __future__ import annotations

import logging
import secrets
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Final
from urllib.parse import urlsplit, urlunsplit

import os

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

# backend/app/config.py -> backend/
BASE_DIR: Final[Path] = Path(__file__).resolve().parent.parent
ENV_FILE: Final[Path] = BASE_DIR / ".env"

# override=False: a real environment variable set by the host always beats the
# .env file, so a committed-by-accident dev value can never shadow production.
load_dotenv(ENV_FILE, override=False)


class ConfigError(RuntimeError):
    """Raised when the environment is missing or contradicts itself."""


# ── typed environment readers ────────────────────────────────────────────────
# os.getenv returns str | None. These give the rest of the codebase real types
# and a single, consistent failure mode.


def _get_str(name: str, default: str | None = None, *, required: bool = False) -> str | None:
    raw = os.getenv(name)
    value = raw.strip() if raw is not None else None
    if not value:
        if required:
            raise ConfigError(
                f"{name} is not set. Copy backend/.env.example to backend/.env "
                f"and fill it in, or set {name} in the deployment environment."
            )
        return default
    return value


def _get_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {raw!r}") from exc


def _get_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    normalised = raw.strip().lower()
    if normalised in {"1", "true", "yes", "on"}:
        return True
    if normalised in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be a boolean (true/false), got {raw!r}")


def _get_tuple(name: str, default: tuple[str, ...] = ()) -> tuple[str, ...]:
    """Comma-separated list -> tuple, blanks and duplicates removed."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    seen: dict[str, None] = {}  # dict preserves insertion order, dedupes
    for item in raw.split(","):
        cleaned = item.strip()
        if cleaned:
            seen[cleaned] = None
    return tuple(seen)


def _normalise_database_url(url: str) -> str:
    """Give SQLAlchemy an explicit driver.

    Cloud providers hand out URLs in libpq/JDBC form (``postgres://…``,
    ``mysql://…``). SQLAlchemy 2.x needs a dialect+driver pair, and the bare
    forms either fail outright or resolve to a driver that is not installed.
    A URL that already names its driver (``postgresql+asyncpg://``) is left
    exactly as it is.
    """
    scheme, separator, remainder = url.partition("://")
    # `remainder` may legitimately be empty — "sqlite://" is in-memory SQLite —
    # so the separator, not the remainder, is what makes this a URL.
    if not separator or not scheme:
        raise ConfigError("DATABASE_URL is not a valid URL (expected 'scheme://…')")
    if "+" in scheme:  # caller chose a driver; respect it
        return url

    driver_by_scheme = {
        "postgres": "postgresql+psycopg",  # Heroku/Railway style alias
        "postgresql": "postgresql+psycopg",  # psycopg 3
        "mysql": "mysql+pymysql",
        "mariadb": "mysql+pymysql",
    }
    return f"{driver_by_scheme.get(scheme, scheme)}://{remainder}"


def _redact(url: str) -> str:
    """The database URL with its password replaced, safe to log."""
    try:
        parts = urlsplit(url)
        if not parts.password:
            return url
        host = parts.hostname or ""
        if parts.port:
            host = f"{host}:{parts.port}"
        netloc = f"{parts.username}:***@{host}"
        return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    except ValueError:
        return "<unparseable database url>"


@dataclass(frozen=True, slots=True)
class Settings:
    """Immutable, fully validated view of the environment."""

    # ── application ──
    app_name: str
    app_version: str
    app_env: str  # "development" | "staging" | "production"
    debug: bool
    log_level: str
    enable_docs: bool
    enable_demo: bool

    # ── database ──
    database_url: str
    db_pool_size: int
    db_max_overflow: int
    db_pool_recycle_seconds: int
    db_connect_timeout_seconds: int
    db_echo: bool
    auto_create_tables: bool

    # ── security ──
    api_keys: tuple[str, ...]
    jwt_secret: str
    access_token_minutes: int
    refresh_token_days: int
    signups_open: bool
    cors_origins: tuple[str, ...]
    cors_origin_regex: str | None
    cors_allow_credentials: bool
    allowed_hosts: tuple[str, ...]

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def safe_database_url(self) -> str:
        """Password-free database URL for logs and error messages."""
        return _redact(self.database_url)


def _build_settings() -> Settings:
    app_env = (_get_str("APP_ENV", "development") or "development").lower()
    if app_env not in {"development", "staging", "production"}:
        raise ConfigError(
            f"APP_ENV must be development, staging or production, got {app_env!r}"
        )
    is_production = app_env == "production"

    database_url = _normalise_database_url(_get_str("DATABASE_URL", required=True) or "")
    api_keys = _get_tuple("API_KEYS")
    cors_origins = _get_tuple("CORS_ORIGINS")
    cors_allow_credentials = _get_bool("CORS_ALLOW_CREDENTIALS", False)

    # ── cross-field validation ──────────────────────────────────────────────
    # Each of these is a real production incident caught at boot instead.

    if not api_keys:
        logger.info(
            "API_KEYS is empty. Only the optional service endpoints need it; user "
            "traffic authenticates with JWTs from /api/auth/login."
        )

    # The JWT signing key. Everything a signed-in user can do rests on this one
    # secret, so a default is only tolerable outside production — and even then
    # it is per-process, which logs users out on restart rather than shipping a
    # publicly known key.
    jwt_secret = _get_str("JWT_SECRET")
    if is_production and not jwt_secret:
        raise ConfigError(
            "JWT_SECRET must be set in production. Generate one with:\n"
            '  python -c "import secrets; print(secrets.token_urlsafe(48))"'
        )
    if not jwt_secret:
        jwt_secret = secrets.token_urlsafe(48)
        logger.warning(
            "JWT_SECRET is not set; using a random per-process key. Every restart "
            "invalidates existing sessions. Set JWT_SECRET in backend/.env."
        )
    elif len(jwt_secret) < 32:
        raise ConfigError("JWT_SECRET must be at least 32 characters.")

    if "*" in cors_origins and cors_allow_credentials:
        # The browser rejects this combination anyway, and treating it as
        # 'allow everything with cookies' is how origins get accidentally
        # opened up. Fail loudly instead.
        raise ConfigError(
            "CORS_ORIGINS='*' cannot be combined with CORS_ALLOW_CREDENTIALS=true. "
            "List the exact frontend origins instead."
        )
    if is_production and "*" in cors_origins:
        raise ConfigError(
            "CORS_ORIGINS='*' is not allowed in production. List your frontend "
            "origins explicitly, e.g. https://aevenspace.com,https://www.aevenspace.com"
        )
    if not cors_origins:
        logger.warning("CORS_ORIGINS is empty: no browser origin will be able to call this API.")

    return Settings(
        app_name=_get_str("APP_NAME", "AevenSpace API") or "AevenSpace API",
        app_version=_get_str("APP_VERSION", "1.0.0") or "1.0.0",
        app_env=app_env,
        debug=_get_bool("DEBUG", not is_production),
        log_level=(_get_str("LOG_LEVEL", "INFO") or "INFO").upper(),
        enable_docs=_get_bool("ENABLE_DOCS", True),
        # A harness, not a product surface: off in production unless asked for.
        enable_demo=_get_bool("ENABLE_DEMO", not is_production),
        database_url=database_url,
        db_pool_size=_get_int("DB_POOL_SIZE", 5),
        db_max_overflow=_get_int("DB_MAX_OVERFLOW", 10),
        # Cloud databases (RDS, Neon, PlanetScale, Cloud SQL) and the proxies in
        # front of them close idle connections. Recycling below their timeout is
        # what stops the first request after a quiet period from erroring.
        db_pool_recycle_seconds=_get_int("DB_POOL_RECYCLE_SECONDS", 1800),
        db_connect_timeout_seconds=_get_int("DB_CONNECT_TIMEOUT_SECONDS", 10),
        db_echo=_get_bool("DB_ECHO", False),
        auto_create_tables=_get_bool("AUTO_CREATE_TABLES", False),
        api_keys=api_keys,
        jwt_secret=jwt_secret,
        # Short, because an access token cannot be revoked before it expires.
        access_token_minutes=_get_int("ACCESS_TOKEN_MINUTES", 30),
        refresh_token_days=_get_int("REFRESH_TOKEN_DAYS", 30),
        signups_open=_get_bool("SIGNUPS_OPEN", True),
        cors_origins=cors_origins,
        cors_origin_regex=_get_str("CORS_ORIGIN_REGEX"),
        cors_allow_credentials=cors_allow_credentials,
        allowed_hosts=_get_tuple("ALLOWED_HOSTS", ("*",)),
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """The process-wide settings singleton.

    Cached so that importing it from a request handler costs nothing. Tests
    that change the environment call ``get_settings.cache_clear()``.
    """
    return _build_settings()
