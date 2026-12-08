import { PLACES, buildDistanceMatrix, projectPoints } from './data.js';
import { solveDfsAwal, solveDfsUbahan } from './tsp.js';
import { drawGraph } from './canvas.js';
import { snapRoadBarrier, computeBlockedRoadGraph, findDetourPath } from './roadRouter.js';
import {
  renderMap,
  fitMap,
  fitFocusLeg,
  invalidateMap,
  preloadRoadEdges,
  setMapHandlers,
  getActiveRoadData,
  getRouteRoadMetrics,
  samplePolylineAtMeters,
  projectLatLngOntoRoad,
} from './map.js';

const SIM_SPEED_SCALE = 45;

const nSlider = document.getElementById('nSlider');
const nValue = document.getElementById('nValue');
const nDesc = document.getElementById('nDesc');
const speedSlider = document.getElementById('speedSlider');
const speedValue = document.getElementById('speedValue');
const playMode = document.getElementById('playMode');
const btnDfsAwal = document.getElementById('btnDfsAwal');
const btnDfsUbahan = document.getElementById('btnDfsUbahan');
const btnCompare = document.getElementById('btnCompare');
const canvas = document.getElementById('graphCanvas');
const metricsBody = document.getElementById('metricsBody');
const routeSummary = document.getElementById('routeSummary');

const tabGraf = document.getElementById('tabGraf');
const tabPeta = document.getElementById('tabPeta');
const btnBlockadeMode = document.getElementById('btnBlockadeMode');
const btnExpand = document.getElementById('btnExpand');
const btnFullscreen = document.getElementById('btnFullscreen');
const canvasPanel = document.querySelector('.canvas-panel');
const grafWrap = document.getElementById('grafWrap');
const petaWrap = document.getElementById('petaWrap');
const grafLegend = document.getElementById('grafLegend');
const petaLegend = document.getElementById('petaLegend');
const mapLocations = document.getElementById('mapLocations');
const btnStepPrev = document.getElementById('btnStepPrev');
const btnStepNext = document.getElementById('btnStepNext');
const btnStepAll = document.getElementById('btnStepAll');
const btnCarPlay = document.getElementById('btnCarPlay');
const stepInfo = document.getElementById('stepInfo');
const blockadeInfo = document.getElementById('blockadeInfo');

let animHandle = null;
let carAnimHandle = null;
let carProgress = -1;
let carDistMeters = -1;
let carLatLng = null;
let carBridge = null;
let carBridgeDist = 0;
let carBridgeMergeDist = 0;
let carBridgeStartProgress = -1;
let pendingCarPreserve = null;
let pendingCarAutoStart = false;
let carWasRunningBeforeBarrier = false;
let lastDfsAwal = null;
let lastDfsUbahan = null;
let lastShown = null;
let lastWhich = 'both';
let activeTab = 'graf';
let focusLeg = -1;
let blockadeMode = false;
let blockadeHintMsg = '';
let blockades = [];
let blockedRoadData = null;
let blockadeSeq = 0;
let lastViewState = { modeLabel: `Preview Lokasi (N=${nSlider.value})` };
let needMapFit = true;
let solveSeq = 0;
let activeTraceFrames = null;
let preloadedMidAnim = false;

function viewStateWithExtras(baseState = lastViewState) {
  return {
    ...baseState,
    focusLeg,
    blockades,
    blockadeMode,
    blockedLegGeometries: blockedRoadData?.legGeometries || null,
    carProgress,
    carDistMeters,
    carLatLng,
    carBridge,
    carBridgeDist,
  };
}

function renderActiveView(scenario, state = lastViewState) {
  const fullState = viewStateWithExtras(state);
  lastViewState = fullState;
  if (activeTab === 'peta') {
    renderMap(scenario.places, scenario.matrix, fullState);
  } else {
    drawGraph(canvas, scenario.points, scenario.matrix, fullState);
  }
}

function setCarButtonState(running, finished = false) {
  if (!btnCarPlay) return;
  btnCarPlay.classList.toggle('active', running);
  btnCarPlay.setAttribute('aria-pressed', String(running));
  btnCarPlay.textContent = running ? 'Stop Mobil' : finished ? 'Ulangi Mobil' : 'Jalankan Mobil';
}

function stopCarAnimation(resetProgress = true) {
  pendingCarPreserve = null;
  pendingCarAutoStart = false;
  carWasRunningBeforeBarrier = false;
  if (carAnimHandle !== null) {
    cancelAnimationFrame(carAnimHandle);
    carAnimHandle = null;
  }
  if (resetProgress) {
    carProgress = -1;
    carDistMeters = -1;
    carLatLng = null;
    carBridge = null;
    carBridgeDist = 0;
    carBridgeMergeDist = 0;
    carBridgeStartProgress = -1;
  }
  setCarButtonState(false, false);
}

function getRouteTotalMeters(scenario, route) {
  if (!route || route.length < 2) return 0;
  const roadData = getActiveRoadData(route, viewStateWithExtras());
  const metrics = roadData ? getRouteRoadMetrics(roadData) : null;
  if (metrics?.total > 0) return metrics.total;
  let total = 0;
  for (let k = 0; k < route.length - 1; k++) {
    const d = scenario.matrix?.[route[k]]?.[route[k + 1]];
    if (!Number.isFinite(d)) return 0;
    total += d;
  }
  return total;
}

function getCurrentCarLatLng(scenario = getScenario()) {
  if (carBridge?.latlngs?.length >= 2 && Number.isFinite(carBridgeDist)) {
    const sample = samplePolylineAtMeters(carBridge.latlngs, carBridgeDist);
    if (sample?.latlng) return sample.latlng;
  }
  if (carLatLng) return carLatLng;
  const route = lastShown?.bestRoute || [];
  if (route.length >= 2) {
    const roadData = getActiveRoadData(route, viewStateWithExtras());
    const metrics = roadData ? getRouteRoadMetrics(roadData) : null;
    if (metrics && carDistMeters >= 0) {
      const sample = samplePolylineAtMeters(metrics, carDistMeters);
      if (sample?.latlng) return sample.latlng;
    }
    if (metrics && carProgress >= 0 && carProgress <= 1) {
      const sample = samplePolylineAtMeters(metrics, carProgress * metrics.total);
      if (sample?.latlng) return sample.latlng;
    }
    if (carProgress >= 0 && carProgress <= 1) {
      let total = 0;
      const legDists = [];
      for (let k = 0; k < route.length - 1; k++) {
        const d = scenario.matrix?.[route[k]]?.[route[k + 1]] || 0;
        legDists.push(d);
        total += d;
      }
      if (total > 0) {
        let rem = carProgress * total;
        for (let k = 0; k < legDists.length; k++) {
          const d = legDists[k];
          if (rem <= d || k === legDists.length - 1) {
            const frac = d > 0 ? Math.min(1, Math.max(0, rem / d)) : 0;
            const a = scenario.places[route[k]];
            const b = scenario.places[route[k + 1]];
            if (a && b) return [a.lat + (b.lat - a.lat) * frac, a.lng + (b.lng - a.lng) * frac];
            break;
          }
          rem -= d;
        }
      }
    }
  }
  return carLatLng;
}

function startCarAnimation(forceRestart = false) {
  if (carAnimHandle !== null) {
    cancelAnimationFrame(carAnimHandle);
    carAnimHandle = null;
  }
  const route = lastShown?.bestRoute || [];
  if (route.length < 2) return;

  const scenario = getScenario();
  const roadData = getActiveRoadData(route, viewStateWithExtras());
  const metrics = roadData ? getRouteRoadMetrics(roadData) : null;
  const routeTotal = metrics?.total > 0 ? metrics.total : getRouteTotalMeters(scenario, route);
  if (routeTotal <= 0) return;

  const atEnd = !carBridge && carDistMeters >= routeTotal - 0.5 && carProgress >= 0.999;
  const hasSavedPos = !forceRestart && !atEnd && (carBridge !== null || carDistMeters >= 0 || carProgress >= 0);

  if (!hasSavedPos) {
    carBridge = null;
    carBridgeDist = 0;
    carBridgeMergeDist = 0;
    carDistMeters = 0;
    carProgress = 0;
    carLatLng = metrics
      ? samplePolylineAtMeters(metrics, 0)?.latlng || null
      : [scenario.places[route[0]].lat, scenario.places[route[0]].lng];
  } else if (!carBridge && metrics && carDistMeters < 0 && carProgress >= 0) {
    carDistMeters = Math.min(metrics.total, Math.max(0, carProgress * metrics.total));
    carLatLng = samplePolylineAtMeters(metrics, carDistMeters)?.latlng || carLatLng;
  } else if (metrics && carDistMeters >= 0 && carDistMeters > metrics.total) {
    carDistMeters = metrics.total;
  }

  let prevTs = performance.now();
  setCarButtonState(true, false);

  function stepCar(now) {
    const dtSec = Math.min(0.1, Math.max(0, (now - prevTs) / 1000));
    prevTs = now;

    const curScenario = getScenario();
    const activeRoute = lastShown?.bestRoute || [];
    const curRoad = getActiveRoadData(activeRoute, viewStateWithExtras());
    const curMetrics = curRoad ? getRouteRoadMetrics(curRoad) : null;
    const totalM = curMetrics?.total > 0 ? curMetrics.total : getRouteTotalMeters(curScenario, activeRoute);

    const speedKmh = Math.max(5, Math.min(80, Number(speedSlider?.value) || 21));
    const stepM = dtSec * (speedKmh / 3.6) * SIM_SPEED_SCALE;

    if (carBridge?.latlngs?.length >= 2) {
      carBridgeDist += stepM;
      const bSample = samplePolylineAtMeters(carBridge.latlngs, carBridgeDist);
      if (bSample && carBridgeDist < bSample.total - 0.1) {
        carLatLng = bSample.latlng;
        if (totalM > 0 && Number.isFinite(carBridgeMergeDist)) {
          const endP = carBridgeMergeDist / totalM;
          const startP = Number.isFinite(carBridgeStartProgress) && carBridgeStartProgress >= 0 ? carBridgeStartProgress : endP;
          const tBridge = bSample.total > 0 ? Math.min(1, Math.max(0, carBridgeDist / bSample.total)) : 1;
          carProgress = Math.min(1, Math.max(0, startP + (endP - startP) * tBridge));
        }
      } else {
        const overflow = bSample ? Math.max(0, carBridgeDist - bSample.total) : 0;
        carBridge = null;
        carBridgeDist = 0;
        carBridgeStartProgress = -1;
        carDistMeters = Math.min(totalM, carBridgeMergeDist + overflow);
        carProgress = totalM > 0 ? carDistMeters / totalM : 1;
        carLatLng = curMetrics
          ? samplePolylineAtMeters(curMetrics, carDistMeters)?.latlng || carLatLng
          : getCurrentCarLatLng(curScenario);
      }
    } else if (totalM > 0) {
      if (carDistMeters < 0) carDistMeters = Math.max(0, carProgress * totalM);
      carDistMeters = Math.min(totalM, carDistMeters + stepM);
      carProgress = carDistMeters / totalM;
      carLatLng = curMetrics
        ? samplePolylineAtMeters(curMetrics, carDistMeters)?.latlng || carLatLng
        : getCurrentCarLatLng(curScenario);
    }

    renderActiveView(curScenario, lastViewState);

    const finished = !carBridge && totalM > 0 && carDistMeters >= totalM - 0.1;
    if (!finished && totalM > 0) {
      carAnimHandle = requestAnimationFrame(stepCar);
    } else {
      carAnimHandle = null;
      setCarButtonState(false, true);
    }
  }
  carAnimHandle = requestAnimationFrame(stepCar);
}

async function reanchorCarOnSpot(scenario, bestRoute, preserveInfo) {
  const myBlockadeSeq = blockadeSeq;
  const mySolveSeq = solveSeq;
  const savedLatLng = preserveInfo?.savedLatLng || null;
  const savedProgress = Number.isFinite(preserveInfo?.savedProgress) ? preserveInfo.savedProgress : -1;
  if (!bestRoute || bestRoute.length < 2) {
    carLatLng = savedLatLng;
    carBridge = null;
    carWasRunningBeforeBarrier = false;
    setCarButtonState(false, false);
    return;
  }

  const roadData = getActiveRoadData(bestRoute, viewStateWithExtras());
  if (!roadData) {
    carLatLng = savedLatLng;
    carBridge = null;
    if (savedProgress >= 0) {
      const totalM = getRouteTotalMeters(scenario, bestRoute);
      carProgress = savedProgress;
      carDistMeters = totalM * savedProgress;
    }
    if (activeTab === 'graf') {
      pendingCarPreserve = null;
      carWasRunningBeforeBarrier = false;
      renderActiveView(scenario, lastViewState);
      if (preserveInfo.resumeCar) startCarAnimation(false);
      else setCarButtonState(false, false);
    } else {
      pendingCarPreserve = preserveInfo;
      setCarButtonState(false, false);
      renderActiveView(scenario, lastViewState);
    }
    return;
  }

  pendingCarPreserve = null;
  const metrics = getRouteRoadMetrics(roadData);
  const totalM = metrics?.total || 0;
  if (savedLatLng && metrics) {
    const proj = projectLatLngOntoRoad(roadData, savedLatLng, savedProgress);
    if (proj && proj.snapDistM <= 5) {
      carBridge = null;
      carBridgeDist = 0;
      carBridgeMergeDist = 0;
      carBridgeStartProgress = -1;
      carDistMeters = proj.distMeters;
      carLatLng = proj.closestLatLng;
      carProgress = totalM > 0 ? proj.distMeters / totalM : 0;
    } else if (proj) {
      const detour = await findDetourPath(savedLatLng, proj.closestLatLng, blockades);
      if (myBlockadeSeq !== blockadeSeq || mySolveSeq !== solveSeq) return;
      if (detour && detour.latlngs?.length >= 2 && detour.distance > 1) {
        carBridge = detour;
        carBridgeDist = 0;
        carBridgeMergeDist = proj.distMeters;
        carBridgeStartProgress = savedProgress >= 0 ? savedProgress : totalM > 0 ? proj.distMeters / totalM : 0;
        carLatLng = detour.latlngs[0];
        carDistMeters = proj.distMeters;
        carProgress = carBridgeStartProgress;
      } else {
        carBridge = null;
        carBridgeStartProgress = -1;
        carDistMeters = proj.distMeters;
        carLatLng = proj.closestLatLng;
        carProgress = totalM > 0 ? proj.distMeters / totalM : 0;
      }
    }
  } else if (savedProgress >= 0 && totalM > 0) {
    carBridge = null;
    carBridgeStartProgress = -1;
    carProgress = Math.min(1, Math.max(0, savedProgress));
    carDistMeters = carProgress * totalM;
    carLatLng = samplePolylineAtMeters(metrics, carDistMeters)?.latlng || savedLatLng;
  }

  if (myBlockadeSeq !== blockadeSeq || mySolveSeq !== solveSeq) return;
  carWasRunningBeforeBarrier = false;
  renderActiveView(scenario, lastViewState);
  if (preserveInfo.resumeCar) {
    startCarAnimation(false);
  } else {
    setCarButtonState(false, false);
  }
}

function updateStepUI(scenario) {
  const route = lastShown?.bestRoute || [];
  const totalLegs = route.length >= 2 ? route.length - 1 : 0;

  if (!totalLegs || focusLeg >= totalLegs) {
    focusLeg = -1;
  }

  if (btnStepAll) {
    const isAll = focusLeg === -1;
    btnStepAll.classList.toggle('active', isAll);
    btnStepAll.setAttribute('aria-pressed', String(isAll));
  }

  if (!stepInfo) return;
  if (!totalLegs) {
    stepInfo.textContent = lastShown && !Number.isFinite(lastShown.bestCost)
      ? 'Rute terputus'
      : 'Belum ada rute';
    return;
  }

  if (focusLeg === -1) {
    stepInfo.textContent = `Semua Rute (${totalLegs} ruas)`;
    return;
  }

  const aIdx = route[focusLeg];
  const bIdx = route[focusLeg + 1];
  const aName = scenario.places[aIdx]?.short || String(aIdx);
  const bName = scenario.places[bIdx]?.short || String(bIdx);
  const roadLeg = activeTab === 'peta' ? getActiveRoadData(route, viewStateWithExtras())?.legs?.[focusLeg] : null;
  const dist = roadLeg ? roadLeg.distance : scenario.matrix?.[aIdx]?.[bIdx];
  const distText = Number.isFinite(dist)
    ? dist >= 1000
      ? `${(dist / 1000).toFixed(2)} km`
      : `${Math.round(dist)} m`
    : '-';
  stepInfo.textContent = `Langkah ${focusLeg + 1}/${totalLegs}: ${aName} -> ${bName} (${distText})`;
}

function renderBlockadeBar() {
  if (!blockadeInfo) return;
  blockadeInfo.innerHTML = '';

  const show = blockadeMode || blockades.length > 0;
  blockadeInfo.style.display = show ? '' : 'none';
  if (!show) return;

  if (blockadeMode) {
    const hint = document.createElement('span');
    hint.className = 'muted';
    hint.style.fontSize = '12px';
    hint.textContent = blockadeHintMsg || 'Klik tepat di ruas jalan pada peta untuk pasang blokade';
    blockadeInfo.appendChild(hint);
  }

  for (const b of blockades) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'block-chip';
    chip.title = 'Klik untuk menghapus blokade ini';
    chip.textContent = `${b.label} x`;
    chip.addEventListener('click', () => removeBlockadeById(b.id));
    blockadeInfo.appendChild(chip);
  }

  if (blockades.length > 0) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'tab-btn block-clear-btn';
    clearBtn.textContent = 'Reset Blokade';
    clearBtn.addEventListener('click', () => {
      blockades = [];
      blockedRoadData = null;
      blockadeHintMsg = '';
      renderBlockadeBar();
      recomputeAfterBlockadeChange();
    });
    blockadeInfo.appendChild(clearBtn);
  }
}

async function rebuildBlockedDataAndSolve(solveAfter = true, carPreserve = null) {
  const seq = ++blockadeSeq;
  const n = Number(nSlider.value);
  const places = PLACES.slice(0, n);
  if (!blockades.length) {
    blockedRoadData = null;
  } else {
    blockedRoadData = await computeBlockedRoadGraph(places, blockades);
    if (seq !== blockadeSeq) return;
  }
  if (solveAfter) {
    if (lastShown) {
      await runSolver(lastWhich, carPreserve);
    } else {
      const scenario = getScenario();
      renderActiveView(scenario, lastViewState);
      updateStepUI(scenario);
    }
  }
}

async function addStreetBlockadeAt(lat, lng) {
  const snapped = await snapRoadBarrier(lat, lng, 45);
  if (!snapped) {
    blockadeHintMsg = 'Terlalu jauh dari jalan (klik dalam 45 m dari jalan)';
    renderBlockadeBar();
    return;
  }
  blockadeHintMsg = '';
  const dup = blockades.some(
    b => Math.hypot((b.lat - snapped.lat) * 110540, (b.lng - snapped.lng) * 111320) < 15
  );
  if (dup) return;

  blockades.push({
    id: `blk-${Date.now()}-${blockades.length + 1}`,
    u: snapped.u,
    v: snapped.v,
    ux: snapped.ux,
    uy: snapped.uy,
    lat: snapped.lat,
    lng: snapped.lng,
    angle: snapped.angle,
    label: `Blokade #${blockades.length + 1}`,
  });
  renderBlockadeBar();
  await recomputeAfterBlockadeChange();
}

function removeBlockadeById(id) {
  const prevLen = blockades.length;
  blockades = blockades.filter(b => b.id !== id);
  if (blockades.length !== prevLen) {
    blockadeHintMsg = '';
    renderBlockadeBar();
    recomputeAfterBlockadeChange();
  }
}

async function recomputeAfterBlockadeChange() {
  focusLeg = -1;
  const resumeCar =
    carAnimHandle !== null || carWasRunningBeforeBarrier || Boolean(pendingCarPreserve?.resumeCar);
  carWasRunningBeforeBarrier = resumeCar;
  const savedLatLng = getCurrentCarLatLng();
  const savedProgress = carProgress;
  const preserveCar = Boolean(savedLatLng) || (savedProgress >= 0 && savedProgress <= 1);
  if (carAnimHandle !== null) {
    cancelAnimationFrame(carAnimHandle);
    carAnimHandle = null;
  }
  await rebuildBlockedDataAndSolve(
    true,
    preserveCar ? { preserveCar: true, resumeCar, savedLatLng, savedProgress } : null
  );
}

setMapHandlers({
  onMapClickBlockade: (lat, lng) => {
    addStreetBlockadeAt(lat, lng);
  },
  onRemoveBlockade: id => {
    removeBlockadeById(id);
  },
  onSelectFocusLeg: k => {
    const route = lastShown?.bestRoute || [];
    if (k < 0 || k >= route.length - 1) return;
    focusLeg = k;
    const scenario = getScenario();
    renderActiveView(scenario, lastViewState);
    updateStepUI(scenario);
    if (activeTab === 'peta') {
      fitFocusLeg(scenario.places, route, focusLeg);
    }
  },
  onRoadReady: () => {
    if (activeTab === 'peta' && animHandle === null && lastShown?.bestRoute?.length >= 2) {
      if (pendingCarPreserve) {
        const p = pendingCarPreserve;
        pendingCarPreserve = null;
        reanchorCarOnSpot(getScenario(), lastShown.bestRoute, p);
      } else if (pendingCarAutoStart) {
        pendingCarAutoStart = false;
        startCarAnimation(false);
      }
    }
  },
});

if (btnBlockadeMode) {
  btnBlockadeMode.addEventListener('click', () => {
    blockadeMode = !blockadeMode;
    blockadeHintMsg = '';
    btnBlockadeMode.classList.toggle('active', blockadeMode);
    btnBlockadeMode.setAttribute('aria-pressed', String(blockadeMode));
    btnBlockadeMode.textContent = blockadeMode ? 'Selesai Blokade' : 'Mode Blokade';
    renderBlockadeBar();
    const scenario = getScenario();
    renderActiveView(scenario, lastViewState);
  });
}

async function stepFocus(delta) {
  if (!lastShown || !lastShown.bestRoute || lastShown.bestRoute.length < 2) {
    await runSolver(lastWhich);
  }
  if (animHandle !== null) {
    finishPendingSearchDisplay(getScenario());
  }
  const route = lastShown?.bestRoute || [];
  if (route.length < 2) return;
  const totalLegs = route.length - 1;

  if (delta === 0) {
    focusLeg = -1;
  } else if (delta > 0) {
    focusLeg = focusLeg < totalLegs - 1 ? focusLeg + 1 : -1;
  } else {
    if (focusLeg === -1) focusLeg = totalLegs - 1;
    else focusLeg = focusLeg > 0 ? focusLeg - 1 : -1;
  }

  const scenario = getScenario();
  renderActiveView(scenario, lastViewState);
  updateStepUI(scenario);
  if (activeTab === 'peta') {
    if (focusLeg >= 0) fitFocusLeg(scenario.places, route, focusLeg);
    else fitMap(scenario.places);
  }
}

if (btnStepPrev) btnStepPrev.addEventListener('click', () => stepFocus(-1));
if (btnStepNext) btnStepNext.addEventListener('click', () => stepFocus(1));
if (btnStepAll) btnStepAll.addEventListener('click', () => stepFocus(0));

if (btnCarPlay) {
  btnCarPlay.addEventListener('click', async () => {
    if (carAnimHandle !== null || pendingCarAutoStart) {
      stopCarAnimation(false);
      return;
    }
    if (!lastShown || !lastShown.bestRoute || lastShown.bestRoute.length < 2) {
      await runSolver(lastWhich, { autoStartCar: true });
      return;
    }
    if (animHandle !== null) {
      finishPendingSearchDisplay(getScenario());
    }
    if (activeTab === 'peta' && !getActiveRoadData(lastShown.bestRoute, viewStateWithExtras())) {
      pendingCarAutoStart = true;
      setCarButtonState(false, false);
      renderActiveView(getScenario(), lastViewState);
      return;
    }
    startCarAnimation(false);
  });
}

function syncViewportSize(refitMap = false) {
  requestAnimationFrame(() => {
    const scenario = getScenario();
    if (activeTab === 'peta') {
      invalidateMap();
      if (refitMap) {
        if (focusLeg >= 0 && lastShown?.bestRoute?.length >= 2) {
          fitFocusLeg(scenario.places, lastShown.bestRoute, focusLeg);
        } else {
          fitMap(scenario.places);
        }
        needMapFit = false;
      }
    } else {
      drawGraph(canvas, scenario.points, scenario.matrix, viewStateWithExtras(lastViewState));
    }
  });
}

function isPanelFullscreen() {
  return (
    document.fullscreenElement === document.documentElement ||
    canvasPanel.classList.contains('is-fullscreen')
  );
}

function updateSizeButtons() {
  const expanded = canvasPanel.classList.contains('is-expanded');
  const isFs = isPanelFullscreen();
  document.body.classList.toggle('has-panel-fullscreen', isFs);
  if (btnExpand) {
    btnExpand.classList.toggle('active', expanded);
    btnExpand.setAttribute('aria-pressed', String(expanded));
    btnExpand.textContent = expanded ? 'Normal' : 'Perbesar';
  }
  if (btnFullscreen) {
    btnFullscreen.classList.toggle('active', isFs);
    btnFullscreen.setAttribute('aria-pressed', String(isFs));
    btnFullscreen.textContent = isFs ? 'Keluar Fullscreen' : 'Layar Penuh';
  }
}

if (btnExpand) {
  btnExpand.addEventListener('click', async () => {
    if (isPanelFullscreen()) {
      if (document.fullscreenElement === document.documentElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      }
      canvasPanel.classList.remove('is-fullscreen');
      canvasPanel.classList.add('is-expanded');
    } else {
      canvasPanel.classList.toggle('is-expanded');
    }
    updateSizeButtons();
    syncViewportSize(true);
  });
}

if (btnFullscreen) {
  btnFullscreen.addEventListener('click', async () => {
    const currentlyFs = isPanelFullscreen();
    if (currentlyFs) {
      if (document.fullscreenElement === document.documentElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      }
      canvasPanel.classList.remove('is-fullscreen');
    } else if (document.documentElement.requestFullscreen) {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        canvasPanel.classList.add('is-fullscreen');
      }
    } else {
      canvasPanel.classList.add('is-fullscreen');
    }
    updateSizeButtons();
    syncViewportSize(true);
  });
}

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement !== document.documentElement) {
    canvasPanel.classList.remove('is-fullscreen');
  }
  updateSizeButtons();
  syncViewportSize(true);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && canvasPanel.classList.contains('is-fullscreen')) {
    canvasPanel.classList.remove('is-fullscreen');
    updateSizeButtons();
    syncViewportSize(true);
  }
});

function switchTab(tab) {
  if (activeTab === tab) return;
  activeTab = tab;
  const toMap = tab === 'peta';
  tabGraf.classList.toggle('active', !toMap);
  tabPeta.classList.toggle('active', toMap);
  tabGraf.setAttribute('aria-pressed', String(!toMap));
  tabPeta.setAttribute('aria-pressed', String(toMap));
  grafWrap.style.display = toMap ? 'none' : '';
  petaWrap.style.display = toMap ? '' : 'none';
  grafLegend.style.display = toMap ? 'none' : '';
  petaLegend.style.display = toMap ? '' : 'none';
  if (mapLocations) mapLocations.style.display = toMap ? '' : 'none';

  const scenario = getScenario();
  if (toMap) {
    const route = lastShown?.bestRoute || [];
    if (carAnimHandle !== null && route.length >= 2 && !getActiveRoadData(route, viewStateWithExtras())) {
      cancelAnimationFrame(carAnimHandle);
      carAnimHandle = null;
      pendingCarAutoStart = true;
      setCarButtonState(false, false);
    }
    renderActiveView(scenario, lastViewState);
    if (animHandle !== null && activeTraceFrames && !preloadedMidAnim) {
      preloadedMidAnim = true;
      const seq = solveSeq;
      preloadRoadEdges(
        scenario.places,
        activeTraceFrames,
        null,
        blockedRoadData?.legGeometries || null
      ).then(() => {
        if (seq === solveSeq && activeTab === 'peta') {
          renderActiveView(scenario, lastViewState);
        }
      });
    }
    requestAnimationFrame(() => {
      invalidateMap();
      if (needMapFit) {
        fitMap(scenario.places);
        needMapFit = false;
      }
      updateStepUI(scenario);
    });
  } else {
    renderActiveView(scenario, lastViewState);
    updateStepUI(scenario);
  }
}

tabGraf.addEventListener('click', () => switchTab('graf'));
tabPeta.addEventListener('click', () => switchTab('peta'));

function cancelAnimation(resetCar = true) {
  solveSeq++;
  activeTraceFrames = null;
  preloadedMidAnim = false;
  if (animHandle !== null) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
  if (resetCar) stopCarAnimation(true);
}

function getScenario() {
  const n = Number(nSlider.value);
  const places = PLACES.slice(0, n);
  const matrix =
    blockades.length && blockedRoadData?.matrix?.length === n
      ? blockedRoadData.matrix.map(r => r.slice())
      : buildDistanceMatrix(places);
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

function renderMetrics(liveSearch = null) {
  if (liveSearch) {
    const { which, frame } = liveSearch;
    const isAwalOnly = which === 'awal';
    const iterCur = fmtNum(frame.iterations);
    const leafCur = fmtNum(frame.leafEvaluations);
    const skipCur = fmtNum(frame.skippedBranches);
    const bestCur = Number.isFinite(frame.bestCost) ? fmtDist(frame.bestCost) : 'Mencari...';
    const rows = [
      ['Iterasi Rekursif (Panggil dfs)', isAwalOnly ? iterCur : (lastDfsAwal ? fmtNum(lastDfsAwal.iterations) : '-'), isAwalOnly ? '-' : iterCur, 'Mencari...'],
      ['Evaluasi Rute Lengkap (Daun)', isAwalOnly ? leafCur : (lastDfsAwal ? fmtNum(lastDfsAwal.leafEvaluations) : '-'), isAwalOnly ? '-' : leafCur, 'Mencari...'],
      ['Cabang Dihentikan Awal', isAwalOnly ? '0' : (lastDfsAwal ? '0' : '-'), isAwalOnly ? '-' : skipCur, 'Aktif saat animasi'],
      ['Waktu Komputasi Murni', 'Mencari...', isAwalOnly ? '-' : 'Mencari...', '-'],
      ['Total Jarak Rute Optimal', isAwalOnly ? bestCur : '-', isAwalOnly ? '-' : bestCur, 'Simulasi berjalan'],
      ['Kompleksitas Waktu', 'O((n-1)! * n)', 'O((n-1)!) terburuk, rata-rata jauh lebih kecil', 'Turun drastis'],
    ];
    metricsBody.innerHTML = rows
      .map(
        ([label, bv, pv, diff]) => `
        <tr>
          <td>${label}</td>
          <td class="num">${bv}</td>
          <td class="num">${pv}</td>
          <td class="num muted">${diff}</td>
        </tr>`
      )
      .join('');
    return;
  }

  const b = lastDfsAwal;
  const p = lastDfsUbahan;
  if (!b && !p) {
    metricsBody.innerHTML = '<tr><td colspan="4" class="muted">Belum dijalankan</td></tr>';
    return;
  }

  const iterDiff = b && p && b.iterations > 0
    ? `${((1 - p.iterations / b.iterations) * 100).toFixed(2)}% lebih sedikit`
    : '-';
  const leafDiff = b && p && b.leafEvaluations > 0
    ? `${((1 - p.leafEvaluations / b.leafEvaluations) * 100).toFixed(2)}% berkurang`
    : '-';
  const timeDiff = b && p && p.elapsedMs > 0
    ? `${(b.elapsedMs / p.elapsedMs).toFixed(1)}x lebih cepat`
    : '-';
  const distParity =
    b && p
      ? !Number.isFinite(b.bestCost) && !Number.isFinite(p.bestCost)
        ? 'Terputus (Blokade)'
        : Math.abs(b.bestCost - p.bestCost) < 1e-6
          ? '100% Sama (Optimal)'
          : '-'
      : '-';

  const rows = [
    ['Iterasi Rekursif (Panggil dfs)', b ? fmtNum(b.iterations) : '-', p ? fmtNum(p.iterations) : '-', iterDiff],
    ['Evaluasi Rute Lengkap (Daun)', b ? fmtNum(b.leafEvaluations) : '-', p ? fmtNum(p.leafEvaluations) : '-', leafDiff],
    ['Cabang Dihentikan Awal', b ? fmtNum(b.skippedBranches) : '-', p ? fmtNum(p.skippedBranches) : '-', p ? 'Aktif via Cek Sisa Jarak' : '-'],
    ['Waktu Komputasi Murni', b ? `${b.elapsedMs.toFixed(3)} ms` : '-', p ? `${p.elapsedMs.toFixed(3)} ms` : '-', timeDiff],
    ['Total Jarak Rute Optimal', b ? fmtDist(b.bestCost) : '-', p ? fmtDist(p.bestCost) : '-', distParity],
    ['Kompleksitas Waktu', 'O((n-1)! * n)', 'O((n-1)!) terburuk, rata-rata jauh lebih kecil', 'Turun drastis'],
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

function finalizeSearchSummary(scenario, shown) {
  const routeNames = shown.bestRoute.map(idx => `${idx} (${scenario.places[idx].short})`).join(' -> ');
  const metricType = blockades.length ? 'Jarak Jalan Detour' : 'Total Haversine';
  routeSummary.textContent = `Rute Optimal: ${routeNames} | ${metricType}: ${fmtDist(shown.bestCost)}`;
  renderMetrics(null);
  updateStepUI(scenario);
}

function finishPendingSearchDisplay(scenario = getScenario()) {
  if (animHandle !== null) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
  activeTraceFrames = null;
  if (!lastShown || !lastShown.bestRoute?.length) return;
  const label =
    lastWhich === 'awal' ? `DFS Awal (N=${scenario.n})` : `DFS Ubahan (N=${scenario.n})`;
  finalizeSearchSummary(scenario, lastShown);
  renderActiveView(scenario, {
    bestRoute: lastShown.bestRoute,
    activePath: [],
    trailPaths: [],
    searching: false,
    modeLabel: label,
  });
}

function buildVisualTimeline(frames) {
  if (frames.length <= 120) return frames;
  const stride = Math.ceil(frames.length / 120);
  const picked = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (i === 0 || i === frames.length - 1 || i % stride === 0 || f.type === 'best') {
      picked.push(f);
    }
  }
  return picked;
}

function playFrames(scenario, frames, finalResult, modeLabel, onDone = null) {
  if (animHandle !== null) {
    cancelAnimationFrame(animHandle);
    animHandle = null;
  }
  if (!frames.length) {
    activeTraceFrames = null;
    finalizeSearchSummary(scenario, finalResult);
    renderActiveView(scenario, {
      bestRoute: finalResult.bestRoute,
      activePath: [],
      trailPaths: [],
      searching: false,
      modeLabel,
    });
    if (onDone) onDone();
    return;
  }

  const timeline = buildVisualTimeline(frames);
  const stepMs = frames.length <= 40 ? 115 : frames.length <= 120 ? 80 : 65;
  const trails = [];
  let idx = 0;
  let lastTickTs = 0;

  function pushTrail(path) {
    if (!path || path.length < 2) return;
    const prev = trails[trails.length - 1];
    if (prev && prev.length === path.length && prev.every((v, i) => v === path[i])) return;
    trails.push(path);
    if (trails.length > 3) trails.shift();
  }

  function renderStep(f, stepIdx) {
    const trailCopy = trails.slice();
    renderActiveView(scenario, {
      activePath: f.path,
      trailPaths: trailCopy,
      bestRoute: f.bestRoute,
      searching: true,
      modeLabel: `${modeLabel} | langkah ${stepIdx + 1}/${timeline.length}`,
    });
    const bestLive = Number.isFinite(f.bestCost) ? fmtDist(f.bestCost) : '-';
    routeSummary.textContent =
      `Mencari rute (${modeLabel}): langkah ${stepIdx + 1}/${timeline.length} | Iterasi ${fmtNum(f.iterations)} | Daun ${fmtNum(f.leafEvaluations)} | Terbaik sementara: ${bestLive}`;
    renderMetrics({ which: lastWhich, frame: f });
    pushTrail(f.path);
  }

  function loop(now) {
    if (lastTickTs && now - lastTickTs < stepMs) {
      animHandle = requestAnimationFrame(loop);
      return;
    }
    lastTickTs = now;
    const f = timeline[idx];
    renderStep(f, idx);
    idx++;
    if (idx < timeline.length) {
      animHandle = requestAnimationFrame(loop);
    } else {
      animHandle = null;
      activeTraceFrames = null;
      finalizeSearchSummary(scenario, finalResult);
      renderActiveView(scenario, {
        bestRoute: finalResult.bestRoute,
        activePath: [],
        trailPaths: [],
        searching: false,
        modeLabel,
      });
      if (onDone) onDone();
    }
  }
  animHandle = requestAnimationFrame(loop);
}

async function runSolver(which, carOpts = null) {
  const preserve = Boolean(carOpts?.preserveCar);
  cancelAnimation(!preserve);
  const seq = solveSeq;
  lastWhich = which;
  focusLeg = -1;

  if (blockades.length && (!blockedRoadData || blockedRoadData.matrix.length !== Number(nSlider.value))) {
    const places = PLACES.slice(0, Number(nSlider.value));
    blockedRoadData = await computeBlockedRoadGraph(places, blockades);
    if (seq !== solveSeq) return;
  }

  const scenario = getScenario();
  const { n, places, matrix } = scenario;
  const animate = playMode.value === 'animate' && !preserve;

  if (which === 'awal' || which === 'both') {
    lastDfsAwal = solveDfsAwal(matrix, { recordSteps: false });
  }
  if (which === 'ubahan' || which === 'both') {
    lastDfsUbahan = solveDfsUbahan(matrix, { recordSteps: false });
  }

  const shown = which === 'awal' ? lastDfsAwal : lastDfsUbahan;
  lastShown = shown;
  const label = which === 'awal' ? `DFS Awal (N=${n})` : `DFS Ubahan (N=${n})`;

  if (!Number.isFinite(shown.bestCost) || shown.bestRoute.length < 2) {
    if (preserve) {
      carLatLng = carOpts.savedLatLng || carLatLng;
      carBridge = null;
    }
    carWasRunningBeforeBarrier = false;
    pendingCarAutoStart = false;
    pendingCarPreserve = null;
    setCarButtonState(false, false);
    renderMetrics(null);
    routeSummary.textContent = `Tidak ada rute valid (graf terputus oleh ${blockades.length} blokade). Hapus blokade untuk menghitung ulang.`;
    renderActiveView(scenario, { bestRoute: [], activePath: [], trailPaths: [], searching: false, modeLabel: `${label} | Terputus` });
    updateStepUI(scenario);
    return;
  }

  if (animate) {
    const trace = which === 'awal'
      ? solveDfsAwal(matrix, { recordSteps: true, maxFrames: 1500 })
      : solveDfsUbahan(matrix, { recordSteps: true, maxFrames: 1500 });
    activeTraceFrames = trace.frames;
    if (stepInfo) stepInfo.textContent = 'Mencari rute...';
    if (activeTab === 'peta' && !blockades.length) {
      await preloadRoadEdges(places, trace.frames);
      if (seq !== solveSeq) return;
      preloadedMidAnim = true;
    }
    playFrames(scenario, trace.frames, shown, label, () => {
      if (!carOpts?.autoStartCar) return;
      if (activeTab === 'peta' && !getActiveRoadData(shown.bestRoute, viewStateWithExtras())) {
        pendingCarAutoStart = true;
        renderActiveView(scenario, lastViewState);
      } else {
        startCarAnimation(false);
      }
    });
  } else {
    finalizeSearchSummary(scenario, shown);
    renderActiveView(scenario, {
      bestRoute: shown.bestRoute,
      activePath: [],
      trailPaths: [],
      searching: false,
      modeLabel: label,
    });
    if (preserve) {
      await reanchorCarOnSpot(scenario, shown.bestRoute, carOpts);
    } else if (carOpts?.autoStartCar) {
      if (activeTab === 'peta' && !getActiveRoadData(shown.bestRoute, viewStateWithExtras())) {
        pendingCarAutoStart = true;
        renderActiveView(scenario, lastViewState);
      } else {
        startCarAnimation(false);
      }
    }
  }
}

async function updateScenarioView() {
  cancelAnimation(true);
  const n = Number(nSlider.value);
  focusLeg = -1;
  nValue.textContent = String(n);
  nDesc.textContent = `1 SPPG + ${n - 1} sekolah`;
  lastDfsAwal = null;
  lastDfsUbahan = null;
  lastShown = null;
  needMapFit = true;
  if (blockades.length) {
    blockedRoadData = await computeBlockedRoadGraph(PLACES.slice(0, n), blockades);
  } else {
    blockedRoadData = null;
  }
  const scenario = getScenario();
  const { places } = scenario;
  renderMetrics();
  renderBlockadeBar();
  updateStepUI(scenario);
  routeSummary.textContent = `Siap menguji N=${n} lokasi. Klik Bandingkan Keduanya untuk mulai.`;
  renderActiveView(scenario, { bestRoute: [], modeLabel: `Preview Lokasi (N=${n})` });
  if (activeTab === 'peta') {
    requestAnimationFrame(() => {
      invalidateMap();
      fitMap(places);
      needMapFit = false;
    });
  }
}

if (speedSlider && speedValue) {
  const syncSpeedUI = () => {
    const v = Math.max(5, Math.min(80, Number(speedSlider.value) || 21));
    speedValue.textContent = `${v} km/h`;
  };
  speedSlider.addEventListener('input', syncSpeedUI);
  syncSpeedUI();
}

nSlider.addEventListener('input', updateScenarioView);
btnDfsAwal.addEventListener('click', () => runSolver('awal'));
btnDfsUbahan.addEventListener('click', () => runSolver('ubahan'));
btnCompare.addEventListener('click', () => runSolver('both'));
window.addEventListener('resize', () => {
  const scenario = getScenario();
  if (activeTab === 'peta') {
    invalidateMap();
  } else {
    drawGraph(canvas, scenario.points, scenario.matrix, viewStateWithExtras(lastViewState));
  }
});

renderBlockadeBar();
updateScenarioView();
