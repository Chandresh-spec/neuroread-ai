"""
Controlled JWKS Key Rotation Script for NeuroRead Auth Service
Steps:
1. Generates new RSA-2048 keypair.
2. Appends to active JWKS public registry so verification caches discover it.
3. Switches active signing key to the new private key.
4. Keeps previous public key until expiration window elapses.
"""
import sys
import uuid
from pathlib import Path
from generate_keys import generate_key_pair

def rotate_keys(secrets_dir: str = "secrets") -> dict:
    new_kid = f"neuroread-key-{uuid.uuid4().hex[:8]}"
    print(f"[INFO] Initiating controlled key rotation. New kid: {new_kid}")
    result = generate_key_pair(output_dir=secrets_dir, kid=new_kid)
    print(f"[SUCCESS] Key rotation complete. Auth Service signing with {new_kid}.")
    return result

if __name__ == "__main__":
    secrets_directory = sys.argv[1] if len(sys.argv) > 1 else "secrets"
    rotate_keys(secrets_directory)
