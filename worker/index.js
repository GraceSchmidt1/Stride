// Stride — API proxy (Cloudflare Worker)
// Keeps the Strava client secret and the Anthropic API key server-side so the
// GitHub Pages frontend never sees either.
//
// Routes:
//   POST /        (or /token) — Strava OAuth code / refresh-token exchange
//   POST /coach               — AI coach chat via the Claude Messages API
//
// Secrets (set with `wrangler secret put`, never committed):
//   STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, ANTHROPIC_API_KEY
// Vars (wrangler.toml):
//   ALLOWED_ORIGINS     — comma-separated origins allowed to call this proxy
//   ALLOWED_ATHLETE_IDS — comma-separated Strava athlete IDs allowed to use /coach

const STRAVA_TOKEN_URL   = 'https://www.strava.com/oauth/token';
const STRAVA_ATHLETE_URL = 'https://www.strava.com/api/v3/athlete';
const CLAUDE_API_URL     = 'https://api.anthropic.com/v1/messages';
const CLAUDE_MODEL       = 'claude-sonnet-5-5';

// Abuse limits for /coach — the Anthropic key pays for every request
const MAX_MESSAGES     = 40;
const MAX_INPUT_CHARS  = 200_000;
const MAX_OUTPUT_TOKENS = 4096;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') ?? '';
    const allowed = env.ALLOWED_ORIGINS.split(',').map(o => o.trim());
    if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403 });

    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '600',
      'Vary': 'Origin',
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: cors });

    let body;
    try {
      body = await request.json();
    } catch {
      return new Response('Bad Request', { status: 400, headers: cors });
    }

    const { pathname } = new URL(request.url);
    if (pathname === '/' || pathname === '/token') return handleToken(body, env, cors);
    if (pathname === '/coach') return handleCoach(request, body, env, cors);
    return new Response('Not Found', { status: 404, headers: cors });
  },
};

// ── Strava token exchange ──────────────────────────────────────────────────

async function handleToken(body, env, cors) {
  // Only forward the two grant types the app uses, with a single string credential each
  const { grant_type, code, refresh_token } = body ?? {};
  const params = { client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, grant_type };
  if (grant_type === 'authorization_code' && typeof code === 'string' && code.length < 256) {
    params.code = code;
  } else if (grant_type === 'refresh_token' && typeof refresh_token === 'string' && refresh_token.length < 256) {
    params.refresh_token = refresh_token;
  } else {
    return new Response('Bad Request', { status: 400, headers: cors });
  }

  const res = await fetch(STRAVA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  // Pass Strava's response straight through; nothing is logged or stored here
  return new Response(res.body, {
    status: res.status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// ── AI coach ───────────────────────────────────────────────────────────────

async function handleCoach(request, body, env, cors) {
  const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

  // Caller must hold a valid Strava token for an allowlisted athlete
  const auth = request.headers.get('Authorization') ?? '';
  const stravaToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const athleteId = stravaToken && await verifyAthlete(stravaToken);
  if (!athleteId) return json({ error: 'Connect Strava to use the coach.' }, 401);
  const allowedAthletes = (env.ALLOWED_ATHLETE_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (!allowedAthletes.includes(String(athleteId))) {
    return json({ error: `Strava athlete ${athleteId} is not on this coach's allowlist (ALLOWED_ATHLETE_IDS).` }, 403);
  }

  const { system, messages } = body ?? {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length ||
      messages.length > MAX_MESSAGES || messages.some(m => !['user', 'assistant'].includes(m?.role))) {
    return json({ error: 'Invalid coach request.' }, 400);
  }
  if (system.length + JSON.stringify(messages).length > MAX_INPUT_CHARS) {
    return json({ error: 'Conversation too long — start a new chat.' }, 413);
  }

  const res = await fetch(CLAUDE_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,          // deliberate cost cap; coach replies are short
      output_config: { effort: 'low' },       // conversational chat — low effort is plenty
      fallbacks: 'default',                    // retry on a fallback model if a safety classifier declines
      system,
      messages,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: data.error?.message ?? `Claude API ${res.status}` }, res.status >= 500 ? 502 : res.status);

  if (data.stop_reason === 'refusal') {
    return json({ error: "The coach couldn't answer that one — try rephrasing." }, 200);
  }
  const text = (data.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  // Return the full content array so the client can send it back unchanged next turn
  return json({ text: text || '(empty response)', content: data.content ?? [] });
}

// Verify a Strava access token by calling /athlete; cache results briefly per isolate
const athleteCache = new Map(); // sha256(token) -> { id, until }

async function verifyAthlete(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const key = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  const hit = athleteCache.get(key);
  if (hit && hit.until > Date.now()) return hit.id;

  const res = await fetch(STRAVA_ATHLETE_URL, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const { id } = await res.json();
  if (athleteCache.size > 500) athleteCache.clear();
  athleteCache.set(key, { id, until: Date.now() + 10 * 60_000 });
  return id;
}
