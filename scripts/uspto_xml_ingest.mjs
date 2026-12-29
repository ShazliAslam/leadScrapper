import fs from 'node:fs';
import path from 'node:path';
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { findExistingLead, mergeIntoLead, normalizeDomain, normalizeCompany, dedupeKey } from '../lib/dedupe.js';

const DEFAULT_NICHES = (
  process.env.NICHE_KEYWORDS ||
  'saas,software,ai,agency,ecommerce,dental,clinic,fitness,restaurant,real estate,consulting'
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

    records.push({
      external_id: serial.replace(/\D/g, ''),
      company_name: owner,
      mark_name: mark || owner,
      city: city || null,
      state: state || null,
      country,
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
    const mark = pick(cols, ['word mark', 'mark']);
    const owner = pick(cols, ['owner', 'applicant', 'party']) || mark;
    const gs = pick(cols, ['goods', 'services', 'description']);
    const basisRaw = pick(cols, ['basis', 'filing']).toLowerCase();
    const is1b = !basisRaw || basisRaw.includes('1b') || basisRaw.includes('1(b)') || basisRaw.includes('intent');

    if (!owner) continue;
    records.push({
      external_id: serial || `${i}`,
      company_name: owner,
      mark_name: mark || owner,
      city: pick(cols, ['city']) || null,
      state: pick(cols, ['state']) || null,
      country: pick(cols, ['country']) || 'United States',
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

    const candidate = {
      company_name: rec.company_name,
      website: null,
      city: rec.city,
      state: rec.state,
      country: rec.country,
      category: `USPTO ${rec.basis}`,
      description: rec.description,
      keywords: ['uspto', 'trademark', '1b intent-to-use', ...niche.matched],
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
    const needScore = Math.min(95, 65 + niche.matched.length * 10);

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
        description: candidate.description,
        keywords: candidate.keywords,
        need_score: needScore,
        recommended_offer: 'Website, Branding & Launch Setup',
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
      meta: { source: 'uspto', matchedNiches: niche.matched, need_score: needScore },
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
