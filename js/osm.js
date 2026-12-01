// OSM routing — fetches walkable roads near any point via the Overpass API.
// Works for any city or location with OpenStreetMap coverage (effectively global).
//
// Road types are weighted by running suitability. Highways and interstates are
// excluded entirely; busy arterials are penalised so the algorithm prefers quieter
// streets, footways, and paths when alternatives exist.

import { haversine } from './graph.js';
import { cacheGet, cacheSet, cacheDelete } from './cache.js';

// Public Overpass instances, tried in order — the main one is often busy (429/504)
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Routing cost multiplier per OSM highway type (1.0 = ideal, higher = avoid).
// The multiplier is applied to edge weight in Dijkstra so the algorithm naturally
// prefers footways and residential streets over busy roads.
const ROAD_COST = {
  footway:        1.0,
  path:           1.0,
  cycleway:       1.0,
  pedestrian:     1.0,
  living_street:  1.0,
  residential:    1.1,
  unclassified:   1.2,
  service:        1.3,
  tertiary:       1.4,
  tertiary_link:  1.5,
  secondary:      1.8,
  secondary_link: 1.9,
  primary:        3.0,
  primary_link:   3.0,
  track:          1.2,
  steps:          2.0,
};

// Service-road subtypes that are usually dead ends or parking lots
const SERVICE_COST = { driveway: 2.5, parking_aisle: 2.5, 'drive-through': 3.0 };

// Only these highway types are requested from Overpass (keeps the download small)
const HIGHWAY_REGEX = `^(${Object.keys(ROAD_COST).join('|')})$`;
const FOOT_OK = new Set(['yes', 'designated', 'permissive']);

// Downloaded areas are reused for any later route they fully cover — a
// different distance, GPS drift, or toggling explore mode needs no new download.
// Graphs live in memory for this page load; raw road data is kept in IndexedDB
// so a reload or a later visit skips the download too.
const sessionGraphs = new Map();               // key → graph
const INDEX_KEY     = 'osm:index';             // [{ key, lat, lng, radius, at }]
const STORED_TTL    = 14 * 24 * 60 * 60 * 1000; // road networks rarely change
const MAX_STORED    = 8;
const RADIUS_STEP   = 500;                     // round downloads up so nearby requests reuse them

// Overpass can queue a big query behind others; give the main server real time
const SERVER_TIMEOUTS = [90_000, 45_000, 45_000];

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Fetch an OSM road graph covering `radiusMetres` around [lat, lng].
 * Returns a Map<nodeId, {lat, lng, edges}> in the same format as graph.js.
 */
export async function fetchOSMGraph(lat, lng, radiusMetres, { onProgress = () => {} } = {}) {
  const now   = Date.now();
  const index = ((await cacheGet(INDEX_KEY)) ?? []).filter(e => now - e.at < STORED_TTL);

  // Smallest saved area that fully contains the requested circle
  const covering = index
    .filter(e => haversine(lat, lng, e.lat, e.lng) + radiusMetres <= e.radius)
    .sort((x, y) => x.radius - y.radius)[0];

  if (covering) {
    if (sessionGraphs.has(covering.key)) return sessionGraphs.get(covering.key);
    const stored = await cacheGet(covering.key);
    if (stored?.elements) {
      const g = buildOSMGraph({ elements: stored.elements });
      sessionGraphs.set(covering.key, g);
      return g;
    }
  }
  // (In-memory graphs also work when IndexedDB is unavailable)
  for (const [key, g] of sessionGraphs) {
    const [kLat, kLng, kRad] = key.slice(4).split(',').map(Number);
    if (haversine(lat, lng, kLat, kLng) + radiusMetres <= kRad) return g;
  }

  const radius = Math.ceil(radiusMetres / RADIUS_STEP) * RADIUS_STEP;
  const query = `[out:json][timeout:90];
way["highway"~"${HIGHWAY_REGEX}"](around:${radius},${lat.toFixed(5)},${lng.toFixed(5)});
out geom qt;`;
  const data = await queryOverpass(query, onProgress);

  // Keep only what graph building needs, to keep the stored copy small
  const elements = (data.elements ?? []).filter(e => e.type === 'way').map(({ type, tags, geometry }) => ({
    type, geometry,
    tags: { highway: tags?.highway, foot: tags?.foot, access: tags?.access, area: tags?.area, service: tags?.service },
  }));

  const key = `osm:${lat.toFixed(5)},${lng.toFixed(5)},${radius}`;
  const g = buildOSMGraph({ elements });
  sessionGraphs.set(key, g);

  // Save, evicting the oldest areas beyond MAX_STORED
  index.push({ key, lat, lng, radius, at: now });
  index.sort((x, y) => y.at - x.at);
  for (const old of index.splice(MAX_STORED)) await cacheDelete(old.key);
  await cacheSet(key, { elements });
  await cacheSet(INDEX_KEY, index);
  return g;
}

async function queryOverpass(query, onProgress) {
  let lastErr;
  for (const [i, url] of OVERPASS_URLS.entries()) {
    onProgress(`Downloading road data${i ? ` (backup server ${i})` : ''}…`);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(SERVER_TIMEOUTS[i]),
      });
      if (res.ok) return await res.json();
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err.name === 'TimeoutError' ? new Error('timed out') : err;
    }
    console.warn(`[Stride] ${url} failed (${lastErr.message}) — trying next server`);
  }
  throw new Error(`Couldn't download road data from OpenStreetMap (${lastErr.message}). ` +
    'If https://overpass-api.de/api/status doesn\'t load in your browser, your network is blocking it.');
}

export function clearOSMCache() {
  sessionGraphs.clear();
}

// ── Graph construction ─────────────────────────────────────────────────────
//
// Each OSM way node becomes a graph node. Edges carry two weights:
//   weight   — routing cost = realDist × costMultiplier  (used by Dijkstra)
//   realDist — actual metres                              (used for distance display)
//
// All roads are treated as bidirectional; one-way restrictions don't apply
// to runners in most jurisdictions.

function buildOSMGraph(osmData) {
  const nodes = new Map();

  function nodeId(lat, lng) {
    return `${lat.toFixed(5)},${lng.toFixed(5)}`;
  }

  function ensureNode(lat, lng) {
    const id = nodeId(lat, lng);
    if (!nodes.has(id)) {
      nodes.set(id, {
        lat: parseFloat(lat.toFixed(5)),
        lng: parseFloat(lng.toFixed(5)),
        edges: [],
      });
    }
    return id;
  }

  for (const way of osmData.elements ?? []) {
    if (way.type !== 'way') continue;

    const tags    = way.tags ?? {};
    const highway = tags.highway;
    if (!highway || !(highway in ROAD_COST)) continue;

    // Skip ways that bar foot traffic (private driveways, restricted access)
    if (tags.foot === 'no' || tags.foot === 'private') continue;
    if ((tags.access === 'no' || tags.access === 'private') && !FOOT_OK.has(tags.foot)) continue;
    if (tags.area === 'yes') continue; // plaza outlines, not paths

    const costMult = SERVICE_COST[tags.service] ?? ROAD_COST[highway];
    const geom     = way.geometry ?? [];

    for (let i = 0; i < geom.length - 1; i++) {
      const { lat: lat1, lon: lng1 } = geom[i];
      const { lat: lat2, lon: lng2 } = geom[i + 1];

      if (!isFinite(lat1) || !isFinite(lng1) || !isFinite(lat2) || !isFinite(lng2)) continue;

      const id1 = ensureNode(lat1, lng1);
      const id2 = ensureNode(lat2, lng2);
      if (id1 === id2) continue;

      const realDist = haversine(lat1, lng1, lat2, lng2);
      if (realDist < 0.5) continue;

      const weight  = realDist * costMult;
      const segFwd  = [[lng1, lat1], [lng2, lat2]];
      const segRev  = [[lng2, lat2], [lng1, lat1]];

      nodes.get(id1).edges.push({ to: id2, weight, realDist, coords: segFwd });
      nodes.get(id2).edges.push({ to: id1, weight, realDist, coords: segRev });
    }
  }

  // Deduplicate: if two ways share the same node pair, keep the lower routing cost
  for (const [, node] of nodes) {
    const best = new Map();
    for (const edge of node.edges) {
      const existing = best.get(edge.to);
      if (!existing || edge.weight < existing.weight) best.set(edge.to, edge);
    }
    node.edges = Array.from(best.values());
  }

  keepLargestComponent(nodes);
  console.log(`[Stride] OSM road graph: ${nodes.size} nodes`);
  return nodes;
}

// Drop disconnected fragments (gated communities, parking lots, unmapped links)
// so the start point can't snap onto an island the route can't leave.
function keepLargestComponent(nodes) {
  const seen = new Set();
  let largest = [];
  for (const id of nodes.keys()) {
    if (seen.has(id)) continue;
    const comp = [id];
    seen.add(id);
    for (let i = 0; i < comp.length; i++) {
      for (const e of nodes.get(comp[i]).edges) {
        if (!seen.has(e.to)) { seen.add(e.to); comp.push(e.to); }
      }
    }
    if (comp.length > largest.length) largest = comp;
  }
  const keep = new Set(largest);
  for (const id of [...nodes.keys()]) if (!keep.has(id)) nodes.delete(id);
}
