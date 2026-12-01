// Route generation — loop-route Dijkstra on OSM road/path data via Overpass API.
// Works for any location with OpenStreetMap coverage (Nashville, Kingsport, anywhere).
import { nearestNode, haversine } from './graph.js';
import { fetchOSMGraph } from './osm.js';

let map         = null;
let routeLayer  = null;
let startMarker = null;
let currentRouteGeoJSON = null;

// Track the previous route for variation on re-generation
let _prevSegments = null; // [{ fromId, toId, edge }] from last route
let _prevKey      = '';   // serialized params key — reset avoidance when params change

// ── Leaflet map init ───────────────────────────────────────────────────────

export function initMap() {
  map = L.map('map').setView([36.1627, -86.7816], 13); // Nashville default view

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

  document.getElementById('generate-route-btn').addEventListener('click', onGenerateRoute);
  document.getElementById('export-gpx-btn').addEventListener('click', onExportGPX);
}

// ── UI handlers ────────────────────────────────────────────────────────────

async function onGenerateRoute() {
  const btn = document.getElementById('generate-route-btn');
  setRouteInfo('');

  try {
    btn.textContent = 'Starting…';
    btn.disabled = true;

    const distInput = parseFloat(document.getElementById('route-distance').value) || 5;
    const unit      = document.getElementById('route-unit').value; // 'mi' or 'km'
    const explore   = document.getElementById('route-explore').checked;
    const targetM   = unit === 'km' ? distInput * 1000 : distInput * 1609.34;

    const { lat, lng } = await resolveStartLatLng();
    placeStartMarker(lat, lng);

    btn.textContent = 'Fetching road data…';

    // Radius covers roughly the diameter of the expected loop.
    // OSM is queried fresh for every location so this works anywhere.
    const radius  = Math.min(10000, Math.max(2000, targetM * 0.6));
    const osmGraph = await fetchOSMGraph(lat, lng, radius);
    const startId  = nearestNode(lat, lng, osmGraph);

    if (!startId) throw new Error('No roads found near this location.');

    btn.textContent = 'Building route…';

    // Pass previous route segments when params haven't changed so Dijkstra
    // avoids those edges and produces a distinct loop.
    const paramsKey = `${lat.toFixed(4)},${lng.toFixed(4)},${targetM.toFixed(0)}`;
    const avoidSegs = paramsKey === _prevKey ? _prevSegments : null;

    const result = generateRoute(osmGraph, startId, targetM, { explore, avoidSegs });

    if (!result) throw new Error('Could not build a loop route — try adjusting the distance.');

    const { geojson, segments } = result;
    _prevKey      = paramsKey;
    _prevSegments = segments;

    displayRoute(geojson);
    currentRouteGeoJSON = geojson;
    document.getElementById('export-gpx-btn').disabled = false;

    const km = (geojson.properties.distanceMetres / 1000).toFixed(2);
    const mi = (geojson.properties.distanceMetres / 1609.34).toFixed(2);
    setRouteInfo(`${mi} mi · ${km} km`);

  } catch (err) {
    console.error('[Stride] Route generation failed:', err);
    setRouteInfo('⚠ ' + (err.message || 'Route generation failed.'));
  } finally {
    btn.textContent = 'Generate Route';
    btn.disabled = false;
  }
}

async function resolveStartLatLng() {
  const input = document.getElementById('route-start').value.trim();

  if (!input) {
    return new Promise(resolve =>
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        ()  => resolve({ lat: 36.1627, lng: -86.7816 }),
        { timeout: 5000 }
      )
    );
  }

  // TODO: geocode typed address via Nominatim or Mapbox
  return { lat: 36.1627, lng: -86.7816 };
}

function placeStartMarker(lat, lng) {
  if (startMarker) map.removeLayer(startMarker);
  startMarker = L.circleMarker([lat, lng], {
    radius: 9, color: '#fff', weight: 2,
    fillColor: '#fc4c02', fillOpacity: 1,
  }).addTo(map).bindPopup('Start');
  map.setView([lat, lng], 15);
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

function onExportGPX() {
  if (!currentRouteGeoJSON) return;
  // TODO: convert GeoJSON LineString to GPX and trigger download
  console.warn('[Stride] GPX export not yet implemented');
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

function dijkstra(graph, startId, penalties = new Map()) {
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

    const node = graph.get(id);
    if (!node) continue;

    for (const edge of node.edges) {
      if (visited.has(edge.to)) continue;

      const penalty  = penalties.get(`${id}→${edge.to}`) ?? 0;
      const newCost  = c + edge.weight + penalty;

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

// Penalise outbound edges 8× so the return leg prefers different streets.
// Not impossible — avoids dead ends where the only route back is the same road.
function buildPenalties(segments) {
  const map = new Map();
  for (const { fromId, toId, edge } of segments) {
    map.set(`${fromId}→${toId}`, edge.weight * 8);
    map.set(`${toId}→${fromId}`, edge.weight * 8);
  }
  return map;
}

// Merge two penalty maps, summing values for shared keys.
function mergePenalties(p1, p2) {
  const merged = new Map(p1);
  for (const [k, v] of p2) merged.set(k, (merged.get(k) ?? 0) + v);
  return merged;
}

// Build avoidance penalties from a previous route's segments (12× weight).
// Strong enough to route around them; not Infinity so dead-ends still resolve.
function buildAvoidancePenalties(segments) {
  const map = new Map();
  for (const { fromId, toId, edge } of segments) {
    map.set(`${fromId}→${toId}`, edge.weight * 12);
    map.set(`${toId}→${fromId}`, edge.weight * 12);
  }
  return map;
}

// ── Loop-route generation ──────────────────────────────────────────────────
//
// 1. Dijkstra from start with avoidance penalties for the previous route's edges
//    (12× weight) → cost and real-metre distances to every reachable node.
// 2. Filter to turnaround candidates in [30%, 70%] of half-target real metres.
// 3. Rank by geographic distance from start (desc) for open, varied loops.
// 4. Try top 30 candidates. For each:
//      a. Reconstruct outbound path.
//      b. Merge outbound penalties (×8) with avoidance penalties for return leg.
//      c. Dijkstra from turnaround → start.
//      d. Score by |totalMetres − target| in metres.
// 5. Accept the first route within ±0.05 mi (~80 m); otherwise return best found.

export function generateRoute(graph, startNodeId, targetMetres, { explore = false, avoidSegs = null } = {}) {
  const TOLERANCE_M = 0.05 * 1609.34; // ~80 m (±0.05 mi)

  const avoidPenalties = avoidSegs ? buildAvoidancePenalties(avoidSegs) : new Map();
  const { realDist: outRealDist, prev: outPrev } = dijkstra(graph, startNodeId, avoidPenalties);

  const half = targetMetres / 2;
  const lo   = half * 0.30;
  const hi   = half * 0.70;

  const startNode  = graph.get(startNodeId);
  const candidates = [];

  for (const [id, rd] of outRealDist) {
    if (rd < lo || rd > hi) continue;
    const node    = graph.get(id);
    const geoDist = haversine(startNode.lat, startNode.lng, node.lat, node.lng);
    candidates.push({ id, geoDist });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.geoDist - a.geoDist);

  const TOP_N = 30;
  let bestRoute = null;
  let bestScore = Infinity;

  for (const candidate of candidates.slice(0, TOP_N)) {
    const outbound = reconstructPath(outPrev, startNodeId, candidate.id);
    if (!outbound || outbound.length === 0) continue;

    const outMetres = pathDistance(outbound);
    // Merge outbound-avoidance with previous-route-avoidance for the return leg
    const penalties = mergePenalties(buildPenalties(outbound), avoidPenalties);

    const { prev: retPrev } = dijkstra(graph, candidate.id, penalties);
    const returnPath = reconstructPath(retPrev, candidate.id, startNodeId);
    if (!returnPath || returnPath.length === 0) continue;

    const totalMetres = outMetres + pathDistance(returnPath);
    const score       = Math.abs(totalMetres - targetMetres);

    if (score < bestScore) {
      bestScore = score;
      bestRoute = { outbound, returnPath, totalMetres };
    }

    if (score <= TOLERANCE_M) break;
  }

  if (!bestRoute) return null;

  const allSegments = [...bestRoute.outbound, ...bestRoute.returnPath];
  return { geojson: buildGeoJSON(graph, startNodeId, bestRoute), segments: allSegments };
}

function buildGeoJSON(graph, startNodeId, { outbound, returnPath, totalMetres }) {
  const coords = [];
  const start  = graph.get(startNodeId);
  coords.push([start.lng, start.lat]);

  for (const seg of outbound) {
    for (const c of seg.edge.coords.slice(1)) coords.push(c);
  }
  for (const seg of returnPath) {
    for (const c of seg.edge.coords.slice(1)) coords.push(c);
  }

  return {
    type: 'Feature',
    properties: { distanceMetres: Math.round(totalMetres) },
    geometry: { type: 'LineString', coordinates: coords },
  };
}
