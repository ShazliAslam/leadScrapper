// Integrations API: sender accounts (SMTP / Gmail OAuth), AI providers, Google OAuth client,
// source API keys, suppression list and connection tests. Secrets are encrypted at rest and never returned.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate, requireAdmin } from '../lib/auth.js';
import { encrypt, decryptJson, encryptJson, mask, decrypt } from '../lib/crypto.js';
import { sendTestEmail, verifySmtpConnection } from '../lib/sending.js';
import { syncAccountReplies } from '../lib/replies.js';
import { callLLM, getAiConfig } from '../lib/ai.js';
import { fetchText } from '../lib/http.js';
import { addSuppression } from '../lib/sending.js';
import { getSettings, updateSettings } from '../lib/settings.js';

export const config = { maxDuration: 60 };

function publicAccount(row) {
  const { password_enc, oauth_enc, imap_password_enc, ...rest } = row;
  return {
    ...rest,
    has_password: !!password_enc,
    has_oauth: !!oauth_enc,
    has_imap_password: !!imap_password_enc,
    oauth_email: decryptJson(oauth_enc)?.email || null,
  };
}

function publicIntegration(row) {
  const { api_key_enc, client_secret_enc, tokens_enc, ...rest } = row;
  return {
    ...rest,
    has_api_key: !!api_key_enc,
    api_key_masked: api_key_enc ? mask(decrypt(api_key_enc)) : null,
    has_client_secret: !!client_secret_enc,
  };
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const [{ data: accounts }, { data: integrations }, { data: suppression }, { data: sources }] = await Promise.all([
        supabase.from('email_accounts').select('*').order('created_at', { ascending: true }),
        supabase.from('integrations').select('*').order('created_at', { ascending: true }),
        supabase.from('suppression').select('*').order('created_at', { ascending: false }).limit(500),
        supabase.from('sources').select('slug,name,kind,requires_key,key_label,docs_url,enabled,config,last_status,last_message'),
      ]);
      const ai = await getAiConfig();
      return res.status(200).json({
        accounts: (accounts || []).map(publicAccount),
        integrations: (integrations || []).map(publicIntegration),
        suppression: suppression || [],
        sources: (sources || []).map((s) => ({
          ...s,
          has_key: !!(s.config && s.config.api_key_enc),
          config: undefined,
        })),
        ai: ai ? { provider: ai.provider, model: ai.model, configured: true } : { configured: false },
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;

      // ---------- sender accounts ----------
      if (action === 'save-account') {
        if (!requireAdmin(auth, res)) return;
        const type = body.type === 'gmail_oauth' ? 'gmail_oauth' : 'smtp';
        const fromEmail = String(body.from_email || '').trim().toLowerCase();
        if (!fromEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
          return badRequest(res, 'A valid sender email address is required.');
        }
        if (type === 'smtp' && !body.smtp_host) return badRequest(res, 'An SMTP host is required.');

        const settings = await getSettings();
        const payload = {
          name: String(body.name || fromEmail).trim(),
          type,
          from_name: body.from_name || settings.sender_name,
          from_email: fromEmail,
          smtp_host: body.smtp_host || null,
          smtp_port: Number(body.smtp_port) || 587,
          smtp_secure: !!body.smtp_secure,
          username: body.username || fromEmail,
          imap_host: body.imap_host || null,
          imap_port: Number(body.imap_port) || 993,
          imap_username: body.imap_username || null,
          daily_limit: Number(body.daily_limit) || settings.daily_send_limit || 25,
          window_start: body.window_start || '09:00',
          window_end: body.window_end || '17:00',
          timezone: body.timezone || settings.timezone,
          min_interval_seconds: Number(body.min_interval_seconds) || settings.send_interval_seconds || 180,
          active: body.active !== false,
        };
        if (body.password) payload.password_enc = encrypt(String(body.password));
        if (body.imap_password) payload.imap_password_enc = encrypt(String(body.imap_password));
        if (body.is_default) payload.is_default = true;

        if (body.is_default) {
          await supabase.from('email_accounts').update({ is_default: false }).neq('id', body.id || '00000000-0000-0000-0000-000000000000');
        }

        if (body.id) {
          const { data, error } = await supabase.from('email_accounts').update(payload).eq('id', body.id).select().single();
          if (error) throw new Error(error.message);
          return res.status(200).json({ account: publicAccount(data) });
        }
        const { data, error } = await supabase
          .from('email_accounts')
          .insert({ ...payload, sent_today: 0, created_at: nowIso() })
          .select()
          .single();
        if (error) throw new Error(error.message);
        await logActivity({ userId: auth.user.id, entityType: 'account', entityId: data.id, action: 'account_created', detail: `Sender account ${fromEmail} added` });
        return res.status(201).json({ account: publicAccount(data) });
      }

      if (action === 'delete-account') {
        if (!requireAdmin(auth, res)) return;
        const { error } = await supabase.from('email_accounts').delete().eq('id', body.id);
        if (error) throw new Error(error.message);
        return res.status(200).json({ ok: true });
      }

      if (action === 'set-default') {
        if (!requireAdmin(auth, res)) return;
        await supabase.from('email_accounts').update({ is_default: false }).neq('id', body.id);
        const { data } = await supabase.from('email_accounts').update({ is_default: true }).eq('id', body.id).select().single();
        return res.status(200).json({ account: publicAccount(data) });
      }

      if (action === 'test-smtp') {
        const result = await verifySmtpConnection(body.id);
        return res.status(result.ok ? 200 : 400).json(result);
      }

      if (action === 'send-test') {
        const result = await sendTestEmail(body.id, body.to || null);
        return res.status(result.ok ? 200 : 400).json(result);
      }

      if (action === 'test-imap') {
        const result = await syncAccountReplies(body.id, { days: 1 });
        return res.status(result.ok ? 200 : 400).json(result);
      }

      // ---------- AI provider ----------
      if (action === 'save-ai') {
        if (!requireAdmin(auth, res)) return;
        const provider = body.provider === 'openrouter' ? 'openrouter' : 'gemini';
        const model = String(body.model || '').trim();
        if (!model) return badRequest(res, 'A model name is required.');
        if (!body.apiKey && !body.id) return badRequest(res, 'An API key is required.');

        const { data: existing } = await supabase.from('integrations').select('*').eq('kind', 'ai');
        const payload = {
          kind: 'ai',
          provider,
          name: provider === 'gemini' ? 'Google Gemini' : 'OpenRouter',
          model,
          base_url: body.base_url || null,
          active: body.active !== false,
          updated_at: nowIso(),
        };
        if (body.apiKey) payload.api_key_enc = encrypt(String(body.apiKey).trim());

        if (existing?.length) {
          const { data, error } = await supabase.from('integrations').update(payload).eq('id', existing[0].id).select().single();
          if (error) throw new Error(error.message);
          return res.status(200).json({ integration: publicIntegration(data) });
        }
        const { data, error } = await supabase
          .from('integrations')
          .insert({ ...payload, created_at: nowIso() })
          .select()
          .single();
        if (error) throw new Error(error.message);
        await logActivity({ userId: auth.user.id, entityType: 'integration', entityId: data.id, action: 'ai_configured', detail: `${payload.name} configured with model ${model}` });
        return res.status(201).json({ integration: publicIntegration(data) });
      }

      if (action === 'test-ai') {
        const config = await getAiConfig();
        if (!config) return res.status(400).json({ ok: false, error: 'No AI provider is configured.' });
        const result = await callLLM({
          config,
          system: 'You are a connectivity check. Reply with JSON only.',
          prompt: 'Return exactly {"ok": true, "message": "LeadPilot AI connectivity check"}',
          maxTokens: 120,
          temperature: 0,
        });
        if (!result.ok) {
          await supabase.from('integrations').update({ last_error: result.error, updated_at: nowIso() }).eq('id', config.id);
          return res.status(400).json({ ok: false, error: result.error });
        }
        await supabase.from('integrations').update({ last_error: null, updated_at: nowIso() }).eq('id', config.id);
        return res.status(200).json({ ok: true, model: result.model, sample: result.json || result.text?.slice(0, 120) });
      }

      // ---------- Google OAuth client ----------
      if (action === 'save-google-oauth') {
        if (!requireAdmin(auth, res)) return;
        if (!body.client_id) return badRequest(res, 'A Google OAuth client ID is required.');
        const { data: existing } = await supabase.from('integrations').select('*').eq('kind', 'google_oauth');
        const payload = {
          kind: 'google_oauth',
          provider: 'google',
          name: 'Google OAuth client',
          client_id: String(body.client_id).trim(),
          updated_at: nowIso(),
        };
        if (body.client_secret) payload.client_secret_enc = encrypt(String(body.client_secret).trim());
        if (existing?.length) {
          const { data, error } = await supabase.from('integrations').update(payload).eq('id', existing[0].id).select().single();
          if (error) throw new Error(error.message);
          return res.status(200).json({ integration: publicIntegration(data) });
        }
        const { data, error } = await supabase
          .from('integrations')
          .insert({ ...payload, created_at: nowIso() })
          .select()
          .single();
        if (error) throw new Error(error.message);
        return res.status(201).json({ integration: publicIntegration(data) });
      }

      if (action === 'oauth-url') {
        const { data } = await supabase.from('integrations').select('*').eq('kind', 'google_oauth').limit(1);
        const client = data?.[0];
        if (!client?.client_id) {
          return res.status(400).json({
            ok: false,
            error: 'Save a Google OAuth client ID and secret first (Integrations → Gmail OAuth).',
          });
        }
        const redirectUri = `${body.origin}/integrations`;
        const params = new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: redirectUri,
          response_type: 'code',
          access_type: 'offline',
          prompt: 'consent',
          scope: [
            'https://www.googleapis.com/auth/gmail.send',
            'https://www.googleapis.com/auth/gmail.readonly',
            'https://www.googleapis.com/auth/userinfo.email',
          ].join(' '),
          state: 'leadpilot',
        });
        return res.status(200).json({
          ok: true,
          url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
          redirect_uri: redirectUri,
        });
      }

      if (action === 'oauth-callback') {
        if (!requireAdmin(auth, res)) return;
        const { data } = await supabase.from('integrations').select('*').eq('kind', 'google_oauth').limit(1);
        const client = data?.[0];
        if (!client?.client_id || !client.client_secret_enc) {
          return res.status(400).json({ ok: false, error: 'Google OAuth client is not configured.' });
        }
        const redirectUri = `${body.origin}/integrations`;
        const tokenRes = await fetchText('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          accept: 'application/json',
          body: new URLSearchParams({
            code: body.code,
            client_id: client.client_id,
            client_secret: decrypt(client.client_secret_enc),
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }).toString(),
        });
        let tokens = null;
        try {
          tokens = JSON.parse(tokenRes.text);
        } catch {
          /* ignore */
        }
        if (!tokenRes.ok || !tokens?.access_token) {
          return res.status(400).json({
            ok: false,
            error: `Google token exchange failed: ${tokens?.error_description || tokens?.error || `HTTP ${tokenRes.status}`}`,
          });
        }
        const profileRes = await fetchText('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
          accept: 'application/json',
        });
        let profile = null;
        try {
          profile = JSON.parse(profileRes.text);
        } catch {
          /* ignore */
        }
        const email = String(profile?.email || '').toLowerCase();
        if (!email) return res.status(400).json({ ok: false, error: 'Google did not return an email address for this account.' });

        const settings = await getSettings();
        const oauth = {
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || null,
          expiry: Date.now() + (tokens.expires_in || 3600) * 1000,
          scope: tokens.scope || null,
          email,
        };
        const { data: existingAccount } = await supabase.from('email_accounts').select('*').eq('from_email', email).limit(1);
        const payload = {
          name: body.name || `Gmail · ${email}`,
          type: 'gmail_oauth',
          from_name: settings.sender_name,
          from_email: email,
          username: email,
          oauth_enc: encryptJson(oauth),
          daily_limit: settings.daily_send_limit || 25,
          window_start: '09:00',
          window_end: '17:00',
          timezone: settings.timezone,
          min_interval_seconds: settings.send_interval_seconds || 180,
          active: true,
        };
        if (existingAccount?.length) {
          const { data: updated } = await supabase.from('email_accounts').update(payload).eq('id', existingAccount[0].id).select().single();
          return res.status(200).json({ ok: true, account: publicAccount(updated) });
        }
        const { data: created, error } = await supabase
          .from('email_accounts')
          .insert({ ...payload, sent_today: 0, created_at: nowIso() })
          .select()
          .single();
        if (error) throw new Error(error.message);
        await logActivity({ userId: auth.user.id, entityType: 'account', entityId: created.id, action: 'gmail_connected', detail: `Gmail account ${email} connected via OAuth2` });
        return res.status(201).json({ ok: true, account: publicAccount(created) });
      }

      // ---------- suppression ----------
      if (action === 'add-suppression') {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return badRequest(res, 'Enter a valid email address.');
        const row = await addSuppression({ email, reason: body.reason || 'manual', source: 'manual', userId: auth.user.id });
        return res.status(201).json({ suppression: row });
      }

      if (action === 'remove-suppression') {
        const { error } = await supabase.from('suppression').delete().eq('id', body.id);
        if (error) throw new Error(error.message);
        return res.status(200).json({ ok: true });
      }

      if (action === 'save-sender') {
        if (!requireAdmin(auth, res)) return;
        const patch = {};
        for (const key of ['sender_name', 'sender_title', 'sender_company', 'sender_email', 'services', 'value_proposition', 'signature', 'physical_address']) {
          if (body[key] !== undefined) patch[key] = body[key];
        }
        const settings = await updateSettings(patch);
        return res.status(200).json({ settings });
      }

      return badRequest(res, `Unknown integrations action "${action}".`);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'integrations API');
  }
}