// Sidewalk graph — converts Nashville GeoJSON into an adjacency list for Dijkstra routing
//
// Source: Nashville ArcGIS FeatureServer (sidewalk segments as LineStrings)
// https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Sidewalks_View/FeatureServer/0

const ARCGIS_BASE =
  'https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Sidewalks_View/FeatureServer/0/query';

const CACHE_KEY    = 'stride_sidewalk_geojson_v2';
const PAGE_SIZE    = 2000; // ArcGIS max per request

let graph = null; // Map<nodeId, { lat, lng, edges: [{to, weight, coords}] }>

// ── Public API ─────────────────────────────────────────────────────────────

export async function loadGraph() {
  if (graph) return graph;
  const geojson = await fetchAllPages();
  graph = buildGraph(geojson);
  return graph;
}

export function getGraph() { return graph; }

export function clearCache() {
  localStorage.removeItem(CACHE_KEY);
  graph = null;
}

// Haversine distance between two lat/lng points, returns metres
export function haversine(lat1, lng1, lat2, lng2) {
  const R  = 6371000;
  const φ1 = lat1 * Math.PI / 180, φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lng2 - lng1) * Math.PI / 180;
  const a  = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Linear scan — returns the node ID closest to [lat, lng].
// Pass a custom graph (e.g. from osm.js) as the second argument; defaults to
// the loaded Nashville sidewalk graph.
export function nearestNode(lat, lng, g = graph) {
  if (!g || g.size === 0) return null;
  let bestId = null, bestDist = Infinity;
  for (const [id, node] of g) {
    const d = haversine(lat, lng, node.lat, node.lng);
    if (d < bestDist) { bestDist = d; bestId = id; }
  }
  return bestId;
}

// ── GeoJSON fetch with ArcGIS pagination ──────────────────────────────────

async function fetchAllPages() {
  const cached = localStorage.getItem(CACHE_KEY);
  if (cached) {
    try { return JSON.parse(cached); } catch { /* corrupted — re-fetch */ }
  }

  const allFeatures = [];
  let offset = 0;

  while (true) {
    const params = new URLSearchParams({
      outFields: '*',
      where: '1=1',
      f: 'geojson',
      resultOffset: offset,
      resultRecordCount: PAGE_SIZE,
    });

    const res = await fetch(`${ARCGIS_BASE}?${params}`);
    if (!res.ok) throw new Error(`Sidewalk data fetch failed (HTTP ${res.status})`);

    const page = await res.json();
    const features = page.features ?? [];
    allFeatures.push(...features);

    // ArcGIS sets exceededTransferLimit: true when there are more pages
    if (!page.exceededTransferLimit || features.length === 0) break;
    offset += PAGE_SIZE;
  }

  const geojson = { type: 'FeatureCollection', features: allFeatures };

  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(geojson));
  } catch {
    // Storage quota exceeded — that's fine, we'll re-fetch next time
  }

  return geojson;
}

// ── Graph construction ─────────────────────────────────────────────────────
//
// Each LineString vertex becomes a graph node. Consecutive vertices along a
// segment become bidirectional edges, weighted by their haversine distance.
// Node IDs are derived from coordinates rounded to 5 decimal places (~1.1 m
// precision at Nashville's latitude) so nearby endpoints snap together.

function buildGraph(geojson) {
  const nodes = new Map(); // id → { lat, lng, edges: [] }

  function nodeId(lng, lat) {
    // 5 decimal places ≈ 1.1 m — enough to merge segment endpoints
    return `${lat.toFixed(5)},${lng.toFixed(5)}`;
  }

  function ensureNode(lng, lat) {
    const id = nodeId(lng, lat);
    if (!nodes.has(id)) {
      nodes.set(id, {
        lat: parseFloat(lat.toFixed(5)),
        lng: parseFloat(lng.toFixed(5)),
        edges: [],
      });
    }
    return id;
  }

  let edgeCount = 0;

  for (const feature of geojson.features ?? []) {
    const { geometry } = feature;
    if (!geometry) continue;

    // Support both LineString and MultiLineString
    const coordSets =
      geometry.type === 'MultiLineString' ? geometry.coordinates :
      geometry.type === 'LineString'      ? [geometry.coordinates] :
      [];

    for (const coords of coordSets) {
      if (coords.length < 2) continue;

      for (let i = 0; i < coords.length - 1; i++) {
        const [lng1, lat1] = coords[i];
        const [lng2, lat2] = coords[i + 1];

        // Skip coordinates with bad values
        if (!isFinite(lat1) || !isFinite(lng1) || !isFinite(lat2) || !isFinite(lng2)) continue;

        const id1 = ensureNode(lng1, lat1);
        const id2 = ensureNode(lng2, lat2);
        if (id1 === id2) continue;

        const dist = haversine(lat1, lng1, lat2, lng2);
        if (dist < 0.5) continue; // skip degenerate micro-edges (< 0.5 m)

        // Store the actual coordinate pair so we can render the real sidewalk geometry
        const segFwd = [coords[i], coords[i + 1]];
        const segRev = [coords[i + 1], coords[i]];

        nodes.get(id1).edges.push({ to: id2, weight: dist, coords: segFwd });
        nodes.get(id2).edges.push({ to: id1, weight: dist, coords: segRev });
        edgeCount++;
      }
    }
  }

  // Deduplicate parallel edges between the same pair of nodes (keep shortest)
  for (const [, node] of nodes) {
    const best = new Map();
    for (const edge of node.edges) {
      const existing = best.get(edge.to);
      if (!existing || edge.weight < existing.weight) best.set(edge.to, edge);
    }
    node.edges = Array.from(best.values());
  }

  console.log(`[Stride] Graph: ${nodes.size} nodes, ${edgeCount} edges`);
  return nodes;
}
