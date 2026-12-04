import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Play, Plus, Search, Trash2 } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  humanizeStatus,
  statusTextClass,
  type Agent,
  type ModelProvider,
  type NavSection,
  type ToolDefinition,
  type WorkflowStepConfig,
  type WorkflowStepType,
} from '../lib/types';
import { Modal } from '../components/Modal';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

const STEP_TYPE_LABELS: Record<WorkflowStepType, string> = {
  input_guard: 'Input injection guard',
  retrieve_knowledge: 'Knowledge retrieval',
  llm_reason: 'Model reasoning',
  tool_call: 'Tool invocation',
  human_approval: 'Human approval checkpoint',
  schema_validate: 'JSON schema check',
  output_guard: 'Output redaction guard',
};

interface AgentsViewProps {
  tenantId: string;
  canWrite: boolean;
  onNavigate: (section: NavSection, focusId?: string) => void;
}

export function AgentsView({ tenantId, canWrite, onNavigate }: AgentsViewProps) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'draft' | 'paused'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [primaryProviderId, setPrimaryProviderId] = useState('prv_sandbox');
  const [fallbackProviderId, setFallbackProviderId] = useState('prv_openai_mock');
  const [modelName, setModelName] = useState('as-sandbox-v2');
  const [maxSteps, setMaxSteps] = useState(6);
  const [maxTokensPerRun, setMaxTokensPerRun] = useState(3000);
  const [maxCostPerRunUsd, setMaxCostPerRunUsd] = useState(0.12);
  const [timeoutMs, setTimeoutMs] = useState(12000);
  const [allowedToolIds, setAllowedToolIds] = useState<string[]>([]);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [outputSchemaJson, setOutputSchemaJson] = useState('');

  // Add workflow step state
  const [newStepType, setNewStepType] = useState<WorkflowStepType>('tool_call');
  const [newStepName, setNewStepName] = useState('');
  const [newStepToolId, setNewStepToolId] = useState('');

  const { data: agents = [], isLoading } = useQuery({
    queryKey: ['agents', tenantId],
    queryFn: async () => (await apiFetch<Agent[]>('/agents')).data,
  });

  const { data: tools = [] } = useQuery({
    queryKey: ['tools', tenantId],
    queryFn: async () => (await apiFetch<ToolDefinition[]>('/tools')).data,
  });

  const { data: providers = [] } = useQuery({
    queryKey: ['providers', tenantId],
    queryFn: async () => (await apiFetch<ModelProvider[]>('/providers')).data,
  });

  const filtered = agents.filter((a) => {
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.modelName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selected = agents.find((a) => a.id === selectedId) ?? filtered[0] ?? null;

  const createMutation = useMutation({
    mutationFn: async () =>
      (
        await apiFetch<Agent>('/agents', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description,
            status: 'active',
            primaryProviderId,
            fallbackProviderId: fallbackProviderId || null,
            modelName,
            maxSteps: Number(maxSteps),
            maxTokensPerRun: Number(maxTokensPerRun),
            maxCostPerRunUsd: Number(maxCostPerRunUsd),
            timeoutMs: Number(timeoutMs),
            allowedToolIds,
            systemPrompt: systemPrompt.trim() || undefined,
            outputSchemaJson: outputSchemaJson.trim() || null,
          }),
        })
      ).data,
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['agents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['prompts', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setSelectedId(created.id);
      setModalOpen(false);
      setName('');
      setDescription('');
      setSystemPrompt('');
      setOutputSchemaJson('');
      setAllowedToolIds([]);
      setBanner({ kind: 'success', msg: `Created agent "${created.name}" with initial published prompt v1.0.0.` });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Could not create agent.' });
    },
  });

  const patchMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) =>
      (await apiFetch<Agent>(`/agents/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['agents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setBanner({ kind: 'success', msg: 'Agent configuration saved and enforced on server.' });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Update failed.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/agents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['agents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setSelectedId(null);
      setBanner({ kind: 'success', msg: 'Agent deleted.' });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Delete failed.' });
    },
  });

  const reorderStep = (agent: Agent, index: number, delta: -1 | 1) => {
    const steps = [...agent.workflowSteps].sort((a, b) => a.order - b.order);
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= steps.length) return;
    [steps[index], steps[targetIdx]] = [steps[targetIdx], steps[index]];
    const normalized = steps.map((s, idx) => ({ ...s, order: idx + 1 }));
    patchMutation.mutate({ id: agent.id, patch: { workflowSteps: normalized } });
  };

  const removeStep = (agent: Agent, stepId: string) => {
    const remaining = agent.workflowSteps
      .filter((s) => s.id !== stepId)
      .map((s, idx) => ({ ...s, order: idx + 1 }));
    if (remaining.length === 0) return;
    patchMutation.mutate({ id: agent.id, patch: { workflowSteps: remaining } });
  };

  const addWorkflowStep = (agent: Agent) => {
    const label = newStepName.trim() || STEP_TYPE_LABELS[newStepType];
    const nextStep: WorkflowStepConfig = {
      id: `stp_${Date.now().toString(36)}`,
      order: agent.workflowSteps.length + 1,
      name: label,
      type: newStepType,
      toolId: newStepType === 'tool_call' ? newStepToolId || agent.allowedToolIds[0] : undefined,
      topK: newStepType === 'retrieve_knowledge' ? 3 : undefined,
      description: `Configured ${STEP_TYPE_LABELS[newStepType].toLowerCase()} node.`,
    };
    const nextList = [...agent.workflowSteps, nextStep].map((s, idx) => ({ ...s, order: idx + 1 }));
    patchMutation.mutate({ id: agent.id, patch: { workflowSteps: nextList } });
    setNewStepName('');
  };

  const toggleAgentTool = (agent: Agent, toolId: string) => {
    const exists = agent.allowedToolIds.includes(toolId);
    const next = exists
      ? agent.allowedToolIds.filter((x) => x !== toolId)
      : [...agent.allowedToolIds, toolId];
    patchMutation.mutate({ id: agent.id, patch: { allowedToolIds: next } });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Agents & workflow builder
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Configure bounded multi-step workflows, provider fallbacks, spending limits, and least-privilege tool allowlists.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New agent
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner
          kind={banner.kind}
          message={banner.msg}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Search & Status Segmented Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter agents by name or model…"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 w-fit">
          {(['all', 'active', 'draft', 'paused'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st === 'all' ? 'All' : humanizeStatus(st)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Agent List (4 cols) */}
        <section className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3 text-xs font-medium text-slate-500 dark:text-slate-400">
            {filtered.length} tenant agent{filtered.length === 1 ? '' : 's'}
          </div>
          {isLoading ? (
            <TableSkeleton rows={3} />
          ) : filtered.length === 0 ? (
            <EmptyState
              title="No matching agents"
              description="Adjust your search filter or create a new AI agent for this tenant."
            />
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {filtered.map((ag) => {
                const isSelected = selected?.id === ag.id;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => setSelectedId(ag.id)}
                    className={`w-full px-4 py-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-blue-700/8 dark:bg-blue-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {ag.name}
                      </span>
                      <span className={`text-xs font-medium whitespace-nowrap ${statusTextClass(ag.status)}`}>
                        {humanizeStatus(ag.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {ag.description || 'No description'}
                    </p>
                    <p className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {ag.modelName} · {ag.workflowSteps.length} steps · {ag.totalRuns} runs
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Agent Inspector & Visual Workflow Builder (8 cols) */}
        <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
          {!selected ? (
            <EmptyState
              title="Select an agent"
              description="Choose an agent from the list to inspect its workflow graph, execution bounds, and tool allowlist."
            />
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {/* Header */}
              <div className="p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{selected.slug}</span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-medium ${statusTextClass(selected.status)}`}>
                      {humanizeStatus(selected.status)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selected.totalRuns} total runs</span>
                  </div>
                  <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {selected.name}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {selected.description}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('executions', `run:${selected.id}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Test run
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() =>
                        patchMutation.mutate({
                          id: selected.id,
                          patch: { status: selected.status === 'active' ? 'paused' : 'active' },
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      {selected.status === 'active' ? 'Pause' : 'Activate'}
                    </button>
                  )}
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => deleteMutation.mutate(selected.id)}
                      aria-label={`Delete ${selected.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-300 dark:hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Execution Bounds & Provider Routing */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 text-xs">
                <div className="p-4">
                  <p className="text-slate-500 dark:text-slate-400">Primary provider</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100 truncate">
                    {providers.find((p) => p.id === selected.primaryProviderId)?.name ?? selected.primaryProviderId}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {selected.modelName}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-slate-500 dark:text-slate-400">Fallback provider</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100 truncate">
                    {selected.fallbackProviderId
                      ? providers.find((p) => p.id === selected.fallbackProviderId)?.name ?? selected.fallbackProviderId
                      : 'None configured'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Auto-route on 5xx / timeout
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-slate-500 dark:text-slate-400">Step & token bounds</p>
                  <p className="mt-1 font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.maxSteps} max steps
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {selected.maxTokensPerRun.toLocaleString()} tok / run
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-slate-500 dark:text-slate-400">Cost & timeout cap</p>
                  <p className="mt-1 font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    ${selected.maxCostPerRunUsd.toFixed(2)} / run
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {selected.timeoutMs.toLocaleString()}ms timeout
                  </p>
                </div>
              </div>

              {/* Structured Multi-Step Workflow Builder */}
              <div className="p-6 space-y-4">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Workflow execution pipeline
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Persisted server-side state machine executed sequentially up to maxSteps ({selected.maxSteps}).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('prompts')}
                    className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    Edit prompt versions
                  </button>
                </div>

                <ol className="divide-y divide-slate-200/80 dark:divide-slate-800 border-t border-b border-slate-200/80 dark:border-slate-800">
                  {[...selected.workflowSteps]
                    .sort((a, b) => a.order - b.order)
                    .map((step, idx, arr) => {
                      const boundTool = step.toolId
                        ? tools.find((t) => t.id === step.toolId)
                        : undefined;
                      return (
                        <li key={step.id} className="flex items-center justify-between gap-4 py-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-400 dark:text-slate-500 w-5 shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {step.name}
                                <span className="ml-2 font-normal text-slate-500 dark:text-slate-400">
                                  · {STEP_TYPE_LABELS[step.type]}
                                  {boundTool ? ` (${boundTool.name})` : ''}
                                  {step.type === 'retrieve_knowledge' && step.topK
                                    ? ` (topK=${step.topK})`
                                    : ''}
                                </span>
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                {step.description}
                              </p>
                            </div>
                          </div>
                          {canWrite && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0 || patchMutation.isPending}
                                onClick={() => reorderStep(selected, idx, -1)}
                                aria-label={`Move ${step.name} up`}
                                className="flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === arr.length - 1 || patchMutation.isPending}
                                onClick={() => reorderStep(selected, idx, 1)}
                                aria-label={`Move ${step.name} down`}
                                className="flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={step.required || arr.length <= 1 || patchMutation.isPending}
                                onClick={() => removeStep(selected, step.id)}
                                aria-label={`Remove ${step.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                </ol>

                {canWrite && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select
                      value={newStepType}
                      onChange={(e) => setNewStepType(e.target.value as WorkflowStepType)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {Object.entries(STEP_TYPE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newStepName}
                      onChange={(e) => setNewStepName(e.target.value)}
                      placeholder="Step label (optional)"
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 w-44"
                    />
                    {newStepType === 'tool_call' && (
                      <select
                        value={newStepToolId}
                        onChange={(e) => setNewStepToolId(e.target.value)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value="">Select tool…</option>
                        {tools.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={patchMutation.isPending}
                      onClick={() => addWorkflowStep(selected)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      Add step
                    </button>
                  </div>
                )}
              </div>

              {/* Least-Privilege Tool Allowlist */}
              <div className="p-6 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tool allowlist (server-enforced)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Unchecked tools are denied at runtime with a security audit entry even if referenced by a workflow step or prompt.
                </p>
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {tools.map((t) => {
                    const allowed = selected.allowedToolIds.includes(t.id);
                    return (
                      <label
                        key={t.id}
                        className="flex items-center justify-between gap-4 py-2.5 cursor-pointer"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={allowed}
                            disabled={!canWrite || patchMutation.isPending}
                            onChange={() => toggleAgentTool(selected, t.id)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                          />
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                              {t.name}
                              <span className="ml-2 font-sans font-normal text-slate-500 dark:text-slate-400">
                                · {t.idempotent ? 'Idempotent' : 'Non-idempotent'}
                                {t.requiresApproval ? ' · Requires approval' : ''}
                              </span>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {t.description}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium whitespace-nowrap ${
                            allowed
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {allowed ? 'Allowed' : 'Denied'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {selected.outputSchemaJson && (
                <div className="p-6 space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Structured output JSON schema
                  </h3>
                  <pre className="overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                    {selected.outputSchemaJson}
                  </pre>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Create Agent Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create AI agent"
        subtitle="Provisions a tenant-scoped agent with an initial published v1.0.0 prompt and bounded execution limits."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Agent name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Order Verification Agent"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Model identifier
              </label>
              <input
                type="text"
                required
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="as-sandbox-v2 or gemini-2.5-flash"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Validates customer requests against tenant policy documents."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Primary provider
              </label>
              <select
                value={primaryProviderId}
                onChange={(e) => {
                  const id = e.target.value;
                  setPrimaryProviderId(id);
                  const found = providers.find((p) => p.id === id);
                  if (found?.models[0]) setModelName(found.models[0]);
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Fallback provider
              </label>
              <select
                value={fallbackProviderId}
                onChange={(e) => setFallbackProviderId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">None</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max steps
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxSteps}
                onChange={(e) => setMaxSteps(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max tokens
              </label>
              <input
                type="number"
                min={128}
                max={32000}
                value={maxTokensPerRun}
                onChange={(e) => setMaxTokensPerRun(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max cost ($)
              </label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                max={25}
                value={maxCostPerRunUsd}
                onChange={(e) => setMaxCostPerRunUsd(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Timeout (ms)
              </label>
              <input
                type="number"
                min={500}
                max={60000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Initial system prompt (v1.0.0)
            </label>
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="You are a policy-grounded assistant. Cite retrieved tenant documents only..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Optional output JSON schema
            </label>
            <textarea
              rows={2}
              value={outputSchemaJson}
              onChange={(e) => setOutputSchemaJson(e.target.value)}
              placeholder='{"type":"object","required":["status","summary"]}'
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          {tools.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Allowed tools
              </p>
              <div className="flex flex-wrap gap-3">
                {tools.map((t) => (
                  <label key={t.id} className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={allowedToolIds.includes(t.id)}
                      onChange={(e) =>
                        setAllowedToolIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id),
                        )
                      }
                      className="rounded border-slate-300"
                    />
                    <span className="font-mono">{t.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
            >
              {createMutation.isPending ? 'Creating…' : 'Create agent'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
