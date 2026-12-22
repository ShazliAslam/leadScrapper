// Shared helpers for every directory connector.
// A connector NEVER invents data: it either returns real listings it fetched,
// or a precise status explaining why it could not.
import { fetchText } from '../http.js';
import { checkRobots } from '../robots.js';
import { sleep } from '../db.js';

export function result(status, extra = {}) {
  return {
    status,
    leads: [],
    message: '',
    url: null,
    httpStatus: null,
    robots: null,
    fetchedAt: new Date().toISOString(),
    ...extra,
  };
}

export const STATUS_LABELS = {
  ok: 'Leads found',
  no_results: 'No matching listings',
  blocked_robots: 'Blocked by robots.txt',
  blocked_access: 'Access blocked by the provider',
  captcha: 'Blocked by CAPTCHA / bot challenge',
  needs_key: 'Provider API key required',
  parse_error: 'Page fetched but parser found no listings',
  disabled: 'Source disabled',
  error: 'Request failed',
};

const CHALLENGE_PATTERNS = [
  /just a moment/i,
  /attention required/i,
  /cf-chl|challenge-platform/i,
  /captcha/i,
  /are you a robot/i,
  /unusual traffic/i,
  /verify you are human/i,
  /enable javascript and cookies/i,
  /access denied/i,
  /request blocked/i,
  /ddos protection/i,
];

export function detectBlock(text, status) {
  const sample = String(text || '').slice(0, 4000);
  if (status === 403 || status === 401 || status === 429) {
    const matched = CHALLENGE_PATTERNS.find((re) => re.test(sample));
    if (matched) return { blocked: true, kind: 'captcha', hint: sample.match(matched)?.[0] || 'challenge' };
    if (status === 429) return { blocked: true, kind: 'rate_limited', hint: 'HTTP 429' };
    return { blocked: true, kind: 'access', hint: `HTTP ${status}` };
  }
  if (status === 200) {
    const matched = CHALLENGE_PATTERNS.find((re) => re.test(sample.slice(0, 2500)));
    if (matched && /<(title|h1|h2)[^>]*>[^<]*(moment|attention|captcha|robot|denied)/i.test(sample)) {
      return { blocked: true, kind: 'captcha', hint: sample.match(matched)?.[0] || 'challenge' };
    }
  }
  return { blocked: false, kind: null, hint: null };
}

/**
 * robots.txt gate + single polite fetch + challenge detection.
 * We never attempt to solve or bypass a challenge.
 */
export async function guardedFetch(url, opts = {}) {
  const robots = await checkRobots(url);
  if (!robots.allowed) {
    return { ok: false, blocked: 'robots', robots, status: robots.status, text: '', url };
  }
  if (robots.crawlDelay && robots.crawlDelay > 0) {
    await sleep(Math.min(robots.crawlDelay * 1000, 5000));
  }
  const res = await fetchText(url, opts);
  const block = detectBlock(res.text, res.status);
  if (block.blocked) {
    return {
      ok: false,
      blocked: block.kind === 'captcha' ? 'captcha' : 'access',
      hint: block.hint,
      robots,
      status: res.status,
      text: res.text,
      url: res.url || url,
    };
  }
  if (!res.ok) {
    return { ok: false, blocked: 'http', robots, status: res.status, text: res.text, url: res.url || url, error: res.error };
  }
  return { ok: true, blocked: null, robots, status: res.status, text: res.text, url: res.url || url, durationMs: res.durationMs };
}

export function locationLabel(params) {
  return [params.city, params.state, params.country].filter(Boolean).join(', ');
}

export function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function parseAddressString(address) {
  // "929 E 41st St, 78765 Austin, TX" and similar
  if (!address) return { address: null, city: null, state: null, postal_code: null, country: null };
  const parts = String(address).split(',').map((p) => p.trim()).filter(Boolean);
  let city = null;
  let state = null;
  let postal = null;
  let country = null;
  const last = parts[parts.length - 1] || '';
  if (/^(usa|united states|u\.s\.a?\.?|uk|united kingdom|canada|australia)$/i.test(last)) {
    country = last;
    parts.pop();
  }
  const tail = parts[parts.length - 1] || '';
  const stateMatch = tail.match(/^([A-Z]{2})(\s+([A-Z0-9 ]{3,10}))?$/);
  if (stateMatch) {
    state = stateMatch[1];
    if (stateMatch[3]) postal = stateMatch[3].trim();
    parts.pop();
  }
  const cityPart = parts[parts.length - 1] || '';
  const zipCity = cityPart.match(/^([A-Z0-9]{3,10})\s+(.+)$/);
  if (zipCity) {
    postal = zipCity[1];
    city = zipCity[2];
  } else if (cityPart) {
    city = cityPart;
  }
  return {
    address: parts.length ? parts.join(', ') : address,
    city,
    state,
    postal_code: postal,
    country,
  };
}

export function baseLead(partial, connector, params) {
  return {
    company_name: null,
    website: null,
    phone: null,
    email: null,
    address: null,
    city: params?.city || null,
    state: params?.state || null,
    country: params?.country || null,
    postal_code: null,
    category: null,
    industry: params?.industry || null,
    description: null,
    services: [],
    keywords: [],
    source_slug: connector.slug,
    source_name: connector.name,
    source_url: null,
    external_id: null,
    latitude: null,
    longitude: null,
    employee_count: null,
    raw: {},
    discovered_at: new Date().toISOString(),
    ...partial,
  };
}