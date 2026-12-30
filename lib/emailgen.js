// Email generation: two concise, unique, personalised variations per qualified lead.
// LLM engine (Gemini/OpenRouter) or a template engine that uses only extracted evidence + niche catalog offer.
// The compliance footer (sender identification + opt-out) is appended by the sender.
import supabase, { nowIso, logActivity } from './db.js';
import { callLLM, getAiConfig } from './ai.js';
import { pickPrimaryContact } from './leads.js';
import { servicesList } from './settings.js';
import { matchCatalogEntry, qualifyLeadNeed } from './nicheCatalog.js';

const SYSTEM_PROMPT = `You write short, professional cold emails for a B2B outreach platform.
You receive:
- EVIDENCE: only facts actually observed about the recipient's company.
- NICHE_OFFER: the tailored software/AI/website solution we offer for this industry (including common operational pain points and AI hook).

ABSOLUTE RULES
1. Never invent facts about the recipient (no fake claims about their budget, team size, tools, hiring, growth or specific internal failures).
2. Personalisation must come from EVIDENCE: a publicly listed service, trademark/listing description, named person, page seen, or directory listing itself.
3. Frame NICHE_OFFER as what we build/set up for similar businesses in their industry to reduce manual repetitive work (using ai_hook and pain_points naturally, never accusing them of having the problem).
4. Two variations with different structures and different subjects. Each body under 115 words.
5. Professional, plain, human. No hype, no "I hope this finds you well", no fake familiarity, no flattery, no emojis, no ALL CAPS.
6. One clear, low-pressure call to action - a question.
7. Do NOT add a signature, address or unsubscribe line: the platform appends them.

Return ONLY this JSON:
{"emails":[{"subject":"","body":""},{"subject":"","body":""}]}`;

const FOLLOWUP_SYSTEM_PROMPT = `You write a short, polite, context-aware B2B follow-up email.
Rules:
1. Under 85 words, plain and professional, no hype or emojis.
2. Reference the previous email subject (or the recipient's reply if provided).
3. Briefly mention the tailored NICHE_OFFER / ai_hook if relevant.
4. End with one low-pressure question. No signature, address, or unsubscribe line.

Return ONLY this JSON:
{"subject":"","body":""}`;

function firstName(contact) {
  if (!contact?.name) return null;
  const parts = String(contact.name).trim().split(/\s+/);
  return parts[0];
}

function getNicheOffer(lead, score) {
  const entry = matchCatalogEntry(lead, null);
  const qualified = qualifyLeadNeed(lead, entry, {});
  return {
    niche: entry?.niche || lead?.category || 'business',
    recommended_offer: qualified.recommended_offer || score?.recommended_service || 'Website & AI automation setup',
    pain_points: qualified.pain_points,
    ai_hook: qualified.ai_hook,
  };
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

function templateEmails({ lead, research, contacts, settings, score, contact, nicheOffer }) {
  const name = firstName(contact);
  const greeting = name ? `Hi ${name},` : 'Hi there,';
  const obs = observationSentences({ lead, research, contacts });
  const service = nicheOffer?.recommended_offer || score?.recommended_service || servicesList(settings)[0] || 'what I do';
  const aiHook = nicheOffer?.ai_hook || `a modern website and AI assistant to cut down repetitive manual work`;
  const senderIntro = `I'm ${settings.sender_name}${settings.sender_title ? `, ${settings.sender_title}` : ''}${
    settings.sender_company && settings.sender_company !== settings.sender_name ? ` at ${settings.sender_company}` : ''
  }.`;
  const topic = nicheOffer?.niche || lead.category || 'your space';

  const a = {
    subject: `${lead.company_name} - quick question about ${topic}`,
    body: [
      greeting,
      '',
      obs[0].text,
      '',
      `${senderIntro} We help ${topic} businesses reduce manual admin by setting up ${aiHook}.`,
      '',
      `Would it be useful if I sent a short two-paragraph overview for ${lead.company_name}? No call needed.`,
    ].join('\n'),
  };
  const second = obs[1] || obs[0];
  const b = {
    subject: `Idea for ${lead.company_name}`,
    body: [
      greeting,
      '',
      second.text,
      '',
      `I work with ${topic} teams on ${service}. Most owners I speak with want less time spent on ${nicheOffer?.pain_points || 'manual follow-ups and admin'}.`,
      '',
      `Is streamlining that something ${lead.company_name} is looking at this year, or is it already covered internally?`,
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

  const nicheOffer = getNicheOffer(lead, score);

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
        ? {
            score: score.score,
            tier: score.tier,
            opportunity: score.opportunity,
            recommended_service: score.recommended_service,
            angle: score.angle,
          }
        : null,
      recipient: { name: contact.name, title: contact.title, email: contact.email },
    };

    const prompt = JSON.stringify(
      {
        evidence,
        niche_offer: nicheOffer,
        sender: {
          name: settings.sender_name,
          title: settings.sender_title,
          company: settings.sender_company,
          services: servicesList(settings),
          value_proposition: settings.value_proposition,
        },
        instructions:
          'Write two variations. Reference at least one concrete observation from evidence in each, and naturally introduce niche_offer.ai_hook to reduce manual work.',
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
    drafts = templateEmails({ lead, research, contacts, settings, score, contact, nicheOffer });
  }

  // Replace previous drafts for this lead+campaign when regenerating.
  if (sameCampaign.length && force) {
    const deletable = sameCampaign.filter((e) => ['draft', 'pending_approval', 'rejected'].includes(e.status));
    for (const row of deletable) {
      await supabase.from('generated_emails').delete().eq('id', row.id);
    }
  }

  const requiresApproval = campaign
    ? campaign.approval_required !== false && !campaign.autonomous
    : settings.approval_mode !== 'autonomous';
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
          niche_offer: nicheOffer.recommended_offer,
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
    meta: { engine: engineUsed, model, campaign_id: campaignId, contact: contact.email, niche: nicheOffer.niche },
  });

  return { ok: true, emails: rows, engine: engineUsed, model, llmError };
}

/** Follow-up email generation - context aware (previous email + any reply + niche offer). */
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
  const nicheOffer = getNicheOffer(lead, null);
  const name = firstName(contact);
  const greeting = name ? `Hi ${name},` : 'Hi there,';
  const prevSubject = previousEmail?.subject || 'my earlier note';
  const service = nicheOffer.recommended_offer || servicesList(settings)[0] || 'what I do';

  let subject = stepIndex % 2 === 1 ? `Re: ${prevSubject}`.slice(0, 190) : `${lead.company_name} - following up`;
  let body = null;
  let engineUsed = 'template';
  let model = null;

  const config = await getAiConfig();
  if (config) {
    const prompt = JSON.stringify(
      {
        company: lead.company_name,
        recipient_name: contact?.name || null,
        previous_subject: prevSubject,
        previous_body: previousEmail?.body || '',
        reply_text: reply?.body || null,
        reply_classification: reply?.classification || null,
        step_index: stepIndex,
        niche_offer: nicheOffer,
      },
      null,
      2
    );
    const llm = await callLLM({ config, system: FOLLOWUP_SYSTEM_PROMPT, prompt, maxTokens: 500, temperature: 0.4 });
    if (llm.ok && llm.json?.body) {
      subject = String(llm.json.subject || subject).trim().slice(0, 190);
      body = cleanBody(llm.json.body);
      engineUsed = config.provider;
      model = llm.model;
    }
  }

  if (!body) {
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
          ? `If it helps, I can send a short, concrete outline of how ${nicheOffer.ai_hook} would work for ${lead.company_name}.`
          : `If this is on your list, I can send a two-paragraph outline of how ${nicheOffer.ai_hook} works for ${nicheOffer.niche} businesses.`,
        '',
        'If the timing is wrong, just say so and I will close this out.',
      ].join('\n'),
      [
        greeting,
        '',
        reply ? reference : `Following up on my note about ${lead.company_name}.`,
        '',
        reply
          ? 'Happy to answer any questions you raised - or send a short written summary if that is easier.'
          : `One question: is ${service.toLowerCase()} something you are looking at this year, or is it handled internally?`,
        '',
        'Either way, thanks for your time.',
      ].join('\n'),
    ];
    body = bodies[(stepIndex - 1) % bodies.length];
  }

  const { data, error } = await supabase
    .from('generated_emails')
    .insert({
      lead_id: lead.id,
      campaign_id: campaign?.id || null,
      contact_id: contact?.id || null,
      variation: 1,
      kind: 'followup',
      subject,
      body,
      engine: engineUsed,
      model,
      status: campaign && !campaign.autonomous && campaign.approval_required !== false ? 'pending_approval' : 'approved',
      dedupe_key: `${lead.id}:${campaign?.id || 'none'}:followup:${stepIndex}`,
      evidence: {
        sources: [],
        contact_email: contact?.email,
        previous_email_id: previousEmail?.id || null,
        reply_id: reply?.id || null,
        niche_offer: nicheOffer.recommended_offer,
        note: 'Context-aware follow-up generated from the previous email, any reply, and niche offer.',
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
    detail: `Follow-up step ${stepIndex} generated (${engineUsed}) for ${contact?.email || lead.email}`,
    meta: { step: stepIndex, campaign_id: campaign?.id || null, engine: engineUsed, model },
  });
  return { ok: true, email: data };
}
