// End-to-end workflow test against a deployed instance.
//   BASE_URL=https://your-app.vercel.app node scripts/e2e.mjs
// Exercises the real pipeline: auth -> discovery -> research -> validation -> qualification ->
// email generation -> approval -> send attempt -> automation tick -> analytics -> export.
const BASE = process.env.BASE_URL;
const EMAIL = process.env.E2E_EMAIL || 'demo@example.com';
const PASSWORD = process.env.E2E_PASSWORD || 'password123';

if (!BASE) {
  console.error('Set BASE_URL to the deployed app URL.');
  process.exit(1);
}

let token = null;
const results = [];

function log(step, ok, detail = '') {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ` — ${detail}` : ''}`);
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

const run = async () => {
  // 1. Unauthenticated access must be rejected
  const unauth = await api('GET', '/api/leads');
  log('unauthenticated request is rejected', unauth.status === 401, `HTTP ${unauth.status}`);

  // 2. Sign in through the auth proxy
  const auth = await api('POST', '/api/auth', { action: 'signin', email: EMAIL, password: PASSWORD });
  token = auth.json?.session?.access_token;
  log('sign in', !!token, auth.json?.error || `user ${auth.json?.session?.user?.email}`);
  if (!token) return;

  // 3. Sources and profiles
  const disc = await api('GET', '/api/discovery');
  log('discovery sources seeded', (disc.json?.sources || []).length === 11, `${(disc.json?.sources || []).length} sources`);
  const profile = (disc.json?.profiles || [])[0];
  log('discovery profile exists', !!profile, profile?.name);

  // 4. Live connector test (no data written)
  const test = await api('POST', '/api/discovery', { action: 'test', sourceSlug: 'osm_overpass', profileId: profile?.id });
  log('live connector test (OpenStreetMap)', test.json?.status === 'ok' || test.json?.status === 'no_results', `${test.json?.status}: ${test.json?.message?.slice(0, 90)}`);

  const blocked = await api('POST', '/api/discovery', { action: 'test', sourceSlug: 'bbb' });
  log('blocked connector reports honestly', ['blocked_robots', 'blocked_access', 'captcha'].includes(blocked.json?.status), `${blocked.json?.status}`);

  // 5. Real discovery runs (two genuinely working sources)
  const disc2 = await api('POST', '/api/discovery', {
    action: 'run',
    sourceSlug: 'osm_overpass',
    profileId: profile?.id,
    limit: 6,
  });
  log('discovery run (OpenStreetMap)', disc2.json?.status === 'ok', `${disc2.json?.status} — inserted ${disc2.json?.inserted}, duplicates ${disc2.json?.duplicates}`);

  const disc3 = await api('POST', '/api/discovery', {
    action: 'run',
    sourceSlug: 'hotfrog',
    profileId: profile?.id,
    limit: 6,
  });
  log('discovery run (Hotfrog)', disc3.json?.status === 'ok', `${disc3.json?.status} — inserted ${disc3.json?.inserted}, duplicates ${disc3.json?.duplicates}`);

  // Deduplication: running the same search again must not create duplicates
  const disc4 = await api('POST', '/api/discovery', {
    action: 'run',
    sourceSlug: 'hotfrog',
    profileId: profile?.id,
    limit: 6,
  });
  log('cross-run deduplication', disc4.json?.inserted === 0 && disc4.json?.duplicates > 0, `inserted ${disc4.json?.inserted}, duplicates ${disc4.json?.duplicates}`);

  // 6. Leads list
  const leads = await api('GET', '/api/leads?pageSize=50');
  const all = leads.json?.leads || [];
  log('leads persisted', all.length > 0, `${leads.json?.total} total`);
  const withSite = all.find((l) => l.website);
  const emailLead = all.find((l) => l.email && l.website) || all.find((l) => l.email);
  if (!withSite) {
    log('lead with website available', false, 'no lead had a website - cannot continue');
    return;
  }

  // 7. Website research
  const research = await api('POST', '/api/research', { action: 'extract', leadIds: [withSite.id] });
  const r0 = research.json?.results?.[0];
  log('website research', !!r0, `${r0?.status} — ${r0?.message || ''}`.slice(0, 120));

  // 8. Email validation
  const validate = await api('POST', '/api/research', { action: 'validate' });
  log('email validation (syntax + MX)', validate.json?.ok, `${validate.json?.checked} checked`);

  // 9. Qualification
  const target = emailLead || withSite;
  const qualify = await api('POST', '/api/research', { action: 'qualify', leadIds: [target.id], engine: 'auto' });
  const q0 = qualify.json?.results?.[0];
  log('qualification', q0?.ok, `score ${q0?.score} (${q0?.tier}) via ${q0?.engine}${q0?.error ? ` — ${q0.error}` : ''}`);

  // 10. Email generation
  const gen = await api('POST', '/api/research', { action: 'generate-email', leadIds: [target.id], force: true });
  const g0 = gen.json?.results?.[0];
  log('email generation', g0?.ok && !g0?.skipped, g0?.skipped ? g0.reason : `engine ${g0?.engine}`);

  // 11. Approvals
  const emails = await api('GET', '/api/emails?status=pending_approval');
  const pending = emails.json?.emails || [];
  log('pending approvals with compliance footer', pending.length > 0 && !!pending[0].footer, `${pending.length} pending`);

  if (pending.length) {
    const approve = await api('PUT', '/api/emails', { id: pending[0].id, action: 'approve' });
    log('approve email', approve.json?.ok, approve.json?.error);

    // 12. Send attempt - must fail honestly without a sender account
    const send = await api('POST', '/api/emails', { action: 'send', ids: [pending[0].id] });
    const s0 = send.json?.send;
    log('send attempt is honest without a sender account', !!s0 && s0.sent === 0, s0 ? `sent ${s0.sent}, blocked ${s0.blocked}, failed ${s0.failed}` : send.json?.error);
  }

  // 13. Suppression
  const sup = await api('POST', '/api/integrations', { action: 'add-suppression', email: 'blocked-e2e@example.com', reason: 'manual' });
  log('suppression list write', !!sup.json?.suppression, sup.json?.error);

  // 14. Automation tick
  const tick = await api('POST', '/api/automation', { action: 'tick', force: true, trigger: 'e2e' });
  log('automation tick', ['ok', 'idle'].includes(tick.json?.status), `${tick.json?.stage || tick.json?.status}: ${tick.json?.summary || tick.json?.message || ''}`.slice(0, 140));

  // 15. Analytics
  const analytics = await api('GET', '/api/analytics');
  log('analytics computed from the database', analytics.json?.overview?.total_leads > 0, `leads ${analytics.json?.overview?.total_leads}, emails ${analytics.json?.overview?.generated_emails}, scores ${analytics.json?.analytics?.qualification?.scored}`);

  // 16. CSV export
  const csv = await api('GET', '/api/leads?export=csv');
  log('CSV export', csv.ok && csv.text.includes('Company'), `${csv.text.length} bytes`);

  // 17. Lead detail bundle
  const detail = await api('GET', `/api/leads?id=${target.id}`);
  log('lead detail bundle', !!detail.json?.lead, `contacts ${detail.json?.contacts?.length}, research ${detail.json?.research?.length}, scores ${detail.json?.scores?.length}, emails ${detail.json?.emails?.length}`);

  // 18. Integrations never leak secrets
  const integ = await api('GET', '/api/integrations');
  const leaked = JSON.stringify(integ.json || {}).match(/password_enc|api_key_enc|oauth_enc|client_secret_enc/);
  log('no encrypted secrets returned to the browser', !leaked, leaked ? 'LEAK' : 'clean');

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('Failures:');
    failed.forEach((f) => console.log(` - ${f.step}: ${f.detail}`));
    process.exitCode = 1;
  }
};

run().catch((err) => {
  console.error('E2E error:', err);
  process.exit(1);
});