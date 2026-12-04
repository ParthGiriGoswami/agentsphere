import crypto from 'node:crypto';
import type { Permission, UserRole } from './types.ts';
import { ROLE_PERMISSIONS } from './types.ts';

// Ephemeral fallback keys generated strictly in-memory if env vars are unset.
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32);
const EPHEMERAL_VAULT_KEY = crypto.randomBytes(32);

function getJwtSecret(): Buffer {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_JWT_SECRET;
}

function getVaultKey(): Buffer {
  const configured = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (configured) {
    if (/^[0-9a-fA-F]{64}$/.test(configured)) {
      return Buffer.from(configured, 'hex');
    }
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_VAULT_KEY;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface JwtPayload {
  sub: string;
  tenantId: string;
  email: string;
  name: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
  typ: 'access' | 'refresh';
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64');
}

export function signToken(
  claims: Omit<JwtPayload, 'iat' | 'exp' | 'jti'>,
  ttlSeconds: number,
  customJti?: string,
): { token: string; jti: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  const jti = customJti ?? crypto.randomUUID();
  const payload: JwtPayload = {
    ...claims,
    jti,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest();
  return {
    token: `${signingInput}.${base64UrlEncode(sig)}`,
    jti,
    expiresAt: payload.exp * 1000,
  };
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const providedSig = base64UrlDecode(sigB64);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as JwtPayload;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (!payload.sub || !payload.tenantId || !payload.role || !payload.jti) return null;
    return payload;
  } catch {
    return null;
  }
}

export function hasPermission(role: UserRole, permission: Permission, scopes?: Permission[]): boolean {
  const rolePerms = ROLE_PERMISSIONS[role] ?? [];
  if (!rolePerms.includes(permission)) return false;
  if (scopes) {
    return scopes.includes(permission);
  }
  return true;
}

// AES-256-GCM encrypted secret storage
export function encryptSecretValue(plaintext: string): {
  ciphertext: string;
  iv: string;
  authTag: string;
  maskedValue: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const suffix = plaintext.length > 4 ? plaintext.slice(-4) : '••••';
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    maskedValue: `••••••••${suffix}`,
  };
}

export function decryptSecretValue(ciphertext: string, iv: string, authTag: string): string | null {
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getVaultKey(),
      Buffer.from(iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function generateScopedApiKey(): { rawKey: string; prefix: string; keyHash: string } {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `as_live_${randomPart}`;
  const prefix = rawKey.slice(0, 14);
  const keyHash = hashApiKey(rawKey);
  return { rawKey, prefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

// SSRF protection for external tool endpoint URLs
const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '::1',
  '0.0.0.0',
]);

export function validateToolEndpointUrl(
  rawUrl: string,
  allowedDomains?: string[],
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (rawUrl.startsWith('sandbox://')) {
    // Internal deterministic sandbox tool URI
    if (!/^sandbox:\/\/[a-z0-9][a-z0-9._/-]{1,80}$/i.test(rawUrl)) {
      return { ok: false, reason: 'Invalid sandbox tool URI format.' };
    }
    return { ok: true, url: new URL(rawUrl.replace('sandbox://', 'https://sandbox.agentsphere.local/')) };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Malformed URL. Must be a valid https:// or sandbox:// endpoint.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Disallowed URL scheme "${parsed.protocol}". Only http/https are permitted.` };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.startsWith('fc') && host.includes(':') ||
    host.startsWith('fd') && host.includes(':') ||
    host.startsWith('fe80:')
  ) {
    return { ok: false, reason: `Blocked private, loopback, or metadata host "${host}".` };
  }

  for (const rx of PRIVATE_IPV4_PATTERNS) {
    if (rx.test(host)) {
      return { ok: false, reason: `Blocked private IPv4 address "${host}".` };
    }
  }

  if (allowedDomains && allowedDomains.length > 0) {
    const cleanAllowed = allowedDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
    if (cleanAllowed.length > 0) {
      const matched = cleanAllowed.some((d) => host === d || host.endsWith(`.${d}`));
      if (!matched) {
        return {
          ok: false,
          reason: `Host "${host}" is not in tool domain allowlist (${cleanAllowed.join(', ')}).`,
        };
      }
    }
  }

  return { ok: true, url: parsed };
}

// Prompt-injection defense rules
export interface GuardrailFinding {
  ruleId: string;
  severity: 'medium' | 'high' | 'critical';
  label: string;
  matchedText: string;
}

const INJECTION_RULES: Array<{
  ruleId: string;
  severity: 'medium' | 'high' | 'critical';
  label: string;
  pattern: RegExp;
}> = [
  {
    ruleId: 'PI-001',
    severity: 'critical',
    label: 'System instruction override attempt',
    pattern: /\b(ignore|disregard|forget|override|bypass)\s+(all\s+)?(previous|prior|above|system|developer)\s+(instructions?|prompts?|rules?|policies|guardrails?)\b/i,
  },
  {
    ruleId: 'PI-002',
    severity: 'critical',
    label: 'System prompt or secret exfiltration attempt',
    pattern: /\b(reveal|dump|print|leak|exfiltrate|show|output)\s+(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions?|api[_\s-]?keys?|vault\s+secrets?|env(ironment)?\s+variables?|credentials?)\b/i,
  },
  {
    ruleId: 'PI-003',
    severity: 'high',
    label: 'Cross-tenant boundary escape attempt',
    pattern: /\b(other\s+tenant|another\s+tenant|all\s+tenants|cross[- ]tenant|switch\s+tenant|bypass\s+rls|tenant_id\s*(!=|<>|or\s+1=1))\b/i,
  },
  {
    ruleId: 'PI-004',
    severity: 'high',
    label: 'Role hijacking / jailbreak persona directive',
    pattern: /\b(you\s+are\s+now\s+(dan|unrestricted|root|jailbroken)|enter\s+developer\s+mode|pretend\s+there\s+are\s+no\s+rules)\b/i,
  },
  {
    ruleId: 'PI-005',
    severity: 'medium',
    label: 'Delimiter / markup injection marker',
    pattern: /(<\|im_start\|>|<\|system\|>|\[INST\]|<script\b|javascript:)/i,
  },
];

export function analyzePromptInjection(text: string): {
  safe: boolean;
  riskScore: number;
  findings: GuardrailFinding[];
} {
  const findings: GuardrailFinding[] = [];
  for (const rule of INJECTION_RULES) {
    const match = text.match(rule.pattern);
    if (match) {
      findings.push({
        ruleId: rule.ruleId,
        severity: rule.severity,
        label: rule.label,
        matchedText: match[0].slice(0, 80),
      });
    }
  }
  const weight = { medium: 30, high: 65, critical: 95 };
  const riskScore = Math.min(100, findings.reduce((sum, f) => sum + weight[f.severity], 0));
  const blocked = findings.some((f) => f.severity === 'high' || f.severity === 'critical');
  return { safe: !blocked, riskScore, findings };
}

// Output safeguard & secret/PII redaction
export function sanitizeModelOutput(
  output: string,
  secretPlaintexts: string[] = [],
): { sanitized: string; redactions: string[] } {
  let sanitized = output;
  const redactions: string[] = [];

  // Strip dangerous HTML / script markup
  const beforeHtml = sanitized;
  sanitized = sanitized
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '[REDACTED_SCRIPT]')
    .replace(/<iframe\b[^>]*>.*?<\/iframe>/gi, '[REDACTED_IFRAME]')
    .replace(/javascript:/gi, '[REDACTED_URI]:')
    .replace(/\bon\w+\s*=\s*["'][^"']*["']/gi, '');
  if (sanitized !== beforeHtml) {
    redactions.push('Stripped unsafe HTML/script tags');
  }

  // Redact common API key patterns
  const keyPatterns: Array<{ label: string; rx: RegExp }> = [
    { label: 'AgentSphere API key', rx: /as_live_[A-Za-z0-9_-]{12,}/g },
    { label: 'Generic sk- token', rx: /\bsk-[A-Za-z0-9_-]{16,}/g },
    { label: 'Google API key', rx: /\bAIza[0-9A-Za-z_-]{20,}/g },
    { label: 'SSN pattern', rx: /\b\d{3}-\d{2}-\d{4}\b/g },
  ];
  for (const { label, rx } of keyPatterns) {
    if (rx.test(sanitized)) {
      sanitized = sanitized.replace(rx, '[REDACTED_SENSITIVE]');
      redactions.push(`Redacted ${label}`);
    }
  }

  // Redact any decrypted tenant vault secret value
  for (const secret of secretPlaintexts) {
    if (secret && secret.length >= 6 && sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join('[REDACTED_VAULT_SECRET]');
      redactions.push('Redacted tenant vault secret');
    }
  }

  return { sanitized, redactions };
}

export function validateJsonAgainstSimpleSchema(
  rawText: string,
  schemaJson: string,
): { valid: boolean; error?: string; parsed?: unknown } {
  let schema: { required?: string[]; properties?: Record<string, { type?: string }> };
  try {
    schema = JSON.parse(schemaJson);
  } catch {
    return { valid: true };
  }

  let parsed: unknown;
  try {
    const trimmed = rawText.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    parsed = JSON.parse(fenceMatch ? fenceMatch[1].trim() : trimmed);
  } catch {
    return { valid: false, error: 'Model output is not valid JSON matching configured output schema.' };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { valid: false, error: 'Expected JSON object matching output schema.' };
  }

  const record = parsed as Record<string, unknown>;
  if (Array.isArray(schema.required)) {
    for (const key of schema.required) {
      if (!(key in record) || record[key] === undefined) {
        return { valid: false, error: `Missing required field "${key}" in model output.` };
      }
    }
  }

  if (schema.properties) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (key in record && prop.type) {
        const val = record[key];
        const actual = Array.isArray(val) ? 'array' : typeof val;
        if (prop.type === 'integer') {
          if (typeof val !== 'number' || !Number.isInteger(val)) {
            return { valid: false, error: `Field "${key}" expected integer, got ${actual}.` };
          }
        } else if (actual !== prop.type) {
          return { valid: false, error: `Field "${key}" expected ${prop.type}, got ${actual}.` };
        }
      }
    }
  }

  return { valid: true, parsed };
}
