import os
import json
import uuid
import secrets
import hashlib
from typing import Dict, Any, Optional, Tuple, List
from datetime import datetime, timezone, timedelta
from pathlib import Path
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.backends import default_backend
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
from fastapi import Response

from app.core.config import settings
from app.core.exceptions import (
    TokenExpiredException,
    InvalidTokenException,
    CSRFValidationException,
)

# ── Password Hashing with Argon2id ──────────────────────────────────────────
password_hash = PasswordHash((Argon2Hasher(),))

def hash_password(plain_password: str) -> str:
    return password_hash.hash(plain_password)

def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not hashed_password:
        return False
    try:
        return password_hash.verify(plain_password, hashed_password)
    except Exception:
        return False

# ── RSA Key Management & JWKS ────────────────────────────────────────────────
class RSAKeyManager:
    def __init__(self):
        self._private_key = None
        self._public_key = None
        self._kid = settings.KEY_ID
        self._ensure_keys_exist()

    def _ensure_keys_exist(self) -> None:
        priv_path = Path(settings.RSA_PRIVATE_KEY_PATH)
        pub_path = Path(settings.RSA_PUBLIC_KEY_PATH)

        if not priv_path.exists() or not pub_path.exists():
            priv_path.parent.mkdir(parents=True, exist_ok=True)
            # Generate RSA-2048 key
            private_key = rsa.generate_private_key(
                public_exponent=65537,
                key_size=2048,
                backend=default_backend()
            )
            priv_pem = private_key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.PKCS8,
                encryption_algorithm=serialization.NoEncryption(),
            )
            public_key = private_key.public_key()
            pub_pem = public_key.public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            with open(priv_path, "wb") as f:
                f.write(priv_pem)
            with open(pub_path, "wb") as f:
                f.write(pub_pem)

            meta_path = priv_path.parent / "keys_meta.json"
            meta = {
                "active_kid": self._kid,
                "keys": [
                    {
                        "kid": self._kid,
                        "alg": "RS256",
                        "use": "sig",
                        "kty": "RSA",
                        "status": "active",
                    }
                ]
            }
            with open(meta_path, "w", encoding="utf-8") as f:
                json.dump(meta, f, indent=2)

        # Load keys into memory
        with open(priv_path, "rb") as f:
            self._private_key = serialization.load_pem_private_key(
                f.read(),
                password=None,
                backend=default_backend()
            )
        with open(pub_path, "rb") as f:
            self._public_key = serialization.load_pem_public_key(
                f.read(),
                backend=default_backend()
            )

    @property
    def active_kid(self) -> str:
        return self._kid

    @property
    def private_key_pem(self) -> bytes:
        return self._private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )

    @property
    def public_key_pem(self) -> bytes:
        return self._public_key.public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )

    def get_jwks(self) -> Dict[str, Any]:
        """Convert public key numbers (n, e) into standard JWKS format"""
        public_numbers = self._public_key.public_numbers()
        
        # Base64url without padding
        def int_to_base64url(val: int) -> str:
            byte_length = (val.bit_length() + 7) // 8
            val_bytes = val.to_bytes(byte_length, "big")
            return jwt.utils.base64url_encode(val_bytes).decode("ascii")

        n_b64 = int_to_base64url(public_numbers.n)
        e_b64 = int_to_base64url(public_numbers.e)

        return {
            "keys": [
                {
                    "kty": "RSA",
                    "use": "sig",
                    "alg": "RS256",
                    "kid": self._kid,
                    "n": n_b64,
                    "e": e_b64,
                }
            ]
        }

key_manager = RSAKeyManager()

# ── RS256 JWT Access Token Generation & Verification ────────────────────────
def create_access_token(
    user_id: str,
    session_id: str,
    role: str = "user",
    expires_delta: Optional[timedelta] = None,
) -> str:
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    payload = {
        "sub": str(user_id),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "type": "access",
        "role": role,
        "sid": str(session_id),
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }

    headers = {
        "alg": "RS256",
        "typ": "JWT",
        "kid": key_manager.active_kid,
    }

    return jwt.encode(
        payload,
        key_manager.private_key_pem,
        algorithm="RS256",
        headers=headers,
    )

def decode_access_token(token: str) -> Dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            key_manager.public_key_pem,
            algorithms=["RS256"],
            issuer=settings.JWT_ISSUER,
            audience=settings.JWT_AUDIENCE,
            options={"require": ["sub", "iss", "aud", "exp", "iat", "type", "sid", "jti"]},
        )
        if payload.get("type") != "access":
            raise InvalidTokenException("Invalid token type.")
        return payload
    except jwt.ExpiredSignatureError:
        raise TokenExpiredException()
    except (jwt.InvalidTokenError, Exception) as exc:
        raise InvalidTokenException(str(exc))

# ── Cryptographic Opaque Refresh Token ───────────────────────────────────────
def generate_refresh_token() -> Tuple[str, str]:
    """Generates a raw 256-bit entropy token and returns (raw_token, sha256_hash)"""
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_token(raw_token)
    return raw_token, token_hash

def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

# ── Double-Submit Signed CSRF Protection ─────────────────────────────────────
csrf_serializer = URLSafeTimedSerializer(settings.CSRF_SECRET_KEY, salt="neuroread-csrf-salt")

def generate_csrf_token(session_id: Optional[str] = None) -> str:
    payload = {"sid": session_id or "anon", "nonce": secrets.token_hex(16)}
    return csrf_serializer.dumps(payload)

def verify_csrf_token(token: str, max_age: int = 86400) -> bool:
    try:
        csrf_serializer.loads(token, max_age=max_age)
        return True
    except (BadSignature, SignatureExpired):
        return False

# ── Secure Cookie Setting & Clearing ─────────────────────────────────────────
def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
    csrf_token: str,
    refresh_max_age_days: int = 30,
) -> None:
    # 1. Access Token Cookie
    response.set_cookie(
        key=settings.ACCESS_COOKIE_NAME,
        value=access_token,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path="/api/",
    )

    # 2. Refresh Token Cookie
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=refresh_max_age_days * 86400,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path="/api/auth/v1/",
    )

    # 3. CSRF Cookie (accessible to JS for X-CSRF-Token header injection)
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=refresh_max_age_days * 86400,
        httponly=False,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path="/",
    )

def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=settings.ACCESS_COOKIE_NAME, path="/api/")
    response.delete_cookie(key=settings.REFRESH_COOKIE_NAME, path="/api/auth/v1/")
    response.delete_cookie(key=settings.CSRF_COOKIE_NAME, path="/")
