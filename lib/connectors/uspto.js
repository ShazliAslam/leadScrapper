// USPTO Trademark connector - batch/TSDR-ready (no Chromium scraping).
import { fetchText } from '../http.js';
import { result, baseLead } from './util.js';

const TSDR_CASE_BASE = 'https://tsdrapi.uspto.gov/ts/cd/casestatus';

function normalizeSerials(params) {
  const list = Array.isArray(params?.serials) ? params.serials : [];
  const fromKeyword =
    params?.keyword && /^\d{7,8}$/.test(String(params.keyword).trim())
      ? [String(params.keyword).trim()]
      : [];
  const merged = [...list, ...fromKeyword]
    .map((s) => String(s || '').replace(/\D/g, ''))
    .filter((s) => s.length >= 7 && s.length <= 8);
  return [...new Set(merged)];
}

export default {
  slug: 'uspto',
  name: 'USPTO Trademarks (1(b) / 1(a))',
  kind: 'api',
  requiresKey: true,
  keyLabel: 'USPTO ODP / TSDR API Key',
  docsUrl: 'https://data.uspto.gov/',
  notes:
    'Ingests USPTO trademark records from a daily serial/seed batch using TSDR API (USPTO-API-KEY). Prioritizes 1(b) Intent-to-Use filings.',

  async search(params, ctx) {
    const targetLimit = Math.max(1, Math.min(Number(params?.limit) || 75, 100));
    const serials = normalizeSerials(params).slice(0, targetLimit);

    console.log('[uspto] search start', {
      serialsCount: serials.length,
      targetLimit,
      hasApiKey: Boolean(String(ctx?.apiKey || process.env.USPTO_API_KEY || '').trim()),
    });

    if (!serials.length) {
      return result('no_results', {
        message:
          'No USPTO serial numbers provided. Run scripts/uspto_daily_ingest.mjs via GitHub Actions with a daily seed/XML batch (or pass serials).',
      });
    }

    const apiKey = String(ctx?.apiKey || process.env.USPTO_API_KEY || '').trim();
    const headers = { Accept: 'application/json' };
    if (apiKey) {
      headers['USPTO-API-KEY'] = apiKey;
      headers['X-API-KEY'] = apiKey;
    }

    const leads = [];
    const diagnostics = [];

    for (const sn of serials) {
      const url = `${TSDR_CASE_BASE}/sn${sn}/info.json`;
      const res = await fetchText(url, { timeout: 15000, headers, accept: 'application/json' });
      console.log('[uspto] tsdr response', {
        serial: sn,
        ok: res.ok,
        status: res.status ?? null,
        httpStatus: res.httpStatus ?? null,
      });

      if (!res.ok) {
        diagnostics.push({
          serial: sn,
          status: res.status ?? null,
          httpStatus: res.httpStatus ?? null,
        });
        continue;
      }

      let json;
      try {
        json = JSON.parse(res.text);
      } catch {
        diagnostics.push({ serial: sn, error: 'invalid_json' });
        continue;
      }

      const t = json?.trademarks?.[0];
      if (!t) {
        diagnostics.push({ serial: sn, error: 'empty_trademarks_array' });
        continue;
      }

      const status = t?.status || {};
      const basisRaw = JSON.stringify(t?.filingBasis || t?.basis || '').toLowerCase();
      const isIntentToUse = basisRaw.includes('1b') || basisRaw.includes('intent');
      const isUseInCommerce = basisRaw.includes('1a') || basisRaw.includes('use');

      if (params?.onlyIntentToUse && !isIntentToUse) continue;

      const owner = t?.parties?.ownerGroups?.['10']?.[0] || {};
      const markName = status?.markElement || null;
      const companyName = owner?.partyName || markName;
      if (!companyName) continue;

      const filingType = isIntentToUse
        ? '1(b) Intent-to-Use'
        : isUseInCommerce
        ? '1(a) Use in Commerce'
        : 'Trademark Filing';

      leads.push(
        baseLead(
          {
            company_name: companyName,
            website: null,
            city: owner?.city || params?.city || null,
            state: owner?.state || params?.state || null,
            country: owner?.country || 'United States',
            category: `USPTO ${filingType}`,
            description: `Mark: ${markName || 'N/A'} | Serial: ${sn} | Basis: ${filingType}`,
            keywords: ['uspto', 'trademark', isIntentToUse ? '1b intent-to-use' : '1a use-in-commerce'].filter(Boolean),
            source_url: `https://tsdr.uspto.gov/#caseNumber=${sn}&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch`,
            external_id: sn,
          },
          this,
          params
        )
      );
    }

    if (!leads.length) {
      return result('no_results', {
        message: 'USPTO batch returned no records (check serial list or USPTO_API_KEY / TSDR access).',
        meta: { diagnostics: diagnostics.slice(0, 10) },
      });
    }

    return result('ok', {
      leads,
      message: `${leads.length} USPTO trademark lead(s) loaded (cap: ${targetLimit}/run).`,
    });
  },
};
