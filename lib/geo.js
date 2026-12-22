// Geocoding via OpenStreetMap Nominatim (official API, 1 request/second policy).
import { fetchJson } from './http.js';

let lastCall = 0;

export async function geocode({ city, state, country }) {
  const parts = [city, state, country].filter(Boolean);
  if (!parts.length) return { ok: false, error: 'no location provided' };

  const wait = 1100 - (Date.now() - lastCall);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(
    parts.join(', ')
  )}`;
  const res = await fetchJson(url, { timeout: 12000 });
  if (!res.ok || !Array.isArray(res.json) || !res.json.length) {
    return { ok: false, error: res.error || `location not found (HTTP ${res.status})` };
  }
  const hit = res.json[0];
  return {
    ok: true,
    lat: Number(hit.lat),
    lon: Number(hit.lon),
    display_name: hit.display_name,
    address: hit.address || {},
    osm_id: hit.osm_id,
    osm_type: hit.osm_type,
  };
}

export function buildLocationLabel({ city, state, country }) {
  return [city, state, country].filter(Boolean).join(', ');
}