import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Repeat, Play, CalendarClock, X } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, PageHeader, TableSkeleton, Toggle } from '../components/ui';
import { StatusBadge } from '../components/badges';
import { formatDate } from '../lib/format';

export default function FollowUps() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/followups');
  const [busy, setBusy] = useState<string | null>(null);
  const [days, setDays] = useState<string>('');

  const logs = data?.logs || [];
  const counts = data?.counts || {};
  const settings = data?.settings || {};

  const act = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    try {
      const res = await fn();
      toast.success(`${label} complete`, res?.summary || (res?.processed !== undefined ? `${res.processed} step(s) processed` : undefined));
      refresh(true);
    } catch (err: any) {
      toast.error(`${label} failed`, err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Follow-ups"
        description="Context-aware follow-ups are scheduled after the first email and stop automatically on reply, bounce, unsubscribe or campaign cancellation."
        actions={
          <>
            <Button variant="secondary" icon={<CalendarClock className="h-3.5 w-3.5" />} loading={busy === 'Plan'} onClick={() => act('Plan', () => apiSend('POST', '/api/followups', { action: 'plan' }))}>
              Plan follow-ups
            </Button>
            <Button variant="primary" icon={<Play className="h-3.5 w-3.5" />} loading={busy === 'Process'} onClick={() => act('Process', () => apiSend('POST', '/api/followups', { action: 'process', limit: 5 }))}>
              Process due ({counts.due_now || 0})
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Cadence" description="Day offsets from the first email." />
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              {(settings.followup_days || [0, 4, 9, 15]).map((d: number) => (
                <Badge key={d} tone={d === 0 ? 'accent' : 'neutral'}>
                  day {d}
                </Badge>
              ))}
            </div>
            <Input
              placeholder={(settings.followup_days || [0, 4, 9, 15]).join(', ')}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
            <p className="text-[11px] text-faint">Edit the cadence (comma separated day offsets) and save.</p>
            <div className="flex items-center justify-between">
              <Toggle
                checked={settings.followup_enabled !== false}
                onChange={(v) => act('Follow-up setting', () => apiSend('PUT', '/api/followups', { action: 'toggle', enabled: v }))}
                label="Follow-ups enabled"
              />
              <Button
                size="xs"
                variant="secondary"
                disabled={!days.trim()}
                loading={busy === 'Save cadence'}
                onClick={() =>
                  act('Save cadence', async () => {
                    await apiSend('PUT', '/api/automation', {
                      patch: { followup_days: days.split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v >= 0) },
                    });
                    setDays('');
                  })
                }
              >
                Save cadence
              </Button>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Status" />
          <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-5">
            {[
              { label: 'Scheduled', value: counts.scheduled || 0 },
              { label: 'Awaiting approval', value: counts.generated || 0 },
              { label: 'Sent', value: counts.sent || 0 },
              { label: 'Cancelled', value: counts.cancelled || 0 },
              { label: 'Failed', value: counts.failed || 0 },
            ].map((item) => (
              <div key={item.label} className="bg-panel px-4 py-3">
                <p className="text-[11px] tracking-wide text-faint uppercase">{item.label}</p>
                <p className="mt-1 text-lg font-semibold text-ink tabular">{item.value}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Scheduled steps" description="Each step is generated from the previous email and any reply." />
        {loading && !data ? (
          <TableSkeleton rows={6} />
        ) : logs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-[#0c0c10] text-[11px] tracking-wide text-faint uppercase">
                  <th className="px-4 py-2.5">Lead</th>
                  <th className="px-3 py-2.5">Campaign</th>
                  <th className="px-3 py-2.5">Step</th>
                  <th className="px-3 py-2.5">Scheduled</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Reason</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {logs.map((log: any) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5">
                      {log.lead ? (
                        <Link to={`/leads/${log.lead.id}`} className="text-ink hover:text-accent-2">
                          {log.lead.company_name}
                        </Link>
                      ) : (
                        <span className="text-faint">deleted</span>
                      )}
                      <p className="text-[11px] text-faint">{log.lead?.email || '—'}</p>
                    </td>
                    <td className="px-3 py-2.5 text-muted">{log.campaign?.name || '—'}</td>
                    <td className="px-3 py-2.5 text-muted">
                      step {log.step_index} · day {log.day_offset}
                    </td>
                    <td className="px-3 py-2.5 text-muted">{formatDate(log.scheduled_at, true)}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={log.status} />
                    </td>
                    <td className="px-3 py-2.5 text-xs text-faint">{log.cancel_reason || '—'}</td>
                    <td className="px-3 py-2.5 text-right">
                      {log.status === 'scheduled' && (
                        <Button size="xs" variant="ghost" icon={<X className="h-3 w-3" />} onClick={() => act('Cancel step', () => apiSend('PUT', '/api/followups', { action: 'cancel', id: log.id }))}>
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<Repeat className="h-4 w-4" />}
            title="No follow-ups scheduled"
            description="Follow-ups are planned once a campaign lead receives its first email."
          />
        )}
      </Card>
    </div>
  );
}