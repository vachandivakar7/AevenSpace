"""Password hashing.

scrypt from the standard library — no bcrypt/argon2 dependency, and unlike
those two it is memory-hard, which is what makes GPU cracking expensive rather
than merely slow.

Stored format is self-describing so the parameters can be raised later without
invalidating existing hashes:

    scrypt$16384$8$1$<salt-b64>$<hash-b64>

``needs_rehash`` reports when a stored hash was made with weaker parameters
than the current ones; call it after a successful login and transparently
upgrade the row while the plaintext is in hand.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets

# ~16 MB of memory per hash (128 * r * n). Comfortably above the point where
# GPU attacks stop being cheap, and around 60 ms on a normal server — slow
# enough to matter for an attacker, fast enough that login feels instant.
SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
SALT_BYTES = 16
KEY_BYTES = 32

# scrypt needs 128 * r * n bytes; OpenSSL's default ceiling is lower than that,
# so state the budget explicitly instead of relying on the default.
MAX_MEMORY = 128 * SCRYPT_R * SCRYPT_N * 2

PREFIX = "scrypt"

# Guards against a client posting a megabyte of text as a password and making
# the server chew through it — a trivially cheap denial of service otherwise.
MAX_PASSWORD_BYTES = 1024
MIN_PASSWORD_LENGTH = 8


class PasswordError(ValueError):
    """Raised when a password or stored hash is unusable."""


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def _unb64(encoded: str) -> bytes:
    return base64.b64decode(encoded.encode("ascii"))


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    encoded = password.encode("utf-8")
    if len(encoded) > MAX_PASSWORD_BYTES:
        raise PasswordError("Password is too long.")
    return hashlib.scrypt(
        encoded, salt=salt, n=n, r=r, p=p, dklen=KEY_BYTES, maxmem=MAX_MEMORY
    )


def hash_password(password: str) -> str:
    """Hash a password for storage. Each call uses a fresh random salt, so the
    same password never produces the same hash twice."""
    if len(password) < MIN_PASSWORD_LENGTH:
        raise PasswordError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")

    salt = secrets.token_bytes(SALT_BYTES)
    derived = _derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P)
    return f"{PREFIX}${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(derived)}"


def verify_password(password: str, stored: str) -> bool:
    """Check a password against a stored hash.

    Returns ``False`` for a malformed hash rather than raising: a corrupt row
    must fail the login, not crash the endpoint.
    """
    try:
        scheme, n_raw, r_raw, p_raw, salt_raw, hash_raw = stored.split("$")
        if scheme != PREFIX:
            return False
        derived = _derive(password, _unb64(salt_raw), int(n_raw), int(r_raw), int(p_raw))
    except (ValueError, TypeError, MemoryError):
        return False

    # Constant-time: never leak how much of the hash matched.
    return hmac.compare_digest(derived, _unb64(hash_raw))


def needs_rehash(stored: str) -> bool:
    """True when the hash was made with weaker parameters than today's."""
    try:
        scheme, n_raw, r_raw, p_raw, _, _ = stored.split("$")
    except ValueError:
        return True
    if scheme != PREFIX:
        return True
    return (int(n_raw), int(r_raw), int(p_raw)) != (SCRYPT_N, SCRYPT_R, SCRYPT_P)
