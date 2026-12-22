// Auth proxy. The browser never receives the Supabase publishable key: it talks to this
// endpoint, which calls Supabase Auth with the server-only service role key.
import { cors, serverError, badRequest } from '../lib/api.js';

const BASE = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function call(path, { method = 'POST', body, token } = {}) {
  const res = await fetch(`${BASE}/auth/v1/${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${token || SERVICE_KEY}`,
      'Content-Type': 'application/json',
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
  return { ok: res.ok, status: res.status, json };
}

function sessionFrom(json) {
  if (!json?.access_token) return null;
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token || null,
    expires_at: json.expires_at || Math.floor(Date.now() / 1000) + (json.expires_in || 3600),
    user: json.user || null,
  };
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { action, email, password, refresh_token, access_token } = req.body || {};

    if (action === 'signin') {
      if (!email || !password) return badRequest(res, 'Email and password are required.');
      const r = await call('token?grant_type=password', { body: { email: String(email).trim(), password } });
      if (!r.ok) {
        return res.status(401).json({ error: r.json?.error_description || r.json?.msg || 'Invalid email or password.' });
      }
      return res.status(200).json({ session: sessionFrom(r.json) });
    }

    if (action === 'signup') {
      if (!email || !password) return badRequest(res, 'Email and password are required.');
      if (String(password).length < 6) return badRequest(res, 'Passwords must be at least 6 characters.');
      const r = await call('signup', { body: { email: String(email).trim(), password } });
      if (!r.ok) {
        return res.status(400).json({ error: r.json?.error_description || r.json?.msg || 'Could not create the account.' });
      }
      return res.status(201).json({
        session: sessionFrom(r.json),
        user: r.json,
        confirmation_required: !r.json?.access_token,
      });
    }

    if (action === 'refresh') {
      if (!refresh_token) return badRequest(res, 'A refresh token is required.');
      const r = await call('token?grant_type=refresh_token', { body: { refresh_token } });
      if (!r.ok) return res.status(401).json({ error: r.json?.error_description || 'Your session expired. Please sign in again.' });
      return res.status(200).json({ session: sessionFrom(r.json) });
    }

    if (action === 'me') {
      if (!access_token) return badRequest(res, 'An access token is required.');
      const r = await call('user', { method: 'GET', token: access_token });
      if (!r.ok) return res.status(401).json({ error: 'Invalid session.' });
      return res.status(200).json({ user: r.json });
    }

    if (action === 'signout') {
      if (access_token) await call('logout', { token: access_token });
      return res.status(200).json({ ok: true });
    }

    return badRequest(res, `Unknown auth action "${action}".`);
  } catch (err) {
    return serverError(res, err, 'auth API');
  }
}