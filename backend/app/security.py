"""Authentication for the non-public endpoints.

A shared API key sent in the ``X-API-Key`` header. This is the right weight for
a first-party frontend calling its own backend: no session state, no token
refresh, nothing to leak from the browser as long as the calls originate from
your own server-side code or a trusted client.

Two properties worth stating explicitly:

* **Constant-time comparison.** ``secrets.compare_digest`` does not return
  early on the first differing byte, so an attacker cannot recover the key one
  character at a time by measuring response times.
* **Fail closed.** If no keys are configured the dependency rejects every
  request. A misconfigured deployment is unavailable, never open.

If you later need per-user authorisation (a student may only read their own
tasks) this is the seam to replace: swap the dependency for one that verifies a
Firebase ID token and returns the uid, and the routers keep their signatures.
"""

from __future__ import annotations

import hashlib
import logging
import secrets

from fastapi import Depends, HTTPException, Security, status
from fastapi.security import APIKeyHeader

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)

API_KEY_HEADER_NAME = "X-API-Key"

# auto_error=False so this module controls the failure response and its shape,
# rather than FastAPI raising a bare 403 with a different body than every other
# error the API returns.
_api_key_header = APIKeyHeader(
    name=API_KEY_HEADER_NAME,
    auto_error=False,
    description="Shared secret issued to the frontend. Sent on every write request.",
)


def key_fingerprint(api_key: str) -> str:
    """First 8 hex chars of the key's SHA-256.

    Enough to tell two keys apart in logs and to trace which client made a
    call; useless to anyone who obtains it.
    """
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:8]


def _unauthorised(message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=message,
        # Tells a spec-compliant client how to authenticate, and stops browsers
        # from popping a Basic-auth dialog.
        headers={"WWW-Authenticate": f'ApiKey realm="api", header="{API_KEY_HEADER_NAME}"'},
    )


def require_api_key(
    api_key: str | None = Security(_api_key_header),
    settings: Settings = Depends(get_settings),
) -> str:
    """FastAPI dependency guarding authenticated routes.

    Returns the key's fingerprint so handlers and log lines can identify the
    caller without ever touching the secret itself.
    """
    if not settings.api_keys:
        logger.error("Rejected an authenticated request: API_KEYS is not configured.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured on this server.",
        )

    if not api_key:
        raise _unauthorised(f"Missing {API_KEY_HEADER_NAME} header.")

    for known_key in settings.api_keys:
        try:
            if secrets.compare_digest(api_key, known_key):
                return key_fingerprint(known_key)
        except TypeError:
            # compare_digest rejects non-ASCII str operands. A key that cannot
            # be compared is a key that does not match.
            break

    logger.warning("Rejected an authenticated request: unrecognised API key.")
    raise _unauthorised("Invalid API key.")
