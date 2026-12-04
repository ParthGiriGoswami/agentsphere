import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  humanizeStatus,
  statusTextClass,
  type ModelProvider,
  type ProviderHealthCheck,
} from '../lib/types';
import { InlineBanner, TableSkeleton } from '../components/SectionState';

interface ProvidersViewProps {
  tenantId: string;
  canWrite: boolean;
}

export function ProvidersView({ tenantId, canWrite }: ProvidersViewProps) {
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  const { data: providers = [], isLoading } = useQuery({
    queryKey: ['providers', tenantId],
    queryFn: async () => (await apiFetch<ModelProvider[]>('/providers')).data,
  });

  const {
    data: health = [],
    refetch: probeHealth,
    isFetching: probing,
  } = useQuery({
    queryKey: ['providers-health', tenantId],
    queryFn: async () => (await apiFetch<ProviderHealthCheck[]>('/providers/health')).data,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) =>
      (await apiFetch<ModelProvider>(`/providers/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })).data,
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['providers', tenantId] });
      void qc.invalidateQueries({ queryKey: ['providers-health', tenantId] });
      setBanner({ kind: 'success', msg: `Updated gateway policy for "${updated.name}".` });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Update failed.' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Model provider gateway
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Abstracted adapters with timeouts, exponential backoff retries, circuit breakers, automatic fallback, and fault-injection drills. API keys remain strictly server-side.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void probeHealth()}
          disabled={probing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
          Run health probe
        </button>
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        {isLoading ? (
          <TableSkeleton rows={3} />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {providers.map((p) => {
              const hc = health.find((h) => h.providerId === p.id);
              return (
                <div key={p.id} className="p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono">priority #{p.priority}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${statusTextClass(hc?.status ?? 'healthy')}`}>
                          {humanizeStatus(hc?.status ?? (p.enabled ? 'healthy' : 'unavailable'))}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          circuit{' '}
                          <span className={`font-mono font-medium ${statusTextClass(p.circuitState)}`}>
                            {p.circuitState}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {hc?.latencyMs ?? p.lastLatencyMs}ms
                        </span>
                      </div>
                      <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                        {p.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Adapter <span className="font-mono">{p.adapter}</span> · Models:{' '}
                        <span className="font-mono">{p.models.join(', ')}</span>
                      </p>
                      {hc?.detail && (
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{hc.detail}</p>
                      )}
                    </div>

                    {canWrite && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({
                              id: p.id,
                              patch: { simulateOutage: !p.simulateOutage },
                            })
                          }
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            p.simulateOutage
                              ? 'border-red-500 text-red-700 dark:text-red-400 bg-red-50/70 dark:bg-red-950/30'
                              : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {p.simulateOutage ? 'Stop outage simulation' : 'Simulate 503 outage'}
                        </button>
                        {p.adapter !== 'gemini' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateMutation.mutate({
                                id: p.id,
                                patch: { simulateMalformedJson: !p.simulateMalformedJson },
                              })
                            }
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              p.simulateMalformedJson
                                ? 'border-amber-500 text-amber-700 dark:text-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {p.simulateMalformedJson ? 'Restore valid JSON' : 'Inject malformed JSON'}
                          </button>
                        )}
                        {p.circuitState !== 'closed' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateMutation.mutate({ id: p.id, patch: { resetCircuit: true } })
                            }
                            className="rounded-lg border border-emerald-600/40 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                          >
                            Reset circuit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            updateMutation.mutate({ id: p.id, patch: { enabled: !p.enabled } })
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {p.enabled ? 'Disable' : 'Enable'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-100 dark:border-slate-800/80 pt-4 text-xs">
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Timeout policy</p>
                      <p className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {p.timeoutMs.toLocaleString()}ms
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Retry / backoff</p>
                      <p className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {p.maxRetries} retries · {p.backoffMs}ms exp
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Input / output rate</p>
                      <p className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        ${p.costPer1kInputUsd.toFixed(5)} / ${p.costPer1kOutputUsd.toFixed(5)} per 1K
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Endpoint target</p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {p.baseUrl}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
