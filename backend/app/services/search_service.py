"""Search across a workspace's pages and block text.

Deliberately portable rather than clever: a case-insensitive ``LIKE`` over
``pages.title`` and ``blocks.plain_text``, which behaves identically on
PostgreSQL, MySQL and SQLite and needs no extra infrastructure.

That is the right trade at this size and the wrong one later. ``LIKE '%term%'``
cannot use a B-tree index, so it scans; fine for thousands of blocks, not for
millions. The upgrade path, when it matters, is a dialect-specific index behind
this same function signature:

* PostgreSQL — a ``tsvector`` column with a GIN index, ranked by ``ts_rank``
* MySQL — a ``FULLTEXT`` index and ``MATCH … AGAINST``
* either — an external index (OpenSearch, Typesense) fed from block writes

The callers do not change; only what happens inside ``search_workspace`` does.
"""

from __future__ import annotations

import re

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.models import Block, Page
from app.schemas.search import SearchHit

MAX_RESULTS = 50
SNIPPET_RADIUS = 60


def _escape_like(term: str) -> str:
    """Neutralise LIKE wildcards in user input.

    Without this, a query of ``%`` matches every document in the workspace —
    not a security hole, but a search box that ignores what you typed.
    """
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _snippet(text: str, term: str) -> str:
    """The matching text with a little context either side."""
    if not text:
        return ""
    match = re.search(re.escape(term), text, re.IGNORECASE)
    if match is None:
        return text[: SNIPPET_RADIUS * 2].strip()

    start = max(0, match.start() - SNIPPET_RADIUS)
    end = min(len(text), match.end() + SNIPPET_RADIUS)
    snippet = text[start:end].strip()
    return f"{'…' if start > 0 else ''}{snippet}{'…' if end < len(text) else ''}"


def search_workspace(
    db: Session,
    workspace_id: str,
    query: str,
    *,
    limit: int = 20,
    include_archived: bool = False,
) -> list[SearchHit]:
    """Pages whose title or body matches ``query``.

    Title matches rank above body matches, and a page appears once however
    many of its blocks match — a result list with the same document eight
    times is worse than useless.
    """
    term = query.strip()
    if not term:
        return []

    limit = max(1, min(limit, MAX_RESULTS))
    pattern = f"%{_escape_like(term)}%"

    def live_pages(statement: Select) -> Select:
        statement = statement.where(
            Page.workspace_id == workspace_id, Page.deleted_at.is_(None)
        )
        if not include_archived:
            statement = statement.where(Page.is_archived.is_(False))
        return statement

    hits: list[SearchHit] = []
    seen: set[str] = set()

    # 1. Title matches first — if someone searches "roadmap" they almost always
    #    want the page called Roadmap, not a paragraph that mentions it.
    title_rows = db.execute(
        live_pages(select(Page).where(Page.title.ilike(pattern, escape="\\")))
        .order_by(func.coalesce(Page.last_edited_at, Page.created_at).desc())
        .limit(limit)
    ).scalars()

    for page in title_rows:
        seen.add(page.id)
        hits.append(
            SearchHit(
                page_id=page.id,
                title=page.title,
                icon=page.icon,
                snippet=_snippet(page.title, term),
                matched_in="title",
                last_edited_at=page.last_edited_at,
            )
        )

    # 2. Body matches, skipping pages already returned.
    if len(hits) < limit:
        body_rows = db.execute(
            live_pages(
                select(Block, Page)
                .join(Page, Block.page_id == Page.id)
                .where(
                    Block.workspace_id == workspace_id,
                    Block.deleted_at.is_(None),
                    Block.plain_text.ilike(pattern, escape="\\"),
                )
            )
            .order_by(func.coalesce(Page.last_edited_at, Page.created_at).desc())
            .limit(limit * 4)  # room to collapse duplicates from one page
        ).all()

        for block, page in body_rows:
            if page.id in seen or len(hits) >= limit:
                continue
            seen.add(page.id)
            hits.append(
                SearchHit(
                    page_id=page.id,
                    title=page.title,
                    icon=page.icon,
                    snippet=_snippet(block.plain_text or "", term),
                    block_id=block.id,
                    matched_in="body",
                    last_edited_at=page.last_edited_at,
                )
            )

    return hits[:limit]
