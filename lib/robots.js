// robots.txt fetching, parsing and evaluation (RFC 9309 style precedence).
// If robots.txt cannot be read we treat the URL as disallowed - we never guess.
import { fetchText, BOT_NAME } from './http.js';

const cache = new Map();
const TTL_MS = 60 * 60 * 1000;
const AGENT_TOKEN = BOT_NAME.toLowerCase();

function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'disallow') {
      if (value) current.rules.push({ type: 'disallow', path: value });
    } else if (field === 'allow') {
      if (value) current.rules.push({ type: 'allow', path: value });
    } else if (field === 'crawl-delay') {
      current.crawlDelay = Number(value) || null;
    }
  }
  return groups;
}

function patternToRegex(pattern) {
  let p = pattern;
  let anchored = false;
  if (p.endsWith('$')) {
    anchored = true;
    p = p.slice(0, -1);
  }
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`);
}

function matchLength(pattern, path) {
  if (pattern === '/') return 1;
  const re = patternToRegex(pattern);
  return re.test(path) ? pattern.length : -1;
}

function pickGroup(groups) {
  const specific = groups.find((g) => g.agents.some((a) => a.includes(AGENT_TOKEN)));
  if (specific) return specific;
  return groups.find((g) => g.agents.includes('*')) || null;
}

async function loadRobots(origin) {
  const cached = cache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) return cached;
  const res = await fetchText(`${origin}/robots.txt`, { timeout: 9000, maxBytes: 500_000 });
  const entry = {
    status: res.status,
    fetchedAt: Date.now(),
    groups: res.ok ? parseRobots(res.text) : [],
    error: res.error || null,
  };
  cache.set(origin, entry);
  return entry;
}

/**
 * Evaluate robots.txt for a URL.
 * @returns {{allowed:boolean, reason:string, rule:string|null, status:number, crawlDelay:number|null}}
 */
export async function checkRobots(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { allowed: false, reason: 'invalid URL', rule: null, status: 0, crawlDelay: null };
  }
  const entry = await loadRobots(u.origin);
  const path = `${u.pathname}${u.search}`;

  if (entry.status === 404 || entry.status === 410) {
    return {
      allowed: true,
      reason: 'no robots.txt published (HTTP 404) - crawling allowed by convention',
      rule: null,
      status: entry.status,
      crawlDelay: null,
    };
  }
  if (!entry.status || entry.status >= 400) {
    return {
      allowed: false,
      reason: `robots.txt could not be read (HTTP ${entry.status || 'network error'}${
        entry.error ? `: ${entry.error}` : ''
      }) - treated as disallowed`,
      rule: null,
      status: entry.status || 0,
      crawlDelay: null,
    };
  }

  const group = pickGroup(entry.groups);
  if (!group) {
    return { allowed: true, reason: 'robots.txt has no group for this agent', rule: null, status: entry.status, crawlDelay: null };
  }

  let best = null;
  for (const rule of group.rules) {
    const len = matchLength(rule.path, path);
    if (len < 0) continue;
    if (!best || len > best.len || (len === best.len && rule.type === 'allow')) {
      best = { ...rule, len };
    }
  }
  if (!best) {
    return { allowed: true, reason: 'no robots.txt rule matches this path', rule: null, status: entry.status, crawlDelay: group.crawlDelay };
  }
  return {
    allowed: best.type === 'allow',
    reason: best.type === 'allow' ? 'explicitly allowed by robots.txt' : 'disallowed by robots.txt',
    rule: `${best.type}: ${best.path}`,
    status: entry.status,
    crawlDelay: group.crawlDelay,
  };
}

export function clearRobotsCache() {
  cache.clear();
}