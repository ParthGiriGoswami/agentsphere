import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';

interface OpenApiDoc {
  info: { title: string; version: string; description: string };
  paths: Record<
    string,
    Record<string, { tags?: string[]; summary?: string }>
  >;
}

const DOCKER_SERVICES = [
  {
    name: 'frontend',
    image: 'Dockerfile.frontend (Nginx 1.27 + React)',
    network: 'edge, internal',
    port: '3000 -> 8080 (public edge)',
    limits: '0.50 CPU · 256M RAM',
    health: 'GET /nginx-health (15s)',
    role: 'Serves built SPA and reverse-proxies /api/* with SSE unbuffered streaming',
  },
  {
    name: 'core-api',
    image: 'Dockerfile.api (Node 22 + Express)',
    network: 'internal only',
    port: '3000 (internal)',
    limits: '1.00 CPU · 512M RAM',
    health: 'GET /api/v1/health (15s)',
    role: 'Authoritative business API, JWT/RBAC, AES-256-GCM vault, workflow orchestrator',
  },
  {
    name: 'gateway-py',
    image: 'services/gateway-py/Dockerfile (Python 3.12 + FastAPI)',
    network: 'internal only',
    port: '8000 (internal)',
    limits: '1.00 CPU · 512M RAM',
    health: 'GET /health (15s)',
    role: 'Bounded Python model gateway, fallback routing, document extraction & chunking',
  },
  {
    name: 'worker',
    image: 'services/gateway-py/Dockerfile (app.worker)',
    network: 'internal only',
    port: 'none',
    limits: '0.75 CPU · 384M RAM',
    health: 'Redis PING (20s)',
    role: 'Retry-safe idempotent Redis ingestion worker with DLQ recovery',
  },
  {
    name: 'postgres',
    image: 'postgres:16-alpine',
    network: 'internal only',
    port: '5432 (internal)',
    limits: '1.00 CPU · 768M RAM',
    health: 'pg_isready (10s)',
    role: 'System of record with 001_initial_schema.sql, composite indexes & RLS policies',
  },
  {
    name: 'redis',
    image: 'redis:7-alpine (AOF enabled)',
    network: 'internal only',
    port: '6379 (internal)',
    limits: '0.50 CPU · 256M RAM',
    health: 'redis-cli ping (10s)',
    role: 'Caching, async ingestion queues, completed idempotency set, dead-letter queue',
  },
  {
    name: 'qdrant',
    image: 'qdrant/qdrant:v1.12.5',
    network: 'internal only',
    port: '6333 (internal)',
    limits: '1.00 CPU · 768M RAM',
    health: 'GET /readyz (15s)',
    role: 'Vector storage service for tenant-partitioned chunk embeddings',
  },
];

export function DocsDockerView() {
  const { data: spec } = useQuery({
    queryKey: ['openapi-spec'],
    queryFn: async () => {
      const r = await fetch('/api/v1/openapi.json');
      return (await r.json()) as OpenApiDoc;
    },
  });

  const endpoints = spec
    ? Object.entries(spec.paths).flatMap(([path, methods]) =>
        Object.entries(methods).map(([method, meta]) => ({
          method: method.toUpperCase(),
          path: `/api/v1${path}`,
          tag: meta.tags?.[0] ?? 'General',
          summary: meta.summary ?? '',
        })),
      )
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            API documentation & Docker infrastructure
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Live OpenAPI 3.1 contract, Postman collection export, and containerized 7-service Docker Compose topology (Assessments 09, 13 & 14).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href="/api/v1/openapi.json"
            download="agentsphere-openapi.json"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            OpenAPI JSON
          </a>
          <a
            href="/api/v1/postman.json"
            download="agentsphere-postman-collection.json"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-3 py-2 text-xs font-medium text-white whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Postman collection
          </a>
        </div>
      </div>

      {/* Docker Compose Quickstart & Topology */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Docker Compose stack (7 services · private internal network)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Includes local (docker-compose.yml), staging (docker-compose.staging.yml), and hardened production overrides (docker-compose.prod.yml).
            </p>
          </div>
          <code className="rounded bg-slate-100 dark:bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
            docker compose up --build -d
          </code>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Service</th>
                <th className="px-4 py-2.5 font-medium">Network & exposure</th>
                <th className="px-4 py-2.5 font-medium">Resource limits</th>
                <th className="px-4 py-2.5 font-medium">Health check</th>
                <th className="px-5 py-2.5 font-medium">Responsibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {DOCKER_SERVICES.map((svc) => (
                <tr key={svc.name}>
                  <td className="px-5 py-3">
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {svc.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{svc.image}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {svc.network}
                    <span className="block text-slate-400">{svc.port}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {svc.limits}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {svc.health}
                  </td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-300 max-w-[280px]">
                    {svc.role}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Environment Run Commands */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Reproducible run commands (local, staging & production)
        </h2>
        <pre className="overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200">
{`# 1. Prepare environment secrets (never commit .env)
cp .env.example .env

# 2. Local full 7-service stack with PostgreSQL RLS migrations auto-applied
docker compose up --build -d

# 3. Staging environment override (enables FastAPI gateway forwarding)
docker compose -f docker-compose.yml -f docker-compose.staging.yml up --build -d

# 4. Production-like hardened override (enforces required secrets & disables demo login)
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d

# 5. Unified single-container build (Express API + built React SPA)
docker build -t agentsphere:latest . && docker run -p 3000:3000 agentsphere:latest`}
        </pre>
      </section>

      {/* OpenAPI 3.1 Endpoint Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            REST API v1 endpoints ({endpoints.length})
          </h2>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            OpenAPI 3.1 · Bearer JWT / X-API-Key
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Method</th>
                <th className="px-4 py-2.5 font-medium">Path</th>
                <th className="px-4 py-2.5 font-medium">Module</th>
                <th className="px-5 py-2.5 font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {endpoints.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`}>
                  <td
                    className={`px-5 py-2.5 font-mono font-semibold whitespace-nowrap ${
                      ep.method === 'GET'
                        ? 'text-blue-700 dark:text-blue-400'
                        : ep.method === 'POST'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ep.method === 'PATCH'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {ep.method}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {ep.path}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {ep.tag}
                  </td>
                  <td className="px-5 py-2.5 text-slate-600 dark:text-slate-300">{ep.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
