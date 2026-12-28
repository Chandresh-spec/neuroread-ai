import json
import logging
from typing import Any, Optional

import redis
from django.conf import settings

logger = logging.getLogger(__name__)

_redis_client: Optional[redis.Redis] = None


def _get_redis() -> Optional[redis.Redis]:
    global _redis_client
    if _redis_client is None:
        try:
            _redis_client = redis.Redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
            )
        except Exception as exc:
            logger.warning("Payments Redis init failed: %s", type(exc).__name__)
            return None
    return _redis_client


def _entitlement_key(user_uuid) -> str:
    return f"payments:entitlement:v1:{user_uuid}"


def get_cached_entitlement(user_uuid) -> Optional[dict]:
    client = _get_redis()
    if not client:
        return None
    try:
        raw = client.get(_entitlement_key(user_uuid))
        return json.loads(raw) if raw else None
    except Exception as exc:
        logger.warning("Payments cache read failed: %s", type(exc).__name__)
        return None


def set_cached_entitlement(user_uuid, data: dict) -> None:
    client = _get_redis()
    if not client:
        return
    ttl = int(getattr(settings, "PAYMENTS_CACHE_TTL", 300))
    try:
        client.setex(_entitlement_key(user_uuid), ttl, json.dumps(data, default=str))
    except Exception as exc:
        logger.warning("Payments cache write failed: %s", type(exc).__name__)


def invalidate_entitlement_cache(user_uuid) -> None:
    client = _get_redis()
    if not client:
        return
    try:
        client.delete(_entitlement_key(user_uuid))
    except Exception as exc:
        logger.warning("Payments cache invalidation failed: %s", type(exc).__name__)
