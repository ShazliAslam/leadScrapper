import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox as InboxIcon, RefreshCw, Check, Trophy } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, TableSkeleton, Tabs } from '../components/ui';
import { ClassificationBadge } from '../components/badges';
import { formatDate } from '../lib/format';

export default function Inbox() {
  const toast = useToast();
  const [tab, setTab] = useState('all');
  const [busy, setBusy] = useState<string | null>(null);
  const { data, loading, error, refresh } = useApi<any>('/api/replies', { classification: tab === 'all' ? '' : tab });

  const replies = data?.replies || [];
  const counts = data?.counts || {};
  const accounts = data?.accounts || [];

  const sync = async (accountId?: string) => {
    setBusy('sync');
    try {
      const res = await apiSend('POST', '/api/replies', { action: 'sync', accountId, days: 7 });
      if (!res.ok) {
        toast.error('Sync unavailable', res.error);
      } else {
        const found = (res.results || []).reduce((acc: number, r: any) => acc + (r.newReplies?.length || 0), 0);
        const failed = (res.results || []).filter((r: any) => !r.ok);
        toast.success('Inbox synced', failed.length ? `${failed[0].account}: ${failed[0].error}` : `${found} new reply(ies) detected`);
      }
      refresh(true);
    } catch (err: any) {
      toast.error('Sync failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const update = async (id: string, patch: Record<string, unknown>, label: string) => {
    setBusy(id + label);
    try {
      await apiSend('PUT', '/api/replies', { id, ...patch });
      toast.success(`${label} saved`);
      refresh(true);
    } catch (err: any) {
      toast.error('Update failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Replies &amp; inbox"
        description="Replies are detected through the Gmail API or IMAP, classified, and they automatically stop the follow-up sequence."
        actions={
          <Button variant="primary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy === 'sync'} onClick={() => sync()}>
            Sync replies
          </Button>
        }
      />

      {accounts.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {accounts.map((a: any) => (
            <button
              key={a.id}
              onClick={() => sync(a.id)}
              className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs text-muted transition hover:border-line-2 hover:text-ink"
            >
              <span>{a.from_email}</span>
              <Badge tone={a.last_error ? 'danger' : 'neutral'}>{a.last_error ? 'error' : a.type}</Badge>
            </button>
          ))}
        </div>
      )}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'all', label: 'All', count: counts.total || 0 },
          { id: 'interested', label: 'Interested', count: counts.interested || 0 },
          { id: 'not_interested', label: 'Not interested', count: counts.not_interested || 0 },
          { id: 'question', label: 'Questions', count: 0 },
          { id: 'out_of_office', label: 'Out of office', count: 0 },
          { id: 'unsubscribe', label: 'Unsubscribes', count: counts.unsubscribe || 0 },
          { id: 'bounce', label: 'Bounces', count: counts.bounce || 0 },
        ]}
      />

      <div className="mt-4 space-y-3">
        {error && <ErrorState message={error} onRetry={() => refresh()} />}
        {loading && !data ? (
          <Card>
            <TableSkeleton rows={5} />
          </Card>
        ) : replies.length ? (
          replies.map((reply: any) => (
            <Card key={reply.id}>
              <div className="flex flex-wrap items-start gap-3 border-b border-line px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ClassificationBadge value={reply.classification} />
                    {reply.handled && <Badge tone="success">handled</Badge>}
                    <p className="text-[13px] font-medium text-ink">{reply.subject || '(no subject)'}</p>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    From <span className="text-ink">{reply.from_name || reply.from_email}</span> · {formatDate(reply.received_at, true)}
                    {reply.lead && (
                      <>
                        {' · '}
                        <Link to={`/leads/${reply.lead.id}`} className="text-accent-2 hover:underline">
                          {reply.lead.company_name}
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="xs" variant="success" loading={busy === reply.id + 'interested'} onClick={() => update(reply.id, { classification: 'interested', handled: true }, 'interested')}>
                    Interested
                  </Button>
                  <Button size="xs" loading={busy === reply.id + 'not_interested'} onClick={() => update(reply.id, { classification: 'not_interested', handled: true }, 'not_interested')}>
                    Not interested
                  </Button>
                  <Button size="xs" variant="danger" loading={busy === reply.id + 'unsubscribe'} onClick={() => update(reply.id, { classification: 'unsubscribe', handled: true }, 'unsubscribe')}>
                    Unsubscribe
                  </Button>
                  <Button size="xs" variant="ghost" icon={<Trophy className="h-3 w-3" />} loading={busy === reply.id + 'converted'} onClick={() => update(reply.id, { handled: true, markConverted: true }, 'converted')}>
                    Mark converted
                  </Button>
                  {!reply.handled && (
                    <Button size="xs" variant="ghost" icon={<Check className="h-3 w-3" />} onClick={() => update(reply.id, { handled: true }, 'handled')}>
                      Mark handled
                    </Button>
                  )}
                </div>
              </div>
              <pre className="max-h-56 overflow-y-auto px-4 py-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-muted">{reply.body || '(empty body)'}</pre>
            </Card>
          ))
        ) : (
          <Card>
            <EmptyState
              icon={<InboxIcon className="h-4 w-4" />}
              title="No replies yet"
              description={
                accounts.length
                  ? 'Sync the inbox to fetch replies from Gmail or IMAP.'
                  : 'Connect a Gmail or SMTP/IMAP sender account in Integrations to detect replies.'
              }
            />
          </Card>
        )}
      </div>
    </div>
  );
}