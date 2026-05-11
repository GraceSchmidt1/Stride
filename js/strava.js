// Strava OAuth 2.0 + API
// Docs: https://developers.strava.com/docs/authentication/
//
// Set stravaClientId in config.js (copied from config.example.js). Never hardcode it here.
const CLIENT_ID    = window.STRIDE_CONFIG?.stravaClientId ?? '';
const REDIRECT_URI = location.origin + location.pathname; // GitHub Pages URL
const SCOPES        = 'read,activity:read_all';

const TOKEN_KEY = 'stride_strava_token';

// ── Auth ───────────────────────────────────────────────────────────────────

export function getToken() {
  const raw = localStorage.getItem(TOKEN_KEY);
  return raw ? JSON.parse(raw) : null;
}

function saveToken(token) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
}

export function isAuthenticated() {
  const t = getToken();
  return t && t.access_token;
}

export async function initStrava() {
  const btn = document.getElementById('strava-auth-btn');

  if (isAuthenticated()) {
    btn.textContent = 'Strava Connected';
    btn.disabled = true;
    return;
  }

  btn.addEventListener('click', () => {
    const url = new URL('https://www.strava.com/oauth/authorize');
    url.searchParams.set('client_id', CLIENT_ID);
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', SCOPES);
    location.href = url.toString();
  });
}

// Called on page load when Strava redirects back with ?code=
export async function handleStravaCallback() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (!code) return;

  // TODO: exchange code for token via a serverless proxy to keep CLIENT_SECRET off the client
  // POST https://www.strava.com/oauth/token
  // { client_id, client_secret, code, grant_type: 'authorization_code' }
  console.warn('Strava OAuth callback — token exchange not yet implemented. See strava.js TODO.');

  // Clean up the URL
  history.replaceState({}, '', location.pathname);
}

// ── API helpers ────────────────────────────────────────────────────────────

const BASE = 'https://www.strava.com/api/v3';

async function apiFetch(path, params = {}) {
  const token = getToken();
  if (!token) throw new Error('Not authenticated');

  const url = new URL(BASE + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });

  if (!res.ok) throw new Error(`Strava API ${res.status}: ${await res.text()}`);
  return res.json();
}

// TODO: add IndexedDB caching layer to avoid hitting rate limits (100 req/15 min)

export async function getAthlete() {
  // GET /athlete
  return apiFetch('/athlete');
}

export async function getActivities({ page = 1, perPage = 30, after } = {}) {
  // GET /athlete/activities
  const params = { page, per_page: perPage };
  if (after) params.after = after;
  return apiFetch('/athlete/activities', params);
}

export async function getActivityStreams(id, keys = ['latlng', 'heartrate', 'velocity_smooth', 'cadence']) {
  // GET /activities/{id}/streams
  return apiFetch(`/activities/${id}/streams`, { keys: keys.join(','), key_by_type: true });
}

export async function getSegment(id) {
  // GET /segments/{id}
  return apiFetch(`/segments/${id}`);
}

export async function getStarredSegments() {
  // GET /segments/starred
  return apiFetch('/segments/starred');
}
