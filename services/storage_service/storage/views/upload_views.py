from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from storage.serializers.document import DocumentSerializer
from storage.serializers.upload import (
    UploadAbortSerializer,
    UploadCompleteSerializer,
    UploadInitiateSerializer,
)
from storage.services.quota_service import get_or_create_storage_account
from storage.services.upload_service import abort_upload, complete_upload, initiate_upload
from storage.throttling.redis_throttle import StorageRedisThrottle


def _request_meta(request):
    return {
        "request_id": request.META.get("HTTP_X_REQUEST_ID", ""),
        "ip_address": request.META.get("HTTP_X_REAL_IP") or request.META.get("REMOTE_ADDR"),
        "user_agent": request.META.get("HTTP_USER_AGENT", ""),
    }


class UploadInitiateView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "upload_initiate"

    def post(self, request):
        serializer = UploadInitiateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        account = get_or_create_storage_account(request.user.user_uuid)
        idempotency_key = request.META.get("HTTP_IDEMPOTENCY_KEY") or None
        meta = _request_meta(request)

        result = initiate_upload(
            account=account,
            filename=serializer.validated_data["filename"],
            mime_type=serializer.validated_data["mime_type"],
            file_size_bytes=serializer.validated_data["file_size_bytes"],
            idempotency_key=idempotency_key,
            **meta,
        )
        return Response(result, status=status.HTTP_201_CREATED)


class UploadCompleteView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "upload_complete"

    def post(self, request):
        serializer = UploadCompleteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        doc = complete_upload(
            account=account,
            upload_session_id=serializer.validated_data["upload_session_id"],
            **meta,
        )
        return Response(DocumentSerializer(doc).data, status=status.HTTP_200_OK)


class UploadAbortView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [StorageRedisThrottle]
    throttle_scope = "upload_complete"

    def post(self, request):
        serializer = UploadAbortSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        account = get_or_create_storage_account(request.user.user_uuid)
        meta = _request_meta(request)
        session = abort_upload(
            account=account,
            upload_session_id=serializer.validated_data["upload_session_id"],
            **meta,
        )
        return Response({"upload_session_id": str(session.id), "status": session.status})
