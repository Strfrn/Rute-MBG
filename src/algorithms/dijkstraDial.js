import { buildPath } from './dijkstra.js';

// ─── Peningkatan: Dial's Algorithm (Bucket Queue O(1) push) ───────────────────
// Mengganti MinHeap O(log V) dengan array bucket terindeks jarak bulat.
// Kompleksitas turun dari O((V + E) log V) menjadi O(E + W).
export class DialQueue {
  constructor() {
    this.buckets = [];
    this.cursor = 0;
    this.count = 0;
  }
  get size() { return this.count; }
  push(key, item) {
    let b = this.buckets[key];
    if (!b) { b = []; this.buckets[key] = b; }
    b.push(item);
    this.count++;
  }
  pop() {
    const B = this.buckets;
    while (!B[this.cursor] || B[this.cursor].length === 0) this.cursor++;
    this.count--;
    return B[this.cursor].pop();
  }
}

export function dijkstraDialTrace(adj, start, targets, weightKey) {
  const cost = new Map([[start, 0]]);
  const prev = new Map();
  const done = new Set();
  const order = [];
  const parent = [];
  const remaining = new Set(targets);
  const q = new DialQueue();
  q.push(0, [0, start]);
  let pushes = 1, pops = 0, examined = 0, relaxed = 0;

  while (q.size) {
    const [c, u] = q.pop();
    pops++;
    if (done.has(u)) continue;
    done.add(u);
    order.push(u);
    parent.push(prev.has(u) ? prev.get(u) : null);

    remaining.delete(u);
    if (targets.length && remaining.size === 0) break;

    for (const e of adj.get(u) || []) {
      examined++;
      const nc = c + e[weightKey];
      if (nc < (cost.get(e.to) ?? Infinity)) {
        cost.set(e.to, nc);
        prev.set(e.to, u);
        q.push(Math.round(nc), [nc, e.to]);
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
