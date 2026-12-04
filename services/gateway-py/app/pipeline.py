import csv
import io
import json
import math
import re
import time
import uuid
from typing import Dict, List, Tuple

from .schemas import ChunkOut, IngestDocumentRequest, IngestDocumentResponse, RetrievalHit, RetrieveResponse

EMBEDDING_DIM = 96
STOP_WORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "will", "have", "has", "had", "not", "but", "all", "any", "can", "into",
}


def estimate_tokens(text: str) -> int:
    clean = text.strip()
    return 0 if not clean else max(1, math.ceil(len(clean) / 4))


def tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^a-z0-9\s_-]", " ", text.lower())
    return [tok for tok in cleaned.split() if len(tok) >= 2 and tok not in STOP_WORDS]


def compute_embedding(text: str) -> List[float]:
    """Deterministic L2-normalized 96-dim hashed unigram+bigram vector (Qdrant-compatible)."""
    vec = [0.0] * EMBEDDING_DIM
    tokens = tokenize(text)
    if not tokens:
        return vec
    features = list(tokens) + [f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1)]
    for feat in features:
        h = 2166136261
        for ch in feat:
            h ^= ord(ch)
            h = (h * 16777619) & 0xFFFFFFFF
        idx = h % EMBEDDING_DIM
        sign = 1.0 if (h & 1) == 0 else -1.0
        vec[idx] += sign * (0.65 if "_" in feat else 1.0)
    norm = math.sqrt(sum(v * v for v in vec))
    return vec if norm == 0 else [round(v / norm, 6) for v in vec]


def cosine_similarity(a: List[float], b: List[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def extract_text(raw_text: str, mime_type: str, filename: str) -> str:
    lower = filename.lower()
    normalized = raw_text.replace("\r\n", "\n").strip()
    if mime_type == "application/json" or lower.endswith(".json"):
        parsed = json.loads(normalized)
        return json.dumps(parsed, indent=2)
    if mime_type == "text/csv" or lower.endswith(".csv"):
        reader = csv.reader(io.StringIO(normalized))
        rows = [r for r in reader if r]
        if not rows:
            raise ValueError("CSV document is empty.")
        headers = [h.strip() for h in rows[0]]
        if len(rows) == 1:
            return " | ".join(headers)
        lines = []
        for idx, row in enumerate(rows[1:], start=1):
            pairs = [f"{h}: {row[i].strip() if i < len(row) else ''}" for i, h in enumerate(headers)]
            lines.append(f"Row {idx} — " + "; ".join(pairs))
        return "\n".join(lines)
    return normalized


class InMemoryVectorIndex:
    """Tenant-isolated vector index mirroring the Qdrant collection contract in Docker."""

    def __init__(self) -> None:
        self._records: List[Tuple[ChunkOut, List[float]]] = []

    def upsert_document(self, req: IngestDocumentRequest) -> IngestDocumentResponse:
        t0 = time.perf_counter()
        extracted = extract_text(req.raw_text, req.mime_type, req.filename)
        size = max(120, min(2000, req.chunk_size))
        overlap = max(0, min(size // 2, req.chunk_overlap))

        # Remove prior version chunks for repeatable, idempotent re-indexing
        self._records = [
            pair
            for pair in self._records
            if not (pair[0].tenant_id == req.tenant_id and pair[0].document_id == req.document_id)
        ]

        out_chunks: List[ChunkOut] = []
        start = 0
        index = 0
        while start < len(extracted) and index < 200:
            end = min(len(extracted), start + size)
            if end < len(extracted):
                window = extracted[start:end]
                for sep, ratio in (("\n\n", 0.45), (". ", 0.5), (" ", 0.6)):
                    pos = window.rfind(sep)
                    if pos > size * ratio:
                        end = start + pos + len(sep)
                        break
            content = extracted[start:end].strip()
            if content:
                emb = compute_embedding(content)
                chunk = ChunkOut(
                    chunk_id=f"chk_{uuid.uuid4().hex[:12]}",
                    tenant_id=req.tenant_id,
                    document_id=req.document_id,
                    document_title=req.title,
                    chunk_index=index,
                    content=content,
                    token_count=estimate_tokens(content),
                    embedding_dim=len(emb),
                    metadata={
                        "char_start": start,
                        "char_end": end,
                        "source": req.filename,
                        "version": req.version,
                    },
                )
                self._records.append((chunk, emb))
                out_chunks.append(chunk)
                index += 1
            if end >= len(extracted):
                break
            next_start = end - overlap
            start = next_start if next_start > start else end

        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return IngestDocumentResponse(
            document_id=req.document_id,
            tenant_id=req.tenant_id,
            version=req.version,
            status="indexed",
            chunk_count=len(out_chunks),
            total_tokens=sum(c.token_count for c in out_chunks),
            duration_ms=elapsed_ms,
            chunks=out_chunks,
        )

    def retrieve(self, tenant_id: str, query: str, top_k: int = 4) -> RetrieveResponse:
        t0 = time.perf_counter()
        tenant_pairs = [p for p in self._records if p[0].tenant_id == tenant_id]
        excluded = len(self._records) - len(tenant_pairs)
        q_vec = compute_embedding(query)
        q_terms = set(tokenize(query))

        hits: List[RetrievalHit] = []
        for chunk, emb in tenant_pairs:
            vec_sim = max(0.0, cosine_similarity(q_vec, emb))
            c_terms = set(tokenize(chunk.content))
            overlap = sum(1 for t in q_terms if t in c_terms or t in chunk.document_title.lower())
            lex = overlap / len(q_terms) if q_terms else 0.0
            score = round(vec_sim * 0.55 + lex * 0.45, 4)
            hits.append(
                RetrievalHit(
                    chunk_id=chunk.chunk_id,
                    tenant_id=chunk.tenant_id,
                    document_id=chunk.document_id,
                    document_title=chunk.document_title,
                    chunk_index=chunk.chunk_index,
                    score=score,
                    content=chunk.content,
                    source=str(chunk.metadata.get("source", "")),
                    token_count=chunk.token_count,
                )
            )
        hits.sort(key=lambda h: h.score, reverse=True)
        return RetrieveResponse(
            tenant_id=tenant_id,
            scanned_count=len(tenant_pairs),
            cross_tenant_excluded=excluded,
            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
            hits=hits[:top_k],
        )

    def stats(self) -> Dict[str, int]:
        tenants = {c.tenant_id for c, _ in self._records}
        return {"total_chunks": len(self._records), "tenants_indexed": len(tenants)}


vector_index = InMemoryVectorIndex()
