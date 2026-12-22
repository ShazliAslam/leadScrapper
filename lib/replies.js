// Reply tracking: Gmail API and IMAP. Detects replies, bounces and unsubscribes,
// classifies them and stops the sequence for that lead.
import { ImapFlow } from 'imapflow';
import supabase, { nowIso, logActivity } from './db.js';
import { decrypt } from './crypto.js';
import { fetchText } from './http.js';
import { refreshGmailToken, addSuppression } from './sending.js';
import { cancelFollowups } from './followups.js';

export function classifyReply({ subject = '', body = '', from = '' }) {
  const text = `${subject} ${body}`.toLowerCase();
  if (/(mail delivery failed|undeliverable|delivery status notification|returned mail|mailbox unavailable|user unknown|address not found)/.test(text) || /mailer-daemon|postmaster@/i.test(from)) {
    return { classification: 'bounce', confidence: 0.9 };
  }
  if (/(unsubscribe|remove me|take me off|stop emailing|opt out|do not contact|please remove)/.test(text)) {
    return { classification: 'unsubscribe', confidence: 0.85 };
  }
  if (/(out of office|automatic reply|auto-reply|away from my desk|on vacation|limited access to email)/.test(text)) {
    return { classification: 'out_of_office', confidence: 0.85 };
  }
  if (/(not interested|no thank|no thanks|not a good fit|we're all set|we are all set|not right now|not for us|pass on this)/.test(text)) {
    return { classification: 'not_interested', confidence: 0.75 };
  }
  if (/(interested|sounds good|let's talk|lets talk|schedule a|call me|tell me more|how much|pricing|quote|yes please|happy to chat|book a|when can we)/.test(text)) {
    return { classification: 'interested', confidence: 0.7 };
  }
  if (/\?/.test(body)) return { classification: 'question', confidence: 0.5 };
  return { classification: 'other', confidence: 0.4 };
}

async function matchLead({ fromEmail, inReplyTo }) {
  const email = String(fromEmail || '').toLowerCase();
  if (email) {
    const { data: contacts } = await supabase.from('contacts').select('lead_id').eq('email', email).limit(1);
    if (contacts?.length) return { leadId: contacts[0].lead_id, matchedOn: 'contact email' };
    const { data: leads } = await supabase.from('leads').select('id').eq('email', email).limit(1);
    if (leads?.length) return { leadId: leads[0].id, matchedOn: 'lead email' };
  }
  if (inReplyTo) {
    const { data: logs } = await supabase.from('send_logs').select('lead_id,campaign_id,email_id').eq('message_id', inReplyTo).limit(1);
    if (logs?.length) return { leadId: logs[0].lead_id, campaignId: logs[0].campaign_id, emailId: logs[0].email_id, matchedOn: 'in-reply-to' };
  }
  return { leadId: null, matchedOn: null };
}

export async function recordReply({ account, fromEmail, fromName, subject, body, messageId, inReplyTo, receivedAt }) {
  if (messageId) {
    const { data: existing } = await supabase.from('replies').select('id').eq('message_id', messageId).limit(1);
    if (existing?.length) return { ok: true, duplicate: true };
  }
  const match = await matchLead({ fromEmail, inReplyTo });
  if (!match.leadId) return { ok: false, reason: 'unmatched sender' };

  const { classification, confidence } = classifyReply({ subject, body, from: fromEmail });
  const campaignId = match.campaignId || null;

  const { data: reply, error } = await supabase
    .from('replies')
    .insert({
      lead_id: match.leadId,
      campaign_id: campaignId,
      email_id: match.emailId || null,
      account_id: account?.id || null,
      from_email: String(fromEmail || '').toLowerCase(),
      from_name: fromName || null,
      to_email: account?.from_email || null,
      subject: subject || null,
      body: String(body || '').slice(0, 8000),
      message_id: messageId || null,
      in_reply_to: inReplyTo || null,
      received_at: receivedAt || nowIso(),
      classification,
      confidence,
      handled: false,
      created_at: nowIso(),
    })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };

  const leadPatch = { updated_at: nowIso() };
  if (classification === 'bounce') {
    leadPatch.status = 'archived';
    leadPatch.stage = 'bounced';
  } else if (classification === 'unsubscribe') {
    leadPatch.stage = 'unsubscribed';
  } else if (classification === 'interested') {
    leadPatch.status = 'replied';
    leadPatch.stage = 'interested';
  } else if (classification === 'not_interested') {
    leadPatch.status = 'replied';
    leadPatch.stage = 'not_interested';
  } else {
    leadPatch.status = 'replied';
    leadPatch.stage = 'replied';
  }
  await supabase.from('leads').update(leadPatch).eq('id', match.leadId);

  if (campaignId) {
    await supabase
      .from('campaign_leads')
      .update({
        status: classification === 'bounce' ? 'bounced' : classification === 'unsubscribe' ? 'unsubscribed' : 'replied',
        replied: classification !== 'bounce',
        replied_at: nowIso(),
        bounced: classification === 'bounce',
        unsubscribed: classification === 'unsubscribe',
      })
      .eq('campaign_id', campaignId)
      .eq('lead_id', match.leadId);
  }

  if (classification === 'unsubscribe' || classification === 'bounce') {
    await addSuppression({ email: fromEmail, reason: classification, source: 'reply', leadId: match.leadId });
  }
  await cancelFollowups({ leadId: match.leadId, reason: classification });

  await logActivity({
    leadId: match.leadId,
    entityType: 'reply',
    entityId: reply.id,
    action: `reply_${classification}`,
    detail: `${fromEmail}: ${classification} (matched on ${match.matchedOn})`,
    meta: { subject, confidence },
  });

  return { ok: true, reply, classification };
}

function decodeBase64Url(value) {
  try {
    return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function walkGmailParts(payload) {
  const out = [];
  const stack = [payload];
  while (stack.length) {
    const part = stack.pop();
    if (!part) continue;
    if (part.parts) stack.push(...part.parts);
    if (part.body?.data && part.mimeType?.startsWith('text/')) {
      out.push({ mimeType: part.mimeType, text: decodeBase64Url(part.body.data) });
    }
  }
  return out;
}

export async function syncGmailReplies(account, { days = 7 } = {}) {
  const accessToken = await refreshGmailToken(account);
  const query = `newer_than:${days}d -from:me`;
  const listRes = await fetchText(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=40`,
    { headers: { Authorization: `Bearer ${accessToken}` }, accept: 'application/json' }
  );
  let list = null;
  try {
    list = JSON.parse(listRes.text);
  } catch {
    /* ignore */
  }
  if (!listRes.ok) throw new Error(`Gmail API list failed: ${list?.error?.message || `HTTP ${listRes.status}`}`);

  const found = [];
  for (const msg of list.messages || []) {
    const res = await fetchText(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=full`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      accept: 'application/json',
    });
    let full = null;
    try {
      full = JSON.parse(res.text);
    } catch {
      continue;
    }
    if (!res.ok) continue;
    const headers = Object.fromEntries((full.payload?.headers || []).map((h) => [h.name.toLowerCase(), h.value]));
    const parts = walkGmailParts(full.payload);
    const body = parts.find((p) => p.mimeType === 'text/plain')?.text || full.snippet || '';
    const fromHeader = headers.from || '';
    const emailMatch = fromHeader.match(/<([^>]+)>/);
    const fromEmail = (emailMatch ? emailMatch[1] : fromHeader).trim().toLowerCase();
    const fromName = fromHeader.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || null;
    const result = await recordReply({
      account,
      fromEmail,
      fromName,
      subject: headers.subject || '',
      body,
      messageId: headers['message-id'] || msg.id,
      inReplyTo: headers['in-reply-to'] || null,
      receivedAt: full.internalDate ? new Date(Number(full.internalDate)).toISOString() : nowIso(),
    });
    if (result.ok && !result.duplicate) found.push({ id: msg.id, classification: result.classification });
  }
  return { provider: 'gmail_api', scanned: (list.messages || []).length, newReplies: found };
}

export async function syncImapReplies(account, { days = 7 } = {}) {
  const password = decrypt(account.imap_password_enc || account.password_enc);
  if (!password) throw new Error('No IMAP password is stored for this account.');
  const client = new ImapFlow({
    host: account.imap_host || 'imap.gmail.com',
    port: Number(account.imap_port) || 993,
    secure: true,
    auth: { user: account.imap_username || account.username || account.from_email, pass: password },
    logger: false,
    connectionTimeout: 15000,
  });
  const found = [];
  let scanned = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - days * 86400000);
      const uids = await client.search({ since, seen: false }, { uid: true });
      const list = uids || [];
      for (const uid of list.slice(0, 40)) {
        const msg = await client.fetchOne(
          uid,
          { envelope: true, bodyParts: ['TEXT', '1', '1.1'], flags: true },
          { uid: true }
        );
        if (!msg) continue;
        scanned += 1;
        const env = msg.envelope || {};
        const from = (env.from || [])[0] || {};
        const part = (msg.bodyParts || []).find((p) => p.type === 'text/plain') || (msg.bodyParts || [])[0];
        const body = part?.content ? part.content.toString('utf8') : '';
        const result = await recordReply({
          account,
          fromEmail: from.address || '',
          fromName: from.name || null,
          subject: env.subject || '',
          body: body.replace(/^[\s\S]*?\r?\n\r?\n/, '').slice(0, 8000),
          messageId: env.messageId || null,
          inReplyTo: env.inReplyTo || null,
          receivedAt: env.date ? new Date(env.date).toISOString() : nowIso(),
        });
        if (result.ok && !result.duplicate) found.push({ id: env.messageId, classification: result.classification });
      }
    } finally {
      lock.release();
    }
  } finally {
    try {
      await client.logout();
    } catch {
      /* already closed */
    }
  }
  return { provider: 'imap', scanned, newReplies: found };
}

export async function syncAccountReplies(accountId, opts = {}) {
  const { data: account } = await supabase.from('email_accounts').select('*').eq('id', accountId).maybeSingle();
  if (!account) return { ok: false, error: 'Account not found.' };
  try {
    const result = account.type === 'gmail_oauth' && !account.imap_password_enc
      ? await syncGmailReplies(account, opts)
      : await syncImapReplies(account, opts);
    await supabase.from('email_accounts').update({ last_synced_at: nowIso(), last_error: null }).eq('id', account.id);
    return { ok: true, ...result };
  } catch (err) {
    const message = String(err.message || err);
    await supabase.from('email_accounts').update({ last_error: message }).eq('id', account.id);
    return { ok: false, error: message };
  }
}