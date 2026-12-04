import { GoogleGenAI } from '@google/genai';
import type { ModelProvider } from './types.ts';
import { estimateTokens } from './rag.ts';

export interface GatewayCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  contextSnippets: string[];
  modelName: string;
  temperature: number;
  maxTokens: number;
  expectsJson?: boolean;
  outputSchemaJson?: string | null;
  forceProviderError?: boolean;
}

export interface GatewayCompletionResult {
  text: string;
  providerId: string;
  providerName: string;
  modelName: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  attempts: number;
  fallbackTriggered: boolean;
  fallbackReason?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildDeterministicResponse(req: GatewayCompletionRequest, provider: ModelProvider): string {
  if (provider.simulateMalformedJson) {
    return '{ "summary": "Malformed truncated payload without closing brace... ';
  }

  const contextCount = req.contextSnippets.length;
  const topSnippet = contextCount > 0 ? req.contextSnippets[0].slice(0, 220).trim() : '';

  if (req.expectsJson && req.outputSchemaJson) {
    const payload: Record<string, unknown> = {
      status: 'resolved',
      summary: topSnippet
        ? `Grounded response based on ${contextCount} tenant knowledge chunk(s): ${topSnippet}`
        : `Completed structured analysis for request: "${req.userPrompt.slice(0, 120)}".`,
      confidence: contextCount > 0 ? 0.91 : 0.76,
      citations: contextCount,
      recommendedAction: req.userPrompt.toLowerCase().includes('refund')
        ? 'Route refund action through human approval gate before invoking billing webhook.'
        : 'Proceed with standard tenant workflow policy.',
    };
    return JSON.stringify(payload, null, 2);
  }

  const lines: string[] = [];
  lines.push(`Analysis completed by ${provider.name} (${req.modelName}).`);
  lines.push('');
  if (contextCount > 0) {
    lines.push(`Retrieved ${contextCount} tenant-isolated knowledge excerpt(s):`);
    req.contextSnippets.slice(0, 3).forEach((s, idx) => {
      const compact = s.replace(/\s+/g, ' ').trim();
      lines.push(`${idx + 1}. ${compact.slice(0, 220)}${compact.length > 220 ? '…' : ''}`);
    });
    lines.push('');
    lines.push(
      `Recommendation for "${req.userPrompt.slice(0, 110)}": Apply the cited organization policy strictly within tenant boundaries and log the action under the current correlation ID.`,
    );
  } else {
    lines.push(
      `No matching tenant documents were retrieved for "${req.userPrompt.slice(0, 110)}". Responding using the active system prompt rules only.`,
    );
    lines.push(
      'Recommended next step: Verify any external action parameters or upload relevant policy documentation into the Knowledge Base for grounded retrieval.',
    );
  }
  return lines.join('\n');
}

async function callSingleProvider(
  provider: ModelProvider,
  req: GatewayCompletionRequest,
): Promise<{ text: string; tokensIn: number; tokensOut: number; latencyMs: number }> {
  const started = Date.now();

  if (!provider.enabled) {
    throw new Error(`Provider "${provider.name}" is disabled.`);
  }
  if (provider.simulateOutage || req.forceProviderError) {
    throw new Error(`Upstream 503 Service Unavailable from provider "${provider.name}".`);
  }

  if (provider.simulateLatencyMs > 0) {
    await sleep(Math.min(provider.simulateLatencyMs, provider.timeoutMs + 200));
  }

  // Optional FastAPI gateway forwarding when running in full Docker Compose stack
  const gatewayUrl = process.env.GATEWAY_PY_URL?.trim();
  if (gatewayUrl && process.env.USE_PYTHON_GATEWAY === 'true') {
    const response = await fetch(`${gatewayUrl.replace(/\/$/, '')}/v1/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.GATEWAY_INTERNAL_TOKEN
          ? { 'X-Internal-Token': process.env.GATEWAY_INTERNAL_TOKEN }
          : {}),
      },
      body: JSON.stringify({
        provider: provider.adapter,
        model: req.modelName,
        system_prompt: req.systemPrompt,
        user_prompt: req.userPrompt,
        context_snippets: req.contextSnippets,
        temperature: req.temperature,
        max_tokens: req.maxTokens,
      }),
    });
    if (!response.ok) {
      throw new Error(`FastAPI gateway returned HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      text: string;
      tokens_in: number;
      tokens_out: number;
    };
    return {
      text: data.text,
      tokensIn: data.tokens_in,
      tokensOut: data.tokens_out,
      latencyMs: Date.now() - started,
    };
  }

  const combinedInput = `${req.systemPrompt}\n\n${req.contextSnippets.join('\n')}\n\n${req.userPrompt}`;
  const estimatedIn = estimateTokens(combinedInput);

  // Real Gemini adapter if configured via server-side GEMINI_API_KEY
  if (provider.adapter === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not set on server; falling back to secondary adapter.');
    }
    const ai = new GoogleGenAI({ apiKey });
    const promptWithContext =
      req.contextSnippets.length > 0
        ? `Tenant Context:\n${req.contextSnippets.map((c, i) => `[${i + 1}] ${c}`).join('\n')}\n\nUser Request:\n${req.userPrompt}`
        : req.userPrompt;

    const modelToUse = req.modelName.startsWith('gemini-') ? req.modelName : 'gemini-2.5-flash';
    const result = await ai.models.generateContent({
      model: modelToUse,
      contents: promptWithContext,
      config: {
        systemInstruction: req.systemPrompt,
        temperature: req.temperature,
        maxOutputTokens: Math.min(req.maxTokens, 1024),
        ...(req.expectsJson ? { responseMimeType: 'application/json' } : {}),
      },
    });
    const text = result.text ?? '';
    const tokensIn = result.usageMetadata?.promptTokenCount ?? estimatedIn;
    const tokensOut = result.usageMetadata?.candidatesTokenCount ?? estimateTokens(text);
    return { text, tokensIn, tokensOut, latencyMs: Date.now() - started };
  }

  // Small realistic processing delay for sandbox/mock adapters
  await sleep(provider.adapter === 'openai-compat-mock' ? 45 : 25);
  const text = buildDeterministicResponse(req, provider);
  const tokensOut = estimateTokens(text);
  return { text, tokensIn: estimatedIn, tokensOut, latencyMs: Date.now() - started };
}

export async function invokeProviderGateway(
  primary: ModelProvider,
  fallback: ModelProvider | null,
  req: GatewayCompletionRequest,
  onProviderUpdate?: (providerId: string, patch: Partial<ModelProvider>) => void,
): Promise<GatewayCompletionResult> {
  const maxRetries = Math.max(0, Math.min(3, primary.maxRetries));
  let attempts = 0;
  let lastError: Error | null = null;

  for (let i = 0; i <= maxRetries; i++) {
    attempts += 1;
    try {
      const res = await withTimeout(
        callSingleProvider(primary, req),
        Math.max(150, primary.timeoutMs),
        primary.name,
      );
      const costUsd = Number(
        (
          (res.tokensIn / 1000) * primary.costPer1kInputUsd +
          (res.tokensOut / 1000) * primary.costPer1kOutputUsd
        ).toFixed(6),
      );
      onProviderUpdate?.(primary.id, {
        circuitState: 'closed',
        consecutiveFailures: 0,
        lastCheckedAt: new Date().toISOString(),
        lastLatencyMs: res.latencyMs,
      });
      return {
        text: res.text,
        providerId: primary.id,
        providerName: primary.name,
        modelName: req.modelName,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        costUsd,
        latencyMs: res.latencyMs,
        attempts,
        fallbackTriggered: false,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Unknown provider error');
      const nextFailures = primary.consecutiveFailures + i + 1;
      onProviderUpdate?.(primary.id, {
        consecutiveFailures: nextFailures,
        circuitState: nextFailures >= 2 ? 'open' : 'half_open',
        lastCheckedAt: new Date().toISOString(),
      });
      if (i < maxRetries) {
        const delay = Math.min(250, primary.backoffMs * Math.pow(2, i));
        await sleep(delay);
      }
    }
  }

  // Fallback provider execution
  if (fallback && fallback.id !== primary.id && fallback.enabled) {
    attempts += 1;
    const res = await withTimeout(
      callSingleProvider(fallback, { ...req, forceProviderError: false }),
      Math.max(250, fallback.timeoutMs),
      fallback.name,
    );
    const costUsd = Number(
      (
        (res.tokensIn / 1000) * fallback.costPer1kInputUsd +
        (res.tokensOut / 1000) * fallback.costPer1kOutputUsd
      ).toFixed(6),
    );
    onProviderUpdate?.(fallback.id, {
      circuitState: 'closed',
      consecutiveFailures: 0,
      lastCheckedAt: new Date().toISOString(),
      lastLatencyMs: res.latencyMs,
    });
    return {
      text: res.text,
      providerId: fallback.id,
      providerName: fallback.name,
      modelName: fallback.models[0] ?? req.modelName,
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd,
      latencyMs: res.latencyMs,
      attempts,
      fallbackTriggered: true,
      fallbackReason: lastError?.message ?? 'Primary provider failed',
    };
  }

  throw lastError ?? new Error('No healthy model provider available.');
}

export async function checkProviderHealth(provider: ModelProvider): Promise<{
  providerId: string;
  name: string;
  adapter: ModelProvider['adapter'];
  status: 'healthy' | 'degraded' | 'unavailable';
  latencyMs: number;
  circuitState: ModelProvider['circuitState'];
  detail: string;
  checkedAt: string;
}> {
  const checkedAt = new Date().toISOString();
  if (!provider.enabled) {
    return {
      providerId: provider.id,
      name: provider.name,
      adapter: provider.adapter,
      status: 'unavailable',
      latencyMs: 0,
      circuitState: 'open',
      detail: 'Disabled by administrator',
      checkedAt,
    };
  }
  if (provider.simulateOutage) {
    return {
      providerId: provider.id,
      name: provider.name,
      adapter: provider.adapter,
      status: 'unavailable',
      latencyMs: 0,
      circuitState: 'open',
      detail: 'Simulated outage active (HTTP 503)',
      checkedAt,
    };
  }
  if (provider.adapter === 'gemini' && !process.env.GEMINI_API_KEY?.trim()) {
    return {
      providerId: provider.id,
      name: provider.name,
      adapter: provider.adapter,
      status: 'degraded',
      latencyMs: 12,
      circuitState: 'half_open',
      detail: 'GEMINI_API_KEY not configured on server (will use fallback adapter)',
      checkedAt,
    };
  }
  if (provider.simulateLatencyMs > provider.timeoutMs) {
    return {
      providerId: provider.id,
      name: provider.name,
      adapter: provider.adapter,
      status: 'degraded',
      latencyMs: provider.simulateLatencyMs,
      circuitState: 'half_open',
      detail: `Latency (${provider.simulateLatencyMs}ms) exceeds timeout (${provider.timeoutMs}ms)`,
      checkedAt,
    };
  }
  return {
    providerId: provider.id,
    name: provider.name,
    adapter: provider.adapter,
    status: 'healthy',
    latencyMs: provider.simulateLatencyMs || (provider.adapter === 'gemini' ? 184 : 28),
    circuitState: 'closed',
    detail:
      provider.adapter === 'gemini'
        ? 'Server-side API key configured and ready'
        : 'Local deterministic adapter operational',
    checkedAt,
  };
}
