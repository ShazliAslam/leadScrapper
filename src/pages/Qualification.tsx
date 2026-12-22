import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Info, RefreshCw } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { apiSend } from '../lib/api';
import { useToast } from '../contexts/ToastContext';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Select, TableSkeleton } from '../components/ui';
import { ScoreBar, TierBadge } from '../components/badges';
import { formatDate, truncate } from '../lib/format';

export default function Qualification() {
  const toast = useToast();
  const { data, loading, error, refresh } = useApi<any>('/api/research');
  const [engine, setEngine] = useState<'auto' | 'heuristic' | 'llm'>('auto');
  const [busy, setBusy] = useState<string | null>(null);

  const leads = data?.leads || [];
  const scores = data?.scores || [];
  const unscored = leads.filter((l: any) => l.score === null || l.score === undefined).slice(0, 12);
  const ai = data?.ai;

  const score = async (ids: string[], label: string) => {
    setBusy(label);
    try {
      const res = await apiSend('POST', '/api/research', { action: 'qualify', leadIds: ids, engine });
      const results = res.results || [];
      const ok = results.filter((r: any) => r.ok);
      const failed = results.filter((r: any) => !r.ok);
      toast.success(
        `Scored ${ok.length} lead${ok.length === 1 ? '' : 's'}`,
        failed.length ? `${failed.length} failed: ${failed[0].error}` : ok[0] ? `Latest: ${ok[0].score}/100 (${ok[0].tier}) via ${ok[0].engine}` : undefined
      );
      refresh(true);
    } catch (err: any) {
      toast.error('Scoring failed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const tiers = ['Hot', 'Warm', 'Cold', 'Unqualified'].map((tier) => ({
    tier,
    count: leads.filter((l: any) => l.tier === tier).length,
  }));

  return (
    <div>
      <PageHeader
        title="AI qualification"
        description="Each lead is scored 0–100 from observed evidence only. The model may not invent problems, budgets or buying intent — unknown facts lower the score instead."
        actions={
          <>
            <Select value={engine} onChange={(e) => setEngine(e.target.value as any)} className="w-52">
              <option value="auto">Auto (AI if configured)</option>
              <option value="heuristic">Rule-based scorer only</option>
              <option value="llm">AI model only</option>
            </Select>
            <Button
              variant="primary"
              icon={<Sparkles className="h-3.5 w-3.5" />}
              loading={busy === 'batch'}
              disabled={!unscored.length}
              onClick={() => score(unscored.slice(0, 8).map((l: any) => l.id), 'batch')}
            >
              Score next {Math.min(8, unscored.length) || ''}
            </Button>
          </>
        }
      />

      <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-line bg-panel px-4 py-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent-2" />
        <div className="text-xs leading-relaxed text-muted">
          {ai?.configured ? (
            <>
              AI provider configured: <span className="text-ink">{ai.provider}</span> · model <span className="font-mono text-ink">{ai.model}</span>. Change it in{' '}
              <Link to="/integrations" className="text-accent-2 hover:underline">Integrations</Link>.
            </>
          ) : (
            <>
              No AI provider is configured yet, so scoring uses the transparent <span className="text-ink">rule-based evidence scorer</span>. Add a Gemini or OpenRouter key in{' '}
              <Link to="/integrations" className="text-accent-2 hover:underline">Integrations</Link> to enable model-based qualification. Nothing is ever simulated.
            </>
          )}
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => refresh()} />}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiers.map((t) => (
          <Card key={t.tier} className="p-4">
            <div className="flex items-center justify-between">
              <TierBadge tier={t.tier} />
              <span className="text-xl font-semibold text-ink tabular">{t.count}</span>
            </div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Waiting for a score" description="Researched leads without a score." />
          <div className="divide-y divide-line">
            {unscored.map((lead: any) => (
              <div key={lead.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <Link to={`/leads/${lead.id}`} className="block truncate text-[13px] text-ink hover:text-accent-2">
                    {lead.company_name}
                  </Link>
                  <p className="truncate text-[11px] text-faint">{truncate([lead.category, lead.city].filter(Boolean).join(' · '), 40) || 'no category'}</p>
                </div>
                <Button size="xs" loading={busy === lead.id} onClick={() => score([lead.id], lead.id)}>
                  Score
                </Button>
              </div>
            ))}
            {!unscored.length && !loading && <EmptyState title="Everything is scored" description="New leads appear here after research." />}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Score history"
            description="Every qualification run with its evidence."
            action={
              <Button size="xs" variant="ghost" icon={<RefreshCw className="h-3 w-3" />} onClick={() => refresh(true)}>
                Refresh
              </Button>
            }
          />
          {loading && !data ? (
            <TableSkeleton rows={6} />
          ) : scores.length ? (
            <div className="divide-y divide-line">
              {scores.slice(0, 40).map((s: any) => (
                <div key={s.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {s.lead ? (
                      <Link to={`/leads/${s.lead.id}`} className="text-[13px] font-medium text-ink hover:text-accent-2">
                        {s.lead.company_name}
                      </Link>
                    ) : (
                      <span className="text-[13px] text-faint">deleted lead</span>
                    )}
                    <TierBadge tier={s.tier} />
                    <ScoreBar score={s.score} />
                    <Badge tone="neutral">{s.engine}{s.model ? ` · ${s.model}` : ''}</Badge>
                    <span className="ml-auto text-[11px] text-faint">{formatDate(s.created_at, true)}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{s.opportunity}</p>
                  {(s.reasons || []).slice(0, 2).map((r: any, i: number) => (
                    <p key={i} className="mt-1 text-[11px] text-faint">
                      • {r.claim}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={<Sparkles className="h-4 w-4" />} title="No scores yet" description="Score a researched lead to see the evidence and reasoning here." />
          )}
        </Card>
      </div>
    </div>
  );
}