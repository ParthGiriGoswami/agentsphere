import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiError } from '../lib/api';
import {
  formatCompactNumber,
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type PlanDefinition,
  type PlanTier,
  type SimulatedInvoice,
  type Tenant,
} from '../lib/types';
import { InlineBanner, TableSkeleton } from '../components/SectionState';

interface BillingSummary {
  tenant: Tenant;
  plans: Record<PlanTier, PlanDefinition>;
  projectedInvoice: {
    baseFeeUsd: number;
    overageTokens: number;
    overageUsd: number;
    meteredGatewayUsd: number;
    totalEstimatedUsd: number;
  };
  agentBreakdown: Array<{
    agentId: string;
    agentName: string;
    runs: number;
    tokens: number;
    costUsd: number;
  }>;
  invoices: SimulatedInvoice[];
}

interface BillingViewProps {
  tenantId: string;
  canWrite: boolean;
}

export function BillingView({ tenantId, canWrite }: BillingViewProps) {
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);
  const [tokenQuota, setTokenQuota] = useState(5_000_000);
  const [spendCap, setSpendCap] = useState(650);
  const [rpm, setRpm] = useState(240);
  const [enforceQuotas, setEnforceQuotas] = useState(true);
  const [branchProtection, setBranchProtection] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ['billing', tenantId],
    queryFn: async () => (await apiFetch<BillingSummary>('/billing/summary')).data,
  });

  useEffect(() => {
    if (!data?.tenant) return;
    setTokenQuota(data.tenant.monthlyTokenQuota);
    setSpendCap(data.tenant.monthlySpendCapUsd);
    setRpm(data.tenant.rateLimitRpm);
    setEnforceQuotas(data.tenant.enforceQuotas);
    setBranchProtection(data.tenant.branchProtectionEnabled);
  }, [data?.tenant]);

  const updatePlanMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) =>
      (await apiFetch<Tenant>('/billing/plan', { method: 'PATCH', body: JSON.stringify(payload) })).data,
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['billing', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      void qc.invalidateQueries({ queryKey: ['tenants'] });
      setBanner({
        kind: 'success',
        msg: `Saved billing tier (${humanizeStatus(updated.plan)}) and quota enforcement settings.`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Update failed.' });
    },
  });

  const simulateInvoiceMutation = useMutation({
    mutationFn: async () =>
      (await apiFetch<SimulatedInvoice>('/billing/invoices/simulate', { method: 'POST' })).data,
    onSuccess: (inv) => {
      void qc.invalidateQueries({ queryKey: ['billing', tenantId] });
      setBanner({
        kind: 'success',
        msg: `Generated simulated invoice ${inv.id} ($${inv.totalUsd.toFixed(2)} USD — sandbox billing only).`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Could not simulate invoice.' });
    },
  });

  if (isLoading || !data) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
        <TableSkeleton rows={5} />
      </div>
    );
  }

  const tiers: PlanTier[] = ['starter', 'growth', 'enterprise'];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Usage limits & billing simulation
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Hard server-side token quotas, spending caps, RPM rate limits, and synthetic invoice modeling. No real payment processing.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            disabled={simulateInvoiceMutation.isPending}
            onClick={() => simulateInvoiceMutation.mutate()}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0"
          >
            {simulateInvoiceMutation.isPending ? 'Generating…' : 'Generate simulated invoice'}
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      {/* Projected Month-End Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Active plan</p>
          <p className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-slate-100">
            {data.plans[data.tenant.plan].name}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            ${data.projectedInvoice.baseFeeUsd}/mo base
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Metered tokens (MTD)</p>
          <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums">
            {data.tenant.tokensUsedThisMonth.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            of {formatCompactNumber(data.tenant.monthlyTokenQuota)} limit
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Gateway usage & overage</p>
          <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums">
            ${(data.projectedInvoice.meteredGatewayUsd + data.projectedInvoice.overageUsd).toFixed(2)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Overage: {data.projectedInvoice.overageTokens.toLocaleString()} tok
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Estimated total</p>
          <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-blue-700 dark:text-blue-400">
            ${data.projectedInvoice.totalEstimatedUsd.toFixed(2)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Simulated monthly bill</p>
        </div>
      </section>

      {/* Quota Controls */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Operational quotas & guardrails
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          When enabled, execution requests exceeding the token limit return HTTP 429; exceeding the USD cap returns HTTP 402.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updatePlanMutation.mutate({
              monthlyTokenQuota: Number(tokenQuota),
              monthlySpendCapUsd: Number(spendCap),
              rateLimitRpm: Number(rpm),
              enforceQuotas,
              branchProtectionEnabled: branchProtection,
            });
          }}
          className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Monthly token quota
            </label>
            <input
              type="number"
              min={100}
              disabled={!canWrite}
              value={tokenQuota}
              onChange={(e) => setTokenQuota(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs tabular-nums disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Monthly spend cap (USD)
            </label>
            <input
              type="number"
              step="0.5"
              min={0.01}
              disabled={!canWrite}
              value={spendCap}
              onChange={(e) => setSpendCap(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs tabular-nums disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              API rate limit (req / min)
            </label>
            <input
              type="number"
              min={1}
              disabled={!canWrite}
              value={rpm}
              onChange={(e) => setRpm(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs tabular-nums disabled:opacity-60"
            />
          </div>
          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap gap-6 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canWrite}
                  checked={enforceQuotas}
                  onChange={(e) => setEnforceQuotas(e.target.checked)}
                />
                Enforce hard token & spend limits on execution API
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canWrite}
                  checked={branchProtection}
                  onChange={(e) => setBranchProtection(e.target.checked)}
                />
                Require prompt review approval before publishing to main
              </label>
            </div>
            {canWrite && (
              <button
                type="submit"
                disabled={updatePlanMutation.isPending}
                className="rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 dark:text-slate-900 px-4 py-2 text-xs font-medium text-white"
              >
                Save limits
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Plan Comparison Matrix (concrete values & target audience) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Subscription tiers comparison (simulation)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3 font-medium">Dimension</th>
                {tiers.map((tier) => {
                  const def = data.plans[tier];
                  const active = data.tenant.plan === tier;
                  return (
                    <th key={tier} className="px-5 py-3 font-medium">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {def.name}
                        {active && (
                          <span className="ml-1.5 text-xs font-medium text-blue-700 dark:text-blue-400">
                            · Current
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {def.audience} · ${def.monthlyBaseUsd}/mo
                      </p>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Included monthly tokens</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 font-mono tabular-nums">
                    {formatCompactNumber(data.plans[t].includedTokens)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Overage rate (per 1M tokens)</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 font-mono tabular-nums">
                    ${data.plans[t].overagePer1MUsd.toFixed(2)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Default spend cap / RPM</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 font-mono tabular-nums">
                    ${data.plans[t].defaultSpendCapUsd} · {data.plans[t].rateLimitRpm} RPM
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Max agents / documents</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 font-mono tabular-nums">
                    {data.plans[t].maxAgents} agents · {data.plans[t].maxDocuments} docs
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Trace retention</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 font-mono tabular-nums">
                    {data.plans[t].retentionDays} days
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-2.5 text-slate-500 dark:text-slate-400">Approvals & identity</td>
                {tiers.map((t) => (
                  <td key={t} className="px-5 py-2.5 text-slate-700 dark:text-slate-300">
                    {data.plans[t].approvalWorkflows} · {data.plans[t].ssoSupport}
                  </td>
                ))}
              </tr>
              {canWrite && (
                <tr>
                  <td className="px-5 py-3" />
                  {tiers.map((t) => {
                    const active = data.tenant.plan === t;
                    return (
                      <td key={t} className="px-5 py-3">
                        <button
                          type="button"
                          disabled={active || updatePlanMutation.isPending}
                          onClick={() => updatePlanMutation.mutate({ plan: t })}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border border-slate-200 dark:border-slate-700 text-slate-400 cursor-default'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {active ? 'Active plan' : `Switch to ${data.plans[t].name}`}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom 2-column: Agent Cost Breakdown & Simulated Invoices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 text-sm font-semibold">
            Recorded trace cost by agent
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Agent</th>
                <th className="px-4 py-2.5 font-medium text-right">Traces</th>
                <th className="px-4 py-2.5 font-medium text-right">Tokens</th>
                <th className="px-5 py-2.5 font-medium text-right">USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {data.agentBreakdown.map((row) => (
                <tr key={row.agentId}>
                  <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    {row.agentName}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.runs}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {row.tokens.toLocaleString()}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                    ${row.costUsd.toFixed(6)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 text-sm font-semibold">
            Simulated invoices
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Invoice / Period</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Tokens</th>
                <th className="px-5 py-2.5 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {data.invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-5 py-2.5">
                    <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {inv.id}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {inv.period} · {formatShortDate(inv.createdAt)}
                    </p>
                  </td>
                  <td className={`px-4 py-2.5 font-medium ${statusTextClass(inv.status)}`}>
                    {humanizeStatus(inv.status)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {formatCompactNumber(inv.tokensBilled)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">
                    ${inv.totalUsd.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
