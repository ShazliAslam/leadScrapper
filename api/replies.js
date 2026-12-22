// Replies / inbox API: sync from Gmail API or IMAP, review and classify replies.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { syncAccountReplies } from '../lib/replies.js';
import { addSuppression } from '../lib/sending.js';
import { cancelFollowups } from '../lib/followups.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const { classification, handled } = req.query || {};
      let query = supabase.from('replies').select('*').order('received_at', { ascending: false }).limit(200);
      if (classification) query = query.eq('classification', classification);
      if (handled === 'true') query = query.eq('handled', true);
      if (handled === 'false') query = query.eq('handled', false);
      const { data: replies, error } = await query;
      if (error) throw new Error(error.message);

      const leadIds = [...new Set((replies || []).map((r) => r.lead_id).filter(Boolean))];
      const [{ data: leads }, { data: accounts }, { data: all }] = await Promise.all([
        supabase.from('leads').select('id,company_name,website,city,state,country,score,tier,stage,status,email').in('id', leadIds.length ? leadIds : ['00000000-0000-0000-0000-000000000000']),
        supabase.from('email_accounts').select('id,name,from_email,type,active,last_synced_at,last_error'),
        supabase.from('replies').select('classification,handled').limit(5000),
      ]);
      const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l]));
      const counts = { total: (all || []).length, unhandled: 0, interested: 0, unsubscribe: 0, bounce: 0, not_interested: 0 };
      for (const r of all || []) {
        if (!r.handled) counts.unhandled += 1;
        if (counts[r.classification] !== undefined) counts[r.classification] += 1;
      }

      return res.status(200).json({
        replies: (replies || []).map((r) => ({ ...r, lead: leadMap[r.lead_id] || null })),
        counts,
        accounts: accounts || [],
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      if (body.action === 'sync') {
        const { data: accounts } = body.accountId
          ? await supabase.from('email_accounts').select('*').eq('id', body.accountId)
          : await supabase.from('email_accounts').select('*').eq('active', true);
        if (!accounts?.length) {
          return res.status(200).json({
            ok: false,
            error: 'No active sender account is configured. Connect Gmail or an SMTP/IMAP account in Integrations.',
          });
        }
        const results = [];
        for (const account of accounts) {
          const r = await syncAccountReplies(account.id, { days: Number(body.days) || 7 });
          results.push({ account: account.from_email, type: account.type, ...r });
        }
        return res.status(200).json({ ok: true, results });
      }
      return badRequest(res, `Unknown replies action "${body.action}".`);
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      if (!body.id) return badRequest(res, 'A reply id is required.');
      const patch = { handled_at: body.handled ? nowIso() : null };
      if (body.handled !== undefined) patch.handled = !!body.handled;
      if (body.classification) patch.classification = body.classification;

      const { data: reply, error } = await supabase.from('replies').update(patch).eq('id', body.id).select().single();
      if (error) throw new Error(error.message);

      if (body.classification) {
        const stageMap = {
          interested: 'interested',
          not_interested: 'not_interested',
          unsubscribe: 'unsubscribed',
          bounce: 'bounced',
          out_of_office: 'replied',
          question: 'replied',
          other: 'replied',
        };
        const leadPatch = { stage: stageMap[body.classification] || 'replied', updated_at: nowIso() };
        if (body.classification === 'interested') leadPatch.status = 'replied';
        if (body.classification === 'bounce') leadPatch.status = 'archived';
        await supabase.from('leads').update(leadPatch).eq('id', reply.lead_id);

        if (body.classification === 'unsubscribe') {
          await addSuppression({ email: reply.from_email, reason: 'unsubscribe', source: 'inbox', userId: auth.user.id });
          await cancelFollowups({ leadId: reply.lead_id, reason: 'unsubscribe' });
        }
        if (body.classification === 'bounce') {
          await addSuppression({ email: reply.from_email, reason: 'bounce', source: 'inbox', userId: auth.user.id });
          await cancelFollowups({ leadId: reply.lead_id, reason: 'bounce' });
        }
      }
      if (body.markConverted) {
        await supabase.from('leads').update({ status: 'converted', stage: 'converted', converted_at: nowIso(), updated_at: nowIso() }).eq('id', reply.lead_id);
      }

      await logActivity({
        userId: auth.user.id,
        leadId: reply.lead_id,
        entityType: 'reply',
        entityId: reply.id,
        action: 'reply_updated',
        detail: `Reply marked ${body.classification || (body.handled ? 'handled' : 'unhandled')}`,
      });
      return res.status(200).json({ reply });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'replies API');
  }
}