"""
Reference JWKS Token Verification Utility for Future Microservices
Uses PyJWKClient to cache public keys from Auth Service JWKS endpoint,
handle kid lookup, refresh throttling, and strict validation.
"""
import time
from typing import Dict, Any, Optional
import jwt
from jwt import PyJWKClient, PyJWKClientError

class MicroserviceTokenVerifier:
    def __init__(
        self,
        jwks_url: str = "http://auth_service:8000/.well-known/jwks.json",
        issuer: str = "neuroread-auth",
        audience: str = "neuroread-api",
        cache_jwk_set: bool = True,
        lifespan: int = 300,  # 5 minutes cache
    ):
        self.jwks_url = jwks_url
        self.issuer = issuer
        self.audience = audience
        self.jwks_client = PyJWKClient(
            uri=jwks_url,
            cache_jwk_set=cache_jwk_set,
            lifespan=lifespan,
            headers={"User-Agent": "NeuroRead-Microservice-Verifier/1.0"},
            timeout=5.0,  # network timeout in seconds
        )
        self._last_refresh_attempt = 0.0
        self._refresh_cooldown = 10.0  # throttle unknown kid refreshes

    def verify_token(self, token: str) -> Dict[str, Any]:
        """
        Validates token signature, kid, algorithm, issuer, audience, and exp.
        Returns the decoded payload if valid, raises PyJWT exceptions otherwise.
        """
        try:
            signing_key = self.jwks_client.get_signing_key_from_jwt(token)
        except PyJWKClientError as e:
            # Check if unknown kid refresh should be throttled
            now = time.time()
            if now - self._last_refresh_attempt > self._refresh_cooldown:
                self._last_refresh_attempt = now
                self.jwks_client.jwk_set = None  # Force refresh from JWKS endpoint
                signing_key = self.jwks_client.get_signing_key_from_jwt(token)
            else:
                raise e

        payload = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=self.issuer,
            audience=self.audience,
            options={
                "verify_signature": True,
                "require": ["sub", "iss", "aud", "exp", "iat", "type", "sid", "jti"],
            },
        )

        if payload.get("type") != "access":
            raise jwt.InvalidTokenError("Token type must be 'access'.")

        return payload

# Singleton example for import in future microservice dependencies
# verifier = MicroserviceTokenVerifier()
