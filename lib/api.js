// Shared HTTP helpers for the serverless API routes.
export function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

export function serverError(res, err, context = 'API error') {
  const message = err?.message || 'Unexpected server error';
  console.error(`${context}:`, message);
  res.status(500).json({ error: message });
}

export function badRequest(res, message) {
  res.status(400).json({ error: message });
}

export function sanitizeSearch(value) {
  return String(value || '').replace(/[,()%*]/g, ' ').trim().slice(0, 80);
}

export function pick(obj, keys) {
  const out = {};
  for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
}