import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, Send, Pencil, MailCheck, ShieldCheck } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Tabs, Textarea, TableSkeleton } from '../components/ui';
import { StatusBadge } from '../components/badges';
import { formatDate } from '../lib/format';

export default function Approvals() {
  const toast = useToast();
  const [tab, setTab] = useState('pending_approval');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<any | null>(null);
  const { data, loading, error, refresh } = useApi<any>('/api/emails', { status: tab === 'all' ? '' : tab });

  const emails = data?.emails || [];
  const counts = data?.counts || {};

  const act = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    try {
      const res = await fn();
      if (res?.send) {
        toast.success(`${label} complete`, `${res.send.sent} sent, ${res.send.failed} failed, ${res.send.deferred} deferred, ${res.send.blocked} blocked`);
      } else if (res?.queued) {
        const failed = res.queued.filter((q: any) => !q.ok);
        toast.success(`${label} complete`, failed.length ? `${failed.length} could not be queued: ${failed[0].error}` : undefined);
      } else {
        toast.success(`${label} complete`);
      }
      setSelected([]);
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
        title="Email approvals"
        description="Every generated email waits here until a human approves it. The footer below each email (sender identification and opt-out) is appended automatically when it is sent."
        actions={
          <>
            <Button
              variant="secondary"
              icon={<Check className="h-3.5 w-3.5" />}
              disabled={!selected.length}
              loading={busy === 'Approve'}
              onClick={() => act('Approve', () => apiSend('PUT', '/api/emails', { ids: selected, action: 'approve' }))}
            >
              Approve {selected.length || ''}
            </Button>
            <Button
              variant="primary"
              icon={<Send className="h-3.5 w-3.5" />}
              disabled={!selected.length}
              loading={busy === 'Send'}
              onClick={() => act('Send', () => apiSend('POST', '/api/emails', { action: 'send', ids: selected }))}
            >
              Queue &amp; send {selected.length || ''}
            </Button>
          </>
        }
      />

      <Tabs
        active={tab}
        onChange={(id) => {
          setTab(id);
          setSelected([]);
        }}
        tabs={[
          { id: 'pending_approval', label: 'Pending', count: counts.pending_approval || 0 },
          { id: 'approved', label: 'Approved', count: counts.approved || 0 },
          { id: 'sent', label: 'Sent', count: counts.sent || 0 },
          { id: 'failed', label: 'Failed / bounced', count: (counts.failed || 0) + (counts.bounced || 0) },
          { id: 'rejected', label: 'Rejected', count: counts.rejected || 0 },
          { id: 'all', label: 'All', count: Object.values(counts).reduce((a: number, b: any) => a + Number(b), 0) },
        ]}
      />

      <div className="mt-4 space-y-3">
        {error && <ErrorState message={error} onRetry={() => refresh()} />}
        {loading && !data ? (
          <Card>
            <TableSkeleton rows={5} />
          </Card>
        ) : emails.length ? (
          emails.map((email: any) => (
            <Card key={email.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
                <input
                  type="checkbox"
                  checked={selected.includes(email.id)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, email.id] : selected.filter((id) => id !== email.id))}
                  className="h-3.5 w-3.5 rounded border-line bg-transparent accent-[#7c5cff]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-[13px] font-medium text-ink">{email.subject}</p>
                    <StatusBadge status={email.status} />
                    <Badge tone="neutral">{email.kind === 'followup' ? 'follow-up' : `variation ${email.variation}`}</Badge>
                    <Badge tone="neutral">{email.engine}{email.model ? ` · ${email.model}` : ''}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    To <span className="text-ink">{email.contact?.email || email.evidence?.contact_email || email.lead?.email || 'no recipient'}</span>
                    {email.contact?.name ? ` (${email.contact.name}${email.contact.title ? `, ${email.contact.title}` : ''})` : ''} ·{' '}
                    {email.lead ? (
                      <Link to={`/leads/${email.lead.id}`} className="text-accent-2 hover:underline">
                        {email.lead.company_name}
                      </Link>
                    ) : (
                      'deleted lead'
                    )}
                    {email.campaign ? ` · ${email.campaign.name}` : ''} · {formatDate(email.created_at, true)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="ghost" icon={<Pencil className="h-3 w-3" />} onClick={() => setEditing(email)}>
                    Edit
                  </Button>
                  <Button size="xs" variant="success" icon={<Check className="h-3 w-3" />} disabled={email.status === 'sent'} onClick={() => act('Approve', () => apiSend('PUT', '/api/emails', { id: email.id, action: 'approve' }))}>
                    Approve
                  </Button>
                  <Button size="xs" variant="danger" icon={<X className="h-3 w-3" />} disabled={email.status === 'sent'} onClick={() => act('Reject', () => apiSend('PUT', '/api/emails', { id: email.id, action: 'reject' }))}>
                    Reject
                  </Button>
                </div>
              </div>
              <div className="grid gap-0 lg:grid-cols-2">
                <div className="border-b border-line p-4 lg:border-r lg:border-b-0">
                  <p className="mb-1.5 text-[11px] tracking-wide text-faint uppercase">Body</p>
                  <pre className="font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink">{email.body}</pre>
                </div>
                <div className="bg-[#0c0c10] p-4">
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] tracking-wide text-faint uppercase">
                    <ShieldCheck className="h-3 w-3" /> Compliance footer (appended at send)
                  </p>
                  <pre className="font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted">{email.footer}</pre>
                </div>
              </div>
            </Card>
          ))
        ) : (
          <Card>
            <EmptyState
              icon={<MailCheck className="h-4 w-4" />}
              title={tab === 'pending_approval' ? 'Nothing waiting for approval' : 'No emails in this view'}
              description="Generate emails from a lead or from the All Leads bulk action. Two variations are created per lead."
            />
          </Card>
        )}
      </div>

      <EditEmailModal email={editing} onClose={() => setEditing(null)} onSaved={() => refresh(true)} />
    </div>
  );
}

function EditEmailModal({ email, onClose, onSaved }: { email: any | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  if (email && subject === '' && body === '') {
    setSubject(email.subject);
    setBody(email.body);
  }

  const save = async () => {
    if (!email) return;
    setBusy(true);
    try {
      await apiSend('PUT', '/api/emails', { id: email.id, action: 'edit', subject, body });
      toast.success('Email updated');
      onSaved();
      onClose();
      setSubject('');
      setBody('');
    } catch (err: any) {
      toast.error('Update failed', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!email}
      onClose={() => {
        onClose();
        setSubject('');
        setBody('');
      }}
      title="Edit email"
      description="Edits are saved to the database. The compliance footer is still appended at send time."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Subject" required>
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Body" required hint="Keep it concise. Do not add a signature or unsubscribe line — the system appends them.">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} className="min-h-[220px]" />
        </Field>
      </div>
    </Modal>
  );
}