// Website research: visit the company's own site (robots.txt permitting) and extract
// public business contacts, services and decision makers. Every extracted value keeps its source URL.
import supabase, { nowIso, logActivity, sleep } from './db.js';
import { fetchText } from './http.js';
import { checkRobots } from './robots.js';
import {
  loadHtml,
  cleanText,
  extractEmails,
  extractPhones,
  extractSocials,
  extractDecisionMakers,
  extractServices,
  extractTechSignals,
  pageMeta,
  findInternalLinks,
} from './htmlx.js';
import { validateEmail, emailStatus } from './email-validate.js';
import { upsertContact, refreshLeadContactSummary } from './leads.js';
import { normalizeDomain } from './dedupe.js';

const PAGE_KEYWORDS = [
  'contact', 'about', 'team', 'staff', 'people', 'leadership', 'our-team', 'meet-the-team',
  'services', 'solutions', 'imprint', 'impressum', 'company', 'who-we-are', 'management', 'directors',
];
const MAX_PAGES = 4;

function mergeUnique(list, items, keyFn) {
  const seen = new Set(list.map(keyFn));
  for (const item of items) {
    const key = keyFn(item);
    if (!seen.has(key)) {
      seen.add(key);
      list.push(item);
    }
  }
  return list;
}

function challengeDetected(text) {
  const sample = String(text || '').slice(0, 3000);
  return /just a moment|attention required|cf-chl|are you a robot|verify you are human|enable javascript and cookies/i.test(sample);
}

async function saveResearch(lead, payload) {
  const row = {
    lead_id: lead.id,
    website_url: payload.website_url || lead.website || null,
    status: payload.status,
    http_status: payload.http_status ?? null,
    title: payload.title || null,
    meta_description: payload.meta_description || null,
    about_text: payload.about_text || null,
    emails: payload.emails || [],
    phones: payload.phones || [],
    socials: payload.socials || [],
    services: payload.services || [],
    decision_makers: payload.decision_makers || [],
    tech_signals: payload.tech_signals || {},
    pages: payload.pages || [],
    robots_allowed: payload.robots_allowed ?? null,
    message: payload.message || null,
    fetched_at: nowIso(),
    created_at: nowIso(),
  };
  const { data, error } = await supabase.from('research').insert(row).select().single();
  if (error) throw new Error(error.message);
  return data;
}

export async function researchLead(lead, { userId = null, maxPages = MAX_PAGES } = {}) {
  const website = lead.website || (lead.domain ? `https://${lead.domain}` : null);
  if (!website) {
    const research = await saveResearch(lead, {
      status: 'no_website',
      message: 'No website is recorded for this lead, so no public contacts could be researched.',
    });
    return { research, contacts: [], status: 'no_website' };
  }

  const robots = await checkRobots(website);
  if (!robots.allowed) {
    const research = await saveResearch(lead, {
      status: 'blocked_robots',
      robots_allowed: false,
      message: `robots.txt does not allow crawling this site (${robots.rule || robots.reason}). Research stopped.`,
    });
    return { research, contacts: [], status: 'blocked_robots' };
  }

  const home = await fetchText(website, { timeout: 15000 });
  const pages = [{ url: home.url || website, status: home.status, kind: 'homepage' }];

  if (!home.ok || challengeDetected(home.text)) {
    const status = challengeDetected(home.text) || home.status === 403 || home.status === 401 || home.status === 429 ? 'blocked_access' : 'error';
    const research = await saveResearch(lead, {
      status,
      http_status: home.status || null,
      robots_allowed: true,
      pages,
      website_url: home.url || website,
      message:
        status === 'blocked_access'
          ? `The website refused automated access (HTTP ${home.status || 'challenge page'}). No bypass was attempted.`
          : `The website could not be fetched: ${home.error || `HTTP ${home.status}`}.`,
    });
    return { research, contacts: [], status };
  }

  const agg = {
    emails: [],
    phones: [],
    socials: [],
    services: [],
    decisionMakers: [],
    techSignals: {},
    title: null,
    description: null,
    about: [],
  };

  const parsePage = (html, url, durationMs, isHome) => {
    const $ = loadHtml(html);
    const meta = pageMeta($);
    if (isHome) {
      agg.title = meta.title;
      agg.description = meta.description;
      agg.techSignals = extractTechSignals($, html, url, durationMs);
    }
    mergeUnique(agg.emails, extractEmails($, url), (e) => e.email);
    mergeUnique(agg.phones, extractPhones($, url), (p) => p.phone);
    mergeUnique(agg.socials, extractSocials($, url), (s) => s.network);
    mergeUnique(agg.services, extractServices($, url), (s) => s.name.toLowerCase());
    mergeUnique(agg.decisionMakers, extractDecisionMakers($, url), (d) => `${d.name}|${d.title}`);
    const bodyText = cleanText($('main, #content, article, body').first().text(), 2500);
    if (bodyText) agg.about.push({ url, text: bodyText.slice(0, 1200) });
    return $;
  };

  const $home = parsePage(home.text, home.url || website, home.durationMs, true);
  const internal = findInternalLinks($home, home.url || website, PAGE_KEYWORDS, maxPages + 2)
    .filter((l) => l.url !== (home.url || website))
    .slice(0, maxPages);

  for (const link of internal) {
    const r = await checkRobots(link.url);
    if (!r.allowed) {
      pages.push({ url: link.url, status: 'robots', kind: link.kind });
      continue;
    }
    await sleep(700);
    const res = await fetchText(link.url, { timeout: 12000 });
    pages.push({ url: res.url || link.url, status: res.status, kind: link.kind });
    if (!res.ok || challengeDetected(res.text)) continue;
    parsePage(res.text, res.url || link.url, res.durationMs, false);
  }

  // Validate the syntax of every discovered address (MX is checked in the validation stage).
  const emails = agg.emails.slice(0, 12).map((e) => {
    const v = validateEmail(e.email);
    return { ...e, valid: v.valid, role: v.role, status: emailStatus(v) };
  });

  const research = await saveResearch(lead, {
    status: 'ok',
    website_url: home.url || website,
    http_status: home.status,
    title: agg.title,
    meta_description: agg.description,
    about_text: agg.about.map((a) => a.text).join('\n\n').slice(0, 6000) || null,
    emails,
    phones: agg.phones.slice(0, 6),
    socials: agg.socials,
    services: agg.services.slice(0, 14),
    decision_makers: agg.decisionMakers.slice(0, 10),
    tech_signals: agg.techSignals,
    pages,
    robots_allowed: true,
    message: `${pages.length} page(s) crawled, ${emails.length} public email(s), ${agg.decisionMakers.length} named decision maker(s).`,
  });

  // Persist contacts: named decision makers first, then public mailboxes.
  const contacts = [];
  for (const dm of agg.decisionMakers.slice(0, 10)) {
    const c = await upsertContact(lead.id, {
      name: dm.name,
      title: dm.title,
      role: dm.title,
      is_decision_maker: true,
      source_url: dm.source_url,
      found_at: nowIso(),
    });
    if (c) contacts.push(c);
  }
  for (const e of emails) {
    const c = await upsertContact(lead.id, {
      email: e.email,
      email_status: e.status,
      email_valid: e.valid,
      source_url: e.source_url,
      found_at: nowIso(),
    });
    if (c) contacts.push(c);
  }

  const leadPatch = { updated_at: nowIso(), status: lead.status === 'new' ? 'researched' : lead.status };
  if (!lead.domain) leadPatch.domain = normalizeDomain(website);
  if (!lead.description && agg.description) leadPatch.description = agg.description;
  if (!lead.phone && agg.phones.length) leadPatch.phone = agg.phones[0].phone;
  if (agg.services.length) leadPatch.services = agg.services.slice(0, 14).map((s) => s.name);
  await supabase.from('leads').update(leadPatch).eq('id', lead.id);
  await refreshLeadContactSummary(lead.id);

  await logActivity({
    userId,
    leadId: lead.id,
    entityType: 'research',
    entityId: research.id,
    action: 'researched',
    detail: `Website researched: ${pages.length} page(s), ${emails.length} public email(s)`,
    meta: { website: home.url || website, pages: pages.length },
  });

  return { research, contacts, status: 'ok' };
}

/** Email validation stage: syntax + MX for every unverified contact address. */
export async function validateContacts({ limit = 20, leadIds = null } = {}) {
  let query = supabase.from('contacts').select('*').eq('email_status', 'unverified').not('email', 'is', null).limit(limit);
  if (leadIds?.length) query = query.in('lead_id', leadIds);
  const { data } = await query;
  const contacts = data || [];
  const { validateEmailFull } = await import('./email-validate.js');
  const results = [];
  for (const contact of contacts) {
    const v = await validateEmailFull(contact.email, { mx: true });
    const status = emailStatus(v);
    await supabase
      .from('contacts')
      .update({ email_status: status, email_valid: v.valid && status !== 'mx_missing' })
      .eq('id', contact.id);
    results.push({ id: contact.id, email: contact.email, status, mx: v.mx });
  }
  const touchedLeads = [...new Set(contacts.map((c) => c.lead_id))];
  for (const leadId of touchedLeads) await refreshLeadContactSummary(leadId);
  return { checked: results.length, results };
}