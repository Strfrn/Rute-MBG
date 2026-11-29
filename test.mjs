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
