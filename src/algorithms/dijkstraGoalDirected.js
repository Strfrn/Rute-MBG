import { haversine, VEHICLE_SPEED_KMH } from './graph.js';
import { MinHeap, buildPath } from './dijkstra.js';

// ─── Peningkatan: Goal-Directed Dijkstra (Potensial Haversine: f(v) = g(v) + h(v)) ───
// Struktur algoritma sama persis dengan dijkstraTrace, hanya prioritas antrean
// ditambah perkiraan jarak lurus (Haversine) ke target terdekat agar pencarian terarah.
const V_MAX_MS = (VEHICLE_SPEED_KMH * 1000) / 3600;

export function dijkstraGoalTrace(adj, coords, start, targets, weightKey) {
  const targetCoords = targets.map(t => coords.get(t)).filter(Boolean);
  const h = id => {
    if (!targetCoords.length) return 0;
    const c = coords.get(id);
    if (!c) return 0;
    let best = Infinity;
    for (let i = 0; i < targetCoords.length; i++) {
      const d = haversine(c, targetCoords[i]);
      if (d < best) best = d;
    }
    return weightKey === 'dist' ? best : best / V_MAX_MS;
  };

  const cost = new Map([[start, 0]]);
  const prev = new Map();
  const done = new Set();
  const order = [];
  const parent = [];
  const remaining = new Set(targets);
  const heap = new MinHeap();
  heap.push([h(start), start]);
  let pushes = 1, pops = 0, examined = 0, relaxed = 0;

  while (heap.size) {
    const [, u] = heap.pop();
    pops++;
    if (done.has(u)) continue;
    done.add(u);
    order.push(u);
    parent.push(prev.has(u) ? prev.get(u) : null);

    remaining.delete(u);
    if (targets.length && remaining.size === 0) break;

    const c = cost.get(u);
    for (const e of adj.get(u) || []) {
      examined++;
      const nc = c + e[weightKey];
      if (nc < (cost.get(e.to) ?? Infinity)) {
        cost.set(e.to, nc);
        prev.set(e.to, u);
        heap.push([nc + h(e.to), e.to]);
        relaxed++;
        pushes++;
      }
    }
  }

  const results = targets.map(t => ({
    target: t,
    found: done.has(t),
    path: done.has(t) ? buildPath(prev, t) : [],
    cost: done.has(t) ? cost.get(t) : Infinity,
  }));
  return { order, parent, results, stats: { visited: order.length, pops, pushes, examined, relaxed } };
}
