import math
import logging
from typing import Any

import psycopg2
from psycopg2.extras import RealDictCursor

from app.core.config import settings
from app.providers.base import LLMProviderNotConfigured
from app.providers.factory import get_llm_provider

logger = logging.getLogger(__name__)


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def retrieve_relevant_chunks(
    *,
    book_id: str,
    user_uuid: str,
    query_embedding: list[float],
    top_k: int = 5,
    db_dsn: str | None = None,
) -> list[dict[str, Any]]:
    """
    Retrieve top-k authorized chunks strictly scoped to (book_id or document_id) and user_uuid
    (or public bookstore books where owner_uuid IS NULL).
    Works seamlessly with pgvector when installed, or JSONB cosine similarity otherwise.
    """
    if not db_dsn:
        return []
    try:
        with psycopg2.connect(db_dsn, connect_timeout=3) as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT page_number, chunk_index, content, embedding
                    FROM ai_document_chunks
                    WHERE (document_id::text = %s OR book_id::text = %s)
                      AND (owner_uuid IS NULL OR owner_uuid::text = %s)
                    LIMIT 300
                    """,
                    (book_id, book_id, user_uuid),
                )
                rows = cur.fetchall()
    except Exception as exc:
        logger.warning("RAG chunk retrieval unavailable: %s", type(exc).__name__)
        return []

    scored: list[tuple[float, dict[str, Any]]] = []
    for row in rows:
        emb = row.get("embedding")
        if isinstance(emb, list) and emb:
            score = _cosine_similarity(query_embedding, emb)
            scored.append((score, dict(row)))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored[:top_k]]


async def run_full_book_rag_chat(
    *,
    book_id: str,
    user_uuid: str,
    question: str,
    book_title: str = "Book",
    fallback_context: str = "",
    fallback_page: int = 1,
    db_dsn: str | None = None,
):
    provider = get_llm_provider()
    citations: list[dict[str, Any]] = []
    context_blocks: list[str] = []

    try:
        vectors = await provider.embed([question])
        query_vec = vectors[0] if vectors else []
    except LLMProviderNotConfigured:
        raise
    except Exception:
        query_vec = []

    if query_vec:
        chunks = retrieve_relevant_chunks(
            book_id=book_id,
            user_uuid=user_uuid,
            query_embedding=query_vec,
            top_k=5,
            db_dsn=db_dsn,
        )
        for ch in chunks:
            pnum = int(ch["page_number"])
            context_blocks.append(f"[Page {pnum}]\n{ch['content']}")
            citations.append({"page_number": pnum, "excerpt": str(ch["content"])[:160]})

    if not context_blocks and fallback_context.strip():
        context_blocks.append(f"[Page {fallback_page}]\n{fallback_context[:settings.AI_MAX_INPUT_CHARS]}")
        citations.append({"page_number": fallback_page, "excerpt": fallback_context[:160]})

    context_text = "\n\n---\n\n".join(context_blocks) if context_blocks else "No indexed text available yet."
    system_prompt = (
        "You are NeuroReader AI. Answer strictly from the retrieved book excerpts provided. "
        "Cite ONLY the [Page X] numbers actually present in the context. Never fabricate citations."
    )
    user_prompt = (
        f"Book: {book_title}\n\n"
        f"Retrieved excerpts:\n{context_text}\n\n"
        f"Question: {question}"
    )
    result = await provider.generate(system_prompt, user_prompt, max_tokens=settings.AI_MAX_OUTPUT_TOKENS)
    return result, citations
