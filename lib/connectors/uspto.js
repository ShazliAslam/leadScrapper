// USPTO Trademark connector - official TSDR/ODP-compatible lookup (no browser scraping).
import { fetchText } from '../http.js';
import { result, baseLead } from './util.js';

const TSDR_BASE = 'https://tsdrapi.uspto.gov/ts/cd/casestatus';

export default {
  slug: 'uspto',
  name: 'USPTO Trademarks (1(b) / 1(a))',
  kind: 'api',
  requiresKey: false,
  keyLabel: 'USPTO API Key (optional for higher limits)',
  docsUrl: 'https://developer.uspto.gov/',
  notes:
    'Fetches structured USPTO trademark records by serial number or bulk feed. Flags 1(b) Intent-to-Use filings as high-intent brand-launch leads.',

  async search(params, ctx) {
    const apiKey = String(ctx?.apiKey || process.env.USPTO_API_KEY || '').trim();
    const serials = Array.isArray(params?.serials)
      ? params.serials
      : params?.keyword && /^\d{7,8}$/.test(String(params.keyword).trim())
      ? [String(params.keyword).trim()]
      : [];

    if (!serials.length) {
      return result('no_results', {
        message: 'Provide USPTO serial numbers via the daily batch workflow (or enter an 8-digit serial number to test).',
      });
    }

    const headers = { Accept: 'application/json' };
    if (apiKey) headers['USPTO-API-KEY'] = apiKey;

    const leads = [];
    for (const sn of serials.slice(0, params.limit || 20)) {
      const url = `${TSDR_BASE}/sn${sn}/info.json`;
      const res = await fetchText(url, { timeout: 15000, headers, accept: 'application/json' });
      if (!res.ok) continue;

      let json;
      try {
        json = JSON.parse(res.text);
      } catch {
        continue;
      }

      const t = json?.trademarks?.[0];
      if (!t) continue;

      const status = t?.status || {};
      const basis = JSON.stringify(t?.filingBasis || t?.basis || '').toLowerCase();
      const isIntentToUse = basis.includes('1b') || basis.includes('intent');
      const isUseInCommerce = basis.includes('1a') || basis.includes('use');
      const owner = t?.parties?.ownerGroups?.['10']?.[0] || {};
      const companyName = owner?.partyName || status?.markElement || null;
      if (!companyName) continue;

      leads.push(
        baseLead(
          {
            company_name: companyName,
            website: null,
            city: owner?.city || params.city || null,
            state: owner?.state || params.state || null,
            country: owner?.country || 'United States',
            category: isIntentToUse ? 'USPTO 1(b) Intent-to-Use' : isUseInCommerce ? 'USPTO 1(a) Use in Commerce' : 'USPTO Trademark',
            description: `Mark: ${status?.markElement || 'N/A'} | Serial: ${sn} | Filing Basis: ${isIntentToUse ? '1(b) Intent-to-Use' : isUseInCommerce ? '1(a)' : 'Other'}`,
            keywords: [
              'trademark',
              isIntentToUse ? '1b intent-to-use' : '1a use-in-commerce',
              status?.markElement || '',
            ].filter(Boolean),
            source_url: `https://tsdr.uspto.gov/#caseNumber=${sn}&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch`,
            external_id: sn,
          },
          this,
          params
        )
      );
    }

    if (!leads.length) {
      return result('no_results', { message: 'No matching USPTO trademark records returned.' });
    }

    return result('ok', {
      leads,
      message: `${leads.length} USPTO trademark lead(s) loaded.`,
    });
  },
};
