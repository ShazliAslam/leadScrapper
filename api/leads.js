// Leads API: list (search / filter / sort / pagination), detail bundle, manual creation,
// updates, bulk actions and CSV / XLSX export.
import * as XLSX from 'xlsx';
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest, sanitizeSearch, pick } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { getLeadBundle, upsertContact } from '../lib/leads.js';
import { findExistingLead, normalizeDomain, normalizeCompany, dedupeKey } from '../lib/dedupe.js';
import { researchLead } from '../lib/extraction.js';
import { qualifyLead } from '../lib/qualify.js';
import { generateEmailsForLead } from '../lib/emailgen.js';
import { getSettings } from '../lib/settings.js';

export const config = { maxDuration: 60 };

const SORTABLE = {
  created_at: 'created_at',
  discovered_at: 'discovered_at',
  company_name: 'company_name',
  score: 'score',
  city: 'city',
  status: 'status',
  tier: 'tier',
  last_contacted_at: 'last_contacted_at',
};

const EDITABLE = [
  'company_name', 'website', 'industry', 'category', 'city', 'state', 'country', 'postal_code', 'address',
  'phone', 'email', 'size', 'description', 'status', 'stage', 'notes', 'contact_name', 'contact_title',
];

function buildQuery(params) {
  let query = supabase.from('leads').select('*', { count: 'exact' });
  const q = sanitizeSearch(params.q);
  if (q) {
    query = query.or(
      `company_name.ilike.%${q}%,domain.ilike.%${q}%,city.ilike.%${q}%,email.ilike.%${q}%,contact_name.ilike.%${q}%,category.ilike.%${q}%`
    );
  }
  if (params.status) query = query.eq('status', params.status);
  if (params.tier) query = query.eq('tier', params.tier);
  if (params.source) query = query.eq('source_slug', params.source);
  if (params.industry) query = query.ilike('industry', `%${sanitizeSearch(params.industry)}%`);
  if (params.country) query = query.ilike('country', `%${sanitizeSearch(params.country)}%`);
  if (params.city) query = query.ilike('city', `%${sanitizeSearch(params.city)}%`);
  if (params.minScore) query = query.gte('score', Number(params.minScore));
  if (params.hasEmail === 'true') query = query.not('email', 'is', null);
  if (params.hasEmail === 'false') query = query.is('email', null);
  return query;
}

function exportRows(leads, contactsByLead) {
  return leads.map((l) => {
    const contacts = contactsByLead[l.id] || [];
    return {
      Company: l.company_name,
      Website: l.website || '',
      Domain: l.domain || '',
      Industry: l.industry || '',
      Category: l.category || '',
      City: l.city || '',
      State: l.state || '',
      Country: l.country || '',
      Phone: l.phone || '',
      'Primary email': l.email || '',
      'Contact name': l.contact_name || '',
      'Contact title': l.contact_title || '',
      'All contacts': contacts.map((c) => `${c.name || ''} ${c.title ? `(${c.title})` : ''} ${c.email || ''}`.trim()).join(' | '),
      Status: l.status || '',
      Stage: l.stage || '',
      Score: l.score ?? '',
      Tier: l.tier || '',
      Source: l.source_name || '',
      'Source URL': l.source_url || '',
      'Discovered at': l.discovered_at || '',
      'Last contacted': l.last_contacted_at || '',
      Notes: l.notes || '',
    };
  });
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const params = req.query || {};
      if (params.id) {
        const bundle = await getLeadBundle(params.id);
        if (!bundle) return res.status(404).json({ error: 'Lead not found.' });
        const settings = await getSettings();
        return res.status(200).json({ ...bundle, footer_template: settings.sender_name ? true : false });
      }

      if (params.export) {
        let leads = [];
        if (params.ids) {
          const ids = String(params.ids).split(',').filter(Boolean);
          const { data } = await supabase.from('leads').select('*').in('id', ids).limit(5000);
          leads = data || [];
        } else {
          const query = buildQuery(params).order('created_at', { ascending: false }).limit(5000);
          const { data } = await query;
          leads = data || [];
        }
        const { data: contacts } = await supabase
          .from('contacts')
          .select('lead_id,name,title,email')
          .in('lead_id', leads.length ? leads.map((l) => l.id) : ['00000000-0000-0000-0000-000000000000']);
        const byLead = {};
        for (const c of contacts || []) (byLead[c.lead_id] = byLead[c.lead_id] || []).push(c);

        const rows = exportRows(leads, byLead);
        const worksheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Company: 'No leads matched the current filters' }]);
        const stamp = new Date().toISOString().slice(0, 10);
        if (params.export === 'csv') {
          const csv = XLSX.utils.sheet_to_csv(worksheet);
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="leadpilot-leads-${stamp}.csv"`);
          return res.status(200).send(csv);
        }
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Leads');
        const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="leadpilot-leads-${stamp}.xlsx"`);
        return res.status(200).send(buffer);
      }

      const page = Math.max(1, Number(params.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(params.pageSize) || 25));
      const sortCol = SORTABLE[params.sort] || 'created_at';
      const ascending = params.dir === 'asc';

      if (params.campaign) {
        const { data: links } = await supabase.from('campaign_leads').select('lead_id').eq('campaign_id', params.campaign);
        const ids = (links || []).map((l) => l.lead_id);
        const query = buildQuery(params).in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
        const { data, count, error } = await query
          .order(sortCol, { ascending, nullsFirst: false })
          .range((page - 1) * pageSize, page * pageSize - 1);
        if (error) throw new Error(error.message);
        return res.status(200).json({ leads: data || [], total: count || 0, page, pageSize });
      }

      const { data, count, error } = await buildQuery(params)
        .order(sortCol, { ascending, nullsFirst: false })
        .range((page - 1) * pageSize, page * pageSize - 1);
      if (error) throw new Error(error.message);

      const { data: facetRows } = await supabase
        .from('leads')
        .select('status,tier,source_slug,source_name,industry,country')
        .limit(5000);
      const facets = { status: {}, tier: {}, source: {}, industry: {}, country: {} };
      for (const row of facetRows || []) {
        if (row.status) facets.status[row.status] = (facets.status[row.status] || 0) + 1;
        if (row.tier) facets.tier[row.tier] = (facets.tier[row.tier] || 0) + 1;
        if (row.source_slug) facets.source[row.source_slug] = (facets.source[row.source_slug] || 0) + 1;
        if (row.industry) facets.industry[row.industry] = (facets.industry[row.industry] || 0) + 1;
        if (row.country) facets.country[row.country] = (facets.country[row.country] || 0) + 1;
      }

      return res.status(200).json({ leads: data || [], total: count || 0, page, pageSize, facets });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const companyName = String(body.company_name || '').trim();
      if (!companyName) return badRequest(res, 'Company name is required.');
      if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email))) {
        return badRequest(res, 'Please enter a valid email address.');
      }

      const { lead: existing, matchedOn } = await findExistingLead({
        company_name: companyName,
        website: body.website,
        email: body.email,
        city: body.city,
      });
      if (existing) {
        return res.status(409).json({
          error: `A lead matching this company already exists (matched on ${matchedOn}).`,
          lead_id: existing.id,
        });
      }

      const domain = normalizeDomain(body.website);
      const normalizedName = normalizeCompany(companyName);
      const { data: created, error } = await supabase
        .from('leads')
        .insert({
          company_name: companyName,
          normalized_name: normalizedName,
          domain,
          website: body.website || null,
          industry: body.industry || null,
          category: body.category || null,
          city: body.city || null,
          state: body.state || null,
          country: body.country || null,
          phone: body.phone || null,
          email: body.email ? String(body.email).toLowerCase() : null,
          contact_name: body.contact_name || null,
          contact_title: body.contact_title || null,
          description: body.description || null,
          notes: body.notes || null,
          source_slug: 'manual',
          source_name: 'Manual entry',
          source_url: body.website || null,
          source_refs: [{ source_slug: 'manual', source_name: 'Manual entry', source_url: body.website || null, discovered_at: nowIso() }],
          status: 'new',
          stage: 'discovered',
          dedupe_key: dedupeKey({ domain, normalized_name: normalizedName, city: body.city, country: body.country }),
          discovered_at: nowIso(),
          created_at: nowIso(),
          updated_at: nowIso(),
          owner_id: auth.user.id,
        })
        .select()
        .single();
      if (error) throw new Error(error.message);

      if (body.email) {
        await upsertContact(created.id, {
          email: String(body.email).toLowerCase(),
          name: body.contact_name,
          title: body.contact_title,
          source_url: body.website || null,
        });
      }
      await logActivity({ userId: auth.user.id, leadId: created.id, entityType: 'lead', entityId: created.id, action: 'created', detail: 'Lead added manually' });
      return res.status(201).json({ lead: created });
    }

    if (req.method === 'PUT') {
      const body = req.body || {};

      if (body.action === 'note') {
        if (!body.leadId || !body.note) return badRequest(res, 'A lead and a note are required.');
        const { data: lead } = await supabase.from('leads').select('*').eq('id', body.leadId).maybeSingle();
        if (!lead) return res.status(404).json({ error: 'Lead not found.' });
        const notes = [lead.notes, body.note].filter(Boolean).join('\n\n');
        const { data } = await supabase.from('leads').update({ notes, updated_at: nowIso() }).eq('id', lead.id).select().single();
        await logActivity({ userId: auth.user.id, leadId: lead.id, entityType: 'lead', entityId: lead.id, action: 'note_added', detail: String(body.note).slice(0, 200) });
        return res.status(200).json({ lead: data });
      }

      if (body.action === 'bulk') {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        if (!ids.length) return badRequest(res, 'Select at least one lead.');
        const operation = body.operation;

        if (operation === 'delete') {
          const { error } = await supabase.from('leads').delete().in('id', ids);
          if (error) throw new Error(error.message);
          await logActivity({ userId: auth.user.id, entityType: 'lead', action: 'bulk_delete', detail: `${ids.length} lead(s) deleted` });
          return res.status(200).json({ ok: true, affected: ids.length });
        }
        if (operation === 'set_status' || operation === 'set_stage') {
          const column = operation === 'set_status' ? 'status' : 'stage';
          const patch = { [column]: body.value, updated_at: nowIso() };
          if (operation === 'set_stage' && body.value === 'converted') patch.converted_at = nowIso();
          const { error } = await supabase.from('leads').update(patch).in('id', ids);
          if (error) throw new Error(error.message);
          return res.status(200).json({ ok: true, affected: ids.length });
        }
        if (operation === 'add_to_campaign') {
          if (!body.campaignId) return badRequest(res, 'Choose a campaign.');
          const rows = ids.map((leadId) => ({ campaign_id: body.campaignId, lead_id: leadId, status: 'pending', current_step: 0, created_at: nowIso() }));
          const { data: existing } = await supabase.from('campaign_leads').select('lead_id').eq('campaign_id', body.campaignId).in('lead_id', ids);
          const existingIds = new Set((existing || []).map((r) => r.lead_id));
          const fresh = rows.filter((r) => !existingIds.has(r.lead_id));
          if (fresh.length) {
            const { error } = await supabase.from('campaign_leads').insert(fresh);
            if (error) throw new Error(error.message);
          }
          return res.status(200).json({ ok: true, added: fresh.length, skipped: rows.length - fresh.length });
        }
        if (operation === 'research') {
          const settings = await getSettings();
          const results = [];
          for (const id of ids.slice(0, 3)) {
            const { data: lead } = await supabase.from('leads').select('*').eq('id', id).maybeSingle();
            if (!lead) continue;
            const r = await researchLead(lead, { userId: auth.user.id });
            results.push({ id, status: r.status });
          }
          return res.status(200).json({ ok: true, results, limited: ids.length > 3 });
        }
        if (operation === 'qualify') {
          const settings = await getSettings();
          const results = [];
          for (const id of ids.slice(0, 8)) {
            const { data: lead } = await supabase.from('leads').select('*').eq('id', id).maybeSingle();
            if (!lead) continue;
            const [{ data: research }, { data: contacts }] = await Promise.all([
              supabase.from('research').select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(1),
              supabase.from('contacts').select('*').eq('lead_id', id),
            ]);
            const r = await qualifyLead({ lead, research: research?.[0] || null, contacts: contacts || [], settings, engine: body.engine || 'auto', userId: auth.user.id });
            results.push({ id, ok: r.ok, score: r.score?.score, tier: r.score?.tier, engine: r.score?.engine, error: r.error });
          }
          return res.status(200).json({ ok: true, results, limited: ids.length > 8 });
        }
        if (operation === 'generate_email') {
          const settings = await getSettings();
          const results = [];
          for (const id of ids.slice(0, 4)) {
            const { data: lead } = await supabase.from('leads').select('*').eq('id', id).maybeSingle();
            if (!lead) continue;
            const [{ data: research }, { data: contacts }, { data: scores }] = await Promise.all([
              supabase.from('research').select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(1),
              supabase.from('contacts').select('*').eq('lead_id', id),
              supabase.from('scores').select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(1),
            ]);
            const { data: campaign } = body.campaignId
              ? await supabase.from('campaigns').select('*').eq('id', body.campaignId).maybeSingle()
              : { data: null };
            const r = await generateEmailsForLead({
              lead,
              research: research?.[0] || null,
              contacts: contacts || [],
              score: scores?.[0] || null,
              campaign,
              settings,
              engine: body.engine || 'auto',
              userId: auth.user.id,
              force: !!body.force,
            });
            results.push({ id, ok: r.ok, skipped: r.skipped, reason: r.reason || r.error, engine: r.engine });
          }
          return res.status(200).json({ ok: true, results, limited: ids.length > 4 });
        }
        return badRequest(res, `Unknown bulk operation "${operation}".`);
      }

      if (!body.id) return badRequest(res, 'A lead id is required.');
      const patch = pick(body.patch || {}, EDITABLE);
      if (!Object.keys(patch).length) return badRequest(res, 'Nothing to update.');
      if (patch.company_name) patch.normalized_name = normalizeCompany(patch.company_name);
      if (patch.website !== undefined) patch.domain = normalizeDomain(patch.website);
      if (patch.stage === 'converted') patch.converted_at = nowIso();
      patch.updated_at = nowIso();

      const { data, error } = await supabase.from('leads').update(patch).eq('id', body.id).select().single();
      if (error) throw new Error(error.message);
      await logActivity({
        userId: auth.user.id,
        leadId: body.id,
        entityType: 'lead',
        entityId: body.id,
        action: 'updated',
        detail: `Updated: ${Object.keys(patch).filter((k) => k !== 'updated_at').join(', ')}`,
      });
      return res.status(200).json({ lead: data });
    }

    if (req.method === 'DELETE') {
      const body = req.body || {};
      const ids = body.ids || (body.id ? [body.id] : []);
      if (!ids.length) return badRequest(res, 'Nothing to delete.');
      const { error } = await supabase.from('leads').delete().in('id', ids);
      if (error) throw new Error(error.message);
      return res.status(200).json({ ok: true, deleted: ids.length });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'leads API');
  }
}