import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type Agent,
  type PromptVersion,
} from '../lib/types';
import { Modal } from '../components/Modal';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

function computeLineDiff(oldText: string, newText: string) {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const max = Math.max(oldLines.length, newLines.length);
  const rows: Array<{ kind: 'same' | 'removed' | 'added'; text: string }> = [];
  for (let i = 0; i < max; i++) {
    const a = oldLines[i];
    const b = newLines[i];
    if (a === b && a !== undefined) {
      rows.push({ kind: 'same', text: a });
    } else {
      if (a !== undefined) rows.push({ kind: 'removed', text: a });
      if (b !== undefined) rows.push({ kind: 'added', text: b });
    }
  }
  return rows;
}

interface PromptsViewProps {
  tenantId: string;
  canWrite: boolean;
  canApprove: boolean;
  branchProtectionEnabled: boolean;
}

export function PromptsView({
  tenantId,
  canWrite,
  canApprove,
  branchProtectionEnabled,
}: PromptsViewProps) {
  const qc = useQueryClient();
  const [agentFilter, setAgentFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  // Create form
  const [formAgentId, setFormAgentId] = useState('');
  const [version, setVersion] = useState('v1.4.0-rc1');
  const [branch, setBranch] = useState<'staging' | 'feature' | 'main'>('staging');
  const [commitMessage, setCommitMessage] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');

  const { data: agents = [] } = useQuery({
    queryKey: ['agents', tenantId],
    queryFn: async () => (await apiFetch<Agent[]>('/agents')).data,
  });

  const { data: prompts = [], isLoading } = useQuery({
    queryKey: ['prompts', tenantId],
    queryFn: async () => (await apiFetch<PromptVersion[]>('/prompts')).data,
  });

  const filtered = prompts.filter((p) => (agentFilter === 'all' ? true : p.agentId === agentFilter));
  const selected = prompts.find((p) => p.id === selectedId) ?? filtered[0] ?? null;

  const sameAgentPrompts = useMemo(
    () => (selected ? prompts.filter((p) => p.agentId === selected.agentId && p.id !== selected.id) : []),
    [prompts, selected],
  );
  const compareTarget = sameAgentPrompts.find((p) => p.id === compareId) ?? sameAgentPrompts[0] ?? null;

  const diffRows = useMemo(() => {
    if (!selected || !compareTarget) return [];
    return computeLineDiff(compareTarget.systemPrompt, selected.systemPrompt);
  }, [selected, compareTarget]);

  const createMutation = useMutation({
    mutationFn: async () =>
      (
        await apiFetch<PromptVersion>('/prompts', {
          method: 'POST',
          body: JSON.stringify({
            agentId: formAgentId || agents[0]?.id,
            version,
            branch,
            commitMessage,
            systemPrompt,
          }),
        })
      ).data,
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['prompts', tenantId] });
      setSelectedId(created.id);
      setModalOpen(false);
      setCommitMessage('');
      setBanner({ kind: 'success', msg: `Created immutable draft prompt ${created.version} on ${created.branch}.` });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Failed to create prompt version.' });
    },
  });

  const transitionMutation = useMutation({
    mutationFn: async ({
      id,
      action,
    }: {
      id: string;
      action: 'submit_review' | 'approve' | 'publish' | 'rollback';
    }) =>
      (
        await apiFetch<PromptVersion>(`/prompts/${id}/transition`, {
          method: 'POST',
          body: JSON.stringify({ action, reviewNote: reviewNote || undefined }),
        })
      ).data,
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['prompts', tenantId] });
      void qc.invalidateQueries({ queryKey: ['agents', tenantId] });
      setReviewNote('');
      setBanner({
        kind: 'success',
        msg: `Prompt ${updated.version} is now ${humanizeStatus(updated.status).toLowerCase()}.`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Transition blocked.' });
    },
  });

  const openNewVersionModal = () => {
    const base = selected ?? prompts[0];
    setFormAgentId(base?.agentId ?? agents[0]?.id ?? '');
    setSystemPrompt(base?.systemPrompt ?? '');
    setModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Prompt versions & release governance
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Immutable semantic versions, line-by-line review diffs, reproducible release tags, and one-click rollback.
            {branchProtectionEnabled ? ' Branch protection requires reviewer approval before publishing to main.' : ''}
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openNewVersionModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New version
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      <div className="flex items-center gap-3">
        <label htmlFor="prompt-agent-filter" className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Agent
        </label>
        <select
          id="prompt-agent-filter"
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">All agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3 text-xs font-medium text-slate-500 dark:text-slate-400">
            {filtered.length} recorded version{filtered.length === 1 ? '' : 's'}
          </div>
          {isLoading ? (
            <TableSkeleton rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState title="No prompts found" description="Create a draft prompt version to begin." />
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {filtered.map((p) => {
                const agName = agents.find((a) => a.id === p.agentId)?.name ?? p.agentId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(p.id);
                      setCompareId('');
                    }}
                    className={`w-full px-4 py-3.5 text-left transition-colors ${
                      selected?.id === p.id
                        ? 'bg-blue-700/8 dark:bg-blue-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {p.version}
                        <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                          / {p.branch}
                        </span>
                      </span>
                      <span className={`text-xs font-medium ${statusTextClass(p.status)}`}>
                        {humanizeStatus(p.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                      {agName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {p.commitMessage}
                    </p>
                    <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {p.createdBy} · {formatShortDate(p.createdAt)}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          {!selected ? (
            <EmptyState title="Select a prompt version" description="Inspect template text, lifecycle state, and version diffs." />
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              <div className="p-6 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      <span className={`font-medium ${statusTextClass(selected.status)}`}>
                        {humanizeStatus(selected.status)}
                      </span>
                      {' · '}branch <span className="font-mono">{selected.branch}</span>
                      {selected.releaseTag ? ` · tag ${selected.releaseTag}` : ''}
                    </p>
                    <h2 className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100">
                      {selected.version}
                    </h2>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      {selected.commitMessage}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canWrite && selected.status === 'draft' && (
                      <button
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() => transitionMutation.mutate({ id: selected.id, action: 'submit_review' })}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Submit for review
                      </button>
                    )}
                    {canApprove && (selected.status === 'in_review' || selected.status === 'draft') && (
                      <button
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() => transitionMutation.mutate({ id: selected.id, action: 'approve' })}
                        className="rounded-lg border border-emerald-600/40 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                      >
                        Approve review
                      </button>
                    )}
                    {canApprove && selected.status !== 'published' && (
                      <button
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() =>
                          transitionMutation.mutate({
                            id: selected.id,
                            action: selected.status === 'archived' ? 'rollback' : 'publish',
                          })
                        }
                        className="rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-medium text-white"
                      >
                        {selected.status === 'archived' ? 'Rollback to this version' : 'Publish to main'}
                      </button>
                    )}
                  </div>
                </div>

                {canApprove && (selected.status === 'in_review' || selected.status === 'draft') && (
                  <input
                    type="text"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Optional reviewer sign-off note…"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                )}

                {selected.reviewedBy && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Reviewed by {selected.reviewedBy}
                    {selected.reviewNote ? ` — "${selected.reviewNote}"` : ''}
                  </p>
                )}
              </div>

              <div className="p-6 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-slate-100">System prompt template</span>
                  <span className="font-mono">
                    Variables: {selected.variables.length ? selected.variables.map((v) => `{{${v}}}`).join(', ') : 'none'}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 dark:bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                  {selected.systemPrompt}
                </pre>
              </div>

              {sameAgentPrompts.length > 0 && compareTarget && (
                <div className="p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Diff against previous version
                    </h3>
                    <select
                      value={compareTarget.id}
                      onChange={(e) => setCompareId(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono"
                    >
                      {sameAgentPrompts.map((p) => (
                        <option key={p.id} value={p.id}>
                          Compare with {p.version} ({p.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 font-mono text-[11px] leading-relaxed">
                    {diffRows.map((row, idx) => (
                      <div
                        key={idx}
                        className={`px-3 py-0.5 whitespace-pre-wrap ${
                          row.kind === 'added'
                            ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : row.kind === 'removed'
                              ? 'bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-300'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <span className="inline-block w-4 select-none opacity-70">
                          {row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}
                        </span>
                        {row.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create draft prompt version"
        subtitle="Prompt versions are immutable snapshots. Submit for review before publishing under branch protection."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Agent
              </label>
              <select
                value={formAgentId}
                onChange={(e) => setFormAgentId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Semantic version
              </label>
              <input
                type="text"
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="v1.4.0-rc1"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Branch
              </label>
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value as 'staging' | 'feature' | 'main')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs"
              >
                <option value="staging">staging</option>
                <option value="feature">feature</option>
                <option value="main">main</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Change summary / commit message
            </label>
            <input
              type="text"
              required
              minLength={4}
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder="Tighten citation formatting and explicit refusal rule"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              System prompt template (supports {'{{variable}}'} placeholders)
            </label>
            <textarea
              rows={7}
              required
              minLength={12}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs leading-relaxed"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white"
            >
              {createMutation.isPending ? 'Saving…' : 'Create draft'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
