// Emails API: generated emails, approval workflow, send queue and sending.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { getSettings } from '../lib/settings.js';
import { queueEmail, processQueue, buildFooter } from '../lib/sending.js';

export const config = { maxDuration: 60 };

async function decorate(emails) {
  if (!emails.length) return [];
  const leadIds = [...new Set(emails.map((e) => e.lead_id).filter(Boolean))];
  const campaignIds = [...new Set(emails.map((e) => e.campaign_id).filter(Boolean))];
  const [{ data: leads }, { data: campaigns }, { data: contacts }] = await Promise.all([
    supabase.from('leads').select('id,company_name,website,city,state,country,source_name,source_url,score,tier,email,contact_name,contact_title').in('id', leadIds.length ? leadIds : ['00000000-0000-0000-0000-000000000000']),
    supabase.from('campaigns').select('id,name,status,autonomous,approval_required').in('id', campaignIds.length ? campaignIds : ['00000000-0000-0000-0000-000000000000']),
    supabase.from('contacts').select('id,lead_id,name,title,email,email_status,is_decision_maker').in('lead_id', leadIds.length ? leadIds : ['00000000-0000-0000-0000-000000000000']),
  ]);
  const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l]));
  const campaignMap = Object.fromEntries((campaigns || []).map((c) => [c.id, c]));
  const contactMap = Object.fromEntries((contacts || []).map((c) => [c.id, c]));
  const byLeadContacts = {};
  for (const c of contacts || []) (byLeadContacts[c.lead_id] = byLeadContacts[c.lead_id] || []).push(c);
  const settings = await getSettings();

  return emails.map((e) => {
    const lead = leadMap[e.lead_id] || null;
    const contact = contactMap[e.contact_id] || (byLeadContacts[e.lead_id] || [])[0] || null;
    return {
      ...e,
      lead,
      campaign: campaignMap[e.campaign_id] || null,
      contact,
      footer: buildFooter({ settings, lead }),
    };
  });
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const { status, campaign, leadId, kind, queue } = req.query || {};
      if (queue === 'true') {
        const { data } = await supabase.from('send_queue').select('*').order('created_at', { ascending: false }).limit(200);
        const ids = [...new Set((data || []).map((q) => q.lead_id))];
        const { data: leads } = await supabase.from('leads').select('id,company_name').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
        const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l.company_name]));
        return res.status(200).json({
          queue: (data || []).map((q) => ({ ...q, company_name: leadMap[q.lead_id] || null })),
        });
      }

      let query = supabase.from('generated_emails').select('*').order('created_at', { ascending: false }).limit(300);
      if (status) query = query.eq('status', status);
      if (campaign) query = query.eq('campaign_id', campaign);
      if (leadId) query = query.eq('lead_id', leadId);
      if (kind) query = query.eq('kind', kind);
      const { data, error } = await query;
      if (error) throw new Error(error.message);

      const { data: all } = await supabase.from('generated_emails').select('status').limit(5000);
      const counts = {};
      for (const row of all || []) counts[row.status] = (counts[row.status] || 0) + 1;

      return res.status(200).json({ emails: await decorate(data || []), counts });
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      const ids = Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : [];
      if (!ids.length) return badRequest(res, 'Nothing selected.');
      const action = body.action;

      if (action === 'approve' || action === 'reject') {
        const status = action === 'approve' ? 'approved' : 'rejected';
        const { data, error } = await supabase
          .from('generated_emails')
          .update({ status, approved_by: auth.user.id, approved_at: nowIso(), updated_at: nowIso() })
          .in('id', ids)
          .select();
        if (error) throw new Error(error.message);
        await logActivity({
          userId: auth.user.id,
          entityType: 'email',
          action: action === 'approve' ? 'emails_approved' : 'emails_rejected',
          detail: `${(data || []).length} email(s) ${status}`,
        });
        return res.status(200).json({ ok: true, emails: await decorate(data || []) });
      }

      if (action === 'edit') {
        const patch = { updated_at: nowIso() };
        if (body.subject !== undefined) patch.subject = String(body.subject).slice(0, 200);
        if (body.body !== undefined) patch.body = String(body.body);
        if (!patch.subject && !patch.body) return badRequest(res, 'Provide a subject or a body.');
        const { data, error } = await supabase.from('generated_emails').update(patch).eq('id', ids[0]).select().single();
        if (error) throw new Error(error.message);
        const [decorated] = await decorate([data]);
        return res.status(200).json({ ok: true, email: decorated });
      }

      if (action === 'cancel') {
        const { error } = await supabase
          .from('generated_emails')
          .update({ status: 'cancelled', updated_at: nowIso() })
          .in('id', ids);
        if (error) throw new Error(error.message);
        await supabase.from('send_queue').update({ status: 'cancelled' }).in('email_id', ids).in('status', ['queued', 'deferred']);
        return res.status(200).json({ ok: true });
      }

      return badRequest(res, `Unknown email action "${action}".`);
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;

      if (action === 'queue' || action === 'send') {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        if (!ids.length) return badRequest(res, 'Select at least one approved email.');
        const { data: emails } = await supabase.from('generated_emails').select('*').in('id', ids);
        const results = [];
        for (const email of emails || []) {
          if (!['approved', 'queued', 'pending_approval'].includes(email.status) && action === 'queue') {
            results.push({ id: email.id, ok: false, error: `Email is ${email.status} - approve it first.` });
            continue;
          }
          const [{ data: campaign }, { data: contacts }] = await Promise.all([
            email.campaign_id
              ? supabase.from('campaigns').select('*').eq('id', email.campaign_id).maybeSingle()
              : Promise.resolve({ data: null }),
            supabase.from('contacts').select('*').eq('lead_id', email.lead_id),
          ]);
          const contact =
            (contacts || []).find((c) => c.id === email.contact_id) ||
            (contacts || []).find((c) => c.email && c.email_status !== 'invalid') ||
            null;
          const queued = await queueEmail({ email, contact, campaign });
          results.push({ id: email.id, ok: queued.ok, error: queued.error, duplicate: queued.duplicate, queue_id: queued.queue?.id });
        }

        if (action === 'send') {
          const queueIds = results.filter((r) => r.ok && r.queue_id).map((r) => r.queue_id);
          const sendResult = queueIds.length ? await processQueue({ queueIds, userId: auth.user.id }) : null;
          return res.status(200).json({ ok: true, queued: results, send: sendResult });
        }
        return res.status(200).json({ ok: true, queued: results });
      }

      if (action === 'process') {
        const result = await processQueue({ limit: Number(body.limit) || 5, userId: auth.user.id });
        return res.status(200).json({ ok: true, ...result });
      }

      return badRequest(res, `Unknown email action "${action}".`);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'emails API');
  }
}