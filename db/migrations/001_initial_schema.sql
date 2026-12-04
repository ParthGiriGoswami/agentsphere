-- AgentSphere PostgreSQL 16 Schema & Row-Level Security Migration (Assessment 03)
-- Runs automatically on Docker Postgres initialization via /docker-entrypoint-initdb.d/

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Tenants (System of Record for multi-tenant isolation & billing quotas)
CREATE TABLE IF NOT EXISTS tenants (
    id                        TEXT PRIMARY KEY,
    name                      TEXT NOT NULL,
    slug                      TEXT NOT NULL UNIQUE,
    plan                      TEXT NOT NULL CHECK (plan IN ('starter', 'growth', 'enterprise')),
    status                    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    monthly_token_quota       BIGINT NOT NULL CHECK (monthly_token_quota > 0),
    monthly_spend_cap_usd     NUMERIC(12, 4) NOT NULL CHECK (monthly_spend_cap_usd > 0),
    rate_limit_rpm            INTEGER NOT NULL DEFAULT 60 CHECK (rate_limit_rpm > 0),
    enforce_quotas            BOOLEAN NOT NULL DEFAULT TRUE,
    branch_protection_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    tokens_used_this_month    BIGINT NOT NULL DEFAULT 0,
    spend_used_this_month_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users & RBAC
CREATE TABLE IF NOT EXISTS users (
    id             TEXT PRIMARY KEY,
    tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    email          TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('platform_admin', 'org_owner', 'ai_builder', 'workflow_operator', 'auditor')),
    password_hash  TEXT NOT NULL,
    password_salt  TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users(tenant_id, role);

-- 3. Refresh & Revoked Token Tables (JWT rotation & revocation)
CREATE TABLE IF NOT EXISTS refresh_tokens (
    jti         TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS revoked_access_tokens (
    jti         TEXT PRIMARY KEY,
    expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revoked_expires ON revoked_access_tokens(expires_at);

-- 4. Model Providers (Global gateway configuration)
CREATE TABLE IF NOT EXISTS model_providers (
    id                      TEXT PRIMARY KEY,
    name                    TEXT NOT NULL,
    adapter                 TEXT NOT NULL CHECK (adapter IN ('gemini', 'sandbox-deterministic', 'openai-compat-mock')),
    models                  JSONB NOT NULL DEFAULT '[]'::jsonb,
    base_url                TEXT NOT NULL,
    timeout_ms              INTEGER NOT NULL CHECK (timeout_ms >= 100),
    max_retries             INTEGER NOT NULL DEFAULT 1 CHECK (max_retries BETWEEN 0 AND 5),
    backoff_ms              INTEGER NOT NULL DEFAULT 80,
    cost_per_1k_input_usd   NUMERIC(10, 6) NOT NULL,
    cost_per_1k_output_usd  NUMERIC(10, 6) NOT NULL,
    priority                INTEGER NOT NULL DEFAULT 1,
    enabled                 BOOLEAN NOT NULL DEFAULT TRUE,
    circuit_state           TEXT NOT NULL DEFAULT 'closed' CHECK (circuit_state IN ('closed', 'open', 'half_open')),
    consecutive_failures    INTEGER NOT NULL DEFAULT 0,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Agents & Structured Workflows
CREATE TABLE IF NOT EXISTS agents (
    id                        TEXT PRIMARY KEY,
    tenant_id                 TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name                      TEXT NOT NULL,
    slug                      TEXT NOT NULL,
    description               TEXT NOT NULL DEFAULT '',
    status                    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'paused')),
    active_prompt_version_id  TEXT,
    primary_provider_id       TEXT NOT NULL REFERENCES model_providers(id),
    fallback_provider_id      TEXT REFERENCES model_providers(id),
    model_name                TEXT NOT NULL,
    temperature               NUMERIC(3, 2) NOT NULL DEFAULT 0.2 CHECK (temperature BETWEEN 0 AND 1.5),
    max_steps                 INTEGER NOT NULL DEFAULT 8 CHECK (max_steps BETWEEN 1 AND 20),
    max_tokens_per_run        INTEGER NOT NULL DEFAULT 4096 CHECK (max_tokens_per_run >= 128),
    max_cost_per_run_usd      NUMERIC(10, 4) NOT NULL DEFAULT 0.15,
    timeout_ms                INTEGER NOT NULL DEFAULT 12000,
    output_schema_json        JSONB,
    workflow_steps            JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_runs                INTEGER NOT NULL DEFAULT 0,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_agents_tenant_status ON agents(tenant_id, status);

-- 6. Immutable Prompt Versions & Release Governance
CREATE TABLE IF NOT EXISTS prompt_versions (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    agent_id        TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    version         TEXT NOT NULL,
    branch          TEXT NOT NULL DEFAULT 'staging' CHECK (branch IN ('main', 'staging', 'feature')),
    status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'published', 'archived')),
    system_prompt   TEXT NOT NULL,
    variables       JSONB NOT NULL DEFAULT '[]'::jsonb,
    commit_message  TEXT NOT NULL,
    release_tag     TEXT,
    created_by      TEXT NOT NULL,
    reviewed_by     TEXT,
    review_note     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at    TIMESTAMPTZ,
    UNIQUE (tenant_id, agent_id, version)
);
CREATE INDEX IF NOT EXISTS idx_prompts_agent_status ON prompt_versions(tenant_id, agent_id, status);

-- 7. Tool Registry & Agent Tool Allowlist (Least Privilege)
CREATE TABLE IF NOT EXISTS tools (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    description       TEXT NOT NULL,
    kind              TEXT NOT NULL CHECK (kind IN ('sandbox_internal', 'http_webhook')),
    method            TEXT NOT NULL CHECK (method IN ('GET', 'POST', 'PUT')),
    endpoint_url      TEXT NOT NULL,
    input_schema      JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotent        BOOLEAN NOT NULL DEFAULT TRUE,
    requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
    timeout_ms        INTEGER NOT NULL DEFAULT 4000,
    max_retries       INTEGER NOT NULL DEFAULT 0 CHECK (max_retries = 0 OR idempotent = TRUE),
    allowed_domains   JSONB NOT NULL DEFAULT '[]'::jsonb,
    status            TEXT NOT NULL DEFAULT 'enabled' CHECK (status IN ('enabled', 'disabled')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS agent_tool_permissions (
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    agent_id    TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    tool_id     TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
    granted_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (agent_id, tool_id)
);

-- 8. Knowledge Documents & Chunks
CREATE TABLE IF NOT EXISTS knowledge_documents (
    id             TEXT PRIMARY KEY,
    tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    filename       TEXT NOT NULL,
    mime_type      TEXT NOT NULL,
    size_bytes     INTEGER NOT NULL CHECK (size_bytes > 0),
    chunk_size     INTEGER NOT NULL DEFAULT 380,
    chunk_overlap  INTEGER NOT NULL DEFAULT 60,
    chunk_count    INTEGER NOT NULL DEFAULT 0,
    total_tokens   INTEGER NOT NULL DEFAULT 0,
    version        INTEGER NOT NULL DEFAULT 1,
    status         TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'indexed', 'failed')),
    error_message  TEXT,
    tags           JSONB NOT NULL DEFAULT '[]'::jsonb,
    uploaded_by    TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    indexed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_docs_tenant_status ON knowledge_documents(tenant_id, status);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id           TEXT PRIMARY KEY,
    tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    document_id  TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
    chunk_index  INTEGER NOT NULL,
    content      TEXT NOT NULL,
    token_count  INTEGER NOT NULL,
    embedding    DOUBLE PRECISION[] NOT NULL,
    metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_tenant_doc ON knowledge_chunks(tenant_id, document_id);

-- 9. Executions, Step Traces & Idempotency Keys
CREATE TABLE IF NOT EXISTS executions (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    agent_id            TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    prompt_version      TEXT NOT NULL,
    triggered_by        TEXT NOT NULL,
    idempotency_key     TEXT,
    correlation_id      TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'blocked')),
    input_prompt        TEXT NOT NULL,
    final_output        TEXT,
    error_message       TEXT,
    current_step_index  INTEGER NOT NULL DEFAULT 0,
    max_steps           INTEGER NOT NULL,
    total_tokens_in     INTEGER NOT NULL DEFAULT 0,
    total_tokens_out    INTEGER NOT NULL DEFAULT 0,
    total_cost_usd      NUMERIC(12, 6) NOT NULL DEFAULT 0,
    total_duration_ms   INTEGER NOT NULL DEFAULT 0,
    provider_used       TEXT NOT NULL,
    fallback_triggered  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exec_tenant_idempotency
    ON executions(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_exec_tenant_created ON executions(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS execution_steps (
    id               TEXT PRIMARY KEY,
    tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    execution_id     TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
    step_index       INTEGER NOT NULL,
    step_name        TEXT NOT NULL,
    step_type        TEXT NOT NULL,
    status           TEXT NOT NULL CHECK (status IN ('completed', 'paused', 'failed', 'blocked', 'skipped')),
    provider_used    TEXT,
    tool_name        TEXT,
    idempotency_key  TEXT,
    input_summary    TEXT NOT NULL,
    output_summary   TEXT NOT NULL,
    tokens_in        INTEGER NOT NULL DEFAULT 0,
    tokens_out       INTEGER NOT NULL DEFAULT 0,
    cost_usd         NUMERIC(12, 6) NOT NULL DEFAULT 0,
    duration_ms      INTEGER NOT NULL DEFAULT 0,
    started_at       TIMESTAMPTZ NOT NULL,
    finished_at      TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_steps_execution ON execution_steps(execution_id, step_index);

-- 10. Human-in-the-Loop Approval Events
CREATE TABLE IF NOT EXISTS approval_events (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    execution_id      TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
    agent_id          TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    step_index        INTEGER NOT NULL,
    tool_id           TEXT NOT NULL,
    tool_name         TEXT NOT NULL,
    action_summary    TEXT NOT NULL,
    proposed_payload  JSONB NOT NULL DEFAULT '{}'::jsonb,
    risk_level        TEXT NOT NULL CHECK (risk_level IN ('medium', 'high', 'critical')),
    status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    requested_by      TEXT NOT NULL,
    decided_by        TEXT,
    decision_note     TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_approvals_tenant_status ON approval_events(tenant_id, status);

-- 11. Metered Token Usage & Simulated Invoices
CREATE TABLE IF NOT EXISTS token_usage_ledger (
    id            BIGSERIAL PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    execution_id  TEXT REFERENCES executions(id) ON DELETE SET NULL,
    provider_id   TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
    tokens_in     INTEGER NOT NULL DEFAULT 0,
    tokens_out    INTEGER NOT NULL DEFAULT 0,
    cost_usd      NUMERIC(12, 6) NOT NULL DEFAULT 0,
    recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_usage_tenant_date ON token_usage_ledger(tenant_id, recorded_at DESC);

-- 12. Encrypted Tenant Secrets (AES-256-GCM) & Scoped API Keys
CREATE TABLE IF NOT EXISTS encrypted_secrets (
    id            TEXT PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    description   TEXT NOT NULL DEFAULT '',
    masked_value  TEXT NOT NULL,
    ciphertext    TEXT NOT NULL,
    iv            TEXT NOT NULL,
    auth_tag      TEXT NOT NULL,
    created_by    TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rotated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS scoped_api_keys (
    id           TEXT PRIMARY KEY,
    tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    prefix       TEXT NOT NULL,
    key_hash     TEXT NOT NULL UNIQUE,
    scopes       JSONB NOT NULL,
    status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_by   TEXT NOT NULL,
    last_used_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at   TIMESTAMPTZ
);

-- 13. Immutable Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    actor_id        TEXT NOT NULL,
    actor_email     TEXT NOT NULL,
    actor_role      TEXT NOT NULL,
    action          TEXT NOT NULL,
    resource_type   TEXT NOT NULL,
    resource_id     TEXT NOT NULL,
    outcome         TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
    correlation_id  TEXT NOT NULL,
    details         TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_tenant_time ON audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_correlation ON audit_logs(correlation_id);

-- 14. PostgreSQL Row-Level Security (RLS) Tenant Isolation Policies
-- Set via SET LOCAL app.current_tenant_id = '<tenant_id>' inside every DB transaction.
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE prompt_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE encrypted_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE scoped_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'agents','prompt_versions','tools','knowledge_documents','knowledge_chunks',
        'executions','approval_events','encrypted_secrets','scoped_api_keys','audit_logs'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%s ON %I', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation_%s ON %I USING (tenant_id = current_setting(''app.current_tenant_id'', true))',
            tbl, tbl
        );
    END LOOP;
END $$;
