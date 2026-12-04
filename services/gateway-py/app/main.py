import hmac
import json
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import StreamingResponse

from .config import settings
from .pipeline import vector_index
from .providers import ProviderError, execute_with_fallback, stream_completion_sse
from .schemas import (
    CompletionRequest,
    CompletionResponse,
    IngestDocumentRequest,
    IngestDocumentResponse,
    RetrieveRequest,
    RetrieveResponse,
)

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("agentsphere-gateway")
STARTED_AT = time.time()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info(json.dumps({"event": "startup", "service": settings.service_name}))
    yield
    logger.info(json.dumps({"event": "shutdown", "service": settings.service_name}))


app = FastAPI(
    title="AgentSphere Inference Gateway & Document Pipeline",
    version="1.0.0",
    description="Bounded Python 3 FastAPI service for document extraction, chunking, embedding, retrieval, and model provider abstraction.",
    lifespan=lifespan,
)


@app.middleware("http")
async def correlation_middleware(request: Request, call_next):
    req_id = request.headers.get("x-request-id") or f"gw_{uuid.uuid4().hex[:10]}"
    t0 = time.perf_counter()
    response: Response = await call_next(request)
    response.headers["X-Request-Id"] = req_id
    logger.info(
        json.dumps(
            {
                "service": settings.service_name,
                "requestId": req_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round((time.perf_counter() - t0) * 1000, 2),
            }
        )
    )
    return response


def verify_internal_token(x_internal_token: str = Header(default="")) -> None:
    expected = settings.gateway_internal_token.strip()
    if expected and not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=401, detail="Invalid internal gateway token.")


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": settings.service_name,
        "uptime_seconds": int(time.time() - STARTED_AT),
    }


@app.get("/ready")
def ready():
    return {
        "status": "ready",
        "index": vector_index.stats(),
        "providers": {
            "sandbox-deterministic": "healthy",
            "openai-compat-mock": "healthy",
            "gemini": "configured" if bool(settings.gemini_api_key) else "fallback_only",
        },
    }


@app.get("/v1/providers/health", dependencies=[Depends(verify_internal_token)])
def provider_health():
    return {
        "providers": [
            {"id": "sandbox-deterministic", "status": "healthy", "latency_ms": 20},
            {"id": "openai-compat-mock", "status": "healthy", "latency_ms": 38},
            {
                "id": "gemini",
                "status": "healthy" if settings.gemini_api_key else "degraded",
                "detail": "Configured" if settings.gemini_api_key else "GEMINI_API_KEY unset",
            },
        ]
    }


@app.post("/v1/documents/ingest", response_model=IngestDocumentResponse, dependencies=[Depends(verify_internal_token)])
def ingest_document(payload: IngestDocumentRequest):
    try:
        return vector_index.upsert_document(payload)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err


@app.post("/v1/documents/retrieve", response_model=RetrieveResponse, dependencies=[Depends(verify_internal_token)])
def retrieve_documents(payload: RetrieveRequest):
    return vector_index.retrieve(payload.tenant_id, payload.query, payload.top_k)


@app.post("/v1/completions", response_model=CompletionResponse, dependencies=[Depends(verify_internal_token)])
async def completions(payload: CompletionRequest):
    try:
        return await execute_with_fallback(payload)
    except ProviderError as err:
        raise HTTPException(status_code=502, detail=str(err)) from err


@app.post("/v1/completions/stream", dependencies=[Depends(verify_internal_token)])
async def completions_stream(payload: CompletionRequest):
    return StreamingResponse(stream_completion_sse(payload), media_type="text/event-stream")
