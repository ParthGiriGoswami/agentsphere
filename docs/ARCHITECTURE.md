# AgentSphere Architecture & Data Design

## 1. System Topology (Docker Compose Stack)

```mermaid
flowchart LR
  Browser[Browser Client] -->|HTTPS / HTTP :3000| Nginx[frontend: Nginx + React SPA]
  Nginx -->|/api/v1/* + SSE| CoreAPI[core-api: Node.js + Express]
  CoreAPI -->|Internal Token| PyGW[gateway-py: Python 3 FastAPI]
  CoreAPI --> PG[(postgres: PostgreSQL 16 + RLS)]
  CoreAPI --> Redis[(redis: Redis 7 AOF)]
  PyGW --> Qdrant[(qdrant: Vector Store)]
  PyGW -->|Optional Server Key| Gemini[External Model Provider]
  Worker[worker: Python Ingestion Worker] --> Redis
  Worker --> Qdrant
```

### Network Boundaries
- **`edge` network**: Only `frontend` (Nginx listening on internal port `8080`, mapped to host `3000`) is attached.
- **`internal` network (`internal: true`)**: Houses `core-api`, `gateway-py`, `worker`, `postgres`, `redis`, and `qdrant`. None of the databases, queues, or internal microservices are exposed directly to the host network.

## 2. Service Ownership & Boundaries

| Service | Primary Language / Stack | Authoritative Data Owned |
| --- | --- | --- |
| `frontend` | React 19, TypeScript, Tailwind CSS v4, TanStack Query, Recharts | Ephemeral UI state and in-memory Bearer JWT (zero persistent browser token storage) |
| `core-api` | Node.js 22, Express, Zod | Tenants, users, RBAC permissions, token revocation, agents, workflows, immutable prompt versions, tool schemas, executions, approvals, AES-256-GCM secrets, SHA-256 API keys, audit logs, billing ledger, incidents |
| `gateway-py` | Python 3.12, FastAPI, Pydantic v2, HTTPX | Stateless model provider routing, retry/timeout/fallback policies, document extraction, overlapping chunking, deterministic embeddings |
| `worker` | Python 3.12, Redis consumer | Asynchronous retry-safe ingestion jobs (`BLPOP`), completed idempotency set, and dead-letter queue (`DLQ`) |
| `postgres` | PostgreSQL 16 | Durable relational system of record with composite tenant indexes, check constraints, and Row-Level Security policies |
| `redis` | Redis 7 (AOF) | Async job queue, idempotency cache, rate-limit sliding windows |
| `qdrant` | Qdrant v1.12 | Tenant-partitioned vector index for chunk embeddings |

## 3. Database Entity-Relationship Diagram

```mermaid
erDiagram
  TENANTS ||--o{ USERS : employs
  TENANTS ||--o{ AGENTS : owns
  TENANTS ||--o{ TOOLS : registers
  TENANTS ||--o{ KNOWLEDGE_DOCUMENTS : uploads
  TENANTS ||--o{ ENCRYPTED_SECRETS : stores
  TENANTS ||--o{ SCOPED_API_KEYS : issues
  TENANTS ||--o{ AUDIT_LOGS : records

  AGENTS ||--o{ PROMPT_VERSIONS : versions
  AGENTS ||--o{ AGENT_TOOL_PERMISSIONS : allows
  TOOLS ||--o{ AGENT_TOOL_PERMISSIONS : granted_to
  MODEL_PROVIDERS ||--o{ AGENTS : routes

  KNOWLEDGE_DOCUMENTS ||--o{ KNOWLEDGE_CHUNKS : splits_into

  AGENTS ||--o{ EXECUTIONS : runs
  EXECUTIONS ||--o{ EXECUTION_STEPS : traces
  EXECUTIONS ||--o{ APPROVAL_EVENTS : pauses_for
  EXECUTIONS ||--o{ TOKEN_USAGE_LEDGER : meters
```

## 4. Key Engineering Decisions & Trade-offs

1. **Dual Runtime Persistence Mode**:
   - In Docker Compose, PostgreSQL 16 automatically runs `db/migrations/001_initial_schema.sql` and `db/seed.sql`, enforcing relational integrity, unique `(tenant_id, idempotency_key)` partial indexes, and PostgreSQL Row-Level Security (`app.current_tenant_id`).
   - For single-container instant preview and zero-dependency test execution, `server/store.ts` provides a serialized async transactional store (`withTransaction`) with deep-clone rollback on errors and atomic temp-file + rename persistence (`data/agentsphere-store.json`).
2. **In-Memory JWT Session Tokens**:
   - The frontend never stores access or refresh tokens in `localStorage` or `sessionStorage`, mitigating token theft from injected scripts.
3. **Deterministic Local Embeddings + Optional Live Provider**:
   - Hashed 96-dim unigram/bigram L2-normalized embeddings (`server/rag.ts` and `services/gateway-py/app/pipeline.py`) allow repeatable, offline hybrid cosine + lexical retrieval tests without mandatory paid API keys.
   - `prv_gemini` seamlessly activates live Gemini completions when `GEMINI_API_KEY` is configured on the server; otherwise, it reports `degraded` health and cleanly falls back to the local deterministic adapter.
4. **Concurrency & Idempotency**:
   - Every state mutation runs inside a serialized transaction boundary with rollback on thrown errors.
   - `POST /api/v1/executions/run` checks `Idempotency-Key` before starting execution and returns the existing persisted record (`replayed: true`) on duplicate submissions.
   - Non-idempotent tools (`idempotent: false`) have `maxRetries` forced to `0` at both API validation and PostgreSQL `CHECK (max_retries = 0 OR idempotent = TRUE)` levels.
