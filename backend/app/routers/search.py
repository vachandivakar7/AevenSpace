"""Search endpoint."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, status

from app.deps import DbSession, WorkspaceDep
from app.schemas.common import ErrorResponse
from app.schemas.search import SearchResponse
from app.services import search_service

router = APIRouter(
    tags=["search"],
    responses={status.HTTP_401_UNAUTHORIZED: {"model": ErrorResponse}},
)


@router.get(
    "/workspaces/{workspace_id}/search",
    response_model=SearchResponse,
    summary="Search pages and content",
    description=(
        "Matches page titles and block text within one workspace. Title matches "
        "rank first, and a page appears once however many of its blocks match."
    ),
)
def search(
    context: WorkspaceDep,
    db: DbSession,
    q: Annotated[str, Query(min_length=1, max_length=200, description="What to look for.")],
    limit: Annotated[int, Query(ge=1, le=search_service.MAX_RESULTS)] = 20,
    include_archived: Annotated[bool, Query()] = False,
) -> SearchResponse:
    hits = search_service.search_workspace(
        db, context.workspace_id, q, limit=limit, include_archived=include_archived
    )
    return SearchResponse(query=q, total=len(hits), items=hits)
