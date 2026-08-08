"""Block contracts, including per-type validation of ``content``.

The database stores ``content`` as JSON because a paragraph, a checkbox and an
image genuinely have different shapes. Schemaless in storage is not the same as
unvalidated at the edge: every write goes through ``validate_content`` below,
which knows what each block type is allowed to carry.

The rich-text representation mirrors Notion's: a run of text is a list of
spans, each with its own annotations, so **bold** inside a sentence is one
block with two spans rather than nested markup.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import BlockType
from app.schemas.common import ORMModel

MAX_TEXT_LENGTH = 20_000
MAX_SPANS = 200

BlockId = Annotated[str, Field(min_length=1, max_length=36)]


class Annotations(BaseModel):
    """Inline formatting on a span of text."""

    model_config = ConfigDict(extra="forbid")

    bold: bool = False
    italic: bool = False
    strikethrough: bool = False
    underline: bool = False
    code: bool = False
    color: Annotated[str, Field(max_length=32)] = "default"


class TextSpan(BaseModel):
    """One run of uniformly formatted text."""

    model_config = ConfigDict(extra="forbid")

    text: Annotated[str, Field(max_length=MAX_TEXT_LENGTH)]
    annotations: Annotations = Field(default_factory=Annotations)
    link: Annotated[str, Field(max_length=2048)] | None = None

    @field_validator("link")
    @classmethod
    def safe_link(cls, value: str | None) -> str | None:
        """Only http(s) and mailto.

        A ``javascript:`` link here is rendered into every collaborator's
        document — stored XSS with a shared blast radius.
        """
        if value is None:
            return None
        if not re.match(r"^(https?://|mailto:)", value, re.IGNORECASE):
            raise ValueError("Links must be http(s) or mailto.")
        return value


RichText = Annotated[list[TextSpan], Field(max_length=MAX_SPANS)]


# ── per-type content shapes ──────────────────────────────────────────────────


class TextContent(BaseModel):
    """Paragraphs, headings, list items, quotes, toggles."""

    model_config = ConfigDict(extra="forbid")
    rich_text: RichText = Field(default_factory=list)
    color: Annotated[str, Field(max_length=32)] = "default"


class ToDoContent(TextContent):
    checked: bool = False


class CalloutContent(TextContent):
    icon: Annotated[str, Field(max_length=64)] = "💡"


class CodeContent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rich_text: RichText = Field(default_factory=list)
    language: Annotated[str, Field(max_length=40)] = "plain text"
    caption: Annotated[str, Field(max_length=2000)] = ""


class MediaContent(BaseModel):
    """Images and bookmarks."""

    model_config = ConfigDict(extra="forbid")
    url: Annotated[str, Field(max_length=2048)]
    caption: Annotated[str, Field(max_length=2000)] = ""

    @field_validator("url")
    @classmethod
    def safe_url(cls, value: str) -> str:
        if not re.match(r"^https?://", value, re.IGNORECASE):
            raise ValueError("url must be an http(s) URL.")
        return value


class EmptyContent(BaseModel):
    """Dividers, columns, tables — structure with nothing of their own."""

    model_config = ConfigDict(extra="forbid")


class ChildPageContent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page_id: BlockId
    title: Annotated[str, Field(max_length=500)] = "Untitled"


#: Which model validates which block type.
CONTENT_MODELS: dict[BlockType, type[BaseModel]] = {
    BlockType.PARAGRAPH: TextContent,
    BlockType.HEADING_1: TextContent,
    BlockType.HEADING_2: TextContent,
    BlockType.HEADING_3: TextContent,
    BlockType.BULLETED_LIST_ITEM: TextContent,
    BlockType.NUMBERED_LIST_ITEM: TextContent,
    BlockType.QUOTE: TextContent,
    BlockType.TOGGLE: TextContent,
    BlockType.TO_DO: ToDoContent,
    BlockType.CALLOUT: CalloutContent,
    BlockType.CODE: CodeContent,
    BlockType.IMAGE: MediaContent,
    BlockType.BOOKMARK: MediaContent,
    BlockType.DIVIDER: EmptyContent,
    BlockType.TABLE: EmptyContent,
    BlockType.TABLE_ROW: TextContent,
    BlockType.COLUMN_LIST: EmptyContent,
    BlockType.COLUMN: EmptyContent,
    BlockType.CHILD_PAGE: ChildPageContent,
}


def validate_content(block_type: BlockType, content: dict[str, Any]) -> dict[str, Any]:
    """Validate ``content`` against its block type and return it normalised.

    Raises ``ValueError`` (which FastAPI surfaces as a 422) when the payload
    does not match the type — an image without a url, a to_do with a string
    where ``checked`` belongs.
    """
    model = CONTENT_MODELS.get(block_type)
    if model is None:
        raise ValueError(f"Unsupported block type {block_type.value!r}.")
    return model.model_validate(content or {}).model_dump(mode="json")


def extract_plain_text(content: dict[str, Any]) -> str:
    """Flatten a block's rich text for search and previews."""
    spans = content.get("rich_text") if isinstance(content, dict) else None
    if not isinstance(spans, list):
        return ""
    parts = [
        span["text"]
        for span in spans
        if isinstance(span, dict) and isinstance(span.get("text"), str)
    ]
    return "".join(parts).strip()


# ── requests ─────────────────────────────────────────────────────────────────


class BlockPosition(BaseModel):
    """Where a block goes.

    ``after_id`` names the sibling it follows. The client never sends an index —
    indices go stale the moment a collaborator inserts something, whereas
    "after this block" stays meaningful.

    Three cases, and the distinction between the last two matters:

    * ``{"after_id": "abc"}`` — directly after block ``abc``
    * ``{"after_id": null}`` — explicitly first among its siblings
    * field omitted entirely — append to the end

    Conflating the last two is a real bug: a batch of creates that each default
    to "first" arrives in the document **reversed**, because each one lands
    above the one before it.
    """

    model_config = ConfigDict(extra="forbid")

    parent_block_id: BlockId | None = None
    after_id: BlockId | None = None

    @property
    def appends(self) -> bool:
        """True when no position was named, so the block goes at the end.

        ``model_fields_set`` holds the fields the client actually sent, which
        is the only way to tell an omitted ``after_id`` from an explicit null.
        """
        return "after_id" not in self.model_fields_set


class BlockCreateRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "type": "to_do",
                "content": {"rich_text": [{"text": "Ship the editor"}], "checked": False},
                "position": {"after_id": None},
            }
        },
    )

    #: Client-generated ids make a retried create idempotent instead of
    #: producing a duplicate block.
    id: BlockId | None = None
    type: BlockType = BlockType.PARAGRAPH
    content: dict[str, Any] = Field(default_factory=dict)
    position: BlockPosition = Field(default_factory=BlockPosition)

    @model_validator(mode="after")
    def content_matches_type(self) -> "BlockCreateRequest":
        self.content = validate_content(self.type, self.content)
        return self


class BlockUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: BlockType | None = None
    content: dict[str, Any] | None = None
    #: The version the client last read. Omit to force the write through.
    expected_version: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def content_matches_type(self) -> "BlockUpdateRequest":
        # Changing a paragraph to a to_do while sending paragraph content is a
        # real case, so validate against the *new* type when one is given.
        if self.content is not None and self.type is not None:
            self.content = validate_content(self.type, self.content)
        return self


class BlockMoveRequest(BaseModel):
    """Reparent and/or reorder. One row is written."""

    model_config = ConfigDict(extra="forbid")

    parent_block_id: BlockId | None = None
    after_id: BlockId | None = None
    #: Move to a different page entirely; the subtree follows.
    page_id: BlockId | None = None


class BlockBatchRequest(BaseModel):
    """Several block writes applied atomically.

    An editor produces bursts — pressing Enter splits a paragraph and creates
    another. Sending them as one transaction keeps the document consistent and
    replaces a round trip per keystroke with one per burst.
    """

    model_config = ConfigDict(extra="forbid")

    creates: list[BlockCreateRequest] = Field(default_factory=list, max_length=200)
    deletes: list[BlockId] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def not_empty(self) -> "BlockBatchRequest":
        if not self.creates and not self.deletes:
            raise ValueError("A batch must contain at least one operation.")
        return self


# ── responses ────────────────────────────────────────────────────────────────


class BlockResponse(ORMModel):
    id: str
    page_id: str
    parent_block_id: str | None
    type: BlockType
    content: dict[str, Any]
    rank: str
    version: int
    created_by: str
    last_edited_by: str | None
    created_at: datetime
    updated_at: datetime
    #: Populated when the tree is assembled; empty for a single-block response.
    children: list["BlockResponse"] = Field(default_factory=list)

    @field_validator("created_at", "updated_at")
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        return cls._normalise_timestamps(value)  # type: ignore[return-value]


BlockResponse.model_rebuild()


class BlockEvent(BaseModel):
    """What a websocket subscriber receives when a page changes."""

    type: Literal["block.created", "block.updated", "block.moved", "block.deleted", "page.updated"]
    page_id: str
    block_id: str | None = None
    actor_id: str
    #: Full block for creates and updates; omitted for deletes.
    block: BlockResponse | None = None
    at: datetime
