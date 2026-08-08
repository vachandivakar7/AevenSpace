"""Blocks: the tree, ordering, moves, concurrency and validation."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import Account, make_block


def _texts(page_payload: dict) -> list[str]:
    """Top-level block text, in document order."""
    return [
        block["content"]["rich_text"][0]["text"] if block["content"].get("rich_text") else ""
        for block in page_payload["blocks"]
    ]


def _load(client: TestClient, account: Account, page_id: str) -> dict:
    response = client.get(f"/api/pages/{page_id}", headers=account.headers)
    assert response.status_code == 200, response.text
    return response.json()


# ── creation and ordering ────────────────────────────────────────────────────


def test_a_new_page_starts_empty(client: TestClient, account: Account, page: dict) -> None:
    assert _load(client, account, page["id"])["blocks"] == []


def test_blocks_append_in_order(client: TestClient, account: Account, page: dict) -> None:
    previous = None
    for text in ("First", "Second", "Third"):
        block = make_block(
            client, account, page["id"], text, position={"after_id": previous}
        )
        previous = block["id"]

    assert _texts(_load(client, account, page["id"])) == ["First", "Second", "Third"]


def test_a_block_can_be_inserted_between_two_others(
    client: TestClient, account: Account, page: dict
) -> None:
    first = make_block(client, account, page["id"], "First")
    third = make_block(client, account, page["id"], "Third", position={"after_id": first["id"]})

    make_block(client, account, page["id"], "Second", position={"after_id": first["id"]})

    assert _texts(_load(client, account, page["id"])) == ["First", "Second", "Third"]


def test_after_id_null_puts_the_block_first(
    client: TestClient, account: Account, page: dict
) -> None:
    make_block(client, account, page["id"], "Was first")
    make_block(client, account, page["id"], "Now first", position={"after_id": None})

    assert _texts(_load(client, account, page["id"])) == ["Now first", "Was first"]


def test_inserting_does_not_renumber_the_neighbours(
    client: TestClient, account: Account, page: dict
) -> None:
    """The property fractional ranking exists for: one row written per insert."""
    first = make_block(client, account, page["id"], "First")
    last = make_block(client, account, page["id"], "Last", position={"after_id": first["id"]})

    before = {b["id"]: b["rank"] for b in _load(client, account, page["id"])["blocks"]}
    make_block(client, account, page["id"], "Middle", position={"after_id": first["id"]})
    after = {b["id"]: b["rank"] for b in _load(client, account, page["id"])["blocks"]}

    assert after[first["id"]] == before[first["id"]]
    assert after[last["id"]] == before[last["id"]]


def test_a_client_supplied_id_is_honoured_and_idempotent(
    client: TestClient, account: Account, page: dict
) -> None:
    """Editors create a block the moment Enter is pressed and sync afterwards,
    so the id exists before the server sees it — which also makes a retried
    create a conflict rather than a duplicate."""
    block_id = "11111111-2222-3333-4444-555555555555"
    body = {"id": block_id, "type": "paragraph", "content": {"rich_text": [{"text": "Once"}]}}

    first = client.post(f"/api/pages/{page['id']}/blocks", json=body, headers=account.headers)
    assert first.status_code == 201
    assert first.json()["id"] == block_id

    retry = client.post(f"/api/pages/{page['id']}/blocks", json=body, headers=account.headers)
    assert retry.status_code == 409
    assert len(_load(client, account, page["id"])["blocks"]) == 1


# ── nesting ──────────────────────────────────────────────────────────────────


def test_blocks_nest(client: TestClient, account: Account, page: dict) -> None:
    toggle = make_block(client, account, page["id"], "Parent toggle", type="toggle")
    make_block(
        client, account, page["id"], "Nested child",
        position={"parent_block_id": toggle["id"]},
    )

    loaded = _load(client, account, page["id"])
    assert len(loaded["blocks"]) == 1  # the child is not a root
    assert len(loaded["blocks"][0]["children"]) == 1
    assert loaded["blocks"][0]["children"][0]["content"]["rich_text"][0]["text"] == "Nested child"


def test_a_leaf_type_cannot_take_children(
    client: TestClient, account: Account, page: dict
) -> None:
    divider = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "divider", "content": {}},
        headers=account.headers,
    ).json()

    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={
            "type": "paragraph",
            "content": {"rich_text": [{"text": "child"}]},
            "position": {"parent_block_id": divider["id"]},
        },
        headers=account.headers,
    )
    assert response.status_code == 400


def test_deleting_a_parent_deletes_its_subtree(
    client: TestClient, account: Account, page: dict
) -> None:
    toggle = make_block(client, account, page["id"], "Parent", type="toggle")
    child = make_block(
        client, account, page["id"], "Child", position={"parent_block_id": toggle["id"]}
    )
    make_block(
        client, account, page["id"], "Grandchild", position={"parent_block_id": child["id"]}
    )
    keep = make_block(client, account, page["id"], "Sibling")

    response = client.delete(
        f"/api/workspaces/{account.workspace_id}/blocks/{toggle['id']}",
        headers=account.headers,
    )
    assert response.status_code == 204

    remaining = _load(client, account, page["id"])["blocks"]
    assert [block["id"] for block in remaining] == [keep["id"]]


# ── moving ───────────────────────────────────────────────────────────────────


def test_a_block_can_be_reordered(client: TestClient, account: Account, page: dict) -> None:
    first = make_block(client, account, page["id"], "A")
    second = make_block(client, account, page["id"], "B", position={"after_id": first["id"]})
    third = make_block(client, account, page["id"], "C", position={"after_id": second["id"]})

    # Drag C to the top.
    response = client.post(
        f"/api/workspaces/{account.workspace_id}/blocks/{third['id']}/move",
        json={"after_id": None},
        headers=account.headers,
    )
    assert response.status_code == 200
    assert _texts(_load(client, account, page["id"])) == ["C", "A", "B"]


def test_a_block_can_be_reparented(client: TestClient, account: Account, page: dict) -> None:
    toggle = make_block(client, account, page["id"], "Toggle", type="toggle")
    loose = make_block(client, account, page["id"], "Loose", position={"after_id": toggle["id"]})

    response = client.post(
        f"/api/workspaces/{account.workspace_id}/blocks/{loose['id']}/move",
        json={"parent_block_id": toggle["id"]},
        headers=account.headers,
    )
    assert response.status_code == 200

    loaded = _load(client, account, page["id"])
    assert len(loaded["blocks"]) == 1
    assert loaded["blocks"][0]["children"][0]["id"] == loose["id"]


def test_a_block_cannot_be_moved_into_its_own_descendant(
    client: TestClient, account: Account, page: dict
) -> None:
    """The cycle would detach the whole subtree: the rows survive, nothing
    reaches them, and the user's content is gone from their point of view."""
    parent = make_block(client, account, page["id"], "Parent", type="toggle")
    child = make_block(
        client, account, page["id"], "Child", type="toggle",
        position={"parent_block_id": parent["id"]},
    )

    response = client.post(
        f"/api/workspaces/{account.workspace_id}/blocks/{parent['id']}/move",
        json={"parent_block_id": child["id"]},
        headers=account.headers,
    )
    assert response.status_code == 400


def test_a_block_cannot_be_its_own_parent(
    client: TestClient, account: Account, page: dict
) -> None:
    block = make_block(client, account, page["id"], "Solo", type="toggle")
    response = client.post(
        f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}/move",
        json={"parent_block_id": block["id"]},
        headers=account.headers,
    )
    assert response.status_code == 400


def test_moving_to_another_page_takes_the_subtree(
    client: TestClient, account: Account, page: dict
) -> None:
    """The write the denormalised page_id costs: descendants must follow."""
    parent = make_block(client, account, page["id"], "Parent", type="toggle")
    child = make_block(
        client, account, page["id"], "Child", position={"parent_block_id": parent["id"]}
    )

    destination = client.post(
        f"/api/workspaces/{account.workspace_id}/pages",
        json={"title": "Destination"},
        headers=account.headers,
    ).json()

    response = client.post(
        f"/api/workspaces/{account.workspace_id}/blocks/{parent['id']}/move",
        json={"page_id": destination["id"], "parent_block_id": None},
        headers=account.headers,
    )
    assert response.status_code == 200

    assert _load(client, account, page["id"])["blocks"] == []
    moved = _load(client, account, destination["id"])["blocks"]
    assert len(moved) == 1
    assert moved[0]["children"][0]["id"] == child["id"]
    # The child's denormalised page_id was rewritten, not just the parent's.
    assert moved[0]["children"][0]["page_id"] == destination["id"]


# ── editing and concurrency ──────────────────────────────────────────────────


def test_editing_a_block_bumps_its_version(
    client: TestClient, account: Account, page: dict
) -> None:
    block = make_block(client, account, page["id"], "Draft")
    response = client.patch(
        f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "Final"}]}},
        headers=account.headers,
    )
    assert response.status_code == 200
    assert response.json()["version"] == block["version"] + 1
    assert response.json()["content"]["rich_text"][0]["text"] == "Final"


def test_a_stale_write_is_rejected(client: TestClient, account: Account, page: dict) -> None:
    """Two people editing one block: the second gets a 409 to merge, not a
    silent overwrite of the first."""
    block = make_block(client, account, page["id"], "Original")

    client.patch(
        f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "First writer"}]}},
        headers=account.headers,
    )

    stale = client.patch(
        f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}",
        json={
            "type": "paragraph",
            "content": {"rich_text": [{"text": "Second writer"}]},
            "expected_version": block["version"],  # what they read before
        },
        headers=account.headers,
    )
    assert stale.status_code == 409

    current = _load(client, account, page["id"])["blocks"][0]
    assert current["content"]["rich_text"][0]["text"] == "First writer"


def test_changing_a_paragraph_into_a_todo_keeps_valid_content(
    client: TestClient, account: Account, page: dict
) -> None:
    block = make_block(client, account, page["id"], "Buy milk")
    response = client.patch(
        f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}",
        json={"type": "to_do"},
        headers=account.headers,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["type"] == "to_do"
    assert body["content"]["checked"] is False  # the field a to_do needs
    assert body["content"]["rich_text"][0]["text"] == "Buy milk"  # text survived


# ── validation ───────────────────────────────────────────────────────────────


def test_an_unknown_block_type_is_rejected(
    client: TestClient, account: Account, page: dict
) -> None:
    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "nuclear_reactor", "content": {}},
        headers=account.headers,
    )
    assert response.status_code == 422


def test_a_javascript_link_is_rejected(client: TestClient, account: Account, page: dict) -> None:
    """Stored XSS with a shared blast radius — it renders in every
    collaborator's document."""
    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={
            "type": "paragraph",
            "content": {"rich_text": [{"text": "click", "link": "javascript:alert(1)"}]},
        },
        headers=account.headers,
    )
    assert response.status_code == 422


def test_an_image_without_a_url_is_rejected(
    client: TestClient, account: Account, page: dict
) -> None:
    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "image", "content": {"caption": "no url"}},
        headers=account.headers,
    )
    assert response.status_code == 422


# ── batching ─────────────────────────────────────────────────────────────────


def test_a_batch_applies_atomically(client: TestClient, account: Account, page: dict) -> None:
    doomed = make_block(client, account, page["id"], "Delete me")

    response = client.post(
        f"/api/pages/{page['id']}/blocks/batch",
        json={
            "creates": [
                {"type": "heading_1", "content": {"rich_text": [{"text": "Heading"}]}},
                {"type": "paragraph", "content": {"rich_text": [{"text": "Body"}]}},
            ],
            "deletes": [doomed["id"]],
        },
        headers=account.headers,
    )
    assert response.status_code == 201
    assert len(response.json()) == 2

    assert _texts(_load(client, account, page["id"])) == ["Heading", "Body"]


def test_a_batch_that_fails_writes_nothing(
    client: TestClient, account: Account, page: dict
) -> None:
    """One transaction: a document must never show half an operation."""
    make_block(client, account, page["id"], "Existing")

    response = client.post(
        f"/api/pages/{page['id']}/blocks/batch",
        json={
            "creates": [
                {"type": "paragraph", "content": {"rich_text": [{"text": "Valid"}]}},
                {"type": "image", "content": {}},  # invalid: no url
            ]
        },
        headers=account.headers,
    )
    assert response.status_code == 422
    assert _texts(_load(client, account, page["id"])) == ["Existing"]
