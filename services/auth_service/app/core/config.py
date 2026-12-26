import os
from typing import List, Optional
from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore"
    )

    # Application
    APP_NAME: str = "NeuroRead Auth Service"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    API_V1_PREFIX: str = "/api/auth/v1"
    SECRET_KEY: str = "neuroread-development-secret-key-must-be-changed-in-production!"

    # Server & Networking
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    FRONTEND_ORIGIN: str = "http://localhost:5173"
    ALLOWED_HOSTS_RAW: str = Field(
        default="localhost,127.0.0.1,auth_service",
        validation_alias="AUTH_ALLOWED_HOSTS",
    )
    ALLOWED_ORIGINS_RAW: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173,http://localhost,http://127.0.0.1",
        validation_alias="CORS_ALLOWED_ORIGINS",
    )

    @property
    def ALLOWED_HOSTS(self) -> List[str]:
        return [h.strip() for h in self.ALLOWED_HOSTS_RAW.split(",") if h.strip()]

    @property
    def ALLOWED_ORIGINS(self) -> List[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS_RAW.split(",") if o.strip()]

    # PostgreSQL Database
    POSTGRES_SERVER: str = "auth_postgres"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "neuroread_auth"
    POSTGRES_USER: str = "neuroread"
    POSTGRES_PASSWORD: str = "neuroread_secure_password"
    DATABASE_URL: Optional[str] = None

    @computed_field
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            # Ensure asyncpg driver
            if self.DATABASE_URL.startswith("postgresql://"):
                return self.DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)
            return self.DATABASE_URL
        return f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@{self.POSTGRES_SERVER}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"

    # Redis
    REDIS_HOST: str = "redis"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: Optional[str] = None
    REDIS_DB: int = 0
    REDIS_URL: Optional[str] = None

    @computed_field
    def resolved_redis_url(self) -> str:
        if self.REDIS_URL:
            return self.REDIS_URL
        auth_part = f":{self.REDIS_PASSWORD}@" if self.REDIS_PASSWORD else ""
        return f"redis://{auth_part}{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"

    # RSA / JWKS Key Management
    RSA_PRIVATE_KEY_PATH: str = "secrets/private_key.pem"
    RSA_PUBLIC_KEY_PATH: str = "secrets/public_key.pem"
    KEY_ID: str = "neuroread-key-v1"

    # JWT Config
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    JWT_ISSUER: str = "neuroread-auth"
    JWT_AUDIENCE: str = "neuroread-api"

    # Cookies & CSRF
    COOKIE_SECURE: bool = False  # Set True in production HTTPS
    COOKIE_SAMESITE: str = "lax"
    CSRF_SECRET_KEY: str = "neuroread-csrf-secret-key-dev-32-chars-min!"
    ACCESS_COOKIE_NAME: str = "access_token"
    REFRESH_COOKIE_NAME: str = "refresh_token"
    CSRF_COOKIE_NAME: str = "csrf_token"
    CSRF_HEADER_NAME: str = "X-CSRF-Token"

    # Google OAuth
    GOOGLE_CLIENT_ID: Optional[str] = None
    GOOGLE_CLIENT_SECRET: Optional[str] = None
    GOOGLE_REDIRECT_URI: str = "http://localhost/api/auth/v1/google/callback"

    # AWS SES / Email
    AWS_REGION: str = "us-east-1"
    AWS_ACCESS_KEY_ID: Optional[str] = None
    AWS_SECRET_ACCESS_KEY: Optional[str] = None
    EMAIL_FROM_ADDRESS: str = "noreply@neuroread.app"
    EMAIL_PROVIDER: str = "console"  # 'ses' or 'console'

    # OTP Defaults
    OTP_EXPIRY_SECONDS: int = 300
    OTP_COOLDOWN_SECONDS: int = 60
    OTP_HOURLY_LIMIT: int = 5
    OTP_HOURLY_WINDOW_SECONDS: int = 3600
    OTP_MAX_ATTEMPTS: int = 5
    OTP_LOCKOUT_SECONDS: int = 900
    OTP_HASH_SECRET: str = ""

    @property
    def resolved_otp_secret(self) -> str:
        if self.ENVIRONMENT.lower() == "production" and len(self.OTP_HASH_SECRET.strip()) < 32:
            raise ValueError("OTP_HASH_SECRET must be set to a strong secret (>= 32 chars) in production.")
        return self.OTP_HASH_SECRET or self.SECRET_KEY

    # Rate Limiting Defaults
    RATE_LIMIT_LOGIN_PER_MINUTE: int = 10
    RATE_LIMIT_FAILED_LOGIN_PER_15_MIN: int = 5
    RATE_LIMIT_REGISTER_PER_HOUR: int = 5
    RATE_LIMIT_OTP_SEND_PER_HOUR: int = 5
    RATE_LIMIT_OTP_RESEND_PER_MINUTE: int = 1
    RATE_LIMIT_OTP_VERIFY_ATTEMPTS: int = 5
    RATE_LIMIT_FORGOT_PW_PER_HOUR: int = 3
    RATE_LIMIT_REFRESH_PER_MINUTE: int = 30
    RATE_LIMIT_GOOGLE_PER_MINUTE: int = 10
    RATE_LIMIT_GENERAL_AUTH_PER_MINUTE: int = 120

settings = Settings()
