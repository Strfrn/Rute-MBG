import { haversine } from './data.js';

let graphPromise = null;

class MinHeap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function pointSegDistM(lat, lng, aLat, aLng, bLat, bLng) {
  const ky = 110540;
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const ax = (aLng - lng) * kx;
  const ay = (aLat - lat) * ky;
  const dx = (bLng - aLng) * kx;
  const dy = (bLat - aLat) * ky;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dist = Math.hypot(ax + t * dx, ay + t * dy);
  return { dist, t, dx, dy, len2 };
}

export async function loadRoadGraph() {
  if (graphPromise) return graphPromise;
  graphPromise = (async () => {
    let data;
    if (typeof window === 'undefined') {
      const fs = await import('node:fs');
      const url = new URL('./roads-local.json', import.meta.url);
      data = JSON.parse(fs.readFileSync(url, 'utf8'));
    } else {
      const res = await fetch('./roads-local.json');
      if (!res.ok) throw new Error(`HTTP ${res.status} loading roads-local.json`);
      data = await res.json();
    }

    const nArr = data.n;
    const eArr = data.e;
    const count = nArr.length / 2;
    const adj = Array.from({ length: count }, () => []);
    for (let i = 0; i < eArr.length; i += 2) {
      const u = eArr[i];
      const v = eArr[i + 1];
      const d = haversine(
        { lat: nArr[u * 2], lng: nArr[u * 2 + 1] },
        { lat: nArr[v * 2], lng: nArr[v * 2 + 1] }
      );
      adj[u].push({ to: v, dist: d });
    }
    return { n: nArr, count, adj };
  })();
  return graphPromise;
}

function snapNode(graph, lat, lng) {
  const { n, count, adj } = graph;
  // Build fast bidirectional lookup so schools prefer two-way through-streets over cul-de-sac spurs
  const edgeSet = new Set();
  for (let u = 0; u < count; u++) {
    for (const e of adj[u]) edgeSet.add(`${u}>${e.to}`);
  }

  let bestAny = 0;
  let bestAnyDist = Infinity;
  let bestThru = -1;
  let bestThruDist = Infinity;
  for (let i = 0; i < count; i++) {
    const d = haversine({ lat, lng }, { lat: n[i * 2], lng: n[i * 2 + 1] });
    if (d < bestAnyDist) {
      bestAnyDist = d;
      bestAny = i;
    }
    let bidirCount = 0;
    for (const e of adj[i]) {
      if (edgeSet.has(`${e.to}>${i}`)) bidirCount++;
    }
    if (bidirCount >= 2 && d < bestThruDist) {
      bestThruDist = d;
      bestThru = i;
    }
  }
  if (bestThru !== -1 && bestThruDist <= bestAnyDist + 35) {
    return bestThru;
  }
  return bestAny;
}

export async function snapRoadBarrier(lat, lng, maxDistM = 45) {
  const graph = await loadRoadGraph();
  const { n, count, adj } = graph;
  let best = null;

  for (let u = 0; u < count; u++) {
    const aLat = n[u * 2];
    const aLng = n[u * 2 + 1];
    for (const e of adj[u]) {
      const bLat = n[e.to * 2];
      const bLng = n[e.to * 2 + 1];
      const seg = pointSegDistM(lat, lng, aLat, aLng, bLat, bLng);
      if (seg.dist <= maxDistM && (!best || seg.dist < best.dist)) {
        const len = Math.sqrt(seg.len2) || 1;
        best = {
          u,
          v: e.to,
          dist: seg.dist,
          lat: aLat + seg.t * (bLat - aLat),
          lng: aLng + seg.t * (bLng - aLng),
          ux: seg.dx / len,
          uy: seg.dy / len,
          angle: Math.atan2(-seg.dy, seg.dx) + Math.PI / 2,
        };
      }
    }
  }
  return best;
}

function buildBlockedAdj(graph, blockades) {
  const { n, count, adj } = graph;
  if (!blockades.length) return adj;

  const out = Array.from({ length: count }, () => []);
  for (let u = 0; u < count; u++) {
    const aLat = n[u * 2];
    const aLng = n[u * 2 + 1];
    for (const e of adj[u]) {
      const bLat = n[e.to * 2];
      const bLng = n[e.to * 2 + 1];
      let cut = false;
      for (const blk of blockades) {
        // Always block exact snapped road edge (both directions)
        if ((u === blk.u && e.to === blk.v) || (u === blk.v && e.to === blk.u)) {
          cut = true;
          break;
        }
        // Block nearby parallel dual-carriageway lanes (disjoint endpoints only, never next collinear segment)
        const sharesEndpoint =
          u === blk.u || u === blk.v || e.to === blk.u || e.to === blk.v;
        if (!sharesEndpoint && Number.isFinite(blk.ux) && Number.isFinite(blk.uy)) {
          const seg = pointSegDistM(blk.lat, blk.lng, aLat, aLng, bLat, bLng);
          if (seg.dist <= 20) {
            const len = Math.sqrt(seg.len2) || 1;
            const dot = Math.abs((seg.dx / len) * blk.ux + (seg.dy / len) * blk.uy);
            if (dot >= 0.88 && haversine({ lat: blk.lat, lng: blk.lng }, { lat: (aLat + bLat) / 2, lng: (aLng + bLng) / 2 }) <= 28) {
              cut = true;
              break;
            }
          }
        }
      }
      if (!cut) out[u].push(e);
    }
  }
  return out;
}

function runDijkstra(adj, count, start, targets) {
  const dist = new Float64Array(count);
  dist.fill(Infinity);
  const prev = new Int32Array(count);
  prev.fill(-1);
  const done = new Uint8Array(count);
  const rem = new Set(targets);
  const heap = new MinHeap();

  dist[start] = 0;
  heap.push([0, start]);

  while (heap.size) {
    const [c, u] = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    rem.delete(u);
    if (rem.size === 0) break;

    for (const e of adj[u]) {
      const nc = c + e.dist;
      if (nc < dist[e.to]) {
        dist[e.to] = nc;
        prev[e.to] = u;
        heap.push([nc, e.to]);
      }
    }
  }
  return { dist, prev };
}

function extractPath(n, prev, target) {
  const pts = [];
  let cur = target;
  while (cur !== -1) {
    pts.push([n[cur * 2], n[cur * 2 + 1]]);
    cur = prev[cur];
  }
  return pts.reverse();
}

export async function computeBlockedRoadGraph(places, blockades) {
  const graph = await loadRoadGraph();
  const adj = buildBlockedAdj(graph, blockades);
  const snaps = places.map(p => snapNode(graph, p.lat, p.lng));
  const m = places.length;
  const matrix = Array.from({ length: m }, () => new Array(m).fill(0));
  const legGeometries = new Map();

  for (let i = 0; i < m; i++) {
    const targets = [];
    for (let j = 0; j < m; j++) {
      if (i !== j) targets.push(snaps[j]);
    }
    const { dist, prev } = runDijkstra(adj, graph.count, snaps[i], targets);
    for (let j = 0; j < m; j++) {
      if (i === j) continue;
      const tNode = snaps[j];
      const d = dist[tNode];
      matrix[i][j] = d;
      if (Number.isFinite(d)) {
        legGeometries.set(`${i}->${j}`, {
          latlngs: extractPath(graph.n, prev, tNode),
          distance: d,
        });
      }
    }
  }

  return { matrix, legGeometries };
}

function findNearestUnblockedEdge(graph, adj, lat, lng) {
  const { n, count } = graph;
  let best = null;
  for (let u = 0; u < count; u++) {
    const aLat = n[u * 2];
    const aLng = n[u * 2 + 1];
    for (const e of adj[u]) {
      const v = e.to;
      const bLat = n[v * 2];
      const bLng = n[v * 2 + 1];
      const seg = pointSegDistM(lat, lng, aLat, aLng, bLat, bLng);
      if (!best || seg.dist < best.dist) {
        best = {
          u,
          v,
          dist: seg.dist,
          pt: [aLat + seg.t * (bLat - aLat), aLng + seg.t * (bLng - aLng)],
        };
      }
    }
  }
  return best;
}

/** Find a valid road path (respecting active blockades) from any GPS coordinate to a target coordinate. */
export async function findDetourPath(fromLatLng, toLatLng, blockades = []) {
  if (!fromLatLng || !toLatLng) return null;
  const graph = await loadRoadGraph();
  const adj = buildBlockedAdj(graph, blockades);
  const fromProj = findNearestUnblockedEdge(graph, adj, fromLatLng[0], fromLatLng[1]);
  const toProj = findNearestUnblockedEdge(graph, adj, toLatLng[0], toLatLng[1]);
  if (!fromProj || !toProj) return null;

  const edgeSet = new Set();
  for (let u = 0; u < graph.count; u++) {
    for (const e of adj[u]) edgeSet.add(`${u}>${e.to}`);
  }

  // Same street segment (either direction if two-way): stay directly on that street edge
  const sameFwd = fromProj.u === toProj.u && fromProj.v === toProj.v;
  const sameRev = fromProj.u === toProj.v && fromProj.v === toProj.u && edgeSet.has(`${fromProj.v}>${fromProj.u}`);
  if (sameFwd || sameRev) {
    const directDist = haversine({ lat: fromProj.pt[0], lng: fromProj.pt[1] }, { lat: toProj.pt[0], lng: toProj.pt[1] });
    return { latlngs: [fromProj.pt, toProj.pt], distance: directDist };
  }

  // Multi-source Dijkstra along unblocked directed edges from the car's current street edge
  const dist = new Float64Array(graph.count);
  dist.fill(Infinity);
  const prev = new Int32Array(graph.count);
  prev.fill(-1);
  const done = new Uint8Array(graph.count);
  const heap = new MinHeap();

  const seed = node => {
    const d = haversine(
      { lat: fromProj.pt[0], lng: fromProj.pt[1] },
      { lat: graph.n[node * 2], lng: graph.n[node * 2 + 1] }
    );
    if (d < dist[node]) {
      dist[node] = d;
      heap.push([d, node]);
    }
  };
  seed(fromProj.v);
  if (edgeSet.has(`${fromProj.v}>${fromProj.u}`)) seed(fromProj.u);

  const targets = new Set([toProj.u]);
  if (edgeSet.has(`${toProj.v}>${toProj.u}`)) targets.add(toProj.v);

  let rem = targets.size;
  while (heap.size && rem > 0) {
    const [c, u] = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (targets.has(u)) rem--;
    for (const e of adj[u]) {
      const nc = c + e.dist;
      if (nc < dist[e.to]) {
        dist[e.to] = nc;
        prev[e.to] = u;
        heap.push([nc, e.to]);
      }
    }
  }

  let bestEnd = -1;
  let bestTotal = Infinity;
  for (const tNode of targets) {
    if (!Number.isFinite(dist[tNode])) continue;
    const tailGap = haversine(
      { lat: graph.n[tNode * 2], lng: graph.n[tNode * 2 + 1] },
      { lat: toProj.pt[0], lng: toProj.pt[1] }
    );
    if (dist[tNode] + tailGap < bestTotal) {
      bestTotal = dist[tNode] + tailGap;
      bestEnd = tNode;
    }
  }
  if (bestEnd === -1) return null;

  const latlngs = extractPath(graph.n, prev, bestEnd);
  latlngs.unshift(fromProj.pt);
  latlngs.push(toProj.pt);
  return { latlngs, distance: bestTotal };
}
