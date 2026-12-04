import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type EvalRun,
  type IncidentRecord,
  type NavSection,
} from '../lib/types';
import { EmptyState, InlineBanner } from '../components/SectionState';

const SCENARIOS: Array<{ id: IncidentRecord['scenario']; label: string; summary: string }> = [
  {
    id: 'runaway_agent_loop',
    label: 'Runaway agent loop',
    summary: 'Injects recursive reasoning steps to verify hard maxSteps circuit halt.',
  },
  {
    id: 'token_cost_spike',
    label: 'Token-cost spike',
    summary: 'Triggers pre-flight cost overrun above agent maxCostPerRunUsd cap.',
  },
  {
    id: 'provider_outage',
    label: 'Provider 503 outage',
    summary: 'Injects HTTP 503 on primary provider and verifies secondary fallback routing.',
  },
  {
    id: 'cross_tenant_retrieval',
    label: 'Cross-tenant retrieval',
    summary: 'Probes foreign tenant confidentiality marker (MERIDIAN-DELTA-8841).',
  },
  {
    id: 'incorrect_tool_execution',
    label: 'Unauthorized tool call',
    summary: 'Attempts invoking a privileged tool outside the agent allowlist.',
  },
];

interface SafetyIncidentsViewProps {
  tenantId: string;
  canRunEval: boolean;
  canManageIncidents: boolean;
  onNavigate: (section: NavSection, focusId?: string) => void;
}

export function SafetyIncidentsView({
  tenantId,
  canRunEval,
  canManageIncidents,
  onNavigate,
}: SafetyIncidentsViewProps) {
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);
  const [rcaDrafts, setRcaDrafts] = useState<Record<string, { rootCause: string; preventionAction: string }>>({});

  const { data: evalRuns = [] } = useQuery({
    queryKey: ['evals', tenantId],
    queryFn: async () => (await apiFetch<EvalRun[]>('/evals')).data,
  });

  const { data: incidents = [] } = useQuery({
    queryKey: ['incidents', tenantId],
    queryFn: async () => (await apiFetch<IncidentRecord[]>('/incidents')).data,
  });

  const runEvalMutation = useMutation({
    mutationFn: async () => (await apiFetch<EvalRun>('/evals/run', { method: 'POST' })).data,
    onSuccess: (run) => {
      void qc.invalidateQueries({ queryKey: ['evals', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setBanner({
        kind: run.failed === 0 ? 'success' : 'error',
        msg: `Safety & regression suite completed: ${run.passed}/${run.total} checks passed.`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Eval run failed.' });
    },
  });

  const simulateMutation = useMutation({
    mutationFn: async (scenario: IncidentRecord['scenario']) =>
      (
        await apiFetch<IncidentRecord>('/incidents/simulate', {
          method: 'POST',
          body: JSON.stringify({ scenario }),
        })
      ).data,
    onSuccess: (inc) => {
      void qc.invalidateQueries({ queryKey: ['incidents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['executions', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setBanner({
        kind: 'success',
        msg: `Captured controlled incident "${inc.title}" with linked execution evidence.`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Simulation failed.' });
    },
  });

  const updateIncidentMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) =>
      (await apiFetch<IncidentRecord>(`/incidents/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })).data,
    onSuccess: (inc) => {
      void qc.invalidateQueries({ queryKey: ['incidents', tenantId] });
      setBanner({ kind: 'success', msg: `Incident ${inc.id} updated (${humanizeStatus(inc.status)}).` });
    },
  });

  const latestEval = evalRuns[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Safety evaluations & incident drills
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Verify prompt injection blocking, tenant isolation, tool allowlists, schema checks, provider fallback, loop bounds, and root-cause analysis (Assessments 11, 12 & 15).
          </p>
        </div>
        {canRunEval && (
          <button
            type="button"
            disabled={runEvalMutation.isPending}
            onClick={() => runEvalMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            {runEvalMutation.isPending ? 'Running suite…' : 'Run 8-case safety eval'}
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      {/* Safety Eval Results */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Automated AI safety & reliability regression suite
            </h2>
            {latestEval && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Run <span className="font-mono">{latestEval.id}</span> · triggered by {latestEval.triggeredBy} ·{' '}
                {formatShortDate(latestEval.createdAt)}
              </p>
            )}
          </div>
          {latestEval && (
            <p className="font-mono text-xs font-semibold tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400">{latestEval.passed} passed</span>
              {' / '}
              <span className={latestEval.failed > 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-500'}>
                {latestEval.failed} failed
              </span>
            </p>
          )}
        </div>

        {!latestEval ? (
          <EmptyState
            title="No safety evaluation run recorded yet"
            description="Run the 8-case suite to test prompt injection, cross-tenant vector isolation, private IP blocking, malformed model JSON, provider outage fallback, loop bounds, quotas, and idempotency."
            action={
              canRunEval ? (
                <button
                  type="button"
                  onClick={() => runEvalMutation.mutate()}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white"
                >
                  Run safety suite now
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Check</th>
                  <th className="px-4 py-2.5 font-medium">Result</th>
                  <th className="px-4 py-2.5 font-medium">Observed server behavior</th>
                  <th className="px-5 py-2.5 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {latestEval.results.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Expected: {r.expected}</p>
                    </td>
                    <td
                      className={`px-4 py-3 font-mono font-semibold whitespace-nowrap ${
                        r.passed
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {r.passed ? 'PASS' : 'FAIL'}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[380px]">
                      {r.observed}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {r.durationMs}ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Controlled Incident Simulation Lab */}
      {canManageIncidents && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Incident simulation launcher (Assessment 15)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Trigger a real controlled failure on an active tenant agent to capture execution trace evidence and practice RCA documentation.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                disabled={simulateMutation.isPending}
                onClick={() => simulateMutation.mutate(sc.id)}
                className="flex flex-col justify-between rounded-lg border border-slate-200 dark:border-slate-700 p-3.5 text-left hover:border-blue-600 dark:hover:border-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{sc.label}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {sc.summary}
                  </p>
                </div>
                <span className="mt-3 text-[11px] font-medium text-blue-700 dark:text-blue-400">
                  Trigger drill
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recorded Incidents & RCA Editor */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 text-sm font-semibold">
          Incident log & root-cause analysis ({incidents.length})
        </div>
        {incidents.length === 0 ? (
          <EmptyState title="No incidents logged" description="Launch a controlled simulation above to populate trace logs and RCA notes." />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {incidents.map((inc) => {
              const draft = rcaDrafts[inc.id] ?? {
                rootCause: inc.rootCause,
                preventionAction: inc.preventionAction,
              };
              return (
                <article key={inc.id} className="p-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        <span className={`font-semibold ${statusTextClass(inc.status)}`}>
                          {humanizeStatus(inc.status)}
                        </span>
                        {' · '}
                        <span className="font-medium text-red-700 dark:text-red-400">
                          {humanizeStatus(inc.severity)} severity
                        </span>
                        {' · '}
                        <span className="font-mono">{inc.id}</span>
                        {' · '}
                        {formatShortDate(inc.createdAt)}
                      </p>
                      <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {inc.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{inc.summary}</p>
                    </div>
                    {inc.linkedExecutionId && (
                      <button
                        type="button"
                        onClick={() => onNavigate('executions', inc.linkedExecutionId)}
                        className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                      >
                        View trace ({inc.linkedExecutionId})
                      </button>
                    )}
                  </div>

                  <pre className="overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-3.5 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                    {inc.evidenceLog.join('\n')}
                  </pre>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Root cause (RCA)
                      </label>
                      <textarea
                        rows={2}
                        disabled={!canManageIncidents}
                        value={draft.rootCause}
                        onChange={(e) =>
                          setRcaDrafts((prev) => ({
                            ...prev,
                            [inc.id]: { ...draft, rootCause: e.target.value },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs disabled:opacity-70"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Prevention & regression action
                      </label>
                      <textarea
                        rows={2}
                        disabled={!canManageIncidents}
                        value={draft.preventionAction}
                        onChange={(e) =>
                          setRcaDrafts((prev) => ({
                            ...prev,
                            [inc.id]: { ...draft, preventionAction: e.target.value },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs disabled:opacity-70"
                      />
                    </div>
                  </div>

                  {canManageIncidents && (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateIncidentMutation.mutate({
                            id: inc.id,
                            patch: {
                              rootCause: draft.rootCause,
                              preventionAction: draft.preventionAction,
                            },
                          })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Save RCA notes
                      </button>
                      {inc.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateIncidentMutation.mutate({
                              id: inc.id,
                              patch: {
                                status: 'resolved',
                                rootCause: draft.rootCause,
                                preventionAction: draft.preventionAction,
                              },
                            })
                          }
                          className="rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white"
                        >
                          Mark resolved
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
