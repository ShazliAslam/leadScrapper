// Connector registry. Every connector is individually implemented and individually tested.
// There are no simulated sources: each one either returns listings it really fetched,
// or a precise status (robots block, challenge, missing provider key, parse failure).
import googlePlaces from './google-places.js';
import yelp from './yelp.js';
import foursquare from './foursquare.js';
import osm from './osm.js';
import hotfrog from './hotfrog.js';
import yell from './yell.js';
import manta from './manta.js';
import bbb from './bbb.js';
import yellowpages from './yellowpages.js';
import brownbook from './brownbook.js';
import chamber from './chamber.js';
import uspto from './uspto.js';
// aur connectors object/list mein:
uspto,

export const CONNECTORS = {
  [osm.slug]: osm,
  [hotfrog.slug]: hotfrog,
  [googlePlaces.slug]: googlePlaces,
  [yelp.slug]: yelp,
  [foursquare.slug]: foursquare,
  [yellowpages.slug]: yellowpages,
  [yell.slug]: yell,
  [manta.slug]: manta,
  [bbb.slug]: bbb,
  [brownbook.slug]: brownbook,
  [chamber.slug]: chamber,
};

export function getConnector(slug) {
  return CONNECTORS[slug] || null;
}

/** Metadata used to seed the `sources` table (single source of truth). */
export const SOURCE_CATALOG = Object.values(CONNECTORS).map((c) => ({
  slug: c.slug,
  name: c.name,
  kind: c.kind,
  requires_key: c.requiresKey,
  key_label: c.keyLabel || null,
  docs_url: c.docsUrl || null,
  notes: c.notes || null,
  // Sources that need a provider key stay enabled (they report "key required" until configured).
  // Public-web sources that are blocked by the provider are disabled by default and can be tested live.
  enabled: c.kind !== 'public_web' || c.slug === 'hotfrog',
}));
