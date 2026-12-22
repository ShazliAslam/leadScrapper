// Lead + contact helpers shared by discovery, extraction and the API routes.
import supabase, { nowIso } from './db.js';

export async function upsertContact(leadId, c) {
  if (!c || (!c.email && !c.name)) return null;
  const email = c.email ? String(c.email).trim().toLowerCase() : null;
  let existing = null;
  if (email) {
    const { data } = await supabase.from('contacts').select('*').eq('lead_id', leadId).eq('email', email).limit(1);
    existing = data?.[0] || null;
  }
  if (!existing && c.name) {
    const { data } = await supabase.from('contacts').select('*').eq('lead_id', leadId).ilike('name', c.name).limit(1);
    existing = data?.[0] || null;
  }

  const payload = {
    lead_id: leadId,
    name: c.name || null,
    title: c.title || null,
    role: c.role || null,
    email,
    email_status: c.email_status || 'unverified',
    email_valid: c.email_valid ?? null,
    is_decision_maker: !!c.is_decision_maker,
    phone: c.phone || null,
    linkedin_url: c.linkedin_url || null,
    source_url: c.source_url || null,
    found_at: c.found_at || nowIso(),
  };

  if (existing) {
    const merged = { ...payload };
    for (const key of ['name', 'title', 'role', 'phone', 'linkedin_url', 'source_url']) {
      if (!merged[key] && existing[key]) merged[key] = existing[key];
    }
    if (existing.is_decision_maker) merged.is_decision_maker = true;
    const { data } = await supabase.from('contacts').update(merged).eq('id', existing.id).select().single();
    return data || existing;
  }
  const { data, error } = await supabase
    .from('contacts')
    .insert({ ...payload, created_at: nowIso() })
    .select()
    .single();
  if (error) {
    console.error('upsertContact failed:', error.message);
    return null;
  }
  return data;
}

/** Pick the best contact for outreach: a named decision maker with a valid email, else any valid email. */
export async function pickPrimaryContact(leadId) {
  const { data } = await supabase.from('contacts').select('*').eq('lead_id', leadId);
  const contacts = data || [];
  if (!contacts.length) return null;
  const withEmail = contacts.filter((c) => c.email && c.email_status !== 'invalid');
  if (!withEmail.length) return null;
  const scored = withEmail.map((c) => {
    let score = 0;
    if (c.is_decision_maker) score += 40;
    if (c.name) score += 20;
    if (c.email_status === 'mx_ok') score += 15;
    if (!/^(info|contact|hello|admin|office|sales|support)@/i.test(c.email)) score += 15;
    return { c, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].c;
}

export async function refreshLeadContactSummary(leadId) {
  const contact = await pickPrimaryContact(leadId);
  const patch = { updated_at: nowIso() };
  if (contact) {
    patch.email = contact.email;
    patch.contact_name = contact.name || null;
    patch.contact_title = contact.title || null;
    patch.email_status = contact.email_status || 'unverified';
  } else {
    patch.email = null;
    patch.contact_name = null;
    patch.contact_title = null;
  }
  const { data } = await supabase.from('leads').update(patch).eq('id', leadId).select().single();
  return data;
}

export async function updateLead(leadId, patch) {
  const { data, error } = await supabase
    .from('leads')
    .update({ ...patch, updated_at: nowIso() })
    .eq('id', leadId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function getLeadBundle(leadId) {
  const { data: lead, error } = await supabase.from('leads').select('*').eq('id', leadId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!lead) return null;

  const [contacts, research, scores, emails, replies, followups, activity, campaignLinks] = await Promise.all([
    supabase.from('contacts').select('*').eq('lead_id', leadId).order('is_decision_maker', { ascending: false }),
    supabase.from('research').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }),
    supabase.from('scores').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }),
    supabase.from('generated_emails').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }),
    supabase.from('replies').select('*').eq('lead_id', leadId).order('received_at', { ascending: false }),
    supabase.from('followup_logs').select('*').eq('lead_id', leadId).order('scheduled_at', { ascending: true }),
    supabase.from('activity_logs').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(60),
    supabase.from('campaign_leads').select('*, campaigns(id,name,status)').eq('lead_id', leadId),
  ]);

  return {
    lead,
    contacts: contacts.data || [],
    research: research.data || [],
    scores: scores.data || [],
    emails: emails.data || [],
    replies: replies.data || [],
    followups: followups.data || [],
    activity: activity.data || [],
    campaigns: campaignLinks.data || [],
  };
}