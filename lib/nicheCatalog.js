export const NICHE_CATALOG = [
  // Local Hospitality & Food
  { niche: 'bakery', aliases: ['bakery', 'patisserie', 'cake shop'], offer: '3D brand showcase + online pre-order site', baseNeed: 65 },
  { niche: 'cafe', aliases: ['cafe', 'coffee shop', 'espresso bar'], offer: 'Modern profile site + loyalty/pickup flow', baseNeed: 60 },
  { niche: 'restaurant', aliases: ['restaurant', 'bistro', 'diner'], offer: 'Direct table booking + AI voice call agent', baseNeed: 70 },
  { niche: 'salon', aliases: ['beauty parlour', 'saloon', 'salon', 'barber', 'cosmetic', 'eyelash', 'med spa'], offer: 'Booking web app + WhatsApp/SMS reminders', baseNeed: 68 },

  // Healthcare & Clinics
  { niche: 'dentist', aliases: ['dentist', 'dental clinic', 'orthodontist', 'old age home'], offer: 'Patient booking funnel + AI receptionist', baseNeed: 75 },
  { niche: 'clinic', aliases: ['clinic', 'medical center', 'urgent care'], offer: 'Appointment portal + automated follow-ups', baseNeed: 70 },
  { niche: 'hospital', aliases: ['hospital', 'diagnostic lab'], offer: 'Wayfinding web hub + call routing agent', baseNeed: 65 },

  // Real Estate & Property
  { niche: 'real estate', aliases: ['real estate agency', 'realtor', 'property broker'], offer: 'Interactive 3D tour site + lead CRM', baseNeed: 80 },
  { niche: 'apartment', aliases: ['apartment complex', 'property management', 'lettings agent'], offer: 'Property & Tenant Rental Management SaaS', baseNeed: 85 },

  // Automotive & Mobility
  { niche: 'car rental', aliases: ['car rental', 'vehicle hire', 'fleet rental'], offer: 'HandoverProof inspection app + fleet booking', baseNeed: 90 },
  { niche: 'auto repair', aliases: ['auto repair', 'mechanic', 'car dealership'], offer: 'Secure buy/sell inventory site + service quotes', baseNeed: 75 },

  // Field Ops, Compliance & Trades
  { niche: 'fire safety', aliases: ['fire door inspection', 'fire protection', 'passive fire'], offer: 'Fire Door Inspection B2B SaaS', baseNeed: 92 },
  { niche: 'field engineering', aliases: ['hvac', 'plumber', 'electrician', 'roofing contractor'], offer: 'Field Engineer & Payroll SaaS (Wizards style)', baseNeed: 85 },
  { niche: 'construction', aliases: ['construction company', 'general contractor', 'builder'], offer: 'Project showcase + bid/dispatch portal', baseNeed: 72 },

  // Retail & Commerce
  { niche: 'ecommerce', aliases: ['boutique', 'jeweller', 'gymwear', 'skincare brand', 'ecommerce'], offer: 'Custom storefront + POS/checkout upgrade', baseNeed: 78 },
];

export function matchCatalogEntry(candidate, profileCfg) {
  const hay = [
    profileCfg?.category,
    profileCfg?.industry,
    ...(profileCfg?.keywords || []),
    candidate?.category,
    candidate?.industry,
    candidate?.company_name,
    candidate?.description,
    ...(candidate?.keywords || []),
    ...(candidate?.services || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  for (const entry of NICHE_CATALOG) {
    if (hay.includes(entry.niche.toLowerCase())) return entry;
    if ((entry.aliases || []).some((a) => hay.includes(String(a).toLowerCase()))) return entry;
  }
  return null;
}

export function qualifyLeadNeed(lead, catalogEntry, audit = {}) {
  let score = catalogEntry?.baseNeed ?? 50;
  const signals = [];

  if (!lead?.website) {
    score += 25;
    signals.push('no_website');
  } else {
    if (String(lead.website).startsWith('http://')) {
      score += 8;
      signals.push('no_https');
    }
    if (audit.isOutdatedStack) {
      score += 12;
      signals.push('outdated_stack');
    }
    if (audit.missingBookingOrCheckout) {
      score += 10;
      signals.push('booking_or_checkout_gap');
    }
  }

  if (!lead?.phone && !lead?.email) {
    score -= 10;
    signals.push('missing_direct_contact');
  }

  return {
    need_score: Math.max(0, Math.min(100, score)),
    recommended_offer: catalogEntry?.offer || 'Custom web & automation audit',
    need_signals: signals,
  };
}
