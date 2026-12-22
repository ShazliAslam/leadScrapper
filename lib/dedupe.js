// Deduplication across sources by normalized email, domain and company identity.
import supabase from './db.js';
import { normalizeEmail } from './email-validate.js';

const LEGAL_SUFFIXES =
  /\b(llc|l\.l\.c|inc|incorporated|corp|corporation|co|company|ltd|limited|llp|lp|plc|gmbh|ag|bv|nv|sa|srl|sl|pty|pllc|pc|pa|group|holdings|and|the|of)\b/g;

export function normalizeDomain(input) {
  if (!input) return null;
  let value = String(input).trim().toLowerCase();
  if (!value) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = url.hostname.replace(/^www\./, '');
    if (!host.includes('.')) return null;
    return host;
  } catch {
    return null;
  }
}

export function normalizeCompany(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s]/g, ' ')
    .replace(LEGAL_SUFFIXES, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function dedupeKey({ domain, normalized_name, city, country }) {
  if (domain) return `d:${domain}`;
  return `n:${normalized_name || ''}|${(city || '').toLowerCase()}|${(country || '').toLowerCase()}`;
}

/**
 * Look for an existing lead matching the candidate by domain, contact email or company identity.
 * @returns {Promise<{lead:object|null, matchedOn:string|null}>}
 */
export async function findExistingLead(candidate) {
  const domain = normalizeDomain(candidate.website || candidate.domain);
  if (domain) {
    const { data } = await supabase.from('leads').select('*').eq('domain', domain).limit(1);
    if (data && data.length) return { lead: data[0], matchedOn: 'domain' };
  }

  const emails = [];
  if (candidate.email) emails.push(normalizeEmail(candidate.email));
  for (const c of candidate.contacts || []) if (c.email) emails.push(normalizeEmail(c.email));
  const validEmails = [...new Set(emails.filter(Boolean))];
  if (validEmails.length) {
    const { data: contacts } = await supabase
      .from('contacts')
      .select('lead_id,email')
      .in('email', validEmails)
      .limit(5);
    if (contacts && contacts.length) {
      const { data: leads } = await supabase
        .from('leads')
        .select('*')
        .in('id', contacts.map((c) => c.lead_id))
        .limit(1);
      if (leads && leads.length) return { lead: leads[0], matchedOn: 'email' };
    }
    const { data: byEmail } = await supabase.from('leads').select('*').in('email', validEmails).limit(1);
    if (byEmail && byEmail.length) return { lead: byEmail[0], matchedOn: 'email' };
  }

  const normalized = normalizeCompany(candidate.company_name);
  if (normalized && normalized.length > 2) {
    let query = supabase.from('leads').select('*').eq('normalized_name', normalized);
    if (candidate.city) query = query.ilike('city', candidate.city);
    const { data } = await query.limit(1);
    if (data && data.length) return { lead: data[0], matchedOn: 'company identity' };
  }

  return { lead: null, matchedOn: null };
}

/** Merge a new source attribution into a lead, and fill fields that were previously null. */
export async function mergeIntoLead(lead, candidate, profileId) {
  const refs = Array.isArray(lead.source_refs) ? [...lead.source_refs] : [];
  const already = refs.some((r) => r.source_slug === candidate.source_slug && r.source_url === candidate.source_url);
  if (!already) {
    refs.push({
      source_slug: candidate.source_slug,
      source_name: candidate.source_name,
      source_url: candidate.source_url || null,
      profile_id: profileId || null,
      discovered_at: candidate.discovered_at || new Date().toISOString(),
    });
  }
  const patch = { source_refs: refs, updated_at: new Date().toISOString() };
  const fill = (field, value) => {
    if (value && !lead[field]) patch[field] = value;
  };
  fill('website', candidate.website);
  fill('phone', candidate.phone);
  fill('email', candidate.email);
  fill('description', candidate.description);
  fill('address', candidate.address);
  fill('postal_code', candidate.postal_code);
  fill('category', candidate.category);
  if (!lead.domain && candidate.website) patch.domain = normalizeDomain(candidate.website);

  const { data } = await supabase.from('leads').update(patch).eq('id', lead.id).select().single();
  return data || { ...lead, ...patch };
}