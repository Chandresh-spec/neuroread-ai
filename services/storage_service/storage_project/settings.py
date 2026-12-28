import os
from pathlib import Path
from celery.schedules import crontab
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "dev-insecure-storage-key-change-in-production")
DEBUG = os.getenv("DJANGO_DEBUG", "false").lower() in ("1", "true", "yes")
ALLOWED_HOSTS = [h.strip() for h in os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,storage_service").split(",") if h.strip()]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "drf_spectacular",
    "corsheaders",
    "storage.apps.StorageConfig",
    "payments.apps.PaymentsConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "storage_project.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "storage_project.wsgi.application"
ASGI_APPLICATION = "storage_project.asgi.application"

# PostgreSQL (authoritative source for storage quota and usage)
if os.getenv("USE_SQLITE_FOR_TESTS") == "1":
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": ":memory:",
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.getenv("STORAGE_DB_NAME", "neuroread_storage"),
            "USER": os.getenv("STORAGE_DB_USER", "neuroread"),
            "PASSWORD": os.getenv("STORAGE_DB_PASSWORD", "neuroread_secure_password"),
            "HOST": os.getenv("STORAGE_DB_HOST", "auth_postgres"),
            "PORT": os.getenv("STORAGE_DB_PORT", "5432"),
            "CONN_MAX_AGE": int(os.getenv("DB_CONN_MAX_AGE", "60")),
            "CONN_HEALTH_CHECKS": True,
        }
    }

AUTH_PASSWORD_VALIDATORS = []

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedStaticFilesStorage",
    },
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Secret Django Admin path (keep empty or set a random unguessable slug via DJANGO_ADMIN_URL)
DJANGO_ADMIN_URL = os.getenv("DJANGO_ADMIN_URL", "").strip("/")
_COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() in ("1", "true", "yes")
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = _COOKIE_SECURE
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = _COOKIE_SECURE

# CORS
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost,http://127.0.0.1,http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if o.strip()
]
CSRF_TRUSTED_ORIGINS = [
    o.strip()
    for o in os.getenv("CSRF_TRUSTED_ORIGINS", ",".join(CORS_ALLOWED_ORIGINS)).split(",")
    if o.strip().startswith(("http://", "https://"))
]

# DRF
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "storage.auth.jwt_auth.JWKSAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_EXCEPTION_HANDLER": "storage.exceptions.storage_exception_handler",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 20,
}

SPECTACULAR_SETTINGS = {
    "TITLE": "NeuroReader Cloud Storage & Document Management API",
    "DESCRIPTION": "Direct-to-S3 document uploads, quota management, reading progress, and bookmarks.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
}

# Auth Service JWKS verification
AUTH_JWKS_URL = os.getenv("AUTH_JWKS_URL", "http://auth_service:8000/.well-known/jwks.json")
AUTH_JWT_ISSUER = os.getenv("AUTH_JWT_ISSUER", "neuroread-auth")
AUTH_JWT_AUDIENCE = os.getenv("AUTH_JWT_AUDIENCE", "neuroread-api")
AUTH_ACCESS_COOKIE_NAME = os.getenv("AUTH_ACCESS_COOKIE_NAME", "access_token")
AUTH_JWKS_CACHE_SECONDS = int(os.getenv("AUTH_JWKS_CACHE_SECONDS", "300"))

# Redis
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/1")
REDIS_RATE_LIMIT_FAIL_CLOSED = os.getenv("REDIS_RATE_LIMIT_FAIL_CLOSED", "true").lower() in ("1", "true", "yes")

# Celery
CELERY_BROKER_URL = os.getenv("CELERY_BROKER_URL", "redis://redis:6379/2")
CELERY_RESULT_BACKEND = os.getenv("CELERY_RESULT_BACKEND", "redis://redis:6379/3")
CELERY_TASK_SERIALIZER = "json"
CELERY_RESULT_SERIALIZER = "json"
CELERY_ACCEPT_CONTENT = ["json"]
CELERY_TIMEZONE = "UTC"
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_BEAT_SCHEDULE = {
    "cleanup-expired-upload-sessions": {
        "task": "storage.tasks.storage_tasks.cleanup_expired_upload_sessions",
        "schedule": crontab(minute="*/5"),
    },
    "retry-deleting-documents": {
        "task": "storage.tasks.storage_tasks.retry_deleting_documents",
        "schedule": crontab(minute="*/10"),
    },
    "dispatch-outbox-events": {
        "task": "storage.tasks.storage_tasks.dispatch_outbox_events",
        "schedule": 30.0,
    },
    "reconcile-storage-usage": {
        "task": "storage.tasks.storage_tasks.reconcile_storage_usage",
        "schedule": crontab(minute=0, hour="*/6"),
    },
}

# AWS S3 (never expose credentials to frontend; leave keys blank on EC2 to use IAM role)
AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
AWS_S3_BUCKET = os.getenv("AWS_S3_BUCKET", "neuroread-documents-dev")
AWS_S3_ENDPOINT_URL = os.getenv("AWS_S3_ENDPOINT_URL", "") or None
AWS_ACCESS_KEY_ID = os.getenv("AWS_ACCESS_KEY_ID", "") or None
AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "") or None
S3_PRESIGNED_UPLOAD_TTL = int(os.getenv("S3_PRESIGNED_UPLOAD_TTL", "900"))
S3_PRESIGNED_DOWNLOAD_TTL = int(os.getenv("S3_PRESIGNED_DOWNLOAD_TTL", "300"))
S3_SSE_ALGORITHM = os.getenv("S3_SSE_ALGORITHM", "AES256")
AWS_CLOUDFRONT_DOMAIN = os.getenv("AWS_CLOUDFRONT_DOMAIN", "").strip() or None
EMAIL_PROVIDER = os.getenv("EMAIL_PROVIDER", "console").strip().lower()
EMAIL_FROM_ADDRESS = os.getenv("EMAIL_FROM_ADDRESS", "noreply@neuroreader.in").strip()

# CloudFront Signed URLs (for private PDFs; PEM key stays on EC2, never committed or exposed)
CLOUDFRONT_DOMAIN = os.getenv("CLOUDFRONT_DOMAIN", "").strip() or None
CLOUDFRONT_KEY_PAIR_ID = os.getenv("CLOUDFRONT_KEY_PAIR_ID", "").strip() or None
CLOUDFRONT_PRIVATE_KEY_PATH = os.getenv("CLOUDFRONT_PRIVATE_KEY_PATH", "").strip() or None
CLOUDFRONT_SIGNED_URL_TTL = int(os.getenv("CLOUDFRONT_SIGNED_URL_TTL", os.getenv("S3_PRESIGNED_DOWNLOAD_TTL", "300")))

TRENDING_BOOKS_CACHE_TTL = int(os.getenv("TRENDING_BOOKS_CACHE_TTL", "600"))

# Razorpay Payment & Subscription Gateway (never expose secrets to frontend)
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "").strip() or None
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "").strip() or None
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip() or None
PAYMENTS_CACHE_TTL = int(os.getenv("PAYMENTS_CACHE_TTL", "300"))
PAYMENTS_GRACE_PERIOD_DAYS = int(os.getenv("PAYMENTS_GRACE_PERIOD_DAYS", "3"))
INTERNAL_SERVICE_TOKEN = os.getenv("INTERNAL_SERVICE_TOKEN", "").strip() or None

# Storage policy (1 MiB = 1024 * 1024 bytes; 500 MiB free default)
FREE_PLAN_QUOTA_BYTES = int(os.getenv("FREE_PLAN_QUOTA_BYTES", str(500 * 1024 * 1024)))
MAX_UPLOAD_FILE_BYTES = int(os.getenv("MAX_UPLOAD_FILE_BYTES", str(100 * 1024 * 1024)))
UPLOAD_SESSION_TTL_SECONDS = int(os.getenv("UPLOAD_SESSION_TTL_SECONDS", "900"))

ALLOWED_DOCUMENT_EXTENSIONS = {
    "pdf": {"application/pdf"},
    "docx": {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/octet-stream",
    },
    "txt": {"text/plain"},
    "epub": {"application/epub+zip", "application/octet-stream"},
}

# Distributed Redis rate limits (requests per minute per user)
STORAGE_RATE_LIMITS = {
    "upload_initiate": (int(os.getenv("RATE_LIMIT_UPLOAD_INITIATE", "10")), 60),
    "upload_complete": (int(os.getenv("RATE_LIMIT_UPLOAD_COMPLETE", "20")), 60),
    "download_url": (int(os.getenv("RATE_LIMIT_DOWNLOAD_URL", "30")), 60),
    "file_list": (int(os.getenv("RATE_LIMIT_FILE_LIST", "120")), 60),
    "file_delete": (int(os.getenv("RATE_LIMIT_FILE_DELETE", "20")), 60),
}

# Structured logging
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "structured": {
            "format": '{"time":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","message":"%(message)s"}',
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "structured",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": os.getenv("LOG_LEVEL", "INFO"),
    },
}
