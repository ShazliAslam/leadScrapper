import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Plus,
  Download,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Trash2,
  Globe,
  Sparkles,
  Mail,
  FolderPlus,
  X,
} from 'lucide-react';
import { useApi, useDebounced } from '../hooks/useApi';
import { apiSend, downloadFile } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  TableSkeleton,
  Textarea,
} from '../components/ui';
import { ScoreBar, StatusBadge, TierBadge } from '../components/badges';
import { formatDate, hostOf, truncate } from '../lib/format';

const PAGE_SIZE = 25;

export default function Leads() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const debouncedQ = useDebounced(q);
  const [status, setStatus] = useState('');
  const [tier, setTier] = useState('');
  const [source, setSource] = useState('');
  const [country, setCountry] = useState('');
  const [hasEmail, setHasEmail] = useState('');
  const [sort, setSort] = useState('created_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [campaignModal, setCampaignModal] = useState(false);
  const [campaignId, setCampaignId] = useState('');

  const params = useMemo(
    () => ({ q: debouncedQ, status, tier, source, country, hasEmail, sort, dir, page, pageSize: PAGE_SIZE }),
    [debouncedQ, status, tier, source, country, hasEmail, sort, dir, page]
  );
  const { data, loading, error, refresh } = useApi<any>('/api/leads', params);
  const { data: sourceData } = useApi<any>('/api/discovery');
  const { data: campaignData } = useApi<any>('/api/campaigns');

  const leads = data?.leads || [];
  const total = data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const facets = data?.facets || {};

  const toggleSort = (column: string) => {
    if (sort === column) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(column);
      setDir(column === 'company_name' ? 'asc' : 'desc');
    }
  };

  const allSelected = leads.length > 0 && leads.every((l: any) => selected.includes(l.id));

  const runBulk = async (operation: string, extra: Record<string, unknown> = {}) => {
    if (!selected.length) return;
    setBusy(operation);
    try {
      const res = await apiSend('PUT', '/api/leads', { action: 'bulk', ids: selected, operation, ...extra });
      const results = res.results || [];
      const failed = results.filter((r: any) => r.ok === false || r.error);
      toast.success(
        `${operation.replace(/_/g, ' ')} complete`,
        results.length
          ? `${results.length - failed.length} succeeded${failed.length ? `, ${failed.length} failed (${failed[0].error || failed[0].reason})` : ''}${res.limited ? ' — run again for the remaining leads' : ''}`
          : `${res.affected ?? res.added ?? selected.length} lead(s) updated`
      );
      if (operation === 'delete') setSelected([]);
      refresh(true);
    } catch (err: any) {
      toast.error('Bulk action failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const exportFile = async (format: 'csv' | 'xlsx') => {
    try {
      await downloadFile('/api/leads', { export: format, ids: selected.length ? selected.join(',') : undefined, q: debouncedQ, status, tier, source, country, hasEmail }, `leadpilot-leads.${format}`);
      toast.success(`Export started`, `${format.toUpperCase()} file is downloading.`);
    } catch (err: any) {
      toast.error('Export failed', err.message);
    }
  };

  const resetFilters = () => {
    setQ('');
    setStatus('');
    setTier('');
    setSource('');
    setCountry('');
    setHasEmail('');
    setPage(1);
  };

  const hasFilters = !!(q || status || tier || source || country || hasEmail);

  return (
    <div>
      <PageHeader
        title="All leads"
        description="Every business discovered or added, with its source attribution, research, score and outreach status."
        actions={
          <>
            <Button variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportFile('csv')}>
              CSV
            </Button>
            <Button variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportFile('xlsx')}>
              XLSX
            </Button>
            <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAddOpen(true)}>
              Add lead
            </Button>
          </>
        }
      />

      <Card className="mb-4 p-3">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <Input placeholder="Search company, domain, city, contact…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="pl-8" />
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {Object.entries(facets.status || {}).map(([key, count]) => (
              <option key={key} value={key}>
                {key} ({count as number})
              </option>
            ))}
          </Select>
          <Select value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }}>
            <option value="">All tiers</option>
            {['Hot', 'Warm', 'Cold', 'Unqualified'].map((t) => (
              <option key={t} value={t}>
                {t} {facets.tier?.[t] ? `(${facets.tier[t]})` : ''}
              </option>
            ))}
          </Select>
          <Select value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }}>
            <option value="">All sources</option>
            {(sourceData?.sources || []).map((s: any) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
            <option value="manual">Manual entry</option>
          </Select>
          <Select value={hasEmail} onChange={(e) => { setHasEmail(e.target.value); setPage(1); }}>
            <option value="">Any contactability</option>
            <option value="true">Has public email</option>
            <option value="false">No email yet</option>
          </Select>
        </div>
        {hasFilters && (
          <div className="mt-2.5 flex items-center gap-2">
            <Button size="xs" variant="ghost" icon={<X className="h-3 w-3" />} onClick={resetFilters}>
              Clear filters
            </Button>
            <span className="text-xs text-faint">{total} matching leads</span>
          </div>
        )}
      </Card>

      {selected.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent/8 px-3 py-2.5">
          <span className="text-xs font-medium text-accent-2">{selected.length} selected</span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button size="xs" loading={busy === 'research'} icon={<Globe className="h-3 w-3" />} onClick={() => runBulk('research')}>
              Research websites
            </Button>
            <Button size="xs" loading={busy === 'qualify'} icon={<Sparkles className="h-3 w-3" />} onClick={() => runBulk('qualify')}>
              Score
            </Button>
            <Button size="xs" loading={busy === 'generate_email'} icon={<Mail className="h-3 w-3" />} onClick={() => runBulk('generate_email')}>
              Generate emails
            </Button>
            <Button size="xs" icon={<FolderPlus className="h-3 w-3" />} onClick={() => setCampaignModal(true)}>
              Add to campaign
            </Button>
            <Button size="xs" variant="danger" loading={busy === 'delete'} icon={<Trash2 className="h-3 w-3" />} onClick={() => runBulk('delete')}>
              Delete
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setSelected([])}>
              Clear
            </Button>
          </div>
        </div>
      )}

      <Card className="overflow-hidden">
        {error ? (
          <ErrorState message={error} onRetry={() => refresh()} />
        ) : loading && !data ? (
          <TableSkeleton rows={8} />
        ) : leads.length === 0 ? (
          <EmptyState
            icon={<Search className="h-4 w-4" />}
            title={hasFilters ? 'No leads match these filters' : 'No leads yet'}
            description={
              hasFilters
                ? 'Try clearing a filter or searching for a different term.'
                : 'Run discovery from the Automation page, or add a lead manually. Only genuine businesses are ever stored.'
            }
            action={hasFilters ? <Button onClick={resetFilters}>Clear filters</Button> : <Link to="/automation"><Button variant="primary">Open automation</Button></Link>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line bg-[#0c0c10] text-[11px] tracking-wide text-faint uppercase">
                  <th className="w-9 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) => setSelected(e.target.checked ? leads.map((l: any) => l.id) : [])}
                      className="h-3.5 w-3.5 rounded border-line bg-transparent accent-[#7c5cff]"
                    />
                  </th>
                  <th className="px-3 py-2.5">
                    <button onClick={() => toggleSort('company_name')} className="flex items-center gap-1 hover:text-ink">
                      Company <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Contact</th>
                  <th className="px-3 py-2.5">
                    <button onClick={() => toggleSort('score')} className="flex items-center gap-1 hover:text-ink">
                      Score <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">
                    <button onClick={() => toggleSort('created_at')} className="flex items-center gap-1 hover:text-ink">
                      Discovered <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {leads.map((lead: any) => (
                  <tr key={lead.id} className="group transition hover:bg-white/[0.02]">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selected.includes(lead.id)}
                        onChange={(e) => setSelected(e.target.checked ? [...selected, lead.id] : selected.filter((id) => id !== lead.id))}
                        className="h-3.5 w-3.5 rounded border-line bg-transparent accent-[#7c5cff]"
                      />
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5">
                      <Link to={`/leads/${lead.id}`} className="block truncate font-medium text-ink hover:text-accent-2">
                        {lead.company_name}
                      </Link>
                      <p className="truncate text-[11px] text-faint">
                        {hostOf(lead.website) || 'no website'} {lead.category ? `· ${truncate(lead.category, 32)}` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      <span className="block whitespace-nowrap">{[lead.city, lead.state].filter(Boolean).join(', ') || '—'}</span>
                      {lead.country && <span className="block text-[11px] text-faint">{lead.country}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone="neutral">{truncate(lead.source_name || lead.source_slug, 20)}</Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      {lead.email ? (
                        <div>
                          <p className="truncate text-ink">{lead.email}</p>
                          <p className="truncate text-[11px] text-faint">{lead.contact_name || 'generic mailbox'}</p>
                        </div>
                      ) : (
                        <span className="text-faint">none found</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <ScoreBar score={lead.score} />
                        {lead.tier && <TierBadge tier={lead.tier} />}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={lead.status} />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted tabular">{formatDate(lead.discovered_at || lead.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line px-4 py-2.5">
          <p className="text-xs text-faint">
            {total ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}` : '0 leads'}
          </p>
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="h-3.5 w-3.5" />}>
              Prev
            </Button>
            <span className="px-2 text-xs text-muted tabular">
              {page} / {pages}
            </span>
            <Button size="xs" variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <AddLeadModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={() => refresh(true)} />

      <Modal
        open={campaignModal}
        onClose={() => setCampaignModal(false)}
        title="Add to campaign"
        description={`${selected.length} lead(s) will be attached. Duplicates are skipped automatically.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCampaignModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!campaignId}
              loading={busy === 'add_to_campaign'}
              onClick={async () => {
                await runBulk('add_to_campaign', { campaignId });
                setCampaignModal(false);
              }}
            >
              Add leads
            </Button>
          </>
        }
      >
        <Field label="Campaign" required>
          <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">Choose a campaign…</option>
            {(campaignData?.campaigns || []).map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.status})
              </option>
            ))}
          </Select>
        </Field>
        {!campaignData?.campaigns?.length && (
          <p className="mt-3 text-xs text-muted">
            No campaigns yet. <Link to="/campaigns" className="text-accent-2 hover:underline">Create one first</Link>.
          </p>
        )}
      </Modal>
    </div>
  );
}

function AddLeadModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    company_name: '',
    website: '',
    industry: '',
    category: '',
    city: '',
    state: '',
    country: '',
    phone: '',
    email: '',
    contact_name: '',
    contact_title: '',
    notes: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!form.company_name.trim()) return setError('Company name is required.');
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return setError('Enter a valid email address.');
    if (form.website && !/^(https?:\/\/)?[\w-]+\.[\w.-]+/.test(form.website)) return setError('Enter a valid website URL.');
    setBusy(true);
    try {
      await apiSend('POST', '/api/leads', form);
      toast.success('Lead added', `${form.company_name} is now in your pipeline.`);
      onCreated();
      onClose();
      setForm({ company_name: '', website: '', industry: '', category: '', city: '', state: '', country: '', phone: '', email: '', contact_name: '', contact_title: '', notes: '' });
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
      title="Add a lead manually"
      description="Use this for businesses you already know. Duplicate detection runs against domain, email and company identity."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Add lead
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company name" required>
          <Input value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} placeholder="Acme Plumbing" />
        </Field>
        <Field label="Website">
          <Input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://acmeplumbing.com" />
        </Field>
        <Field label="Industry">
          <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} placeholder="Home services" />
        </Field>
        <Field label="Category">
          <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Plumber" />
        </Field>
        <Field label="City">
          <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
        </Field>
        <Field label="State / region">
          <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
        </Field>
        <Field label="Country">
          <Input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} />
        </Field>
        <Field label="Phone">
          <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </Field>
        <Field label="Public email">
          <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="info@acmeplumbing.com" />
        </Field>
        <Field label="Contact name">
          <Input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />
        </Field>
        <Field label="Contact title">
          <Input value={form.contact_title} onChange={(e) => setForm({ ...form, contact_title: e.target.value })} />
        </Field>
      </div>
      <div className="mt-3">
        <Field label="Notes">
          <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="How you found this business, context for the first email…" />
        </Field>
      </div>
      {error && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
    </Modal>
  );
}