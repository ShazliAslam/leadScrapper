// Hotfrog connector - public business directory.
// robots.txt for www.hotfrog.com allows /search/ (only /search/ankh/ is disallowed),
// so listings are fetched politely at one request per run and parsed from the public markup.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead, parseAddressString, slugify } from './util.js';

const HOSTS = { US: 'https://www.hotfrog.com', UK: 'https://www.hotfrog.co.uk', AU: 'https://www.hotfrog.com.au' };

function countryHost(country) {
  const c = String(country || '').toLowerCase();
  if (c === 'uk' || c === 'united kingdom' || c === 'great britain' || c === 'england') return HOSTS.UK;
  if (c === 'australia' || c === 'au') return HOSTS.AU;
  return HOSTS.US;
}

function buildSearchUrls(params) {
  const host = countryHost(params.country);
  const keyword = slugify(params.category || params.keyword || params.industry);
  const city = slugify(params.city);
  const state = slugify(params.state);
  const urls = [];
  if (city && state) urls.push(`${host}/search/${encodeURIComponent(`${city},-${state}`)}/${encodeURIComponent(keyword)}`);
  if (city) urls.push(`${host}/search/${encodeURIComponent(city)}/${encodeURIComponent(keyword)}`);
  if (state) urls.push(`${host}/search/${encodeURIComponent(state)}/${encodeURIComponent(keyword)}`);
  urls.push(`${host}/search/${encodeURIComponent(keyword)}`);
  return [...new Set(urls)];
}

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.entity').each((_, el) => {
    const $el = $(el);
    const $title = $el.find('.entity-title a').first();
    const name = cleanText($title.text(), 120);
    if (!name) return;
    const href = $title.attr('href');
    const address = cleanText($el.find('.entity-address span').first().text(), 200) || null;
    const parsed = parseAddressString(address);
    const phone = $el.find('a[href^="tel:"]').first().attr('href');
    const email = $el.find('a[href^="mailto:"]').first().attr('href');
    const website = $el.find('a.has-icon--website').first().attr('href');
    leads.push(
      baseLead(
        {
          company_name: name,
          website: website ? website.trim() : null,
          phone: phone ? phone.replace(/^tel:/i, '').trim() : null,
          email: email ? decodeURIComponent(email.replace(/^mailto:/i, '').split('?')[0]).trim().toLowerCase() : null,
          address,
          city: parsed.city || params.city || null,
          state: parsed.state || params.state || null,
          postal_code: parsed.postal_code || null,
          country: parsed.country || params.country || null,
          category: cleanText($el.find('.entity-categories').first().text(), 120) || null,
          description: cleanText($el.find('.entity-desc p').first().text(), 500) || null,
          keywords: $el
            .find('.entity-tags span')
            .toArray()
            .map((s) => cleanText($(s).text(), 40))
            .filter(Boolean),
          services: $el
            .find('.entity-tags span')
            .toArray()
            .map((s) => cleanText($(s).text(), 40))
            .filter(Boolean),
          source_url: href ? new URL(href, pageUrl).toString() : pageUrl,
          external_id: href ? href.split('/')[2] || null : null,
          raw: { verified: $el.find('.verified').length > 0 },
        },
        connector,
        params
      )
    );
  });
  return leads;
}

export default {
  slug: 'hotfrog',
  name: 'Hotfrog',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.hotfrog.com/',
  notes:
    'Public directory. robots.txt allows /search/ for all agents (only /search/ankh/ is disallowed). One polite request per run, crawl-delay respected. Listings expose name, address, category, description, phone, email and website.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const urls = buildSearchUrls(params);
    const attempts = [];

    for (const url of urls) {
      const res = await guardedFetch(url, { timeout: 15000 });
      if (res.blocked === 'robots') {
        return result('blocked_robots', {
          url,
          robots: res.robots,
          message: `robots.txt disallows this path (${res.robots.rule || res.robots.reason}). Automation stopped.`,
        });
      }
      if (res.blocked === 'captcha' || res.blocked === 'access') {
        return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
          url,
          httpStatus: res.status,
          robots: res.robots,
          message: `Hotfrog returned a bot challenge (${res.hint || `HTTP ${res.status}`}). We do not bypass challenges - configure an authorized data provider instead.`,
        });
      }
      if (!res.ok) {
        attempts.push(`${url} → HTTP ${res.status}${res.error ? ` (${res.error})` : ''}`);
        continue;
      }

      const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
      if (!leads.length) {
        return result('parse_error', {
          url: res.url,
          httpStatus: res.status,
          robots: res.robots,
          message: 'Hotfrog returned a page without any listing elements - either no matches for this search, or the markup changed.',
        });
      }
      return result('ok', {
        leads,
        url: res.url,
        httpStatus: res.status,
        robots: res.robots,
        message: `${leads.length} listings parsed from Hotfrog search results.`,
      });
    }

    return result('error', { message: `Hotfrog search failed: ${attempts.join('; ') || 'no reachable search URL'}` });
  },
};