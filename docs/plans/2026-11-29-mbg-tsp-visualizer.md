# MBG TSP visualizer: Implementation Plan

**Spec:** docs/specs/2026-11-29-mbg-tsp-visualizer-design.md
**Goal:** Build a zero-dependency vanilla HTML, CSS, and ES6 JavaScript 2D graph visualizer and test suite comparing baseline DFS backtracking TSP against branch-and-bound pruned DFS on real SPPG Cinere 2 and school coordinates.
**Architecture:** Four pure ES6 modules separate spatial data (`data.js`), TSP solvers (`tsp.js`), 2D canvas rendering (`canvas.js`), and DOM orchestration (`app.js`), supported by a Node.js verification script (`test.mjs`) in `/home/zeority/Downloads/modulkuliah/KOMAL/Rute-MBG-Simple`. Keeping `data.js` and `tsp.js` free of DOM APIs allows the exact same code to run in both Node.js `v20.20.2` and any browser via a static HTTP server.

## Global constraints
- Standalone directory `/home/zeority/Downloads/modulkuliah/KOMAL/Rute-MBG-Simple`, leaving `/home/zeority/Downloads/modulkuliah/KOMAL/Rute-MBG` untouched.
- Zero npm dependencies, zero React, zero Vite, zero Leaflet, and zero OSM road files.
- Direct Haversine distances in meters computed from `data-10schools.json` coordinates for `N` from 4 to 11 locations (`1` SPPG plus `3` to `10` schools).
- Pure timing runs use `recordSteps: false`, while animated playback caps recorded frames at `1500` keyframes and cancels prior `requestAnimationFrame` handles on state changes.

### Task 1: Package metadata and spatial dataset module → verify: `node --check data.js && test -f package.json` exits 0

**Blocked by:** none

**Files:**
- Create: `package.json`
- Create: `data.js`

- [x] Step 1: Create `package.json` with ES module support and zero dependencies.

```json
{
  "name": "rute-mbg-simple",
  "private": true,
  "type": "module"
}
```

- [x] Step 2: Create `data.js` with SPPG Cinere 2 Depok, the 10 schools from `data-10schools.json`, Haversine distance calculation, distance matrix builder, and aspect-preserving 2D canvas projection.

```javascript
export const PLACES = [
  { id: 0, name: 'SPPG Cinere 2 Depok', short: 'SPPG', lat: -6.318258752645782, lng: 106.7975535594394 },
  { id: 1, name: 'SD Keluarga Widuri', short: 'Widuri', lat: -6.3043, lng: 106.7882 },
  { id: 2, name: 'SDN Pondok Labu 16 Pagi', short: 'PL 16', lat: -6.3045, lng: 106.7929 },
  { id: 3, name: 'SDN Pondok Labu 03', short: 'PL 03', lat: -6.3052, lng: 106.7908 },
  { id: 4, name: 'SDN Pondok Labu 02 Pagi', short: 'PL 02', lat: -6.3081, lng: 106.7955 },
  { id: 5, name: 'SD Islam Al-Izhar Pondok Labu', short: 'Al-Izhar', lat: -6.3101, lng: 106.7923 },
  { id: 6, name: 'SMP Negeri 85 Jakarta', short: 'SMPN 85', lat: -6.3126, lng: 106.7952 },
  { id: 7, name: 'SMA Negeri 34 Jakarta', short: 'SMAN 34', lat: -6.3134, lng: 106.7949 },
  { id: 8, name: 'SMK Negeri 41 Jakarta', short: 'SMKN 41', lat: -6.3138, lng: 106.8025 },
  { id: 9, name: 'SDN 12 Pondok Labu', short: 'SDN 12', lat: -6.3141, lng: 106.8047 },
  { id: 10, name: 'SD Negeri Cinere 1', short: 'Cinere 1', lat: -6.3363, lng: 106.7820 },
];

export function haversine(a, b) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function buildDistanceMatrix(places) {
  const n = places.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = haversine(places[i], places[j]);
      matrix[i][j] = d;
      matrix[j][i] = d;
    }
  }
  return matrix;
}

export function projectPoints(places, width, height, padding = 52) {
  if (!places.length) return [];
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const p of places) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const meanLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lngScale = Math.cos(meanLatRad) || 1;
  const spanX = (maxLng - minLng) * lngScale || 1e-4;
  const spanY = maxLat - minLat || 1e-4;

  const usableW = Math.max(1, width - padding * 2);
  const usableH = Math.max(1, height - padding * 2);
  const scale = Math.min(usableW / spanX, usableH / spanY);

  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;

  return places.map((p, index) => ({
    index,
    id: p.id,
    name: p.name,
    short: p.short,
    x: offsetX + (p.lng - minLng) * lngScale * scale,
    y: offsetY + (maxLat - p.lat) * scale,
  }));
}
```

- [x] Step 3: Run `node --check data.js && test -f package.json`
- [-] Step 4: Skipped git commit per user instruction (no git)

### Task 2: Pure DFS baseline and branch-and-bound TSP solver → verify: `node --check tsp.js` exits 0

**Blocked by:** Task 1

**Files:**
- Create: `tsp.js`

- [x] Step 1: Create `tsp.js` implementing `solveBaseline` and `solvePruned` using the shared recursive DFS structure and instrumentation counters.

```javascript
function routeDistance(matrix, route) {
  let total = 0;
  for (let i = 0; i < route.length - 1; i++) {
    total += matrix[route[i]][route[i + 1]];
  }
  return total;
}

function handleSmallOrEmpty(matrix, startMs, recordSteps) {
  const n = Array.isArray(matrix) ? matrix.length : 0;
  if (n === 0) {
    return {
      bestRoute: [],
      bestCost: Infinity,
      iterations: 0,
      leafEvaluations: 0,
      prunedBranches: 0,
      elapsedMs: performance.now() - startMs,
      frames: [],
    };
  }
  if (n === 1) {
    const bestRoute = [0, 0];
    return {
      bestRoute,
      bestCost: 0,
      iterations: 1,
      leafEvaluations: 1,
      prunedBranches: 0,
      elapsedMs: performance.now() - startMs,
      frames: recordSteps
        ? [{ type: 'best', path: [0], bestRoute, bestCost: 0, iterations: 1, leafEvaluations: 1, prunedBranches: 0 }]
        : [],
    };
  }
  if (n === 2) {
    const cost = matrix[0][1] + matrix[1][0];
    const valid = Number.isFinite(cost);
    const bestRoute = valid ? [0, 1, 0] : [];
    const bestCost = valid ? cost : Infinity;
    return {
      bestRoute,
      bestCost,
      iterations: 2,
      leafEvaluations: 1,
      prunedBranches: 0,
      elapsedMs: performance.now() - startMs,
      frames: recordSteps
        ? [{ type: valid ? 'best' : 'leaf', path: [0, 1], bestRoute, bestCost, iterations: 2, leafEvaluations: 1, prunedBranches: 0 }]
        : [],
    };
  }
  return null;
}

export function solveBaseline(matrix, options = {}) {
  const { recordSteps = false, maxFrames = 1500 } = options;
  const t0 = performance.now();

  const trivial = handleSmallOrEmpty(matrix, t0, recordSteps);
  if (trivial) return trivial;

  const n = matrix.length;
  let bestCost = Infinity;
  let bestRoute = [];
  let iterations = 0;
  let leafEvaluations = 0;
  const prunedBranches = 0;
  const frames = [];
  const path = [0];

  function capture(type) {
    if (!recordSteps || frames.length >= maxFrames) return;
    frames.push({
      type,
      path: path.slice(),
      bestRoute: bestRoute.slice(),
      bestCost,
      iterations,
      leafEvaluations,
      prunedBranches,
    });
  }

  function dfs(u, visitedMask, depth) {
    iterations++;

    if (depth === n) {
      leafEvaluations++;
      const candidate = [...path, 0];
      const total = routeDistance(matrix, candidate);
      if (total < bestCost) {
        bestCost = total;
        bestRoute = candidate;
        capture('best');
      } else {
        capture('leaf');
      }
      return;
    }

    for (let v = 1; v < n; v++) {
      if (visitedMask & (1 << v)) continue;
      path.push(v);
      capture('step');
      dfs(v, visitedMask | (1 << v), depth + 1);
      path.pop();
    }
  }

  dfs(0, 1, 1);

  return {
    bestRoute,
    bestCost,
    iterations,
    leafEvaluations,
    prunedBranches,
    elapsedMs: performance.now() - t0,
    frames,
  };
}

export function solvePruned(matrix, options = {}) {
  const { recordSteps = false, maxFrames = 1500 } = options;
  const t0 = performance.now();

  const trivial = handleSmallOrEmpty(matrix, t0, recordSteps);
  if (trivial) return trivial;

  const n = matrix.length;
  let bestCost = Infinity;
  let bestRoute = [];
  let iterations = 0;
  let leafEvaluations = 0;
  let prunedBranches = 0;
  const frames = [];
  const path = [0];

  // Modification 1: precompute minimum outgoing edge per node and sort candidates nearest-first
  const minOut = new Array(n).fill(Infinity);
  const neighbors = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      if (matrix[i][j] < minOut[i]) minOut[i] = matrix[i][j];
      if (j !== 0 && Number.isFinite(matrix[i][j])) neighbors[i].push(j);
    }
    neighbors[i].sort((a, b) => matrix[i][a] - matrix[i][b]);
  }

  let initialRemMin = 0;
  for (let i = 1; i < n; i++) initialRemMin += minOut[i];

  if (!Number.isFinite(initialRemMin)) {
    return {
      bestRoute: [],
      bestCost: Infinity,
      iterations: 1,
      leafEvaluations: 0,
      prunedBranches: 0,
      elapsedMs: performance.now() - t0,
      frames: [],
    };
  }

  function capture(type) {
    if (!recordSteps || frames.length >= maxFrames) return;
    frames.push({
      type,
      path: path.slice(),
      bestRoute: bestRoute.slice(),
      bestCost,
      iterations,
      leafEvaluations,
      prunedBranches,
    });
  }

  // Shared DFS structure with cumulative cost and O(1) lower-bound pruning
  function dfs(u, visitedMask, depth, cost, remMin) {
    iterations++;

    if (depth === n) {
      leafEvaluations++;
      // Modification 2: O(1) tour closure using accumulated cost instead of scanning path
      const total = cost + matrix[u][0];
      if (total < bestCost) {
        bestCost = total;
        bestRoute = [...path, 0];
        capture('best');
      } else {
        capture('leaf');
      }
      return;
    }

    const afterLeaveMin = u === 0 ? remMin : remMin - minOut[u];

    for (const v of neighbors[u]) {
      if (visitedMask & (1 << v)) continue;
      const nextCost = cost + matrix[u][v];
      // Modification 3: prune branch when accumulated cost plus admissible lower bound cannot beat bestCost
      if (nextCost + afterLeaveMin >= bestCost) {
        prunedBranches++;
        capture('prune');
        continue;
      }
      path.push(v);
      capture('step');
      dfs(v, visitedMask | (1 << v), depth + 1, nextCost, afterLeaveMin);
      path.pop();
    }
  }

  dfs(0, 1, 1, 0, initialRemMin);

  return {
    bestRoute,
    bestCost,
    iterations,
    leafEvaluations,
    prunedBranches,
    elapsedMs: performance.now() - t0,
    frames,
  };
}
```

- [x] Step 2: Run `node --check tsp.js`
- [-] Step 3: Skipped git commit per user instruction (no git)

### Task 3: Automated Node.js test suite → verify: `node test.mjs` exits 0

**Blocked by:** Task 1, Task 2

**Files:**
- Create: `test.mjs`

- [x] Step 1: Create `test.mjs` asserting optimal cost parity, exact factorial leaf counts on baseline, strict iteration reduction on pruned DFS, boundary inputs, and animation frame capping.

```javascript
import assert from 'node:assert/strict';
import { PLACES, buildDistanceMatrix, projectPoints } from './data.js';
import { solveBaseline, solvePruned } from './tsp.js';

function factorial(k) {
  let r = 1;
  for (let i = 2; i <= k; i++) r *= i;
  return r;
}

const projected = projectPoints(PLACES, 720, 500);
assert.equal(projected.length, PLACES.length);
for (const pt of projected) {
  assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), 'Projected point must be finite');
}

for (let n = 4; n <= 11; n++) {
  const places = PLACES.slice(0, n);
  const matrix = buildDistanceMatrix(places);
  const base = solveBaseline(matrix);
  const pruned = solvePruned(matrix);

  assert.equal(base.bestRoute.length, n + 1, `N=${n}: baseline route length`);
  assert.equal(pruned.bestRoute.length, n + 1, `N=${n}: pruned route length`);
  assert.equal(base.bestRoute[0], 0, `N=${n}: baseline starts at depot`);
  assert.equal(base.bestRoute[n], 0, `N=${n}: baseline ends at depot`);
  assert.equal(pruned.bestRoute[0], 0, `N=${n}: pruned starts at depot`);
  assert.equal(pruned.bestRoute[n], 0, `N=${n}: pruned ends at depot`);

  const diff = Math.abs(base.bestCost - pruned.bestCost);
  assert.ok(diff < 1e-6, `N=${n}: cost mismatch ${diff}`);

  assert.equal(base.leafEvaluations, factorial(n - 1), `N=${n}: exact baseline leaves`);
  assert.equal(base.prunedBranches, 0, `N=${n}: baseline never prunes`);

  if (n >= 5) {
    assert.ok(pruned.iterations < base.iterations, `N=${n}: pruned must cut iterations`);
  }
  if (n >= 9) {
    assert.ok(pruned.iterations < base.iterations * 0.1, `N=${n}: expected >90% iteration reduction`);
  }

  const pct = ((1 - pruned.iterations / base.iterations) * 100).toFixed(2);
  console.log(
    `N=${n}: base=${base.iterations} iter (${base.elapsedMs.toFixed(2)} ms) | pruned=${pruned.iterations} iter (${pruned.elapsedMs.toFixed(2)} ms) | reduction=${pct}% | cost=${(pruned.bestCost / 1000).toFixed(3)} km`
  );
}

// Boundary: N = 1
const one = solveBaseline([[0]]);
const oneP = solvePruned([[0]]);
assert.deepEqual(one.bestRoute, [0, 0]);
assert.equal(one.bestCost, 0);
assert.deepEqual(oneP.bestRoute, [0, 0]);
assert.equal(oneP.bestCost, 0);

// Boundary: N = 2
const twoMatrix = [
  [0, 120],
  [120, 0],
];
assert.deepEqual(solveBaseline(twoMatrix).bestRoute, [0, 1, 0]);
assert.equal(solveBaseline(twoMatrix).bestCost, 240);
assert.deepEqual(solvePruned(twoMatrix).bestRoute, [0, 1, 0]);
assert.equal(solvePruned(twoMatrix).bestCost, 240);

// Boundary: disconnected node (Infinity edges)
const discMatrix = [
  [0, 100, 200, Infinity],
  [100, 0, 150, Infinity],
  [200, 150, 0, Infinity],
  [Infinity, Infinity, Infinity, 0],
];
const discBase = solveBaseline(discMatrix);
const discPruned = solvePruned(discMatrix);
assert.equal(discBase.bestCost, Infinity);
assert.deepEqual(discBase.bestRoute, []);
assert.equal(discPruned.bestCost, Infinity);
assert.deepEqual(discPruned.bestRoute, []);

// Animation frame cap
const capped = solveBaseline(buildDistanceMatrix(PLACES.slice(0, 6)), {
  recordSteps: true,
  maxFrames: 50,
});
assert.ok(capped.frames.length <= 50, 'Frame cap must hold');

console.log('ALL TESTS PASSED');
```

- [x] Step 2: Run `node test.mjs`
- [-] Step 3: Skipped git commit per user instruction (no git)

### Task 4: 2D HTML5 Canvas renderer → verify: `node --check canvas.js` exits 0

**Blocked by:** Task 1

**Files:**
- Create: `canvas.js`

- [x] Step 1: Create `canvas.js` exporting `drawGraph(canvas, points, matrix, state)` with HiDPI scaling, faint complete-graph background edges, active DFS exploration path, optimal route highlighting with leg distances, and depot/school markers.

```javascript
export function drawGraph(canvas, points, matrix, state = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 720;
  const height = canvas.clientHeight || 520;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  if (!points.length) return;

  const { activePath = [], bestRoute = [], modeLabel = '' } = state;

  // Background complete graph edges
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      ctx.beginPath();
      ctx.moveTo(points[i].x, points[i].y);
      ctx.lineTo(points[j].x, points[j].y);
      ctx.stroke();
    }
  }

  // Optimal route lines and leg distance labels
  if (bestRoute.length >= 2) {
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(points[bestRoute[0]].x, points[bestRoute[0]].y);
    for (let k = 1; k < bestRoute.length; k++) {
      ctx.lineTo(points[bestRoute[k]].x, points[bestRoute[k]].y);
    }
    ctx.stroke();

    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < bestRoute.length - 1; k++) {
      const a = points[bestRoute[k]];
      const b = points[bestRoute[k + 1]];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dist = matrix[bestRoute[k]][bestRoute[k + 1]];
      const label = dist >= 1000 ? `${(dist / 1000).toFixed(2)}km` : `${Math.round(dist)}m`;
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(mx - tw / 2, my - 9, tw, 18);
      ctx.fillStyle = '#6ee7b7';
      ctx.fillText(label, mx, my);
    }
  }

  // Active DFS branch being explored
  if (activePath.length >= 2) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(points[activePath[0]].x, points[activePath[0]].y);
    for (let k = 1; k < activePath.length; k++) {
      ctx.lineTo(points[activePath[k]].x, points[activePath[k]].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Nodes (0 = SPPG depot square, 1..N-1 = school circles)
  for (const p of points) {
    const isDepot = p.index === 0;
    const isActiveEnd = activePath.length && activePath[activePath.length - 1] === p.index;

    ctx.beginPath();
    if (isDepot) {
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2.5;
      ctx.fillRect(p.x - 14, p.y - 14, 28, 28);
      ctx.strokeRect(p.x - 14, p.y - 14, 28, 28);
    } else {
      ctx.fillStyle = isActiveEnd ? '#0284c7' : '#1e293b';
      ctx.strokeStyle = isActiveEnd ? '#7dd3fc' : '#94a3b8';
      ctx.lineWidth = 2;
      ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = isDepot ? '#0f172a' : '#f8fafc';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isDepot ? 'S0' : String(p.index), p.x, p.y + 0.5);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(p.short, p.x, p.y + 22);
  }

  if (modeLabel) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
    ctx.fillRect(12, 12, 230, 26);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(modeLabel, 20, 25);
  }
}
```

- [x] Step 2: Run `node --check canvas.js`
- [-] Step 3: Skipped git commit per user instruction (no git)

### Task 5: Minimal UI, side-by-side code diff, and animation controller → verify: `node --check app.js && python3 -m http.server 4173 --bind 127.0.0.1 >/dev/null 2>&1 & SERVER_PID=$!; trap 'kill $SERVER_PID 2>/dev/null || true' EXIT; sleep 1; curl -sf http://127.0.0.1:4173/index.html >/dev/null && curl -sf http://127.0.0.1:4173/app.js >/dev/null` exits 0

**Blocked by:** Task 1, Task 2, Task 4

**Files:**
- Create: `index.html`
- Create: `style.css`
- Create: `app.js`

- [x] Step 1: Create `index.html` with the two-column layout: 2D canvas view and legend on the left, controls (`N = 4..11` slider, playback toggle, action buttons), comparison metrics table, algorithm complexity explanation, and side-by-side code diff on the right.

```html
<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Rute MBG: DFS Backtracking vs Branch-and-Bound TSP</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <header class="topbar">
    <div>
      <h1>Optimasi Rute MBG (Single Algorithm Upgrade)</h1>
      <p>DFS Backtracking TSP vs DFS Backtracking + Branch-and-Bound Pruning pada SPPG Cinere 2 Depok</p>
    </div>
    <div class="controls">
      <label class="control-item">
        <span>Lokasi (N = <strong id="nValue">6</strong>)</span>
        <input id="nSlider" type="range" min="4" max="11" value="6" />
        <small id="nDesc">1 SPPG + 5 sekolah</small>
      </label>
      <label class="control-item">
        <span>Mode Eksekusi</span>
        <select id="playMode">
          <option value="instant">Instant (Komputasi Murni)</option>
          <option value="animate">Animated (Visualisasi Langkah)</option>
        </select>
      </label>
      <div class="btn-group">
        <button id="btnBaseline" type="button">Run Baseline</button>
        <button id="btnUpgraded" type="button">Run Upgraded</button>
        <button id="btnCompare" type="button" class="primary">Compare Both</button>
      </div>
    </div>
  </header>

  <main class="layout">
    <section class="card canvas-panel">
      <div class="panel-head">
        <h2>Graf 2D SPPG &amp; Sekolah (Jarak Haversine)</h2>
        <div class="legend">
          <span><i class="dot depot"></i> SPPG (0)</span>
          <span><i class="dot school"></i> Sekolah</span>
          <span><i class="line active"></i> Cabang DFS</span>
          <span><i class="line best"></i> Rute Optimal</span>
        </div>
      </div>
      <div class="canvas-wrap">
        <canvas id="graphCanvas"></canvas>
      </div>
      <div id="routeSummary" class="route-summary">Klik Compare Both untuk menghitung rute dan membandingkan iterasi.</div>
    </section>

    <section class="side-panel">
      <div class="card">
        <h2>Perbandingan Metrik &amp; Kompleksitas Waktu</h2>
        <table>
          <thead>
            <tr>
              <th>Metrik</th>
              <th>Baseline (DFS)</th>
              <th>Upgraded (DFS + Pruning)</th>
              <th>Selisih</th>
            </tr>
          </thead>
          <tbody id="metricsBody">
            <tr><td colspan="4" class="muted">Belum dijalankan</td></tr>
          </tbody>
        </table>
      </div>

      <div class="card">
        <h2>Penjelasan Modifikasi (Tetap 1 Algoritma)</h2>
        <div class="explain-grid">
          <div class="explain-box">
            <h3>Algoritma Awal (Baseline)</h3>
            <p>DFS Backtracking rekursif yang mencoba seluruh permutasi <code>(N-1)!</code> sekolah secara berurutan dan baru menjumlahkan biaya di daun rekursi. Kompleksitas waktu: <code>O((N-1)! * N)</code>.</p>
          </div>
          <div class="explain-box">
            <h3>Algoritma Diperbarui (Upgraded)</h3>
            <p>Kerangka DFS rekursif yang sama persis, ditambah 3 modifikasi kecil di dalamnya agar cabang mati dipangkas lebih awal tanpa mengganti algoritma. Kompleksitas kasus terburuk tetap <code>O((N-1)!)</code>, tetapi jumlah iterasi rata-rata turun di atas 90% pada <code>N &gt;= 9</code>.</p>
          </div>
        </div>
        <ul class="changes-list">
          <li><strong>Modifikasi 1 (Sortir Tetangga Terdekat):</strong> Mengurutkan kandidat sekolah berdasarkan jarak terdekat sebelum rekursi agar batas awal <code>bestCost</code> langsung ketat pada rute pertama.</li>
          <li><strong>Modifikasi 2 (Akumulasi Biaya Inkremental):</strong> Meneruskan <code>cost + matrix[u][v]</code> di tiap langkah sehingga pengecekan daun berjalan <code>O(1)</code> tanpa menjumlah ulang seluruh rute.</li>
          <li><strong>Modifikasi 3 (Pangkas Lower Bound O(1)):</strong> Melewati cabang jika <code>nextCost + afterLeaveMin &gt;= bestCost</code> karena batas bawah sisa jarak tidak mungkin mengalahkan rute terbaik.</li>
        </ul>
      </div>

      <div class="card">
        <h2>Perbandingan Kode Inti (Side-by-Side Diff)</h2>
        <div class="diff-grid">
          <div class="code-col">
            <div class="code-title">Baseline: <code>solveBaseline()</code></div>
<pre><code>function dfs(u, visitedMask, depth) {
  iterations++
  if (depth === n) {
    leafEvaluations++
    const candidate = [...path, 0]
    const total = routeDistance(matrix, candidate)
    if (total &lt; bestCost) {
      bestCost = total
      bestRoute = candidate
    }
    return
  }
  for (let v = 1; v &lt; n; v++) {
    if (visitedMask &amp; (1 &lt;&lt; v)) continue
    path.push(v)
    dfs(v, visitedMask | (1 &lt;&lt; v), depth + 1)
    path.pop()
  }
}</code></pre>
          </div>
          <div class="code-col">
            <div class="code-title">Upgraded: <code>solvePruned()</code></div>
<pre><code>function dfs(u, visitedMask, depth, <mark>cost, remMin</mark>) {
  iterations++
  if (depth === n) {
    leafEvaluations++
    <mark>const total = cost + matrix[u][0]</mark>
    if (total &lt; bestCost) {
      bestCost = total
      bestRoute = [...path, 0]
    }
    return
  }
  <mark>const afterLeaveMin = u === 0 ? remMin : remMin - minOut[u]</mark>
  for (const v of <mark>neighbors[u]</mark>) {
    if (visitedMask &amp; (1 &lt;&lt; v)) continue
    <mark>const nextCost = cost + matrix[u][v]</mark>
    <mark>if (nextCost + afterLeaveMin &gt;= bestCost) {</mark>
      <mark>prunedBranches++; continue</mark>
    <mark>}</mark>
    path.push(v)
    dfs(v, visitedMask | (1 &lt;&lt; v), depth + 1, <mark>nextCost, afterLeaveMin</mark>)
    path.pop()
  }
}</code></pre>
          </div>
        </div>
      </div>
    </section>
  </main>

  <script type="module" src="app.js"></script>
</body>
</html>
```

- [x] Step 2: Create `style.css` styling the dark slate dashboard, responsive two-column grid, buttons, tables, and `<mark>` diff highlights.

```css
:root {
  color-scheme: dark;
  --bg: #020617;
  --card: #0f172a;
  --border: #1e293b;
  --text: #f1f5f9;
  --muted: #94a3b8;
  --accent: #38bdf8;
  --green: #10b981;
  --amber: #f59e0b;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.45;
}

.topbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 14px 20px;
  background: var(--card);
  border-bottom: 1px solid var(--border);
}

.topbar h1 {
  margin: 0;
  font-size: 18px;
}

.topbar p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.control-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}

.control-item small {
  color: var(--muted);
  font-size: 11px;
}

select,
button {
  background: #1e293b;
  color: var(--text);
  border: 1px solid #334155;
  border-radius: 6px;
  padding: 7px 12px;
  font-size: 13px;
  cursor: pointer;
}

button:hover {
  border-color: var(--accent);
}

button.primary {
  background: #0284c7;
  border-color: #0284c7;
  font-weight: 600;
}

.btn-group {
  display: flex;
  gap: 8px;
}

.layout {
  display: grid;
  grid-template-columns: minmax(340px, 1fr) minmax(380px, 1.1fr);
  gap: 16px;
  padding: 16px 20px;
  align-items: start;
}

.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px;
}

.card h2 {
  margin: 0 0 10px;
  font-size: 15px;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.panel-head h2 {
  margin: 0;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--muted);
}

.legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dot {
  display: inline-block;
  width: 10px;
  height: 10px;
}

.dot.depot {
  background: var(--amber);
}

.dot.school {
  background: #1e293b;
  border: 2px solid var(--muted);
  border-radius: 50%;
}

.line {
  display: inline-block;
  width: 14px;
  height: 3px;
}

.line.active {
  background: var(--accent);
}

.line.best {
  background: var(--green);
}

.canvas-wrap {
  width: 100%;
  height: 500px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

#graphCanvas {
  width: 100%;
  height: 100%;
  display: block;
}

.route-summary {
  margin-top: 10px;
  font-size: 13px;
  color: #cbd5e1;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.side-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

th,
td {
  text-align: left;
  padding: 7px 8px;
  border-bottom: 1px solid var(--border);
}

th {
  color: var(--muted);
  font-weight: 600;
  font-size: 12px;
}

.num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.good {
  color: #34d399;
  font-weight: 600;
}

.muted {
  color: var(--muted);
}

.explain-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 10px;
}

.explain-box {
  background: #020617;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 10px;
}

.explain-box h3 {
  margin: 0 0 4px;
  font-size: 13px;
  color: var(--accent);
}

.explain-box p {
  margin: 0;
  font-size: 12px;
  color: #cbd5e1;
}

.changes-list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: #cbd5e1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.diff-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.code-col {
  background: #020617;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}

.code-title {
  padding: 6px 10px;
  font-size: 12px;
  background: #1e293b;
  border-bottom: 1px solid var(--border);
}

pre {
  margin: 0;
  padding: 10px;
  overflow-x: auto;
  font-size: 11px;
  line-height: 1.45;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

mark {
  background: rgba(16, 185, 129, 0.25);
  color: #6ee7b7;
  padding: 0 2px;
  border-radius: 2px;
}

@media (max-width: 1024px) {
  .layout,
  .explain-grid,
  .diff-grid {
    grid-template-columns: 1fr;
  }
}
```

- [x] Step 3: Create `app.js` connecting UI controls, pure timing execution, bounded 1,500-keyframe playback with `requestAnimationFrame` cancellation, canvas drawing, and live metrics table rendering.

```javascript
import { PLACES, buildDistanceMatrix, projectPoints } from './data.js';
import { solveBaseline, solvePruned } from './tsp.js';
import { drawGraph } from './canvas.js';

const nSlider = document.getElementById('nSlider');
const nValue = document.getElementById('nValue');
const nDesc = document.getElementById('nDesc');
const playMode = document.getElementById('playMode');
const btnBaseline = document.getElementById('btnBaseline');
const btnUpgraded = document.getElementById('btnUpgraded');
const btnCompare = document.getElementById('btnCompare');
const canvas = document.getElementById('graphCanvas');
const metricsBody = document.getElementById('metricsBody');
const routeSummary = document.getElementById('routeSummary');

let animHandle = null;
let lastBase = null;
let lastPruned = null;

function cancelAnimation() {
  if (animHandle !== null) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
}

function getScenario() {
  const n = Number(nSlider.value);
  const places = PLACES.slice(0, n);
  const matrix = buildDistanceMatrix(places);
  const width = canvas.clientWidth || 720;
  const height = canvas.clientHeight || 500;
  const points = projectPoints(places, width, height);
  return { n, places, matrix, points };
}

function fmtNum(v) {
  return Number.isFinite(v) ? v.toLocaleString('id-ID') : '-';
}

function fmtDist(m) {
  if (!Number.isFinite(m)) return '-';
  return `${(m / 1000).toFixed(3)} km (${Math.round(m)} m)`;
}

function renderMetrics() {
  const b = lastBase;
  const p = lastPruned;
  if (!b && !p) {
    metricsBody.innerHTML = '<tr><td colspan="4" class="muted">Belum dijalankan</td></tr>';
    return;
  }

  const iterDiff = b && p && b.iterations > 0
    ? `${((1 - p.iterations / b.iterations) * 100).toFixed(2)}% lebih sedikit`
    : '-';
  const timeDiff = b && p && p.elapsedMs > 0
    ? `${(b.elapsedMs / p.elapsedMs).toFixed(1)}x lebih cepat`
    : '-';

  const rows = [
    ['Iterasi Rekursif (DFS Calls)', b ? fmtNum(b.iterations) : '-', p ? fmtNum(p.iterations) : '-', iterDiff],
    ['Evaluasi Daun (Leaf Tours)', b ? fmtNum(b.leafEvaluations) : '-', p ? fmtNum(p.leafEvaluations) : '-', b && p ? `${((1 - p.leafEvaluations / b.leafEvaluations) * 100).toFixed(2)}% dipangkas` : '-'],
    ['Cabang Dipangkas (Pruned)', b ? fmtNum(b.prunedBranches) : '-', p ? fmtNum(p.prunedBranches) : '-', p ? 'Aktif via Lower Bound' : '-'],
    ['Waktu Komputasi Murni', b ? `${b.elapsedMs.toFixed(3)} ms` : '-', p ? `${p.elapsedMs.toFixed(3)} ms` : '-', timeDiff],
    ['Total Jarak Rute Optimal', b ? fmtDist(b.bestCost) : '-', p ? fmtDist(p.bestCost) : '-', b && p && Math.abs(b.bestCost - p.bestCost) < 1e-6 ? '100% Sama (Optimal)' : '-'],
    ['Kompleksitas Waktu', 'O((N-1)! * N)', 'O((N-1)!) terburuk, pruned rata-rata', 'Turun eksponensial'],
  ];

  metricsBody.innerHTML = rows
    .map(
      ([label, bv, pv, diff]) => `
      <tr>
        <td>${label}</td>
        <td class="num">${bv}</td>
        <td class="num">${pv}</td>
        <td class="num good">${diff}</td>
      </tr>`
    )
    .join('');
}

function playFrames(points, matrix, frames, finalResult, modeLabel) {
  cancelAnimation();
  if (!frames.length) {
    drawGraph(canvas, points, matrix, {
      bestRoute: finalResult.bestRoute,
      modeLabel,
    });
    return;
  }

  let idx = 0;
  function tick() {
    const f = frames[idx];
    drawGraph(canvas, points, matrix, {
      activePath: f.path,
      bestRoute: f.bestRoute,
      modeLabel: `${modeLabel} | step ${idx + 1}/${frames.length}`,
    });
    idx++;
    if (idx < frames.length) {
      animHandle = requestAnimationFrame(tick);
    } else {
      animHandle = null;
      drawGraph(canvas, points, matrix, {
        bestRoute: finalResult.bestRoute,
        modeLabel,
      });
    }
  }
  animHandle = requestAnimationFrame(tick);
}

function runSolver(which) {
  cancelAnimation();
  const { n, places, matrix, points } = getScenario();
  const animate = playMode.value === 'animate';

  if (which === 'baseline' || which === 'both') {
    lastBase = solveBaseline(matrix, { recordSteps: false });
  }
  if (which === 'upgraded' || which === 'both') {
    lastPruned = solvePruned(matrix, { recordSteps: false });
  }

  renderMetrics();

  const shown = which === 'baseline' ? lastBase : lastPruned;
  const label = which === 'baseline' ? `Baseline DFS (N=${n})` : `Upgraded DFS + Pruning (N=${n})`;
  const routeNames = shown.bestRoute.map(idx => `${idx} (${places[idx].short})`).join(' -> ');
  routeSummary.textContent = `Rute Optimal: ${routeNames} | Total: ${fmtDist(shown.bestCost)}`;

  if (animate) {
    const trace = which === 'baseline'
      ? solveBaseline(matrix, { recordSteps: true, maxFrames: 1500 })
      : solvePruned(matrix, { recordSteps: true, maxFrames: 1500 });
    playFrames(points, matrix, trace.frames, shown, label);
  } else {
    drawGraph(canvas, points, matrix, {
      bestRoute: shown.bestRoute,
      modeLabel: label,
    });
  }
}

function updateScenarioView() {
  cancelAnimation();
  const { n, points, matrix } = getScenario();
  nValue.textContent = String(n);
  nDesc.textContent = `1 SPPG + ${n - 1} sekolah`;
  lastBase = null;
  lastPruned = null;
  renderMetrics();
  routeSummary.textContent = `Siap menguji N=${n} lokasi. Klik Compare Both untuk mulai.`;
  drawGraph(canvas, points, matrix, { modeLabel: `Preview Graf (N=${n})` });
}

nSlider.addEventListener('input', updateScenarioView);
btnBaseline.addEventListener('click', () => runSolver('baseline'));
btnUpgraded.addEventListener('click', () => runSolver('upgraded'));
btnCompare.addEventListener('click', () => runSolver('both'));
window.addEventListener('resize', () => {
  const { points, matrix } = getScenario();
  const active = lastPruned || lastBase;
  drawGraph(canvas, points, matrix, { bestRoute: active ? active.bestRoute : [] });
});

updateScenarioView();
```

- [x] Step 4: Run `node --check app.js && python3 -m http.server 4173 --bind 127.0.0.1 >/dev/null 2>&1 & SERVER_PID=$!; trap 'kill $SERVER_PID 2>/dev/null || true' EXIT; sleep 1; curl -sf http://127.0.0.1:4173/index.html >/dev/null && curl -sf http://127.0.0.1:4173/app.js >/dev/null`
- [-] Step 5: Skipped git commit per user instruction (no git)

### Task 6: Add dynamic remaining-set depot-return slack to lower bound → verify: `node test.mjs` exits 0

**Blocked by:** Task 2, Task 5

**Files:**
- Modify: `tsp.js:140-213`
- Modify: `index.html:729-735`

- [x] Step 1: In `tsp.js`, precompute `depotSlack[i] = matrix[i][0] - minOut[i]`, add `minDepotSlack(visitedMask)`, and test `nextCost + afterLeaveMin + minSlack >= bestCost` inside `dfs`.
- [x] Step 2: Update the mirrored `solvePruned()` diff snippet in `index.html:729-735` to include `minSlack = minDepotSlack(visitedMask)`.
- [x] Step 3: Run `node --check tsp.js && node test.mjs`
