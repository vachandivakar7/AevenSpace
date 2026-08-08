"""Tests for the public health endpoint and the CORS configuration."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_health_is_public_and_reports_ok(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"] == "connected"
    assert body["uptime_seconds"] >= 0


def test_health_carries_a_request_id(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.headers["X-Request-ID"]


def test_health_reuses_an_upstream_request_id(client: TestClient) -> None:
    response = client.get("/api/health", headers={"X-Request-ID": "trace-abc-123"})
    assert response.headers["X-Request-ID"] == "trace-abc-123"


def test_cors_allows_the_configured_origin(client: TestClient) -> None:
    response = client.options(
        "/api/tasks",
        headers={
            "Origin": "https://aevenspace.com",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-api-key",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "https://aevenspace.com"


def test_cors_rejects_an_unknown_origin(client: TestClient) -> None:
    response = client.options(
        "/api/tasks",
        headers={
            "Origin": "https://not-my-site.example",
            "Access-Control-Request-Method": "POST",
        },
    )

    # Starlette answers the preflight, but without the allow-origin header the
    # browser blocks the real request.
    assert "access-control-allow-origin" not in response.headers


def test_openapi_schema_is_served(client: TestClient) -> None:
    response = client.get("/openapi.json")
    assert response.status_code == 200
    assert "/api/tasks" in response.json()["paths"]
