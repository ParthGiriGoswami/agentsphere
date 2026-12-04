import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  formatCompactNumber,
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type DashboardOverview,
  type NavSection,
} from '../lib/types';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

interface OverviewViewProps {
  tenantId: string;
  onNavigate: (section: NavSection, focusId?: string) => void;
  dark: boolean;
}

export function OverviewView({ tenantId, onNavigate, dark }: OverviewViewProps) {
  const [chartMetric, setChartMetric] = useState<'tokens' | 'cost' | 'executions'>('tokens');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['overview', tenantId],
    queryFn: async () => (await apiFetch<DashboardOverview>('/dashboard/overview')).data,
  });

  if (error) {
    return (
      <InlineBanner
        kind="error"
        message={error instanceof Error ? error.message : 'Unable to load overview metrics.'}
        onDismiss={() => void refetch()}
      />
    );
  }

  const kpis = data?.kpis;
  const quotaPct =
    kpis && kpis.tokenQuota > 0
      ? Math.min(100, Math.round((kpis.tokensUsed / kpis.tokenQuota) * 100))
      : 0;
  const spendPct =
    kpis && kpis.spendCapUsd > 0
      ? Math.min(100, Math.round((kpis.spendUsd / kpis.spendCapUsd) * 100))
      : 0;

  const series = (data?.usageSeries ?? []).map((p) => ({
    label: p.date.slice(5),
    tokens: p.tokensIn + p.tokensOut,
    tokensIn: p.tokensIn,
    tokensOut: p.tokensOut,
    cost: Number(p.costUsd.toFixed(4)),
    executions: p.executions,
    blocked: p.blocked,
  }));

  const gridStroke = dark ? '#1F2937' : '#E2E8F0';
  const tickColor = dark ? '#94A3B8' : '#64748B';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Workspace overview
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Metered usage, tenant quota headroom, recent workflow traces, and pending operator approvals.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Plan: {data ? humanizeStatus(data.tenant.plan) : '—'}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {data ? `${data.tenant.rateLimitRpm} RPM` : '—'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Quotas {data?.tenant.enforceQuotas ? 'enforced' : 'advisory'}
          </span>
        </div>
      </div>

      {/* Single-elevation 4-column KPI strip separated by hairline borders */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly token usage</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis ? formatCompactNumber(kpis.tokensUsed) : '—'}
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={`h-full rounded-full ${
                quotaPct >= 90 ? 'bg-red-600' : quotaPct >= 75 ? 'bg-amber-500' : 'bg-blue-700 dark:bg-blue-500'
              }`}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {quotaPct}% of {kpis ? formatCompactNumber(kpis.tokenQuota) : '—'} quota
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Gateway spend (MTD)</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis ? `$${kpis.spendUsd.toFixed(2)}` : '—'}
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={`h-full rounded-full ${
                spendPct >= 90 ? 'bg-red-600' : 'bg-slate-700 dark:bg-slate-400'
              }`}
              style={{ width: `${Math.max(spendPct, kpis && kpis.spendUsd > 0 ? 3 : 0)}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Cap ${kpis ? kpis.spendCapUsd.toFixed(0) : '—'} USD / month
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active agents & corpus</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis ? `${kpis.activeAgents} / ${kpis.totalAgents}` : '—'}
          </p>
          <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis ? `${kpis.indexedDocuments} documents · ${kpis.totalChunks} chunks` : '—'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Governance queue</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis ? kpis.pendingApprovals : '—'}
            <span className="ml-1.5 text-sm font-sans font-normal text-slate-500 dark:text-slate-400">
              pending
            </span>
          </p>
          <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis
              ? `${kpis.blockedExecutions} blocked · avg ${kpis.avgLatencyMs}ms`
              : '—'}
          </p>
        </div>
      </section>

      {/* Main Focal Anchor: 14-day Usage & Cost Telemetry Chart */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              14-day execution & token telemetry
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Strictly scoped to {data?.tenant.name ?? 'current tenant'} · updated on every completed gateway run
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 w-fit">
            {(
              [
                ['tokens', 'Tokens'],
                ['cost', 'Spend (USD)'],
                ['executions', 'Runs'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setChartMetric(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMetric === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 h-[270px] w-full">
          {isLoading ? (
            <div className="h-full w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/60" />
          ) : series.length === 0 ? (
            <EmptyState
              title="No metered usage yet"
              description="Run an agent workflow to begin populating tenant token and cost series."
            />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="asAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1D4ED8" stopOpacity={dark ? 0.3 : 0.16} />
                    <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: tickColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                  tickFormatter={(v: number) =>
                    chartMetric === 'tokens'
                      ? formatCompactNumber(v)
                      : chartMetric === 'cost'
                        ? `$${v.toFixed(2)}`
                        : String(v)
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: dark ? '#0F172A' : '#FFFFFF',
                    borderColor: dark ? '#334155' : '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: dark ? '#F1F5F9' : '#0F172A',
                  }}
                  formatter={(value: unknown) => {
                    const num = Number(value ?? 0);
                    if (chartMetric === 'tokens') return [num.toLocaleString(), 'Total tokens'];
                    if (chartMetric === 'cost') return [`$${num.toFixed(4)}`, 'Gateway spend'];
                    return [num.toLocaleString(), 'Executions'];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={chartMetric}
                  stroke={dark ? '#60A5FA' : '#1D4ED8'}
                  strokeWidth={2}
                  fill="url(#asAreaFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Bottom 2-column split: Recent Traces (8 cols) + Pending Approvals (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent execution traces
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('executions')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {isLoading ? (
            <TableSkeleton rows={4} />
          ) : !data?.recentExecutions.length ? (
            <EmptyState
              title="No execution traces recorded"
              description="Launch an agent run to inspect step-by-step retrieval, model gateway, and guardrail telemetry."
              action={
                <button
                  type="button"
                  onClick={() => onNavigate('executions')}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white transition-colors"
                >
                  Open execution runner
                </button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="px-5 py-2.5 font-medium">Agent & request</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium text-right">Tokens</th>
                    <th className="px-4 py-2.5 font-medium text-right">Latency</th>
                    <th className="px-5 py-2.5 font-medium text-right">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {data.recentExecutions.map((ex) => (
                    <tr
                      key={ex.id}
                      onClick={() => onNavigate('executions', ex.id)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-3 max-w-[280px]">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {ex.agentName}
                        </p>
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400 truncate">
                          {ex.inputPrompt}
                        </p>
                      </td>
                      <td className={`px-4 py-3 font-medium whitespace-nowrap ${statusTextClass(ex.status)}`}>
                        {humanizeStatus(ex.status)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {(ex.totalTokensIn + ex.totalTokensOut).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {ex.totalDurationMs}ms
                      </td>
                      <td className="px-5 py-3 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatShortDate(ex.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pending approvals
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Review queue
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {isLoading ? (
            <TableSkeleton rows={3} />
          ) : !data?.pendingApprovals.length ? (
            <EmptyState
              title="Approval queue clear"
              description="High-risk or non-idempotent tool calls will pause here awaiting operator sign-off."
            />
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 flex-1">
              {data.pendingApprovals.map((apr) => (
                <div key={apr.id} className="px-5 py-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                      {apr.toolName}
                    </span>
                    <span className="font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      {humanizeStatus(apr.riskLevel)} risk
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {apr.actionSummary}
                  </p>
                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="truncate">{apr.agentName}</span>
                    <button
                      type="button"
                      onClick={() => onNavigate('approvals')}
                      className="font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      Decide
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {data?.latestEval && (
            <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Latest safety eval:{' '}
                <strong
                  className={
                    data.latestEval.failed === 0
                      ? 'font-mono text-emerald-700 dark:text-emerald-400'
                      : 'font-mono text-red-700 dark:text-red-400'
                  }
                >
                  {data.latestEval.passed}/{data.latestEval.total} passed
                </strong>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('safety')}
                className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
              >
                Details
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
