// Unit tests for the critical, pure logic: robots.txt evaluation, deduplication,
// email validation, criteria filtering, qualification tiers, reply classification and encryption.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTestEnv } from './env.mjs';

loadTestEnv();

const { checkRobots, clearRobotsCache } = await import('../lib/robots.js');
const { normalizeDomain, normalizeCompany, dedupeKey } = await import('../lib/dedupe.js');
const { validateEmail, emailStatus, normalizeEmail } = await import('../lib/email-validate.js');
const { applyCriteria, sizeMatches } = await import('../lib/discovery.js');
const { tierFor } = await import('../lib/qualify.js');
const { classifyReply } = await import('../lib/replies.js');
const { encrypt, decrypt, mask } = await import('../lib/crypto.js');
const { parseAddressString, slugify } = await import('../lib/connectors/util.js');
const { loadHtml, extractEmails, extractPhones, extractDecisionMakers, extractServices } = await import('../lib/htmlx.js');
const { withinWindow } = await import('../lib/sending.js');

test('robots.txt: bbb.org disallows query-string searches', async () => {
  clearRobotsCache();
  const res = await checkRobots('https://www.bbb.org/search?find_text=plumber&find_loc=Austin');
  assert.equal(res.allowed, false, `expected disallowed, got ${JSON.stringify(res)}`);
  assert.match(res.rule || '', /disallow/);
});

test('robots.txt: yelp.com disallows everything for unknown agents', async () => {
  const res = await checkRobots('https://www.yelp.com/search?find_desc=plumber');
  assert.equal(res.allowed, false);
});

test('robots.txt: hotfrog search is allowed', async () => {
  const res = await checkRobots('https://www.hotfrog.com/search/austin%2C-tx/plumber');
  assert.equal(res.allowed, true, `expected allowed, got ${JSON.stringify(res)}`);
});

test('dedupe: domain normalisation', () => {
  assert.equal(normalizeDomain('https://WWW.Example.com/about?x=1'), 'example.com');
  assert.equal(normalizeDomain('example.co.uk'), 'example.co.uk');
  assert.equal(normalizeDomain('not a url'), null);
  assert.equal(normalizeDomain(''), null);
});

test('dedupe: company identity ignores legal suffixes and punctuation', () => {
  assert.equal(normalizeCompany('Walker Plumbing Co., Inc.'), 'walker plumbing');
  assert.equal(normalizeCompany('ACME LLC'), 'acme');
  assert.equal(dedupeKey({ domain: 'acme.com' }), 'd:acme.com');
  assert.equal(dedupeKey({ normalized_name: 'acme', city: 'Austin', country: 'USA' }), 'n:acme|austin|usa');
});

test('email validation: syntax, role, disposable and free providers', () => {
  assert.equal(validateEmail('jane@acme-plumbing.com').valid, true);
  assert.equal(validateEmail('info@acme-plumbing.com').role, true);
  assert.equal(validateEmail('jane@mailinator.com').valid, false);
  assert.equal(validateEmail('not-an-email').valid, false);
  assert.equal(validateEmail('jane@gmail.com').free_provider, true);
  assert.equal(emailStatus({ syntax: true, mx: { ok: true } }), 'mx_ok');
  assert.equal(emailStatus({ syntax: true, mx: { ok: false } }), 'mx_missing');
  assert.equal(normalizeEmail('  Jane@Acme.COM '), 'jane@acme.com');
});

test('criteria: inclusion / exclusion / location filters', () => {
  const profile = {
    include_criteria: ['plumb'],
    exclude_criteria: ['wholesale'],
    country: 'United States',
    state: 'Texas',
    city: 'Austin',
    size: '1-10',
  };
  assert.equal(applyCriteria({ company_name: 'Walker Plumbing', category: 'Plumbing', country: 'USA', state: 'TX', city: 'Austin' }, profile).pass, true);
  assert.equal(applyCriteria({ company_name: 'Walker Plumbing Wholesale', category: 'Plumbing', country: 'USA' }, profile).pass, false);
  assert.equal(applyCriteria({ company_name: 'Bakeries LLC', category: 'Bakery', country: 'USA' }, profile).pass, false);
  assert.equal(applyCriteria({ company_name: 'Walker Plumbing', category: 'Plumbing', country: 'Canada' }, profile).pass, false);
  assert.equal(sizeMatches('11-50', 25), true);
  assert.equal(sizeMatches('1-10', 25), false);
});

test('qualification tiers follow the configured thresholds', () => {
  const settings = { hot_threshold: 80, qualification_threshold: 60, cold_threshold: 35 };
  assert.equal(tierFor(85, settings), 'Hot');
  assert.equal(tierFor(65, settings), 'Warm');
  assert.equal(tierFor(40, settings), 'Cold');
  assert.equal(tierFor(10, settings), 'Unqualified');
});

test('reply classification', () => {
  assert.equal(classifyReply({ subject: 'Re: hi', body: 'Sounds good, let us schedule a call' }).classification, 'interested');
  assert.equal(classifyReply({ subject: 'Re: hi', body: 'Please unsubscribe me' }).classification, 'unsubscribe');
  assert.equal(classifyReply({ subject: 'Automatic reply', body: 'I am out of office' }).classification, 'out_of_office');
  assert.equal(classifyReply({ subject: 'Undeliverable', body: 'mail delivery failed', from: 'mailer-daemon@googlemail.com' }).classification, 'bounce');
  assert.equal(classifyReply({ subject: 'Re: hi', body: 'Not interested, thanks' }).classification, 'not_interested');
});

test('stored credentials are encrypted at rest and round-trip', () => {
  const secret = 'smtp-app-password-1234';
  const enc = encrypt(secret);
  assert.ok(enc.startsWith('v1:'));
  assert.notEqual(enc, secret);
  assert.equal(decrypt(enc), secret);
  assert.equal(mask(secret), '••••••••••••1234');
  assert.equal(decrypt('garbage'), null);
});

test('address parsing for directory listings', () => {
  const parsed = parseAddressString('929 E 41st St, 78765 Austin, TX');
  assert.equal(parsed.city, 'Austin');
  assert.equal(parsed.state, 'TX');
  assert.equal(parsed.postal_code, '78765');
  assert.equal(slugify('Plumbing & Piping'), 'plumbing-and-piping');
});

test('html extraction keeps source URLs and rejects junk', () => {
  const html = `
    <html><head><title>Acme Plumbing</title></head><body>
      <a href="mailto:Sarah.Jenkins@acmeplumbing.com">Sarah Jenkins</a>
      <a href="tel:+1 (512) 555-0142">Call</a>
      <p>General: info@acmeplumbing.com</p>
      <img src="logo@2x.png">
      <div class="team-card"><h3>Sarah Jenkins</h3><p>Owner &amp; Founder</p></div>
    </body></html>`;
  const $ = loadHtml(html);
  const emails = extractEmails($, 'https://acmeplumbing.com/contact');
  const addresses = emails.map((e) => e.email);
  assert.ok(addresses.includes('sarah.jenkins@acmeplumbing.com'));
  assert.ok(addresses.includes('info@acmeplumbing.com'));
  assert.ok(!addresses.some((e) => e.endsWith('.png')));
  assert.ok(emails.every((e) => e.source_url === 'https://acmeplumbing.com/contact'));
  const phones = extractPhones($, 'https://acmeplumbing.com/contact');
  assert.ok(phones.length >= 1);
  const people = extractDecisionMakers($, 'https://acmeplumbing.com/team');
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Sarah Jenkins');
  assert.match(people[0].title, /Owner/);
});

test('service extraction keeps real services and drops page junk', () => {
  const html = `
    <html><body>
      <h2>Emergency plumbing</h2>
      <h2>Water heater installation</h2>
      <h2>PLUMBING REPAIRAUSTIN, TX.START HERE.</h2>
      <h2>What needs fixing?</h2>
      <h2>Click here to get started</h2>
      <h2>FREE ESTIMATE</h2>
      <nav><a href="/services">Our services</a><a href="/drain-cleaning">Drain cleaning</a></nav>
    </body></html>`;
  const $ = loadHtml(html);
  const names = extractServices($, 'https://acmeplumbing.com/services').map((s) => s.name);
  assert.ok(names.includes('Emergency plumbing'));
  assert.ok(names.includes('Water heater installation'));
  assert.ok(names.includes('Drain cleaning'));
  assert.ok(!names.some((n) => /START HERE|What needs|Click here|FREE ESTIMATE|Our services/i.test(n)), `junk leaked: ${names.join(' | ')}`);
});

test('sending window evaluation', () => {
  assert.equal(typeof withinWindow('09:00', '17:00', 'UTC'), 'boolean');
  assert.equal(withinWindow(null, null, 'UTC'), true);
});