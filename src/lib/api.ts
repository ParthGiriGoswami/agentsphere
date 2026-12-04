// Strictly in-memory token store (never persisted to localStorage or sessionStorage)
let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;
let memoryActiveTenantOverride: string | null = null;

export function setSessionTokens(access: string | null, refresh: string | null): void {
  memoryAccessToken = access;
  memoryRefreshToken = refresh;
}

export function getAccessToken(): string | null {
  return memoryAccessToken;
}

export function getRefreshToken(): string | null {
  return memoryRefreshToken;
}

export function setTenantOverride(tenantId: string | null): void {
  memoryActiveTenantOverride = tenantId;
}

export function getTenantOverride(): string | null {
  return memoryActiveTenantOverride;
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;

  constructor(message: string, status: number, code: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; extraHeaders?: Record<string, string> } = {},
): Promise<{ data: T; meta?: Record<string, unknown>; requestId?: string }> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.extraHeaders ?? {}),
  };

  if (!options.skipAuth && memoryAccessToken) {
    headers.Authorization = `Bearer ${memoryAccessToken}`;
  }
  if (!options.skipAuth && memoryActiveTenantOverride) {
    headers['X-Tenant-Id'] = memoryActiveTenantOverride;
  }

  const res = await fetch(`/api/v1${path}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ApiError(`Unexpected response (${res.status})`, res.status, 'PARSE_ERROR');
    }
  }

  if (!res.ok) {
    const errObj = (json.error ?? {}) as { code?: string; message?: string; requestId?: string };
    throw new ApiError(
      errObj.message || `Request failed with HTTP ${res.status}`,
      res.status,
      errObj.code || 'API_ERROR',
      errObj.requestId,
    );
  }

  return json as { data: T; meta?: Record<string, unknown>; requestId?: string };
}
