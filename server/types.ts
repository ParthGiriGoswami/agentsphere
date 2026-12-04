export type UserRole =
  | 'platform_admin'
  | 'org_owner'
  | 'ai_builder'
  | 'workflow_operator'
  | 'auditor';

export type Permission =
  | 'tenants:read'
  | 'tenants:write'
  | 'agents:read'
  | 'agents:write'
  | 'prompts:read'
  | 'prompts:write'
  | 'prompts:approve'
  | 'tools:read'
  | 'tools:write'
  | 'knowledge:read'
  | 'knowledge:write'
  | 'executions:read'
  | 'executions:run'
  | 'executions:cancel'
  | 'approvals:read'
  | 'approvals:decide'
  | 'providers:read'
  | 'providers:write'
  | 'billing:read'
  | 'billing:write'
  | 'secrets:read'
  | 'secrets:write'
  | 'apikeys:read'
  | 'apikeys:write'
  | 'audit:read'
  | 'evals:run'
  | 'incidents:read'
  | 'incidents:write';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  platform_admin: [
    'tenants:read', 'tenants:write',
    'agents:read', 'agents:write',
    'prompts:read', 'prompts:write', 'prompts:approve',
    'tools:read', 'tools:write',
    'knowledge:read', 'knowledge:write',
    'executions:read', 'executions:run', 'executions:cancel',
    'approvals:read', 'approvals:decide',
    'providers:read', 'providers:write',
    'billing:read', 'billing:write',
    'secrets:read', 'secrets:write',
    'apikeys:read', 'apikeys:write',
    'audit:read',
    'evals:run',
    'incidents:read', 'incidents:write',
  ],
  org_owner: [
    'tenants:read',
    'agents:read', 'agents:write',
    'prompts:read', 'prompts:write', 'prompts:approve',
    'tools:read', 'tools:write',
    'knowledge:read', 'knowledge:write',
    'executions:read', 'executions:run', 'executions:cancel',
    'approvals:read', 'approvals:decide',
    'providers:read', 'providers:write',
    'billing:read', 'billing:write',
    'secrets:read', 'secrets:write',
    'apikeys:read', 'apikeys:write',
    'audit:read',
    'evals:run',
    'incidents:read', 'incidents:write',
  ],
  ai_builder: [
    'tenants:read',
    'agents:read', 'agents:write',
    'prompts:read', 'prompts:write',
    'tools:read', 'tools:write',
    'knowledge:read', 'knowledge:write',
    'executions:read', 'executions:run', 'executions:cancel',
    'approvals:read',
    'providers:read',
    'billing:read',
    'secrets:read',
    'apikeys:read',
    'audit:read',
    'evals:run',
    'incidents:read', 'incidents:write',
  ],
  workflow_operator: [
    'tenants:read',
    'agents:read',
    'prompts:read',
    'tools:read',
    'knowledge:read',
    'executions:read', 'executions:run', 'executions:cancel',
    'approvals:read', 'approvals:decide',
    'providers:read',
    'billing:read',
    'audit:read',
    'incidents:read', 'incidents:write',
  ],
  auditor: [
    'tenants:read',
    'agents:read',
    'prompts:read',
    'tools:read',
    'knowledge:read',
    'executions:read',
    'approvals:read',
    'providers:read',
    'billing:read',
    'secrets:read',
    'apikeys:read',
    'audit:read',
    'incidents:read',
  ],
};

export type PlanTier = 'starter' | 'growth' | 'enterprise';

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  plan: PlanTier;
  status: 'active' | 'suspended';
  monthlyTokenQuota: number;
  monthlySpendCapUsd: number;
  rateLimitRpm: number;
  enforceQuotas: boolean;
  branchProtectionEnabled: boolean;
  tokensUsedThisMonth: number;
  spendUsedThisMonthUsd: number;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  passwordSalt: string;
  isDemoPersona?: boolean;
  createdAt: string;
}

export interface SafeUser {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: UserRole;
  permissions: Permission[];
  createdAt: string;
}

export type WorkflowStepType =
  | 'input_guard'
  | 'retrieve_knowledge'
  | 'llm_reason'
  | 'tool_call'
  | 'human_approval'
  | 'schema_validate'
  | 'output_guard';

export interface WorkflowStepConfig {
  id: string;
  order: number;
  name: string;
  type: WorkflowStepType;
  toolId?: string;
  topK?: number;
  description: string;
  required?: boolean;
}

export interface Agent {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description: string;
  status: 'active' | 'draft' | 'paused';
  activePromptVersionId: string | null;
  primaryProviderId: string;
  fallbackProviderId: string | null;
  modelName: string;
  temperature: number;
  maxSteps: number;
  maxTokensPerRun: number;
  maxCostPerRunUsd: number;
  timeoutMs: number;
  allowedToolIds: string[];
  outputSchemaJson: string | null;
  workflowSteps: WorkflowStepConfig[];
  totalRuns: number;
  createdAt: string;
  updatedAt: string;
}

export type PromptStatus = 'draft' | 'in_review' | 'approved' | 'published' | 'archived';

export interface PromptVersion {
  id: string;
  tenantId: string;
  agentId: string;
  version: string;
  branch: 'main' | 'staging' | 'feature';
  status: PromptStatus;
  systemPrompt: string;
  variables: string[];
  commitMessage: string;
  releaseTag?: string;
  createdBy: string;
  reviewedBy?: string;
  reviewNote?: string;
  createdAt: string;
  publishedAt?: string;
}

export interface ToolDefinition {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  kind: 'sandbox_internal' | 'http_webhook';
  method: 'GET' | 'POST' | 'PUT';
  endpointUrl: string;
  inputSchema: Record<string, unknown>;
  idempotent: boolean;
  requiresApproval: boolean;
  timeoutMs: number;
  maxRetries: number;
  allowedDomains: string[];
  status: 'enabled' | 'disabled';
  createdAt: string;
}

export interface KnowledgeDocument {
  id: string;
  tenantId: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  rawText: string;
  chunkSize: number;
  chunkOverlap: number;
  chunkCount: number;
  totalTokens: number;
  version: number;
  status: 'pending' | 'processing' | 'indexed' | 'failed';
  errorMessage?: string;
  tags: string[];
  uploadedBy: string;
  createdAt: string;
  indexedAt?: string;
}

export interface KnowledgeChunk {
  id: string;
  tenantId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  embedding: number[];
  metadata: {
    charStart: number;
    charEnd: number;
    source: string;
    version: number;
  };
}

export type ExecutionStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'blocked';

export interface ExecutionStepTrace {
  id: string;
  stepIndex: number;
  stepName: string;
  stepType: WorkflowStepType;
  status: 'completed' | 'paused' | 'failed' | 'blocked' | 'skipped';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  providerUsed?: string;
  toolName?: string;
  idempotencyKey?: string;
  inputSummary: string;
  outputSummary: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  metadata?: Record<string, unknown>;
}

export interface ExecutionRecord {
  id: string;
  tenantId: string;
  agentId: string;
  agentName: string;
  promptVersion: string;
  triggeredBy: string;
  idempotencyKey?: string;
  correlationId: string;
  status: ExecutionStatus;
  inputPrompt: string;
  finalOutput: string | null;
  errorMessage?: string;
  currentStepIndex: number;
  maxSteps: number;
  totalTokensIn: number;
  totalTokensOut: number;
  totalCostUsd: number;
  totalDurationMs: number;
  providerUsed: string;
  fallbackTriggered: boolean;
  steps: ExecutionStepTrace[];
  executedToolKeys: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  tenantId: string;
  executionId: string;
  agentId: string;
  agentName: string;
  stepIndex: number;
  toolId: string;
  toolName: string;
  actionSummary: string;
  proposedPayload: Record<string, unknown>;
  riskLevel: 'medium' | 'high' | 'critical';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  requestedBy: string;
  decidedBy?: string;
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface ModelProvider {
  id: string;
  name: string;
  adapter: 'gemini' | 'sandbox-deterministic' | 'openai-compat-mock';
  models: string[];
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  backoffMs: number;
  costPer1kInputUsd: number;
  costPer1kOutputUsd: number;
  priority: number;
  enabled: boolean;
  simulateOutage: boolean;
  simulateLatencyMs: number;
  simulateMalformedJson: boolean;
  circuitState: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  lastCheckedAt: string;
  lastLatencyMs: number;
}

export interface EncryptedSecret {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  maskedValue: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  createdBy: string;
  createdAt: string;
  rotatedAt: string;
}

export interface ScopedApiKey {
  id: string;
  tenantId: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: Permission[];
  status: 'active' | 'revoked';
  createdBy: string;
  lastUsedAt?: string;
  createdAt: string;
  revokedAt?: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorId: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: 'success' | 'denied' | 'failure';
  correlationId: string;
  details: string;
  timestamp: string;
}

export interface DailyUsagePoint {
  date: string;
  tenantId: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  executions: number;
  blocked: number;
}

export interface SimulatedInvoice {
  id: string;
  tenantId: string;
  period: string;
  plan: PlanTier;
  baseFeeUsd: number;
  usageFeeUsd: number;
  totalUsd: number;
  tokensBilled: number;
  status: 'draft' | 'issued' | 'simulated_paid';
  createdAt: string;
}

export interface EvalCaseResult {
  id: string;
  name: string;
  category:
    | 'prompt_injection'
    | 'tenant_isolation'
    | 'tool_authorization'
    | 'output_schema'
    | 'provider_fallback'
    | 'loop_bound'
    | 'cost_limit'
    | 'idempotency';
  passed: boolean;
  durationMs: number;
  expected: string;
  observed: string;
}

export interface EvalRun {
  id: string;
  tenantId: string;
  triggeredBy: string;
  total: number;
  passed: number;
  failed: number;
  createdAt: string;
  results: EvalCaseResult[];
}

export interface IncidentRecord {
  id: string;
  tenantId: string;
  title: string;
  scenario:
    | 'token_cost_spike'
    | 'runaway_agent_loop'
    | 'provider_outage'
    | 'cross_tenant_retrieval'
    | 'incorrect_tool_execution';
  severity: 'medium' | 'high' | 'critical';
  status: 'open' | 'investigating' | 'mitigated' | 'resolved';
  summary: string;
  evidenceLog: string[];
  rootCause: string;
  preventionAction: string;
  linkedExecutionId?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface RefreshTokenRecord {
  jti: string;
  userId: string;
  tenantId: string;
  expiresAt: number;
  revoked: boolean;
}

export interface DataStoreSnapshot {
  schemaVersion: number;
  adminBootstrapped: boolean;
  tenants: Tenant[];
  users: UserRecord[];
  agents: Agent[];
  promptVersions: PromptVersion[];
  tools: ToolDefinition[];
  documents: KnowledgeDocument[];
  chunks: KnowledgeChunk[];
  executions: ExecutionRecord[];
  approvals: ApprovalRequest[];
  providers: ModelProvider[];
  secrets: EncryptedSecret[];
  apiKeys: ScopedApiKey[];
  auditLogs: AuditLog[];
  dailyUsage: DailyUsagePoint[];
  invoices: SimulatedInvoice[];
  evalRuns: EvalRun[];
  incidents: IncidentRecord[];
  refreshTokens: RefreshTokenRecord[];
  revokedAccessJtis: Array<{ jti: string; expiresAt: number }>;
  idempotencyRecords: Array<{ key: string; tenantId: string; executionId: string; createdAt: string }>;
}
