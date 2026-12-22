// Sending engine: Gmail OAuth2 (Gmail API) and configurable SMTP accounts.
// Enforces suppression, sending windows, daily limits, intervals and duplicate prevention.
// Nothing is ever reported as sent unless the provider really accepted the message.
import nodemailer from 'nodemailer';
import supabase, { nowIso, logActivity, timeInTz, todayInTz } from './db.js';
import { decrypt, decryptJson, encryptJson } from './crypto.js';
import { fetchText } from './http.js';

const BOUNCE_RE = /550|551|553|554|mailbox (?:is )?(?:full|unavailable)|does not exist|no such user|recipient (?:address )?rejected|user unknown|address not found/i;

export function buildFooter({ settings, lead }) {
  const lines = ['--'];
  lines.push(settings.sender_name || 'Sender');
  const role = [settings.sender_title, settings.sender_company && settings.sender_company !== settings.sender_name ? settings.sender_company : null]
    .filter(Boolean)
    .join(' · ');
  if (role) lines.push(role);
  if (settings.physical_address) lines.push(settings.physical_address);
  lines.push('');
  const why = lead?.source_name
    ? `You are receiving this because ${lead.company_name} publicly lists its contact details (${lead.source_name}).`
    : `You are receiving this because ${lead?.company_name || 'your company'} publicly lists its contact details.`;
  lines.push(why);
  lines.push('If you would rather not receive further emails, reply with "unsubscribe" and you will be removed immediately.');
  return lines.join('\n');
}

export function renderEmailBody(email, settings, lead) {
  const footer = buildFooter({ settings, lead });
  return `${String(email.body || '').trim()}\n\n${footer}`;
}

export function withinWindow(start, end, timezone) {
  if (!start || !end) return true;
  const now = timeInTz(timezone || 'UTC');
  return now >= start && now <= end;
}

export function nextWindowStart(start, timezone) {
  const today = todayInTz(timezone || 'UTC');
  const now = timeInTz(timezone || 'UTC');
  if (start && now < start) return new Date(`${today}T${start}:00.000Z`).toISOString();
  const tomorrow = new Date(`${today}T00:00:00.000Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return new Date(`${tomorrow.toISOString().slice(0, 10)}T${start || '09:00'}:00.000Z`).toISOString();
}

export async function isSuppressed(email) {
  if (!email) return true;
  const value = String(email).toLowerCase();
  const domain = value.split('@')[1];
  const { data } = await supabase.from('suppression').select('*').or(`email.eq.${value},domain.eq.${domain}`).limit(1);
  return (data || []).length > 0;
}

export async function addSuppression({ email, reason, source, userId = null }) {
  if (!email) return null;
  const value = String(email).toLowerCase();
  const { data: existing } = await supabase.from('suppression').select('*').eq('email', value).limit(1);
  if (existing?.length) return existing[0];
  const { data } = await supabase
    .from('suppression')
    .insert({ email: value, domain: value.split('@')[1] || null, reason: reason || 'manual', source: source || 'manual', created_at: nowIso() })
    .select()
    .single();
  await logActivity({ userId, entityType: 'suppression', entityId: data?.id, action: 'suppressed', detail: `${value} added to suppression (${reason || 'manual'})` });
  return data;
}

async function getGoogleClient() {
  const { data } = await supabase.from('integrations').select('*').eq('kind', 'google_oauth').limit(1);
  const client = data?.[0];
  if (!client?.client_id || !client.client_secret_enc) {
    throw new Error('Google OAuth client is not configured. Add the client ID and secret in Integrations → Gmail OAuth.');
  }
  return { clientId: client.client_id, clientSecret: decrypt(client.client_secret_enc), id: client.id };
}

export async function refreshGmailToken(account) {
  const oauth = decryptJson(account.oauth_enc);
  if (!oauth?.refresh_token) throw new Error('This Gmail account has no stored OAuth refresh token. Reconnect the account.');
  const { clientId, clientSecret } = await getGoogleClient();
  const res = await fetchText('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    accept: 'application/json',
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: oauth.refresh_token,
      grant_type: 'refresh_token',
    }).toString(),
  });
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    /* ignore */
  }
  if (!res.ok || !json?.access_token) {
    throw new Error(`Google token refresh failed: ${json?.error_description || json?.error || `HTTP ${res.status}`}`);
  }
  const updated = { ...oauth, access_token: json.access_token, expiry: Date.now() + (json.expires_in || 3600) * 1000 };
  await supabase.from('email_accounts').update({ oauth_enc: encryptJson(updated) }).eq('id', account.id);
  return updated.access_token;
}

function encodeRawMime({ from, to, subject, body }) {
  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    `List-Unsubscribe: <mailto:${from.match(/<([^>]+)>/)?.[1] || from}?subject=unsubscribe>`,
  ];
  const raw = `${headers.join('\r\n')}\r\n\r\n${body}`;
  return Buffer.from(raw, 'utf8').toString('base64url');
}

export async function sendViaGmail(account, { to, subject, body }) {
  const accessToken = await refreshGmailToken(account);
  const from = account.from_name ? `${account.from_name} <${account.from_email}>` : account.from_email;
  const res = await fetchText('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    timeout: 20000,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    accept: 'application/json',
    body: JSON.stringify({ raw: encodeRawMime({ from, to, subject, body }) }),
  });
  let json = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    /* ignore */
  }
  if (!res.ok || !json?.id) {
    throw new Error(`Gmail API rejected the message: ${json?.error?.message || `HTTP ${res.status}`}`);
  }
  return { messageId: json.id, response: `gmail api message ${json.id}`, provider: 'gmail_api' };
}

export async function sendViaSmtp(account, { to, subject, body }) {
  const password = decrypt(account.password_enc);
  if (!password) throw new Error('No SMTP password is stored for this account.');
  const transporter = nodemailer.createTransport({
    host: account.smtp_host,
    port: Number(account.smtp_port) || 587,
    secure: !!account.smtp_secure,
    auth: { user: account.username || account.from_email, pass: password },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 25000,
  });
  const from = account.from_name ? `${account.from_name} <${account.from_email}>` : account.from_email;
  const info = await transporter.sendMail({
    from,
    to,
    subject,
    text: body,
    headers: { 'List-Unsubscribe': `<mailto:${account.from_email}?subject=unsubscribe>` },
  });
  return { messageId: info.messageId || null, response: info.response || 'accepted', provider: 'smtp' };
}

export async function sendWithAccount(account, payload) {
  if (account.type === 'gmail_oauth') return sendViaGmail(account, payload);
  return sendViaSmtp(account, payload);
}

async function resetDailyCounterIfNeeded(account, timezone) {
  const today = todayInTz(timezone || account.timezone || 'UTC');
  if (account.sent_today_date !== today) {
    await supabase.from('email_accounts').update({ sent_today: 0, sent_today_date: today }).eq('id', account.id);
    return { ...account, sent_today: 0, sent_today_date: today };
  }
  return account;
}

async function lastSendAt(accountId) {
  const { data } = await supabase
    .from('send_logs')
    .select('created_at')
    .eq('account_id', accountId)
    .eq('status', 'sent')
    .order('created_at', { ascending: false })
    .limit(1);
  return data?.[0]?.created_at ? new Date(data[0].created_at).getTime() : null;
}

/** Queue an approved email for sending. Prevents duplicates per email and per campaign recipient. */
export async function queueEmail({ email, contact, campaign, account, scheduledAt = null }) {
  const toEmail = contact?.email || email.evidence?.contact_email;
  if (!toEmail) return { ok: false, error: 'No recipient address is available for this email.' };

  const { data: existing } = await supabase.from('send_queue').select('*').eq('email_id', email.id).limit(1);
  if (existing?.length) return { ok: true, queue: existing[0], duplicate: true };

  if (campaign?.id) {
    const { data: sentAlready } = await supabase
      .from('send_logs')
      .select('id')
      .eq('campaign_id', campaign.id)
      .eq('to_email', toEmail)
      .eq('status', 'sent')
      .limit(1);
    if (sentAlready?.length) {
      return { ok: false, error: 'This recipient has already been emailed in this campaign (duplicate prevention).' };
    }
  }

  const { data, error } = await supabase
    .from('send_queue')
    .insert({
      email_id: email.id,
      campaign_id: campaign?.id || null,
      lead_id: email.lead_id,
      contact_id: contact?.id || email.contact_id || null,
      account_id: account?.id || campaign?.sender_account_id || null,
      to_email: toEmail,
      subject: email.subject,
      body: email.body,
      scheduled_at: scheduledAt || nowIso(),
      status: 'queued',
      attempts: 0,
      created_at: nowIso(),
    })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };

  await supabase.from('generated_emails').update({ status: 'queued', updated_at: nowIso() }).eq('id', email.id);
  return { ok: true, queue: data };
}

async function writeLog(entry) {
  await supabase.from('send_logs').insert({ ...entry, created_at: nowIso() });
}

async function sendQueueItem(item, settings, userId) {
  const [{ data: email }, { data: lead }] = await Promise.all([
    supabase.from('generated_emails').select('*').eq('id', item.email_id).maybeSingle(),
    supabase.from('leads').select('*').eq('id', item.lead_id).maybeSingle(),
  ]);
  if (!email || !lead) {
    await supabase.from('send_queue').update({ status: 'cancelled', last_error: 'Email or lead no longer exists.' }).eq('id', item.id);
    return { id: item.id, status: 'cancelled', reason: 'missing email or lead' };
  }

  const { data: campaign } = item.campaign_id
    ? await supabase.from('campaigns').select('*').eq('id', item.campaign_id).maybeSingle()
    : { data: null };

  if (campaign && ['paused', 'cancelled', 'draft'].includes(campaign.status)) {
    await supabase.from('send_queue').update({ status: 'deferred', last_error: `Campaign is ${campaign.status}.` }).eq('id', item.id);
    return { id: item.id, status: 'deferred', reason: `campaign ${campaign.status}` };
  }

  let accountId = item.account_id || campaign?.sender_account_id || null;
  if (!accountId) {
    const { data: def } = await supabase.from('email_accounts').select('*').eq('is_default', true).limit(1);
    accountId = def?.[0]?.id || null;
  }
  const { data: accountRow } = accountId
    ? await supabase.from('email_accounts').select('*').eq('id', accountId).maybeSingle()
    : { data: null };
  if (!accountRow || !accountRow.active) {
    await supabase
      .from('send_queue')
      .update({ status: 'blocked', last_error: 'No active sender account is configured.' })
      .eq('id', item.id);
    return { id: item.id, status: 'blocked', reason: 'no active sender account' };
  }
  const account = await resetDailyCounterIfNeeded(accountRow, settings.timezone);

  if (await isSuppressed(item.to_email)) {
    await supabase.from('send_queue').update({ status: 'blocked', last_error: 'Recipient is on the suppression list.' }).eq('id', item.id);
    await supabase.from('generated_emails').update({ status: 'cancelled', updated_at: nowIso() }).eq('id', email.id);
    await writeLog({ queue_id: item.id, email_id: email.id, account_id: account.id, campaign_id: item.campaign_id, lead_id: lead.id, to_email: item.to_email, subject: email.subject, status: 'blocked', provider: account.type, error: 'suppressed recipient' });
    return { id: item.id, status: 'blocked', reason: 'suppressed' };
  }

  const timezone = campaign?.timezone || account.timezone || settings.timezone;
  const windowStart = campaign?.window_start || account.window_start;
  const windowEnd = campaign?.window_end || account.window_end;
  if (!withinWindow(windowStart, windowEnd, timezone)) {
    await supabase
      .from('send_queue')
      .update({ status: 'deferred', last_error: `Outside the sending window (${windowStart}-${windowEnd} ${timezone}).`, scheduled_at: nextWindowStart(windowStart, timezone) })
      .eq('id', item.id);
    return { id: item.id, status: 'deferred', reason: 'outside sending window' };
  }

  const dailyLimit = Math.min(
    ...[campaign?.daily_limit, account.daily_limit, settings.daily_send_limit].filter((v) => Number(v) > 0)
  );
  if (Number.isFinite(dailyLimit) && account.sent_today >= dailyLimit) {
    await supabase
      .from('send_queue')
      .update({ status: 'deferred', last_error: `Daily send limit (${dailyLimit}) reached.`, scheduled_at: nextWindowStart(windowStart, timezone) })
      .eq('id', item.id);
    return { id: item.id, status: 'deferred', reason: 'daily limit' };
  }

  const interval = Number(campaign?.interval_seconds || account.min_interval_seconds || settings.send_interval_seconds || 0);
  if (interval > 0) {
    const last = await lastSendAt(account.id);
    if (last && Date.now() - last < interval * 1000) {
      await supabase
        .from('send_queue')
        .update({ status: 'deferred', last_error: `Waiting for the ${interval}s interval between sends.`, scheduled_at: new Date(last + interval * 1000).toISOString() })
        .eq('id', item.id);
      return { id: item.id, status: 'deferred', reason: 'interval' };
    }
  }

  if (campaign?.id) {
    const { data: dup } = await supabase
      .from('send_logs')
      .select('id')
      .eq('campaign_id', campaign.id)
      .eq('to_email', item.to_email)
      .eq('status', 'sent')
      .limit(1);
    if (dup?.length) {
      await supabase.from('send_queue').update({ status: 'cancelled', last_error: 'Recipient already received an email in this campaign.' }).eq('id', item.id);
      return { id: item.id, status: 'cancelled', reason: 'duplicate' };
    }
  }

  const body = renderEmailBody(email, settings, lead);
  try {
    const sent = await sendWithAccount(account, { to: item.to_email, subject: email.subject, body });
    const stamp = nowIso();
    await supabase
      .from('send_queue')
      .update({ status: 'sent', sent_at: stamp, message_id: sent.messageId, attempts: (item.attempts || 0) + 1, last_error: null })
      .eq('id', item.id);
    await supabase.from('generated_emails').update({ status: 'sent', updated_at: stamp }).eq('id', email.id);
    await supabase
      .from('email_accounts')
      .update({ sent_today: (account.sent_today || 0) + 1, sent_today_date: todayInTz(timezone), last_error: null })
      .eq('id', account.id);
    await supabase.from('leads').update({ status: 'contacted', stage: 'contacted', last_contacted_at: stamp, updated_at: stamp }).eq('id', lead.id);
    if (campaign?.id) {
      await supabase
        .from('campaign_leads')
        .update({ status: 'sent', last_sent_at: stamp, current_step: 1 })
        .eq('campaign_id', campaign.id)
        .eq('lead_id', lead.id);
    }
    await writeLog({
      queue_id: item.id,
      email_id: email.id,
      account_id: account.id,
      campaign_id: item.campaign_id,
      lead_id: lead.id,
      to_email: item.to_email,
      subject: email.subject,
      status: 'sent',
      provider: sent.provider,
      message_id: sent.messageId,
      response: sent.response,
    });
    await logActivity({ userId, leadId: lead.id, entityType: 'email', entityId: email.id, action: 'email_sent', detail: `Sent to ${item.to_email} via ${sent.provider}`, meta: { message_id: sent.messageId, campaign_id: item.campaign_id } });
    return { id: item.id, status: 'sent', messageId: sent.messageId };
  } catch (err) {
    const message = String(err.message || err);
    const bounced = BOUNCE_RE.test(message);
    const status = bounced ? 'bounced' : 'failed';
    await supabase
      .from('send_queue')
      .update({ status: bounced ? 'failed' : 'failed', last_error: message, attempts: (item.attempts || 0) + 1 })
      .eq('id', item.id);
    await supabase.from('generated_emails').update({ status, updated_at: nowIso() }).eq('id', email.id);
    await supabase.from('email_accounts').update({ last_error: message }).eq('id', account.id);
    await writeLog({
      queue_id: item.id,
      email_id: email.id,
      account_id: account.id,
      campaign_id: item.campaign_id,
      lead_id: lead.id,
      to_email: item.to_email,
      subject: email.subject,
      status,
      provider: account.type,
      error: message,
    });
    if (bounced) {
      await supabase.from('leads').update({ status: 'archived', stage: 'bounced', updated_at: nowIso() }).eq('id', lead.id);
      if (campaign?.id) {
        await supabase.from('campaign_leads').update({ status: 'bounced', bounced: true }).eq('campaign_id', campaign.id).eq('lead_id', lead.id);
      }
      await addSuppression({ email: item.to_email, reason: 'bounce', source: 'send', userId });
      const { cancelFollowups } = await import('./followups.js');
      await cancelFollowups({ leadId: lead.id, reason: 'bounce' });
    }
    await logActivity({ userId, leadId: lead.id, entityType: 'email', entityId: email.id, action: bounced ? 'email_bounced' : 'email_failed', detail: `${item.to_email}: ${message}` });
    return { id: item.id, status, error: message };
  }
}

export async function processQueue({ limit = 5, queueIds = null, userId = null, settings = null } = {}) {
  const { getSettings } = await import('./settings.js');
  const cfg = settings || (await getSettings());
  let query = supabase
    .from('send_queue')
    .select('*')
    .in('status', ['queued', 'deferred'])
    .lte('scheduled_at', nowIso())
    .order('scheduled_at', { ascending: true })
    .limit(limit);
  if (queueIds?.length) query = supabase.from('send_queue').select('*').in('id', queueIds).limit(limit);
  const { data } = await query;
  const items = data || [];
  const results = [];
  for (const item of items) {
    results.push(await sendQueueItem(item, cfg, userId));
  }
  return {
    processed: results.length,
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'failed' || r.status === 'bounced').length,
    deferred: results.filter((r) => r.status === 'deferred').length,
    blocked: results.filter((r) => r.status === 'blocked' || r.status === 'cancelled').length,
    results,
  };
}

/** Real credential check + real message to the account's own address. */
export async function sendTestEmail(accountId, toEmail) {
  const { data: account } = await supabase.from('email_accounts').select('*').eq('id', accountId).maybeSingle();
  if (!account) return { ok: false, error: 'Account not found.' };
  const to = toEmail || account.from_email;
  const subject = 'LeadPilot sender test';
  const body = [
    'This is a test message sent from your LeadPilot sender account to verify the configuration.',
    '',
    `Sender: ${account.from_name || ''} <${account.from_email}>`,
    `Account type: ${account.type}`,
    `Sent at: ${new Date().toISOString()}`,
  ].join('\n');
  try {
    const sent = await sendWithAccount(account, { to, subject, body });
    await writeLog({ account_id: account.id, to_email: to, subject, status: 'sent', provider: sent.provider, message_id: sent.messageId, response: sent.response });
    await supabase.from('email_accounts').update({ last_error: null }).eq('id', account.id);
    return { ok: true, messageId: sent.messageId, to };
  } catch (err) {
    const message = String(err.message || err);
    await supabase.from('email_accounts').update({ last_error: message }).eq('id', account.id);
    await writeLog({ account_id: account.id, to_email: to, subject, status: 'failed', provider: account.type, error: message });
    return { ok: false, error: message };
  }
}

export async function verifySmtpConnection(accountId) {
  const { data: account } = await supabase.from('email_accounts').select('*').eq('id', accountId).maybeSingle();
  if (!account) return { ok: false, error: 'Account not found.' };
  if (account.type !== 'smtp') return { ok: false, error: 'SMTP verification only applies to SMTP accounts.' };
  const password = decrypt(account.password_enc);
  if (!password) return { ok: false, error: 'No SMTP password is stored for this account.' };
  try {
    const transporter = nodemailer.createTransport({
      host: account.smtp_host,
      port: Number(account.smtp_port) || 587,
      secure: !!account.smtp_secure,
      auth: { user: account.username || account.from_email, pass: password },
      connectionTimeout: 15000,
    });
    await transporter.verify();
    await supabase.from('email_accounts').update({ last_error: null }).eq('id', account.id);
    return { ok: true, message: 'SMTP connection and credentials verified.' };
  } catch (err) {
    const message = String(err.message || err);
    await supabase.from('email_accounts').update({ last_error: message }).eq('id', account.id);
    return { ok: false, error: message };
  }
}