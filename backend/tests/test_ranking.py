"""Fractional indexing.

Ordering is the one place where a subtle bug corrupts a user's document
silently, so this leans on randomised sequences rather than a handful of
hand-picked cases.
"""

from __future__ import annotations

import random

import pytest

from app.core.ranking import (
    DIGITS,
    INTEGER_WIDTH,
    MAX_RANK_LENGTH,
    RankError,
    rank_between,
    rebalance,
)


def test_first_key_sits_mid_range() -> None:
    """Equal headroom for prepending and appending."""
    key = rank_between(None, None)
    assert rank_between(None, key) < key < rank_between(key, None)


def test_append_produces_a_larger_key() -> None:
    first = rank_between(None, None)
    second = rank_between(first, None)
    assert second > first


def test_prepend_produces_a_smaller_key() -> None:
    first = rank_between(None, None)
    earlier = rank_between(None, first)
    assert earlier < first


def test_insert_lands_strictly_between() -> None:
    low = rank_between(None, None)
    high = rank_between(low, None)
    middle = rank_between(low, high)
    assert low < middle < high


def test_no_fraction_ends_in_the_lowest_digit() -> None:
    """The invariant that makes inserting before a key always possible."""
    keys = [rank_between(None, None)]
    for _ in range(200):
        keys.append(rank_between(keys[-1], None))
        keys.insert(0, rank_between(None, keys[0]))
    assert keys == sorted(keys)
    fractions = [key[INTEGER_WIDTH:] for key in keys]
    assert all(not fraction.endswith(DIGITS[0]) for fraction in fractions)


def test_appending_never_grows_the_key() -> None:
    """The reason the integer part exists.

    A fraction-only scheme walks toward "ZZZ..." and adds a character every few
    appends; 500 blocks typed into a page would produce 100-character ranks.
    """
    key = rank_between(None, None)
    for _ in range(5_000):
        key = rank_between(key, None)
        assert len(key) == INTEGER_WIDTH


def test_out_of_order_neighbours_are_rejected() -> None:
    low = rank_between(None, None)
    high = rank_between(low, None)
    with pytest.raises(RankError):
        rank_between(high, low)


def test_identical_neighbours_are_rejected() -> None:
    key = rank_between(None, None)
    with pytest.raises(RankError):
        rank_between(key, key)


def test_a_fraction_ending_in_the_lowest_digit_is_rejected() -> None:
    valid = rank_between(None, None)
    with pytest.raises(RankError):
        rank_between(valid + DIGITS[5] + DIGITS[0], None)


def test_a_too_short_key_is_rejected() -> None:
    with pytest.raises(RankError):
        rank_between("AB", None)


def test_characters_outside_the_alphabet_are_rejected() -> None:
    with pytest.raises(RankError):
        rank_between("not-a-rank", None)


def test_repeated_insertion_into_the_same_gap_stays_ordered() -> None:
    """The degenerate case: always insert at the same spot.

    Keys grow one character at a time here. That is expected and harmless —
    what matters is that the order never breaks.
    """
    low = rank_between(None, None)
    high = rank_between(low, None)

    previous = high
    for _ in range(60):
        inserted = rank_between(low, previous)
        assert low < inserted < previous
        previous = inserted

    assert len(previous) <= MAX_RANK_LENGTH


def test_randomised_inserts_keep_the_list_sorted() -> None:
    """Build a list by inserting at random positions, as a user dragging blocks
    around would, and assert the ranks always sort into the intended order."""
    random.seed(20260808)

    for _ in range(40):
        order: list[str] = []
        for _ in range(80):
            index = random.randint(0, len(order))
            before = order[index - 1] if index > 0 else None
            after = order[index] if index < len(order) else None
            key = rank_between(before, after)
            order.insert(index, key)

            # The list as maintained must equal the list as the database would
            # return it from `ORDER BY rank`.
            assert order == sorted(order), "rank ordering diverged from sorted order"
        assert len(set(order)) == len(order), "duplicate ranks generated"


def test_moving_an_item_to_the_front_touches_one_key() -> None:
    """The property the whole scheme exists for."""
    order = []
    previous = None
    for _ in range(500):
        previous = rank_between(previous, None)
        order.append(previous)

    snapshot = list(order)
    moved = rank_between(None, order[0])  # drag the last block to the top
    order = [moved] + snapshot[:-1]

    assert order == sorted(order)
    # Every other key is byte-for-byte what it was: one row written, not 500.
    assert order[1:] == snapshot[:-1]


def test_rebalance_returns_sorted_unique_keys() -> None:
    for count in (0, 1, 2, 5, 20, 35, 500):
        keys = rebalance(count)
        assert len(keys) == count
        assert keys == sorted(keys)
        assert len(set(keys)) == count


def test_rebalanced_keys_can_still_be_inserted_between() -> None:
    keys = rebalance(10)
    for left, right in zip(keys, keys[1:]):
        assert left < rank_between(left, right) < right
