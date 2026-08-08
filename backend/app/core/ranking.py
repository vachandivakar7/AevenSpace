"""Fractional indexing — how blocks stay ordered without renumbering.

The problem: a page is an ordered list of blocks and a user drags block #500
to position #2. Storing order as integers means rewriting 498 rows, and two
users reordering at once corrupt each other's result.

The fix, used by Notion, Figma and Linear: give each block a *string* rank and
generate a new rank strictly between its neighbours. Inserting is always a
single-row write no matter where it lands, and two concurrent inserts at the
same spot produce different keys rather than a conflict.

Key layout
----------
A rank is a fixed-width integer part followed by an optional fraction::

    00004000        integer 4000, no fraction
    00004000V       integer 4000, fraction .V
    00004001        integer 4001

The integer part is **fixed width**, which is what makes lexicographic string
order identical to numeric order — the database can `ORDER BY rank` with no
special handling.

Why the integer part exists at all: with fractions alone, appending to a
document walks the key toward "ZZZ…", growing it by a character every few
appends. Typing 500 blocks into a page would produce 100-character ranks. With
an integer part, appending is an increment and the key never grows; the
fraction is only spent on inserts *between* two existing neighbours, which is
the one case where some growth is unavoidable in any scheme.

Collation warning
-----------------
`ORDER BY rank` only matches this ordering under a *binary* collation. MySQL's
default (utf8mb4_general_ci) is case-insensitive and PostgreSQL's en_US.UTF-8
applies dictionary rules — both would scramble the sequence. Two defences: the
alphabet is uppercase-only so case folding cannot collide, and
``models.block.RANK_TYPE`` pins an explicit binary collation per dialect.
"""

from __future__ import annotations

# Base 36, uppercase only — see the collation note above. The ASCII order of
# these characters is their numeric order, which is what lets the database sort
# ranks as plain strings.
DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
BASE = len(DIGITS)

# Width of the integer part. 36^8 ≈ 2.8e12 positions — appending once a second
# would take ninety thousand years to exhaust, and the first key starts in the
# middle so prepending has the same headroom.
INTEGER_WIDTH = 8
INTEGER_LIMIT = BASE**INTEGER_WIDTH
FIRST_INTEGER = INTEGER_LIMIT // 2

# Cap on the fraction. Only reached by inserting into the same gap thousands of
# times; at that point the sibling list wants rebalancing rather than a longer
# key.
MAX_FRACTION_LENGTH = 48
MAX_RANK_LENGTH = INTEGER_WIDTH + MAX_FRACTION_LENGTH


class RankError(ValueError):
    """Raised when a rank is malformed or the requested position is not a gap."""


# ── base-36 helpers ──────────────────────────────────────────────────────────


def _encode_integer(value: int) -> str:
    """Fixed-width base-36, zero padded so string order matches numeric order."""
    if not 0 <= value < INTEGER_LIMIT:
        raise RankError(
            "Ran out of integer rank space. The sibling list needs rebalancing "
            "— see rebalance()."
        )
    characters = []
    for _ in range(INTEGER_WIDTH):
        value, remainder = divmod(value, BASE)
        characters.append(DIGITS[remainder])
    return "".join(reversed(characters))


def _decode_integer(text: str) -> int:
    value = 0
    for character in text:
        digit = DIGITS.find(character)
        if digit < 0:
            raise RankError(f"Rank {text!r} contains a character outside the alphabet.")
        value = value * BASE + digit
    return value


def _split(key: str | None, label: str) -> tuple[int, str] | None:
    """Validate a rank and split it into ``(integer, fraction)``."""
    if key is None:
        return None
    if len(key) < INTEGER_WIDTH:
        raise RankError(f"The {label} rank {key!r} is too short to be a rank.")
    if len(key) > MAX_RANK_LENGTH:
        raise RankError(f"The {label} rank is longer than {MAX_RANK_LENGTH} characters.")

    integer_part, fraction = key[:INTEGER_WIDTH], key[INTEGER_WIDTH:]
    for character in fraction:
        if character not in DIGITS:
            raise RankError(f"Rank {key!r} contains a character outside the alphabet.")
    if fraction.endswith(DIGITS[0]):
        # A fraction ending in the lowest digit has no room before it and would
        # hang the walk in _fraction_between. Rejected on the way in as well as
        # never produced on the way out.
        raise RankError(
            f"The {label} rank {key!r} has a fraction ending in {DIGITS[0]!r}, "
            "which is not a valid rank."
        )
    return _decode_integer(integer_part), fraction


def _fraction_between(low: str, high: str | None) -> str:
    """A fraction strictly between ``low`` and ``high``.

    ``low`` is read as 0 when empty; ``high`` of ``None`` is read as 1.0. The
    result never ends in the lowest digit, which is the invariant that keeps
    this terminating.
    """
    result: list[int] = []
    position = 0
    while True:
        low_digit = DIGITS.index(low[position]) if position < len(low) else 0
        high_digit = (
            DIGITS.index(high[position]) if high is not None and position < len(high) else BASE
        )

        # Room for a midpoint? Take it and stop.
        if low_digit + 1 < high_digit:
            result.append((low_digit + high_digit) // 2)
            break

        # Digits are equal or adjacent: copy the lower one and look deeper.
        # This terminates because past the end of `low` its digits read as 0,
        # past the end of `high` they read as BASE, and 0 + 1 < BASE always
        # leaves room.
        result.append(low_digit)
        position += 1

        if position >= MAX_FRACTION_LENGTH:
            raise RankError(
                "Ran out of fraction precision in this gap. The sibling list "
                "needs rebalancing — see rebalance()."
            )

    # The last digit is a strict midpoint above low_digit, so it is at least 1
    # and the no-trailing-zero invariant holds by construction.
    return "".join(DIGITS[digit] for digit in result)


# ── public API ───────────────────────────────────────────────────────────────


def rank_between(before: str | None, after: str | None) -> str:
    """A rank ordering strictly after ``before`` and strictly before ``after``.

    ``None`` means "no neighbour on that side": ``rank_between(None, None)`` is
    the first rank in an empty list, ``rank_between(last, None)`` appends, and
    ``rank_between(None, first)`` prepends.

    >>> first = rank_between(None, None)
    >>> second = rank_between(first, None)
    >>> first < rank_between(first, second) < second
    True
    """
    low = _split(before, "preceding")
    high = _split(after, "following")

    if low is not None and high is not None and before >= after:  # type: ignore[operator]
        raise RankError(
            f"Ranks are out of order: {before!r} must sort before {after!r}. "
            "The caller passed neighbours that are not adjacent."
        )

    # Empty list.
    if low is None and high is None:
        return _encode_integer(FIRST_INTEGER)

    # Append: bump the integer. This is the common case — typing a new block at
    # the end of a page — and it costs nothing in key length.
    if high is None:
        assert low is not None
        return _encode_integer(low[0] + 1)

    # Prepend: step the integer down.
    if low is None:
        return _encode_integer(high[0] - 1)

    low_integer, low_fraction = low
    high_integer, high_fraction = high

    if low_integer == high_integer:
        # Same integer, so the gap lives entirely in the fraction.
        return _encode_integer(low_integer) + _fraction_between(low_fraction, high_fraction or None)

    if high_integer - low_integer > 1:
        # A whole integer sits between them; use it and spend no fraction.
        return _encode_integer((low_integer + high_integer) // 2)

    # Adjacent integers (high == low + 1). Anything sharing `low`'s integer but
    # with a larger fraction is above `before` and still below `after`.
    return _encode_integer(low_integer) + _fraction_between(low_fraction, None)


def rebalance(count: int) -> list[str]:
    """Evenly spaced ranks for ``count`` siblings, for rewriting a degenerate list.

    Repeatedly inserting into one gap grows that fraction a character at a
    time. Nothing breaks, but when the strings get long enough to care about,
    reassign every sibling from this list in a single transaction.
    """
    if count < 0:
        raise RankError("count must not be negative.")
    if count > INTEGER_LIMIT - 2:
        raise RankError("Too many siblings to rebalance into the available rank space.")
    if count == 0:
        return []

    # Spread across the whole integer range so there is room to insert between
    # any two of them afterwards without touching the fraction.
    step = INTEGER_LIMIT // (count + 1)
    return [_encode_integer(step * (index + 1)) for index in range(count)]
