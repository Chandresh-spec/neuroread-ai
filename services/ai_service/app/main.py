import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.ai import router as ai_router

app = FastAPI(
    title="NeuroReader AI Assistant Service",
    version="1.0.0",
    docs_url="/api/ai/docs",
    openapi_url="/api/ai/openapi.json",
)

_allowed_origins = [
    o.strip()
    for o in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost,http://127.0.0.1,http://localhost:5173",
    ).split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ai_router)


@app.get("/health/live")
async def health_live():
    return {"status": "ok", "service": "ai_service"}
