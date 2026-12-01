// Stride — Strava OAuth token proxy (Cloudflare Worker)
// Holds STRAVA_CLIENT_SECRET server-side so the GitHub Pages frontend never sees it.
//
// Secrets (set with `wrangler secret put`, never committed):
//   STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET
// Vars (wrangler.toml):
//   ALLOWED_ORIGINS — comma-separated list of origins allowed to call this proxy

const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') ?? '';
    const allowed = env.ALLOWED_ORIGINS.split(',').map(o => o.trim());
    if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403 });

    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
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
  },
};
