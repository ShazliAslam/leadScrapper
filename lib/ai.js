// LLM access layer: Gemini and OpenRouter, both configurable (model + key), both JSON-first.
// If no provider is configured the caller must fall back to the transparent rule-based engines.
import supabase from './db.js';
import { decrypt } from './crypto.js';
import { fetchText } from './http.js';

export async function getAiConfig() {
  const { data } = await supabase.from('integrations').select('*').eq('kind', 'ai').eq('active', true).limit(1);
  const row = data?.[0];
  if (!row) return null;
  const apiKey = decrypt(row.api_key_enc);
  if (!apiKey) return null;
  return { id: row.id, provider: row.provider, model: row.model, apiKey, baseUrl: row.base_url };
}

export function extractJson(text) {
  if (!text) return null;
  let raw = String(text).trim();
  raw = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) raw = raw.slice(first, last + 1);
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function callGemini({ config, system, prompt, maxTokens, temperature }) {
  const model = config.model || 'gemini-2.5-flash';
  const base = config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const res = await fetchText(url, {
    method: 'POST',
    timeout: 45000,
    headers: { 'Content-Type': 'application/json' },
    accept: 'application/json',
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature, maxOutputTokens: maxTokens },
    }),
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = JSON.parse(res.text)?.error?.message || '';
    } catch {
      /* ignore */
    }
    return { ok: false, error: `Gemini returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`, model };
  }
  let json;
  try {
    json = JSON.parse(res.text);
  } catch {
    return { ok: false, error: 'Gemini returned a non-JSON response.', model };
  }
  if (json.promptFeedback?.blockReason) {
    return { ok: false, error: `Gemini blocked the request (${json.promptFeedback.blockReason}).`, model };
  }
  const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) return { ok: false, error: 'Gemini returned an empty response.', model };
  return { ok: true, text, json: extractJson(text), model, usage: json.usageMetadata || null };
}

async function callOpenRouter({ config, system, prompt, maxTokens, temperature }) {
  const model = config.model || 'openai/gpt-4o-mini';
  const base = config.baseUrl || 'https://openrouter.ai/api/v1';
  const res = await fetchText(`${base}/chat/completions`, {
    method: 'POST',
    timeout: 45000,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      'X-Title': 'Shazli Aslam - AI LeadPilot',
    },
    accept: 'application/json',
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = JSON.parse(res.text)?.error?.message || '';
    } catch {
      /* ignore */
    }
    return { ok: false, error: `OpenRouter returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`, model };
  }
  let json;
  try {
    json = JSON.parse(res.text);
  } catch {
    return { ok: false, error: 'OpenRouter returned a non-JSON response.', model };
  }
  const text = json.choices?.[0]?.message?.content || '';
  if (!text) return { ok: false, error: 'OpenRouter returned an empty response.', model };
  return { ok: true, text, json: extractJson(text), model, usage: json.usage || null };
}

export async function callLLM({ config, system, prompt, maxTokens = 1400, temperature = 0.3 }) {
  if (!config?.apiKey) return { ok: false, error: 'No AI provider is configured.' };
  if (config.provider === 'gemini') return callGemini({ config, system, prompt, maxTokens, temperature });
  if (config.provider === 'openrouter') return callOpenRouter({ config, system, prompt, maxTokens, temperature });
  return { ok: false, error: `Unsupported AI provider "${config.provider}".` };
}