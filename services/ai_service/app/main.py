from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.ai import router as ai_router

app = FastAPI(
    title="NeuroReader AI Assistant Service",
    version="1.0.0",
    docs_url="/api/ai/docs",
    openapi_url="/api/ai/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost",
        "http://127.0.0.1",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ai_router)


@app.get("/health/live")
async def health_live():
    return {"status": "ok", "service": "ai_service"}
