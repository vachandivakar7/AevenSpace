"""Pages: the sidebar tree, nesting, trash and search."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.conftest import Account, make_block


@pytest.fixture(autouse=True)
def _blank_sidebar(client: TestClient, account: Account) -> None:
    """Start from an empty sidebar.

    Signup seeds a "Getting started" page so a new user lands on something
    real. These tests assert on the *whole* sidebar, so the starter page is
    removed first — otherwise every assertion here would carry an unrelated
    entry. Autouse, so it runs before the ``page`` fixture creates its own.
    """
    for existing in client.get(
        f"/api/workspaces/{account.workspace_id}/pages", headers=account.headers
    ).json():
        client.delete(
            f"/api/pages/{existing['id']}", params={"permanent": True}, headers=account.headers
        )


def _sidebar(client: TestClient, account: Account) -> list[dict]:
    response = client.get(
        f"/api/workspaces/{account.workspace_id}/pages", headers=account.headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create(client: TestClient, account: Account, title: str, **extra) -> dict:
    response = client.post(
        f"/api/workspaces/{account.workspace_id}/pages",
        json={"title": title, **extra},
        headers=account.headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_pages_appear_in_creation_order(client: TestClient, account: Account) -> None:
    """Unset position appends. If it meant 'first', the sidebar would build
    itself backwards."""
    for title in ("Alpha", "Beta", "Gamma"):
        _create(client, account, title)

    assert [page["title"] for page in _sidebar(client, account)] == ["Alpha", "Beta", "Gamma"]


def test_pages_nest_in_the_sidebar(client: TestClient, account: Account) -> None:
    parent = _create(client, account, "Engineering")
    _create(client, account, "Runbooks", parent_page_id=parent["id"])
    _create(client, account, "Postmortems", parent_page_id=parent["id"])

    tree = _sidebar(client, account)
    assert len(tree) == 1
    assert [child["title"] for child in tree[0]["children"]] == ["Runbooks", "Postmortems"]


def test_a_page_can_be_moved_under_another(client: TestClient, account: Account) -> None:
    first = _create(client, account, "First")
    second = _create(client, account, "Second")

    response = client.post(
        f"/api/pages/{second['id']}/move",
        json={"parent_page_id": first["id"]},
        headers=account.headers,
    )
    assert response.status_code == 200

    tree = _sidebar(client, account)
    assert len(tree) == 1
    assert tree[0]["children"][0]["title"] == "Second"


def test_a_page_cannot_be_moved_into_its_own_subtree(
    client: TestClient, account: Account
) -> None:
    parent = _create(client, account, "Parent")
    child = _create(client, account, "Child", parent_page_id=parent["id"])

    response = client.post(
        f"/api/pages/{parent['id']}/move",
        json={"parent_page_id": child["id"]},
        headers=account.headers,
    )
    assert response.status_code == 400


def test_a_page_loads_with_its_blocks(client: TestClient, account: Account, page: dict) -> None:
    make_block(client, account, page["id"], "Hello")

    response = client.get(f"/api/pages/{page['id']}", headers=account.headers)
    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Product roadmap"
    assert body["blocks"][0]["content"]["rich_text"][0]["text"] == "Hello"


def test_renaming_a_page_bumps_its_version(
    client: TestClient, account: Account, page: dict
) -> None:
    response = client.patch(
        f"/api/pages/{page['id']}", json={"title": "Renamed"}, headers=account.headers
    )
    assert response.status_code == 200
    assert response.json()["title"] == "Renamed"
    assert response.json()["version"] == page["version"] + 1


def test_a_stale_page_write_is_rejected(
    client: TestClient, account: Account, page: dict
) -> None:
    client.patch(f"/api/pages/{page['id']}", json={"title": "First"}, headers=account.headers)

    stale = client.patch(
        f"/api/pages/{page['id']}",
        json={"title": "Second", "expected_version": page["version"]},
        headers=account.headers,
    )
    assert stale.status_code == 409


def test_archiving_removes_a_page_from_the_sidebar(
    client: TestClient, account: Account, page: dict
) -> None:
    client.patch(f"/api/pages/{page['id']}", json={"is_archived": True}, headers=account.headers)

    assert _sidebar(client, account) == []
    # Archived is not deleted — still reachable by link, as in Notion.
    assert client.get(f"/api/pages/{page['id']}", headers=account.headers).status_code == 200


# ── trash ────────────────────────────────────────────────────────────────────


def test_trashing_a_page_hides_it_and_its_subpages(
    client: TestClient, account: Account
) -> None:
    parent = _create(client, account, "Parent")
    _create(client, account, "Child", parent_page_id=parent["id"])
    make_block(client, account, parent["id"], "Some content")

    response = client.delete(f"/api/pages/{parent['id']}", headers=account.headers)
    assert response.status_code == 200
    body = response.json()
    assert body["permanent"] is False
    assert body["affected_pages"] == 2
    assert body["affected_blocks"] == 1

    assert _sidebar(client, account) == []
    assert client.get(f"/api/pages/{parent['id']}", headers=account.headers).status_code == 404


def test_a_trashed_page_can_be_restored(client: TestClient, account: Account) -> None:
    parent = _create(client, account, "Parent")
    _create(client, account, "Child", parent_page_id=parent["id"])
    make_block(client, account, parent["id"], "Recoverable content")

    client.delete(f"/api/pages/{parent['id']}", headers=account.headers)

    trash = client.get(
        f"/api/workspaces/{account.workspace_id}/trash", headers=account.headers
    ).json()
    assert len(trash) == 2

    restored = client.post(
        f"/api/workspaces/{account.workspace_id}/trash/{parent['id']}/restore",
        headers=account.headers,
    )
    assert restored.status_code == 200

    tree = _sidebar(client, account)
    assert len(tree) == 1
    assert tree[0]["children"][0]["title"] == "Child"

    loaded = client.get(f"/api/pages/{parent['id']}", headers=account.headers).json()
    assert loaded["blocks"][0]["content"]["rich_text"][0]["text"] == "Recoverable content"


def test_permanent_deletion_cannot_be_restored(client: TestClient, account: Account) -> None:
    page = _create(client, account, "Doomed")
    make_block(client, account, page["id"], "Gone forever")

    response = client.delete(
        f"/api/pages/{page['id']}", params={"permanent": True}, headers=account.headers
    )
    assert response.status_code == 200
    assert response.json()["permanent"] is True

    assert client.get(
        f"/api/workspaces/{account.workspace_id}/trash", headers=account.headers
    ).json() == []
    assert (
        client.post(
            f"/api/workspaces/{account.workspace_id}/trash/{page['id']}/restore",
            headers=account.headers,
        ).status_code
        == 404
    )


# ── search ───────────────────────────────────────────────────────────────────


def _search(client: TestClient, account: Account, query: str) -> dict:
    response = client.get(
        f"/api/workspaces/{account.workspace_id}/search",
        params={"q": query},
        headers=account.headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_search_finds_a_page_by_title(client: TestClient, account: Account) -> None:
    _create(client, account, "Quarterly roadmap")
    results = _search(client, account, "roadmap")

    assert results["total"] == 1
    assert results["items"][0]["matched_in"] == "title"


def test_search_finds_text_inside_blocks(
    client: TestClient, account: Account, page: dict
) -> None:
    make_block(client, account, page["id"], "We should migrate to Postgres in Q3")
    results = _search(client, account, "Postgres")

    assert results["total"] == 1
    hit = results["items"][0]
    assert hit["matched_in"] == "body"
    assert "Postgres" in hit["snippet"]


def test_search_is_case_insensitive(client: TestClient, account: Account, page: dict) -> None:
    make_block(client, account, page["id"], "Kubernetes migration")
    assert _search(client, account, "kubernetes")["total"] == 1


def test_a_page_appears_once_however_many_blocks_match(
    client: TestClient, account: Account, page: dict
) -> None:
    for _ in range(5):
        make_block(client, account, page["id"], "duplicate term here")

    results = _search(client, account, "duplicate term")
    assert results["total"] == 1


def test_a_wildcard_query_does_not_match_everything(
    client: TestClient, account: Account, page: dict
) -> None:
    """Unescaped, '%' in a LIKE returns the whole workspace."""
    make_block(client, account, page["id"], "ordinary content")
    assert _search(client, account, "%")["total"] == 0


def test_trashed_content_is_not_searchable(client: TestClient, account: Account) -> None:
    page = _create(client, account, "Secret plans")
    make_block(client, account, page["id"], "confidential")

    client.delete(f"/api/pages/{page['id']}", headers=account.headers)

    assert _search(client, account, "confidential")["total"] == 0
    assert _search(client, account, "Secret")["total"] == 0
