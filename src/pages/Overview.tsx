import { Link } from 'react-router-dom';
import {
  Users,
  Sparkles,
  Flame,
  Mail,
  MailCheck,
  Send,
  Inbox,
  ThumbsUp,
  Trophy,
  TrendingUp,
  ArrowUpRight,
  Plus,
  Radar,
} from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, StatCard } from '../components/ui';
import { SourceStatusBadge } from '../components/badges';
import { formatNumber, formatRelative } from '../lib/format';

export default function Overview() {
  const { data, loading, error, refresh } = useApi<any>('/api/analytics');

  const o = data?.overview;
  const a = data?.analytics;
  const report = data?.daily_report;

  return (
    <div>
      <PageHeader
        title="Overview"
        description="Live pipeline metrics computed from your database — discovery, research, qualification, outreach and replies."
        actions={
          <>
            <Link to="/automation">
              <Button variant="secondary" icon={<Radar className="h-3.5 w-3.5" />}>
                Automation
              </Button>
            </Link>
            <Link to="/leads">
              <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />}>
                Add or import leads
              </Button>
            </Link>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      {loading && !o ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : o ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <StatCard label="Total leads" value={formatNumber(o.total_leads)} sub={`${formatNumber(o.new_leads)} new in 7 days`} icon={<Users className="h-4 w-4" />} tone="accent" />
            <StatCard label="Qualified" value={formatNumber(o.qualified_leads)} sub="Scored above threshold" icon={<Sparkles className="h-4 w-4" />} />
            <StatCard label="Hot prospects" value={formatNumber(o.hot_prospects)} sub="Score 80+" icon={<Flame className="h-4 w-4" />} tone="warning" />
            <StatCard label="Generated emails" value={formatNumber(o.generated_emails)} sub="2 variations per lead" icon={<Mail className="h-4 w-4" />} />
            <StatCard label="Pending approvals" value={formatNumber(o.pending_approvals)} sub="Waiting for a human" icon={<MailCheck className="h-4 w-4" />} tone="warning" />
            <StatCard label="Sent" value={formatNumber(o.sent_emails)} sub={`${formatNumber(o.failed_emails)} failed / bounced`} icon={<Send className="h-4 w-4" />} tone="success" />
            <StatCard label="Replies" value={formatNumber(o.replies)} sub={`${o.reply_rate}% reply rate`} icon={<Inbox className="h-4 w-4" />} />
            <StatCard label="Interested" value={formatNumber(o.interested_prospects)} sub={`${o.positive_rate}% of replies`} icon={<ThumbsUp className="h-4 w-4" />} tone="success" />
            <StatCard label="Conversions" value={formatNumber(o.conversions)} sub="Marked as won" icon={<Trophy className="h-4 w-4" />} tone="success" />
            <StatCard label="Reachable" value={formatNumber(o.contacts_with_email)} sub="Validated public emails" icon={<TrendingUp className="h-4 w-4" />} />
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Today's report"
                description={`Activity for ${report?.date || 'today'} in your configured timezone.`}
                action={
                  <Link to="/analytics" className="text-xs text-accent-2 hover:underline">
                    Full analytics
                  </Link>
                }
              />
              <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
                {[
                  { label: 'Leads discovered', value: report?.leads_discovered ?? 0 },
                  { label: 'Emails generated', value: report?.emails_generated ?? 0 },
                  { label: 'Emails sent', value: report?.emails_sent ?? 0 },
                  { label: 'Replies', value: report?.replies ?? 0 },
                ].map((item) => (
                  <div key={item.label} className="bg-panel px-4 py-3.5">
                    <p className="text-[11px] tracking-wide text-faint uppercase">{item.label}</p>
                    <p className="mt-1 text-xl font-semibold text-ink tabular">{formatNumber(item.value)}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs text-muted">
                <Badge tone="neutral">Bounces: {report?.bounces ?? 0}</Badge>
                <Badge tone="neutral">Unsubscribes: {report?.unsubscribes ?? 0}</Badge>
                <Badge tone="success">Interested: {report?.interested ?? 0}</Badge>
                <Badge tone="neutral">Follow-ups sent: {report?.followups_sent ?? 0}</Badge>
              </div>
            </Card>

            <Card>
              <CardHeader title="Pipeline health" description="Where leads currently sit." />
              <div className="divide-y divide-line">
                {(a?.by_stage || []).slice(0, 7).map((row: any) => (
                  <div key={row.name} className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-[13px] text-muted capitalize">{row.name.replace(/_/g, ' ')}</span>
                    <span className="text-[13px] font-medium text-ink tabular">{row.value}</span>
                  </div>
                ))}
                {!a?.by_stage?.length && (
                  <EmptyState title="No leads yet" description="Run discovery from Automation to find real businesses." />
                )}
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Discovery sources"
                description="Live status of every connector — blocked sources are reported honestly."
                action={
                  <Link to="/integrations" className="text-xs text-accent-2 hover:underline">
                    Configure
                  </Link>
                }
              />
              <div className="divide-y divide-line">
                {(a?.sources || []).map((source: any) => (
                  <div key={source.slug} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-ink">{source.name}</p>
                      <p className="truncate text-[11px] text-faint">
                        {source.total_leads || 0} leads · {source.last_run_at ? `last run ${formatRelative(source.last_run_at)}` : 'never run'}
                      </p>
                    </div>
                    <SourceStatusBadge status={source.enabled ? source.last_status : 'disabled'} />
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader title="Recent activity" description="Everything the system and your team did." />
              <div className="max-h-[380px] divide-y divide-line overflow-y-auto">
                {(data?.activity || []).slice(0, 25).map((item: any) => (
                  <div key={item.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-ink">{item.detail || item.action}</p>
                      <p className="text-[11px] text-faint">
                        {item.action.replace(/_/g, ' ')} · {formatRelative(item.created_at)}
                      </p>
                    </div>
                    {item.lead_id && (
                      <Link to={`/leads/${item.lead_id}`} className="text-faint hover:text-ink">
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                ))}
                {!data?.activity?.length && <EmptyState title="No activity yet" description="Actions appear here as soon as you run discovery, research or outreach." />}
              </div>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}