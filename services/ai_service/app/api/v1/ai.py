import httpx
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.security import get_current_user
from app.providers.base import LLMProviderNotConfigured
from app.schemas.ai import AIResponse, BookChatRequest, Citation, PageChatRequest, SelectedTextRequest
from app.services.ai_service import run_page_chat, run_selected_text_action
from app.services.rag_service import run_full_book_rag_chat

router = APIRouter(prefix="/api/ai", tags=["ai"])


async def _handle_selected_text(action: str, req: SelectedTextRequest) -> AIResponse:
    try:
        result = await run_selected_text_action(action, req)
    except LLMProviderNotConfigured as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": {"code": "AI_PROVIDER_NOT_CONFIGURED", "message": str(exc)}},
        )
    except httpx.HTTPError:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "AI_PROVIDER_ERROR", "message": "AI provider request failed."}},
        )

    return AIResponse(
        answer=result.text,
        action=action,
        provider=result.provider,
        model=result.model,
        input_tokens=result.input_tokens,
        output_tokens=result.output_tokens,
        citations=[Citation(page_number=req.page_number, excerpt=req.selected_text[:160])],
    )


@router.post("/selected-text/simplify", response_model=AIResponse)
async def simplify_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("simplify", req)


@router.post("/selected-text/explain", response_model=AIResponse)
async def explain_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("explain", req)


@router.post("/selected-text/translate", response_model=AIResponse)
async def translate_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("translate", req)


@router.post("/selected-text/summarize", response_model=AIResponse)
async def summarize_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("summarize", req)


@router.post("/selected-text/example", response_model=AIResponse)
async def example_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("example", req)


@router.post("/selected-text/ask", response_model=AIResponse)
async def ask_selected_text(req: SelectedTextRequest, user: dict = Depends(get_current_user)):
    return await _handle_selected_text("ask", req)


@router.post("/books/{book_id}/page-chat", response_model=AIResponse)
async def book_page_chat(
    book_id: str,
    req: PageChatRequest,
    user: dict = Depends(get_current_user),
):
    try:
        result = await run_page_chat(req)
    except LLMProviderNotConfigured as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": {"code": "AI_PROVIDER_NOT_CONFIGURED", "message": str(exc)}},
        )
    except httpx.HTTPError:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "AI_PROVIDER_ERROR", "message": "AI provider request failed."}},
        )

    return AIResponse(
        answer=result.text,
        action="page_chat",
        provider=result.provider,
        model=result.model,
        input_tokens=result.input_tokens,
        output_tokens=result.output_tokens,
        citations=[Citation(page_number=req.page_number)],
    )


@router.post("/books/{book_id}/chat", response_model=AIResponse)
async def book_rag_chat(
    book_id: str,
    req: BookChatRequest,
    user: dict = Depends(get_current_user),
):
    try:
        result, raw_citations = await run_full_book_rag_chat(
            book_id=book_id,
            user_uuid=user["user_uuid"],
            question=req.question,
            book_title=req.book_title,
            fallback_context=req.fallback_context,
            fallback_page=req.fallback_page,
        )
    except LLMProviderNotConfigured as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"error": {"code": "AI_PROVIDER_NOT_CONFIGURED", "message": str(exc)}},
        )
    except httpx.HTTPError:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"error": {"code": "AI_PROVIDER_ERROR", "message": "AI provider request failed."}},
        )

    return AIResponse(
        answer=result.text,
        action="book_chat",
        provider=result.provider,
        model=result.model,
        input_tokens=result.input_tokens,
        output_tokens=result.output_tokens,
        citations=[Citation(**c) for c in raw_citations],
    )


@router.get("/books/{book_id}/summary")
async def book_summary(book_id: str, user: dict = Depends(get_current_user)):
    return {
        "book_id": book_id,
        "status": "indexing_required",
        "message": "Run PDF indexing to generate a full-book summary.",
    }


@router.get("/books/{book_id}/chapters")
async def book_chapters(book_id: str, user: dict = Depends(get_current_user)):
    return {"book_id": book_id, "chapters": []}
