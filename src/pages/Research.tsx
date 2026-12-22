import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Globe, ShieldCheck, RefreshCw, CheckCircle2, AlertTriangle, ExternalLink as ExternalIcon } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, TableSkeleton } from '../components/ui';
import { formatDate, hostOf, truncate } from '../lib/format';

export default function Research() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/research');
  const [busy, setBusy] = useState<string | null>(null);

  const leads = data?.leads || [];
  const research = data?.research || [];
  const pending = leads.filter((l: any) => l.status === 'new' && l.website).slice(0, 12);
  const unverified = (data?.contacts || []).filter((c: any) => c.email && c.email_status === 'unverified').length;

  const run = async (label: string, body: Record<string, unknown>) => {
    setBusy(label);
    try {
      const res = await apiSend('POST', '/api/research', body);
      const results = res.results || [];
      const failed = results.filter((r: any) => r.ok === false || r.error);
      toast.success(
        `${label} finished`,
        results.length
          ? `${results.length - failed.length} succeeded${failed.length ? `, ${failed.length} failed` : ''}${res.limited ? ' — run again for the rest' : ''}`
          : res.checked
          ? `${res.checked} address(es) checked`
          : undefined
      );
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
        title="Research"
        description="LeadPilot visits each company's own website (only when robots.txt allows) and extracts public emails, phones, services, decision makers and website signals. Every value keeps its source URL."
        actions={
          <>
            <Button
              variant="secondary"
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
              loading={busy === 'Validate emails'}
              onClick={() => run('Validate emails', { action: 'validate' })}
            >
              Validate {unverified} email{unverified === 1 ? '' : 's'}
            </Button>
            <Button
              variant="primary"
              icon={<Globe className="h-3.5 w-3.5" />}
              loading={busy === 'Research'}
              disabled={!pending.length}
              onClick={() => run('Research', { action: 'extract', leadIds: pending.slice(0, 3).map((l: any) => l.id) })}
            >
              Research next {Math.min(3, pending.length) || ''} lead{pending.length === 1 ? '' : 's'}
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Waiting for research" description="New leads that have a website." />
          <div className="divide-y divide-line">
            {pending.map((lead: any) => (
              <div key={lead.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <Link to={`/leads/${lead.id}`} className="block truncate text-[13px] text-ink hover:text-accent-2">
                    {lead.company_name}
                  </Link>
                  <p className="truncate text-[11px] text-faint">{hostOf(lead.website)}</p>
                </div>
                <Button
                  size="xs"
                  loading={busy === `lead-${lead.id}`}
                  onClick={() => run(`lead-${lead.id}`, { action: 'extract', leadIds: [lead.id] })}
                >
                  Research
                </Button>
              </div>
            ))}
            {!pending.length && !loading && (
              <EmptyState title="Nothing queued" description="Every new lead with a website has been researched. Discover more leads from Automation." />
            )}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Research records"
            description="Most recent website extractions."
            action={
              <Button size="xs" variant="ghost" icon={<RefreshCw className="h-3 w-3" />} onClick={() => refresh(true)}>
                Refresh
              </Button>
            }
          />
          {loading && !data ? (
            <TableSkeleton rows={6} />
          ) : research.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-[#0c0c10] text-[11px] tracking-wide text-faint uppercase">
                    <th className="px-4 py-2.5">Company</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Pages</th>
                    <th className="px-3 py-2.5">Emails</th>
                    <th className="px-3 py-2.5">People</th>
                    <th className="px-3 py-2.5">Fetched</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {research.map((r: any) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="max-w-[240px] px-4 py-2.5">
                        {r.lead ? (
                          <Link to={`/leads/${r.lead.id}`} className="block truncate text-ink hover:text-accent-2">
                            {r.lead.company_name}
                          </Link>
                        ) : (
                          <span className="text-faint">deleted lead</span>
                        )}
                        <a href={r.website_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-faint hover:text-muted">
                          {truncate(hostOf(r.website_url), 30)} <ExternalIcon className="h-2.5 w-2.5" />
                        </a>
                      </td>
                      <td className="px-3 py-2.5">
                        {r.status === 'ok' ? (
                          <Badge tone="success" dot>
                            <CheckCircle2 className="h-3 w-3" /> ok
                          </Badge>
                        ) : (
                          <Badge tone="warning" dot>
                            <AlertTriangle className="h-3 w-3" /> {r.status}
                          </Badge>
                        )}
                        {r.status !== 'ok' && r.message && <p className="mt-1 max-w-[220px] text-[11px] text-faint">{truncate(r.message, 90)}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-muted tabular">{(r.pages || []).length}</td>
                      <td className="px-3 py-2.5 text-muted tabular">{(r.emails || []).length}</td>
                      <td className="px-3 py-2.5 text-muted tabular">{(r.decision_makers || []).length}</td>
                      <td className="px-3 py-2.5 text-muted">{formatDate(r.fetched_at, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={<Globe className="h-4 w-4" />}
              title="No research yet"
              description="Discover leads first, then run research to extract public contact details from their websites."
            />
          )}
        </Card>
      </div>
    </div>
  );
}