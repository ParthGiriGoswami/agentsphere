import { useState } from 'react';
import { apiFetch, ApiError } from '../lib/api';
import { ROLE_LABELS, type AuthConfig, type AuthUser } from '../lib/types';
import { InlineBanner } from './SectionState';

interface AuthViewProps {
  config: AuthConfig | null;
  onAuthenticated: (payload: {
    accessToken: string;
    refreshToken: string;
    user: AuthUser;
  }) => void;
}

export function AuthView({ config, onAuthenticated }: AuthViewProps) {
  const [tab, setTab] = useState<'login' | 'register' | 'bootstrap'>(
    config && !config.demoEnabled && !config.adminBootstrapped ? 'bootstrap' : 'login',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint =
        tab === 'login'
          ? '/auth/login'
          : tab === 'register'
            ? '/auth/register'
            : '/auth/bootstrap-admin';
      const body =
        tab === 'login'
          ? { email, password }
          : tab === 'register'
            ? { name, email, password, organizationName: organizationName || undefined }
            : { name, email, password, passcode: passcode || undefined };
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>(endpoint, { method: 'POST', body: JSON.stringify(body), skipAuth: true });
      onAuthenticated(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoLogin = async (personaEmail: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        user: AuthUser;
      }>('/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ email: personaEmail }),
        skipAuth: true,
      });
      onAuthenticated(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to start demo session.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#0B1120] px-6 py-12 flex items-center justify-center">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8">
          <div>
            <p className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              AgentSphere
            </p>
            <h1 className="mt-6 text-2xl font-semibold leading-snug text-slate-900 dark:text-slate-100">
              Multi-tenant AI agent, knowledge, and workflow control plane
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Configure bounded agents, versioned prompts, isolated vector retrieval, tool allowlists,
              provider fallbacks, usage quotas, and human-in-the-loop approvals.
            </p>

            <dl className="mt-8 divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">Session Storage</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">In-memory Bearer JWT</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">Password Hashing</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">scrypt + per-user salt</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">Secret Vault</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">AES-256-GCM at rest</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-slate-500 dark:text-slate-400">Tenant Isolation</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">Server RBAC + RLS</dd>
              </div>
            </dl>
          </div>

          <p className="mt-8 text-xs text-slate-500 dark:text-slate-400">
            Synthetic sandbox data only. Never submit real personal or financial credentials.
          </p>
        </div>

        <div className="lg:col-span-7 flex flex-col gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 w-fit">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'login'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Create account
              </button>
              {config && !config.adminBootstrapped && (
                <button
                  type="button"
                  onClick={() => {
                    setTab('bootstrap');
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tab === 'bootstrap'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Claim admin
                </button>
              )}
            </div>

            {error && (
              <div className="mt-4">
                <InlineBanner kind="error" message={error} onDismiss={() => setError(null)} />
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {tab !== 'login' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Full name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.example"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password {tab === 'bootstrap' ? '(min 10 characters)' : tab === 'register' ? '(min 8 characters)' : ''}
                </label>
                <input
                  type="password"
                  required
                  minLength={tab === 'bootstrap' ? 10 : tab === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              {tab === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    New organization name (optional — creates isolated tenant)
                  </label>
                  <input
                    type="text"
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="Leave blank to join Acme Cloud Corp as AI Builder"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>
              )}

              {tab === 'bootstrap' && config?.requiresEnvPasscode && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Server bootstrap passcode
                  </label>
                  <input
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Configured ADMIN_BOOTSTRAP_PASSCODE"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 px-4 py-2.5 text-sm font-medium text-white transition-colors"
              >
                {busy
                  ? 'Authenticating…'
                  : tab === 'login'
                    ? 'Sign in'
                    : tab === 'register'
                      ? 'Create account'
                      : 'Claim platform administrator'}
              </button>
            </form>
          </div>

          {config?.demoEnabled && config.demoPersonas.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Sandbox evaluation personas
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Mints real server-verified RBAC JWT
                </span>
              </div>
              <div className="mt-3 divide-y divide-slate-200/80 dark:divide-slate-800">
                {config.demoPersonas.map((p) => (
                  <div key={p.email} className="flex items-center justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {p.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {ROLE_LABELS[p.role]} · {p.tenantName}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDemoLogin(p.email)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      Enter as role
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
