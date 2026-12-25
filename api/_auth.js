// Checks a Supabase sign-in token by asking Supabase who it belongs to.
// The URL and publishable key are public (the same ones the browser uses in auth.js).
// Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in Vercel only if you move to another project.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mgvqilvqitpocxmhnhzl.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_O1QI9DLRzo0OlN5wPLPeFg_UmR2q_Qy';

async function getUser(req) {
  const header = req.headers.authorization || req.headers.Authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

// Records one floor plan read for the signed-in client and says whether it is within the limits
// (3 a day per client, admins unlimited, 500 a day for the whole site). Returns 'ok', 'user_limit',
// 'site_limit', or 'error' if Supabase could not be reached.
async function logFloorplanRead(req) {
  const header = req.headers.authorization || req.headers.Authorization || '';
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_floorplan_read`, {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: header, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return 'error';
    return String(await res.json());
  } catch {
    return 'error';
  }
}

module.exports = { getUser, logFloorplanRead, SUPABASE_URL };
