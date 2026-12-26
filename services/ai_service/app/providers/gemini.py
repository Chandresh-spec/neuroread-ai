import httpx

from app.core.config import settings
from app.providers.base import LLMProvider, LLMProviderNotConfigured, LLMResult


class GeminiProvider(LLMProvider):
    def _ensure_key(self) -> str:
        if not settings.GEMINI_API_KEY:
            raise LLMProviderNotConfigured("GEMINI_API_KEY is not configured.")
        return settings.GEMINI_API_KEY

    async def generate(self, system_prompt: str, user_prompt: str, max_tokens: int = 800) -> LLMResult:
        api_key = self._ensure_key()
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{settings.GEMINI_MODEL}:generateContent?key={api_key}"
        )
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"parts": [{"text": user_prompt}]}],
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": 0.3},
        }
        async with httpx.AsyncClient(timeout=settings.AI_REQUEST_TIMEOUT_SECONDS) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()

        candidates = data.get("candidates") or []
        parts = (candidates[0].get("content", {}).get("parts") or []) if candidates else []
        text = "".join(p.get("text", "") for p in parts).strip()
        usage = data.get("usageMetadata") or {}
        return LLMResult(
            text=text,
            provider="gemini",
            model=settings.GEMINI_MODEL,
            input_tokens=int(usage.get("promptTokenCount") or 0),
            output_tokens=int(usage.get("candidatesTokenCount") or 0),
        )

    async def embed(self, texts: list[str]) -> list[list[float]]:
        api_key = self._ensure_key()
        vectors: list[list[float]] = []
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{settings.GEMINI_EMBED_MODEL}:embedContent?key={api_key}"
        )
        async with httpx.AsyncClient(timeout=settings.AI_REQUEST_TIMEOUT_SECONDS) as client:
            for item in texts:
                resp = await client.post(
                    url,
                    json={"content": {"parts": [{"text": item}]}},
                )
                resp.raise_for_status()
                vectors.append(resp.json()["embedding"]["values"])
        return vectors
