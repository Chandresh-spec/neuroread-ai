import json
import logging
from typing import Any, Optional

import redis
from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder

logger = logging.getLogger(__name__)

TRENDING_BOOKS_CACHE_KEY = "trending_books:v1"
TRENDING_BOOKS_CACHE_TTL_SECONDS = int(getattr(settings, "TRENDING_BOOKS_CACHE_TTL", 600))

_redis_client: Optional[redis.Redis] = None


def get_redis_client() -> redis.Redis:
    """Reuse a single connection pool pointing at the project's existing Redis URL."""
    global _redis_client
    if _redis_client is None:
        _redis_client = redis.from_url(
            settings.REDIS_URL,
            decode_responses=True,
            max_connections=64,
            socket_connect_timeout=2,
            socket_timeout=2,
        )
    return _redis_client


def get_trending_books_cache() -> Optional[list[dict[str, Any]]]:
    """Return cached serialized trending books or None on miss / Redis failure."""
    try:
        raw = get_redis_client().get(TRENDING_BOOKS_CACHE_KEY)
        if raw is None:
            return None
        data = json.loads(raw)
        if isinstance(data, list):
            return data
        return None
    except Exception as exc:
        logger.warning("Redis cache read failed for %s: %s", TRENDING_BOOKS_CACHE_KEY, type(exc).__name__)
        return None


def set_trending_books_cache(data: list[dict[str, Any]]) -> None:
    """Store serialized trending books in Redis for 10 minutes (600s). Fails gracefully."""
    try:
        payload = json.dumps(data, cls=DjangoJSONEncoder)
        get_redis_client().set(TRENDING_BOOKS_CACHE_KEY, payload, ex=TRENDING_BOOKS_CACHE_TTL_SECONDS)
    except Exception as exc:
        logger.warning("Redis cache write failed for %s: %s", TRENDING_BOOKS_CACHE_KEY, type(exc).__name__)


def invalidate_trending_books_cache() -> None:
    """Delete trending_books:v1 from Redis. Safe to invoke from transaction.on_commit."""
    try:
        get_redis_client().delete(TRENDING_BOOKS_CACHE_KEY)
    except Exception as exc:
        logger.warning("Redis cache invalidation failed for %s: %s", TRENDING_BOOKS_CACHE_KEY, type(exc).__name__)
