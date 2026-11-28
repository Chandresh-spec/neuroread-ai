import pytest
import jwt
from datetime import timedelta
from app.core.security import (
    hash_password,
    verify_password,
    create_access_token,
    decode_access_token,
    generate_refresh_token,
    hash_token,
    key_manager,
    generate_csrf_token,
    verify_csrf_token,
)
from app.core.exceptions import TokenExpiredException, InvalidTokenException
from app.utils.pyjwk_client_example import MicroserviceTokenVerifier

def test_argon2id_password_hashing():
    pw = "SuperSecretP@ssword123!"
    hashed = hash_password(pw)
    assert hashed.startswith("$argon2id$")
    assert verify_password(pw, hashed) is True
    assert verify_password("WrongPassword!", hashed) is False
    assert verify_password("", hashed) is False

def test_jwt_rs256_generation_and_verification():
    user_id = "11111111-2222-3333-4444-555555555555"
    session_id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    token = create_access_token(user_id=user_id, session_id=session_id, role="admin")

    # Decode using security helper
    payload = decode_access_token(token)
    assert payload["sub"] == user_id
    assert payload["sid"] == session_id
    assert payload["role"] == "admin"
    assert payload["type"] == "access"
    assert payload["iss"] == "neuroread-auth"
    assert payload["aud"] == "neuroread-api"

    # Verify headers
    headers = jwt.get_unverified_header(token)
    assert headers["alg"] == "RS256"
    assert headers["typ"] == "JWT"
    assert headers["kid"] == key_manager.active_kid

def test_jwt_tampering_rejected():
    user_id = "11111111-2222-3333-4444-555555555555"
    session_id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    token = create_access_token(user_id=user_id, session_id=session_id)

    # Tamper token signature
    tampered = token[:-5] + "XXXXX"
    with pytest.raises(InvalidTokenException):
        decode_access_token(tampered)

def test_jwt_expired_token_rejected():
    user_id = "11111111-2222-3333-4444-555555555555"
    session_id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    # Create expired token (-1 minute)
    token = create_access_token(
        user_id=user_id,
        session_id=session_id,
        expires_delta=timedelta(minutes=-1)
    )
    with pytest.raises(TokenExpiredException):
        decode_access_token(token)

def test_opaque_refresh_token_entropy_and_hash():
    raw1, hash1 = generate_refresh_token()
    raw2, hash2 = generate_refresh_token()

    assert raw1 != raw2
    assert len(raw1) >= 32
    assert hash1 == hash_token(raw1)
    assert len(hash1) == 64  # SHA-256 hex length

def test_csrf_token_generation_and_validation():
    token = generate_csrf_token("test-session")
    assert verify_csrf_token(token) is True
    assert verify_csrf_token("tampered-token") is False
    assert verify_csrf_token("") is False

def test_jwks_format():
    jwks = key_manager.get_jwks()
    assert "keys" in jwks
    assert len(jwks["keys"]) >= 1
    key = jwks["keys"][0]
    assert key["kty"] == "RSA"
    assert key["alg"] == "RS256"
    assert key["use"] == "sig"
    assert key["kid"] == key_manager.active_kid
    assert "n" in key and "e" in key
    # Ensure private parameters (d, p, q, dp, dq, qi) are NEVER exposed
    for priv in ["d", "p", "q", "dp", "dq", "qi"]:
        assert priv not in key
