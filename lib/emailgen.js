// Email generation: two concise, unique, personalised variations per qualified lead.
// LLM engine (Gemini/OpenRouter) or a template engine that uses only extracted evidence.
// The compliance footer (sender identification + opt-out) is appended by the sender.
import supabase, { nowIso, logActivity } from './db.js';
import { callLLM, getAiConfig } from './ai.js';
import { pickPrimaryContact } from './leads.js';
import { servicesList } from './settings.js';

const SYSTEM_PROMPT = `You write short, professional cold emails for a B2B outreach platform.
You receive an EVIDENCE object containing only facts that were actually observed about the recipient's company.

ABSOLUTE RULES
1. Never invent facts. No claims about the company's problems, budget, tools, hiring, growth or buying intent.
2. Personalisation must come from the evidence: a publicly listed service, a named person, a page you actually saw, or the directory listing itself.
3. Two variations with different structures and different subjects. Each body under 110 words.
4. Professional, plain, human. No hype, no "I hope this finds you well", no fake familiarity, no flattery, no emojis, no ALL CAPS.
5. One clear, low-pressure call to action - a question.
6. Do NOT add a signature, address or unsubscribe line: the platform appends them.

Return ONLY this JSON:
{"emails":[{"subject":"","body":""},{"subject":"","body":""}]}`;

function firstName(contact) {
  if (!contact?.name) return null;
  const parts = String(contact.name).trim().split(/\s+/);
  return parts[0];
}

function observationSentences({ lead, research, contacts }) {
  const out = [];
  const r = research || {};
  const dm = (r.decision_makers || [])[0] || contacts.find((c) => c.is_decision_maker && c.name);
  if (dm) {
    out.push({
      text: `I saw on your site that ${dm.name} is listed as ${dm.title}.`,
      source: dm.source_url || r.website_url || lead.website,
    });
  }
  if ((r.services || []).length >= 2) {
    const names = r.services.slice(0, 3).map((s) => s.name);
    out.push({
      text: `Your services page lists ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} - I read through it before writing.`,
      source: r.services[0].source_url || r.website_url,
    });
  } else if ((r.services || []).length === 1) {
    out.push({ text: `I noticed your site highlights ${r.services[0].name}.`, source: r.services[0].source_url });
  }
  if (lead.description && lead.description.length > 30) {
    out.push({
      text: `Your listing describes you as "${String(lead.description).slice(0, 140).trim()}${lead.description.length > 140 ? '…' : ''}".`,
      source: lead.source_url || lead.website,
    });
  }
  if (!out.length) {
    out.push({
      text: `I came across ${lead.company_name} while researching ${lead.category || 'businesses'} in ${[lead.city, lead.state].filter(Boolean).join(', ') || 'your area'} on ${lead.source_name || 'a public directory'}.`,
      source: lead.source_url || lead.website,
    });
  }
  return out;
}

function templateEmails({ lead, research, contacts, settings, score, contact }) {
  const name = firstName(contact);
  const greeting = name ? `Hi ${name},` : 'Hi there,';
  const obs = observationSentences({ lead, research, contacts });
  const service = score?.recommended_service || servicesList(settings)[0] || 'what I do';
  const valueProp = settings.value_proposition || `I help businesses with ${service}.`;
  const senderIntro = `I'm ${settings.sender_name}${settings.sender_title ? `, ${settings.sender_title}` : ''}${
    settings.sender_company && settings.sender_company !== settings.sender_name ? ` at ${settings.sender_company}` : ''
  }.`;
  const topic = lead.category || 'your work';

  const a = {
    subject: `${lead.company_name} - quick question about ${topic.toLowerCase()}`,
    body: [
      greeting,
      '',
      obs[0].text,
      '',
      `${senderIntro} ${valueProp}`,
      '',
      `Would it be useful to compare notes on ${service.toLowerCase()}? If so, I can send a short overview by email - no call needed.`,
    ].join('\n'),
  };
  const second = obs[1] || obs[0];
  const b = {
    subject: `Question for ${lead.company_name}`,
    body: [
      greeting,
      '',
      second.text,
      '',
      `I work with ${topic.toLowerCase()} businesses on ${service.toLowerCase()}. ${valueProp}`,
      '',
      `Is this something ${lead.company_name} is looking at this year, or is it handled internally? Either answer is useful to me.`,
    ].join('\n'),
  };
  return [a, b].map((e) => ({ ...e, engine: 'template', model: null, evidence: [obs[0].source, second.source].filter(Boolean) }));
}

function cleanBody(body) {
  return String(body || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function generateEmailsForLead({
  lead,
  research,
  contacts,
  score,
  campaign = null,
  settings,
  engine = 'auto',
  userId = null,
  force = false,
}) {
  const contact = await pickPrimaryContact(lead.id);
  if (!contact || !contact.email) {
    return { ok: false, skipped: true, reason: 'No validated public email address is available for this lead.' };
  }

  const campaignId = campaign?.id || null;
  const { data: existing } = await supabase
    .from('generated_emails')
    .select('*')
    .eq('lead_id', lead.id)
    .eq('kind', 'initial');
  const sameCampaign = (existing || []).filter((e) => (e.campaign_id || null) === campaignId);
  if (sameCampaign.length >= 2 && !force) {
    return { ok: true, skipped: true, reason: 'Two variations already exist for this lead and campaign.', emails: sameCampaign };
  }

  let drafts = null;
  let engineUsed = 'template';
  let model = null;
  let llmError = null;

  const config = engine === 'template' ? null : await getAiConfig();
  if (engine !== 'template' && !config && engine !== 'auto') {
    return { ok: false, error: 'No AI provider is configured. Configure Gemini or OpenRouter in Integrations, or use the template engine.' };
  }

  if (config) {
    const evidence = {
      company: {
        name: lead.company_name,
        website: lead.website,
        category: lead.category,
        city: lead.city,
        state: lead.state,
        country: lead.country,
        description: lead.description,
        listed_on: lead.source_name,
        listing_url: lead.source_url,
      },
      website_observations: {
        services: (research?.services || []).slice(0, 8),
        decision_makers: (research?.decision_makers || []).slice(0, 3),
        pages_seen: (research?.pages || []).slice(0, 5).map((p) => p.url),
        tech_signals: research?.tech_signals || {},
      },
      qualification: score
        ? { score: score.score, tier: score.tier, opportunity: score.opportunity, recommended_service: score.recommended_service, angle: score.angle }
        : null,
      recipient: { name: contact.name, title: contact.title, email: contact.email },
    };
    const prompt = JSON.stringify(
      {
        evidence,
        sender: {
          name: settings.sender_name,
          title: settings.sender_title,
          company: settings.sender_company,
          services: servicesList(settings),
          value_proposition: settings.value_proposition,
        },
        instructions: 'Write two variations. Reference at least one concrete observation from the evidence in each.',
      },
      null,
      2
    );
    const llm = await callLLM({ config, system: SYSTEM_PROMPT, prompt, maxTokens: 1200, temperature: 0.45 });
    if (llm.ok && Array.isArray(llm.json?.emails) && llm.json.emails.length >= 2) {
      drafts = llm.json.emails.slice(0, 2).map((e) => ({
        subject: String(e.subject || '').trim(),
        body: cleanBody(e.body),
        engine: config.provider,
        model: llm.model,
        evidence: (research?.pages || []).slice(0, 3).map((p) => p.url),
      }));
      engineUsed = config.provider;
      model = llm.model;
    } else {
      llmError = llm.error || 'The model did not return two email variations.';
      if (engine !== 'auto') return { ok: false, error: llmError };
    }
  }

  if (!drafts) {
    drafts = templateEmails({ lead, research, contacts, settings, score, contact });
  }

  // Replace previous drafts for this lead+campaign when regenerating.
  if (sameCampaign.length && force) {
    const deletable = sameCampaign.filter((e) => ['draft', 'pending_approval', 'rejected'].includes(e.status));
    for (const row of deletable) {
      await supabase.from('generated_emails').delete().eq('id', row.id);
    }
  }

  const requiresApproval = campaign ? campaign.approval_required !== false && !campaign.autonomous : settings.approval_mode !== 'autonomous';
  const status = requiresApproval ? 'pending_approval' : 'approved';

  const rows = [];
  for (let i = 0; i < 2; i += 1) {
    const draft = drafts[i];
    if (!draft?.subject || !draft?.body) continue;
    const { data, error } = await supabase
      .from('generated_emails')
      .insert({
        lead_id: lead.id,
        campaign_id: campaignId,
        contact_id: contact.id,
        variation: i + 1,
        kind: 'initial',
        subject: draft.subject.slice(0, 200),
        body: draft.body,
        engine: draft.engine || engineUsed,
        model: draft.model || model,
        status,
        dedupe_key: `${lead.id}:${campaignId || 'none'}:initial:${i + 1}`,
        evidence: {
          sources: draft.evidence || [],
          contact_email: contact.email,
          contact_name: contact.name,
          contact_title: contact.title,
          llm_error: llmError,
        },
        created_at: nowIso(),
        updated_at: nowIso(),
      })
      .select()
      .single();
    if (error) return { ok: false, error: error.message };
    rows.push(data);
  }

  await logActivity({
    userId,
    leadId: lead.id,
    entityType: 'email',
    entityId: rows[0]?.id,
    action: 'emails_generated',
    detail: `2 email variations generated (${engineUsed}${model ? ` · ${model}` : ''}) for ${contact.email}`,
    meta: { engine: engineUsed, model, campaign_id: campaignId, contact: contact.email },
  });

  return { ok: true, emails: rows, engine: engineUsed, model, llmError };
}

/** Follow-up email generation - context aware (previous email + any reply). */
export async function generateFollowupEmail({
  lead,
  contact,
  previousEmail,
  reply,
  stepIndex,
  settings,
  campaign,
  userId = null,
}) {
  const name = firstName(contact);
  const greeting = name ? `Hi ${name},` : 'Hi there,';
  const prevSubject = previousEmail?.subject || 'my earlier note';
  const service = servicesList(settings)[0] || 'what I do';
  const reference = reply
    ? `Thanks for your reply${reply.classification === 'interested' ? ' - glad it is of interest.' : '.'}`
    : `I wrote to you earlier about ${lead.company_name} ("${prevSubject}") and did not want to leave it without a follow-up.`;

  const bodies = [
    [
      greeting,
      '',
      reference,
      '',
      reply
        ? `If it helps, I can send a short, concrete outline of how ${service.toLowerCase()} would work for a business like ${lead.company_name}.`
        : `If this is on your list, I can send a two-paragraph outline of how ${service.toLowerCase()} works for ${lead.category || 'businesses'} like yours.`,
      '',
      'If the timing is wrong, just say so and I will close this out.',
    ].join('\n'),
    [
      greeting,
      '',
      reply ? reference : `Following up on my note about ${lead.company_name}.`,
      '',
      reply
        ? `Happy to answer any questions you raised - or send a short written summary if that is easier.`
        : `One question: is ${service.toLowerCase()} something you are looking at this year, or is it handled internally?`,
      '',
      'Either way, thanks for your time.',
    ].join('\n'),
  ];

  const subjects = [
    `Re: ${prevSubject}`.slice(0, 190),
    `${lead.company_name} - following up`,
  ];

  const chosen = bodies[(stepIndex - 1) % bodies.length];
  const subject = subjects[(stepIndex - 1) % subjects.length];

  const { data, error } = await supabase
    .from('generated_emails')
    .insert({
      lead_id: lead.id,
      campaign_id: campaign?.id || null,
      contact_id: contact?.id || null,
      variation: 1,
      kind: 'followup',
      subject,
      body: chosen,
      engine: 'template',
      model: null,
      status: campaign && !campaign.autonomous && campaign.approval_required !== false ? 'pending_approval' : 'approved',
      dedupe_key: `${lead.id}:${campaign?.id || 'none'}:followup:${stepIndex}`,
      evidence: {
        sources: [],
        contact_email: contact?.email,
        previous_email_id: previousEmail?.id || null,
        reply_id: reply?.id || null,
        note: 'Context-aware follow-up generated from the previous email and any reply.',
      },
      created_at: nowIso(),
      updated_at: nowIso(),
    })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };

  await logActivity({
    userId,
    leadId: lead.id,
    entityType: 'email',
    entityId: data.id,
    action: 'followup_generated',
    detail: `Follow-up step ${stepIndex} generated for ${contact?.email || lead.email}`,
    meta: { step: stepIndex, campaign_id: campaign?.id || null },
  });
  return { ok: true, email: data };
}