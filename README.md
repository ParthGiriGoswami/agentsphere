# AgentSphere — Multi-Tenant AI Agent, Knowledge & Workflow Automation Platform

AgentSphere is a full-stack, multi-tenant AI SaaS control plane where organizations configure bounded AI agents, immutable prompt versions, tool registries, isolated knowledge bases, workflow pipelines, model provider gateways, usage quotas, human-in-the-loop approvals, automated safety evaluations, and incident RCA drills.

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, TanStack Query, Recharts, Lucide icons
- **Core Backend API**: Node.js 22, Express, Zod validation, SSE execution streaming
- **Python Inference & Document Service**: Python 3.12, FastAPI, Pydantic v2, HTTPX, Redis worker, pytest
- **Database & Vector Layer**: PostgreSQL 16 (with Row-Level Security migrations), Redis 7 (AOF queue), Qdrant v1.12 (Docker Compose); plus built-in serialized transactional store with rollback snapshots for zero-dependency local dev & testing
- **DevOps & CI/CD**: Multi-stage non-root Dockerfiles, 7-service Docker Compose (`local`, `staging`, `prod` overrides), Nginx reverse proxy, GitHub Actions CI/CD

## Prerequisites

- **Local development**: Node.js 20+ (or 22 LTS), npm or bun, Python 3.12+ (optional for standalone FastAPI tests)
- **Containerized stack**: Docker Engine 24+ and Docker Compose v2

## Quick Start (Local Development)

```bash
# 1. Copy environment template (never commit real secrets)
cp .env.example .env

# 2. Install dependencies
npm install

# 3. Start Express API + Vite dev server on http://localhost:3000
npm run dev
```

## Quick Start (Full 7-Service Docker Compose Stack)

The Docker Compose stack launches `frontend` (Nginx edge proxy on port `3000`), `core-api` (Express), `gateway-py` (FastAPI), `worker` (Redis ingestion worker), `postgres` (PostgreSQL 16 with RLS schema auto-initialized), `redis` (Redis 7 AOF), and `qdrant` (vector storage) with explicit CPU/memory limits, health checks, and an isolated private `internal` network.

```bash
# 1. Configure .env (at minimum set POSTGRES_PASSWORD for local Docker)
cp .env.example .env

# 2. Build and launch all 7 containers
docker compose up --build -d

# 3. Inspect health status across all services
docker compose ps

# 4. Stream logs
docker compose logs -f core-api gateway-py worker

# 5. Staging environment override (enables FastAPI gateway routing)
docker compose -f docker-compose.yml -f docker-compose.staging.yml up --build -d

# 6. Hardened production override (requires JWT_SECRET, VAULT_ENCRYPTION_KEY, GATEWAY_INTERNAL_TOKEN; disables demo login)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d

# 7. Tear down (add -v to remove volumes)
docker compose down
```

### Unified Single-Container Image

```bash
docker build -t agentsphere:latest .
docker run --rm -p 3000:3000 --env-file .env agentsphere:latest
```

## Running Automated Tests & Quality Checks

```bash
# TypeScript type-checking
npm run lint

# Production frontend build
npm run build

# API, RBAC, tenant isolation, security, orchestration & safety eval tests (Vitest + Supertest)
npm test

# Python FastAPI gateway & document pipeline tests
cd services/gateway-py && pip install -r requirements.txt && pytest -v
```

## Database Migrations & Backup / Restore (Docker PostgreSQL)

Migrations in `db/migrations/001_initial_schema.sql` and synthetic cohort seed data in `db/seed.sql` are mounted into `/docker-entrypoint-initdb.d/` automatically on fresh Postgres startup.

```bash
# Create logical backup
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" > backup.sql

# Restore backup
docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < backup.sql
```

## API Documentation

When the server is running:
- Live OpenAPI 3.1 JSON: `GET /api/v1/openapi.json`
- Downloadable Postman v2.1 Collection: `GET /api/v1/postman.json`
- Liveness & Readiness: `GET /api/v1/health`, `GET /api/v1/ready`
- FastAPI Swagger Docs (internal Docker network): `http://gateway-py:8000/docs`

## Documentation & Architecture

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System topology, service boundaries, ER diagram, concurrency & design trade-offs
- [`docs/ASSESSMENTS.md`](docs/ASSESSMENTS.md) — Full mapping of Assessments 01–15 plus explicit disclosure of sandboxed/mocked adapters

## Security & Responsible Use

- Keep all real secrets in environment variables or your host secret manager (never commit `.env`).
- Before sharing or deploying to production, set `ALLOW_DEMO_LOGIN=false`, configure `JWT_SECRET`, `VAULT_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, and claim or configure the platform administrator account.
- Use synthetic sandbox data only; never submit real personal, medical, or payment credentials.
