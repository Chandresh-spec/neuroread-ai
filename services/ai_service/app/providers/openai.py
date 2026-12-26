import httpx

from app.core.config import settings
from app.providers.base import LLMProvider, LLMProviderNotConfigured, LLMResult


class OpenAIProvider(LLMProvider):
    def _ensure_key(self) -> str:
        if not settings.OPENAI_API_KEY:
            raise LLMProviderNotConfigured("OPENAI_API_KEY is not configured.")
        return settings.OPENAI_API_KEY

    async def generate(self, system_prompt: str, user_prompt: str, max_tokens: int = 800) -> LLMResult:
        api_key = self._ensure_key()
        headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
        payload = {
            "model": settings.OPENAI_MODEL,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "max_tokens": max_tokens,
            "temperature": 0.3,
        }
        async with httpx.AsyncClient(timeout=settings.AI_REQUEST_TIMEOUT_SECONDS) as client:
            resp = await client.post("https://api.openai.com/v1/chat/completions", headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()

        text = data["choices"][0]["message"]["content"].strip()
        usage = data.get("usage") or {}
        return LLMResult(
            text=text,
            provider="openai",
            model=settings.OPENAI_MODEL,
            input_tokens=int(usage.get("prompt_tokens") or 0),
            output_tokens=int(usage.get("completion_tokens") or 0),
        )

    async def embed(self, texts: list[str]) -> list[list[float]]:
        api_key = self._ensure_key()
        headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
        payload = {"model": settings.OPENAI_EMBED_MODEL, "input": texts}
        async with httpx.AsyncClient(timeout=settings.AI_REQUEST_TIMEOUT_SECONDS) as client:
            resp = await client.post("https://api.openai.com/v1/embeddings", headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        return [item["embedding"] for item in data["data"]]
