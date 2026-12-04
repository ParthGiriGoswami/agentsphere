import asyncio
import time
from typing import AsyncGenerator, Dict, Tuple

import httpx

from .config import settings
from .pipeline import estimate_tokens
from .schemas import CompletionRequest, CompletionResponse

RATE_CARD: Dict[str, Tuple[float, float]] = {
    "sandbox-deterministic": (0.0002, 0.0006),
    "gemini": (0.00035, 0.00105),
    "openai-compat-mock": (0.00045, 0.0012),
}


class ProviderError(RuntimeError):
    pass


async def _call_adapter(provider: str, req: CompletionRequest) -> Tuple[str, int, int]:
    combined = f"{req.system_prompt}\n{''.join(req.context_snippets)}\n{req.user_prompt}"
    tokens_in = estimate_tokens(combined)

    if provider == "gemini":
        if not settings.gemini_api_key:
            raise ProviderError("GEMINI_API_KEY is not configured in FastAPI gateway environment.")
        model_id = req.model if req.model.startswith("gemini-") else "gemini-2.5-flash"
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"
        prompt_text = req.user_prompt
        if req.context_snippets:
            ctx = "\n".join(f"[{i+1}] {s}" for i, s in enumerate(req.context_snippets))
            prompt_text = f"Tenant Context:\n{ctx}\n\nRequest:\n{req.user_prompt}"
        payload = {
            "systemInstruction": {"parts": [{"text": req.system_prompt}]},
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": {
                "temperature": req.temperature,
                "maxOutputTokens": min(req.max_tokens, 1024),
            },
        }
        async with httpx.AsyncClient(timeout=req.timeout_ms / 1000.0) as client:
            resp = await client.post(url, params={"key": settings.gemini_api_key}, json=payload)
            if resp.status_code >= 400:
                raise ProviderError(f"Gemini upstream returned HTTP {resp.status_code}")
            body = resp.json()
            text = body["candidates"][0]["content"]["parts"][0]["text"]
            meta = body.get("usageMetadata", {})
            return (
                text,
                int(meta.get("promptTokenCount", tokens_in)),
                int(meta.get("candidatesTokenCount", estimate_tokens(text))),
            )

    # Local deterministic / secondary mock adapters
    await asyncio.sleep(0.02)
    ctx_note = (
        f"Grounded across {len(req.context_snippets)} tenant chunk(s)."
        if req.context_snippets
        else "No retrieval excerpts supplied."
    )
    text = (
        f"[{provider} / {req.model}] {ctx_note} "
        f"Response for request: {req.user_prompt[:180]}"
    )
    return text, tokens_in, estimate_tokens(text)


async def execute_with_fallback(req: CompletionRequest) -> CompletionResponse:
    started = time.perf_counter()
    attempts = 0
    last_error = ""

    for retry in range(req.max_retries + 1):
        attempts += 1
        try:
            if req.simulate_primary_outage:
                raise ProviderError(f"Simulated HTTP 503 outage on primary provider '{req.provider}'.")
            text, t_in, t_out = await asyncio.wait_for(
                _call_adapter(req.provider, req),
                timeout=req.timeout_ms / 1000.0,
            )
            in_rate, out_rate = RATE_CARD[req.provider]
            cost = round((t_in / 1000.0) * in_rate + (t_out / 1000.0) * out_rate, 6)
            return CompletionResponse(
                text=text,
                provider_used=req.provider,
                model=req.model,
                tokens_in=t_in,
                tokens_out=t_out,
                cost_usd=cost,
                latency_ms=round((time.perf_counter() - started) * 1000, 2),
                attempts=attempts,
                fallback_triggered=False,
            )
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)
            if retry < req.max_retries:
                await asyncio.sleep(min(0.25, 0.05 * (2**retry)))

    if req.fallback_provider and req.fallback_provider != req.provider:
        attempts += 1
        text, t_in, t_out = await asyncio.wait_for(
            _call_adapter(req.fallback_provider, req),
            timeout=req.timeout_ms / 1000.0,
        )
        in_rate, out_rate = RATE_CARD[req.fallback_provider]
        cost = round((t_in / 1000.0) * in_rate + (t_out / 1000.0) * out_rate, 6)
        return CompletionResponse(
            text=text,
            provider_used=req.fallback_provider,
            model=req.model,
            tokens_in=t_in,
            tokens_out=t_out,
            cost_usd=cost,
            latency_ms=round((time.perf_counter() - started) * 1000, 2),
            attempts=attempts,
            fallback_triggered=True,
            fallback_reason=last_error,
        )

    raise ProviderError(last_error or "All providers failed.")


async def stream_completion_sse(req: CompletionRequest) -> AsyncGenerator[str, None]:
    result = await execute_with_fallback(req)
    words = result.text.split(" ")
    for idx, word in enumerate(words):
        chunk = word + (" " if idx < len(words) - 1 else "")
        yield f"event: token\ndata: {chunk}\n\n"
        await asyncio.sleep(0.01)
    yield f"event: done\ndata: {result.model_dump_json()}\n\n"
