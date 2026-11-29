import fs from 'node:fs';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { PLACES, buildDistanceMatrix, haversine } from './data.js';
import { solveDfsAwal, solveDfsUbahan } from './tsp.js';
import { loadRoadGraph, snapRoadBarrier, computeBlockedRoadGraph, findDetourPath } from './roadRouter.js';

const OUTPUT_JSON = process.argv[2] || '';

// t-critical (two-tailed, 95% confidence) for df = n - 1
const T_CRIT_95 = {
  2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365,
  8: 2.306, 9: 2.262, 10: 2.228, 14: 2.145, 19: 2.093,
};

function summarize(arr) {
  const n = arr.length;
  const sorted = [...arr].sort((a, b) => a - b);
  const mean = arr.reduce((s, x) => s + x, 0) / n;
  const variance = n > 1
    ? arr.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)
    : 0;
  const sd = Math.sqrt(variance);
  const tCrit = T_CRIT_95[n - 1] || 2.0;
  const me95 = tCrit * sd / Math.sqrt(n);
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return { mean, median, min: sorted[0], max: sorted[n - 1], sd, me95, runs: arr };
}

function edgeSet(route) {
  const set = new Set();
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    set.add(a < b ? `${a}-${b}` : `${b}-${a}`);
  }
  return set;
}

function evalEdgeF1(n, baseRoute, upRoute) {
  const eb = edgeSet(baseRoute);
  const eu = edgeSet(upRoute);
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const k = `${i}-${j}`;
      const inB = eb.has(k);
      const inU = eu.has(k);
      if (inB && inU) tp++;
      else if (!inB && inU) fp++;
      else if (inB && !inU) fn++;
      else tn++;
    }
  }
  const precision = tp + fp ? (tp / (tp + fp)) * 100 : 0;
  const recall = tp + fn ? (tp / (tp + fn)) * 100 : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const accuracy = ((tp + tn) / (tp + tn + fp + fn)) * 100;
  const sameExact = JSON.stringify(baseRoute) === JSON.stringify(upRoute);
  const sameRev = JSON.stringify(baseRoute) === JSON.stringify([...upRoute].reverse());
  return {
    pairs: (n * (n - 1)) / 2,
    tp,
    tn,
    fp,
    fn,
    precision,
    recall,
    f1,
    accuracy,
    orderRelation: sameExact ? 'Sama persis' : sameRev ? 'Terbalik (ekuivalen)' : 'Alternatif optimal',
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gitInfo() {
  try {
    const branch = execSync('git branch --show-current', { encoding: 'utf8' }).trim();
    const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    return { branch, commit };
  } catch {
    return { branch: 'unknown', commit: 'unknown' };
  }
}

function medianOf(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

async function main() {
  console.log('Memuat graf jalan lokal (roads-local.json)...');
  const graph = await loadRoadGraph();

  // Hitung ruas tak-berarah unik pada graf jalan lokal untuk statistik & blokade acak
  const undirectedMap = new Map();
  for (let u = 0; u < graph.count; u++) {
    for (const e of graph.adj[u]) {
      const a = Math.min(u, e.to);
      const b = Math.max(u, e.to);
      const key = `${a}-${b}`;
      if (!undirectedMap.has(key)) undirectedMap.set(key, { u: a, v: b });
    }
  }
  const allUndirectedEdges = Array.from(undirectedMap.values());

  const results = {
    meta: {
      timestamp: new Date().toISOString(),
      nodeVersion: process.version,
      cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
      cpuCores: os.cpus().length,
      ...gitInfo(),
      locationsCount: PLACES.length,
      places: PLACES.map(p => ({ id: p.id, short: p.short, name: p.name })),
      roadGraph: {
        nodes: graph.count,
        directedEdges: graph.adj.reduce((s, list) => s + list.length, 0),
        undirectedEdges: allUndirectedEdges.length,
      },
    },
  };

  // ------------------------------------------------------------
  // 1. Benchmark Utama (N=6 dan N=11, 10x pengulangan + 2x warmup)
  // ------------------------------------------------------------
  const RUNS = 10;
  const WARMUP = 2;
  const mainScenarios = [6, 11];
  results.mainBenchmark = { runs: RUNS, warmup: WARMUP, haversine: {}, road: {}, animatedComparison: {} };

  console.log(`\n[1] Menjalankan Benchmark Utama DFS Awal vs DFS Ubahan (${RUNS}x run + ${WARMUP}x warm-up)...`);
  for (const n of mainScenarios) {
    const places = PLACES.slice(0, n);

    // 1A. Matriks Haversine murni
    const havMatrix = buildDistanceMatrix(places);
    for (let i = 0; i < WARMUP; i++) {
      solveDfsAwal(havMatrix, { recordSteps: false });
      solveDfsUbahan(havMatrix, { recordSteps: false });
    }
    const awalTimes = [];
    const ubahanTimes = [];
    let awalMeta = null;
    let ubahanMeta = null;
    for (let i = 0; i < RUNS; i++) {
      const b = solveDfsAwal(havMatrix, { recordSteps: false });
      const u = solveDfsUbahan(havMatrix, { recordSteps: false });
      awalTimes.push(b.elapsedMs);
      ubahanTimes.push(u.elapsedMs);
      awalMeta = b;
      ubahanMeta = u;
    }
    const awalStat = summarize(awalTimes);
    const ubahanStat = summarize(ubahanTimes);
    results.mainBenchmark.haversine[`N${n}`] = {
      n,
      schools: n - 1,
      dfsAwal: {
        ...awalStat,
        iterations: awalMeta.iterations,
        leafEvaluations: awalMeta.leafEvaluations,
        skippedBranches: awalMeta.skippedBranches,
        bestCostM: awalMeta.bestCost,
        bestRoute: awalMeta.bestRoute,
      },
      dfsUbahan: {
        ...ubahanStat,
        iterations: ubahanMeta.iterations,
        leafEvaluations: ubahanMeta.leafEvaluations,
        skippedBranches: ubahanMeta.skippedBranches,
        bestCostM: ubahanMeta.bestCost,
        bestRoute: ubahanMeta.bestRoute,
      },
      iterReductionPct: ((1 - ubahanMeta.iterations / awalMeta.iterations) * 100),
      leafReductionPct: ((1 - ubahanMeta.leafEvaluations / awalMeta.leafEvaluations) * 100),
      speedupMean: awalStat.mean / ubahanStat.mean,
      speedupMedian: awalStat.median / ubahanStat.median,
      gapM: Math.abs(awalMeta.bestCost - ubahanMeta.bestCost),
    };

    // 1B. Pipeline Graf Jalan Riil (roads-local.json: Matriks Jalan + DFS Rute)
    for (let i = 0; i < WARMUP; i++) {
      const rg = await computeBlockedRoadGraph(places, []);
      solveDfsAwal(rg.matrix, { recordSteps: false });
      solveDfsUbahan(rg.matrix, { recordSteps: false });
    }
    const roadMatrixTimes = [];
    const roadDfsAwalTimes = [];
    const roadDfsUbahanTimes = [];
    const roadTotalAwalTimes = [];
    const roadTotalUbahanTimes = [];
    let roadAwalMeta = null;
    let roadUbahanMeta = null;

    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      const rg = await computeBlockedRoadGraph(places, []);
      const matMs = performance.now() - t0;

      const b = solveDfsAwal(rg.matrix, { recordSteps: false });
      const u = solveDfsUbahan(rg.matrix, { recordSteps: false });

      roadMatrixTimes.push(matMs);
      roadDfsAwalTimes.push(b.elapsedMs);
      roadDfsUbahanTimes.push(u.elapsedMs);
      roadTotalAwalTimes.push(matMs + b.elapsedMs);
      roadTotalUbahanTimes.push(matMs + u.elapsedMs);
      roadAwalMeta = b;
      roadUbahanMeta = u;
    }

    const rmStat = summarize(roadMatrixTimes);
    const rbStat = summarize(roadDfsAwalTimes);
    const ruStat = summarize(roadDfsUbahanTimes);
    const rtbStat = summarize(roadTotalAwalTimes);
    const rtuStat = summarize(roadTotalUbahanTimes);

    results.mainBenchmark.road[`N${n}`] = {
      n,
      schools: n - 1,
      matrixStat: rmStat,
      dfsAwal: {
        tspStat: rbStat,
        totalStat: rtbStat,
        iterations: roadAwalMeta.iterations,
        leafEvaluations: roadAwalMeta.leafEvaluations,
        skippedBranches: roadAwalMeta.skippedBranches,
        bestCostM: roadAwalMeta.bestCost,
        bestRoute: roadAwalMeta.bestRoute,
      },
      dfsUbahan: {
        tspStat: ruStat,
        totalStat: rtuStat,
        iterations: roadUbahanMeta.iterations,
        leafEvaluations: roadUbahanMeta.leafEvaluations,
        skippedBranches: roadUbahanMeta.skippedBranches,
        bestCostM: roadUbahanMeta.bestCost,
        bestRoute: roadUbahanMeta.bestRoute,
      },
      tspSpeedupMean: rbStat.mean / ruStat.mean,
      totalSpeedupMean: rtbStat.mean / rtuStat.mean,
      iterReductionPct: ((1 - roadUbahanMeta.iterations / roadAwalMeta.iterations) * 100),
      leafReductionPct: ((1 - roadUbahanMeta.leafEvaluations / roadAwalMeta.leafEvaluations) * 100),
      gapM: Math.abs(roadAwalMeta.bestCost - roadUbahanMeta.bestCost),
    };

    // 1C. Overhead Mode UI Animated (recordSteps: true, maxFrames: 1500)
    const animAwal = solveDfsAwal(havMatrix, { recordSteps: true, maxFrames: 1500 });
    const animUbahan = solveDfsUbahan(havMatrix, { recordSteps: true, maxFrames: 1500 });
    results.mainBenchmark.animatedComparison[`N${n}`] = {
      instantAwalMs: awalStat.mean,
      animatedAwalMs: animAwal.elapsedMs,
      framesAwal: animAwal.frames.length,
      instantUbahanMs: ubahanStat.mean,
      animatedUbahanMs: animUbahan.elapsedMs,
      framesUbahan: animUbahan.frames.length,
    };

    console.log(
      `  N=${n} | Hav: Awal=${awalStat.mean.toFixed(3)}ms Ubahan=${ubahanStat.mean.toFixed(3)}ms (${(awalStat.mean / ubahanStat.mean).toFixed(2)}x) | ` +
      `Jalan Total: Awal=${rtbStat.mean.toFixed(2)}ms Ubahan=${rtuStat.mean.toFixed(2)}ms (${(rtbStat.mean / rtuStat.mean).toFixed(2)}x)`
    );
  }

  // ------------------------------------------------------------
  // 2. Uji Sensitivitas Skala N = 4..11 & Evaluasi F1-Score
  // ------------------------------------------------------------
  console.log('\n[2] Uji Sensitivitas Skala N = 4..11 & Ketepatan Rute (F1-Score)...');
  results.scalingSensitivity = [];
  results.f1Evaluation = { haversine: [], road: [] };

  const SCALE_RUNS = 3;
  for (let n = 4; n <= 11; n++) {
    const places = PLACES.slice(0, n);
    const havM = buildDistanceMatrix(places);

    const hBaseT = [];
    const hUpT = [];
    let hb = null;
    let hu = null;
    for (let r = 0; r < SCALE_RUNS; r++) {
      hb = solveDfsAwal(havM, { recordSteps: false });
      hu = solveDfsUbahan(havM, { recordSteps: false });
      hBaseT.push(hb.elapsedMs);
      hUpT.push(hu.elapsedMs);
    }

    const rMatT = [];
    const rBaseT = [];
    const rUpT = [];
    let rb = null;
    let ru = null;
    for (let r = 0; r < SCALE_RUNS; r++) {
      const t0 = performance.now();
      const rg = await computeBlockedRoadGraph(places, []);
      rMatT.push(performance.now() - t0);
      rb = solveDfsAwal(rg.matrix, { recordSteps: false });
      ru = solveDfsUbahan(rg.matrix, { recordSteps: false });
      rBaseT.push(rb.elapsedMs);
      rUpT.push(ru.elapsedMs);
    }

    const havAwalMean = hBaseT.reduce((s, x) => s + x, 0) / SCALE_RUNS;
    const havUbahanMean = hUpT.reduce((s, x) => s + x, 0) / SCALE_RUNS;
    const roadMatMean = rMatT.reduce((s, x) => s + x, 0) / SCALE_RUNS;
    const roadAwalMean = rBaseT.reduce((s, x) => s + x, 0) / SCALE_RUNS;
    const roadUbahanMean = rUpT.reduce((s, x) => s + x, 0) / SCALE_RUNS;

    results.scalingSensitivity.push({
      n,
      schools: n - 1,
      haversine: {
        iterAwal: hb.iterations,
        iterUbahan: hu.iterations,
        iterRedPct: (1 - hu.iterations / hb.iterations) * 100,
        leavesAwal: hb.leafEvaluations,
        leavesUbahan: hu.leafEvaluations,
        skipped: hu.skippedBranches,
        timeAwalMs: havAwalMean,
        timeUbahanMs: havUbahanMean,
        speedup: havAwalMean / Math.max(havUbahanMean, 1e-6),
        costKm: hu.bestCost / 1000,
      },
      road: {
        iterAwal: rb.iterations,
        iterUbahan: ru.iterations,
        iterRedPct: (1 - ru.iterations / rb.iterations) * 100,
        leavesAwal: rb.leafEvaluations,
        leavesUbahan: ru.leafEvaluations,
        skipped: ru.skippedBranches,
        matrixMs: roadMatMean,
        tspAwalMs: roadAwalMean,
        tspUbahanMs: roadUbahanMean,
        totalAwalMs: roadMatMean + roadAwalMean,
        totalUbahanMs: roadMatMean + roadUbahanMean,
        speedupTotal: (roadMatMean + roadAwalMean) / (roadMatMean + roadUbahanMean),
        costKm: ru.bestCost / 1000,
        circuityRatio: ru.bestCost / hu.bestCost,
      },
    });

    results.f1Evaluation.haversine.push({ n, ...evalEdgeF1(n, hb.bestRoute, hu.bestRoute) });
    results.f1Evaluation.road.push({ n, ...evalEdgeF1(n, rb.bestRoute, ru.bestRoute) });

    console.log(
      `  N=${n}: Hav ${hb.iterations}->${hu.iterations} (${(100 - (hu.iterations / hb.iterations) * 100).toFixed(2)}%), ` +
      `Jalan ${roadAwalMean.toFixed(2)}ms->${roadUbahanMean.toFixed(2)}ms, Jarak Jalan=${(ru.bestCost / 1000).toFixed(3)}km`
    );
  }

  // ------------------------------------------------------------
  // 3. Uji Blokade Strategis (0, 1, 2, 3, 5 hambatan jalan nyata) & Segmen Kritis
  // ------------------------------------------------------------
  console.log('\n[3] Uji Blokade Jalan Nyata (0, 1, 2, 3, 5 blokade) & Segmen Kritis...');
  results.blockadeTests = { staged: {}, criticalSegments: null, randomBlockades: [] };

  for (const n of [6, 11]) {
    const places = PLACES.slice(0, n);
    const baseRoad = await computeBlockedRoadGraph(places, []);
    const baseTour = solveDfsUbahan(baseRoad.matrix, { recordSteps: false });
    const baseRouteStr = baseTour.bestRoute.map(idx => PLACES[idx].short).join(' -> ');

    // Pilih kandidat titik di sepanjang leg rute optimal agar blokade mencegat jalur nyata tanpa memutus graf
    const candidatePts = [];
    const seenEdge = new Set();
    for (let k = 0; k < baseTour.bestRoute.length - 1; k++) {
      const a = baseTour.bestRoute[k];
      const b = baseTour.bestRoute[k + 1];
      const geom = baseRoad.legGeometries.get(`${a}->${b}`);
      if (!geom || geom.latlngs.length < 4) continue;
      for (const frac of [0.5, 0.35, 0.65]) {
        const pt = geom.latlngs[Math.min(geom.latlngs.length - 1, Math.max(1, Math.floor(geom.latlngs.length * frac)))];
        const blk = await snapRoadBarrier(pt[0], pt[1], 45);
        if (!blk) continue;
        const ek = `${Math.min(blk.u, blk.v)}-${Math.max(blk.u, blk.v)}`;
        if (seenEdge.has(ek)) continue;
        seenEdge.add(ek);
        candidatePts.push({ legIdx: k, legLabel: `${PLACES[a].short} -> ${PLACES[b].short}`, barrier: blk });
      }
    }

    // Pilih hingga 5 blokade secara greedy lintas-leg yang mempertahankan tur tetap terhubung dan memberi detour nyata
    const selectedBarriers = [];
    const usedLegs = new Set();
    let curCost = baseTour.bestCost;
    for (const pass of [1, 2]) {
      for (const cand of candidatePts) {
        if (selectedBarriers.length >= 5) break;
        if (pass === 1 && usedLegs.has(cand.legIdx)) continue;
        if (selectedBarriers.includes(cand.barrier)) continue;
        const trial = [...selectedBarriers, cand.barrier];
        const rgTrial = await computeBlockedRoadGraph(places, trial);
        const spTrial = solveDfsUbahan(rgTrial.matrix, { recordSteps: false });
        if (Number.isFinite(spTrial.bestCost) && spTrial.bestCost >= curCost + (pass === 1 ? 1 : 0)) {
          selectedBarriers.push(cand.barrier);
          usedLegs.add(cand.legIdx);
          curCost = spTrial.bestCost;
        }
      }
    }

    const counts = [0, 1, 2, 3, 5];
    const stagedList = [];
    for (const c of counts) {
      const activeBarriers = selectedBarriers.slice(0, c);
      const tMat0 = performance.now();
      const rg = await computeBlockedRoadGraph(places, activeBarriers);
      const matMs = performance.now() - tMat0;
      const sb = solveDfsAwal(rg.matrix, { recordSteps: false });
      const sp = solveDfsUbahan(rg.matrix, { recordSteps: false });
      const routeStr = sp.bestRoute.length
        ? sp.bestRoute.map(idx => PLACES[idx].short).join(' -> ')
        : 'TERPUTUS';
      const feasible = Number.isFinite(sp.bestCost);
      const detourPct = feasible ? ((sp.bestCost - baseTour.bestCost) / baseTour.bestCost) * 100 : null;
      stagedList.push({
        blockadeCount: c,
        matrixMs: matMs,
        tspAwalMs: sb.elapsedMs,
        tspUbahanMs: sp.elapsedMs,
        iterAwal: sb.iterations,
        iterUbahan: sp.iterations,
        feasible,
        costKm: feasible ? sp.bestCost / 1000 : null,
        deltaKm: feasible ? (sp.bestCost - baseTour.bestCost) / 1000 : null,
        detourPct,
        routeChanged: feasible ? routeStr !== baseRouteStr : true,
        gapVsAwalM: feasible ? Math.abs(sb.bestCost - sp.bestCost) : 0,
        routeStr,
      });
    }
    results.blockadeTests.staged[`N${n}`] = stagedList;
  }

  // 3B. Uji Segmen Jalan Kritis sepanjang seluruh rute optimal N=11 (2 segmen sampel per leg => 22 segmen kritis)
  {
    const places11 = PLACES.slice(0, 11);
    const rgBase = await computeBlockedRoadGraph(places11, []);
    const tourBase = solveDfsUbahan(rgBase.matrix, { recordSteps: false });
    const baseSeq = JSON.stringify(tourBase.bestRoute);
    const testedSegments = [];
    const seenEdgeKeys = new Set();

    for (let k = 0; k < tourBase.bestRoute.length - 1; k++) {
      const a = tourBase.bestRoute[k];
      const b = tourBase.bestRoute[k + 1];
      const geom = rgBase.legGeometries.get(`${a}->${b}`);
      if (!geom || geom.latlngs.length < 3) continue;
      const sampleFractions = [0.33, 0.67];
      for (const frac of sampleFractions) {
        const pt = geom.latlngs[Math.min(geom.latlngs.length - 1, Math.max(1, Math.floor(geom.latlngs.length * frac)))];
        const blk = await snapRoadBarrier(pt[0], pt[1], 45);
        if (!blk) continue;
        const ek = `${Math.min(blk.u, blk.v)}-${Math.max(blk.u, blk.v)}`;
        if (seenEdgeKeys.has(ek)) continue;
        seenEdgeKeys.add(ek);

        const rgTest = await computeBlockedRoadGraph(places11, [blk]);
        const spTest = solveDfsUbahan(rgTest.matrix, { recordSteps: false });
        const feasible = Number.isFinite(spTest.bestCost);
        const deltaPct = feasible ? ((spTest.bestCost - tourBase.bestCost) / tourBase.bestCost) * 100 : null;
        testedSegments.push({
          leg: `${PLACES[a].short} -> ${PLACES[b].short}`,
          edgeKey: ek,
          feasible,
          costChanged: !feasible || Math.abs(spTest.bestCost - tourBase.bestCost) > 1,
          orderChanged: !feasible || JSON.stringify(spTest.bestRoute) !== baseSeq,
          deltaPct,
          newCostKm: feasible ? spTest.bestCost / 1000 : null,
        });
      }
    }

    const feasibleList = testedSegments.filter(s => s.feasible);
    const infeasibleCount = testedSegments.filter(s => !s.feasible).length;
    const costChangedCount = testedSegments.filter(s => s.costChanged).length;
    const orderChangedCount = testedSegments.filter(s => s.orderChanged).length;
    const maxImpact = feasibleList.reduce((best, s) => (!best || s.deltaPct > best.deltaPct ? s : best), null);
    const meanImpactPct = feasibleList.length
      ? feasibleList.reduce((sum, s) => sum + s.deltaPct, 0) / feasibleList.length
      : 0;

    results.blockadeTests.criticalSegments = {
      testedCount: testedSegments.length,
      costChangedCount,
      orderChangedCount,
      infeasibleCount,
      meanImpactPct,
      maxImpactPct: maxImpact?.deltaPct ?? 0,
      maxImpactLeg: maxImpact?.leg ?? '-',
      topImpacts: [...feasibleList].sort((a, b) => b.deltaPct - a.deltaPct).slice(0, 6),
    };
    console.log(
      `  Segmen kritis diuji: ${testedSegments.length}, ubah biaya: ${costChangedCount}, ` +
      `ubah urutan: ${orderChangedCount}, putus: ${infeasibleCount}, maks dampak: +${(maxImpact?.deltaPct ?? 0).toFixed(2)}% (${maxImpact?.leg})`
    );
  }

  // 3C. Uji Blokade Acak pada seluruh jaringan jalan (0%, 0.5%, 1%, 2%, 5%, 10% ruas ditutup acak, 6 seed per tingkat)
  {
    const places11 = PLACES.slice(0, 11);
    const baseRg = await computeBlockedRoadGraph(places11, []);
    const baseTour = solveDfsUbahan(baseRg.matrix, { recordSteps: false });
    const baseSeq = JSON.stringify(baseTour.bestRoute);
    const percents = [0, 0.5, 1, 2, 5, 10];
    const SEEDS = 6;

    for (const pct of percents) {
      if (pct === 0) {
        results.blockadeTests.randomBlockades.push({
          pct: 0,
          blockedEdgesCount: 0,
          trials: SEEDS,
          completeTourRatePct: 100,
          reachabilityMeanPct: 100,
          medianCostRatio: 1.0,
          orderStablePct: 100,
        });
        continue;
      }

      const numBlock = Math.round((allUndirectedEdges.length * pct) / 100);
      let completeTours = 0;
      let orderStable = 0;
      const reachPcts = [];
      const ratios = [];

      for (let s = 1; s <= SEEDS; s++) {
        const rng = mulberry32(4200 + Math.round(pct * 100) + s);
        const indices = new Set();
        while (indices.size < numBlock) {
          indices.add(Math.floor(rng() * allUndirectedEdges.length));
        }
        const blkList = Array.from(indices).map(idx => allUndirectedEdges[idx]);
        const rg = await computeBlockedRoadGraph(places11, blkList);

        let reachablePairs = 0;
        const totalPairs = 11 * 10;
        for (let i = 0; i < 11; i++) {
          for (let j = 0; j < 11; j++) {
            if (i !== j && Number.isFinite(rg.matrix[i][j])) reachablePairs++;
          }
        }
        reachPcts.push((reachablePairs / totalPairs) * 100);

        const sp = solveDfsUbahan(rg.matrix, { recordSteps: false });
        if (Number.isFinite(sp.bestCost)) {
          completeTours++;
          ratios.push(sp.bestCost / baseTour.bestCost);
          if (JSON.stringify(sp.bestRoute) === baseSeq) orderStable++;
        }
      }

      const medRatio = medianOf(ratios);
      const meanReach = reachPcts.reduce((s, x) => s + x, 0) / reachPcts.length;
      results.blockadeTests.randomBlockades.push({
        pct,
        blockedEdgesCount: numBlock,
        trials: SEEDS,
        completeTourRatePct: (completeTours / SEEDS) * 100,
        reachabilityMeanPct: meanReach,
        medianCostRatio: medRatio,
        orderStablePct: (orderStable / SEEDS) * 100,
      });
      console.log(
        `  Blokade acak ${pct}% (${numBlock} ruas): tur lengkap=${completeTours}/${SEEDS}, ` +
        `terjangkau=${meanReach.toFixed(1)}%, rasio biaya=${medRatio ? medRatio.toFixed(3) + 'x' : 'N/A'}`
      );
    }
  }

  // ------------------------------------------------------------
  // 4. Uji Re-routing Mobil Dinamis On-the-Spot & Slider Kecepatan (5..80 km/h)
  // ------------------------------------------------------------
  console.log('\n[4] Uji Re-routing Dinamis On-the-Spot & Sensitivitas Kecepatan (5..80 km/h)...');
  results.dynamicCar = { detourLatency: [], speedSensitivity: [] };

  {
    const places11 = PLACES.slice(0, 11);
    const rg11 = await computeBlockedRoadGraph(places11, []);
    const tour11 = solveDfsUbahan(rg11.matrix, { recordSteps: false });

    // Ambil 6 kejadian blokade mendadak di depan mobil saat melintas pada 6 leg berbeda
    for (const legIdx of [0, 2, 4, 6, 8, 10]) {
      const a = tour11.bestRoute[legIdx];
      const b = tour11.bestRoute[legIdx + 1];
      const geom = rg11.legGeometries.get(`${a}->${b}`);
      if (!geom || geom.latlngs.length < 6) continue;
      const carPt = geom.latlngs[Math.floor(geom.latlngs.length * 0.25)];
      const barrierPt = geom.latlngs[Math.floor(geom.latlngs.length * 0.55)];
      const targetPt = [PLACES[b].lat, PLACES[b].lng];

      const tSnap0 = performance.now();
      const blk = await snapRoadBarrier(barrierPt[0], barrierPt[1], 45);
      const snapMs = performance.now() - tSnap0;
      if (!blk) continue;

      const tDet0 = performance.now();
      const bridge = await findDetourPath(carPt, targetPt, [blk]);
      const bridgeMs = performance.now() - tDet0;

      const tMat0 = performance.now();
      const rgNew = await computeBlockedRoadGraph(places11, [blk]);
      const matMs = performance.now() - tMat0;

      const spNew = solveDfsUbahan(rgNew.matrix, { recordSteps: false });

      results.dynamicCar.detourLatency.push({
        leg: `${PLACES[a].short} -> ${PLACES[b].short}`,
        snapMs,
        bridgeDetourMs: bridgeMs,
        roadMatrixMs: matMs,
        tspUbahanMs: spNew.elapsedMs,
        totalReplanMs: snapMs + bridgeMs + matMs + spNew.elapsedMs,
        bridgeDistM: bridge ? bridge.distance : null,
      });
    }

    // Sensitivitas Kecepatan Slider (5..80 km/h, default 21 km/h)
    const normalN6Km = results.blockadeTests.staged.N6.find(x => x.blockadeCount === 0).costKm;
    const detourN6Km = results.blockadeTests.staged.N6.find(x => x.blockadeCount === 3).costKm;
    const normalN11Km = results.blockadeTests.staged.N11.find(x => x.blockadeCount === 0).costKm;
    const detourN11Km = results.blockadeTests.staged.N11.find(x => x.blockadeCount === 3).costKm;

    const speeds = [5, 10, 15, 21, 30, 40, 60, 80];
    for (const v of speeds) {
      const toMin = km => (km / v) * 60;
      results.dynamicCar.speedSensitivity.push({
        speedKmh: v,
        isDefault: v === 21,
        n6NormalMin: toMin(normalN6Km),
        n6Detour3Min: toMin(detourN6Km),
        n11NormalMin: toMin(normalN11Km),
        n11Detour3Min: toMin(detourN11Km),
        n11ExtraDelayMin: toMin(detourN11Km - normalN11Km),
      });
    }
  }

  if (OUTPUT_JSON) {
    fs.writeFileSync(OUTPUT_JSON, JSON.stringify(results, null, 2));
    console.log(`\nBenchmark selesai. Hasil tersimpan di ${OUTPUT_JSON}`);
  } else {
    console.log('\nBenchmark selesai (ringkasan tercetak di atas).');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
