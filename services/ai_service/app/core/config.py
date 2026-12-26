from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    AI_PROVIDER: str = "groq"
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-20b"

    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.0-flash"
    GEMINI_EMBED_MODEL: str = "text-embedding-004"

    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    OPENAI_EMBED_MODEL: str = "text-embedding-3-small"

    AUTH_JWKS_URL: str = "http://auth_service:8000/.well-known/jwks.json"
    AUTH_JWT_ISSUER: str = "neuroread-auth"
    AUTH_JWT_AUDIENCE: str = "neuroread-api"
    AUTH_ACCESS_COOKIE_NAME: str = "access_token"

    AI_MAX_INPUT_CHARS: int = 6000
    AI_MAX_OUTPUT_TOKENS: int = 800
    AI_REQUEST_TIMEOUT_SECONDS: float = 45.0


settings = Settings()
