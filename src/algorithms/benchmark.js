// ============================================================
// Automated Benchmark Runner (Dijkstra MinHeap vs Dial's Bucket Queue)
// Menjalankan kedua algoritma sejumlah RUNS kali secara asinkron,
// mengukur waktu komputasi murni (tanpa rendering peta / animasi),
// lalu menghitung statistik.
// ============================================================

import { dijkstraTrace } from './dijkstra.js';
import { dijkstraDialTrace } from './dijkstraDial.js';
import { applyBlockages } from './blockage.js';

const WARMUP = 2; // run pemanasan JIT (tidak dihitung ke statistik)

function tick() {
  return new Promise(r => setTimeout(r, 0));
}

function stats(arr) {
  const n = arr.length;
  const sorted = [...arr].sort((a, b) => a - b);
  const mean = arr.reduce((s, x) => s + x, 0) / n;
  const variance = arr.reduce((s, x) => s + (x - mean) ** 2, 0) / n;
  return {
    mean,
    min: sorted[0],
    max: sorted[n - 1],
    median: n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2,
    stddev: Math.sqrt(variance),
    runs: arr,
  };
}

function runGreedyDijkstra(adj, places, nodes, traceFn) {
  const unvisited = new Set(places.map((_, i) => i).slice(1));
  let cur = 0;
  let cost = 0;
  const t0 = performance.now();

  while (unvisited.size > 0) {
    const targetIdxs = [...unvisited];
    const targetNodes = targetIdxs.map(i => nodes[i]);
    const res = traceFn(adj, nodes[cur], targetNodes, 'dist');
    let bestK = -1;
    let bestCost = Infinity;
    for (let k = 0; k < targetIdxs.length; k++) {
      const r = res.results[k];
      if (r.found && r.cost < bestCost) {
        bestCost = r.cost;
        bestK = k;
      }
    }
    if (bestK === -1) break;
    cur = targetIdxs[bestK];
    unvisited.delete(cur);
    cost += bestCost;
  }

  if (cur !== 0) {
    const ret = traceFn(adj, nodes[cur], [nodes[0]], 'dist');
    if (ret.results[0]?.found) cost += ret.results[0].cost;
  }

  return { total: performance.now() - t0, cost };
}

export async function runBenchmark(base, blockages, runs = 20, onProgress = () => {}) {
  const { g, places, nodes } = base;
  const adj = applyBlockages(g.adj, g.coords, blockages);
  const n = nodes.length;

  const runBaseline = () => runGreedyDijkstra(adj, places, nodes, dijkstraTrace);
  const runPeningkatan = () => runGreedyDijkstra(adj, places, nodes, dijkstraDialTrace);

  // 1. Warm-up JIT (tidak dihitung)
  onProgress({ phase: 'warmup', done: 0, total: WARMUP });
  for (let i = 0; i < WARMUP; i++) {
    runBaseline();
    runPeningkatan();
    await tick();
    onProgress({ phase: 'warmup', done: i + 1, total: WARMUP });
  }

  // 2. Baseline: 20 run
  const baselineRuns = [];
  onProgress({ phase: 'baseline', done: 0, total: runs });
  for (let i = 0; i < runs; i++) {
    baselineRuns.push(runBaseline().total);
    await tick();
    onProgress({ phase: 'baseline', done: i + 1, total: runs });
  }

  // 3. Peningkatan: 20 run
  const peningkatanRuns = [];
  onProgress({ phase: 'peningkatan', done: 0, total: runs });
  for (let i = 0; i < runs; i++) {
    peningkatanRuns.push(runPeningkatan().total);
    await tick();
    onProgress({ phase: 'peningkatan', done: i + 1, total: runs });
  }

  const baselineStat = stats(baselineRuns);
  const peningkatanStat = stats(peningkatanRuns);

  return {
    runs,
    n,
    baseline: { total: baselineStat },
    peningkatan: { total: peningkatanStat },
    speedup: baselineStat.mean / peningkatanStat.mean,
  };
}

function f(ms) { return ms.toFixed(3); }
function pct(a, b) { return b > 0 ? ((1 - a / b) * 100).toFixed(1) + '%' : '-'; }

export function toMarkdownTable(result) {
  const { baseline: B, peningkatan: P, runs, n, speedup } = result;
  const lines = [
    `## Hasil Benchmark Dijkstra Rute MBG`,
    ``,
    `**Lokasi (N):** ${n} · **Jumlah Run:** ${runs}x (+ ${WARMUP}x warm-up JIT, tidak dihitung)`,
    ``,
    `### Total Waktu Eksekusi (Baseline MinHeap vs Dial's Bucket Queue)`,
    ``,
    `| Metrik | Baseline (MinHeap) | Peningkatan (Dial) | Penurunan |`,
    `|--------|--------------------|--------------------|-----------|`,
    `| Mean   | ${f(B.total.mean)} ms | ${f(P.total.mean)} ms | ${pct(P.total.mean, B.total.mean)} |`,
    `| Median | ${f(B.total.median)} ms | ${f(P.total.median)} ms | ${pct(P.total.median, B.total.median)} |`,
    `| Min    | ${f(B.total.min)} ms | ${f(P.total.min)} ms | ${pct(P.total.min, B.total.min)} |`,
    `| Max    | ${f(B.total.max)} ms | ${f(P.total.max)} ms | ${pct(P.total.max, B.total.max)} |`,
    `| Std Dev | ${f(B.total.stddev)} ms | ${f(P.total.stddev)} ms | - |`,
    ``,
    `**Faktor Percepatan (Speedup):** ${speedup.toFixed(2)}× lebih cepat`,
    ``,
    `### Log Per-Run (Total ms)`,
    ``,
    `| Run | Baseline | Peningkatan |`,
    `|-----|----------|-------------|`,
    ...Array.from({ length: runs }, (_, i) =>
      `| ${i + 1} | ${f(B.total.runs[i])} | ${f(P.total.runs[i])} |`
    ),
  ];
  return lines.join('\n');
}

export function toCsv(result) {
  const { baseline: B, peningkatan: P, runs } = result;
  const rows = [
    'run,baseline_total_ms,peningkatan_total_ms',
    ...Array.from({ length: runs }, (_, i) =>
      [i + 1, f(B.total.runs[i]), f(P.total.runs[i])].join(',')
    ),
    '',
    'metric,baseline_mean,baseline_median,baseline_min,baseline_max,baseline_stddev,peningkatan_mean,peningkatan_median,peningkatan_min,peningkatan_max,peningkatan_stddev',
    [
      'total_ms',
      f(B.total.mean), f(B.total.median), f(B.total.min), f(B.total.max), f(B.total.stddev),
      f(P.total.mean), f(P.total.median), f(P.total.min), f(P.total.max), f(P.total.stddev),
    ].join(','),
  ];
  return rows.join('\n');
}
