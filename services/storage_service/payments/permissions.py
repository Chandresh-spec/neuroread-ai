import hmac

from django.conf import settings
from rest_framework.permissions import BasePermission

from payments.services.entitlement_service import get_or_create_entitlement


class HasInternalServiceToken(BasePermission):
    """Allows trusted internal service-to-service calls (e.g. FastAPI ai_service -> Django)."""

    def has_permission(self, request, view) -> bool:
        expected = getattr(settings, "INTERNAL_SERVICE_TOKEN", None)
        provided = request.headers.get("X-Internal-Token", "")
        if not expected or not provided:
            return False
        return hmac.compare_digest(str(expected), str(provided))


def make_feature_permission(feature_key: str):
    """Factory returning a DRF permission class enforcing server-side plan feature access."""

    class _FeaturePermission(BasePermission):
        message = f"Your current plan does not include access to '{feature_key}'."

        def has_permission(self, request, view) -> bool:
            if not request.user or not request.user.is_authenticated:
                return False
            ent = get_or_create_entitlement(request.user.user_uuid)
            return ent.has_feature(feature_key)

    _FeaturePermission.__name__ = f"HasFeature_{feature_key}"
    return _FeaturePermission
