import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
from urllib.parse import quote

from botocore.signers import CloudFrontSigner
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from django.conf import settings

from storage.exceptions import StorageError
from storage.services.s3_service import s3_service

logger = logging.getLogger(__name__)


def _normalize_domain(domain: str) -> str:
    return (domain or "").replace("https://", "").replace("http://", "").strip().rstrip("/")


class CloudFrontSigningService:
    """Reusable CloudFront signed URL generator using an RSA private key.

    Reads configuration from Django settings:
      - CLOUDFRONT_DOMAIN
      - CLOUDFRONT_KEY_PAIR_ID
      - CLOUDFRONT_PRIVATE_KEY_PATH
      - CLOUDFRONT_SIGNED_URL_TTL (seconds, defaults to S3_PRESIGNED_DOWNLOAD_TTL / 300)

    The PEM key is loaded lazily from disk and cached in memory.
    Private keys and signed URL query strings are never logged.
    """

    def __init__(self) -> None:
        self._cached_key_path: Optional[str] = None
        self._cached_private_key = None

    @property
    def domain(self) -> Optional[str]:
        raw = getattr(settings, "CLOUDFRONT_DOMAIN", None)
        normalized = _normalize_domain(raw) if raw else ""
        return normalized or None

    @property
    def key_pair_id(self) -> Optional[str]:
        val = (getattr(settings, "CLOUDFRONT_KEY_PAIR_ID", None) or "").strip()
        return val or None

    @property
    def private_key_path(self) -> Optional[str]:
        val = (getattr(settings, "CLOUDFRONT_PRIVATE_KEY_PATH", None) or "").strip()
        return val or None

    @property
    def default_ttl(self) -> int:
        return int(
            getattr(
                settings,
                "CLOUDFRONT_SIGNED_URL_TTL",
                getattr(settings, "S3_PRESIGNED_DOWNLOAD_TTL", 300),
            )
        )

    def has_any_config(self) -> bool:
        return bool(self.domain and self.key_pair_id and self.private_key_path)

    def is_configured(self) -> bool:
        return bool(
            self.domain
            and self.key_pair_id
            and self.private_key_path
            and os.path.isfile(self.private_key_path)
        )

    def _load_private_key(self):
        key_path = self.private_key_path
        if not key_path:
            raise StorageError(
                "CloudFront private key path is not configured.",
                code="CLOUDFRONT_CONFIG_ERROR",
                status_code=503,
            )
        if self._cached_private_key is not None and self._cached_key_path == key_path:
            return self._cached_private_key
        try:
            with open(key_path, "rb") as key_file:
                private_key = serialization.load_pem_private_key(
                    key_file.read(),
                    password=None,
                    backend=default_backend(),
                )
        except FileNotFoundError:
            logger.error("CloudFront private key file not found at configured path.")
            raise StorageError(
                "CloudFront signing key is not available.",
                code="CLOUDFRONT_KEY_MISSING",
                status_code=503,
            )
        except PermissionError:
            logger.error("CloudFront private key file is not readable by the service.")
            raise StorageError(
                "CloudFront signing key is not readable.",
                code="CLOUDFRONT_KEY_UNREADABLE",
                status_code=503,
            )
        except Exception as exc:
            logger.error("Failed to parse CloudFront private key: %s", type(exc).__name__)
            raise StorageError(
                "CloudFront signing key is invalid.",
                code="CLOUDFRONT_KEY_INVALID",
                status_code=503,
            )

        self._cached_key_path = key_path
        self._cached_private_key = private_key
        return private_key

    def _rsa_signer(self, message: bytes) -> bytes:
        private_key = self._load_private_key()
        return private_key.sign(message, padding.PKCS1v15(), hashes.SHA1())

    def build_resource_url(self, object_key: str) -> str:
        if not self.domain:
            raise StorageError(
                "CloudFront domain is not configured.",
                code="CLOUDFRONT_CONFIG_ERROR",
                status_code=503,
            )
        cleaned_key = quote((object_key or "").lstrip("/"), safe="/")
        return f"https://{self.domain}/{cleaned_key}"

    def generate_signed_url(self, object_key: str, expires_in: Optional[int] = None) -> str:
        if not self.domain or not self.key_pair_id:
            raise StorageError(
                "CloudFront signed URL configuration is incomplete.",
                code="CLOUDFRONT_CONFIG_ERROR",
                status_code=503,
            )
        ttl = max(1, int(expires_in if expires_in is not None else self.default_ttl))
        resource_url = self.build_resource_url(object_key)
        expire_at = datetime.now(timezone.utc) + timedelta(seconds=ttl)

        # Ensure key is validated/loaded before handing signer callback to botocore
        self._load_private_key()
        signer = CloudFrontSigner(self.key_pair_id, self._rsa_signer)
        return signer.generate_presigned_url(resource_url, date_less_than=expire_at)

    def clear_cached_key(self) -> None:
        self._cached_key_path = None
        self._cached_private_key = None


cloudfront_signer = CloudFrontSigningService()


def get_signed_pdf_url(
    object_key: str,
    download_filename: str,
    inline: bool = True,
    expires_in: Optional[int] = None,
) -> Tuple[str, str]:
    """Return `(signed_url, provider)` for PDF.js rendering.

    - Uses CloudFront signed URLs whenever CLOUDFRONT_DOMAIN, CLOUDFRONT_KEY_PAIR_ID,
      and CLOUDFRONT_PRIVATE_KEY_PATH are configured.
    - Falls back to S3 presigned URLs when CloudFront env vars are unset (local dev / CI).
    """
    ttl = expires_in if expires_in is not None else cloudfront_signer.default_ttl
    if cloudfront_signer.has_any_config():
        return cloudfront_signer.generate_signed_url(object_key=object_key, expires_in=ttl), "cloudfront"

    url = s3_service.create_presigned_download_url(
        object_key=object_key,
        download_filename=download_filename,
        inline=inline,
        expires_in=ttl,
    )
    return url, "s3"
