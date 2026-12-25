from rest_framework import serializers
from storage.models import StorageAccount, StoragePlan, Subscription


class StoragePlanSerializer(serializers.ModelSerializer):
    class Meta:
        model = StoragePlan
        fields = ["id", "name", "slug", "quota_bytes", "price", "billing_interval", "is_active"]


class StorageQuotaSerializer(serializers.ModelSerializer):
    plan = StoragePlanSerializer(source="storage_plan", read_only=True)
    available_bytes = serializers.SerializerMethodField()

    class Meta:
        model = StorageAccount
        fields = [
            "id",
            "user_uuid",
            "total_bytes",
            "used_bytes",
            "reserved_bytes",
            "available_bytes",
            "plan",
            "updated_at",
        ]

    def get_available_bytes(self, obj: StorageAccount) -> int:
        return obj.available_bytes


class SubscriptionSerializer(serializers.ModelSerializer):
    plan = StoragePlanSerializer(read_only=True)

    class Meta:
        model = Subscription
        fields = ["id", "plan", "status", "start_date", "end_date", "created_at", "updated_at"]
