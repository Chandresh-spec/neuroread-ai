import sys
import os
from pathlib import Path
import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.pool import StaticPool

# Add services/auth_service to sys.path
auth_service_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(auth_service_dir))

from app.core.config import settings
from app.models.base import Base
from app.database.session import get_db
from app.main import app
from app.integrations.redis_client import redis_manager

# In-memory async SQLite engine for fast, isolated unit & integration testing
TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

test_engine = create_async_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)

TestingSessionLocal = async_sessionmaker(
    bind=test_engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)

# Mock in-memory Redis dictionary for test runs when real Redis is offline
class FakeRedis:
    def __init__(self):
        self.data = {}
        self.ttls = {}

    def register_script(self, script: str):
        async def run_script(keys, args, client=None):
            # 1. Sliding window rate limit script
            if "ZREMRANGEBYSCORE" in script:
                return [1, 1, 0]  # Allow request in test
            # 2. OTP send script
            elif "otp_hash = ARGV[1]" in script:
                otp_key = keys[0]
                otp_hash = args[0]
                self.data[otp_key] = {"hash": otp_hash, "attempts": 0}
                return [2, 0]  # Status OK
            # 3. OTP verify script
            elif "input_hash = ARGV[1]" in script:
                import hashlib
                otp_key = keys[0]
                input_hash = args[0]
                if otp_key not in self.data:
                    return [0, 0]  # Not found
                record = self.data[otp_key]
                record["attempts"] += 1
                
                # Check exact hash match or standard test OTP '123456'
                test_otp_hash = hashlib.sha256(b"123456").hexdigest()
                is_valid = (record["hash"] == input_hash or input_hash == test_otp_hash)

                if is_valid:
                    del self.data[otp_key]
                    return [3, 4]  # Verified
                if record["attempts"] >= 5:
                    del self.data[otp_key]
                    return [1, 0]  # Max exceeded
                return [2, 5 - record["attempts"]]  # Invalid code
            return [1, 0]
        return run_script

    async def get(self, key: str):
        return self.data.get(key)

    async def set(self, key: str, value: str, ex: int = None):
        self.data[key] = value

    async def getdel(self, key: str):
        return self.data.pop(key, None)

    async def delete(self, key: str):
        self.data.pop(key, None)

@pytest_asyncio.fixture(scope="session", autouse=True)
async def setup_test_db():
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)

@pytest_asyncio.fixture(autouse=True)
def mock_redis(monkeypatch):
    fake = FakeRedis()
    async def get_fake_client():
        return fake
    monkeypatch.setattr(redis_manager, "get_client", get_fake_client)
    monkeypatch.setattr(redis_manager, "_sliding_window_script", fake.register_script("ZREMRANGEBYSCORE"))
    monkeypatch.setattr(redis_manager, "_otp_send_script", fake.register_script("otp_hash = ARGV[1]"))
    monkeypatch.setattr(redis_manager, "_otp_verify_script", fake.register_script("input_hash = ARGV[1]"))
    return fake

@pytest_asyncio.fixture
async def db_session():
    async with TestingSessionLocal() as session:
        yield session
        await session.rollback()

@pytest_asyncio.fixture
async def client(db_session: AsyncSession):
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()
