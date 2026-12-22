import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Globe,
  Sparkles,
  Send,
  MailCheck,
  Repeat,
  Inbox,
  BarChart3,
  Workflow,
  Plug,
  Settings,
  Menu,
  X,
  LogOut,
  Activity,
  Pause,
  Play,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiSend } from '../lib/api';
import { Badge, Button } from './ui';

const NAV = [
  {
    group: 'Workspace',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/leads', label: 'All Leads', icon: Users },
      { to: '/research', label: 'Research', icon: Globe },
      { to: '/qualification', label: 'AI Qualification', icon: Sparkles },
    ],
  },
  {
    group: 'Outreach',
    items: [
      { to: '/campaigns', label: 'Campaigns', icon: Send },
      { to: '/approvals', label: 'Email Approvals', icon: MailCheck },
      { to: '/follow-ups', label: 'Follow-ups', icon: Repeat },
      { to: '/inbox', label: 'Replies / Inbox', icon: Inbox },
    ],
  },
  {
    group: 'System',
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/automation', label: 'Automation', icon: Workflow },
      { to: '/integrations', label: 'Integrations', icon: Plug },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

function AutomationHeartbeat() {
  const [state, setState] = useState<{ status: string; label?: string; summary?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const tick = async (force = false) => {
    setBusy(true);
    try {
      const res = await apiSend('POST', '/api/automation', { action: 'tick', trigger: force ? 'manual' : 'heartbeat', force });
      setState(res);
      if (force) setTimeout(() => tick(false), 1500);
    } catch {
      setState({ status: 'error', summary: 'Heartbeat failed' });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (cancelled) return;
      try {
        const res = await apiSend('POST', '/api/automation', { action: 'tick', trigger: 'heartbeat' });
        if (!cancelled) setState(res);
      } catch {
        /* silent - the automation page surfaces errors */
      }
      if (!cancelled) timer = setTimeout(loop, 45000);
    };
    loop();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const tone = state?.status === 'ok' ? 'success' : state?.status === 'paused' || state?.status === 'disabled' ? 'neutral' : state?.status === 'error' ? 'danger' : 'info';

  return (
    <div className="hidden items-center gap-2 lg:flex">
      <Link to="/automation" className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs transition hover:border-line-2">
        <Activity className={`h-3.5 w-3.5 ${state?.status === 'ok' ? 'text-emerald-400' : 'text-faint'}`} />
        <span className="text-muted">
          {state?.status === 'ok' ? `Ran ${state.label}` : state?.status === 'paused' ? 'Automation paused' : state?.status === 'disabled' ? 'Automation off' : state?.status === 'idle' ? 'Pipeline idle' : 'Checking…'}
        </span>
        <Badge tone={tone as any} dot>
          {state?.status || '…'}
        </Badge>
      </Link>
      <Button size="xs" variant="ghost" loading={busy} onClick={() => tick(true)} title="Run the next pipeline stage now">
        <Play className="h-3 w-3" />
        Run stage
      </Button>
    </div>
  );
}

function breadcrumb(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  if (!segments.length) return 'Overview';
  if (segments[0] === 'leads' && segments.length > 1) return 'Leads / Detail';
  return segments[segments.length - 1].replace(/-/g, ' ');
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#8b5cf6] to-[#4f46e5] text-[13px] font-bold text-white shadow-[0_6px_20px_-8px_rgba(124,92,255,0.9)]">
          LP
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold tracking-tight text-ink">AI LeadPilot</p>
          <p className="truncate text-[11px] text-faint">Shazli Aslam</p>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3">
        {NAV.map((group) => (
          <div key={group.group}>
            <p className="mb-1.5 px-2 text-[10px] font-semibold tracking-wider text-faint uppercase">{group.group}</p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                        isActive ? 'bg-white/[0.06] font-medium text-ink' : 'text-muted hover:bg-white/[0.03] hover:text-ink'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-accent-2' : 'text-faint group-hover:text-muted'}`} />
                        <span className="truncate">{item.label}</span>
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-panel-2 text-xs font-semibold text-muted">
            {(user?.email || 'U').slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-ink">
              {user?.user_metadata?.full_name ? String(user.user_metadata.full_name) : user?.email}
            </p>
            <p className="truncate text-[11px] text-faint">{user?.email}</p>
          </div>
          <button
            onClick={signOut}
            className="rounded-md p-1.5 text-faint transition hover:bg-white/5 hover:text-ink"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-bg">
      <aside className="hidden w-60 shrink-0 border-r border-line bg-[#0b0b0e] lg:block">
        <div className="sticky top-0 h-screen">{sidebar}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-64 border-r border-line bg-[#0b0b0e]">{sidebar}</div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur-md sm:px-6">
          <button className="rounded-md p-1.5 text-muted hover:bg-white/5 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <div className="flex items-center gap-2 text-xs text-faint">
            <span className="hidden sm:inline">Workspace</span>
            <span className="hidden sm:inline">/</span>
            <span className="font-medium text-ink capitalize">{breadcrumb(location.pathname)}</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <AutomationHeartbeat />
            <Link to="/automation" className="lg:hidden">
              <Badge tone="neutral">
                <Pause className="mr-1 h-3 w-3" />
                Automation
              </Badge>
            </Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}