import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiError } from '../lib/api';
import {
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type ApprovalRequest,
  type ExecutionRecord,
  type NavSection,
} from '../lib/types';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

interface ApprovalsViewProps {
  tenantId: string;
  canDecide: boolean;
  onNavigate: (section: NavSection, focusId?: string) => void;
}

export function ApprovalsView({ tenantId, canDecide, onNavigate }: ApprovalsViewProps) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ kind: 'error' | 'success' | 'info'; msg: string } | null>(null);

  const { data: approvals = [], isLoading } = useQuery({
    queryKey: ['approvals', tenantId, filter],
    queryFn: async () =>
      (await apiFetch<ApprovalRequest[]>(`/approvals?status=${encodeURIComponent(filter)}`)).data,
  });

  const decideMutation = useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: 'approved' | 'rejected' }) =>
      (
        await apiFetch<{ approval: ApprovalRequest; execution: ExecutionRecord }>(
          `/approvals/${id}/decide`,
          {
            method: 'POST',
            body: JSON.stringify({ decision, note: notes[id] || '' }),
          },
        )
      ).data,
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['approvals', tenantId] });
      void qc.invalidateQueries({ queryKey: ['executions', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setBanner({
        kind: res.approval.status === 'approved' ? 'success' : 'info',
        msg:
          res.approval.status === 'approved'
            ? `Approved ${res.approval.toolName}. Execution ${res.execution.id} resumed and finished with status "${humanizeStatus(res.execution.status)}".`
            : `Rejected ${res.approval.toolName}. Execution ${res.execution.id} cancelled cleanly.`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Decision failed.' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Human-in-the-loop approvals
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Review paused agent tool actions before non-idempotent or privileged side effects execute. Approving resumes the persisted workflow server-side.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 w-fit">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st === 'all' ? 'All' : humanizeStatus(st)}
            </button>
          ))}
        </div>
      </div>

      {!canDecide && (
        <InlineBanner
          kind="info"
          message="Your current role has read-only access to the approval queue. Switch to Workflow Operator, Organization Owner, or Platform Admin to approve or reject paused actions."
        />
      )}

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        {isLoading ? (
          <TableSkeleton rows={3} />
        ) : approvals.length === 0 ? (
          <EmptyState
            title="No approval requests in this view"
            description="Run the Billing Resolution Agent with a refund request over $250 to observe an approval pause."
            action={
              <button
                type="button"
                onClick={() => onNavigate('executions')}
                className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white"
              >
                Trigger refund workflow
              </button>
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {approvals.map((apr) => (
              <article key={apr.id} className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className={`font-semibold ${statusTextClass(apr.status)}`}>
                        {humanizeStatus(apr.status)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          apr.riskLevel === 'high' || apr.riskLevel === 'critical'
                            ? 'text-red-700 dark:text-red-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {humanizeStatus(apr.riskLevel)} risk
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{apr.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>Requested {formatShortDate(apr.createdAt)}</span>
                    </div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span className="font-mono">{apr.toolName}</span> — {apr.agentName}
                    </h2>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {apr.actionSummary}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate('executions', apr.executionId)}
                    className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    Inspect trace ({apr.executionId})
                  </button>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Proposed tool payload (idempotent dispatch metadata)
                  </p>
                  <pre className="overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-3.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                    {JSON.stringify(apr.proposedPayload, null, 2)}
                  </pre>
                </div>

                {apr.status === 'pending' && canDecide ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                    <input
                      type="text"
                      value={notes[apr.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [apr.id]: e.target.value }))}
                      placeholder="Operator decision rationale (recorded in audit log)…"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ id: apr.id, decision: 'rejected' })}
                        className="rounded-lg border border-red-300 dark:border-red-900 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        Reject & cancel
                      </button>
                      <button
                        type="button"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ id: apr.id, decision: 'approved' })}
                        className="rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
                      >
                        Approve & resume
                      </button>
                    </div>
                  </div>
                ) : (
                  apr.decidedBy && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Decided by <span className="font-medium text-slate-700 dark:text-slate-300">{apr.decidedBy}</span>
                      {apr.decidedAt ? ` on ${formatShortDate(apr.decidedAt)}` : ''}
                      {apr.decisionNote ? ` — "${apr.decisionNote}"` : ''}
                    </p>
                  )
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
