// Route generation — loop routes via Dijkstra on OSM road/path data (Overpass API).
// Works for any location with OpenStreetMap coverage (Nashville, Kingsport, anywhere).
import { nearestNode, haversine } from './graph.js';
import { fetchOSMGraph } from './osm.js';
import { isAuthenticated, hasActivityAccess, MISSING_ACTIVITY_ACCESS, getAllActivities } from './strava.js';

const DEFAULT_CENTER = [36.1627, -86.7816]; // Nashville

let map         = null;
let routeLayer  = null;
let startMarker = null;
let startPoint  = null;   // { lat, lng } chosen by map click
let currentRouteGeoJSON = null;

// Track the previous route for variation on re-generation
let _prevSegments = null; // [{ fromId, toId, edge }] from last route
let _prevKey      = '';   // serialized params key — reset avoidance when params change

// ── Leaflet map init ───────────────────────────────────────────────────────

export function initMap() {
  map = L.map('map').setView(DEFAULT_CENTER, 13);

  // Esri dark gray canvas — no API key required (CARTO basemaps now require one)
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
  L.tileLayer(`${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
    attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
    maxNativeZoom: 16,
    maxZoom: 19,
  }).addTo(map);
  L.tileLayer(`${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, {
    maxNativeZoom: 16,
    maxZoom: 19,
  }).addTo(map);

  // Click the map to choose a start point
  map.on('click', e => setStartPoint(e.latlng.lat, e.latlng.lng, false));
  document.getElementById('locate-btn').addEventListener('click', onLocate);
  document.getElementById('route-start').addEventListener('input', () => { startPoint = null; });

  document.getElementById('generate-route-btn').addEventListener('click', onGenerateRoute);
  document.getElementById('export-gpx-btn').addEventListener('click', onExportGPX);
  initRunHistoryUI();
}

// ── UI handlers ────────────────────────────────────────────────────────────

function setStartPoint(lat, lng, recenter) {
  startPoint = { lat, lng };
  document.getElementById('route-start').value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  placeStartMarker(lat, lng, recenter);
}

async function onLocate() {
  const btn = document.getElementById('locate-btn');
  btn.disabled = true;
  setRouteInfo('Getting your location — allow access if your browser asks…');
  try {
    const { lat, lng } = await getCurrentLocation();
    setStartPoint(lat, lng, true);
    setRouteInfo('');
  } catch (err) {
    setRouteInfo('⚠ ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

// Browser geolocation with a hard time limit. The API's own `timeout` only
// starts after the permission prompt is answered, so an ignored prompt — or a
// browser macOS hasn't given Location Services access — could otherwise hang forever.
function getCurrentLocation(limitMs = 12_000) {
  if (!navigator.geolocation) return Promise.reject(new Error('This browser has no location support.'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(
      'Location timed out. Check the browser asked for permission, and that macOS ' +
      'System Settings → Privacy & Security → Location Services is on for your browser.')), limitMs);
    navigator.geolocation.getCurrentPosition(
      pos => { clearTimeout(timer); resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
      err => {
        clearTimeout(timer);
        reject(new Error(err.code === err.PERMISSION_DENIED
          ? 'Location access is blocked. Allow it in the address bar\'s site settings (and in macOS Location Services), or click the map.'
          : 'Your location is unavailable right now — type an address or click the map.'));
      },
      { timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  });
}

async function onGenerateRoute() {
  const btn = document.getElementById('generate-route-btn');
  setRouteInfo('');

  try {
    btn.disabled = true;
    btn.textContent = 'Finding start…';

    const distInput = parseFloat(document.getElementById('route-distance').value) || 5;
    const unit      = document.getElementById('route-unit').value; // 'mi' or 'km'
    const explore   = document.getElementById('route-explore').checked;
    const targetM   = unit === 'km' ? distInput * 1000 : distInput * 1609.34;

    const { lat, lng, note } = await resolveStartLatLng();
    placeStartMarker(lat, lng, true);

    btn.textContent = 'Fetching road data…';
    const t0 = Date.now();
    let lastMsg = 'Downloading road data…';
    const progress = msg => setRouteInfo(`${msg} ${Math.round((Date.now() - t0) / 1000)}s`);
    const ticker = setInterval(() => progress(lastMsg), 1000);

    // A loop's farthest point is at most ~40% of its length from the start;
    // the extra margin gives the return leg room to take different streets.
    const radius   = Math.min(10000, Math.max(1500, targetM * 0.45));
    let osmGraph;
    try {
      osmGraph = await fetchOSMGraph(lat, lng, radius, { onProgress: m => progress(lastMsg = m) });
    } finally {
      clearInterval(ticker);
      setRouteInfo('');
    }
    const startId  = nearestNode(lat, lng, osmGraph);
    if (!startId) throw new Error('No runnable roads or paths found near this location.');

    let ranEdge = null;
    if (explore) {
      btn.textContent = 'Checking your run history…';
      ranEdge = await buildRanEdgeTest();
    }

    btn.textContent = 'Building route…';
    await new Promise(r => setTimeout(r)); // let the button label paint before heavy work

    // Pass previous route segments when params haven't changed so the new loop
    // avoids those streets.
    const paramsKey = `${lat.toFixed(4)},${lng.toFixed(4)},${targetM.toFixed(0)},${explore}`;
    const avoidSegs = paramsKey === _prevKey ? _prevSegments : null;

    const result = generateRoute(osmGraph, startId, targetM, { avoidSegs, ranEdge });
    if (!result) throw new Error('Could not build a loop route here — try a different distance or start.');

    const { geojson, segments } = result;
    _prevKey      = paramsKey;
    _prevSegments = segments;

    displayRoute(geojson);
    currentRouteGeoJSON = geojson;
    document.getElementById('export-gpx-btn').disabled = false;

    const metres = geojson.properties.distanceMetres;
    const parts = [`${(metres / 1609.34).toFixed(2)} mi · ${(metres / 1000).toFixed(2)} km`];
    if (ranEdge) parts.push(`${Math.round(newStreetShare(segments, ranEdge) * 100)}% streets you haven't run`);
    else if (explore) parts.push(isAuthenticated()
      ? `Explore is off: ${historyError || 'no mapped runs found in your Strava history.'}`
      : 'Connect Strava to explore new streets');
    if (note) parts.push(note);
    setRouteInfo(parts.join('\n'));

  } catch (err) {
    console.error('[Stride] Route generation failed:', err);
    setRouteInfo('⚠ ' + (err.message || 'Route generation failed.'));
  } finally {
    btn.textContent = 'Generate Route';
    btn.disabled = false;
  }
}

// Start point priority: map click → typed coordinates → typed address → GPS → map center
async function resolveStartLatLng() {
  if (startPoint) return startPoint;

  const input = document.getElementById('route-start').value.trim();
  if (input) {
    const m = input.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) return { lat: +m[1], lng: +m[2] };
    return geocode(input);
  }

  setRouteInfo('Getting your location — allow access if your browser asks…');
  try {
    const { lat, lng } = await getCurrentLocation();
    return { lat, lng };
  } catch (err) {
    const c = map.getCenter();
    return { lat: c.lat, lng: c.lng, note: `${err.message}\nStarted from the map center instead.` };
  }
}

// Address → lat/lng via OpenStreetMap Nominatim (free; max 1 request/second)
async function geocode(query) {
  const b = map.getBounds();
  const params = new URLSearchParams({
    q: query, format: 'jsonv2', limit: '1',
    viewbox: [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].join(','), // prefer results near the map view
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'Accept-Language': navigator.language || 'en' },
  });
  if (!res.ok) throw new Error(`Address lookup failed (HTTP ${res.status}).`);
  const [hit] = await res.json();
  if (!hit) throw new Error(`Couldn't find "${query}". Try a fuller address, or click the map.`);
  return { lat: +hit.lat, lng: +hit.lon };
}

function placeStartMarker(lat, lng, recenter) {
  if (startMarker) map.removeLayer(startMarker);
  startMarker = L.circleMarker([lat, lng], {
    radius: 9, color: '#fff', weight: 2,
    fillColor: '#fc4c02', fillOpacity: 1,
  }).addTo(map).bindPopup('Start');
  if (recenter) map.setView([lat, lng], Math.max(map.getZoom(), 14));
}

function displayRoute(geojson) {
  if (routeLayer) map.removeLayer(routeLayer);
  routeLayer = L.geoJSON(geojson, {
    style: { color: '#fc4c02', weight: 4, opacity: 0.9 },
  }).addTo(map);
  map.fitBounds(routeLayer.getBounds(), { padding: [60, 60] });
}

function setRouteInfo(text) {
  const el = document.getElementById('route-info');
  if (el) el.textContent = text;
}

// ── GPX export ─────────────────────────────────────────────────────────────

function onExportGPX() {
  if (!currentRouteGeoJSON) return;
  const metres = currentRouteGeoJSON.properties.distanceMetres;
  const name   = `Stride loop ${(metres / 1609.34).toFixed(1)} mi`;
  const blob   = new Blob([toGPX(currentRouteGeoJSON, name)], { type: 'application/gpx+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `stride-loop-${(metres / 1609.34).toFixed(1)}mi.gpx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toGPX(geojson, name) {
  const pts = geojson.geometry.coordinates
    .map(([lng, lat]) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"/>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Stride" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${name}</name><time>${new Date().toISOString()}</time></metadata>
  <trk>
    <name>${name}</name>
    <type>running</type>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}

// ── Strava run history ─────────────────────────────────────────────────────
//
// Loaded once per page from the IndexedDB-cached activity list (strava.js).
// Each activity's summary polyline is decoded onto a ~28 m grid; a street
// counts as "already run" when its midpoint falls in a visited cell.

const CELL          = 0.00025; // degrees
const RUN_TYPES     = new Set(['Run', 'TrailRun']);
const ON_FOOT_TYPES = new Set(['Run', 'TrailRun', 'Walk', 'Hike']);
const TYPICAL_DAYS  = 42;

const cellKey = (lat, lng) => `${Math.round(lat / CELL)},${Math.round(lng / CELL)}`;

let historyPromise = null;
let historyLayer   = null;
let historyError   = '';

export function loadRunHistory() {
  if (!isAuthenticated()) return Promise.resolve(null);
  historyPromise ??= buildRunHistory().catch(err => {
    console.warn('[Stride] Could not load Strava run history:', err);
    historyError = err.message;
    historyPromise = null; // allow a retry on the next request
    return null;
  });
  return historyPromise;
}

async function buildRunHistory() {
  const activities = await getAllActivities();
  const cells = new Set();
  const runs  = [];
  const recentMiles = [];
  const since = Date.now() - TYPICAL_DAYS * 86400_000;

  for (const a of activities) {
    const type = a.sport_type ?? a.type;
    if (RUN_TYPES.has(type) && Date.parse(a.start_date) > since) recentMiles.push(a.distance / 1609.34);

    const poly = a.map?.summary_polyline;
    if (!poly || !ON_FOOT_TYPES.has(type)) continue;
    const pts = decodePolyline(poly);
    if (RUN_TYPES.has(type)) runs.push(pts);
    for (let i = 1; i < pts.length; i++) {
      // Summary polylines are simplified, so fill in points between vertices
      const [lat1, lng1] = pts[i - 1], [lat2, lng2] = pts[i];
      const steps = Math.ceil(haversine(lat1, lng1, lat2, lng2) / 10);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        cells.add(cellKey(lat1 + (lat2 - lat1) * t, lng1 + (lng2 - lng1) * t));
      }
    }
  }

  recentMiles.sort((x, y) => x - y);
  const median = recentMiles.length >= 3 ? recentMiles[Math.floor(recentMiles.length / 2)] : null;

  return {
    runs,
    typicalMiles: median ? Math.max(0.5, Math.round(median * 2) / 2) : null,
    ranEdge: cells.size ? edge => {
      const [[lng1, lat1], [lng2, lat2]] = edge.coords;
      return cells.has(cellKey((lat1 + lat2) / 2, (lng1 + lng2) / 2));
    } : null,
  };
}

async function buildRanEdgeTest() {
  return (await loadRunHistory())?.ranEdge ?? null;
}

// Route panel: Strava status line, typical-distance shortcut, past-runs overlay
async function initRunHistoryUI() {
  const status    = document.getElementById('route-strava');
  const typical   = document.getElementById('typical-distance-btn');
  const showRuns  = document.getElementById('route-history');

  if (!isAuthenticated()) {
    status.textContent = 'Connect Strava to use your run history in routes.';
    showRuns.disabled = true;
    return;
  }

  if (!hasActivityAccess()) {
    status.textContent = MISSING_ACTIVITY_ACCESS;
    showRuns.disabled = true;
    return;
  }

  status.textContent = 'Loading your Strava runs…';
  const history = await loadRunHistory();
  if (!history) {
    status.textContent = `Couldn't load your Strava runs: ${historyError}`;
    showRuns.disabled = true;
    return;
  }
  status.textContent = `Using ${history.runs.length} mapped runs from Strava.`;

  if (history.typicalMiles) {
    typical.hidden = false;
    typical.textContent = `Use your typical run: ${history.typicalMiles} mi`;
    typical.addEventListener('click', () => {
      const unit = document.getElementById('route-unit').value;
      const value = unit === 'km' ? +(history.typicalMiles * 1.60934).toFixed(1) : history.typicalMiles;
      document.getElementById('route-distance').value = value;
    });
  }

  showRuns.addEventListener('change', () => {
    if (historyLayer) { map.removeLayer(historyLayer); historyLayer = null; }
    if (!showRuns.checked) return;
    const renderer = L.canvas({ padding: 0.5 });
    historyLayer = L.layerGroup(history.runs.map(pts =>
      L.polyline(pts, { renderer, color: '#4ea8de', weight: 2, opacity: 0.35, interactive: false })
    )).addTo(map);
    if (routeLayer) routeLayer.bringToFront();
  });
}

// Google encoded polyline → [[lat, lng], …]
export function decodePolyline(str) {
  const out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lng += delta;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

function newStreetShare(segments, ranEdge) {
  let fresh = 0, total = 0;
  for (const { edge } of segments) {
    const d = edge.realDist ?? edge.weight;
    total += d;
    if (!ranEdge(edge)) fresh += d;
  }
  return total ? fresh / total : 0;
}

// ── Min-heap priority queue ────────────────────────────────────────────────

class MinHeap {
  constructor() { this.h = []; }
  get size()    { return this.h.length; }

  push(item) { this.h.push(item); this._up(this.h.length - 1); }

  pop() {
    const top  = this.h[0];
    const last = this.h.pop();
    if (this.h.length) { this.h[0] = last; this._down(0); }
    return top;
  }

  _up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.h[p].cost <= this.h[i].cost) break;
      [this.h[p], this.h[i]] = [this.h[i], this.h[p]];
      i = p;
    }
  }

  _down(i) {
    const n = this.h.length;
    while (true) {
      let s = i;
      const l = 2 * i + 1, r = 2 * i + 2;
      if (l < n && this.h[l].cost < this.h[s].cost) s = l;
      if (r < n && this.h[r].cost < this.h[s].cost) s = r;
      if (s === i) break;
      [this.h[s], this.h[i]] = [this.h[i], this.h[s]];
      i = s;
    }
  }
}

// ── Dijkstra ───────────────────────────────────────────────────────────────
//
// Tracks two parallel distances per node:
//   cost     — routing cost including road-type multipliers and penalties
//              (used by the heap to make routing decisions)
//   realDist — actual haversine metres, ignoring multipliers
//              (used to select turnaround candidates and report distance)
//
// OSM edges carry both `weight` (cost) and `realDist` (metres).
// Sidewalk edges carry only `weight` which equals real metres, so
// `edge.realDist ?? edge.weight` always yields the correct metre value.
//
// Options:
//   penalties — Map<"from→to", extra cost> for specific edges
//   extraCost — (edge) => extra cost, applied to every edge (explore mode)
//   target    — stop as soon as this node is settled (point-to-point search)

function dijkstra(graph, startId, { penalties = new Map(), extraCost = null, target = null } = {}) {
  const cost     = new Map([[startId, 0]]);
  const realDist = new Map([[startId, 0]]);
  const prev     = new Map();
  const visited  = new Set();
  const heap     = new MinHeap();
  heap.push({ id: startId, cost: 0 });

  while (heap.size > 0) {
    const { id, cost: c } = heap.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    if (id === target) break;

    const node = graph.get(id);
    if (!node) continue;

    for (const edge of node.edges) {
      if (visited.has(edge.to)) continue;

      const penalty = (penalties.get(`${id}→${edge.to}`) ?? 0) + (extraCost ? extraCost(edge) : 0);
      const newCost = c + edge.weight + penalty;

      if (!cost.has(edge.to) || newCost < cost.get(edge.to)) {
        cost.set(edge.to, newCost);
        realDist.set(edge.to, (realDist.get(id) ?? 0) + (edge.realDist ?? edge.weight));
        prev.set(edge.to, { fromId: id, edge });
        heap.push({ id: edge.to, cost: newCost });
      }
    }
  }

  return { cost, realDist, prev };
}

function reconstructPath(prev, startId, endId) {
  const segments = [];
  let cur = endId;
  while (cur !== startId) {
    const p = prev.get(cur);
    if (!p) return null;
    segments.unshift({ fromId: p.fromId, toId: cur, edge: p.edge });
    cur = p.fromId;
  }
  return segments;
}

// Sums actual metres (not routing cost) so distance display is accurate
// regardless of whether the graph is sidewalk or OSM.
function pathDistance(segments) {
  return segments.reduce((sum, s) => sum + (s.edge.realDist ?? s.edge.weight), 0);
}

// Penalise a set of edges (both directions) by `factor` × their weight.
// Not Infinity, so dead ends where the only way back is the same road still resolve.
function edgePenalties(segments, factor) {
  const map = new Map();
  for (const { fromId, toId, edge } of segments) {
    map.set(`${fromId}→${toId}`, edge.weight * factor);
    map.set(`${toId}→${fromId}`, edge.weight * factor);
  }
  return map;
}

// Merge two penalty maps, summing values for shared keys.
function mergePenalties(p1, p2) {
  const merged = new Map(p1);
  for (const [k, v] of p2) merged.set(k, (merged.get(k) ?? 0) + v);
  return merged;
}

function bearing(from, to) {
  return Math.atan2(to.lng - from.lng, to.lat - from.lat);
}

function angleDiff(a, b) {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

// ── Loop-route generation ──────────────────────────────────────────────────
//
// 1. Dijkstra from start (avoiding the previous route's streets, and in explore
//    mode streets already run) → real-metre distance to every reachable node.
// 2. Every node 20–55% of the target away (by route) is a turnaround candidate.
// 3. Pick the candidate whose predicted loop length — outbound × (1 + return
//    ratio) — is closest to the target, nudged toward a random compass
//    direction so repeated generations head different ways.
// 4. Route back from the turnaround with the outbound streets penalised 8×,
//    so the return takes different streets and forms a loop.
// 5. Update the return ratio from what actually happened and repeat until the
//    loop is within tolerance (2% of target, min 80 m) or attempts run out.

const ATTEMPTS        = 24;
const DIRECTION_BIAS  = 0.15; // how strongly the random heading steers candidate choice
const EXPLORE_PENALTY = 1.0;  // already-run streets cost 2× in explore mode

export function generateRoute(graph, startNodeId, targetMetres,
                              { avoidSegs = null, ranEdge = null, random = Math.random } = {}) {
  const tolerance = Math.max(80, targetMetres * 0.02);
  const extraCost = ranEdge ? (edge => (ranEdge(edge) ? edge.weight * EXPLORE_PENALTY : 0)) : null;
  const avoid     = avoidSegs ? edgePenalties(avoidSegs, 12) : new Map();

  const { realDist: outDist, prev: outPrev } = dijkstra(graph, startNodeId, { penalties: avoid, extraCost });

  const start = graph.get(startNodeId);
  const candidates = [];
  for (const [id, d] of outDist) {
    if (d < targetMetres * 0.2 || d > targetMetres * 0.55) continue;
    const node = graph.get(id);
    candidates.push({ id, d, node, dir: bearing(start, node) });
  }
  if (!candidates.length) return null;

  const heading = random() * 2 * Math.PI;
  let returnRatio = 1.2;   // return leg length ÷ outbound length; learned below
  const tried = [];
  let best = null;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    // Choose the most promising untried candidate (skip ones next to earlier tries)
    let pick = null, pickScore = Infinity;
    for (const c of candidates) {
      const score = Math.abs(c.d * (1 + returnRatio) - targetMetres) / targetMetres
                  + DIRECTION_BIAS * angleDiff(c.dir, heading) / Math.PI;
      if (score >= pickScore) continue;
      if (tried.some(t => haversine(t.lat, t.lng, c.node.lat, c.node.lng) < 60)) continue;
      pick = c; pickScore = score;
    }
    if (!pick) break;
    tried.push(pick.node);

    const outbound = reconstructPath(outPrev, startNodeId, pick.id);
    if (!outbound?.length) continue;
    const outMetres = pathDistance(outbound);

    const penalties = mergePenalties(edgePenalties(outbound, 8), avoid);
    const { prev: retPrev } = dijkstra(graph, pick.id, { penalties, extraCost, target: startNodeId });
    const returnPath = reconstructPath(retPrev, pick.id, startNodeId);
    if (!returnPath?.length) continue;

    const retMetres   = pathDistance(returnPath);
    const totalMetres = outMetres + retMetres;
    const error       = Math.abs(totalMetres - targetMetres);

    if (!best || error < best.error) best = { outbound, returnPath, totalMetres, error };
    if (error <= tolerance) break;

    // Smoothly learn how much longer the return leg runs than the outbound
    returnRatio = 0.5 * returnRatio + 0.5 * (retMetres / outMetres);
  }

  if (!best) return null;

  const allSegments = [...best.outbound, ...best.returnPath];
  return { geojson: buildGeoJSON(graph, startNodeId, best), segments: allSegments };
}

function buildGeoJSON(graph, startNodeId, { outbound, returnPath, totalMetres }) {
  const coords = [];
  const start  = graph.get(startNodeId);
  coords.push([start.lng, start.lat]);

  for (const seg of [...outbound, ...returnPath]) {
    for (const c of seg.edge.coords.slice(1)) coords.push(c);
  }

  return {
    type: 'Feature',
    properties: { distanceMetres: Math.round(totalMetres) },
    geometry: { type: 'LineString', coordinates: coords },
  };
}
