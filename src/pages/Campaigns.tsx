import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Send, Users, Pause, Play, Trash2, ShieldAlert, Settings2 } from 'lucide-react';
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
import { StatusBadge, TierBadge } from '../components/badges';
import { formatDate, TIMEZONES } from '../lib/format';

export default function Campaigns() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/campaigns');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const campaigns = data?.campaigns || [];
  const accounts = data?.accounts || [];
  const active = campaigns.find((c: any) => c.id === selectedId) || null;
  const { data: detail, refresh: refreshDetail } = useApi<any>(active ? '/api/campaigns' : null, { id: active?.id });

  const update = async (id: string, patch: Record<string, unknown>, label: string) => {
    setBusy(label);
    try {
      await apiSend('PUT', '/api/campaigns', { id, patch });
      toast.success(`${label} saved`);
      refresh(true);
      refreshDetail(true);
    } catch (err: any) {
      toast.error('Update failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    setBusy('delete');
    try {
      await apiSend('DELETE', '/api/campaigns', { id });
      toast.success('Campaign deleted');
      setSelectedId(null);
      refresh(true);
    } catch (err: any) {
      toast.error('Delete failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Campaigns"
        description="Group leads, choose a sender account, and control sending windows, daily limits, follow-up days and approval mode."
        actions={
          <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setCreateOpen(true)}>
            New campaign
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <Card className="h-fit">
          <CardHeader title="Your campaigns" description={`${campaigns.length} total`} />
          {loading && !data ? (
            <TableSkeleton rows={4} />
          ) : campaigns.length ? (
            <div className="divide-y divide-line">
              {campaigns.map((c: any) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`block w-full px-4 py-3 text-left transition ${selectedId === c.id ? 'bg-accent/8' : 'hover:bg-white/[0.02]'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] font-medium text-ink">{c.name}</p>
                    <StatusBadge status={c.status} />
                  </div>
                  <p className="mt-1 text-[11px] text-faint">
                    {c.stats.leads} leads · {c.stats.sent} sent · {c.stats.replies} replies
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState icon={<Send className="h-4 w-4" />} title="No campaigns" description="Create one to attach leads and control sending." />
          )}
        </Card>

        <div>
          {active ? (
            <div className="space-y-4">
              <Card>
                <CardHeader
                  title={active.name}
                  description={active.description || 'No description'}
                  action={
                    <div className="flex items-center gap-1.5">
                      {active.status === 'active' ? (
                        <Button size="xs" icon={<Pause className="h-3 w-3" />} loading={busy === 'pause'} onClick={() => update(active.id, { status: 'paused' }, 'pause')}>
                          Pause
                        </Button>
                      ) : (
                        <Button size="xs" variant="primary" icon={<Play className="h-3 w-3" />} loading={busy === 'activate'} onClick={() => update(active.id, { status: 'active' }, 'activate')}>
                          Activate
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => update(active.id, { status: 'cancelled' }, 'cancel')}>
                        Cancel
                      </Button>
                      <Button size="xs" variant="danger" icon={<Trash2 className="h-3 w-3" />} loading={busy === 'delete'} onClick={() => remove(active.id)}>
                        Delete
                      </Button>
                    </div>
                  }
                />
                <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
                  {[
                    { label: 'Leads', value: active.stats.leads },
                    { label: 'Sent', value: active.stats.sent },
                    { label: 'Replies', value: active.stats.replies },
                    { label: 'Interested', value: active.stats.interested },
                  ].map((item) => (
                    <div key={item.label} className="bg-panel px-4 py-3">
                      <p className="text-[11px] tracking-wide text-faint uppercase">{item.label}</p>
                      <p className="mt-1 text-lg font-semibold text-ink tabular">{item.value}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <CardHeader title="Sending configuration" icon={<Settings2 className="h-4 w-4" />} description="Changes apply to every queued email in this campaign." />
                <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Sender account">
                    <Select value={active.sender_account_id || ''} onChange={(e) => update(active.id, { sender_account_id: e.target.value || null }, 'sender')}>
                      <option value="">Default account</option>
                      {accounts.map((a: any) => (
                        <option key={a.id} value={a.id}>
                          {a.from_email} ({a.type})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Daily limit">
                    <Input type="number" min={1} defaultValue={active.daily_limit} onBlur={(e) => update(active.id, { daily_limit: Number(e.target.value) }, 'daily limit')} />
                  </Field>
                  <Field label="Interval between sends (s)">
                    <Input type="number" min={0} defaultValue={active.interval_seconds} onBlur={(e) => update(active.id, { interval_seconds: Number(e.target.value) }, 'interval')} />
                  </Field>
                  <Field label="Window start">
                    <Input type="time" defaultValue={active.window_start} onBlur={(e) => update(active.id, { window_start: e.target.value }, 'window')} />
                  </Field>
                  <Field label="Window end">
                    <Input type="time" defaultValue={active.window_end} onBlur={(e) => update(active.id, { window_end: e.target.value }, 'window')} />
                  </Field>
                  <Field label="Timezone">
                    <Select value={active.timezone} onChange={(e) => update(active.id, { timezone: e.target.value }, 'timezone')}>
                      {TIMEZONES.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Follow-up days" hint="Comma separated day offsets from the first email.">
                    <Input
                      defaultValue={(active.followup_days || []).join(', ')}
                      onBlur={(e) =>
                        update(
                          active.id,
                          { followup_days: e.target.value.split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v >= 0) },
                          'follow-up days'
                        )
                      }
                    />
                  </Field>
                  <Field label="Service offer">
                    <Input defaultValue={active.service_offer || ''} onBlur={(e) => update(active.id, { service_offer: e.target.value }, 'service offer')} placeholder="What you are offering" />
                  </Field>
                </div>
                <div className="flex flex-wrap items-center gap-6 border-t border-line px-4 py-3">
                  <Toggle checked={active.approval_required !== false} onChange={(v) => update(active.id, { approval_required: v }, 'approval')} label="Require human approval" />
                  <Toggle checked={!!active.autonomous} onChange={(v) => update(active.id, { autonomous: v }, 'autonomous mode')} label="Autonomous sending" />
                  {active.autonomous && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" /> Autonomous mode sends approved emails without a per-email review.
                    </span>
                  )}
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Campaign leads"
                  description="Attach leads from the All Leads page with the bulk action."
                  icon={<Users className="h-4 w-4" />}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line bg-[#0c0c10] text-[11px] tracking-wide text-faint uppercase">
                        <th className="px-4 py-2.5">Company</th>
                        <th className="px-3 py-2.5">Contact</th>
                        <th className="px-3 py-2.5">Score</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Last sent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(detail?.leads || []).map((row: any) => (
                        <tr key={row.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-2.5">
                            <Link to={`/leads/${row.lead_id}`} className="text-ink hover:text-accent-2">
                              {row.lead?.company_name || 'deleted'}
                            </Link>
                          </td>
                          <td className="px-3 py-2.5 text-muted">{row.lead?.email || '—'}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              {row.lead?.tier && <TierBadge tier={row.lead.tier} />}
                              <span className="text-muted tabular">{row.lead?.score ?? '—'}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusBadge status={row.status} />
                          </td>
                          <td className="px-3 py-2.5 text-muted">{formatDate(row.last_sent_at, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!detail?.leads?.length && <EmptyState title="No leads attached" description="Select leads in All Leads and use “Add to campaign”." />}
              </Card>
            </div>
          ) : (
            <Card>
              <EmptyState
                icon={<Send className="h-4 w-4" />}
                title="Select a campaign"
                description="Choose a campaign on the left to configure sending, approval mode and follow-ups."
              />
            </Card>
          )}
        </div>
      </div>

      <CreateCampaignModal open={createOpen} onClose={() => setCreateOpen(false)} accounts={accounts} onCreated={() => refresh(true)} />
    </div>
  );
}

function CreateCampaignModal({ open, onClose, accounts, onCreated }: { open: boolean; onClose: () => void; accounts: any[]; onCreated: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: '',
    description: '',
    service_offer: '',
    sender_account_id: '',
    daily_limit: 25,
    interval_seconds: 180,
    window_start: '09:00',
    window_end: '17:00',
    timezone: 'America/New_York',
    followup_days: '0, 4, 9, 15',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!form.name.trim()) return setError('A campaign name is required.');
    setBusy(true);
    try {
      await apiSend('POST', '/api/campaigns', {
        ...form,
        sender_account_id: form.sender_account_id || null,
        followup_days: form.followup_days.split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v >= 0),
      });
      toast.success('Campaign created', 'Human approval is enabled by default.');
      onCreated();
      onClose();
      setForm({ ...form, name: '', description: '', service_offer: '' });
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
      title="New campaign"
      description="Campaigns control sender account, sending window, limits and follow-up cadence."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Create campaign
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Q1 — Austin plumbers" />
        </Field>
        <Field label="Sender account">
          <Select value={form.sender_account_id} onChange={(e) => setForm({ ...form, sender_account_id: e.target.value })}>
            <option value="">Default account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.from_email}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Service offer">
          <Input value={form.service_offer} onChange={(e) => setForm({ ...form, service_offer: e.target.value })} placeholder="Lead research & outreach" />
        </Field>
        <Field label="Follow-up days" hint="Day 0 is the first email.">
          <Input value={form.followup_days} onChange={(e) => setForm({ ...form, followup_days: e.target.value })} />
        </Field>
        <Field label="Daily limit">
          <Input type="number" value={form.daily_limit} onChange={(e) => setForm({ ...form, daily_limit: Number(e.target.value) })} />
        </Field>
        <Field label="Interval between sends (s)">
          <Input type="number" value={form.interval_seconds} onChange={(e) => setForm({ ...form, interval_seconds: Number(e.target.value) })} />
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
      </div>
      <div className="mt-3">
        <Field label="Description">
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
      </div>
      {error && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
      <p className="mt-3 text-xs text-faint">
        <Badge tone="neutral">Human approval</Badge> is enabled by default. Autonomous sending must be activated explicitly.
      </p>
    </Modal>
  );
}