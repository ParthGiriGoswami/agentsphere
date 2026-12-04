from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator


class IngestDocumentRequest(BaseModel):
    tenant_id: str = Field(..., min_length=3, max_length=64)
    document_id: str = Field(..., min_length=3, max_length=64)
    title: str = Field(..., min_length=2, max_length=160)
    filename: str = Field(..., min_length=3, max_length=160)
    mime_type: Literal["text/plain", "text/markdown", "text/csv", "application/json"] = "text/markdown"
    raw_text: str = Field(..., min_length=10, max_length=500_000)
    chunk_size: int = Field(default=380, ge=120, le=2000)
    chunk_overlap: int = Field(default=60, ge=0, le=500)
    version: int = Field(default=1, ge=1)

    @field_validator("filename")
    @classmethod
    def validate_extension(cls, v: str) -> str:
        allowed = (".txt", ".md", ".markdown", ".csv", ".json")
        if not v.lower().endswith(allowed):
            raise ValueError(f"Unsupported file format. Allowed: {', '.join(allowed)}")
        if ".." in v or "/" in v or "\\" in v:
            raise ValueError("Filename must not contain path separators or traversal segments.")
        return v


class ChunkOut(BaseModel):
    chunk_id: str
    tenant_id: str
    document_id: str
    document_title: str
    chunk_index: int
    content: str
    token_count: int
    embedding_dim: int
    metadata: Dict[str, object]


class IngestDocumentResponse(BaseModel):
    document_id: str
    tenant_id: str
    version: int
    status: Literal["indexed", "failed"]
    chunk_count: int
    total_tokens: int
    duration_ms: float
    chunks: List[ChunkOut]


class RetrieveRequest(BaseModel):
    tenant_id: str = Field(..., min_length=3, max_length=64)
    query: str = Field(..., min_length=2, max_length=500)
    top_k: int = Field(default=4, ge=1, le=20)


class RetrievalHit(BaseModel):
    chunk_id: str
    tenant_id: str
    document_id: str
    document_title: str
    chunk_index: int
    score: float
    content: str
    source: str
    token_count: int


class RetrieveResponse(BaseModel):
    tenant_id: str
    scanned_count: int
    cross_tenant_excluded: int
    latency_ms: float
    hits: List[RetrievalHit]


class CompletionRequest(BaseModel):
    provider: Literal["gemini", "sandbox-deterministic", "openai-compat-mock"] = "sandbox-deterministic"
    fallback_provider: Optional[Literal["sandbox-deterministic", "openai-compat-mock"]] = "openai-compat-mock"
    model: str = Field(default="as-sandbox-v2", min_length=2, max_length=80)
    system_prompt: str = Field(..., min_length=1, max_length=12000)
    user_prompt: str = Field(..., min_length=1, max_length=8000)
    context_snippets: List[str] = Field(default_factory=list, max_length=12)
    temperature: float = Field(default=0.2, ge=0.0, le=1.5)
    max_tokens: int = Field(default=1024, ge=32, le=8192)
    timeout_ms: int = Field(default=8000, ge=100, le=60000)
    max_retries: int = Field(default=2, ge=0, le=3)
    simulate_primary_outage: bool = False


class CompletionResponse(BaseModel):
    text: str
    provider_used: str
    model: str
    tokens_in: int
    tokens_out: int
    cost_usd: float
    latency_ms: float
    attempts: int
    fallback_triggered: bool
    fallback_reason: Optional[str] = None
