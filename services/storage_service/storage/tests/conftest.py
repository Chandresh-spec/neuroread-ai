import os
import uuid
import pytest
from unittest.mock import patch

os.environ["USE_SQLITE_FOR_TESTS"] = "1"

from rest_framework.test import APIClient
from storage.auth.jwt_auth import AuthenticatedUser


@pytest.fixture
def user_a():
    return AuthenticatedUser(user_uuid=uuid.UUID("11111111-1111-1111-1111-111111111111"))


@pytest.fixture
def user_b():
    return AuthenticatedUser(user_uuid=uuid.UUID("22222222-2222-2222-2222-222222222222"))


@pytest.fixture
def client_a(user_a):
    c = APIClient()
    c.force_authenticate(user=user_a)
    return c


@pytest.fixture
def client_b(user_b):
    c = APIClient()
    c.force_authenticate(user=user_b)
    return c


@pytest.fixture(autouse=True)
def mock_redis_throttle():
    with patch("storage.throttling.redis_throttle.check_storage_rate_limit", return_value=(True, 0)):
        yield


@pytest.fixture
def mock_s3():
    with patch("storage.services.upload_service.s3_service") as s3_upload, \
         patch("storage.services.file_service.s3_service") as s3_file, \
         patch("storage.tasks.storage_tasks.s3_service") as s3_task:
        s3_upload.create_presigned_post.return_value = {
            "url": "https://mock-bucket.s3.amazonaws.com/",
            "fields": {"key": "mock-key"},
        }
        s3_upload.head_object.return_value = {"ContentLength": 1024, "ETag": '"abc123"'}
        s3_file.create_presigned_download_url.return_value = "https://mock-bucket.s3.amazonaws.com/signed-get"
        s3_task.validate_object_content.return_value = True
        s3_task.delete_object.return_value = None
        yield {"upload": s3_upload, "file": s3_file, "task": s3_task}
