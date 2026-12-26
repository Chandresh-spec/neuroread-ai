from app.core.config import settings
from app.providers.base import LLMResult
from app.providers.factory import get_llm_provider
from app.schemas.ai import PageChatRequest, SelectedTextRequest

SYSTEM_PROMPT = (
    "You are NeuroReader AI, a calm, accurate reading assistant inside a digital book reader. "
    "Answer clearly, concisely, and faithfully based ONLY on the provided text. "
    "Never fabricate quotes, facts, or page numbers."
)


async def run_selected_text_action(action: str, req: SelectedTextRequest) -> LLMResult:
    text = req.selected_text[: settings.AI_MAX_INPUT_CHARS]
    if action == "simplify":
        prompt = f"Simplify the following passage from page {req.page_number} into clear, plain language:\n\n{text}"
    elif action == "explain":
        prompt = f"Explain what the following passage from page {req.page_number} means in simple terms:\n\n{text}"
    elif action == "summarize":
        prompt = f"Summarize the core takeaway of the following passage from page {req.page_number} in 2–4 concise sentences:\n\n{text}"
    elif action == "translate":
        lang = req.target_language or "English"
        prompt = f"Translate the following passage accurately into {lang}:\n\n{text}"
    elif action == "example":
        prompt = f"Give one clear, practical real-world example illustrating the idea in this passage from page {req.page_number}:\n\n{text}"
    else:
        question = req.question or "Explain this passage."
        prompt = f"Passage from page {req.page_number}:\n{text}\n\nUser question: {question}"

    provider = get_llm_provider()
    return await provider.generate(SYSTEM_PROMPT, prompt, max_tokens=settings.AI_MAX_OUTPUT_TOKENS)


async def run_page_chat(req: PageChatRequest) -> LLMResult:
    context = req.page_text[: settings.AI_MAX_INPUT_CHARS]
    prompt = (
        f"Book: {req.book_title}\n"
        f"Current page: {req.page_number}\n\n"
        f"Page text:\n{context}\n\n"
        f"Question: {req.question}\n\n"
        f"Answer based on the page text above. If the answer isn't present on this page, say so clearly."
    )
    provider = get_llm_provider()
    return await provider.generate(SYSTEM_PROMPT, prompt, max_tokens=settings.AI_MAX_OUTPUT_TOKENS)
