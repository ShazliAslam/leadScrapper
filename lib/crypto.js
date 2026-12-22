// AES-256-GCM encryption for stored credentials (SMTP passwords, OAuth tokens, API keys).
// The key is derived from a server-only secret. Nothing encrypted is ever sent to the browser.
import crypto from 'node:crypto';

const SECRET =
  process.env.LEADPILOT_ENCRYPTION_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  'leadpilot-local-development-key';

const KEY = crypto.createHash('sha256').update(String(SECRET)).digest();

export function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decrypt(payload) {
  if (!payload) return null;
  try {
    const parts = String(payload).split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(parts[1], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
    const out = Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]);
    return out.toString('utf8');
  } catch {
    return null;
  }
}

export function mask(value) {
  if (!value) return null;
  const s = String(value);
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
}

export function encryptJson(obj) {
  if (!obj) return null;
  return encrypt(JSON.stringify(obj));
}

export function decryptJson(payload) {
  const raw = decrypt(payload);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}