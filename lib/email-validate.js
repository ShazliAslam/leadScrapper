// Email validation: syntax, role-account and disposable-domain detection, optional MX lookup.
import dns from 'node:dns/promises';

const SYNTAX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export const ROLE_ACCOUNTS = new Set([
  'info', 'contact', 'hello', 'hi', 'admin', 'office', 'sales', 'support', 'team', 'enquiries', 'inquiries',
  'mail', 'email', 'help', 'service', 'reception', 'booking', 'bookings', 'marketing', 'press', 'jobs',
  'careers', 'hr', 'billing', 'accounts', 'accounting', 'finance', 'legal', 'no-reply', 'noreply',
  'webmaster', 'postmaster', 'privacy', 'security', 'abuse', 'frontdesk', 'front-desk', 'customerservice',
]);

const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', 'tempmail.com', '10minutemail.com', 'yopmail.com', 'trashmail.com',
  'sharklasers.com', 'getnada.com', 'maildrop.cc', 'throwawaymail.com', 'temp-mail.org',
]);

const FREE_PROVIDERS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'outlook.com', 'hotmail.com', 'live.com',
  'aol.com', 'icloud.com', 'me.com', 'protonmail.com', 'proton.me', 'gmx.com', 'mail.com', 'ymail.com',
]);

export function normalizeEmail(email) {
  if (!email) return null;
  return String(email).trim().toLowerCase().replace(/^mailto:/i, '');
}

export function validateEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return { email: null, valid: false, reason: 'empty' };
  const [local, domain] = normalized.split('@');
  const result = {
    email: normalized,
    valid: false,
    syntax: false,
    role: false,
    disposable: false,
    free_provider: false,
    domain,
    reason: null,
  };
  if (!SYNTAX.test(normalized) || normalized.length > 254 || (local || '').length > 64) {
    result.reason = 'invalid syntax';
    return result;
  }
  if (!/\.[a-z]{2,24}$/.test(domain)) {
    result.reason = 'invalid top-level domain';
    return result;
  }
  result.syntax = true;
  result.role = ROLE_ACCOUNTS.has(local.split('+')[0]);
  result.disposable = DISPOSABLE.has(domain);
  result.free_provider = FREE_PROVIDERS.has(domain);
  if (result.disposable) {
    result.reason = 'disposable mailbox provider';
    return result;
  }
  result.valid = true;
  return result;
}

export async function checkMx(domain, timeoutMs = 4000) {
  if (!domain) return { ok: false, records: [], error: 'no domain' };
  try {
    const records = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('MX lookup timeout')), timeoutMs)),
    ]);
    const sorted = (records || []).sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
    return { ok: sorted.length > 0, records: sorted, error: null };
  } catch (err) {
    return { ok: false, records: [], error: err.code || err.message };
  }
}

export async function validateEmailFull(email, { mx = true } = {}) {
  const base = validateEmail(email);
  if (!base.syntax) return { ...base, mx: null };
  if (!mx) return { ...base, mx: null };
  const mxResult = await checkMx(base.domain);
  return { ...base, mx: mxResult };
}

export function emailStatus(validation) {
  if (!validation || !validation.syntax) return 'invalid';
  if (validation.disposable) return 'invalid';
  if (validation.mx && !validation.mx.ok) return 'mx_missing';
  if (validation.mx && validation.mx.ok) return 'mx_ok';
  return 'valid';
}