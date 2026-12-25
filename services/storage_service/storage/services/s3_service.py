import logging
import os
import re
import zipfile
from io import BytesIO
from typing import Any, Dict, Optional

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from django.conf import settings

logger = logging.getLogger(__name__)

_FILENAME_SAFE_RE = re.compile(r"[^a-zA-Z0-9._-]+")

MAGIC_BYTES = {
    "pdf": (b"%PDF-",),
    "docx": (b"PK\x03\x04",),
    "epub": (b"PK\x03\x04",),
}

MAX_ZIP_COMPRESSION_RATIO = 100
MAX_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024


def sanitize_filename(filename: str) -> str:
    base = os.path.basename(filename or "document")
    cleaned = _FILENAME_SAFE_RE.sub("_", base).strip("._")
    if not cleaned:
        cleaned = "document"
    return cleaned[:180]


def build_object_key(user_uuid: str, file_uuid: str, filename: str) -> str:
    safe_name = sanitize_filename(filename)
    return f"users/{user_uuid}/documents/{file_uuid}/{safe_name}"


def build_book_object_key(book_uuid: str, kind: str, filename: str) -> str:
    """Separate S3 prefix for bookstore assets (never counted against user quota)."""
    safe_kind = "cover" if kind == "cover" else "pdf"
    safe_name = sanitize_filename(filename)
    return f"bookstore/books/{book_uuid}/{safe_kind}/{safe_name}"


class S3Service:
    """Private AWS S3 wrapper using IAM role / standard provider chain and SSE."""

    def __init__(self):
        self._client = None

    @property
    def client(self):
        if self._client is None:
            kwargs: Dict[str, Any] = {
                "region_name": settings.AWS_REGION,
                "config": Config(
                    signature_version="s3v4",
                    s3={"addressing_style": "virtual"},
                    retries={"max_attempts": 3, "mode": "standard"},
                    connect_timeout=5,
                    read_timeout=15,
                ),
            }
            if settings.AWS_S3_ENDPOINT_URL:
                kwargs["endpoint_url"] = settings.AWS_S3_ENDPOINT_URL
            elif settings.AWS_REGION:
                kwargs["endpoint_url"] = f"https://s3.{settings.AWS_REGION}.amazonaws.com"
            if settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY:
                kwargs["aws_access_key_id"] = settings.AWS_ACCESS_KEY_ID
                kwargs["aws_secret_access_key"] = settings.AWS_SECRET_ACCESS_KEY
            self._client = boto3.client("s3", **kwargs)
        return self._client

    def create_presigned_post(
        self,
        object_key: str,
        mime_type: str,
        max_bytes: int,
        expires_in: Optional[int] = None,
    ) -> Dict[str, Any]:
        ttl = expires_in or settings.S3_PRESIGNED_UPLOAD_TTL
        fields = {
            "Content-Type": mime_type,
            "x-amz-server-side-encryption": settings.S3_SSE_ALGORITHM,
        }
        conditions = [
            {"Content-Type": mime_type},
            {"x-amz-server-side-encryption": settings.S3_SSE_ALGORITHM},
            ["content-length-range", 1, max_bytes],
        ]
        return self.client.generate_presigned_post(
            Bucket=settings.AWS_S3_BUCKET,
            Key=object_key,
            Fields=fields,
            Conditions=conditions,
            ExpiresIn=ttl,
        )

    def create_presigned_download_url(
        self,
        object_key: str,
        download_filename: str,
        inline: bool = False,
        expires_in: Optional[int] = None,
        response_cache_control: Optional[str] = None,
    ) -> str:
        ttl = expires_in or settings.S3_PRESIGNED_DOWNLOAD_TTL
        disposition = "inline" if inline else "attachment"
        safe_name = sanitize_filename(download_filename)
        params: Dict[str, Any] = {
            "Bucket": settings.AWS_S3_BUCKET,
            "Key": object_key,
            "ResponseContentDisposition": f'{disposition}; filename="{safe_name}"',
        }
        if response_cache_control:
            params["ResponseCacheControl"] = response_cache_control
        return self.client.generate_presigned_url(
            "get_object",
            Params=params,
            ExpiresIn=ttl,
        )

    def create_cover_url(
        self,
        object_key: str,
        download_filename: str,
        expires_in: int = 1800,
    ) -> str:
        """Use CloudFront CDN when configured for stable cacheable URLs; otherwise presigned S3 with Cache-Control."""
        cdn_domain = getattr(settings, "AWS_CLOUDFRONT_DOMAIN", None)
        if cdn_domain:
            domain = cdn_domain.replace("https://", "").replace("http://", "").rstrip("/")
            return f"https://{domain}/{object_key.lstrip('/')}"
        return self.create_presigned_download_url(
            object_key=object_key,
            download_filename=download_filename,
            inline=True,
            expires_in=expires_in,
            response_cache_control="public, max-age=1800",
        )

    def head_object(self, object_key: str) -> Dict[str, Any]:
        return self.client.head_object(Bucket=settings.AWS_S3_BUCKET, Key=object_key)

    def read_object_bytes(self, object_key: str, byte_range: Optional[str] = None) -> bytes:
        params: Dict[str, Any] = {"Bucket": settings.AWS_S3_BUCKET, "Key": object_key}
        if byte_range:
            params["Range"] = byte_range
        resp = self.client.get_object(**params)
        return resp["Body"].read()

    def delete_object(self, object_key: str) -> None:
        try:
            self.client.delete_object(Bucket=settings.AWS_S3_BUCKET, Key=object_key)
        except ClientError as exc:
            logger.error("Failed to delete S3 object: %s", type(exc).__name__)
            raise

    def validate_object_content(self, object_key: str, file_extension: str) -> bool:
        """
        Lightweight magic-byte validation and zip-bomb guard for archive-based formats (DOCX/EPUB).
        Does not execute uploaded content.
        """
        ext = file_extension.lower().lstrip(".")
        if ext == "txt":
            sample = self.read_object_bytes(object_key, byte_range="bytes=0-4095")
            return b"\x00" not in sample

        prefixes = MAGIC_BYTES.get(ext)
        if not prefixes:
            return False

        header = self.read_object_bytes(object_key, byte_range="bytes=0-15")
        if not any(header.startswith(p) for p in prefixes):
            return False

        if ext in ("docx", "epub"):
            raw = self.read_object_bytes(object_key)
            return self._check_safe_zip(raw)

        return True

    @staticmethod
    def _check_safe_zip(raw_bytes: bytes) -> bool:
        try:
            with zipfile.ZipFile(BytesIO(raw_bytes)) as zf:
                total_uncompressed = 0
                for info in zf.infolist():
                    if info.filename.startswith("/") or ".." in info.filename.split("/"):
                        return False
                    total_uncompressed += info.file_size
                    if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                        return False
                    if info.compress_size > 0 and (info.file_size / info.compress_size) > MAX_ZIP_COMPRESSION_RATIO:
                        return False
            return True
        except zipfile.BadZipFile:
            return False


s3_service = S3Service()
