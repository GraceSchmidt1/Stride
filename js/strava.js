// Strava OAuth 2.0 + API
// Docs: https://developers.strava.com/docs/authentication/
//
// Set stravaClientId in config.js (copied from config.example.js). Never hardcode it here.
import { cacheGet, cacheSet } from './cache.js';

const CLIENT_ID    = window.STRIDE_CONFIG?.stravaClientId ?? '';
// Token exchange goes through the Cloudflare Worker in worker/, which holds the client secret.
const TOKEN_PROXY_URL = window.STRIDE_CONFIG?.tokenProxyUrl ?? '';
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

  // Clean up the URL
  history.replaceState({}, '', location.pathname);

  if (!TOKEN_PROXY_URL) {
    console.warn('[Stride] tokenProxyUrl not set — cannot complete Strava login. See worker/README.md.');
    return;
  }

  try {
    saveToken(await requestToken({ code, grant_type: 'authorization_code' }));
  } catch (err) {
    console.error('Strava token exchange failed:', err);
  }
}

async function requestToken(params) {
  const res = await fetch(TOKEN_PROXY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`Strava token ${res.status}: ${await res.text()}`);
  return res.json();
}

// Access tokens expire after 6 hours; refresh when within a minute of expiry
async function freshToken() {
  const token = getToken();
  if (token.expires_at * 1000 > Date.now() + 60_000 || !TOKEN_PROXY_URL) return token;
  const refreshed = await requestToken({ refresh_token: token.refresh_token, grant_type: 'refresh_token' });
  const merged = { ...token, ...refreshed };
  saveToken(merged);
  return merged;
}

// Current (refreshed if needed) Strava access token, or null when not connected
export async function getAccessToken() {
  if (!getToken()) return null;
  return (await freshToken()).access_token;
}

// ── API helpers ────────────────────────────────────────────────────────────

const BASE = 'https://www.strava.com/api/v3';

async function apiFetch(path, params = {}) {
  if (!getToken()) throw new Error('Not authenticated');
  const token = await freshToken();

  const url = new URL(BASE + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });

  if (!res.ok) throw new Error(`Strava API ${res.status}: ${await res.text()}`);
  return res.json();
}

// ── Cached reads ───────────────────────────────────────────────────────────
// Strava allows 100 requests / 15 min. Everything below goes through IndexedDB
// (js/cache.js), keyed per athlete so a different login never sees stale data.

const MIN   = 60_000;
const HOUR  = 60 * MIN;
const DAY   = 24 * HOUR;

function cacheKey(name) {
  return `${getToken()?.athlete?.id ?? 'me'}:${name}`;
}

// GET with a time-to-live cache
async function cachedFetch(name, path, params, ttl) {
  const key = cacheKey(name);
  const hit = await cacheGet(key);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const data = await apiFetch(path, params);
  await cacheSet(key, { at: Date.now(), data });
  return data;
}

export async function getAthlete() {
  return cachedFetch('athlete', '/athlete', {}, DAY);
}

export async function getActivities({ page = 1, perPage = 30, after } = {}) {
  // GET /athlete/activities — uncached; use getAllActivities() for the synced history
  const params = { page, per_page: perPage };
  if (after) params.after = after;
  return apiFetch('/athlete/activities', params);
}

const SYNC_COOLDOWN = 5 * MIN;  // don't re-check Strava on every page reload
const FULL_RESYNC   = 7 * DAY;  // periodically refetch everything to pick up edits/deletions

// Full activity history, newest first. After the first load only activities newer
// than the latest cached one are fetched (usually a single request).
export async function getAllActivities() {
  const key = cacheKey('activities');
  const cached = await cacheGet(key);
  const now = Date.now();

  if (cached && now - cached.syncedAt < SYNC_COOLDOWN) return cached.activities;

  const incremental = cached && now - cached.fullSyncAt < FULL_RESYNC && cached.activities.length;
  const after = incremental
    ? Math.floor(Math.max(...cached.activities.map(a => Date.parse(a.start_date))) / 1000)
    : undefined;

  const fresh = [];
  for (let page = 1; ; page++) {
    const batch = await getActivities({ page, perPage: 100, after });
    fresh.push(...batch);
    if (batch.length < 100) break;
  }

  const byId = new Map((incremental ? cached.activities : []).map(a => [a.id, a]));
  fresh.forEach(a => byId.set(a.id, a));
  const activities = [...byId.values()].sort((a, b) => Date.parse(b.start_date) - Date.parse(a.start_date));

  await cacheSet(key, {
    activities,
    syncedAt: now,
    fullSyncAt: incremental ? cached.fullSyncAt : now,
  });
  return activities;
}

export async function getActivityStreams(id, keys = ['latlng', 'heartrate', 'velocity_smooth', 'cadence']) {
  // Streams of a finished activity never change — cache for a long time
  return cachedFetch(`streams:${id}:${keys.join(',')}`, `/activities/${id}/streams`,
    { keys: keys.join(','), key_by_type: true }, 30 * DAY);
}

export async function getSegment(id) {
  return cachedFetch(`segment:${id}`, `/segments/${id}`, {}, DAY);
}

export async function getStarredSegments() {
  return cachedFetch('starred-segments', '/segments/starred', {}, HOUR);
}
