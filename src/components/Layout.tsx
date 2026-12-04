import { useState, type ReactNode } from 'react';
import {
  Activity,
  BookOpen,
  Bot,
  CheckSquare,
  CreditCard,
  Database,
  FileCode2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Server,
  Shield,
  ShieldAlert,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  type AuthUser,
  type DemoPersona,
  type NavSection,
  type Tenant,
} from '../lib/types';

interface NavItem {
  id: NavSection;
  label: string;
  group: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', group: 'Workspace', icon: LayoutDashboard },
  { id: 'agents', label: 'Agents & Workflows', group: 'Workspace', icon: Bot },
  { id: 'executions', label: 'Executions & Traces', group: 'Workspace', icon: Activity },
  { id: 'approvals', label: 'Approvals', group: 'Workspace', icon: CheckSquare },
  { id: 'prompts', label: 'Prompts & Releases', group: 'Governance', icon: GitBranch },
  { id: 'tools', label: 'Tools Registry', group: 'Governance', icon: Wrench },
  { id: 'knowledge', label: 'Knowledge Base', group: 'Governance', icon: Database },
  { id: 'providers', label: 'Provider Gateway', group: 'Operations', icon: Server },
  { id: 'billing', label: 'Usage & Billing', group: 'Operations', icon: CreditCard },
  { id: 'safety', label: 'Safety & Incidents', group: 'Operations', icon: ShieldAlert },
  { id: 'security', label: 'Security & Tenants', group: 'Platform', icon: Shield },
  { id: 'docs', label: 'API & Docker', group: 'Platform', icon: FileCode2 },
];

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Overview',
  agents: 'Agents & Workflows',
  prompts: 'Prompts & Releases',
  tools: 'Tools Registry',
  knowledge: 'Knowledge Base',
  executions: 'Executions & Traces',
  approvals: 'Approvals',
  providers: 'Provider Gateway',
  billing: 'Usage & Billing',
  security: 'Security & Tenants',
  safety: 'Safety & Incidents',
  docs: 'API & Docker',
};

interface LayoutProps {
  section: NavSection;
  onSelectSection: (s: NavSection) => void;
  user: AuthUser;
  tenant: Tenant | null;
  tenants: Tenant[];
  onSwitchTenant: (tenantId: string) => void;
  demoPersonas: DemoPersona[];
  onSwitchPersona: (email: string) => void;
  onLogout: () => void;
  pendingApprovalCount: number;
  dark: boolean;
  onToggleTheme: () => void;
  primaryAction?: ReactNode;
  children: ReactNode;
}

export function Layout({
  section,
  onSelectSection,
  user,
  tenant,
  tenants,
  onSwitchTenant,
  demoPersonas,
  onSwitchPersona,
  onLogout,
  pendingApprovalCount,
  dark,
  onToggleTheme,
  primaryAction,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const groups = ['Workspace', 'Governance', 'Operations', 'Platform'];

  const renderSidebarBody = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectSection('overview');
            setMobileOpen(false);
          }}
          className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
        >
          AgentSphere
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tenant context display / switcher (server enforces platform_admin only for cross-tenant switch) */}
      <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3 shrink-0">
        <label
          htmlFor="tenant-select"
          className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
        >
          Tenant workspace
        </label>
        {user.role === 'platform_admin' && tenants.length > 1 ? (
          <select
            id="tenant-select"
            value={tenant?.id ?? user.tenantId}
            onChange={(e) => onSwitchTenant(e.target.value)}
            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100"
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.plan})
              </option>
            ))}
          </select>
        ) : (
          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {tenant?.name ?? user.tenantId}
            <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
              · {tenant?.plan ?? 'active'}
            </span>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Primary navigation">
        {groups.map((group) => (
          <div key={group}>
            <p className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {group}
            </p>
            <ul className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSection(item.id);
                        setMobileOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors text-left ${
                        active
                          ? 'bg-blue-700/10 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="h-4 w-4 shrink-0 opacity-80" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.id === 'approvals' && pendingApprovalCount > 0 && (
                        <span className="font-mono text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                          {pendingApprovalCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Account & RBAC Persona Switcher */}
      <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shrink-0">
        {demoPersonas.length > 0 && (
          <div>
            <label
              htmlFor="persona-select"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Switch RBAC role
            </label>
            <select
              id="persona-select"
              value={user.email}
              onChange={(e) => {
                if (e.target.value && e.target.value !== user.email) {
                  onSwitchPersona(e.target.value);
                }
              }}
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-200"
            >
              {!demoPersonas.some((p) => p.email === user.email) && (
                <option value={user.email}>
                  {user.name} ({ROLE_LABELS[user.role]})
                </option>
              )}
              {demoPersonas.map((p) => (
                <option key={p.email} value={p.email}>
                  {p.name} — {ROLE_LABELS[p.role]} ({p.tenantName.split(' ')[0]})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
              {user.name}
            </p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {ROLE_LABELS[user.role]}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={dark ? 'Light mode' : 'Dark mode'}
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] sticky top-0 h-screen">
        {renderSidebarBody()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-950/50"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="h-full w-[268px] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 1-row Top Bar: Breadcrumb trail left, at most 1 primary action right */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xs px-4 sm:px-6 lg:px-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                {tenant?.name ?? 'Workspace'}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
                {SECTION_TITLES[section]}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {primaryAction ?? (
              <button
                type="button"
                onClick={() => onSelectSection('docs')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5" />
                API & Docker
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
