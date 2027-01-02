import fs from 'node:fs';
import path from 'node:path';
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { findExistingLead, mergeIntoLead, normalizeDomain, normalizeCompany, dedupeKey } from '../lib/dedupe.js';
import { NICHE_CATALOG } from '../lib/nicheCatalog.js';

const DEFAULT_NICHES = (
  process.env.NICHE_KEYWORDS ||
  'kitchen hood,hood cleaning,grease duct,backflow,cross connection,elevator,car rental,auto rental,van hire,fleet,property,real estate,realtor,builder,apartment,dental,dentist,clinic,senior living,assisted living,bakery,cafe,restaurant,salon,barber,beauty,bag,handbag,boutique'
)
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const LIMIT = Math.max(1, Math.min(Number(process.env.DAILY_LEAD_LIMIT) || 75, 200));

function decodeXml(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function getTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXml(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')) : '';
}

function parseOwnerAndLocation(rawOwner = '', fallback = {}) {
  const raw = String(rawOwner || '').trim();
  const [companyPart = '', addressPart = ''] = raw.split(';').map((s) => s.trim());

  const cleanedCompany =
    companyPart
      .replace(/\s*\((LIMITED LIABILITY COMPANY|CORPORATION|COMPANY|PARTNERSHIP|INDIVIDUAL|LIMITED CORPORATION|AKTIEBOLAG|SOCIETE A RESPONSABILITE LIMITEE)[^)]*\)/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || raw;

  const addrParts = addressPart
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const parsedCountry = addrParts.length > 1 ? addrParts[addrParts.length - 1] : null;
  const stateZip = addrParts.length > 2 ? addrParts[addrParts.length - 2] : '';
  const parsedCity = addrParts.length > 3 ? addrParts[addrParts.length - 3] : null;

  const postalMatch = stateZip.match(/\b[A-Z0-9]{3,10}(?:-[A-Z0-9]{3,4})?\b/i);
  const parsedPostal = postalMatch ? postalMatch[0] : null;
  const parsedState = stateZip ? stateZip.replace(/\b\d{5}(?:-\d{4})?\b/g, '').trim() || null : null;

  const rawCountry = String(fallback.country || '').trim();
  const countryIsPlaceholder = !rawCountry || /^uspto\b/i.test(rawCountry);

  return {
    company_name: cleanedCompany,
    address: addressPart || fallback.address || null,
    city: fallback.city || parsedCity || null,
    state: fallback.state || parsedState || null,
    postal_code: fallback.postal_code || parsedPostal || null,
    country: !countryIsPlaceholder ? rawCountry : parsedCountry || 'United States',
  };
}

function matchCatalogOffer(text = '', keywords = []) {
  const hay = `${text} ${keywords.join(' ')}`.toLowerCase();

  for (const entry of NICHE_CATALOG || []) {
    const terms = [entry.niche, ...(entry.aliases || [])]
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean);

    if (terms.some((t) => hay.includes(t))) {
      return {
        recommended_offer: entry.offer || 'Website, Branding & Launch Setup',
        need_score: Number.isFinite(Number(entry.baseNeed)) ? Number(entry.baseNeed) : 90,
        matched_niche: entry.niche,
      };
    }
  }

  return {
    recommended_offer: 'Website, Branding & Launch Setup',
    need_score: 75,
    matched_niche: 'general',
  };
}

function parseXmlCases(xmlText) {
  const blocks = xmlText.match(/<case-file[\s\S]*?<\/case-file>/gi) || [];
  const records = [];

  for (const block of blocks) {
    const serial = getTag(block, 'serial-number');
    const mark = getTag(block, 'mark-identification');
    const owner = getTag(block, 'party-name') || mark;
    const city = getTag(block, 'city');
    const state = getTag(block, 'state');
    const country = getTag(block, 'country') || 'United States';
    const description = getTag(block, 'text') || getTag(block, 'case-file-statement');
    const lower = block.toLowerCase();

    const is1b =
      lower.includes('<filing-current-no-basis-in>f</filing-current-no-basis-in>') === false &&
      (lower.includes('<filing-basis-itu-in>t</filing-basis-itu-in>') ||
        lower.includes('intent to use') ||
        lower.includes('1(b)'));

    if (!serial || !owner) continue;

    const loc = parseOwnerAndLocation(owner, { city, state, country });

    records.push({
      external_id: serial.replace(/\D/g, ''),
      company_name: loc.company_name,
      mark_name: mark || loc.company_name,
      address: loc.address,
      city: loc.city,
      state: loc.state,
      postal_code: loc.postal_code,
      country: loc.country,
      description: `Mark: ${mark || 'N/A'} | Serial: ${serial} | ${description}`.slice(0, 500),
      is1b,
      basis: is1b ? '1(b) Intent-to-Use' : '1(a) / Other',
    });
  }
  return records;
}

function parseCsvCases(csvText) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (row) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"' && row[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const pick = (cols, names) => {
    const idx = headers.findIndex((h) => names.some((n) => h.includes(n)));
    return idx >= 0 ? cols[idx] || '' : '';
  };

  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const serial = pick(cols, ['serial']).replace(/\D/g, '');
    const mark = pick(cols, ['wordmark', 'word mark', 'mark']);
    const owner = pick(cols, ['ownerfulltext', 'owner', 'applicant', 'party']) || mark;
    const gs = pick(cols, ['goods', 'services', 'description']);
    const basisRaw = pick(cols, ['basis', 'filing']).toLowerCase();
    const is1b = !basisRaw || basisRaw.includes('1b') || basisRaw.includes('1(b)') || basisRaw.includes('intent');

    if (!owner) continue;

    const loc = parseOwnerAndLocation(owner, {
      city: pick(cols, ['city']) || null,
      state: pick(cols, ['state']) || null,
      postal_code: pick(cols, ['postal', 'zip']) || null,
      country: pick(cols, ['country']) || 'United States',
    });

    records.push({
      external_id: serial || `${i}`,
      company_name: loc.company_name,
      mark_name: mark || loc.company_name,
      address: loc.address,
      city: loc.city,
      state: loc.state,
      postal_code: loc.postal_code,
      country: loc.country,
      description: `Mark: ${mark || 'N/A'} | Serial: ${serial || 'N/A'} | ${gs}`.slice(0, 500),
      is1b,
      basis: is1b ? '1(b) Intent-to-Use' : '1(a) / Other',
    });
  }
  return records;
}

function matchesNiche(rec, niches) {
  if (!niches.length) return { ok: true, matched: [] };
  const hay = `${rec.company_name} ${rec.mark_name} ${rec.description}`.toLowerCase();
  const matched = niches.filter((k) => hay.includes(k));
  return { ok: matched.length > 0, matched };
}

async function run() {
  const xmlPath = path.resolve('data/uspto-daily.xml');
  const csvPath = path.resolve('data/uspto-export.csv');

  let rawRecords = [];
  let inputUsed = null;

  if (fs.existsSync(xmlPath)) {
    inputUsed = 'data/uspto-daily.xml';
    rawRecords = parseXmlCases(fs.readFileSync(xmlPath, 'utf8'));
  } else if (fs.existsSync(csvPath)) {
    inputUsed = 'data/uspto-export.csv';
    rawRecords = parseCsvCases(fs.readFileSync(csvPath, 'utf8'));
  } else {
    console.log(
      JSON.stringify(
        {
          source: 'uspto',
          status: 'skipped',
          message:
            'No input file found. Add data/uspto-daily.xml or data/uspto-export.csv (from tmsearch export) to ingest 1(b) Intent-to-Use leads.',
        },
        null,
        2
      )
    );
    return;
  }

  let inserted = 0;
  let duplicates = 0;
  let filtered = 0;

  for (const rec of rawRecords) {
    if (inserted >= LIMIT) break;
    if (!rec.is1b) {
      filtered++;
      continue;
    }

    const niche = matchesNiche(rec, DEFAULT_NICHES);
    if (!niche.ok) {
      filtered++;
      continue;
    }

    const catalog = matchCatalogOffer(`${rec.mark_name} ${rec.description}`, niche.matched);
    const needSignals = Array.from(new Set(['uspto', 'trademark', '1b intent-to-use', ...niche.matched, catalog.matched_niche]));

    const candidate = {
      company_name: rec.company_name,
      website: null,
      address: rec.address,
      city: rec.city,
      state: rec.state,
      postal_code: rec.postal_code,
      country: rec.country,
      category: `USPTO ${rec.basis}`,
      description: rec.description,
      keywords: needSignals,
      source_slug: 'uspto',
      source_name: 'USPTO Trademarks (1(b) / 1(a))',
      source_url: rec.external_id
        ? `https://tsdr.uspto.gov/#caseNumber=${rec.external_id}&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch`
        : null,
      external_id: rec.external_id,
      discovered_at: nowIso(),
    };

    const { lead: existing } = await findExistingLead(candidate);
    if (existing) {
      await mergeIntoLead(existing, candidate, null);
      duplicates++;
      continue;
    }

    const normalizedName = normalizeCompany(candidate.company_name);
    const domain = normalizeDomain(candidate.website);
    const needScore = Math.min(99, Math.max(catalog.need_score, 65 + niche.matched.length * 5));

    const { data: created, error } = await supabase
      .from('leads')
      .insert({
        company_name: candidate.company_name,
        normalized_name: normalizedName,
        domain,
        website: null,
        category: candidate.category,
        country: candidate.country,
        state: candidate.state,
        city: candidate.city,
        address: candidate.address,
        postal_code: candidate.postal_code,
        description: candidate.description,
        keywords: candidate.keywords,
        need_signals: needSignals,
        need_score: needScore,
        recommended_offer: catalog.recommended_offer,
        source_slug: 'uspto',
        source_name: candidate.source_name,
        source_url: candidate.source_url,
        external_id: candidate.external_id,
        status: 'new',
        stage: 'discovered',
        dedupe_key: dedupeKey({
          domain,
          normalized_name: normalizedName,
          city: candidate.city,
          country: candidate.country,
        }),
        discovered_at: nowIso(),
        created_at: nowIso(),
        updated_at: nowIso(),
      })
      .select()
      .single();

    if (error) {
      console.error('[uspto] insert failed:', rec.company_name, error.message);
      continue;
    }

    inserted++;
    await logActivity({
      leadId: created.id,
      entityType: 'lead',
      entityId: created.id,
      action: 'discovered',
      detail: `${created.company_name} ingested from ${inputUsed} (1(b) Intent-to-Use)`,
      meta: {
        source: 'uspto',
        matchedNiches: niche.matched,
        matchedCatalogNiche: catalog.matched_niche,
        recommended_offer: catalog.recommended_offer,
        need_score: needScore,
      },
    });
  }

  console.log(
    JSON.stringify(
      {
        source: 'uspto',
        status: 'ok',
        input: inputUsed,
        total_in_file: rawRecords.length,
        inserted,
        duplicates,
        filtered,
        niches: DEFAULT_NICHES,
      },
      null,
      2
    )
  );
}

run().catch((err) => {
  console.error('[uspto] fatal:', err);
  process.exit(1);
});
