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

module.exports = { getUser, SUPABASE_URL };
