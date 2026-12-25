from rest_framework import serializers


class UploadInitiateSerializer(serializers.Serializer):
    filename = serializers.CharField(max_length=255)
    mime_type = serializers.CharField(max_length=128)
    file_size_bytes = serializers.IntegerField(min_value=1)


class UploadCompleteSerializer(serializers.Serializer):
    upload_session_id = serializers.UUIDField()


class UploadAbortSerializer(serializers.Serializer):
    upload_session_id = serializers.UUIDField()
