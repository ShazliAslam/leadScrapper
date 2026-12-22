// HTML parsing helpers (BeautifulSoup-equivalent layer) built on cheerio.
// Every extractor returns items together with the URL they were observed on.
import * as cheerio from 'cheerio';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,24}/g;
const OBFUSCATED_RE = /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\sat\s)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\sdot\s)\s*([a-zA-Z]{2,24})/gi;

const BAD_DOMAINS = new Set([
  'example.com', 'example.org', 'domain.com', 'yourdomain.com', 'yourname.com', 'email.com',
  'company.com', 'sentry.io', 'wixpress.com', 'sentry.wixpress.com', 'w3.org', 'schema.org',
  'cloudflare.com', 'google.com', 'facebook.com', 'sentry-next.wixpress.com', 'mysite.com',
]);
const BAD_LOCAL = new Set(['yourname', 'name', 'email', 'your-email', 'youremail', 'user', 'username', 'someone', 'firstname.lastname']);
const BAD_EXT = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|eot|pdf|mp4|zip)$/i;

const TITLE_WORDS = [
  'owner', 'founder', 'co-founder', 'cofounder', 'ceo', 'cfo', 'cto', 'coo', 'president', 'vice president',
  'vp', 'director', 'manager', 'partner', 'principal', 'head of', 'lead', 'chief', 'attorney', 'lawyer',
  'dentist', 'doctor', 'physician', 'surgeon', 'engineer', 'consultant', 'accountant', 'broker', 'agent',
  'realtor', 'designer', 'developer', 'architect', 'contractor', 'superintendent', 'supervisor', 'specialist',
  'coordinator', 'administrator', 'chairman', 'chairwoman', 'chair', 'partner', 'associate', 'practice manager',
  'office manager', 'general manager', 'operations manager', 'sales manager', 'marketing manager',
];

export function loadHtml(html) {
  return cheerio.load(html || '');
}

export function cleanText(text, max = 6000) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

export function visibleText($) {
  const clone = $.load ? null : $;
  $('script, style, noscript, template, svg').remove();
  const text = (clone || $).root().text();
  return cleanText(text, 12000);
}

export function isPlausibleEmail(email) {
  if (!email || email.length > 120) return false;
  if (BAD_EXT.test(email)) return false;
  const [local, domain] = email.split('@');
  if (!local || !domain) return false;
  if (BAD_DOMAINS.has(domain)) return false;
  if (BAD_LOCAL.has(local)) return false;
  if (!/^[a-z0-9.-]+\.[a-z]{2,24}$/.test(domain)) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp)$/i.test(domain)) return false;
  if (/^\d+$/.test(local)) return false;
  return true;
}

export function extractEmails($, pageUrl) {
  const found = new Map();
  $('a[href^="mailto:"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    let raw = href.replace(/^mailto:/i, '').split('?')[0];
    try {
      raw = decodeURIComponent(raw);
    } catch {
      /* keep raw */
    }
    const email = raw.trim().toLowerCase();
    if (isPlausibleEmail(email)) found.set(email, { email, source_url: pageUrl, method: 'mailto link' });
  });

  const text = $.root().text();
  for (const m of text.matchAll(EMAIL_RE)) {
    const email = m[0].toLowerCase().replace(/[.,;:]+$/, '');
    if (isPlausibleEmail(email) && !found.has(email)) {
      found.set(email, { email, source_url: pageUrl, method: 'page text' });
    }
  }
  for (const m of text.matchAll(OBFUSCATED_RE)) {
    const email = `${m[1]}@${m[2]}.${m[3]}`.toLowerCase();
    if (isPlausibleEmail(email) && !found.has(email)) {
      found.set(email, { email, source_url: pageUrl, method: 'obfuscated text' });
    }
  }
  return [...found.values()];
}

export function extractPhones($, pageUrl) {
  const found = new Map();
  const push = (raw, method) => {
    const digits = String(raw).replace(/[^\d]/g, '');
    if (digits.length < 7 || digits.length > 15) return;
    const key = digits.slice(-10);
    if (!found.has(key)) {
      found.set(key, { phone: String(raw).trim().replace(/\s+/g, ' '), method, source_url: pageUrl });
    }
  };
  $('a[href^="tel:"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    push(href.replace(/^tel:/i, ''), 'tel link');
  });
  const text = $.root().text();
  const re = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
  for (const m of text.matchAll(re)) push(m[0], 'page text');
  return [...found.values()].slice(0, 8);
}

const SOCIAL_HOSTS = {
  linkedin: /(^|\.)linkedin\.com$/i,
  facebook: /(^|\.)facebook\.com$/i,
  instagram: /(^|\.)instagram\.com$/i,
  twitter: /(^|\.)(twitter|x)\.com$/i,
  youtube: /(^|\.)youtube\.com$/i,
  tiktok: /(^|\.)tiktok\.com$/i,
};

export function extractSocials($, pageUrl) {
  const out = new Map();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href.startsWith('#')) return;
    let abs;
    try {
      abs = new URL(href, pageUrl);
    } catch {
      return;
    }
    for (const [name, re] of Object.entries(SOCIAL_HOSTS)) {
      if (re.test(abs.hostname) && !out.has(name)) {
        out.set(name, { network: name, url: abs.toString(), source_url: pageUrl });
      }
    }
  });
  return [...out.values()];
}

export function extractJsonLd($) {
  const nodes = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          stack.push(...node);
          continue;
        }
        nodes.push(node);
        if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
      }
    } catch {
      /* malformed JSON-LD is common - ignore */
    }
  });
  return nodes;
}

function typeOf(node) {
  const t = node['@type'];
  if (!t) return [];
  return Array.isArray(t) ? t.map((x) => String(x).toLowerCase()) : [String(t).toLowerCase()];
}

function looksLikePersonName(value) {
  if (!value) return false;
  const v = String(value).trim();
  if (v.length < 4 || v.length > 60) return false;
  const words = v.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^[A-Z][a-zA-Z'.-]*$/.test(w));
}

function looksLikeTitle(value) {
  if (!value) return false;
  const v = String(value).toLowerCase();
  if (v.length > 80) return false;
  return TITLE_WORDS.some((t) => v.includes(t));
}

/**
 * Decision makers are only reported when BOTH a name and a role were observed
 * together in the markup. Nothing is inferred or guessed.
 */
export function extractDecisionMakers($, pageUrl) {
  const found = new Map();
  const add = (name, title, method) => {
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    const t = String(title || '').replace(/\s+/g, ' ').trim();
    if (!looksLikePersonName(n) || !looksLikeTitle(t)) return;
    const key = `${n.toLowerCase()}|${t.toLowerCase()}`;
    if (!found.has(key)) found.set(key, { name: n, title: t, method, source_url: pageUrl });
  };

  for (const node of extractJsonLd($)) {
    const types = typeOf(node);
    if (types.includes('person') && node.name && node.jobTitle) add(node.name, node.jobTitle, 'schema.org Person');
    if (types.includes('organization') || types.includes('localbusiness') || types.includes('corporation')) {
      const people = [].concat(node.employee || [], node.founder || [], node.member || [], node.contactPoint || []);
      for (const p of people) {
        if (p && p.name && p.jobTitle) add(p.name, p.jobTitle, 'schema.org Organization');
      }
    }
  }

  // mailto links whose anchor text is a person name -> name + email (no title => not a decision maker)
  const blockSelectors = '[class*="team" i], [class*="staff" i], [class*="leadership" i], [class*="people" i], [class*="employee" i], [class*="member" i], [class*="founder" i], [class*="owner" i], [class*="about" i]';
  $(blockSelectors).each((_, block) => {
    const $block = $(block);
    $block.find('h1,h2,h3,h4,h5,h6,strong,b,p,span,div,li').each((__, el) => {
      const $el = $(el);
      if ($el.children().length > 2) return;
      const nameText = cleanText($el.text(), 80);
      if (!looksLikePersonName(nameText)) return;
      const $next = $el.next();
      const nextText = cleanText($next.text(), 90);
      if (looksLikeTitle(nextText) && !looksLikePersonName(nextText)) {
        add(nameText, nextText, 'team block');
      } else {
        const parentText = cleanText($el.parent().text(), 200);
        const stripped = parentText.replace(nameText, '').trim();
        const firstLine = stripped.split(/[\n|•·]/).map((s) => s.trim()).filter(Boolean)[0];
        if (firstLine && looksLikeTitle(firstLine)) add(nameText, firstLine, 'team block');
      }
    });
  });

  return [...found.values()].slice(0, 12);
}

const SERVICE_STOPLIST =
  /\b(start here|click|read more|learn more|get started|contact us|call us|call now|request|free quote|free estimate|get a quote|schedule|book now|our services|what we do|what needs|menu|home|about|blog|news|faq|login|search|subscribe|newsletter|welcome|more info|see all|view all|our work|testimonials|reviews|gallery|locations?)\b/i;

/** A service name must read like a service: 2-8 words, mixed case, no CTAs, no concatenated sentences. */
export function looksLikeService(value) {
  const v = cleanText(value, 90);
  if (v.length < 4 || v.length > 60) return false;
  const words = v.split(/\s+/);
  if (words.length < 2 || words.length > 8) return false;
  if (/[?!:;|]/.test(v)) return false;
  if (/[.,]\s*[A-Z]/.test(v)) return false; // concatenated sentences / headings
  const letters = v.replace(/[^a-zA-Z]/g, '');
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  if (upper / letters.length > 0.45) return false; // ALL CAPS navigation
  if (SERVICE_STOPLIST.test(v)) return false;
  return true;
}

export function extractServices($, pageUrl) {
  const out = new Map();
  const add = (name, method) => {
    const v = cleanText(name, 90);
    if (!looksLikeService(v)) return;
    const key = v.toLowerCase();
    if (!out.has(key)) out.set(key, { name: v, method, source_url: pageUrl });
  };

  for (const node of extractJsonLd($)) {
    const types = typeOf(node);
    if (types.some((t) => ['organization', 'localbusiness', 'service', 'product'].includes(t))) {
      const catalog = node.hasOfferCatalog || node.makesOffer || node.offers;
      const offers = [].concat(catalog?.itemListElement || [], catalog?.offers || [], catalog || []);
      for (const o of offers) {
        if (o && typeof o === 'object') {
          add(o.name || o.itemOffered?.name, 'schema.org offer');
        }
      }
      if (Array.isArray(node.knowsAbout)) node.knowsAbout.forEach((k) => add(k, 'schema.org knowsAbout'));
    }
  }

  if (/service|solution|what-we-do|offering|treatment|practice-area/i.test(pageUrl)) {
    $('h1, h2, h3, h4').each((_, el) => add($(el).text(), 'services page heading'));
  }
  $('nav a, header a').each((_, el) => {
    const text = cleanText($(el).text(), 60);
    if (text.split(/\s+/).length >= 2 && text.split(/\s+/).length <= 6 && /\b(service|services|repair|install|installation|cleaning|design|consult|consulting|coaching|training|therapy|treatment|care|management|development|marketing|support|solutions?)\b/i.test(text)) {
      add(text, 'site navigation');
    }
  });
  return [...out.values()].slice(0, 14);
}

export function extractTechSignals($, html, pageUrl, durationMs) {
  const lower = String(html || '').toLowerCase();
  const signals = {
    https: pageUrl.startsWith('https://'),
    has_contact_form: $('form').toArray().some((el) => $(el).find('input[type="email"], textarea').length > 0),
    has_booking_link: $('a[href]').toArray().some((el) => /calendly|book|appointment|schedule|booking/i.test(`${$(el).attr('href')} ${$(el).text()}`)),
    has_chat_widget: /intercom|tawk\.to|crisp\.chat|hubspot|drift|zendesk|livechat/i.test(lower),
    has_newsletter_form: $('form').toArray().some((el) => /subscribe|newsletter/i.test($(el).text())),
    has_ecommerce: $('a[href]').toArray().some((el) => /cart|checkout|shop|store/i.test($(el).attr('href') || '')),
    has_analytics: /googletagmanager|gtag\(|google-analytics|segment\.com|fbevents/i.test(lower),
    has_blog: $('a[href]').toArray().some((el) => /\/blog|\/news|\/articles/i.test($(el).attr('href') || '')),
    has_careers_page: $('a[href]').toArray().some((el) => /career|jobs|hiring/i.test($(el).attr('href') || '')),
    has_schema_markup: $('script[type="application/ld+json"]').length > 0,
    has_social_links: $('a[href*="linkedin.com"], a[href*="facebook.com"], a[href*="instagram.com"]').length > 0,
    has_mobile_viewport: $('meta[name="viewport"]').length > 0,
    response_time_ms: durationMs || null,
  };
  return signals;
}

export function pageMeta($) {
  return {
    title: cleanText($('title').first().text(), 200) || null,
    description:
      cleanText($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '', 400) || null,
    keywords: cleanText($('meta[name="keywords"]').attr('content') || '', 300) || null,
    generator: cleanText($('meta[name="generator"]').attr('content') || '', 80) || null,
  };
}

export function findInternalLinks($, pageUrl, keywords, limit = 6) {
  const base = new URL(pageUrl);
  const seen = new Set();
  const out = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    let abs;
    try {
      abs = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (abs.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) return;
    abs.hash = '';
    const url = abs.toString();
    if (seen.has(url)) return;
    const hay = `${abs.pathname} ${$(el).text()}`.toLowerCase();
    const matched = keywords.find((k) => hay.includes(k));
    if (!matched) return;
    seen.add(url);
    out.push({ url, kind: matched });
  });
  return out.slice(0, limit);
}