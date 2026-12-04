import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Plus, Trash2 } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { ToolDefinition } from '../lib/types';
import { Modal } from '../components/Modal';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

interface ToolsViewProps {
  tenantId: string;
  canWrite: boolean;
}

export function ToolsView({ tenantId, canWrite }: ToolsViewProps) {
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [method, setMethod] = useState<'GET' | 'POST' | 'PUT'>('POST');
  const [endpointUrl, setEndpointUrl] = useState('https://api.example.com/v1/orders');
  const [allowedDomains, setAllowedDomains] = useState('api.example.com');
  const [idempotent, setIdempotent] = useState(true);
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [timeoutMs, setTimeoutMs] = useState(4000);
  const [maxRetries, setMaxRetries] = useState(1);
  const [inputSchemaJson, setInputSchemaJson] = useState(
    '{\n  "type": "object",\n  "required": ["orderId"],\n  "properties": { "orderId": { "type": "string" } }\n}',
  );

  const { data: tools = [], isLoading } = useQuery({
    queryKey: ['tools', tenantId],
    queryFn: async () => (await apiFetch<ToolDefinition[]>('/tools')).data,
  });

  const createMutation = useMutation({
    mutationFn: async () =>
      (
        await apiFetch<ToolDefinition>('/tools', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description,
            kind: endpointUrl.startsWith('sandbox://') ? 'sandbox_internal' : 'http_webhook',
            method,
            endpointUrl,
            allowedDomains: allowedDomains
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            idempotent,
            requiresApproval,
            timeoutMs: Number(timeoutMs),
            maxRetries: idempotent ? Number(maxRetries) : 0,
            inputSchemaJson,
          }),
        })
      ).data,
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['tools', tenantId] });
      setModalOpen(false);
      setName('');
      setDescription('');
      setBanner({ kind: 'success', msg: `Registered tool "${created.name}" after SSRF & schema validation.` });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Failed to register tool.' });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (id: string) =>
      (await apiFetch<Record<string, unknown>>(`/tools/${id}/test`, { method: 'POST', body: JSON.stringify({ payload: { probe: true } }) })).data,
    onSuccess: (res) => {
      setTestOutput(JSON.stringify(res, null, 2));
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Tool sandbox test failed.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/tools/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tools', tenantId] });
      void qc.invalidateQueries({ queryKey: ['agents', tenantId] });
      setBanner({ kind: 'success', msg: 'Tool removed and pruned from agent allowlists.' });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Could not delete tool.' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Tools registry
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Typed JSON Schema tool contracts with domain allowlists, private-network blocking, idempotency rules, and approval gates.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Register tool
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        {isLoading ? (
          <TableSkeleton rows={4} />
        ) : tools.length === 0 ? (
          <EmptyState
            title="No tools registered"
            description="Register a sandbox or HTTP webhook tool with a strict JSON schema and domain allowlist."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Tool & description</th>
                  <th className="px-4 py-3 font-medium">Endpoint</th>
                  <th className="px-4 py-3 font-medium">Safety policy</th>
                  <th className="px-4 py-3 font-medium text-right">Timeout / Retries</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {tools.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5 max-w-[280px]">
                      <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {t.name}
                      </p>
                      <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                        {t.description}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 max-w-[240px] truncate">
                      {t.method} {t.endpointUrl}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      <span>{t.idempotent ? 'Idempotent' : 'Non-idempotent'}</span>
                      <span aria-hidden="true"> · </span>
                      <span
                        className={
                          t.requiresApproval
                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {t.requiresApproval ? 'Approval gate' : 'Auto-allowed'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {t.timeoutMs}ms · {t.maxRetries}x
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => testMutation.mutate(t.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Play className="h-3 w-3" />
                          Dry-run
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => deleteMutation.mutate(t.id)}
                            aria-label={`Delete ${t.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {testOutput && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Sandbox dry-run result
            </h2>
            <button
              type="button"
              onClick={() => setTestOutput(null)}
              className="text-xs text-slate-500 hover:underline"
            >
              Clear
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-slate-50 dark:bg-slate-900 p-4 font-mono text-xs text-slate-800 dark:text-slate-200">
            {testOutput}
          </pre>
        </section>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Register tool"
        subtitle="Endpoints are checked server-side against private IPs, loopback, and cloud metadata hosts."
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
                Tool name (snake_case)
              </label>
              <input
                type="text"
                required
                pattern="^[a-z][a-z0-9_]{2,50}$"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="fetch_invoice_status"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                HTTP method
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as 'GET' | 'POST' | 'PUT')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Looks up order billing status from sandbox connector."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Endpoint URL (try http://169.254.169.254 to test blocking)
              </label>
              <input
                type="text"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Allowed domain(s) (comma-separated)
              </label>
              <input
                type="text"
                value={allowedDomains}
                onChange={(e) => setAllowedDomains(e.target.value)}
                placeholder="api.example.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Timeout (ms)
              </label>
              <input
                type="number"
                min={300}
                max={30000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max retries {idempotent ? '' : '(locked to 0)'}
              </label>
              <input
                type="number"
                min={0}
                max={3}
                disabled={!idempotent}
                value={idempotent ? maxRetries : 0}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs tabular-nums disabled:opacity-50"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={idempotent}
                onChange={(e) => setIdempotent(e.target.checked)}
              />
              Safe to retry (idempotent)
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
              />
              Pause for human approval before execution
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Input JSON schema
            </label>
            <textarea
              rows={4}
              value={inputSchemaJson}
              onChange={(e) => setInputSchemaJson(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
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
              {createMutation.isPending ? 'Validating…' : 'Register tool'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
