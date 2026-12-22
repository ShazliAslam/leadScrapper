import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApi } from '../hooks/useApi';
import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, StatCard } from '../components/ui';
import { StatusBadge } from '../components/badges';
import { formatNumber } from '../lib/format';

const TIER_COLORS: Record<string, string> = { Hot: '#f97316', Warm: '#eab308', Cold: '#38bdf8', Unqualified: '#52525b' };

const tooltipStyle = {
  backgroundColor: '#101014',
  border: '1px solid #23232a',
  borderRadius: 10,
  fontSize: 12,
  color: '#fafafa',
};

function ChartCard({ title, description, children, empty }: { title: string; description?: string; children: React.ReactNode; empty?: boolean }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <div className="p-4">
        {empty ? (
          <EmptyState title="No data yet" description="This chart fills as the pipeline runs." />
        ) : (
          <div className="h-64">{children}</div>
        )}
      </div>
    </Card>
  );
}

export default function Analytics() {
  const { data, loading, error, refresh } = useApi<any>('/api/analytics');
  const a = data?.analytics;
  const o = data?.overview;

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={() => refresh()} />;
  if (!a) return null;

  const hasDiscovery = a.discovery_over_time.some((d: any) => d.leads > 0);
  const hasSends = a.sends_over_time.some((d: any) => d.sent > 0 || d.failed > 0);
  const hasReplies = a.replies_over_time.some((d: any) => d.replies > 0);
  const tierData = a.qualification.tiers.filter((t: any) => t.count > 0);

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Sent, delivered, bounced, replied and interested are tracked separately. Every figure is computed from the database."
        actions={<Badge tone="neutral">Updated {new Date(data.generated_at).toLocaleTimeString()}</Badge>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Sent" value={formatNumber(a.email_delivery.sent)} sub="Accepted by the provider" tone="success" />
        <StatCard label="Bounced" value={formatNumber(a.email_delivery.bounced)} sub={`${formatNumber(a.email_delivery.failed)} other failures`} />
        <StatCard label="Reply rate" value={`${a.replies.reply_rate}%`} sub={`${a.replies.total} replies`} tone="accent" />
        <StatCard label="Positive rate" value={`${a.replies.positive_rate}%`} sub="Interested ÷ all replies" tone="success" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Discovery over time" description="Leads discovered per day (last 30 days)." empty={!hasDiscovery}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={a.discovery_over_time}>
              <defs>
                <linearGradient id="disc" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#7c5cff" stopOpacity={0.5} />
                  <stop offset="100%" stopColor="#7c5cff" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1b1b21" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#71717a' }} tickFormatter={(v: string) => v.slice(5)} />
              <YAxis tick={{ fontSize: 10, fill: '#71717a' }} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Area type="monotone" dataKey="leads" stroke="#7c5cff" fill="url(#disc)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Sent vs failed" description="Emails accepted by the provider versus failures and bounces." empty={!hasSends}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={a.sends_over_time}>
              <CartesianGrid stroke="#1b1b21" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#71717a' }} tickFormatter={(v: string) => v.slice(5)} />
              <YAxis tick={{ fontSize: 10, fill: '#71717a' }} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="sent" stackId="a" fill="#34d399" radius={[0, 0, 0, 0]} />
              <Bar dataKey="failed" stackId="a" fill="#fb7185" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Replies and interest" description="Replies received and how many were positive." empty={!hasReplies}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={a.replies_over_time}>
              <CartesianGrid stroke="#1b1b21" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#71717a' }} tickFormatter={(v: string) => v.slice(5)} />
              <YAxis tick={{ fontSize: 10, fill: '#71717a' }} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Line type="monotone" dataKey="replies" stroke="#a78bfa" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="interested" stroke="#34d399" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Qualification mix" description={`Average score ${a.qualification.average_score} · ${a.qualification.scored} scored · ${a.qualification.unscored} unscored`} empty={!tierData.length}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={tierData} dataKey="count" nameKey="tier" innerRadius={55} outerRadius={85} paddingAngle={2}>
                {tierData.map((entry: any) => (
                  <Cell key={entry.tier} fill={TIER_COLORS[entry.tier] || '#52525b'} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Leads by industry" description="Top industries discovered." empty={!a.by_industry.length}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={a.by_industry} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid stroke="#1b1b21" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 10, fill: '#71717a' }} allowDecimals={false} />
              <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10, fill: '#a1a1aa' }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="value" fill="#7c5cff" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Leads by country" description="Where discovered businesses are located." empty={!a.by_country.length}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={a.by_country}>
              <CartesianGrid stroke="#1b1b21" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#71717a' }} />
              <YAxis tick={{ fontSize: 10, fill: '#71717a' }} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="value" fill="#38bdf8" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Discovery sources" description="Leads contributed by each connector." />
          <div className="divide-y divide-line">
            {a.by_source.map((row: any) => (
              <div key={row.name} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-[13px] text-muted">{row.name}</span>
                <span className="text-[13px] font-medium text-ink tabular">{row.value}</span>
              </div>
            ))}
            {!a.by_source.length && <EmptyState title="No leads yet" description="Run discovery to populate this." />}
          </div>
        </Card>

        <Card>
          <CardHeader title="Delivery funnel" description="Sent, bounced, blocked and queued." />
          <div className="divide-y divide-line">
            {[
              { label: 'Sent (accepted by provider)', value: a.email_delivery.sent },
              { label: 'Bounced', value: a.email_delivery.bounced },
              { label: 'Failed', value: a.email_delivery.failed },
              { label: 'Blocked (suppressed / rules)', value: a.email_delivery.blocked },
              { label: 'Queued', value: a.email_delivery.queued },
              { label: 'Pending approval', value: a.email_delivery.pending_approval },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-[13px] text-muted">{row.label}</span>
                <span className="text-[13px] font-medium text-ink tabular">{row.value}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Campaign performance" description="Sent, replies, interest and conversions per campaign." />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-[#0c0c10] text-[11px] tracking-wide text-faint uppercase">
                  <th className="px-4 py-2.5">Campaign</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Leads</th>
                  <th className="px-3 py-2.5">Sent</th>
                  <th className="px-3 py-2.5">Replies</th>
                  <th className="px-3 py-2.5">Reply rate</th>
                  <th className="px-3 py-2.5">Interested</th>
                  <th className="px-3 py-2.5">Conversions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {a.campaigns.map((c: any) => (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5">
                      <Link to="/campaigns" className="text-ink hover:text-accent-2">
                        {c.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.leads}</td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.sent}</td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.replies}</td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.reply_rate}%</td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.interested}</td>
                    <td className="px-3 py-2.5 text-muted tabular">{c.conversions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!a.campaigns.length && <EmptyState title="No campaigns" description="Create a campaign to compare performance." />}
        </Card>

        <Card>
          <CardHeader title="Follow-up performance" />
          <div className="divide-y divide-line">
            {a.followups.by_status.map((row: any) => (
              <div key={row.name} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-[13px] text-muted capitalize">{row.name}</span>
                <span className="text-[13px] font-medium text-ink tabular">{row.value}</span>
              </div>
            ))}
            {!a.followups.by_status.length && <EmptyState title="No follow-ups yet" />}
          </div>
          {a.followups.cancel_reasons.length > 0 && (
            <div className="border-t border-line px-4 py-3">
              <p className="mb-2 text-[11px] tracking-wide text-faint uppercase">Why sequences stopped</p>
              <div className="flex flex-wrap gap-1.5">
                {a.followups.cancel_reasons.map((r: any) => (
                  <Badge key={r.name} tone="neutral">
                    {r.name}: {r.value}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Reply classification" />
          <div className="divide-y divide-line">
            {a.replies.by_classification.map((row: any) => (
              <div key={row.name} className="flex items-center justify-between px-4 py-2.5">
                <span className="text-[13px] text-muted capitalize">{row.name.replace(/_/g, ' ')}</span>
                <span className="text-[13px] font-medium text-ink tabular">{row.value}</span>
              </div>
            ))}
            {!a.replies.by_classification.length && <EmptyState title="No replies yet" />}
          </div>
          <div className="border-t border-line px-4 py-3 text-xs text-muted">
            Conversions: <span className="text-ink tabular">{o?.conversions ?? 0}</span> · Unhandled replies:{' '}
            <span className="text-ink tabular">{a.replies.unhandled}</span>
          </div>
        </Card>
      </div>
    </div>
  );
}