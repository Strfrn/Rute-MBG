import assert from 'node:assert/strict';
import { PLACES, buildDistanceMatrix, projectPoints, haversine } from './data.js';
import { solveDfsAwal, solveDfsUbahan } from './tsp.js';
import { snapRoadBarrier, computeBlockedRoadGraph, findDetourPath } from './roadRouter.js';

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
  const awal = solveDfsAwal(matrix);
  const ubahan = solveDfsUbahan(matrix);

  assert.equal(awal.bestRoute.length, n + 1, `N=${n}: dfs awal route length`);
  assert.equal(ubahan.bestRoute.length, n + 1, `N=${n}: dfs ubahan route length`);
  assert.equal(awal.bestRoute[0], 0, `N=${n}: dfs awal starts at depot`);
  assert.equal(awal.bestRoute[n], 0, `N=${n}: dfs awal ends at depot`);
  assert.equal(ubahan.bestRoute[0], 0, `N=${n}: dfs ubahan starts at depot`);
  assert.equal(ubahan.bestRoute[n], 0, `N=${n}: dfs ubahan ends at depot`);

  const diff = Math.abs(awal.bestCost - ubahan.bestCost);
  assert.ok(diff < 1e-6, `N=${n}: cost mismatch ${diff}`);

  assert.equal(awal.leafEvaluations, factorial(n - 1), `N=${n}: exact dfs awal leaves`);
  assert.equal(awal.skippedBranches, 0, `N=${n}: dfs awal never skips`);

  if (n >= 5) {
    assert.ok(ubahan.iterations < awal.iterations, `N=${n}: dfs ubahan must cut iterations`);
  }
  if (n >= 9) {
    assert.ok(ubahan.iterations < awal.iterations * 0.1, `N=${n}: expected >90% iteration reduction`);
  }

  const pct = ((1 - ubahan.iterations / awal.iterations) * 100).toFixed(2);
  console.log(
    `N=${n}: awal=${awal.iterations} iter (${awal.elapsedMs.toFixed(2)} ms) | ubahan=${ubahan.iterations} iter (${ubahan.elapsedMs.toFixed(2)} ms) | reduction=${pct}% | cost=${(ubahan.bestCost / 1000).toFixed(3)} km`
  );
}

// Boundary: N = 1
const one = solveDfsAwal([[0]]);
const oneP = solveDfsUbahan([[0]]);
assert.deepEqual(one.bestRoute, [0, 0]);
assert.equal(one.bestCost, 0);
assert.deepEqual(oneP.bestRoute, [0, 0]);
assert.equal(oneP.bestCost, 0);

// Boundary: N = 2
const twoMatrix = [
  [0, 120],
  [120, 0],
];
assert.deepEqual(solveDfsAwal(twoMatrix).bestRoute, [0, 1, 0]);
assert.equal(solveDfsAwal(twoMatrix).bestCost, 240);
assert.deepEqual(solveDfsUbahan(twoMatrix).bestRoute, [0, 1, 0]);
assert.equal(solveDfsUbahan(twoMatrix).bestCost, 240);

// Boundary: disconnected node (Infinity edges)
const discMatrix = [
  [0, 100, 200, Infinity],
  [100, 0, 150, Infinity],
  [200, 150, 0, Infinity],
  [Infinity, Infinity, Infinity, 0],
];
const discAwal = solveDfsAwal(discMatrix);
const discUbahan = solveDfsUbahan(discMatrix);
assert.equal(discAwal.bestCost, Infinity);
assert.deepEqual(discAwal.bestRoute, []);
assert.equal(discUbahan.bestCost, Infinity);
assert.deepEqual(discUbahan.bestRoute, []);

// Blockade constraint: blocking edge (0,5) forces detour with parity
const blockedMatrix = buildDistanceMatrix(PLACES.slice(0, 6));
blockedMatrix[0][5] = Infinity;
blockedMatrix[5][0] = Infinity;
const blkAwal = solveDfsAwal(blockedMatrix);
const blkUbahan = solveDfsUbahan(blockedMatrix);
assert.ok(Math.abs(blkAwal.bestCost - blkUbahan.bestCost) < 1e-6, 'Blockade route cost parity');
for (let k = 0; k < blkUbahan.bestRoute.length - 1; k++) {
  const a = blkUbahan.bestRoute[k];
  const b = blkUbahan.bestRoute[k + 1];
  assert.ok(!(a === 0 && b === 5) && !(a === 5 && b === 0), 'Blocked edge must not appear');
}

// Animation frame cap
const capped = solveDfsAwal(buildDistanceMatrix(PLACES.slice(0, 6)), {
  recordSteps: true,
  maxFrames: 50,
});
assert.ok(capped.frames.length <= 50, 'Frame cap must hold');

// Road blockade detour: blocking a street point must snap and never pass through barrier
const barrier = await snapRoadBarrier(-6.3145, 106.79555, 45);
assert.ok(barrier && barrier.dist < 10, 'Road barrier must snap cleanly to street');
const { matrix: blkRoadMatrix, legGeometries: blkGeoms } = await computeBlockedRoadGraph(PLACES.slice(0, 6), [barrier]);
const blkDetour = solveDfsUbahan(blkRoadMatrix);
assert.ok(blkDetour.bestRoute.length === 7 && Number.isFinite(blkDetour.bestCost), 'Detour route must exist');
for (let k = 0; k < blkDetour.bestRoute.length - 1; k++) {
  const leg = blkGeoms.get(`${blkDetour.bestRoute[k]}->${blkDetour.bestRoute[k + 1]}`);
  for (const [lat, lng] of leg.latlngs) {
    assert.ok(haversine({ lat, lng }, barrier) > 20, 'Detour path must not cross blockade barrier');
  }
}

// On-spot car bridge path must connect cleanly around active road barrier
const bridge = await findDetourPath([-6.314, 106.7955], [PLACES[0].lat, PLACES[0].lng], [barrier]);
assert.ok(bridge && bridge.latlngs.length >= 2 && Number.isFinite(bridge.distance), 'Bridge path must exist around barrier');
for (const [lat, lng] of bridge.latlngs) {
  assert.ok(haversine({ lat, lng }, barrier) > 15, 'Bridge detour path must not cross active barrier');
}

console.log('ALL TESTS PASSED');
