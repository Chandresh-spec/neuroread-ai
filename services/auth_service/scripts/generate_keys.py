"""
RSA Key Pair Generator for NeuroRead Auth Service (RS256 JWT & JWKS)
Generates RSA-2048 keypair with 65537 public exponent and unique key id (kid).
"""
import os
import json
import uuid
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization

def generate_key_pair(output_dir: str = "secrets", kid: str = None) -> dict:
    target_dir = Path(output_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    if not kid:
        kid = f"neuroread-key-{uuid.uuid4().hex[:8]}"

    # Generate RSA-2048 key with public exponent 65537
    private_key = rsa.generate_private_key(
        public_exponent=65537,
        key_size=2048,
    )

    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )

    public_key = private_key.public_key()
    public_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    priv_path = target_dir / "private_key.pem"
    pub_path = target_dir / "public_key.pem"
    meta_path = target_dir / "keys_meta.json"

    with open(priv_path, "wb") as f:
        f.write(private_pem)

    with open(pub_path, "wb") as f:
        f.write(public_pem)

    # Maintain key registry metadata
    meta = {
        "active_kid": kid,
        "keys": [
            {
                "kid": kid,
                "alg": "RS256",
                "use": "sig",
                "kty": "RSA",
                "status": "active",
                "public_pem_path": str(pub_path),
            }
        ]
    }

    if meta_path.exists():
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                existing_meta = json.load(f)
                # Keep older active keys as 'retiring' to support transition
                for k in existing_meta.get("keys", []):
                    if k.get("kid") != kid:
                        k["status"] = "retired"
                        meta["keys"].append(k)
        except Exception:
            pass

    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    print(f"[OK] Generated RSA-2048 key pair with kid: {kid}")
    print(f"     Private key: {priv_path}")
    print(f"     Public key:  {pub_path}")
    print(f"     Metadata:    {meta_path}")

    return {"kid": kid, "private_key_path": str(priv_path), "public_key_path": str(pub_path)}

if __name__ == "__main__":
    generate_key_pair()
