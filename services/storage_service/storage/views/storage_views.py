from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from storage.serializers.storage import (
    StoragePlanSerializer,
    StorageQuotaSerializer,
    SubscriptionSerializer,
)
from storage.services.quota_service import get_or_create_storage_account
from storage.services.subscription_service import get_active_subscription, list_active_plans


class StorageQuotaView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        account = get_or_create_storage_account(request.user.user_uuid)
        return Response(StorageQuotaSerializer(account).data)


class StoragePlansView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        plans = list_active_plans()
        return Response(StoragePlanSerializer(plans, many=True).data)


class StorageSubscriptionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        account = get_or_create_storage_account(request.user.user_uuid)
        sub = get_active_subscription(account)
        if not sub:
            return Response({"subscription": None})
        return Response(SubscriptionSerializer(sub).data)
