// Vercel serverless function: POST /api/read-floorplan
//
// Receives a floor plan (image or PDF, base64) from planner.js, asks Gemini to
// identify each space and its size, and returns structured JSON.
//
// Environment variables (set in Vercel, Project Settings > Environment Variables):
//   GEMINI_API_KEY  required. Never put this in the code or the repo.
//   GEMINI_MODEL    optional. Defaults to DEFAULT_MODEL below.

const DEFAULT_MODEL = 'gemini-3.5-flash-lite'; // as recommended by Google's API on 21 Dec 2026
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_BASE64_LENGTH = 4.2 * 1024 * 1024; // Vercel rejects request bodies over 4.5 MB

const ROOM_TYPES = [
  'Living & dining', 'Master bedroom', 'Bedroom', 'Kitchen', 'Master bathroom', 'Bathroom',
  'Study', 'Balcony', 'Service yard', 'Household shelter', 'Store room', 'Utility room', 'Other',
];

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rooms: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ROOM_TYPES },
          name: { type: 'STRING', description: 'Label as written on the plan, or a short descriptive label' },
          area_sqm: { type: 'NUMBER', nullable: true, description: 'Floor area in square metres, or null if it cannot be determined' },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        },
        required: ['type', 'name', 'area_sqm', 'confidence'],
      },
    },
    total_area_sqm: { type: 'NUMBER', nullable: true },
    notes: { type: 'STRING', description: 'One or two short sentences for the homeowner about anything uncertain' },
  },
  required: ['rooms', 'total_area_sqm', 'notes'],
};

function buildPrompt(property, subtype) {
  const home = property === 'Condo' ? 'a Singapore condominium unit' : property === 'HDB' ? 'a Singapore HDB flat' : 'a Singapore home';
  return `You are reading the floor plan of ${home}${subtype ? ` (${subtype})` : ''} for a renovation budget planner.

List every distinct space on the plan. For each one:
- type: choose the closest option from the allowed list. Use "Household shelter" for the bomb shelter (often marked HS). Use "Other" if nothing fits.
- name: the label printed on the plan if there is one (for example "Bedroom 2"), otherwise a short label.
- area_sqm: the floor area in square metres.
  * If the plan prints dimensions (for example 3000 x 3500 mm, or 3.0m x 3.5m), calculate the area from them. Confidence "high".
  * If the plan prints an area, use it. Convert sq ft to sqm by dividing by 10.764. Confidence "high".
  * If only a total unit area or a scale bar is shown, estimate from proportions. Confidence "low".
  * If there is no way to tell size, return null. Do not guess a number without any basis.
- confidence: how sure you are of both the room type and the size.

total_area_sqm: the total unit area if printed on the plan, otherwise null.
notes: briefly tell the homeowner anything they should check, such as unreadable labels or sizes that are estimates. Use British English.

If the image is not a floor plan, return an empty rooms list and say so in notes.`;
}

// Choose a stable Flash model from the ones this key can use, newest version first.
async function pickFallbackModel(apiKey, exclude) {
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': apiKey } });
    if (!r.ok) return null;
    const j = await r.json();
    const names = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
      .filter((n) => /^gemini-[\d.]+-flash(-lite)?$/.test(n) && n !== exclude);
    const version = (n) => parseFloat(n.split('-')[1]) || 0;
    // Prefer full Flash over Flash-Lite at the same version: better at reading detailed plans.
    names.sort((a, b) => version(b) - version(a) || (a.includes('lite') ? 1 : 0) - (b.includes('lite') ? 1 : 0));
    return names[0] || null;
  } catch {
    return null;
  }
}

module.exports = async function handler(req, res) {
  // Setup check: open /api/read-floorplan in a browser. Shows whether the key is
  // visible to this deployment. Never shows the key itself.
  if (req.method === 'GET') {
    const similar = Object.keys(process.env).filter((k) => /gemini|google|api_?key/i.test(k));
    const key = (process.env.GEMINI_API_KEY || '').trim();
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const report = {
      key_found: Boolean(key),
      environment: process.env.VERCEL_ENV || 'unknown',
      branch: process.env.VERCEL_GIT_COMMIT_REF || 'unknown',
      model,
      similar_variable_names: similar,
    };
    if (key) {
      // Ask Gemini which models this key can use. Confirms the key works.
      try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          report.key_works = false;
          report.gemini_error = `${r.status}: ${String(j?.error?.message || '').slice(0, 200)}`;
        } else {
          const usable = (j.models || [])
            .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
            .map((m) => m.name.replace('models/', ''));
          report.key_works = true;
          report.model_available = usable.includes(model);
          report.flash_models_you_can_use = usable.filter((n) => /flash/i.test(n)).slice(0, 15);
        }
      } catch (e) {
        report.key_works = false;
        report.gemini_error = 'Could not reach Gemini';
      }
    }
    return res.status(200).json(report);
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return res.status(500).json({ error: 'Floor plan reading is not configured' });

  const { mimeType, data, property, subtype } = req.body || {};
  if (!ALLOWED_TYPES.includes(mimeType) || typeof data !== 'string' || !data) {
    return res.status(400).json({ error: 'Please upload a JPG, PNG or PDF file' });
  }
  if (data.length > MAX_BASE64_LENGTH) {
    return res.status(413).json({ error: 'File too large' });
  }

  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const callModel = (m) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { inline_data: { mime_type: mimeType, data } },
            { text: buildPrompt(property, subtype) },
          ],
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.1,
        },
      }),
    });

  try {
    let geminiRes = await callModel(model);

    // If Google has retired the model, pick a current Flash model this key can use and retry once.
    if (geminiRes.status === 404) {
      const fallback = await pickFallbackModel(apiKey, model);
      if (fallback) {
        console.warn(`Model ${model} unavailable, retrying with ${fallback}. Set GEMINI_MODEL to make this permanent.`);
        geminiRes = await callModel(fallback);
      }
    }

    if (!geminiRes.ok) {
      // Log details server-side only; never return the key or raw upstream errors.
      const raw = await geminiRes.text();
      console.error('Gemini error', geminiRes.status, raw.slice(0, 500));
      let reason = '';
      try { reason = JSON.parse(raw)?.error?.message || ''; } catch { /* not JSON */ }
      return res.status(502).json({ error: `The plan reader is unavailable. Gemini ${geminiRes.status}: ${reason.slice(0, 160)}`.trim() });
    }

    const out = await geminiRes.json();
    const text = out?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    let parsed;
    try { parsed = JSON.parse(text); } catch {
      console.error('Unparseable Gemini output', text.slice(0, 500));
      return res.status(502).json({ error: 'The plan reader returned an unexpected answer' });
    }

    const rooms = Array.isArray(parsed.rooms) ? parsed.rooms.slice(0, 40).map((r) => ({
      type: ROOM_TYPES.includes(r.type) ? r.type : 'Other',
      name: String(r.name || '').slice(0, 60),
      area_sqm: typeof r.area_sqm === 'number' && r.area_sqm > 0 && r.area_sqm < 500 ? r.area_sqm : null,
      confidence: ['high', 'medium', 'low'].includes(r.confidence) ? r.confidence : 'low',
    })) : [];

    return res.status(200).json({
      rooms,
      total_area_sqm: typeof parsed.total_area_sqm === 'number' ? parsed.total_area_sqm : null,
      notes: String(parsed.notes || '').slice(0, 500),
    });
  } catch (err) {
    console.error('read-floorplan failed', err);
    return res.status(500).json({ error: 'Something went wrong reading the plan' });
  }
};

