// Polite HTTP helpers used by every connector and by website extraction.
// A descriptive User-Agent is mandatory: robots.txt rules are evaluated against it.
export const BOT_NAME = 'ShazliAslamLeadPilot';
export const USER_AGENT =
  process.env.LEADPILOT_USER_AGENT ||
  `${BOT_NAME}/1.0 (+https://leadpilot.app/bot; compliant business-directory research; respects robots.txt)`;

const DEFAULT_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7';

export async function fetchText(url, opts = {}) {
  const {
    timeout = 12000,
    headers = {},
    maxBytes = 1_500_000,
    method = 'GET',
    body,
    accept = DEFAULT_ACCEPT,
  } = opts;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
        ...headers,
      },
      body,
      redirect: 'follow',
      signal: controller.signal,
    });
    const buf = await res.arrayBuffer();
    const text = Buffer.from(buf.slice(0, maxBytes)).toString('utf8');
    return {
      ok: res.ok,
      status: res.status,
      url: res.url || url,
      text,
      headers: Object.fromEntries(res.headers.entries()),
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url,
      text: '',
      headers: {},
      durationMs: Date.now() - started,
      error: err.name === 'AbortError' ? 'timeout' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, opts = {}) {
  const res = await fetchText(url, { ...opts, accept: 'application/json' });
  if (!res.ok) return { ...res, json: null };
  try {
    return { ...res, json: JSON.parse(res.text) };
  } catch {
    return { ...res, json: null, error: 'invalid JSON response' };
  }
}

export function isProbablyHtml(text) {
  return /^\s*<(?:!doctype|html|\?xml)/i.test(text || '');
}