import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import {
  apiFetch,
  getRefreshToken,
  setSessionTokens,
  setTenantOverride,
} from './lib/api';
import type {
  ApprovalRequest,
  AuthConfig,
  AuthUser,
  NavSection,
  Tenant,
} from './lib/types';
import { Layout } from './components/Layout';
import { AuthView } from './components/AuthView';
import { OverviewView } from './views/OverviewView';
import { AgentsView } from './views/AgentsView';
import { PromptsView } from './views/PromptsView';
import { ToolsView } from './views/ToolsView';
import { KnowledgeView } from './views/KnowledgeView';
import { ExecutionsView } from './views/ExecutionsView';
import { ApprovalsView } from './views/ApprovalsView';
import { ProvidersView } from './views/ProvidersView';
import { BillingView } from './views/BillingView';
import { SecurityView } from './views/SecurityView';
import { SafetyIncidentsView } from './views/SafetyIncidentsView';
import { DocsDockerView } from './views/DocsDockerView';

export default function App() {
  const qc = useQueryClient();
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTenantId, setActiveTenantId] = useState<string>('');
  const [bootstrapping, setBootstrapping] = useState(true);
  const [section, setSection] = useState<NavSection>('overview');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [dark, setDark] = useState(false);

  // Sync .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  // Initial auth configuration fetch + automatic sandbox preview session when enabled
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfgRes = await apiFetch<AuthConfig>('/auth/config', { skipAuth: true });
        if (!active) return;
        setAuthConfig(cfgRes.data);

        if (cfgRes.data.demoEnabled && cfgRes.data.demoPersonas.length > 0) {
          const defaultPersona =
            cfgRes.data.demoPersonas.find((p) => p.role === 'org_owner' && p.tenantId === 'ten_acme') ??
            cfgRes.data.demoPersonas[0];
          const loginRes = await apiFetch<{
            accessToken: string;
            refreshToken: string;
            user: AuthUser;
          }>('/auth/demo-login', {
            method: 'POST',
            body: JSON.stringify({ email: defaultPersona.email }),
            skipAuth: true,
          });
          if (!active) return;
          setSessionTokens(loginRes.data.accessToken, loginRes.data.refreshToken);
          setTenantOverride(null);
          setUser(loginRes.data.user);
          setActiveTenantId(loginRes.data.user.tenantId);
        }
      } catch {
        // Stay on AuthView if unreachable or demo auth disabled
      } finally {
        if (active) setBootstrapping(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleAuthenticated = useCallback(
    (payload: { accessToken: string; refreshToken: string; user: AuthUser }) => {
      setSessionTokens(payload.accessToken, payload.refreshToken);
      setTenantOverride(null);
      setUser(payload.user);
      setActiveTenantId(payload.user.tenantId);
      setSection('overview');
      qc.clear();
    },
    [qc],
  );

  const handleSwitchPersona = useCallback(
    async (email: string) => {
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>('/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ email }),
        skipAuth: true,
      });
      setSessionTokens(res.data.accessToken, res.data.refreshToken);
      setTenantOverride(null);
      setUser(res.data.user);
      setActiveTenantId(res.data.user.tenantId);
      qc.clear();
    },
    [qc],
  );

  const handleSwitchTenant = useCallback(
    (nextTenantId: string) => {
      if (!user || user.role !== 'platform_admin') return;
      setTenantOverride(nextTenantId === user.tenantId ? null : nextTenantId);
      setActiveTenantId(nextTenantId);
      qc.clear();
    },
    [user, qc],
  );

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: getRefreshToken() }),
      });
    } catch {
      // Ignore network errors on logout
    }
    setSessionTokens(null, null);
    setTenantOverride(null);
    setUser(null);
    setActiveTenantId('');
    qc.clear();
  }, [qc]);

  const { data: tenants = [] } = useQuery({
    queryKey: ['tenants', user?.id, user?.role],
    enabled: Boolean(user),
    queryFn: async () => (await apiFetch<Tenant[]>('/tenants')).data,
  });

  const { data: pendingApprovals = [] } = useQuery({
    queryKey: ['approvals', activeTenantId, 'pending'],
    enabled: Boolean(user && activeTenantId),
    queryFn: async () => (await apiFetch<ApprovalRequest[]>('/approvals?status=pending')).data,
  });

  const currentTenant = tenants.find((t) => t.id === activeTenantId) ?? tenants[0] ?? null;

  const can = (perm: string) => Boolean(user?.permissions.includes(perm));

  const navigate = useCallback((next: NavSection, focus?: string) => {
    setSection(next);
    setFocusId(focus ?? null);
  }, []);

  if (bootstrapping) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B1120] text-slate-600 dark:text-slate-400">
        <div className="text-center space-y-2">
          <p className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            AgentSphere
          </p>
          <p className="text-xs">Initializing workspace session…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthView config={authConfig} onAuthenticated={handleAuthenticated} />;
  }

  const topAction =
    section !== 'executions' && can('executions:run') ? (
      <button
        type="button"
        onClick={() => navigate('executions')}
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
      >
        <Play className="h-3.5 w-3.5" />
        Run agent
      </button>
    ) : undefined;

  return (
    <Layout
      section={section}
      onSelectSection={(s) => navigate(s)}
      user={user}
      tenant={currentTenant}
      tenants={tenants}
      onSwitchTenant={handleSwitchTenant}
      demoPersonas={authConfig?.demoPersonas ?? []}
      onSwitchPersona={(email) => void handleSwitchPersona(email)}
      onLogout={() => void handleLogout()}
      pendingApprovalCount={pendingApprovals.length}
      dark={dark}
      onToggleTheme={() => setDark((d) => !d)}
      primaryAction={topAction}
    >
      {section === 'overview' && (
        <OverviewView tenantId={activeTenantId} onNavigate={navigate} dark={dark} />
      )}
      {section === 'agents' && (
        <AgentsView
          tenantId={activeTenantId}
          canWrite={can('agents:write')}
          onNavigate={navigate}
        />
      )}
      {section === 'prompts' && (
        <PromptsView
          tenantId={activeTenantId}
          canWrite={can('prompts:write')}
          canApprove={can('prompts:approve')}
          branchProtectionEnabled={currentTenant?.branchProtectionEnabled ?? true}
        />
      )}
      {section === 'tools' && (
        <ToolsView tenantId={activeTenantId} canWrite={can('tools:write')} />
      )}
      {section === 'knowledge' && (
        <KnowledgeView tenantId={activeTenantId} canWrite={can('knowledge:write')} />
      )}
      {section === 'executions' && (
        <ExecutionsView
          tenantId={activeTenantId}
          canRun={can('executions:run')}
          canCancel={can('executions:cancel')}
          focusId={focusId}
          onNavigate={navigate}
        />
      )}
      {section === 'approvals' && (
        <ApprovalsView
          tenantId={activeTenantId}
          canDecide={can('approvals:decide')}
          onNavigate={navigate}
        />
      )}
      {section === 'providers' && (
        <ProvidersView tenantId={activeTenantId} canWrite={can('providers:write')} />
      )}
      {section === 'billing' && (
        <BillingView tenantId={activeTenantId} canWrite={can('billing:write')} />
      )}
      {section === 'security' && (
        <SecurityView
          tenantId={activeTenantId}
          userRole={user.role}
          canWriteSecrets={can('secrets:write')}
          canWriteKeys={can('apikeys:write')}
          onSwitchTenant={handleSwitchTenant}
        />
      )}
      {section === 'safety' && (
        <SafetyIncidentsView
          tenantId={activeTenantId}
          canRunEval={can('evals:run')}
          canManageIncidents={can('incidents:write')}
          onNavigate={navigate}
        />
      )}
      {section === 'docs' && <DocsDockerView />}
    </Layout>
  );
}
