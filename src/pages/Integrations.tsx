import { useEffect, useState } from 'react';
import { Plug, Mail, Sparkles, KeyRound, Ban, Check, Trash2, Send, ShieldCheck, RefreshCw } from 'lucide-react';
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
  Tabs,
  Toggle,
} from '../components/ui';
import { SourceStatusBadge } from '../components/badges';
import { formatDate, TIMEZONES } from '../lib/format';

export default function Integrations() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/integrations');
  const [tab, setTab] = useState('accounts');
  const [busy, setBusy] = useState<string | null>(null);
  const [accountModal, setAccountModal] = useState(false);
  const [editingAccount, setEditingAccount] = useState<any | null>(null);
  const [aiForm, setAiForm] = useState({ provider: 'gemini', model: 'gemini-2.5-flash', apiKey: '', base_url: '' });
  const [googleForm, setGoogleForm] = useState({ client_id: '', client_secret: '' });
  const [suppressEmail, setSuppressEmail] = useState('');

  const accounts = data?.accounts || [];
  const integrations = data?.integrations || [];
  const sources = data?.sources || [];
  const suppression = data?.suppression || [];
  const aiIntegration = integrations.find((i: any) => i.kind === 'ai');
  const googleIntegration = integrations.find((i: any) => i.kind === 'google_oauth');

  useEffect(() => {
    if (aiIntegration) setAiForm((f) => ({ ...f, provider: aiIntegration.provider, model: aiIntegration.model, base_url: aiIntegration.base_url || '' }));
    if (googleIntegration) setGoogleForm((g) => ({ ...g, client_id: googleIntegration.client_id || '' }));
  }, [aiIntegration, googleIntegration]);

  // Handle the Gmail OAuth redirect (?code=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code) return;
    (async () => {
      try {
        const res = await apiSend('POST', '/api/integrations', { action: 'oauth-callback', code, origin: window.location.origin });
        toast.success('Gmail connected', `${res.account?.from_email} is ready to send.`);
        window.history.replaceState({}, '', window.location.pathname);
        refresh(true);
        setTab('accounts');
      } catch (err: any) {
        toast.error('Gmail connection failed', err.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (label: string, body: Record<string, unknown>, okMsg?: string) => {
    setBusy(label);
    try {
      const res = await apiSend('POST', '/api/integrations', body);
      toast.success(okMsg || `${label} complete`, res?.message || res?.model || res?.to || undefined);
      refresh(true);
      return res;
    } catch (err: any) {
      toast.error(`${label} failed`, err.message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const connectGmail = async () => {
    try {
      const res = await apiSend('POST', '/api/integrations', { action: 'oauth-url', origin: window.location.origin });
      window.location.href = res.url;
    } catch (err: any) {
      toast.error('Cannot start Gmail OAuth', err.message);
    }
  };

  return (
    <div>
      <PageHeader
        title="Integrations"
        description="Sender accounts, AI providers, discovery API keys and the suppression list. Every credential is encrypted at rest and never returned to the browser."
        actions={
          <Button variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => refresh(true)}>
            Refresh
          </Button>
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'accounts', label: 'Sender accounts', count: accounts.length },
          { id: 'ai', label: 'AI provider' },
          { id: 'gmail', label: 'Gmail OAuth' },
          { id: 'sources', label: 'Discovery keys' },
          { id: 'suppression', label: 'Suppression', count: suppression.length },
        ]}
      />

      <div className="mt-4">
        {error && <ErrorState message={error} onRetry={() => refresh()} />}

        {tab === 'accounts' && (
          <div className="space-y-4">
            <Card>
              <CardHeader
                title="Sender accounts"
                description="SMTP accounts and Gmail OAuth accounts. The default account is used when a campaign has none."
                icon={<Mail className="h-4 w-4" />}
                action={
                  <Button size="xs" variant="primary" onClick={() => { setEditingAccount(null); setAccountModal(true); }}>
                    Add SMTP account
                  </Button>
                }
              />
              <div className="divide-y divide-line">
                {accounts.map((a: any) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[13px] font-medium text-ink">{a.from_email}</p>
                        <Badge tone="neutral">{a.type}</Badge>
                        {a.is_default && <Badge tone="accent">default</Badge>}
                        {!a.active && <Badge tone="danger">inactive</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {a.from_name} · window {a.window_start}–{a.window_end} {a.timezone} · {a.sent_today}/{a.daily_limit} sent today
                      </p>
                      {a.last_error && <p className="mt-1 text-xs text-rose-300">{a.last_error}</p>}
                      {a.last_synced_at && <p className="mt-0.5 text-[11px] text-faint">Inbox synced {formatDate(a.last_synced_at, true)}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {a.type === 'smtp' && (
                        <Button size="xs" loading={busy === `smtp-${a.id}`} onClick={() => run(`smtp-${a.id}`, { action: 'test-smtp', id: a.id }, 'SMTP verified')}>
                          Verify SMTP
                        </Button>
                      )}
                      <Button size="xs" icon={<Send className="h-3 w-3" />} loading={busy === `send-${a.id}`} onClick={() => run(`send-${a.id}`, { action: 'send-test', id: a.id }, 'Test email sent')}>
                        Send test
                      </Button>
                      <Button size="xs" loading={busy === `imap-${a.id}`} onClick={() => run(`imap-${a.id}`, { action: 'test-imap', id: a.id }, 'Inbox reachable')}>
                        Check inbox
                      </Button>
                      {!a.is_default && (
                        <Button size="xs" variant="ghost" onClick={() => run(`default-${a.id}`, { action: 'set-default', id: a.id }, 'Default account updated')}>
                          Make default
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => { setEditingAccount(a); setAccountModal(true); }}>
                        Edit
                      </Button>
                      <Button size="xs" variant="danger" icon={<Trash2 className="h-3 w-3" />} onClick={() => run(`del-${a.id}`, { action: 'delete-account', id: a.id }, 'Account removed')}>
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
                {!accounts.length && !loading && (
                  <EmptyState
                    icon={<Mail className="h-4 w-4" />}
                    title="No sender account"
                    description="Add an SMTP account (for example a Gmail app password or your own mail server) or connect Gmail with OAuth2. Nothing can be sent until a real account is configured."
                    action={<Button variant="primary" onClick={() => { setEditingAccount(null); setAccountModal(true); }}>Add SMTP account</Button>}
                  />
                )}
              </div>
            </Card>

            <Card className="p-4">
              <p className="flex items-center gap-2 text-xs font-medium text-ink">
                <ShieldCheck className="h-4 w-4 text-emerald-400" /> Sending policy
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Every email is sent as plain text with sender identification and a one-line opt-out, a <code className="font-mono">List-Unsubscribe</code> header, no tracking pixels, and suppression checks on every send. Recipients who reply “unsubscribe”, bounce, or are added to the suppression list are never contacted again.
              </p>
            </Card>
          </div>
        )}

        {tab === 'ai' && (
          <Card className="max-w-2xl">
            <CardHeader title="AI provider" description="Gemini or OpenRouter, with a configurable model. Used for qualification and email generation." icon={<Sparkles className="h-4 w-4" />} />
            <div className="space-y-3 p-4">
              <Field label="Provider">
                <Select value={aiForm.provider} onChange={(e) => setAiForm({ ...aiForm, provider: e.target.value })}>
                  <option value="gemini">Google Gemini</option>
                  <option value="openrouter">OpenRouter</option>
                </Select>
              </Field>
              <Field label="Model" hint={aiForm.provider === 'gemini' ? 'e.g. gemini-2.5-flash, gemini-2.5-pro' : 'e.g. openai/gpt-4o-mini, anthropic/claude-3.5-sonnet'}>
                <Input value={aiForm.model} onChange={(e) => setAiForm({ ...aiForm, model: e.target.value })} className="font-mono" />
              </Field>
              <Field label="API key" hint={aiIntegration?.has_api_key ? `Stored key: ${aiIntegration.api_key_masked}. Leave blank to keep it.` : 'Encrypted with AES-256-GCM before it is stored.'}>
                <Input type="password" value={aiForm.apiKey} onChange={(e) => setAiForm({ ...aiForm, apiKey: e.target.value })} placeholder="••••••••••••" />
              </Field>
              <Field label="Base URL (optional)">
                <Input value={aiForm.base_url} onChange={(e) => setAiForm({ ...aiForm, base_url: e.target.value })} placeholder={aiForm.provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://openrouter.ai/api/v1'} />
              </Field>
              <div className="flex items-center gap-2">
                <Button variant="primary" loading={busy === 'save-ai'} onClick={() => run('save-ai', { action: 'save-ai', ...aiForm }, 'AI provider saved')}>
                  Save provider
                </Button>
                <Button loading={busy === 'test-ai'} onClick={() => run('test-ai', { action: 'test-ai' }, 'AI connectivity verified')}>
                  Test connection
                </Button>
                {aiIntegration?.last_error && <span className="text-xs text-rose-300">{aiIntegration.last_error}</span>}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Without a provider, LeadPilot uses its transparent rule-based scorer and template email engine. Nothing is simulated and no data is invented.
              </p>
            </div>
          </Card>
        )}

        {tab === 'gmail' && (
          <Card className="max-w-2xl">
            <CardHeader title="Gmail OAuth2" description="Send through the Gmail API and read replies with the Gmail API." icon={<Plug className="h-4 w-4" />} />
            <div className="space-y-3 p-4">
              <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-muted">
                <li>Create an OAuth client in Google Cloud Console (type: Web application).</li>
                <li>
                  Add this redirect URI: <code className="font-mono text-ink">{window.location.origin}/integrations</code>
                </li>
                <li>Enable the Gmail API and paste the client ID and secret below.</li>
              </ol>
              <Field label="Client ID">
                <Input value={googleForm.client_id} onChange={(e) => setGoogleForm({ ...googleForm, client_id: e.target.value })} placeholder="1234567890-abc.apps.googleusercontent.com" />
              </Field>
              <Field label="Client secret" hint={googleIntegration?.has_client_secret ? 'A secret is stored. Leave blank to keep it.' : undefined}>
                <Input type="password" value={googleForm.client_secret} onChange={(e) => setGoogleForm({ ...googleForm, client_secret: e.target.value })} placeholder="••••••••••••" />
              </Field>
              <div className="flex items-center gap-2">
                <Button variant="secondary" loading={busy === 'save-google'} onClick={() => run('save-google', { action: 'save-google-oauth', ...googleForm }, 'Google OAuth client saved')}>
                  Save client
                </Button>
                <Button variant="primary" loading={busy === 'connect'} onClick={connectGmail}>
                  Connect Gmail account
                </Button>
              </div>
              <p className="text-xs text-faint">Scopes requested: gmail.send, gmail.readonly, userinfo.email.</p>
            </div>
          </Card>
        )}

        {tab === 'sources' && (
          <div className="space-y-3">
            {sources.map((s: any) => (
              <SourceKeyRow key={s.slug} source={s} onSaved={() => refresh(true)} />
            ))}
          </div>
        )}

        {tab === 'suppression' && (
          <Card className="max-w-3xl">
            <CardHeader title="Suppression list" description="Addresses that must never be contacted again. Unsubscribes and hard bounces are added automatically." icon={<Ban className="h-4 w-4" />} />
            <div className="flex items-end gap-2 border-b border-line p-4">
              <div className="flex-1">
                <Field label="Add an address">
                  <Input value={suppressEmail} onChange={(e) => setSuppressEmail(e.target.value)} placeholder="someone@example.com" />
                </Field>
              </div>
              <Button
                variant="primary"
                disabled={!suppressEmail.trim()}
                loading={busy === 'suppress'}
                onClick={async () => {
                  const res = await run('suppress', { action: 'add-suppression', email: suppressEmail, reason: 'manual' }, 'Address suppressed');
                  if (res) setSuppressEmail('');
                }}
              >
                Suppress
              </Button>
            </div>
            <div className="divide-y divide-line">
              {suppression.map((row: any) => (
                <div key={row.id} className="flex items-center justify-between px-4 py-2.5">
                  <div>
                    <p className="text-[13px] text-ink">{row.email}</p>
                    <p className="text-[11px] text-faint">
                      {row.reason} · {row.source} · {formatDate(row.created_at, true)}
                    </p>
                  </div>
                  <Button size="xs" variant="ghost" icon={<Trash2 className="h-3 w-3" />} onClick={() => run(`unsup-${row.id}`, { action: 'remove-suppression', id: row.id }, 'Removed from suppression')}>
                    Remove
                  </Button>
                </div>
              ))}
              {!suppression.length && <EmptyState title="Suppression list is empty" description="Unsubscribes and bounces are added here automatically." />}
            </div>
          </Card>
        )}
      </div>

      <AccountModal open={accountModal} account={editingAccount} onClose={() => setAccountModal(false)} onSaved={() => refresh(true)} />
    </div>
  );
}

function SourceKeyRow({ source, onSaved }: { source: any; onSaved: () => void }) {
  const toast = useToast();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<any | null>(null);

  const save = async (clear = false) => {
    setBusy(true);
    try {
      await apiSend('POST', '/api/discovery', { action: 'save-key', sourceSlug: source.slug, apiKey: key, clear });
      toast.success(clear ? 'Key removed' : 'API key saved', source.name);
      setKey('');
      onSaved();
    } catch (err: any) {
      toast.error('Could not save key', err.message);
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const res = await apiSend('POST', '/api/discovery', { action: 'test', sourceSlug: source.slug });
      setTestResult(res);
    } catch (err: any) {
      toast.error('Test failed', err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    setBusy(true);
    try {
      await apiSend('POST', '/api/discovery', { action: 'toggle', sourceSlug: source.slug, enabled: !source.enabled });
      onSaved();
    } catch (err: any) {
      toast.error('Could not update source', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-medium text-ink">{source.name}</p>
            <Badge tone="neutral">{source.kind}</Badge>
            <SourceStatusBadge status={source.enabled ? source.last_status : 'disabled'} />
            {source.has_key && <Badge tone="success">key stored</Badge>}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">{source.notes || source.last_message}</p>
          {source.docs_url && (
            <a href={source.docs_url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] text-accent-2 hover:underline">
              Provider documentation
            </a>
          )}
        </div>
        <Toggle checked={!!source.enabled} onChange={toggle} label={source.enabled ? 'Enabled' : 'Disabled'} />
      </div>

      {source.requires_key && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[240px] flex-1">
            <Field label={source.key_label || 'API key'}>
              <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={source.has_key ? '•••••••••••• (stored)' : 'Paste the provider key'} />
            </Field>
          </div>
          <Button variant="primary" loading={busy} disabled={!key.trim()} onClick={() => save(false)} icon={<KeyRound className="h-3.5 w-3.5" />}>
            Save key
          </Button>
          {source.has_key && (
            <Button variant="ghost" loading={busy} onClick={() => save(true)}>
              Clear
            </Button>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="xs" loading={busy} onClick={test}>
          Test connector live
        </Button>
        {testResult && (
          <span className="text-xs text-muted">
            <SourceStatusBadge status={testResult.status} /> {testResult.message}
          </span>
        )}
      </div>

      {testResult?.leadPreview?.length > 0 && (
        <div className="mt-3 rounded-lg border border-line bg-[#0c0c10] p-3">
          <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Preview (not saved)</p>
          <div className="space-y-1.5">
            {testResult.leadPreview.map((lead: any, i: number) => (
              <div key={i} className="text-xs">
                <span className="text-ink">{lead.company_name}</span>
                {lead.website && <span className="text-faint"> · {lead.website}</span>}
                {lead.phone && <span className="text-faint"> · {lead.phone}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function AccountModal({ open, account, onClose, onSaved }: { open: boolean; account: any | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<any>({
    name: '',
    from_name: '',
    from_email: '',
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587,
    smtp_secure: false,
    username: '',
    password: '',
    imap_host: 'imap.gmail.com',
    imap_port: 993,
    imap_username: '',
    imap_password: '',
    daily_limit: 25,
    window_start: '09:00',
    window_end: '17:00',
    timezone: 'America/New_York',
    min_interval_seconds: 180,
    active: true,
    is_default: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (account) {
      setForm({
        ...form,
        ...account,
        password: '',
        imap_password: '',
        name: account.name || '',
        from_name: account.from_name || '',
        from_email: account.from_email || '',
        username: account.username || '',
        imap_username: account.imap_username || '',
        smtp_host: account.smtp_host || '',
        smtp_port: account.smtp_port || 587,
        imap_host: account.imap_host || '',
        imap_port: account.imap_port || 993,
      });
    } else {
      setForm({
        name: '',
        from_name: '',
        from_email: '',
        smtp_host: 'smtp.gmail.com',
        smtp_port: 587,
        smtp_secure: false,
        username: '',
        password: '',
        imap_host: 'imap.gmail.com',
        imap_port: 993,
        imap_username: '',
        imap_password: '',
        daily_limit: 25,
        window_start: '09:00',
        window_end: '17:00',
        timezone: 'America/New_York',
        min_interval_seconds: 180,
        active: true,
        is_default: false,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, open]);

  const submit = async () => {
    setError(null);
    if (!form.from_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.from_email)) return setError('A valid sender email address is required.');
    if (!form.smtp_host) return setError('An SMTP host is required.');
    if (!account && !form.password) return setError('An SMTP password (or app password) is required.');
    setBusy(true);
    try {
      await apiSend('POST', '/api/integrations', { action: 'save-account', ...form, type: 'smtp', id: account?.id });
      toast.success(account ? 'Account updated' : 'Account added', form.from_email);
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={account ? 'Edit sender account' : 'Add SMTP sender account'}
      description="Credentials are encrypted with AES-256-GCM before storage and are never returned to the browser."
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} icon={<Check className="h-3.5 w-3.5" />}>
            {account ? 'Save changes' : 'Add account'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Display name">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Shazli Aslam" />
        </Field>
        <Field label="From name" required>
          <Input value={form.from_name} onChange={(e) => setForm({ ...form, from_name: e.target.value })} placeholder="Shazli Aslam" />
        </Field>
        <Field label="From email" required>
          <Input value={form.from_email} onChange={(e) => setForm({ ...form, from_email: e.target.value })} placeholder="you@yourdomain.com" />
        </Field>
        <Field label="SMTP host" required>
          <Input value={form.smtp_host} onChange={(e) => setForm({ ...form, smtp_host: e.target.value })} />
        </Field>
        <Field label="SMTP port">
          <Input type="number" value={form.smtp_port} onChange={(e) => setForm({ ...form, smtp_port: Number(e.target.value) })} />
        </Field>
        <Field label="Username">
          <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="defaults to from email" />
        </Field>
        <Field label="SMTP password" hint={account ? 'Leave blank to keep the stored password.' : 'For Gmail use an app password.'}>
          <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <Field label="IMAP host" hint="For reply detection.">
          <Input value={form.imap_host} onChange={(e) => setForm({ ...form, imap_host: e.target.value })} />
        </Field>
        <Field label="IMAP port">
          <Input type="number" value={form.imap_port} onChange={(e) => setForm({ ...form, imap_port: Number(e.target.value) })} />
        </Field>
        <Field label="IMAP username">
          <Input value={form.imap_username} onChange={(e) => setForm({ ...form, imap_username: e.target.value })} placeholder="defaults to SMTP username" />
        </Field>
        <Field label="IMAP password" hint="Leave blank to reuse the SMTP password.">
          <Input type="password" value={form.imap_password} onChange={(e) => setForm({ ...form, imap_password: e.target.value })} />
        </Field>
        <Field label="Daily limit">
          <Input type="number" min={1} value={form.daily_limit} onChange={(e) => setForm({ ...form, daily_limit: Number(e.target.value) })} />
        </Field>
        <Field label="Window start">
          <Input type="time" value={form.window_start} onChange={(e) => setForm({ ...form, window_start: e.target.value })} />
        </Field>
        <Field label="Window end">
          <Input type="time" value={form.window_end} onChange={(e) => setForm({ ...form, window_end: e.target.value })} />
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
        <Field label="Min interval between sends (s)">
          <Input type="number" min={0} value={form.min_interval_seconds} onChange={(e) => setForm({ ...form, min_interval_seconds: Number(e.target.value) })} />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-6">
        <Toggle checked={!!form.smtp_secure} onChange={(v) => setForm({ ...form, smtp_secure: v })} label="Use implicit TLS (port 465)" />
        <Toggle checked={!!form.active} onChange={(v) => setForm({ ...form, active: v })} label="Account active" />
        <Toggle checked={!!form.is_default} onChange={(v) => setForm({ ...form, is_default: v })} label="Default sender" />
      </div>
      {error && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
    </Modal>
  );
}