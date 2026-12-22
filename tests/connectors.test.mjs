// Live connector tests. Every directory connector is exercised against the real provider:
// the test asserts that each connector returns a precise, honest status - never invented data.
//   node --test tests/connectors.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTestEnv } from './env.mjs';

loadTestEnv();

const { CONNECTORS, SOURCE_CATALOG } = await import('../lib/connectors/index.js');

const PARAMS = {
  industry: 'Home services',
  category: 'plumber',
  keyword: 'plumber',
  city: 'Austin',
  state: 'TX',
  country: 'United States',
  radius_km: 8,
  limit: 5,
};

const VALID_STATUSES = [
  'ok', 'no_results', 'blocked_robots', 'blocked_access', 'captcha', 'needs_key', 'parse_error', 'error',
];

test('every catalog source has a connector implementation', () => {
  assert.equal(SOURCE_CATALOG.length, 11);
  for (const source of SOURCE_CATALOG) {
    assert.ok(CONNECTORS[source.slug], `missing connector for ${source.slug}`);
    assert.equal(typeof CONNECTORS[source.slug].search, 'function');
  }
});

for (const connector of Object.values(CONNECTORS)) {
  test(`connector ${connector.slug} returns an honest status`, async () => {
    const res = await connector.search(PARAMS, { apiKey: null, config: {} });
    assert.ok(VALID_STATUSES.includes(res.status), `unexpected status ${res.status}`);
    assert.equal(typeof res.message, 'string');
    if (res.status === 'ok') {
      assert.ok(res.leads.length > 0, 'ok status must include leads');
      for (const lead of res.leads) {
        assert.ok(lead.company_name, 'every lead needs a company name');
        assert.equal(lead.source_slug, connector.slug);
        assert.ok(lead.source_url, 'every lead needs its original listing URL');
      }
    } else {
      assert.equal(res.leads.length, 0, `${connector.slug} must not return leads with status ${res.status}`);
    }
    console.log(`  ${connector.slug.padEnd(15)} → ${res.status.padEnd(15)} ${res.message.slice(0, 130)}`);
  });
}