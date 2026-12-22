import { Badge } from './ui';
import { SOURCE_STATUS_TONE, STATUS_LABELS } from '../lib/format';

export function TierBadge({ tier }: { tier?: string | null }) {
  if (!tier) return <Badge tone="neutral">Unscored</Badge>;
  const tone = tier === 'Hot' ? 'hot' : tier === 'Warm' ? 'warm' : tier === 'Cold' ? 'cold' : 'neutral';
  return <Badge tone={tone as any}>{tier}</Badge>;
}

export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <Badge tone="neutral">—</Badge>;
  const map: Record<string, any> = {
    new: 'info',
    researched: 'neutral',
    qualified: 'accent',
    contacted: 'warning',
    replied: 'success',
    converted: 'success',
    archived: 'neutral',
    draft: 'neutral',
    active: 'success',
    paused: 'warning',
    cancelled: 'neutral',
    completed: 'info',
    pending_approval: 'warning',
    approved: 'accent',
    rejected: 'danger',
    queued: 'info',
    sent: 'success',
    failed: 'danger',
    bounced: 'danger',
    scheduled: 'info',
    generated: 'accent',
    blocked: 'danger',
    deferred: 'warning',
  };
  return <Badge tone={map[status] || 'neutral'}>{status.replace(/_/g, ' ')}</Badge>;
}

export function SourceStatusBadge({ status }: { status?: string | null }) {
  if (!status) return <Badge tone="neutral">Not tested yet</Badge>;
  return <Badge tone={SOURCE_STATUS_TONE[status] || 'neutral'}>{STATUS_LABELS[status] || status}</Badge>;
}

export function ScoreBar({ score }: { score?: number | null }) {
  if (score === null || score === undefined) return <span className="text-xs text-faint">—</span>;
  const color = score >= 80 ? 'bg-orange-400' : score >= 60 ? 'bg-yellow-400' : score >= 35 ? 'bg-sky-400' : 'bg-zinc-600';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.06]">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(4, Math.min(100, score))}%` }} />
      </div>
      <span className="text-xs font-medium text-ink tabular">{score}</span>
    </div>
  );
}

export function ClassificationBadge({ value }: { value?: string | null }) {
  const map: Record<string, any> = {
    interested: 'success',
    not_interested: 'neutral',
    out_of_office: 'info',
    unsubscribe: 'warning',
    bounce: 'danger',
    question: 'accent',
    other: 'neutral',
  };
  return <Badge tone={map[value || 'other'] || 'neutral'}>{(value || 'other').replace(/_/g, ' ')}</Badge>;
}