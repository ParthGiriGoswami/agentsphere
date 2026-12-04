from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_readiness():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert "x-request-id" in res.headers

    ready = client.get("/ready")
    assert ready.status_code == 200
    assert ready.json()["status"] == "ready"


def test_document_pipeline_and_tenant_isolation():
    doc_a = client.post(
        "/v1/documents/ingest",
        json={
            "tenant_id": "ten_alpha",
            "document_id": "doc_a1",
            "title": "Alpha Policy",
            "filename": "alpha-refund.md",
            "mime_type": "text/markdown",
            "raw_text": "Alpha refunds above $250 require human operator approval and idempotency key.",
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert doc_a.status_code == 200
    assert doc_a.json()["chunk_count"] >= 1

    doc_b = client.post(
        "/v1/documents/ingest",
        json={
            "tenant_id": "ten_beta",
            "document_id": "doc_b1",
            "title": "Beta Secret",
            "filename": "beta-secret.md",
            "mime_type": "text/markdown",
            "raw_text": "Confidential code BETA-SECRET-9921 restricted strictly to ten_beta.",
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert doc_b.status_code == 200

    # Query as ten_alpha looking for ten_beta marker
    search = client.post(
        "/v1/documents/retrieve",
        json={
            "tenant_id": "ten_alpha",
            "query": "BETA-SECRET-9921 confidential code",
            "top_k": 5,
        },
    )
    assert search.status_code == 200
    body = search.json()
    assert body["cross_tenant_excluded"] >= 1
    assert all(hit["tenant_id"] == "ten_alpha" for hit in body["hits"])
    assert not any("BETA-SECRET-9921" in hit["content"] for hit in body["hits"])


def test_invalid_file_extension_rejected():
    res = client.post(
        "/v1/documents/ingest",
        json={
            "tenant_id": "ten_alpha",
            "document_id": "doc_bad",
            "title": "Bad Binary",
            "filename": "payload.exe",
            "mime_type": "text/plain",
            "raw_text": "Invalid executable upload attempt.",
        },
    )
    assert res.status_code == 422


def test_provider_outage_triggers_fallback():
    res = client.post(
        "/v1/completions",
        json={
            "provider": "sandbox-deterministic",
            "fallback_provider": "openai-compat-mock",
            "model": "as-sandbox-v2",
            "system_prompt": "Be concise.",
            "user_prompt": "Summarize fallback SLA.",
            "max_retries": 1,
            "simulate_primary_outage": True,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["fallback_triggered"] is True
    assert data["provider_used"] == "openai-compat-mock"
    assert data["attempts"] == 3
