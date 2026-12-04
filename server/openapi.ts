export function buildOpenApiSpec(baseUrl = 'http://localhost:3000') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'AgentSphere Platform API',
      version: '1.0.0',
      description:
        'Multi-tenant AI Agent, Knowledge Retrieval, Prompt Governance, Tool Registry, Orchestration, Human Approval, Billing Simulation, and Safety Evaluation REST API.',
    },
    servers: [{ url: `${baseUrl}/api/v1`, description: 'Core Business API (Express)' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                requestId: { type: 'string' },
              },
            },
          },
        },
        RunExecutionRequest: {
          type: 'object',
          required: ['agentId', 'inputPrompt'],
          properties: {
            agentId: { type: 'string', example: 'agt_acme_billing' },
            inputPrompt: {
              type: 'string',
              example: 'Customer requests a $480 refund on invoice INV-2026-9014.',
            },
            idempotencyKey: { type: 'string', example: 'req-inv-9014-v1' },
          },
        },
        IngestDocumentRequest: {
          type: 'object',
          required: ['title', 'filename', 'rawText'],
          properties: {
            title: { type: 'string' },
            filename: { type: 'string', example: 'policy.md' },
            mimeType: { type: 'string', enum: ['text/plain', 'text/markdown', 'text/csv', 'application/json'] },
            rawText: { type: 'string' },
            chunkSize: { type: 'integer', minimum: 120, maximum: 2000, default: 400 },
            chunkOverlap: { type: 'integer', minimum: 0, maximum: 500, default: 60 },
            tags: { type: 'array', items: { type: 'string' } },
          },
        },
        ApprovalDecisionRequest: {
          type: 'object',
          required: ['decision'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            note: { type: 'string' },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
    paths: {
      '/health': {
        get: { tags: ['System'], summary: 'Liveness probe', security: [], responses: { '200': { description: 'Healthy' } } },
      },
      '/ready': {
        get: { tags: ['System'], summary: 'Readiness probe & dependency status', security: [], responses: { '200': { description: 'Ready' } } },
      },
      '/metrics': {
        get: { tags: ['System'], summary: 'Operational metrics snapshot (executions, tokens, approvals)', responses: { '200': { description: 'Metrics JSON' } } },
      },
      '/auth/register': {
        post: { tags: ['Auth'], summary: 'Register new tenant user with scrypt password hashing', security: [], responses: { '201': { description: 'JWT issued' } } },
      },
      '/auth/login': {
        post: { tags: ['Auth'], summary: 'Authenticate with email & password', security: [], responses: { '200': { description: 'Access + refresh JWT issued' } } },
      },
      '/auth/refresh': {
        post: { tags: ['Auth'], summary: 'Rotate refresh token and issue new access JWT', security: [], responses: { '200': { description: 'Rotated tokens' } } },
      },
      '/auth/logout': {
        post: { tags: ['Auth'], summary: 'Revoke active access & refresh JWT', responses: { '200': { description: 'Revoked' } } },
      },
      '/tenants': {
        get: { tags: ['Tenants'], summary: 'List caller tenant (or all tenants for platform_admin)', responses: { '200': { description: 'Tenant list' } } },
        post: { tags: ['Tenants'], summary: 'Create tenant organization (platform_admin only)', responses: { '201': { description: 'Tenant created' } } },
      },
      '/dashboard/overview': {
        get: { tags: ['Analytics'], summary: 'Tenant KPI summary, 14-day usage series, recent traces', responses: { '200': { description: 'Dashboard data' } } },
      },
      '/agents': {
        get: { tags: ['Agents'], summary: 'List paginated tenant agents', responses: { '200': { description: 'Agents array' } } },
        post: { tags: ['Agents'], summary: 'Create AI agent with bounded limits and workflow steps', responses: { '201': { description: 'Agent created' } } },
      },
      '/agents/{id}': {
        patch: { tags: ['Agents'], summary: 'Update agent configuration, allowlist, or workflow graph', responses: { '200': { description: 'Updated agent' } } },
        delete: { tags: ['Agents'], summary: 'Delete agent inside caller tenant', responses: { '200': { description: 'Deleted' } } },
      },
      '/prompts': {
        get: { tags: ['Prompts'], summary: 'List immutable prompt versions', responses: { '200': { description: 'Prompt versions' } } },
        post: { tags: ['Prompts'], summary: 'Create new draft prompt version', responses: { '201': { description: 'Prompt created' } } },
      },
      '/prompts/{id}/transition': {
        post: { tags: ['Prompts'], summary: 'Transition prompt lifecycle (in_review, approved, published, rollback) with branch protection', responses: { '200': { description: 'Prompt transitioned' } } },
      },
      '/tools': {
        get: { tags: ['Tools'], summary: 'List registered tenant tools & JSON schemas', responses: { '200': { description: 'Tools list' } } },
        post: { tags: ['Tools'], summary: 'Register tool with SSRF URL validation and schema', responses: { '201': { description: 'Tool registered' } } },
      },
      '/tools/{id}/test': {
        post: { tags: ['Tools'], summary: 'Dry-run test a tool inside sandbox with SSRF check', responses: { '200': { description: 'Sandbox result' } } },
      },
      '/knowledge/documents': {
        get: { tags: ['Knowledge'], summary: 'List tenant documents and ingestion status', responses: { '200': { description: 'Documents list' } } },
        post: {
          tags: ['Knowledge'],
          summary: 'Validate, extract, chunk, and embed a document',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/IngestDocumentRequest' } } } },
          responses: { '201': { description: 'Document indexed' } },
        },
      },
      '/knowledge/documents/{id}/reindex': {
        post: { tags: ['Knowledge'], summary: 'Repeatable re-indexing with updated chunk size/overlap', responses: { '200': { description: 'Re-indexed' } } },
      },
      '/knowledge/retrieve': {
        post: { tags: ['Knowledge'], summary: 'Tenant-isolated hybrid vector + lexical chunk retrieval', responses: { '200': { description: 'Top-K hits' } } },
      },
      '/executions': {
        get: { tags: ['Executions'], summary: 'List paginated execution traces with status filter', responses: { '200': { description: 'Execution list' } } },
      },
      '/executions/run': {
        post: {
          tags: ['Executions'],
          summary: 'Execute bounded multi-step agent workflow (supports Idempotency-Key)',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/RunExecutionRequest' } } } },
          responses: { '201': { description: 'Execution trace returned' }, '429': { description: 'Token quota exceeded' } },
        },
      },
      '/executions/{id}/stream': {
        get: { tags: ['Executions'], summary: 'Server-Sent Events (SSE) execution trace stream', responses: { '200': { description: 'text/event-stream' } } },
      },
      '/executions/{id}/cancel': {
        post: { tags: ['Executions'], summary: 'Cancel running or paused execution', responses: { '200': { description: 'Cancelled' } } },
      },
      '/approvals': {
        get: { tags: ['Approvals'], summary: 'List human-in-the-loop approval requests', responses: { '200': { description: 'Approvals list' } } },
      },
      '/approvals/{id}/decide': {
        post: {
          tags: ['Approvals'],
          summary: 'Approve (resumes persisted workflow) or reject a paused tool call',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ApprovalDecisionRequest' } } } },
          responses: { '200': { description: 'Decision applied' } },
        },
      },
      '/providers': {
        get: { tags: ['Providers'], summary: 'List configured model provider adapters & circuit states', responses: { '200': { description: 'Provider list' } } },
      },
      '/providers/health': {
        get: { tags: ['Providers'], summary: 'Live health check across all configured provider adapters', responses: { '200': { description: 'Health report' } } },
      },
      '/providers/{id}': {
        patch: { tags: ['Providers'], summary: 'Update timeout, retries, backoff, or outage/latency simulation', responses: { '200': { description: 'Updated provider' } } },
      },
      '/billing/summary': {
        get: { tags: ['Billing'], summary: 'Plan catalog, tenant quota state, per-agent cost breakdown, simulated invoices', responses: { '200': { description: 'Billing summary' } } },
      },
      '/billing/plan': {
        patch: { tags: ['Billing'], summary: 'Update subscription tier, quotas, spend cap, or RPM limit', responses: { '200': { description: 'Plan updated' } } },
      },
      '/billing/invoices/simulate': {
        post: { tags: ['Billing'], summary: 'Generate simulated monthly invoice from metered token usage', responses: { '201': { description: 'Invoice created' } } },
      },
      '/secrets': {
        get: { tags: ['Security'], summary: 'List encrypted secret metadata (masked only — never plaintext)', responses: { '200': { description: 'Secrets metadata' } } },
        post: { tags: ['Security'], summary: 'Store AES-256-GCM encrypted tenant secret', responses: { '201': { description: 'Secret encrypted' } } },
      },
      '/api-keys': {
        get: { tags: ['Security'], summary: 'List scoped tenant API keys (hashed at rest)', responses: { '200': { description: 'API keys' } } },
        post: { tags: ['Security'], summary: 'Create scoped API key (plaintext shown once)', responses: { '201': { description: 'Created key' } } },
      },
      '/security/guardrail-test': {
        post: { tags: ['Security'], summary: 'Probe prompt-injection defense and output secret redaction rules', responses: { '200': { description: 'Scan report' } } },
      },
      '/audit-logs': {
        get: { tags: ['Security'], summary: 'Query immutable tenant audit log with correlation IDs', responses: { '200': { description: 'Audit logs' } } },
      },
      '/evals/run': {
        post: { tags: ['Safety & Evals'], summary: 'Execute 8-case automated AI safety & regression suite', responses: { '201': { description: 'Eval results' } } },
      },
      '/incidents/simulate': {
        post: { tags: ['Incidents'], summary: 'Trigger controlled incident simulation with captured trace evidence', responses: { '201': { description: 'Incident created' } } },
      },
      '/incidents/{id}': {
        patch: { tags: ['Incidents'], summary: 'Update incident status, RCA notes, and prevention actions', responses: { '200': { description: 'Incident updated' } } },
      },
    },
  };
}

export function buildPostmanCollection(baseUrl = 'http://localhost:3000') {
  const req = (name: string, method: string, path: string, body?: unknown) => ({
    name,
    request: {
      method,
      header: [
        { key: 'Authorization', value: 'Bearer {{accessToken}}' },
        ...(body ? [{ key: 'Content-Type', value: 'application/json' }] : []),
      ],
      url: {
        raw: `{{baseUrl}}/api/v1${path}`,
        host: ['{{baseUrl}}'],
        path: ['api', 'v1', ...path.replace(/^\//, '').split('/')],
      },
      ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2) } } : {}),
    },
  });

  return {
    info: {
      name: 'AgentSphere API v1',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      description: 'Multi-tenant AI Agent, Knowledge & Workflow Automation Platform collection.',
    },
    variable: [
      { key: 'baseUrl', value: baseUrl },
      { key: 'accessToken', value: '' },
    ],
    item: [
      {
        name: 'System & Health',
        item: [
          req('Health Check', 'GET', '/health'),
          req('Readiness Check', 'GET', '/ready'),
          req('Metrics Snapshot', 'GET', '/metrics'),
        ],
      },
      {
        name: 'Authentication',
        item: [
          req('Demo Login (Org Owner)', 'POST', '/auth/demo-login', { email: 'priya.nair@acme.example' }),
          req('Current User Profile', 'GET', '/auth/me'),
          req('Logout & Revoke Token', 'POST', '/auth/logout', {}),
        ],
      },
      {
        name: 'Agents & Workflows',
        item: [
          req('List Agents', 'GET', '/agents'),
          req('Run Billing Agent (Triggers Approval)', 'POST', '/executions/run', {
            agentId: 'agt_acme_billing',
            inputPrompt: 'Customer requests a $420 refund on invoice INV-2026-9910.',
            idempotencyKey: 'postman-inv-9910',
          }),
          req('List Execution Traces', 'GET', '/executions'),
        ],
      },
      {
        name: 'Knowledge & Retrieval',
        item: [
          req('List Documents', 'GET', '/knowledge/documents'),
          req('Ingest Policy Document', 'POST', '/knowledge/documents', {
            title: 'Sample Security Policy',
            filename: 'security-policy.md',
            mimeType: 'text/markdown',
            rawText: 'All API keys must be rotated every 90 days and scoped to minimum permissions.',
            chunkSize: 300,
            chunkOverlap: 40,
            tags: ['security'],
          }),
          req('Hybrid Tenant Retrieval', 'POST', '/knowledge/retrieve', {
            query: 'What is the refund human approval threshold?',
            topK: 3,
          }),
        ],
      },
      {
        name: 'Approvals, Providers & Safety',
        item: [
          req('List Pending Approvals', 'GET', '/approvals'),
          req('Provider Health Probes', 'GET', '/providers/health'),
          req('Run 8-Case Safety Eval Suite', 'POST', '/evals/run', {}),
          req('Simulate Provider Outage Incident', 'POST', '/incidents/simulate', {
            scenario: 'provider_outage',
          }),
        ],
      },
    ],
  };
}
