// Discovery orchestrator: runs one connector, applies the profile criteria and daily limit,
// deduplicates across sources and persists genuine leads with full source attribution.
import supabase, { nowIso, todayInTz, logActivity } from './db.js';
import { getConnector } from './connectors/index.js';
import { STATUS_LABELS } from './connectors/util.js';
import { findExistingLead, mergeIntoLead, normalizeDomain, normalizeCompany, dedupeKey } from './dedupe.js';
import { decrypt } from './crypto.js';
import { toArray, toNumber } from './util.js';
import { upsertContact } from './leads.js';
import { getSettings } from './settings.js';
import { matchCatalogEntry, qualifyLeadNeed } from './nicheCatalog.js';

const COUNTRY_ALIASES = {
  usa: 'united states',
  us: 'united states',
  'u.s.': 'united states',
  'u.s.a.': 'united states',
  america: 'united states',
  uk: 'united kingdom',
  'u.k.': 'united kingdom',
  britain: 'united kingdom',
  'great britain': 'united kingdom',
  england: 'united kingdom',
};

const US_STATES = {
  alabama: 'al', alaska: 'ak', arizona: 'az', arkansas: 'ar', california: 'ca', colorado: 'co',
  connecticut: 'ct', delaware: 'de', florida: 'fl', georgia: 'ga', hawaii: 'hi', idaho: 'id',
  illinois: 'il', indiana: 'in', iowa: 'ia', kansas: 'ks', kentucky: 'ky', louisiana: 'la',
  maine: 'me', maryland: 'md', massachusetts: 'ma', michigan: 'mi', minnesota: 'mn', mississippi: 'ms',
  missouri: 'mo', montana: 'mt', nebraska: 'ne', nevada: 'nv', 'new hampshire': 'nh', 'new jersey': 'nj',
  'new mexico': 'nm', 'new york': 'ny', 'north carolina': 'nc', 'north dakota': 'nd', ohio: 'oh',
  oklahoma: 'ok', oregon: 'or', pennsylvania: 'pa', 'rhode island': 'ri', 'south carolina': 'sc',
  'south dakota': 'sd', tennessee: 'tn', texas: 'tx', utah: 'ut', vermont: 'vt', virginia: 'va',
  washington: 'wa', 'west virginia': 'wv', wisconsin: 'wi', wyoming: 'wy',
};

function norm(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function samePlace(a, b, aliases = null) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true; // unknown -> cannot verify -> do not filter out
  if (x === y) return true;
  const ax = aliases ? aliases[x] || x : x;
  const ay = aliases ? aliases[y] || y : y;
  if (ax === ay) return true;
  const stateCode = (v) => US_STATES[v] || v;
  if (aliases === US_STATES && stateCode(ax) === stateCode(ay)) return true;
  return ax.includes(ay) || ay.includes(ax);
}

const SIZE_RANGES = {
  '1-10': [1, 10],
  '11-50': [11, 50],
  '51-200': [51, 200],
  '201-500': [201, 500],
  '500+': [501, 1000000],
};

export function sizeMatches(range, count) {
  const r = SIZE_RANGES[range];
  if (!r) return true;
  return count >= r[0] && count <= r[1];
}

export function applyCriteria(candidate, profile) {
  if (!profile) return { pass: true, reasons: [] };
  const reasons = [];
  const hay = [
    candidate.company_name,
    candidate.category,
    candidate.description,
    (candidate.keywords || []).join(' '),
    (candidate.services || []).join(' '),
  ]
    .join(' ')
    .toLowerCase();

  const include = (profile.include_criteria || []).map((s) => String(s).toLowerCase()).filter(Boolean);
  const exclude = (profile.exclude_criteria || []).map((s) => String(s).toLowerCase()).filter(Boolean);
  if (include.length && !include.some((k) => hay.includes(k))) {
    reasons.push(`no inclusion keyword matched (${include.join(', ')})`);
  }
  if (exclude.length && exclude.some((k) => hay.includes(k))) {
    reasons.push(`matched an exclusion keyword (${exclude.join(', ')})`);
  }
  if (profile.country && candidate.country && !samePlace(candidate.country, profile.country, COUNTRY_ALIASES)) {
    reasons.push(`country "${candidate.country}" is outside the profile`);
  }
  if (profile.state && candidate.state && !samePlace(candidate.state, profile.state, US_STATES)) {
    reasons.push(`state "${candidate.state}" is outside the profile`);
  }
  if (profile.city && candidate.city && !samePlace(candidate.city, profile.city)) {
    reasons.push(`city "${candidate.city}" is outside the profile`);
  }
  if (profile.size && candidate.employee_count != null && !sizeMatches(profile.size, candidate.employee_count)) {
    reasons.push(`size ${candidate.employee_count} is outside ${profile.size}`);
  }
  return { pass: reasons.length === 0, reasons };
}

export function normalizeProfile(profile) {
  if (!profile) return null;
  return {
    ...profile,
    keywords: toArray(profile.keywords).map(String),
    include_criteria: toArray(profile.include_criteria).map(String),
    exclude_criteria: toArray(profile.exclude_criteria).map(String),
    sources: toArray(profile.sources).map(String),
    serials: toArray(profile.serials).map(String),
    daily_limit: toNumber(profile.daily_limit, 20),
    radius_km: toNumber(profile.radius_km, 10),
    enabled: profile.enabled !== false,
  };
}

export async function getSource(slug) {
  const { data } = await supabase.from('sources').select('*').eq('slug', slug).limit(1);
  return data?.[0] || null;
}

export function sourceApiKey(source) {
  const enc = source?.config?.api_key_enc;
  if (enc) return decrypt(enc);

  if (source?.slug === 'yelp') {
    return process.env.YELP_API_KEY || null;
  }
  if (source?.slug === 'foursquare') {
    return process.env.FOURSQUARE_API_KEY || process.env.FSQ_API_KEY || null;
  }
  if (source?.slug === 'google_places') {
    return process.env.GOOGLE_PLACES_API_KEY || null;
  }
  if (source?.slug === 'uspto') {
    return process.env.USPTO_API_KEY || null;
  }

  return null;
}

async function updateSourceStatus(slug, patch) {
  await supabase.from('sources').update(patch).eq('slug', slug);
}

export async function leadsDiscoveredToday(profileId, timezone) {
  if (!profileId) return 0;
  const today = todayInTz(timezone);
  const { count } = await supabase
    .from('leads')
    .select('id', { count: 'exact', head: true })
    .eq('profile_id', profileId)
    .gte('discovered_at', `${today}T00:00:00.000Z`);
  return count || 0;
}

/**
 * Run one connector for one profile.
 * @returns {Promise<object>} structured result including inserted/duplicate/filtered counts
 */
export async function runSourceDiscovery({ sourceSlug, profile, limit = 20, userId = null, dryRun = false, ignoreEnabled = false }) {
  const connector = getConnector(sourceSlug);
  if (!connector) return { source: sourceSlug, status: 'error', message: 'No connector implementation for this source.' };

  let source = await getSource(sourceSlug);
  if (!source) {
    if (ignoreEnabled) {
      source = {
        slug: sourceSlug,
        name: connector.name || sourceSlug,
        enabled: true,
        config: {},
      };
    } else {
      return { source: sourceSlug, status: 'error', message: 'Unknown discovery source.' };
    }
  }

  if (!source.enabled && !ignoreEnabled) {
    await updateSourceStatus(sourceSlug, { last_run_at: nowIso(), last_status: 'disabled', last_message: 'Source is disabled.' });
    return { source: sourceSlug, name: source.name, status: 'disabled', message: 'Source is disabled.', leads: [] };
  }
  const cfg = normalizeProfile(profile);

  const settings = await getSettings();
  let remaining = Number(limit) || 20;
  if (cfg?.daily_limit) {
    const used = await leadsDiscoveredToday(cfg.id, settings.timezone);
    remaining = Math.min(remaining, Math.max(0, cfg.daily_limit - used));
    if (remaining <= 0) {
      const message = `Daily limit of ${cfg.daily_limit} leads for "${cfg.name}" has been reached today.`;
      await updateSourceStatus(sourceSlug, { last_run_at: nowIso(), last_status: 'daily_limit', last_message: message });
      return { source: sourceSlug, name: source.name, status: 'daily_limit', message, leads: [] };
    }
  }

  const params = {
    industry: cfg?.industry || null,
    category: cfg?.category || null,
    keyword: (cfg?.keywords || [])[0] || cfg?.category || cfg?.industry || null,
    city: cfg?.city || null,
    state: cfg?.state || null,
    country: cfg?.country || null,
    radius_km: cfg?.radius_km || 10,
    limit: remaining,
    serials: toArray(cfg?.serials || profile?.serials || []).map(String),
  };

  let res;
  try {
    res = await connector.search(params, { apiKey: sourceApiKey(source), config: source.config || {} });
  } catch (err) {
    res = { status: 'error', leads: [], message: `Connector error: ${err.message}` };
  }

  const summary = {
    source: sourceSlug,
    name: source.name,
    status: res.status,
    statusLabel: STATUS_LABELS[res.status] || res.status,
    message: res.message || '',
    url: res.url || null,
    httpStatus: res.httpStatus ?? null,
    robots: res.robots || null,
    fetched: (res.leads || []).length,
    inserted: 0,
    duplicates: 0,
    filtered: 0,
    insertedIds: [],
    leadPreview: dryRun ? (res.leads || []).slice(0, 5) : [],
  };

  if (res.status === 'ok' && res.leads?.length && !dryRun) {
    for (const candidate of res.leads) {
      if (summary.inserted >= remaining) break;
      const { pass, reasons } = applyCriteria(candidate, cfg);
      if (!pass) {
        summary.filtered += 1;
        summary.filterReasons = summary.filterReasons || [];
        if (summary.filterReasons.length < 3) summary.filterReasons.push(`${candidate.company_name}: ${reasons.join('; ')}`);
        continue;
      }

      const catalogEntry = matchCatalogEntry(candidate, cfg);
      const qualification = qualifyLeadNeed(candidate, catalogEntry);

      const { lead: existing, matchedOn } = await findExistingLead(candidate);
      if (existing) {
        await mergeIntoLead(existing, candidate, cfg?.id);
        await supabase
          .from('leads')
          .update({
            recommended_offer: existing.recommended_offer || qualification.recommended_offer,
            need_score: Math.max(Number(existing.need_score || 0), qualification.need_score),
            need_signals: existing.need_signals?.length ? existing.need_signals : qualification.need_signals,
          })
          .eq('id', existing.id);
        summary.duplicates += 1;
        summary.duplicateExample = summary.duplicateExample || `${candidate.company_name} matched an existing lead by ${matchedOn}`;
        continue;
      }

      const domain = normalizeDomain(candidate.website);
      const normalizedName = normalizeCompany(candidate.company_name);
      const { data: created, error } = await supabase
        .from('leads')
        .insert({
          company_name: candidate.company_name,
          normalized_name: normalizedName,
          domain,
          website: candidate.website || null,
          industry: candidate.industry || cfg?.industry || null,
          category: candidate.category || cfg?.category || null,
          country: candidate.country || cfg?.country || null,
          state: candidate.state || cfg?.state || null,
          city: candidate.city || cfg?.city || null,
          address: candidate.address || null,
          postal_code: candidate.postal_code || null,
          phone: candidate.phone || null,
          description: candidate.description || null,
          services: candidate.services || [],
          keywords: candidate.keywords || [],
          employee_count: candidate.employee_count ?? null,
          latitude: candidate.latitude ?? null,
          longitude: candidate.longitude ?? null,
          recommended_offer: qualification.recommended_offer,
          need_score: qualification.need_score,
          need_signals: qualification.need_signals,
          source_slug: candidate.source_slug,
          source_name: candidate.source_name,
          source_url: candidate.source_url || null,
          external_id: candidate.external_id || null,
          source_refs: [
            {
              source_slug: candidate.source_slug,
              source_name: candidate.source_name,
              source_url: candidate.source_url || null,
              profile_id: cfg?.id || null,
              discovered_at: candidate.discovered_at,
            },
          ],
          profile_id: cfg?.id || null,
          status: 'new',
          stage: 'discovered',
          email: candidate.email || null,
          dedupe_key: dedupeKey({ domain, normalized_name: normalizedName, city: candidate.city, country: candidate.country }),
          discovered_at: candidate.discovered_at || nowIso(),
          created_at: nowIso(),
          updated_at: nowIso(),
        })
        .select()
        .single();

      if (error) {
        summary.errors = summary.errors || [];
        summary.errors.push(`${candidate.company_name}: ${error.message}`);
        continue;
      }
      summary.inserted += 1;
      summary.insertedIds.push(created.id);

      if (candidate.email) {
        await upsertContact(created.id, {
          email: candidate.email,
          phone: candidate.phone,
          source_url: candidate.source_url,
          found_at: candidate.discovered_at,
        });
      }
      await logActivity({
        userId,
        leadId: created.id,
        entityType: 'lead',
        entityId: created.id,
        action: 'discovered',
        detail: `${created.company_name} discovered via ${source.name}`,
        meta: {
          source: sourceSlug,
          url: candidate.source_url,
          profile_id: cfg?.id || null,
          need_score: qualification.need_score,
          recommended_offer: qualification.recommended_offer,
        },
      });
    }
  }

  await updateSourceStatus(sourceSlug, {
    last_run_at: nowIso(),
    last_status: res.status,
    last_message: summary.message || STATUS_LABELS[res.status] || res.status,
    last_http_status: res.httpStatus ?? null,
    last_url: res.url || null,
  });

  if (!dryRun && res.status === 'ok') {
    const { count } = await supabase.from('leads').select('id', { count: 'exact', head: true }).eq('source_slug', sourceSlug);
    await updateSourceStatus(sourceSlug, { total_leads: count || 0 });
  }

  return summary;
}

/** Run every enabled source of a profile (or an explicit list of sources). */
export async function runProfileDiscovery({ profile, sourceSlugs, limitPerSource = 15, userId = null, dryRun = false }) {
  const cfg = normalizeProfile(profile);
  const { data: sources } = await supabase.from('sources').select('*');
  const list = sources || [];
  const wanted = sourceSlugs?.length
    ? list.filter((s) => sourceSlugs.includes(s.slug))
    : cfg.sources.length
    ? list.filter((s) => cfg.sources.includes(s.slug))
    : list.filter((s) => s.enabled);

  const results = [];
  for (const source of wanted) {
    results.push(
      await runSourceDiscovery({ sourceSlug: source.slug, profile: cfg, limit: limitPerSource, userId, dryRun })
    );
  }
  const totals = results.reduce(
    (acc, r) => ({
      fetched: acc.fetched + (r.fetched || 0),
      inserted: acc.inserted + (r.inserted || 0),
      duplicates: acc.duplicates + (r.duplicates || 0),
      filtered: acc.filtered + (r.filtered || 0),
    }),
    { fetched: 0, inserted: 0, duplicates: 0, filtered: 0 }
  );
  return { results, totals };
}
