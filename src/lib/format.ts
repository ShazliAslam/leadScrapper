export function formatDate(value?: string | null, withTime = false) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return withTime
    ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatRelative(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

export function formatNumber(value: number | null | undefined) {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat().format(value);
}

export function truncate(value: string | null | undefined, max = 60) {
  if (!value) return '—';
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function hostOf(url?: string | null) {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export const STATUS_LABELS: Record<string, string> = {
  ok: 'Working',
  no_results: 'No results',
  blocked_robots: 'Blocked by robots.txt',
  blocked_access: 'Access blocked',
  captcha: 'Challenge / CAPTCHA',
  needs_key: 'API key required',
  parse_error: 'Parser mismatch',
  disabled: 'Disabled',
  error: 'Error',
  daily_limit: 'Daily limit reached',
};

export const SOURCE_STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = {
  ok: 'success',
  no_results: 'info',
  blocked_robots: 'warning',
  blocked_access: 'warning',
  captcha: 'warning',
  needs_key: 'info',
  parse_error: 'warning',
  disabled: 'neutral',
  error: 'danger',
  daily_limit: 'info',
};

export const TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Amsterdam',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Australia/Sydney',
];