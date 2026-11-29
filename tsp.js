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
      skippedBranches: 0,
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
      skippedBranches: 0,
      elapsedMs: performance.now() - startMs,
      frames: recordSteps
        ? [{ type: 'best', path: [0], bestRoute, bestCost: 0, iterations: 1, leafEvaluations: 1, skippedBranches: 0 }]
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
      skippedBranches: 0,
      elapsedMs: performance.now() - startMs,
      frames: recordSteps
        ? [{ type: valid ? 'best' : 'leaf', path: [0, 1], bestRoute, bestCost, iterations: 2, leafEvaluations: 1, skippedBranches: 0 }]
        : [],
    };
  }
  return null;
}

export function solveDfsAwal(matrix, options = {}) {
  const { recordSteps = false, maxFrames = 1500 } = options;
  const t0 = performance.now();

  const trivial = handleSmallOrEmpty(matrix, t0, recordSteps);
  if (trivial) return trivial;

  const n = matrix.length;
  let bestCost = Infinity;
  let bestRoute = [];
  let iterations = 0;
  let leafEvaluations = 0;
  const skippedBranches = 0;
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
      skippedBranches,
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
    skippedBranches,
    elapsedMs: performance.now() - t0,
    frames,
  };
}

export function solveDfsUbahan(matrix, options = {}) {
  const { recordSteps = false, maxFrames = 1500 } = options;
  const t0 = performance.now();

  const trivial = handleSmallOrEmpty(matrix, t0, recordSteps);
  if (trivial) return trivial;

  const n = matrix.length;
  let bestCost = Infinity;
  let bestRoute = [];
  let iterations = 0;
  let leafEvaluations = 0;
  let skippedBranches = 0;
  const frames = [];
  const path = [0];

  // Modifikasi 1: urutkan tujuan terdekat dari setiap lokasi agar rute bagus cepat ditemukan
  const minOut = new Array(n).fill(Infinity);
  const depotSlack = new Array(n).fill(0);
  const neighbors = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      if (matrix[i][j] < minOut[i]) minOut[i] = matrix[i][j];
      if (j !== 0 && Number.isFinite(matrix[i][j])) neighbors[i].push(j);
    }
    depotSlack[i] = matrix[i][0] - minOut[i];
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
      skippedBranches: 0,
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
      skippedBranches,
    });
  }

  function minDepotSlack(visitedMask) {
    let s = Infinity;
    for (let k = 1; k < n; k++) {
      if (!(visitedMask & (1 << k)) && depotSlack[k] < s) s = depotSlack[k];
    }
    return s;
  }

  // Kerangka dfs yang sama, ditambah akumulasi jarak dan cek batas sisa perjalanan
  function dfs(u, visitedMask, depth, cost, remMin) {
    iterations++;

    if (depth === n) {
      leafEvaluations++;
      // Modifikasi 2: tutup rute pulang ke depot dalam 1 langkah tanpa loop ulang jalur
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
    const minSlack = minDepotSlack(visitedMask);

    for (const v of neighbors[u]) {
      if (visitedMask & (1 << v)) continue;
      const nextCost = cost + matrix[u][v];
      // Modifikasi 3: hentikan cabang jika biaya sementara + estimasi sisa minimal tidak bisa mengalahkan bestCost
      if (nextCost + afterLeaveMin + minSlack >= bestCost) {
        skippedBranches++;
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
    skippedBranches,
    elapsedMs: performance.now() - t0,
    frames,
  };
}
