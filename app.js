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
