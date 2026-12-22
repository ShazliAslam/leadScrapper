// Lead qualification: evidence-backed scoring 0-100 (Hot / Warm / Cold / Unqualified).
// Two engines: an LLM (Gemini / OpenRouter) and a transparent rule-based scorer.
// Neither engine may invent company problems, budgets or buying intent.
import supabase, { nowIso, logActivity } from './db.js';
import { callLLM, getAiConfig } from './ai.js';
import { servicesList } from './settings.js';
import { toArray, toNumber } from './util.js';

export function tierFor(score, settings) {
  if (score >= toNumber(settings.hot_threshold, 80)) return 'Hot';
  if (score >= toNumber(settings.qualification_threshold, 60)) return 'Warm';
  if (score >= toNumber(settings.cold_threshold, 35)) return 'Cold';
  return 'Unqualified';
}

/** Compact, strictly factual evidence packet handed to the model or the rule engine. */
export function buildEvidence({ lead, research, contacts }) {
  const r = research || {};
  return {
    company: {
      name: lead.company_name,
      website: lead.website,
      industry: lead.industry,
      category: lead.category,
      city: lead.city,
      state: lead.state,
      country: lead.country,
      size: lead.size || (lead.employee_count ? `${lead.employee_count} employees` : null),
      description: lead.description || null,
      services_listed_on_listing: lead.services || [],
    },
    listing: {
      source: lead.source_name,
      url: lead.source_url,
      discovered_at: lead.discovered_at,
    },
    website: r.status
      ? {
          research_status: r.status,
          url: r.website_url,
          title: r.title,
          meta_description: r.meta_description,
          about_text: (r.about_text || '').slice(0, 1500) || null,
          services: (r.services || []).map((s) => ({ name: s.name, url: s.source_url })),
          tech_signals: r.tech_signals || {},
          pages_crawled: (r.pages || []).map((p) => p.url),
          socials: (r.socials || []).map((s) => s.url),
        }
      : { research_status: 'not_researched' },
    public_contacts: {
      emails: (contacts || [])
        .filter((c) => c.email)
        .map((c) => ({ email: c.email, name: c.name, title: c.title, is_decision_maker: c.is_decision_maker, status: c.email_status, url: c.source_url })),
      phones: (r.phones || []).map((p) => p.phone),
      decision_makers: (r.decision_makers || []).map((d) => ({ name: d.name, title: d.title, url: d.source_url })),
    },
  };
}

function matchService(settings, evidence) {
  const services = servicesList(settings);
  if (!services.length) return null;
  const hay = [
    evidence.company.category,
    evidence.company.industry,
    (evidence.website.services || []).map((s) => s.name).join(' '),
    evidence.company.description,
  ]
    .join(' ')
    .toLowerCase();
  if (/market|advertis|seo|agency|brand|media/.test(hay)) {
    const hit = services.find((s) => /market|outbound|lead|outreach|seo/i.test(s));
    if (hit) return hit;
  }
  if (/software|it|tech|saas|web|digital|data/.test(hay)) {
    const hit = services.find((s) => /ai|automation|workflow|system|software|tech/i.test(s));
    if (hit) return hit;
  }
  return services[0];
}

/** Transparent rule-based scorer. Every point is justified by an observed fact. */
export function heuristicScore({ lead, research, contacts, settings }) {
  const weights = settings.qualification_criteria?.weights || {};
  const w = {
    contactability: toNumber(weights.contactability, 30),
    digital_presence: toNumber(weights.digital_presence, 15),
    industry_fit: toNumber(weights.industry_fit, 20),
    location_fit: toNumber(weights.location_fit, 10),
    decision_maker: toNumber(weights.decision_maker, 15),
    service_fit: toNumber(weights.service_fit, 10),
  };
  const reasons = [];
  const disqualifiers = [];
  const unknowns = [];
  let score = 0;
  const r = research || {};
  const emails = (contacts || []).filter((c) => c.email && c.email_status !== 'invalid');
  const named = emails.filter((c) => c.name);
  const dms = (r.decision_makers || []).length ? r.decision_makers : named.filter((c) => c.is_decision_maker);

  // Contactability
  if (emails.length) {
    const ratio = Math.min(1, emails.length / 2) * 0.6 + (named.length ? 0.4 : 0);
    const pts = Math.round(w.contactability * ratio);
    score += pts;
    reasons.push({
      claim: `${emails.length} public email address${emails.length > 1 ? 'es' : ''} found on the company website`,
      evidence: emails.slice(0, 3).map((c) => `${c.email} (${c.source_url || 'website'})`).join('; '),
    });
  } else if (r.status === 'ok') {
    disqualifiers.push('No public email address was found on the website');
    reasons.push({ claim: 'No public email address found on the website', evidence: r.website_url || lead.website });
  } else {
    unknowns.push('Website could not be researched');
  }

  // Digital presence
  if (r.status === 'ok') {
    const signals = r.tech_signals || {};
    const observed = [
      signals.https ? 'HTTPS' : null,
      signals.has_contact_form ? 'contact form' : null,
      signals.has_booking_link ? 'booking/appointment links' : null,
      signals.has_schema_markup ? 'schema.org markup' : null,
      signals.has_social_links ? 'social profiles' : null,
      signals.has_analytics ? 'analytics' : null,
    ].filter(Boolean);
    const ratio = Math.min(1, observed.length / 4);
    const pts = Math.round(w.digital_presence * ratio);
    score += pts;
    reasons.push({
      claim: observed.length
        ? `Website shows ${observed.join(', ')}`
        : 'Website is live but shows few digital-presence signals',
      evidence: `${(r.pages || []).length} page(s) crawled at ${r.website_url}`,
    });
    if ((r.services || []).length) {
      reasons.push({
        claim: `Website publicly lists ${r.services.length} service(s)`,
        evidence: r.services.slice(0, 4).map((s) => `${s.name} (${s.source_url})`).join('; '),
      });
    }
  }

  // Industry fit
  const icp = toArray(settings.qualification_criteria?.icp_industries).map(String);
  const industryHay = `${lead.industry || ''} ${lead.category || ''} ${(r.services || []).map((s) => s.name).join(' ')}`.toLowerCase();
  if (icp.length) {
    const hit = icp.find((i) => industryHay.includes(String(i).toLowerCase()));
    if (hit) {
      score += w.industry_fit;
      reasons.push({ claim: `Matches the configured ICP industry "${hit}"`, evidence: lead.category || lead.industry || 'listing category' });
    } else {
      disqualifiers.push('Does not match any configured ICP industry');
      reasons.push({ claim: 'No configured ICP industry matched', evidence: lead.category || lead.industry || 'listing category' });
    }
  } else {
    score += Math.round(w.industry_fit * 0.6);
    unknowns.push('No ICP industries configured - industry fit scored neutrally');
    reasons.push({ claim: 'Category is recorded but no ICP industries are configured', evidence: lead.category || 'not provided by the source' });
  }

  // Location fit
  const locIcp = toArray(settings.qualification_criteria?.icp_locations).map(String);
  const locHay = `${lead.city || ''} ${lead.state || ''} ${lead.country || ''}`.toLowerCase();
  if (locIcp.length) {
    const hit = locIcp.find((l) => locHay.includes(String(l).toLowerCase()));
    if (hit) {
      score += w.location_fit;
      reasons.push({ claim: `Located in the configured target area "${hit}"`, evidence: [lead.city, lead.state, lead.country].filter(Boolean).join(', ') });
    } else {
      reasons.push({ claim: 'Outside the configured target locations', evidence: [lead.city, lead.state, lead.country].filter(Boolean).join(', ') || 'unknown' });
    }
  } else {
    score += Math.round(w.location_fit * 0.7);
    reasons.push({ claim: 'Location recorded from the source listing', evidence: [lead.city, lead.state, lead.country].filter(Boolean).join(', ') || 'unknown' });
  }

  // Decision maker
  if (dms.length) {
    score += w.decision_maker;
    reasons.push({
      claim: `${dms.length} decision maker${dms.length > 1 ? 's' : ''} publicly listed`,
      evidence: dms.slice(0, 3).map((d) => `${d.name}, ${d.title} (${d.source_url})`).join('; '),
    });
  } else {
    unknowns.push('No named decision maker is published on the website');
    reasons.push({ claim: 'No named decision maker published on the website', evidence: r.website_url || lead.website || 'no website' });
  }

  // Service fit
  const service = matchService(settings, { company: lead, website: { services: r.services || [] } });
  if (service) {
    score += w.service_fit;
    reasons.push({ claim: `Configured service "${service}" is relevant to this category`, evidence: lead.category || lead.industry || 'listing category' });
  } else {
    unknowns.push('No configured service matched the observed category');
  }

  if (settings.qualification_criteria?.must_have_website && !lead.website) {
    disqualifiers.push('No website');
    score = Math.min(score, 30);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const topReason = reasons[0];
  return {
    score,
    tier: tierFor(score, settings),
    reasons,
    disqualifiers,
    unknowns,
    opportunity:
      topReason && emails.length
        ? `Reachable via ${emails[0].email}${dms.length ? ` (${dms[0].name}, ${dms[0].title})` : ''}; ${(r.services || []).length ? 'their public service list gives a concrete opening topic' : 'the listing gives a concrete opening topic'}.`
        : 'Not yet reachable by email - website research or a better contact is required first.',
    recommended_service: service,
    angle:
      r.services && r.services.length
        ? `Reference the publicly listed services (${r.services.slice(0, 2).map((s) => s.name).join(', ')}) and ask whether ${service || 'the configured service'} is something they are evaluating.`
        : `Reference the ${lead.source_name || 'directory'} listing in ${lead.city || 'their area'} and ask whether ${service || 'the configured service'} is something they are evaluating.`,
    engine: 'heuristic',
    model: null,
  };
}

const SYSTEM_PROMPT = `You are a B2B lead qualification analyst for a cold-email research platform.
You receive an EVIDENCE object containing only facts that were actually observed (directory listing data, the company's own website content, publicly listed contacts).

ABSOLUTE RULES
1. Use ONLY the supplied evidence. Never invent company problems, budgets, buying intent, tech stack, revenue, headcount or pain points.
2. If something is unknown, say it is unknown (add it to "unknowns") and score conservatively.
3. Every reason MUST cite the concrete evidence it is based on (quote a URL, a listed service, a public contact, an observed website signal).
4. "opportunity" must describe what is verifiably reachable/observable, never an assumed pain.
5. "angle" is a neutral opening topic for a first email - a question or observation, not a claim about their business.
6. Score 0-100 using the supplied criteria weights. Be conservative: Hot (80+) requires a reachable named contact and clear fit.

Return ONLY this JSON object:
{
  "score": 0,
  "reasons": [{"claim": "", "evidence": ""}],
  "disqualifiers": [""],
  "unknowns": [""],
  "opportunity": "",
  "recommended_service": "",
  "angle": ""
}`;

export async function qualifyLead({ lead, research, contacts, settings, engine = 'auto', userId = null }) {
  const evidence = buildEvidence({ lead, research, contacts });
  let result = null;
  let engineUsed = 'heuristic';
  let model = null;
  let llmError = null;

  const config = engine === 'heuristic' ? null : await getAiConfig();
  if (engine !== 'heuristic' && !config) {
    if (engine === 'auto') {
      llmError = 'No AI provider configured - used the rule-based scorer.';
    } else {
      return { ok: false, error: `No AI provider is configured. Configure Gemini or OpenRouter in Integrations, or use the rule-based scorer.` };
    }
  }

  if (config) {
    const prompt = JSON.stringify(
      {
        evidence,
        criteria: {
          weights: settings.qualification_criteria?.weights || {},
          icp_industries: settings.qualification_criteria?.icp_industries || [],
          icp_locations: settings.qualification_criteria?.icp_locations || [],
          must_have_website: settings.qualification_criteria?.must_have_website ?? true,
          hot_threshold: settings.hot_threshold,
          warm_threshold: settings.qualification_threshold,
          cold_threshold: settings.cold_threshold,
        },
        sender_services: servicesList(settings),
      },
      null,
      2
    );
    const llm = await callLLM({ config, system: SYSTEM_PROMPT, prompt, maxTokens: 1400, temperature: 0.2 });
    if (llm.ok && llm.json && typeof llm.json.score === 'number') {
      const j = llm.json;
      const score = Math.max(0, Math.min(100, Math.round(j.score)));
      result = {
        score,
        tier: tierFor(score, settings),
        reasons: Array.isArray(j.reasons) ? j.reasons.slice(0, 8).map((r) => ({ claim: String(r.claim || ''), evidence: String(r.evidence || '') })) : [],
        disqualifiers: Array.isArray(j.disqualifiers) ? j.disqualifiers.slice(0, 6).map(String) : [],
        unknowns: Array.isArray(j.unknowns) ? j.unknowns.slice(0, 6).map(String) : [],
        opportunity: j.opportunity ? String(j.opportunity) : null,
        recommended_service: j.recommended_service ? String(j.recommended_service) : null,
        angle: j.angle ? String(j.angle) : null,
      };
      engineUsed = config.provider;
      model = llm.model;
    } else {
      llmError = llm.error || 'The model did not return a valid score object.';
      if (engine !== 'auto') return { ok: false, error: llmError };
    }
  }

  if (!result) {
    result = heuristicScore({ lead, research, contacts, settings });
  }

  const { data: row, error } = await supabase
    .from('scores')
    .insert({
      lead_id: lead.id,
      engine: engineUsed,
      model,
      score: result.score,
      tier: result.tier,
      reasons: result.reasons,
      opportunity: result.opportunity || null,
      recommended_service: result.recommended_service || null,
      angle: result.angle || null,
      disqualifiers: result.disqualifiers || [],
      criteria: {
        weights: settings.qualification_criteria?.weights || {},
        thresholds: {
          hot: settings.hot_threshold,
          warm: settings.qualification_threshold,
          cold: settings.cold_threshold,
        },
        unknowns: result.unknowns || [],
        llm_error: llmError,
      },
      created_at: nowIso(),
    })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };

  await supabase
    .from('leads')
    .update({
      score: result.score,
      tier: result.tier,
      status: result.tier === 'Unqualified' ? 'researched' : 'qualified',
      stage: result.tier === 'Unqualified' ? 'unqualified' : 'qualified',
      updated_at: nowIso(),
    })
    .eq('id', lead.id);

  await logActivity({
    userId,
    leadId: lead.id,
    entityType: 'score',
    entityId: row.id,
    action: 'qualified',
    detail: `Scored ${result.score}/100 (${result.tier}) by ${engineUsed}${model ? ` (${model})` : ''}`,
    meta: { engine: engineUsed, model, score: result.score, tier: result.tier },
  });

  return { ok: true, score: row, llmError };
}