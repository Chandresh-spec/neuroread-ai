# NeuroRead — Microservices Architecture

## Phase 1: Authentication Microservice

NeuroRead is being transitioned from a monolithic architecture to a high-performance, resilient microservices architecture. **Phase 1** delivers the **FastAPI Authentication Microservice**, replacing legacy backend authentication with modern, security-hardened standards.

---

## 1. System Architecture

```
                               Browser / Client
                                      |
                                      v
                       +-------------------------------+
                       |        NGINX Gateway          |  (Port 80/443 Public)
                       +-------------------------------+
                                 |             |
                   /api/auth/*   |             |   /*
                                 v             v
                    +--------------------+   +-------------------+
                    | Auth Microservice  |   | Frontend (React)  |
                    | (FastAPI / Uvicorn)|   | (Nginx / Static)  |
                    +--------------------+   +-------------------+
                        |             |
                        v             v
             +------------------+   +-------------------+
             | PostgreSQL 16+   |   | Redis (In-Memory) |
             | (Database Pool)  |   | (Rate Limit/OTPs) |
             +------------------+   +-------------------+
```

### Key Security Principles:
- **Private Docker Network:** Only the NGINX API Gateway exposes public ports (`80`). PostgreSQL, Redis, and Auth Service communicate strictly on the internal isolated Docker network (`neuroread_internal`).
- **Asymmetric RS256 JWTs:** Access tokens are signed using RSA-2048 private keys and verified across future microservices via the public JWKS endpoint (`/.well-known/jwks.json`).
- **Opaque Refresh Tokens with Concurrency Safety:** Stored as cryptographic SHA-256 hashes in PostgreSQL. Rotations use PostgreSQL row-level locks (`SELECT ... FOR UPDATE`) to prevent race conditions.
- **Automatic Token Reuse Detection:** Replaying an already-consumed refresh token immediately revokes the entire token family and associated session.
- **Distributed Rate Limiting & Atomic OTPs:** Redis Lua scripts ensure atomic rate-limiting (sliding window) and tamper-proof 6-digit OTP verification with countdown cooldowns and brute-force attempt limits.
- **Double-Submit Signed CSRF Protection:** State-changing requests are guarded by cryptographically signed CSRF tokens matched with strict `Origin` and `Referer` validation.
- **Production Cookies:** `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookies for access and refresh tokens.

---

## 2. Directory Structure

```
NeuroReader/
├── docker-compose.yml              # Multi-container orchestration (NGINX, Auth, Postgres, Redis, Frontend)
├── nginx/
│   └── nginx.conf                  # Gateway reverse proxy, rate limits, headers, route distribution
├── services/
│   └── auth_service/
│       ├── app/
│       │   ├── api/
│       │   │   ├── dependencies.py # Current user, DB session, rate-limiter dependencies
│       │   │   └── v1/
│       │   │       ├── auth.py     # Register, OTP verify, login, refresh, logout, password reset
│       │   │       ├── oauth.py    # Google OAuth 2.0 with PKCE S256
│       │   │       ├── sessions.py # Session listing & individual revocation
│       │   │       └── jwks.py     # Public JWKS endpoint (RFC 7517)
│       │   ├── core/
│       │   │   ├── config.py       # Pydantic Settings v2
│       │   │   ├── exceptions.py   # Normalized domain exceptions & handlers
│       │   │   ├── logging.py      # Structured JSON logging & Correlation IDs
│       │   │   └── security.py     # Argon2id, RS256 JWT, RSA key management, CSRF
│       │   ├── database/
│       │   │   └── session.py      # Async SQLAlchemy 2.0 engine & sessionmaker
│       │   ├── integrations/
│       │   │   ├── redis_client.py # Redis client & Lua scripts
│       │   │   └── ses_client.py   # AWS SES email sender with dev console fallback
│       │   ├── middleware/
│       │   │   └── csrf.py         # Double-submit signed CSRF middleware
│       │   ├── models/             # SQLAlchemy ORM models (User, Session, RefreshToken, Audit)
│       │   ├── repositories/       # Concurrency-safe DB queries (with_for_update)
│       │   ├── schemas/            # Pydantic validation schemas
│       │   ├── services/           # Business logic layer
│       │   ├── utils/              # PyJWKClient reference for future microservices
│       │   └── main.py             # FastAPI entrypoint
│       ├── migrations/             # Async Alembic database migrations
│       ├── scripts/
│       │   ├── generate_keys.py    # RSA-2048 keypair generation with unique kid
│       │   └── rotate_keys.py      # Zero-downtime key rotation
│       ├── tests/                  # Automated pytest-asyncio test suite
│       ├── Dockerfile              # Production Python 3.12 container
│       ├── requirements.txt
│       └── .env.example
├── frontend-react/                 # React 18 SPA (Vite, TailwindCSS)
│   ├── src/
│   │   ├── utils/apiClient.js      # Centralized HTTP client (CSRF injection, 401 refresh queue)
│   │   └── components/LoginModal.jsx # Email-based OTP & password authentication modal
│   ├── Dockerfile                  # Multi-stage static build
│   └── nginx.conf
└── README.md
```

---

## 3. Environment Configuration

Copy `services/auth_service/.env.example` to `services/auth_service/.env` and update values:

```bash
cp services/auth_service/.env.example services/auth_service/.env
```

Key environment variables:
| Variable | Description | Default / Example |
|---|---|---|
| `DATABASE_URL` | Async PostgreSQL connection string | `postgresql+asyncpg://neuro_user:neuro_pass@auth_postgres:5432/neuroread_auth` |
| `REDIS_URL` | Redis connection string | `redis://redis:6379/0` |
| `RSA_PRIVATE_KEY_PATH` | Path to RSA-2048 private PEM | `secrets/rsa_private.pem` |
| `RSA_PUBLIC_KEY_PATH` | Path to RSA-2048 public PEM | `secrets/rsa_public.pem` |
| `RSA_KEY_ID` | Key identifier (`kid`) in JWT header | `neuroread-auth-key-01` |
| `CSRF_SECRET_KEY` | Secret for signed double-submit CSRF tokens | 64+ char random hex |
| `COOKIE_SECURE` | Set `true` in production (HTTPS) | `false` (in dev) |
| `AWS_SES_ENABLED` | Set `true` to deliver emails via SES | `false` (logs to console in dev) |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID | Optional in dev |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret | Optional in dev |

---

## 4. Running the System with Docker Compose

To start the entire NeuroRead stack (NGINX, Auth Service, PostgreSQL, Redis, Frontend):

```bash
# 1. Generate RSA Signing Keys (if not already generated)
cd services/auth_service
python scripts/generate_keys.py
cd ../..

# 2. Build and start containers
docker compose up --build -d

# 3. Apply database migrations
docker compose exec auth_service alembic upgrade head
```

The application is accessible at:
- **Web Application:** `http://localhost/`
- **Auth Health Check:** `http://localhost/health/live`
- **JWKS Endpoint:** `http://localhost/.well-known/jwks.json`
- **Auth API Docs:** `http://localhost/api/auth/docs`

---

## 5. Running the Auth Service Locally for Development

```bash
cd services/auth_service

# Install dependencies
pip install -r requirements.txt

# Generate RSA keys
python scripts/generate_keys.py

# Run migrations
alembic upgrade head

# Start development server
uvicorn app.main:app --reload --port 8000
```

---

## 6. Running Tests

The test suite covers cryptographic routines, JWT verification, OTP flows, concurrency locks, rate limiting, and CSRF protection:

```bash
cd services/auth_service
pytest tests/ -v
```

---

## 7. Inter-Service JWT Verification (For Future Microservices)

Future microservices (Book Service, AI Service, Billing Service) must **not** share database connections or private keys. Instead, they verify tokens independently using the public JWKS endpoint:

```python
from app.utils.pyjwk_client_example import MicroserviceJWTValidator

validator = MicroserviceJWTValidator(
    jwks_url="http://auth_service:8000/.well-known/jwks.json",
    expected_issuer="neuroread-auth",
    expected_audience="neuroread-api"
)

# In route dependency / middleware:
payload = validator.validate_token(access_token)
user_id = payload["sub"]
user_role = payload["role"]
```
