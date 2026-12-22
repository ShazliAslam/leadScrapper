import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, Power, Plus, Trash2, Workflow, RefreshCw, Radar, Clock } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  TableSkeleton,
  Textarea,
  Toggle,
} from '../components/ui';
import { SourceStatusBadge, StatusBadge } from '../components/badges';
import { formatDate, formatRelative, TIMEZONES } from '../lib/format';

export default function Automation() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/automation');
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<any | null>(null);

  useEffect(() => {
    if (data?.settings && !form) setForm(data.settings);
  }, [data, form]);

  const settings = data?.settings;
  const runs = data?.runs || [];
  const pending = data?.pending || {};
  const profiles = data?.profiles || [];
  const sources = data?.sources || [];

  const control = async (action: string, label: string) => {
    setBusy(action);
    try {
      const res = await apiSend('POST', '/api/automation', { action });
      toast.success(`${label} done`, res?.summary || res?.message);
      refresh(true);
    } catch (err: any) {
      toast.error(`${label} failed`, err.message);
    } finally {
      setBusy(null);
    }
  };

  const runStage = async () => {
    setBusy('tick');
    try {
      const res = await apiSend('POST', '/api/automation', { action: 'tick', force: true, trigger: 'manual' });
      toast[res.status === 'error' ? 'error' : 'success'](`${res.label || 'Pipeline'}: ${res.status}`, res.summary || res.message);
      refresh(true);
    } catch (err: any) {
      toast.error('Run failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!form) return;
    setBusy('save');
    try {
      const { id, user_id, created_at, updated_at, last_tick_at, last_daily_run_date, autonomous_activated_at, ...patch } = form;
      await apiSend('PUT', '/api/automation', { patch });
      toast.success('Automation settings saved');
      refresh(true);
    } catch (err: any) {
      toast.error('Save failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const deleteProfile = async (id: number) => {
    try {
      await apiSend('POST', '/api/discovery', { action: 'delete-profile', id });
      toast.success('Profile deleted');
      refresh(true);
    } catch (err: any) {
      toast.error('Delete failed', err.message);
    }
  };

  return (
    <div>
      <PageHeader
        title="Automation"
        description="A persistent, database-backed workflow: discovery → extraction → deduplication → validation → research → qualification → email generation → approval/send → follow-ups → reply tracking → daily report. Each stage writes a run record, so state survives restarts."
        actions={
          <>
            <Button variant="secondary" icon={<Play className="h-3.5 w-3.5" />} loading={busy === 'tick'} onClick={runStage}>
              Run next stage
            </Button>
            {settings?.paused ? (
              <Button variant="primary" icon={<Play className="h-3.5 w-3.5" />} loading={busy === 'resume'} onClick={() => control('resume', 'Resume')}>
                Resume
              </Button>
            ) : (
              <Button variant="secondary" icon={<Pause className="h-3.5 w-3.5" />} loading={busy === 'pause'} onClick={() => control('pause', 'Pause')}>
                Pause
              </Button>
            )}
            <Button
              variant={settings?.enabled ? 'danger' : 'primary'}
              icon={<Power className="h-3.5 w-3.5" />}
              loading={busy === 'enable' || busy === 'disable'}
              onClick={() => control(settings?.enabled ? 'disable' : 'enable', settings?.enabled ? 'Disable' : 'Enable')}
            >
              {settings?.enabled ? 'Turn off' : 'Turn on'}
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'New leads', value: pending.new_leads },
          { label: 'Unverified emails', value: pending.unverified_contacts },
          { label: 'Unscored', value: pending.unscored_leads },
          { label: 'Qualified', value: pending.qualified_leads },
          { label: 'Due follow-ups', value: pending.due_followups },
          { label: 'Queued emails', value: pending.queued_emails },
        ].map((item) => (
          <Card key={item.label} className="p-3.5">
            <p className="text-[11px] tracking-wide text-faint uppercase">{item.label}</p>
            <p className="mt-1 text-xl font-semibold text-ink tabular">{item.value ?? 0}</p>
          </Card>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel px-4 py-3">
        <Workflow className="h-4 w-4 text-accent-2" />
        <span className="text-xs text-muted">
          Status:{' '}
          <span className="text-ink">
            {settings?.enabled ? (settings?.paused ? 'paused' : 'active') : 'off'}
          </span>{' '}
          · last tick {settings?.last_tick_at ? formatRelative(settings.last_tick_at) : 'never'} · daily time {settings?.daily_time} ({settings?.timezone})
        </span>
        <Badge tone={settings?.approval_mode === 'autonomous' ? 'warning' : 'success'} className="ml-auto">
          {settings?.approval_mode === 'autonomous' ? 'Autonomous sending' : 'Human approval'}
        </Badge>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Discovery targets" description="Each profile defines industry, category, location, keywords, inclusion/exclusion criteria and a daily limit." action={<Button size="xs" variant="primary" icon={<Plus className="h-3 w-3" />} onClick={() => { setEditingProfile(null); setProfileOpen(true); }}>New profile</Button>} />
          <div className="divide-y divide-line">
            {profiles.map((p: any) => (
              <div key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-[13px] font-medium text-ink">{p.name}</p>
                    <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'enabled' : 'disabled'}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {[p.category || p.industry, p.city, p.state, p.country].filter(Boolean).join(' · ')} · limit {p.daily_limit}/day
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    Sources: {(p.sources || []).length ? p.sources.join(', ') : 'all enabled sources'} · last run {p.last_run_at ? formatRelative(p.last_run_at) : 'never'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="ghost" onClick={() => { setEditingProfile(p); setProfileOpen(true); }}>
                    Edit
                  </Button>
                  <Button size="xs" variant="danger" icon={<Trash2 className="h-3 w-3" />} onClick={() => deleteProfile(p.id)}>
                    Delete
                  </Button>
                </div>
              </div>
            ))}
            {!profiles.length && !loading && (
              <EmptyState
                icon={<Radar className="h-4 w-4" />}
                title="No discovery targets"
                description="Create a profile so the scheduler knows what to look for."
                action={<Button variant="primary" onClick={() => { setEditingProfile(null); setProfileOpen(true); }}>Create profile</Button>}
              />
            )}
          </div>
          <div className="border-t border-line px-4 py-3">
            <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Connector status</p>
            <div className="flex flex-wrap gap-2">
              {sources.map((s: any) => (
                <div key={s.slug} className="flex items-center gap-1.5 rounded-lg border border-line bg-[#0c0c10] px-2.5 py-1.5">
                  <span className="text-xs text-ink">{s.name}</span>
                  <SourceStatusBadge status={s.enabled ? s.last_status : 'disabled'} />
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Run log" description="Every stage execution, with its summary." action={<Button size="xs" variant="ghost" icon={<RefreshCw className="h-3 w-3" />} onClick={() => refresh(true)}>Refresh</Button>} />
          {loading && !data ? (
            <TableSkeleton rows={5} />
          ) : (
            <div className="max-h-[520px] divide-y divide-line overflow-y-auto">
              {runs.map((run: any) => (
                <div key={run.id} className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={run.status === 'success' ? 'completed' : run.status === 'failed' ? 'failed' : run.status} />
                    <span className="text-[13px] font-medium text-ink">{run.run_type.replace(/_/g, ' ')}</span>
                    <span className="ml-auto text-[11px] text-faint">{formatDate(run.started_at, true)}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{run.summary || '—'}</p>
                  <p className="mt-1 text-[11px] text-faint">
                    trigger: {run.trigger} · found {run.leads_found || 0} · generated {run.emails_generated || 0} · sent {run.emails_sent || 0}
                  </p>
                </div>
              ))}
              {!runs.length && <EmptyState icon={<Clock className="h-4 w-4" />} title="No runs yet" description="Enable automation or press “Run next stage”." />}
            </div>
          )}
        </Card>
      </div>

      {form && (
        <Card className="mt-4">
          <CardHeader
            title="Workflow configuration"
            description="Daily schedule, thresholds, generation, approval mode, intervals and limits."
            action={
              <Button variant="primary" loading={busy === 'save'} onClick={save}>
                Save settings
              </Button>
            }
          />
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Daily run time">
              <Input type="time" value={form.daily_time || ''} onChange={(e) => setForm({ ...form, daily_time: e.target.value })} />
            </Field>
            <Field label="Timezone">
              <Select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Max leads per day">
              <Input type="number" min={1} value={form.max_leads_per_day} onChange={(e) => setForm({ ...form, max_leads_per_day: Number(e.target.value) })} />
            </Field>
            <Field label="Daily send limit">
              <Input type="number" min={1} value={form.daily_send_limit} onChange={(e) => setForm({ ...form, daily_send_limit: Number(e.target.value) })} />
            </Field>
            <Field label="Qualification threshold (Warm)">
              <Input type="number" min={0} max={100} value={form.qualification_threshold} onChange={(e) => setForm({ ...form, qualification_threshold: Number(e.target.value) })} />
            </Field>
            <Field label="Hot threshold">
              <Input type="number" min={0} max={100} value={form.hot_threshold} onChange={(e) => setForm({ ...form, hot_threshold: Number(e.target.value) })} />
            </Field>
            <Field label="Interval between sends (s)">
              <Input type="number" min={0} value={form.send_interval_seconds} onChange={(e) => setForm({ ...form, send_interval_seconds: Number(e.target.value) })} />
            </Field>
            <Field label="Approval mode">
              <Select value={form.approval_mode} onChange={(e) => setForm({ ...form, approval_mode: e.target.value })}>
                <option value="approval">Human approval (default)</option>
                <option value="autonomous">Autonomous sending</option>
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-6 border-t border-line px-4 py-3">
            <Toggle checked={!!form.generate_emails} onChange={(v) => setForm({ ...form, generate_emails: v })} label="Generate emails for qualified leads" />
            <Toggle checked={!!form.followup_enabled} onChange={(v) => setForm({ ...form, followup_enabled: v })} label="Follow-up sequences" />
            <Toggle checked={!!form.reply_sync_enabled} onChange={(v) => setForm({ ...form, reply_sync_enabled: v })} label="Reply tracking" />
          </div>
          {form.approval_mode === 'autonomous' && (
            <div className="border-t border-line bg-amber-500/5 px-4 py-3 text-xs text-amber-300">
              Autonomous mode is explicitly activated: emails that pass every check are sent without a per-email review. Suppression, sending windows and daily limits still apply.
            </div>
          )}
        </Card>
      )}

      <div className="mt-4 rounded-xl border border-line bg-panel px-4 py-3 text-xs leading-relaxed text-muted">
        <p className="font-medium text-ink">Keeping the workflow running</p>
        <p className="mt-1">
          While this dashboard is open, a heartbeat advances one pipeline stage every 45 seconds. For unattended operation, point any cron
          service at <code className="font-mono text-ink">POST /api/automation {'{"action":"tick"}'}</code> with your session token, or call it from a
          Vercel Cron / GitHub Action. All state lives in the database, so nothing is lost when a function restarts.
        </p>
      </div>

      <ProfileModal
        open={profileOpen}
        profile={editingProfile}
        sources={sources}
        onClose={() => setProfileOpen(false)}
        onSaved={() => refresh(true)}
      />
    </div>
  );
}

function ProfileModal({ open, profile, sources, onClose, onSaved }: { open: boolean; profile: any | null; sources: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<any>({
    name: '',
    industry: '',
    category: '',
    keywords: '',
    country: 'United States',
    state: '',
    city: '',
    radius_km: 10,
    size: '',
    include_criteria: '',
    exclude_criteria: '',
    daily_limit: 20,
    sources: [] as string[],
    enabled: true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile) {
      setForm({
        name: profile.name || '',
        industry: profile.industry || '',
        category: profile.category || '',
        keywords: (profile.keywords || []).join(', '),
        country: profile.country || '',
        state: profile.state || '',
        city: profile.city || '',
        radius_km: profile.radius_km || 10,
        size: profile.size || '',
        include_criteria: (profile.include_criteria || []).join(', '),
        exclude_criteria: (profile.exclude_criteria || []).join(', '),
        daily_limit: profile.daily_limit || 20,
        sources: profile.sources || [],
        enabled: profile.enabled !== false,
      });
    } else {
      setForm({
        name: '',
        industry: '',
        category: '',
        keywords: '',
        country: 'United States',
        state: '',
        city: '',
        radius_km: 10,
        size: '',
        include_criteria: '',
        exclude_criteria: '',
        daily_limit: 20,
        sources: [],
        enabled: true,
      });
    }
  }, [profile, open]);

  const submit = async () => {
    setError(null);
    if (!form.name.trim()) return setError('A profile name is required.');
    if (!form.category && !form.industry && !form.keywords.trim()) return setError('Provide a category, industry or keyword.');
    if (!form.city && !form.state && !form.country) return setError('Provide at least one location field.');
    setBusy(true);
    try {
      await apiSend('POST', '/api/discovery', {
        action: profile ? 'update-profile' : 'create-profile',
        id: profile?.id,
        ...form,
        keywords: form.keywords.split(',').map((v: string) => v.trim()).filter(Boolean),
        include_criteria: form.include_criteria.split(',').map((v: string) => v.trim()).filter(Boolean),
        exclude_criteria: form.exclude_criteria.split(',').map((v: string) => v.trim()).filter(Boolean),
      });
      toast.success(profile ? 'Profile updated' : 'Profile created');
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleSource = (slug: string) => {
    setForm((f: any) => ({ ...f, sources: f.sources.includes(slug) ? f.sources.filter((s: string) => s !== slug) : [...f.sources, slug] }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={profile ? 'Edit discovery profile' : 'New discovery profile'}
      description="Define what genuine businesses to look for. Sources that are blocked will report their status instead of returning data."
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            {profile ? 'Save profile' : 'Create profile'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Profile name" required>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Austin plumbers" />
        </Field>
        <Field label="Category" hint="Used as the search term.">
          <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="plumber" />
        </Field>
        <Field label="Industry">
          <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} placeholder="Home services" />
        </Field>
        <Field label="Keywords" hint="Comma separated.">
          <Input value={form.keywords} onChange={(e) => setForm({ ...form, keywords: e.target.value })} placeholder="plumber, drain cleaning" />
        </Field>
        <Field label="Country">
          <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
        </Field>
        <Field label="State / region">
          <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="TX" />
        </Field>
        <Field label="City">
          <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Austin" />
        </Field>
        <Field label="Search radius (km)" hint="OpenStreetMap only.">
          <Input type="number" min={1} max={50} value={form.radius_km} onChange={(e) => setForm({ ...form, radius_km: Number(e.target.value) })} />
        </Field>
        <Field label="Company size">
          <Select value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })}>
            <option value="">Any size</option>
            {['1-10', '11-50', '51-200', '201-500', '500+'].map((s) => (
              <option key={s} value={s}>
                {s} employees
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Daily limit" hint="New leads per day for this profile.">
          <Input type="number" min={1} value={form.daily_limit} onChange={(e) => setForm({ ...form, daily_limit: Number(e.target.value) })} />
        </Field>
        <Field label="Inclusion criteria" hint="Comma separated; a lead must match at least one.">
          <Input value={form.include_criteria} onChange={(e) => setForm({ ...form, include_criteria: e.target.value })} placeholder="residential, emergency" />
        </Field>
        <Field label="Exclusion criteria" hint="Comma separated; matches are dropped.">
          <Input value={form.exclude_criteria} onChange={(e) => setForm({ ...form, exclude_criteria: e.target.value })} placeholder="wholesale, franchise" />
        </Field>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-medium text-muted">Sources (leave empty to use every enabled source)</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {sources.map((s: any) => (
            <label key={s.slug} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line bg-[#0c0c10] p-2.5">
              <input
                type="checkbox"
                checked={form.sources.includes(s.slug)}
                onChange={() => toggleSource(s.slug)}
                className="mt-0.5 h-3.5 w-3.5 accent-[#7c5cff]"
              />
              <span className="min-w-0">
                <span className="block text-[13px] text-ink">{s.name}</span>
                <span className="block text-[11px] text-faint">
                  {s.requires_key ? 'requires an API key' : s.enabled ? 'enabled' : 'disabled by default'} · {s.last_status || 'not tested'}
                </span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="mt-4">
        <Field label="Notes">
          <Textarea value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional context for this target" />
        </Field>
      </div>

      <div className="mt-3">
        <Toggle checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} label="Profile enabled for scheduled discovery" />
      </div>

      {error && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
      <p className="mt-3 text-[11px] text-faint">
        Need help? <Link to="/integrations" className="text-accent-2 hover:underline">Configure source API keys</Link> for Google Places, Yelp and Foursquare.
      </p>
    </Modal>
  );
}