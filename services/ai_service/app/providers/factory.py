from app.core.config import settings
from app.providers.base import LLMProvider
from app.providers.gemini import GeminiProvider
from app.providers.groq import GroqProvider
from app.providers.openai import OpenAIProvider


def get_llm_provider() -> LLMProvider:
    provider = settings.AI_PROVIDER.lower()
    if provider == "groq":
        return GroqProvider()
    if provider == "openai":
        return OpenAIProvider()
    return GeminiProvider()
