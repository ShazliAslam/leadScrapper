import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Globe,
  Sparkles,
  Mail,
  History,
  Users,
  Check,
  X,
  RefreshCw,
  Send,
  ExternalLink as ExternalIcon,
  StickyNote,
} from 'lucide-react';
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
  ExternalLink,
  Field,
  KeyValue,
  Select,
  Skeleton,
  Tabs,
  Textarea,
} from '../components/ui';
import { ClassificationBadge, StatusBadge, TierBadge } from '../components/badges';
import { formatDate, formatRelative, hostOf } from '../lib/format';

export default function LeadDetail() {
  const { id } = useParams();
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>(id ? '/api/leads' : null, { id });
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const lead = data?.lead;
  const contacts = data?.contacts || [];
  const research = data?.research || [];
  const scores = data?.scores || [];
  const emails = data?.emails || [];
  const replies = data?.replies || [];
  const followups = data?.followups || [];
  const activity = data?.activity || [];
  const latestResearch = research[0];
  const latestScore = scores[0];

  const act = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    try {
      const res = await fn();
      const first = res?.results?.[0];
      if (first && first.ok === false) toast.error(`${label} failed`, first.error || first.reason);
      else toast.success(`${label} complete`, first?.reason || first?.status || undefined);
      refresh(true);
    } catch (err: any) {
      toast.error(`${label} failed`, err.message);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={() => refresh()} />;
  if (!lead) return <EmptyState title="Lead not found" description="It may have been deleted." />;

  return (
    <div>
      <Link to="/leads" className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to leads
      </Link>

      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-ink">{lead.company_name}</h1>
            <StatusBadge status={lead.status} />
            {lead.tier && <TierBadge tier={lead.tier} />}
          </div>
          <p className="mt-1.5 text-[13px] text-muted">
            {[lead.category, lead.city, lead.state, lead.country].filter(Boolean).join(' · ') || 'No category or location recorded'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            {lead.website && (
              <a href={lead.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-2 hover:underline">
                {hostOf(lead.website)} <ExternalIcon className="h-3 w-3" />
              </a>
            )}
            {lead.source_url && (
              <a href={lead.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted hover:text-ink">
                {lead.source_name} listing <ExternalIcon className="h-3 w-3" />
              </a>
            )}
            <span className="text-faint">Discovered {formatDate(lead.discovered_at)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            loading={busy === 'Research'}
            icon={<Globe className="h-3.5 w-3.5" />}
            onClick={() => act('Research', () => apiSend('POST', '/api/research', { action: 'extract', leadId: lead.id }))}
          >
            Research website
          </Button>
          <Button
            size="sm"
            loading={busy === 'Score'}
            icon={<Sparkles className="h-3.5 w-3.5" />}
            onClick={() => act('Score', () => apiSend('POST', '/api/research', { action: 'qualify', leadIds: [lead.id] }))}
          >
            Score
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy === 'Generate emails'}
            icon={<Mail className="h-3.5 w-3.5" />}
            onClick={() => act('Generate emails', () => apiSend('POST', '/api/research', { action: 'generate-email', leadIds: [lead.id], force: true }))}
          >
            Generate emails
          </Button>
        </div>
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'research', label: 'Research', count: research.length },
          { id: 'analysis', label: 'AI analysis', count: scores.length },
          { id: 'emails', label: 'Emails', count: emails.length },
          { id: 'history', label: 'History', count: activity.length + replies.length + followups.length },
          { id: 'notes', label: 'Notes' },
        ]}
      />

      <div className="mt-4">
        {tab === 'overview' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Company" description="Values recorded from the source listing and the company's own website." />
              <div className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-2">
                <KeyValue label="Website"><ExternalLink href={lead.website}>{lead.website}</ExternalLink></KeyValue>
                <KeyValue label="Listing URL"><ExternalLink href={lead.source_url}>{lead.source_url}</ExternalLink></KeyValue>
                <KeyValue label="Phone">{lead.phone || '—'}</KeyValue>
                <KeyValue label="Primary email">{lead.email || '—'}</KeyValue>
                <KeyValue label="Address">{lead.address || '—'}</KeyValue>
                <KeyValue label="Industry">{lead.industry || '—'}</KeyValue>
                <KeyValue label="Category">{lead.category || '—'}</KeyValue>
                <KeyValue label="Stage">{lead.stage || '—'}</KeyValue>
              </div>
              {lead.description && (
                <div className="border-t border-line px-4 py-3">
                  <p className="text-[11px] tracking-wide text-faint uppercase">Description</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{lead.description}</p>
                </div>
              )}
              {Array.isArray(lead.source_refs) && lead.source_refs.length > 0 && (
                <div className="border-t border-line px-4 py-3">
                  <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Source attribution</p>
                  <div className="space-y-1.5">
                    {lead.source_refs.map((ref: any, i: number) => (
                      <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge tone="neutral">{ref.source_name}</Badge>
                        <ExternalLink href={ref.source_url}>{ref.source_url}</ExternalLink>
                        <span className="text-faint">{formatDate(ref.discovered_at)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card>
              <CardHeader title="Contacts" description="Publicly listed people and mailboxes." icon={<Users className="h-4 w-4" />} />
              <div className="divide-y divide-line">
                {contacts.map((c: any) => (
                  <div key={c.id} className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <p className="text-[13px] font-medium text-ink">
                        {c.name || (c.is_decision_maker ? 'Decision maker' : 'Public mailbox')}
                      </p>
                      {c.is_decision_maker && <Badge tone="accent">decision maker</Badge>}
                    </div>
                    {c.title && <p className="text-xs text-muted">{c.title}</p>}
                    <p className="mt-1 text-xs text-ink">{c.email || 'no email'}</p>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge tone={c.email_status === 'mx_ok' || c.email_status === 'valid' ? 'success' : c.email_status === 'invalid' ? 'danger' : 'neutral'}>
                        {c.email_status || 'unverified'}
                      </Badge>
                      {c.source_url && <ExternalLink href={c.source_url}>source</ExternalLink>}
                    </div>
                  </div>
                ))}
                {!contacts.length && <EmptyState title="No contacts yet" description="Run website research to extract public contacts." />}
              </div>
            </Card>
          </div>
        )}

        {tab === 'research' && (
          <div className="space-y-4">
            {latestResearch ? (
              <>
                <Card>
                  <CardHeader
                    title="Latest website research"
                    description={latestResearch.message || undefined}
                    action={<StatusBadge status={latestResearch.status === 'ok' ? 'completed' : latestResearch.status} />}
                  />
                  <div className="grid gap-4 px-4 py-3 lg:grid-cols-3">
                    <div>
                      <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Pages crawled</p>
                      <ul className="space-y-1 text-xs">
                        {(latestResearch.pages || []).map((p: any, i: number) => (
                          <li key={i} className="flex items-center gap-2">
                            <Badge tone={p.status === 200 ? 'success' : 'neutral'}>{String(p.status)}</Badge>
                            <ExternalLink href={p.url}>{p.kind || 'page'}</ExternalLink>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Public emails</p>
                      <ul className="space-y-1 text-xs">
                        {(latestResearch.emails || []).map((e: any, i: number) => (
                          <li key={i}>
                            <span className="text-ink">{e.email}</span>{' '}
                            <span className="text-faint">({e.method})</span> — <ExternalLink href={e.source_url}>source</ExternalLink>
                          </li>
                        ))}
                        {!(latestResearch.emails || []).length && <li className="text-faint">none found</li>}
                      </ul>
                    </div>
                    <div>
                      <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Decision makers</p>
                      <ul className="space-y-1 text-xs">
                        {(latestResearch.decision_makers || []).map((d: any, i: number) => (
                          <li key={i}>
                            <span className="text-ink">{d.name}</span> — <span className="text-muted">{d.title}</span>{' '}
                            <ExternalLink href={d.source_url}>source</ExternalLink>
                          </li>
                        ))}
                        {!(latestResearch.decision_makers || []).length && <li className="text-faint">none publicly listed</li>}
                      </ul>
                    </div>
                  </div>
                  <div className="grid gap-4 border-t border-line px-4 py-3 lg:grid-cols-2">
                    <div>
                      <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Services observed</p>
                      <div className="flex flex-wrap gap-1.5">
                        {(latestResearch.services || []).map((s: any, i: number) => (
                          <Badge key={i} tone="neutral">{s.name}</Badge>
                        ))}
                        {!(latestResearch.services || []).length && <span className="text-xs text-faint">none detected</span>}
                      </div>
                    </div>
                    <div>
                      <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Website signals</p>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(latestResearch.tech_signals || {})
                          .filter(([, v]) => v === true)
                          .map(([k]) => (
                            <Badge key={k} tone="info">{k.replace(/^has_/, '').replace(/_/g, ' ')}</Badge>
                          ))}
                        {latestResearch.tech_signals?.response_time_ms && (
                          <Badge tone="neutral">{latestResearch.tech_signals.response_time_ms} ms</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  {latestResearch.about_text && (
                    <div className="border-t border-line px-4 py-3">
                      <p className="mb-1.5 text-[11px] tracking-wide text-faint uppercase">Extracted page text</p>
                      <p className="max-h-48 overflow-y-auto text-xs leading-relaxed text-muted whitespace-pre-line">{latestResearch.about_text}</p>
                    </div>
                  )}
                </Card>
                {research.length > 1 && (
                  <Card>
                    <CardHeader title="Earlier research runs" />
                    <div className="divide-y divide-line">
                      {research.slice(1).map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                          <span className="text-muted">{formatDate(r.fetched_at, true)} — {r.status}</span>
                          <span className="text-faint">{(r.emails || []).length} emails</span>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </>
            ) : (
              <Card>
                <EmptyState
                  icon={<Globe className="h-4 w-4" />}
                  title="Not researched yet"
                  description="Website research visits the company's own site (robots.txt permitting) and extracts public contacts, services and decision makers."
                  action={<Button variant="primary" loading={busy === 'Research'} onClick={() => act('Research', () => apiSend('POST', '/api/research', { action: 'extract', leadId: lead.id }))}>Research website</Button>}
                />
              </Card>
            )}
          </div>
        )}

        {tab === 'analysis' && (
          <div className="space-y-4">
            {latestScore ? (
              <Card>
                <CardHeader
                  title={`Score ${latestScore.score}/100 — ${latestScore.tier}`}
                  description={`Engine: ${latestScore.engine}${latestScore.model ? ` · ${latestScore.model}` : ''} · ${formatDate(latestScore.created_at, true)}`}
                  action={<TierBadge tier={latestScore.tier} />}
                />
                <div className="grid gap-4 px-4 py-4 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Evidence-backed reasons</p>
                    <div className="space-y-2">
                      {(latestScore.reasons || []).map((r: any, i: number) => (
                        <div key={i} className="rounded-lg border border-line bg-[#0c0c10] p-3">
                          <p className="text-[13px] text-ink">{r.claim}</p>
                          <p className="mt-1 text-xs text-muted break-words">Evidence: {r.evidence || '—'}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <p className="mb-1 text-[11px] tracking-wide text-faint uppercase">Opportunity</p>
                      <p className="text-[13px] leading-relaxed text-ink">{latestScore.opportunity || '—'}</p>
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] tracking-wide text-faint uppercase">Recommended service</p>
                      <p className="text-[13px] text-ink">{latestScore.recommended_service || '—'}</p>
                    </div>
                    <div>
                      <p className="mb-1 text-[11px] tracking-wide text-faint uppercase">Personalised angle</p>
                      <p className="text-[13px] leading-relaxed text-ink">{latestScore.angle || '—'}</p>
                    </div>
                    {(latestScore.disqualifiers || []).length > 0 && (
                      <div>
                        <p className="mb-1 text-[11px] tracking-wide text-faint uppercase">Disqualifiers</p>
                        <ul className="space-y-1 text-xs text-rose-300">
                          {latestScore.disqualifiers.map((d: string, i: number) => (
                            <li key={i}>• {d}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {(latestScore.criteria?.unknowns || []).length > 0 && (
                      <div>
                        <p className="mb-1 text-[11px] tracking-wide text-faint uppercase">Unknowns</p>
                        <ul className="space-y-1 text-xs text-muted">
                          {latestScore.criteria.unknowns.map((d: string, i: number) => (
                            <li key={i}>• {d}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            ) : (
              <Card>
                <EmptyState
                  icon={<Sparkles className="h-4 w-4" />}
                  title="No score yet"
                  description="Qualification scores the lead 0–100 using only observed evidence, and never invents problems, budgets or intent."
                  action={<Button variant="primary" loading={busy === 'Score'} onClick={() => act('Score', () => apiSend('POST', '/api/research', { action: 'qualify', leadIds: [lead.id] }))}>Score this lead</Button>}
                />
              </Card>
            )}
          </div>
        )}

        {tab === 'emails' && (
          <div className="space-y-4">
            {emails.length ? (
              emails.map((email: any) => (
                <Card key={email.id}>
                  <CardHeader
                    title={`${email.kind === 'followup' ? 'Follow-up' : `Variation ${email.variation}`} — ${email.subject}`}
                    description={`${email.engine}${email.model ? ` · ${email.model}` : ''} · ${formatDate(email.created_at, true)}`}
                    action={<StatusBadge status={email.status} />}
                  />
                  <pre className="px-4 py-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink">{email.body}</pre>
                  <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
                    <Button
                      size="xs"
                      variant="success"
                      icon={<Check className="h-3 w-3" />}
                      disabled={email.status === 'sent'}
                      onClick={() => act('Approve', () => apiSend('PUT', '/api/emails', { id: email.id, action: 'approve' }))}
                    >
                      Approve
                    </Button>
                    <Button
                      size="xs"
                      variant="danger"
                      icon={<X className="h-3 w-3" />}
                      disabled={email.status === 'sent'}
                      onClick={() => act('Reject', () => apiSend('PUT', '/api/emails', { id: email.id, action: 'reject' }))}
                    >
                      Reject
                    </Button>
                    <Button
                      size="xs"
                      variant="primary"
                      icon={<Send className="h-3 w-3" />}
                      disabled={email.status === 'sent' || email.status === 'cancelled'}
                      onClick={() => act('Send', () => apiSend('POST', '/api/emails', { action: 'send', ids: [email.id] }))}
                    >
                      Queue &amp; send
                    </Button>
                    <span className="ml-auto text-[11px] text-faint">
                      Recipient: {email.evidence?.contact_email || lead.email || '—'}
                    </span>
                  </div>
                </Card>
              ))
            ) : (
              <Card>
                <EmptyState
                  icon={<Mail className="h-4 w-4" />}
                  title="No emails generated"
                  description="Generate two concise, personalised variations. The compliance footer (sender identification + opt-out) is appended automatically at send time."
                  action={<Button variant="primary" loading={busy === 'Generate emails'} onClick={() => act('Generate emails', () => apiSend('POST', '/api/research', { action: 'generate-email', leadIds: [lead.id], force: true }))}>Generate emails</Button>}
                />
              </Card>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Replies" icon={<History className="h-4 w-4" />} />
              <div className="divide-y divide-line">
                {replies.map((r: any) => (
                  <div key={r.id} className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <ClassificationBadge value={r.classification} />
                      <span className="text-xs text-faint">{formatDate(r.received_at, true)}</span>
                    </div>
                    <p className="mt-1 text-[13px] text-ink">{r.subject}</p>
                    <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-muted">{r.body}</p>
                  </div>
                ))}
                {!replies.length && <EmptyState title="No replies" description="Replies appear after a sync from Gmail or IMAP." />}
              </div>
            </Card>
            <Card>
              <CardHeader title="Follow-ups" />
              <div className="divide-y divide-line">
                {followups.map((f: any) => (
                  <div key={f.id} className="flex items-center justify-between px-4 py-2.5">
                    <div>
                      <p className="text-[13px] text-ink">Step {f.step_index} · day {f.day_offset}</p>
                      <p className="text-xs text-faint">{formatDate(f.scheduled_at, true)}</p>
                    </div>
                    <StatusBadge status={f.status} />
                  </div>
                ))}
                {!followups.length && <EmptyState title="No follow-ups scheduled" description="Follow-ups are planned automatically after the first email is sent." />}
              </div>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title="Activity log" />
              <div className="max-h-[420px] divide-y divide-line overflow-y-auto">
                {activity.map((a: any) => (
                  <div key={a.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-accent" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-ink">{a.detail || a.action}</p>
                      <p className="text-[11px] text-faint">{a.action.replace(/_/g, ' ')} · {formatRelative(a.created_at)}</p>
                    </div>
                  </div>
                ))}
                {!activity.length && <EmptyState title="No activity" />}
              </div>
            </Card>
          </div>
        )}

        {tab === 'notes' && (
          <Card className="max-w-2xl">
            <CardHeader title="Notes" description="Free-form context for this lead. Saved with a timestamp in the activity log." icon={<StickyNote className="h-4 w-4" />} />
            <div className="space-y-3 p-4">
              {lead.notes && <pre className="rounded-lg border border-line bg-[#0c0c10] p-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink">{lead.notes}</pre>}
              <Field label="Add a note">
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Called the office, asked for Sarah…" />
              </Field>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  disabled={!note.trim()}
                  loading={busy === 'Note'}
                  onClick={() =>
                    act('Note', async () => {
                      await apiSend('PUT', '/api/leads', { action: 'note', leadId: lead.id, note });
                      setNote('');
                    })
                  }
                >
                  Save note
                </Button>
                <Button
                  variant="ghost"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => refresh(true)}
                >
                  Refresh
                </Button>
              </div>
              <div className="pt-2">
                <Field label="Pipeline stage">
                  <Select
                    value={lead.stage || ''}
                    onChange={(e) => act('Stage', () => apiSend('PUT', '/api/leads', { id: lead.id, patch: { stage: e.target.value, status: e.target.value === 'converted' ? 'converted' : lead.status } }))}
                  >
                    {['discovered', 'researched', 'qualified', 'unqualified', 'emails_ready', 'contacted', 'replied', 'interested', 'not_interested', 'converted', 'unsubscribed', 'bounced'].map((s) => (
                      <option key={s} value={s}>
                        {s.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}