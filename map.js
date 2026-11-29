import { PLACES, haversine } from './data.js';
import { drawCarSprite } from './canvas.js';
import { computeBlockedRoadGraph } from './roadRouter.js';

let map = null;
let mapRenderer = null;
let routeLayer = null;
let activeLayer = null;
let blockadeLayer = null;
let markerLayer = null;
let lastPlacesKey = '';
let currentPlaces = [];
let currentMatrix = [];
let currentState = {};
let markerById = new Map();
let zoomAnimating = false;
let roadFetchSeq = 0;
let pendingOsrmKey = '';
let handlers = {};

// vibekit: in-memory route caches assume static PLACES coords per session, replace with LRU if arbitrary user coords are added
const roadCache = new Map();
const pairRoadCache = new Map();
let localFallbackGeoms = null;
let localFallbackN = 0;

async function ensureLocalFallbackGeoms(places) {
  if (localFallbackGeoms && localFallbackN === places.length) return localFallbackGeoms;
  const { legGeometries } = await computeBlockedRoadGraph(places, []);
  localFallbackGeoms = legGeometries;
  localFallbackN = places.length;
  return localFallbackGeoms;
}

function getSearchEdgeLatLngs(u, v, state) {
  const key = `${u}->${v}`;
  const blockedMap = state?.blockades?.length ? state?.blockedLegGeometries : null;
  if (blockedMap?.get(key)?.latlngs?.length >= 2) return blockedMap.get(key).latlngs;
  if (pairRoadCache.get(key)?.latlngs?.length >= 2) return pairRoadCache.get(key).latlngs;
  if (localFallbackGeoms?.get(key)?.latlngs?.length >= 2) return localFallbackGeoms.get(key).latlngs;
  return null;
}

const CENTER_LAT = PLACES.reduce((s, p) => s + p.lat, 0) / PLACES.length;
const CENTER_LNG = PLACES.reduce((s, p) => s + p.lng, 0) / PLACES.length;

export const LEG_COLORS = [
  '#3b82f6',
  '#ef4444',
  '#22c55e',
  '#a855f7',
  '#f97316',
  '#ec4899',
  '#06b6d4',
  '#eab308',
  '#6366f1',
  '#84cc16',
];
export const RETURN_LEG_COLOR = '#14b8a6';

const BADGE_COLORS = [
  '#1d4ed8',
  '#dc2626',
  '#15803d',
  '#7e22ce',
  '#c2410c',
  '#be185d',
  '#0e7490',
  '#a16207',
  '#4338ca',
  '#4d7c0f',
];
const RETURN_BADGE_COLOR = '#0f766e';

export function legColor(legIdx, totalLegs) {
  if (legIdx === totalLegs - 1) return RETURN_LEG_COLOR;
  return LEG_COLORS[legIdx % LEG_COLORS.length];
}

export function badgeColor(legIdx, totalLegs) {
  if (legIdx === totalLegs - 1) return RETURN_BADGE_COLOR;
  return BADGE_COLORS[legIdx % BADGE_COLORS.length];
}

export function setMapHandlers(newHandlers) {
  handlers = newHandlers || {};
}

function formatLegDist(m) {
  if (!Number.isFinite(m)) return '-';
  return m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${Math.round(m)}m`;
}

function dedupeLatLngs(pts) {
  const out = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - pt[0]) > 1e-6 || Math.abs(prev[1] - pt[1]) > 1e-6) {
      out.push(pt);
    }
  }
  return out;
}

async function fetchOsrmWalk(places, walkIndices) {
  const coordsParam = walkIndices
    .map(i => `${places[i].lng.toFixed(6)},${places[i].lat.toFixed(6)}`)
    .join(';');
  const url =
    `https://router.project-osrm.org/route/v1/driving/${coordsParam}` +
    '?overview=full&geometries=geojson&steps=true&continue_straight=false';

  const res = await fetch(url);
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes?.length) {
    throw new Error(`OSRM status: ${data.code || 'empty'}`);
  }

  const route = data.routes[0];
  const legs = route.legs.map((leg, k) => {
    const u = walkIndices[k];
    const v = walkIndices[k + 1];
    const stepPts = leg.steps.flatMap(step =>
      (step.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng])
    );
    const latlngs = dedupeLatLngs(stepPts);
    const legObj = { latlngs, distance: leg.distance };
    pairRoadCache.set(`${u}->${v}`, legObj);
    return legObj;
  });

  return { totalDist: route.distance, legs };
}

export function getActiveRoadData(routeIndices, state = currentState) {
  if (!routeIndices || routeIndices.length < 2) return null;

  // Prefer blocked road-graph paths whenever physical road blockades are active
  const blockedMap = state?.blockedLegGeometries;
  if (state?.blockades?.length && blockedMap) {
    const legs = [];
    let totalDist = 0;
    for (let k = 0; k < routeIndices.length - 1; k++) {
      const leg = blockedMap.get(`${routeIndices[k]}->${routeIndices[k + 1]}`);
      if (!leg) return null;
      legs.push(leg);
      totalDist += leg.distance;
    }
    return { totalDist, legs, isBlockedGraph: true };
  }

  const key = routeIndices.join(',');
  if (roadCache.has(key)) return roadCache.get(key);

  const legs = [];
  let totalDist = 0;
  for (let k = 0; k < routeIndices.length - 1; k++) {
    const leg = pairRoadCache.get(`${routeIndices[k]}->${routeIndices[k + 1]}`);
    if (!leg) return null;
    legs.push(leg);
    totalDist += leg.distance;
  }
  const built = { totalDist, legs };
  roadCache.set(key, built);
  return built;
}

async function fetchRoadRoute(places, routeIndices) {
  const key = routeIndices.join(',');
  if (roadCache.has(key)) return roadCache.get(key);
  const cached = getActiveRoadData(routeIndices, { blockades: [] });
  if (cached) return cached;

  const result = await fetchOsrmWalk(places, routeIndices);
  roadCache.set(key, result);
  return result;
}

function chainEdgesIntoWalks(edgeKeys, maxLegs = 18) {
  const remaining = new Set(edgeKeys);
  const walks = [];
  while (remaining.size) {
    const first = remaining.values().next().value;
    remaining.delete(first);
    const [u, v] = first.split('->').map(Number);
    const walk = [u, v];

    while (walk.length - 1 < maxLegs) {
      const tail = walk[walk.length - 1];
      let nextEdge = null;
      for (const e of remaining) {
        if (e.startsWith(`${tail}->`)) {
          nextEdge = e;
          break;
        }
      }
      if (nextEdge) {
        remaining.delete(nextEdge);
        walk.push(Number(nextEdge.split('->')[1]));
        continue;
      }

      const head = walk[0];
      let prevEdge = null;
      for (const e of remaining) {
        if (e.endsWith(`->${head}`)) {
          prevEdge = e;
          break;
        }
      }
      if (prevEdge) {
        remaining.delete(prevEdge);
        walk.unshift(Number(prevEdge.split('->')[0]));
        continue;
      }
      break;
    }
    walks.push(walk);
  }
  return walks;
}

export async function preloadRoadEdges(places, _frames, _onProgress, blockedGeoms = null) {
  if (blockedGeoms) return;
  await ensureLocalFallbackGeoms(places).catch(() => {});
}

function canonicalOrder(a, b) {
  const aKey = `${a[0].toFixed(5)},${a[1].toFixed(5)}`;
  const bKey = `${b[0].toFixed(5)},${b[1].toFixed(5)}`;
  return aKey <= bKey ? [a, b, `${aKey}|${bKey}`] : [b, a, `${bKey}|${aKey}`];
}

function pointSegDistM(lat, lng, a, b) {
  const ky = 110540;
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const ax = (a[1] - lng) * kx;
  const ay = (a[0] - lat) * ky;
  const dx = (b[1] - a[1]) * kx;
  const dy = (b[0] - a[0]) * ky;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Identify overlapping sub-segments across legs so shared road stretches split 50/50 side-by-side
function getSplitSegments(roadData) {
  if (!roadData?.legs?.length) return [];
  if (roadData._splitSegments) return roadData._splitSegments;

  const segs = [];
  const exactMap = new Map();
  const grid = new Map();

  for (let k = 0; k < roadData.legs.length; k++) {
    const pts = roadData.legs[k]?.latlngs || [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7) continue;
      const [canonA, canonB, key] = canonicalOrder(a, b);
      const midLat = (a[0] + b[0]) / 2;
      const midLng = (a[1] + b[1]) / 2;
      const dx = (b[1] - a[1]) * Math.cos((midLat * Math.PI) / 180);
      const dy = b[0] - a[0];
      const len = Math.hypot(dx, dy) || 1;
      const seg = { k, a, b, canonA, canonB, key, midLat, midLng, ux: dx / len, uy: dy / len };
      segs.push(seg);

      if (!exactMap.has(key)) exactMap.set(key, new Set());
      exactMap.get(key).add(k);

      const gx = Math.round(midLat * 2000);
      const gy = Math.round(midLng * 2000);
      const gKey = `${gx},${gy}`;
      if (!grid.has(gKey)) grid.set(gKey, []);
      grid.get(gKey).push(seg);
    }
  }

  for (const seg of segs) {
    const owners = new Set(exactMap.get(seg.key));
    const gx = Math.round(seg.midLat * 2000);
    const gy = Math.round(seg.midLng * 2000);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = grid.get(`${gx + ox},${gy + oy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (other.k === seg.k || owners.has(other.k)) continue;
          const dot = Math.abs(seg.ux * other.ux + seg.uy * other.uy);
          if (dot < 0.88) continue;
          if (pointSegDistM(seg.midLat, seg.midLng, other.a, other.b) <= 8) {
            owners.add(other.k);
          }
        }
      }
    }
    seg.owners = [...owners].sort((x, y) => x - y);
  }

  roadData._splitSegments = segs;
  return segs;
}

function sliceRemainingBridge(pts, startDistM) {
  const m = buildPathCumMetrics(pts);
  if (!m || m.pts.length < 2) return pts || [];
  const target = Math.min(m.total, Math.max(0, startDistM || 0));
  if (target <= 0.1) return m.pts;
  let lo = 0;
  let hi = m.cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (m.cum[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  const segLen = m.cum[lo + 1] - m.cum[lo];
  const frac = segLen > 0 ? (target - m.cum[lo]) / segLen : 0;
  const a = m.pts[lo];
  const b = m.pts[lo + 1];
  const startPt = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
  return [startPt, ...m.pts.slice(lo + 1)];
}

function drawSplitRouteCanvas(roadData, focusLeg, state = currentState) {
  const routeCanvas = document.getElementById('mapRouteCanvas');
  if (!routeCanvas) return;
  const ctx = routeCanvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const width = routeCanvas.clientWidth;
  const height = routeCanvas.clientHeight;
  if (!width || !height) return;

  if (routeCanvas.width !== Math.round(width * dpr) || routeCanvas.height !== Math.round(height * dpr)) {
    routeCanvas.width = Math.round(width * dpr);
    routeCanvas.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const bridgePts = state?.carBridge?.latlngs?.length >= 2 ? sliceRemainingBridge(state.carBridge.latlngs, state.carBridgeDist) : null;
  if (!map || zoomAnimating || (!roadData?.legs?.length && !bridgePts)) return;

  if (roadData?.legs?.length) {
    const totalLegs = roadData.legs.length;
    const isSearching = Boolean(state?.searching);
    const hasFocus = !isSearching && focusLeg >= 0 && focusLeg < totalLegs;
    const segs = getSplitSegments(roadData);

    // Project vertices once per redraw
    const projSegs = segs.map(seg => {
      const pa = map.latLngToContainerPoint(seg.a);
      const pb = map.latLngToContainerPoint(seg.b);
      const ca = map.latLngToContainerPoint(seg.canonA);
      const cb = map.latLngToContainerPoint(seg.canonB);
      const dx = cb.x - ca.x;
      const dy = cb.y - ca.y;
      const len = Math.hypot(dx, dy) || 1;
      return {
        ...seg,
        ax: pa.x,
        ay: pa.y,
        bx: pb.x,
        by: pb.y,
        nx: -dy / len,
        ny: dx / len,
      };
    });

    if (isSearching) {
      // Mask colorful solution legs during active DFS playback so search trail stands out
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = '#6b7280';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([6, 5]);
      for (const s of projSegs) {
        ctx.beginPath();
        ctx.moveTo(s.ax, s.ay);
        ctx.lineTo(s.bx, s.by);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // Pass 1: dark outer casing (drawn once per segment so overlapping lanes share clean outer border)
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const s of projSegs) {
        const focused = !hasFocus || s.k === focusLeg;
        if (hasFocus && !focused && s.owners.includes(focusLeg)) continue;
        ctx.save();
        ctx.globalAlpha = focused ? 0.94 : 0.2;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = s.owners.length > 1 ? 10 : hasFocus && focused ? 10.5 : 8.5;
        ctx.beginPath();
        ctx.moveTo(s.ax, s.ay);
        ctx.lineTo(s.bx, s.by);
        ctx.stroke();
        ctx.restore();
      }

      // Pass 2: colored lane strokes (dimmed legs first, focused leg last on top)
      const passes = hasFocus ? [false, true] : [true];
      for (const drawFocusedPass of passes) {
        for (const s of projSegs) {
          const isFocused = !hasFocus || s.k === focusLeg;
          if (hasFocus && isFocused !== drawFocusedPass) continue;

          const isReturn = s.k === totalLegs - 1;
          const count = s.owners.length;
          const laneIdx = s.owners.indexOf(s.k);
          let offsetPx = 0;
          let strokeW = hasFocus && isFocused ? 6 : 5;

          if (count >= 2) {
            const totalBand = hasFocus && isFocused ? 7.2 : 6.4;
            strokeW = Math.max(2, totalBand / count);
            offsetPx = (laneIdx - (count - 1) / 2) * strokeW;
          }

          ctx.save();
          ctx.globalAlpha = isFocused ? 1 : 0.22;
          ctx.strokeStyle = legColor(s.k, totalLegs);
          ctx.lineWidth = strokeW;
          // Keep overlapping shared halves solid so both colors read cleanly 50/50
          if (isReturn && count === 1) ctx.setLineDash([10, 6]);
          ctx.beginPath();
          ctx.moveTo(s.ax + s.nx * offsetPx, s.ay + s.ny * offsetPx);
          ctx.lineTo(s.bx + s.nx * offsetPx, s.by + s.ny * offsetPx);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  // Active vehicle detour connector bridge from current spot onto recomputed route
  if (bridgePts && bridgePts.length >= 2) {
    const pxPts = bridgePts.map(pt => map.latLngToContainerPoint(pt));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(pxPts[0].x, pxPts[0].y);
    for (let i = 1; i < pxPts.length; i++) ctx.lineTo(pxPts[i].x, pxPts[i].y);
    ctx.stroke();

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pxPts[0].x, pxPts[0].y);
    for (let i = 1; i < pxPts.length; i++) ctx.lineTo(pxPts[i].x, pxPts[i].y);
    ctx.stroke();
    ctx.restore();
  }
}

function popupHtml(place, isDepot, stopOrder, totalLegs) {
  const legColorHex = stopOrder > 0 ? badgeColor(stopOrder - 1, totalLegs) : '#1d4ed8';
  const titleColor = isDepot ? '#b45309' : legColorHex;
  const roleLabel = isDepot ? 'Depot SPPG (Titik Awal & Akhir)' : `Sekolah (Indeks ${place.id})`;
  const orderLine = stopOrder > 0 ? `<br><span>Urutan Kunjungan: Ke-${stopOrder}</span>` : '';
  return `<div style="font-family:'Outfit',system-ui,sans-serif;min-width:160px;font-size:12px;color:#111827;line-height:1.45">
    <strong style="color:${titleColor};font-size:13px">${place.name}</strong><br>
    <span style="color:#374151">${roleLabel}</span>${orderLine}<br>
    <span style="color:#4b5563">${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}</span>
  </div>`;
}

function boxesOverlap(a, b, pad = 4) {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

function drawSearchPathOnOverlay(ctx, path, state, color, width, alpha, dash = []) {
  if (!path || path.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (let k = 0; k < path.length - 1; k++) {
    const pts = getSearchEdgeLatLngs(path[k], path[k + 1], state);
    if (!pts || pts.length < 2) continue;
    const p0 = map.latLngToContainerPoint(pts[0]);
    ctx.moveTo(p0.x, p0.y);
    for (let i = 1; i < pts.length; i++) {
      const pi = map.latLngToContainerPoint(pts[i]);
      ctx.lineTo(pi.x, pi.y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawOverlay() {
  const bestRoute = currentState.bestRoute || [];
  const isSearching = Boolean(currentState.searching);
  const focusLeg = !isSearching && Number.isInteger(currentState.focusLeg) ? currentState.focusLeg : -1;
  const roadData = bestRoute.length >= 2 ? getActiveRoadData(bestRoute, currentState) : null;
  drawSplitRouteCanvas(roadData, focusLeg, currentState);

  const overlay = document.getElementById('mapOverlayCanvas');
  if (!overlay) return;
  const ctx = overlay.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const width = overlay.clientWidth;
  const height = overlay.clientHeight;
  if (!width || !height) return;

  if (overlay.width !== Math.round(width * dpr) || overlay.height !== Math.round(height * dpr)) {
    overlay.width = Math.round(width * dpr);
    overlay.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  if (!map || zoomAnimating || !currentPlaces.length) return;

  const activePath = currentState.activePath || [];
  const trailPaths = currentState.trailPaths || [];
  const activeHead = activePath.length ? activePath[activePath.length - 1] : -1;
  const hasFocus = !isSearching && focusLeg >= 0 && bestRoute.length >= 2 && focusLeg < bestRoute.length - 1;
  const focusA = hasFocus ? bestRoute[focusLeg] : -1;
  const focusB = hasFocus ? bestRoute[focusLeg + 1] : -1;

  // Fading DFS search ghost trails + active branch drawn on TOP (#mapOverlayCanvas z-index: 410)
  const trailAlphas = [0.18, 0.32, 0.48];
  for (let tIdx = 0; tIdx < trailPaths.length; tIdx++) {
    drawSearchPathOnOverlay(ctx, trailPaths[tIdx], currentState, '#60a5fa', 3.5, trailAlphas[Math.min(tIdx, trailAlphas.length - 1)]);
  }
  if (activePath.length >= 2) {
    drawSearchPathOnOverlay(ctx, activePath, currentState, '#111827', 7, 0.92);
    drawSearchPathOnOverlay(ctx, activePath, currentState, '#2563eb', 4, 1);
  }

  const placed = [];
  const screenPts = currentPlaces.map(p => {
    const pt = map.latLngToContainerPoint([p.lat, p.lng]);
    const r = p.id === 0 ? 13 : 11;
    placed.push({ x: pt.x - r, y: pt.y - r, w: r * 2, h: r * 2 });
    return { place: p, x: pt.x, y: pt.y, r };
  });

  const minLeft = width <= 640 ? 64 : 48;
  const maxBottom = width <= 800 ? height - 48 : height - 24;

  if (activeHead >= 0 && screenPts[activeHead]) {
    const hp = screenPts[activeHead];
    ctx.beginPath();
    ctx.arc(hp.x, hp.y, hp.r + 6, 0, Math.PI * 2);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hp.x, hp.y, hp.r + 6, 0, Math.PI * 2);
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Leg distance badges positioned on street curve midpoints (shown once final route resolves)
  if (!isSearching && bestRoute.length >= 2 && roadData?.legs?.length) {
    const totalLegs = bestRoute.length - 1;
    ctx.font = '600 10px Outfit, system-ui, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let k = 0; k < totalLegs; k++) {
      if (hasFocus && k !== focusLeg) continue;
      const a = screenPts[bestRoute[k]];
      const b = screenPts[bestRoute[k + 1]];
      const roadLeg = roadData.legs[k];
      if (!a || !b || !roadLeg?.latlngs?.length) continue;
      if (!hasFocus && Math.hypot(a.x - b.x, a.y - b.y) < 40) continue;

      const midLatLng = roadLeg.latlngs[Math.floor(roadLeg.latlngs.length / 2)];
      const midPx = map.latLngToContainerPoint(midLatLng);
      const text = formatLegDist(roadLeg.distance);
      const tw = ctx.measureText(text).width + 10;
      const box = { x: midPx.x - tw / 2, y: midPx.y - 9, w: tw, h: 18 };
      if (box.x < minLeft || box.x + box.w > width - 4 || box.y < 36 || box.y + box.h > maxBottom) continue;
      if (placed.some(p => boxesOverlap(box, p, 3))) continue;
      placed.push(box);

      const color = legColor(k, totalLegs);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = '#111827';
      ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2 + 0.5);
    }
  }

  // Roadblock barriers perpendicular to snapped road
  const blockades = currentState.blockades || [];
  for (const b of blockades) {
    const bp = map.latLngToContainerPoint([b.lat, b.lng]);
    ctx.save();
    ctx.translate(bp.x, bp.y);
    ctx.rotate(Number.isFinite(b.angle) ? b.angle : -0.45);
    ctx.fillStyle = '#111827';
    ctx.fillRect(-15, -5.5, 30, 11);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-13, -4, 26, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-8, -4, 5, 8);
    ctx.fillRect(3, -4, 5, 8);
    ctx.restore();
    placed.push({ x: bp.x - 15, y: bp.y - 10, w: 30, h: 20 });
  }

  // Non-overlapping short place labels
  ctx.font = '600 11px Outfit, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const item of screenPts) {
    const isFocused = !hasFocus || item.place.id === focusA || item.place.id === focusB;
    if (hasFocus && !isFocused) continue;
    const label = item.place.short;
    const tw = ctx.measureText(label).width + 10;
    const th = 18;
    const gap = item.r + 5;
    const candidates = [
      { x: item.x + gap, y: item.y - th / 2, w: tw, h: th },
      { x: item.x - gap - tw, y: item.y - th / 2, w: tw, h: th },
      { x: item.x - tw / 2, y: item.y - gap - th, w: tw, h: th },
      { x: item.x - tw / 2, y: item.y + gap, w: tw, h: th },
    ];
    for (const box of candidates) {
      if (box.x < minLeft || box.x + box.w > width - 6 || box.y < 38 || box.y + box.h > maxBottom) continue;
      if (placed.some(p => boxesOverlap(box, p, 3))) continue;
      placed.push(box);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = hasFocus ? '#2563eb' : '#d1d5db';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = '#111827';
      ctx.fillText(label, box.x + box.w / 2, box.y + box.h / 2 + 0.5);
      break;
    }
  }

  // Node IDs inside every circle marker
  ctx.font = '700 10px Outfit, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const item of screenPts) {
    const isDepot = item.place.id === 0;
    const isFocused = !hasFocus || item.place.id === focusA || item.place.id === focusB;
    ctx.save();
    ctx.globalAlpha = isFocused ? 1 : 0.4;
    ctx.fillStyle = isDepot ? '#111827' : '#ffffff';
    ctx.fillText(isDepot ? 'S0' : String(item.place.id), item.x, item.y + 0.5);
    ctx.restore();
  }

  // Moving or paused delivery vehicle along bridge/street coordinates
  const carPos = getRenderedCarSample(roadData, currentState);
  if (carPos) {
    const p1 = map.latLngToContainerPoint(carPos.latlng);
    const p2 = carPos.nextLatLng ? map.latLngToContainerPoint(carPos.nextLatLng) : p1;
    const angle = Math.hypot(p2.x - p1.x, p2.y - p1.y) > 0.2 ? Math.atan2(p2.y - p1.y, p2.x - p1.x) : 0;
    drawCarSprite(ctx, p1.x, p1.y, angle);
  }
}

function buildPathCumMetrics(pts) {
  if (!pts || pts.length < 2) return null;
  const cum = [0];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += haversine(
      { lat: pts[i][0], lng: pts[i][1] },
      { lat: pts[i + 1][0], lng: pts[i + 1][1] }
    );
    cum.push(total);
  }
  return { pts, cum, total };
}

export function getRouteRoadMetrics(roadData) {
  if (!roadData?.legs?.length) return null;
  if (roadData._cumMetrics) return roadData._cumMetrics;
  const allPts = [];
  for (const leg of roadData.legs) {
    if (!leg?.latlngs?.length) continue;
    for (const pt of leg.latlngs) {
      const prev = allPts[allPts.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) allPts.push(pt);
    }
  }
  const metrics = buildPathCumMetrics(allPts);
  roadData._cumMetrics = metrics;
  return metrics;
}

export function samplePolylineAtMeters(ptsOrMetrics, distMeters) {
  const m = Array.isArray(ptsOrMetrics) ? buildPathCumMetrics(ptsOrMetrics) : ptsOrMetrics;
  if (!m || m.pts.length < 2) return null;
  if (m.total <= 0) return { latlng: m.pts[0], nextLatLng: m.pts[1], total: 0, clampedDist: 0 };

  const target = Math.min(m.total, Math.max(0, distMeters));
  let lo = 0;
  let hi = m.cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (m.cum[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  const segLen = m.cum[lo + 1] - m.cum[lo];
  const frac = segLen > 0 ? (target - m.cum[lo]) / segLen : 0;
  const a = m.pts[lo];
  const b = m.pts[lo + 1];
  return {
    latlng: [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac],
    nextLatLng: b,
    total: m.total,
    clampedDist: target,
  };
}

export function projectLatLngOntoRoad(roadData, latlng, hintProgress = -1) {
  const metrics = getRouteRoadMetrics(roadData);
  if (!metrics || !latlng) return null;
  const { pts, cum, total } = metrics;
  const ky = 110540;
  const kx = Math.cos((latlng[0] * Math.PI) / 180) * 111320;
  let bestDistM = Infinity;
  const candidates = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ax = (a[1] - latlng[1]) * kx;
    const ay = (a[0] - latlng[0]) * ky;
    const dx = (b[1] - a[1]) * kx;
    const dy = (b[0] - a[0]) * ky;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dM = Math.hypot(ax + t * dx, ay + t * dy);
    const cumDist = cum[i] + t * (cum[i + 1] - cum[i]);
    const pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (dM < bestDistM) bestDistM = dM;
    candidates.push({ dM, cumDist, pt });
  }

  let picked = candidates[0] || { dM: 0, cumDist: 0, pt: pts[0] };
  const useHint = Number.isFinite(hintProgress) && hintProgress >= 0 && hintProgress <= 1 && total > 0;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (c.dM > bestDistM + 12) continue;
    const progGap = useHint ? Math.abs(c.cumDist / total - hintProgress) : 0;
    const score = useHint ? progGap * 1000 + c.dM * 0.25 : c.dM;
    if (score < bestScore) {
      bestScore = score;
      picked = c;
    }
  }
  return {
    distMeters: picked.cumDist,
    snapDistM: picked.dM,
    closestLatLng: picked.pt,
    totalMeters: total,
  };
}

function getRenderedCarSample(roadData, state) {
  if (state?.carBridge?.latlngs?.length >= 2 && Number.isFinite(state.carBridgeDist)) {
    const sample = samplePolylineAtMeters(state.carBridge.latlngs, state.carBridgeDist);
    if (sample) return sample;
  }
  if (Number.isFinite(state?.carDistMeters) && state.carDistMeters >= 0 && roadData?.legs?.length) {
    const metrics = getRouteRoadMetrics(roadData);
    if (metrics) return samplePolylineAtMeters(metrics, state.carDistMeters);
  }
  const carProgress = state?.carProgress ?? -1;
  if (carProgress >= 0 && carProgress <= 1 && roadData?.legs?.length) {
    const metrics = getRouteRoadMetrics(roadData);
    if (metrics) return samplePolylineAtMeters(metrics, carProgress * metrics.total);
  }
  if (state?.carLatLng) {
    return { latlng: state.carLatLng, nextLatLng: state.carLatLng };
  }
  return null;
}

export function sampleCarOnRoad(roadData, progress) {
  const metrics = getRouteRoadMetrics(roadData);
  if (!metrics) return null;
  return samplePolylineAtMeters(metrics, Math.min(1, Math.max(0, progress)) * metrics.total);
}

function updateBadge(text) {
  const badgeEl = document.getElementById('mapStatusBadge');
  if (!badgeEl) return;
  badgeEl.textContent = text;
  badgeEl.style.display = text ? '' : 'none';
}

function bindHitPolylines(places, bestRoute, roadData) {
  routeLayer.clearLayers();
  if (!bestRoute || bestRoute.length < 2 || !roadData?.legs?.length) return;

  const totalLegs = bestRoute.length - 1;
  for (let k = 0; k < totalLegs; k++) {
    const pts = roadData.legs[k]?.latlngs;
    if (!pts || pts.length < 2) continue;
    const isReturn = k === totalLegs - 1;
    const aPlace = places[bestRoute[k]];
    const bPlace = places[bestRoute[k + 1]];
    const dist = roadData.legs[k].distance;

    const hit = L.polyline(pts, {
      renderer: mapRenderer,
      color: legColor(k, totalLegs),
      weight: 14,
      opacity: 0,
    });
    const labelPrefix = isReturn ? 'Pulang' : `Ke-${k + 1}`;
    hit.bindTooltip(
      `${labelPrefix}: ${aPlace.short} -> ${bPlace.short} (${formatLegDist(dist)})`,
      { sticky: true, className: 'map-label' }
    );
    hit.on('click', ev => {
      L.DomEvent.stopPropagation(ev);
      if (currentState.blockadeMode) {
        if (handlers.onMapClickBlockade) {
          handlers.onMapClickBlockade(ev.latlng.lat, ev.latlng.lng);
        }
      } else if (handlers.onSelectFocusLeg) {
        handlers.onSelectFocusLeg(k);
      }
    });
    routeLayer.addLayer(hit);
  }
}

function drawActiveRoadPath(_activePath, _state) {
  if (activeLayer) activeLayer.clearLayers();
}

function syncBlockadeMarkers(blockades) {
  blockadeLayer.clearLayers();
  for (const b of blockades) {
    const hit = L.circleMarker([b.lat, b.lng], {
      renderer: mapRenderer,
      radius: 12,
      fillColor: '#dc2626',
      color: '#ffffff',
      weight: 1.5,
      fillOpacity: 0.01,
      opacity: 0.01,
    });
    hit.bindTooltip(`${b.label} (klik untuk hapus)`, {
      direction: 'top',
      offset: [0, -8],
      className: 'map-label',
    });
    hit.on('click', ev => {
      L.DomEvent.stopPropagation(ev);
      if (handlers.onRemoveBlockade) handlers.onRemoveBlockade(b.id);
    });
    blockadeLayer.addLayer(hit);
  }
}

function ensureMap() {
  if (map) return true;
  if (typeof L === 'undefined') {
    const el = document.getElementById('osmMap');
    if (el && !el.querySelector('.map-fallback')) {
      el.innerHTML =
        '<div class="map-fallback">Peta OpenStreetMap tidak dapat dimuat (pustaka Leaflet tidak tersedia).</div>';
    }
    return false;
  }

  mapRenderer = L.canvas({ padding: 0.5 });
  map = L.map('osmMap', { renderer: mapRenderer }).setView([CENTER_LAT, CENTER_LNG], 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  }).addTo(map);

  routeLayer = L.layerGroup().addTo(map);
  activeLayer = L.layerGroup().addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  blockadeLayer = L.layerGroup().addTo(map);

  map.on('click', ev => {
    if (!currentState.blockadeMode) return;
    if (handlers.onMapClickBlockade) {
      handlers.onMapClickBlockade(ev.latlng.lat, ev.latlng.lng);
    }
  });

  map.on('zoomstart', () => {
    zoomAnimating = true;
    drawOverlay();
  });
  map.on('zoomend move viewreset resize', () => {
    zoomAnimating = false;
    drawOverlay();
  });
  return true;
}

function syncLocationChips(places, stopMap, totalLegs) {
  const container = document.getElementById('mapLocations');
  if (!container) return;
  container.innerHTML = '';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'loc-chip reset-chip';
  resetBtn.textContent = 'Reset Zoom';
  resetBtn.addEventListener('click', () => {
    if (map) map.closePopup();
    fitMap(currentPlaces);
  });
  container.appendChild(resetBtn);

  for (const place of places) {
    const isDepot = place.id === 0;
    const stopOrder = stopMap.get(place.id) || 0;
    const destColor = stopOrder > 0 ? badgeColor(stopOrder - 1, totalLegs) : null;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `loc-chip${isDepot ? ' depot' : ''}`;
    btn.title = place.name;
    if (destColor) btn.style.borderColor = destColor;

    const badge = document.createElement('span');
    badge.className = 'loc-badge';
    badge.textContent = isDepot ? 'S0' : String(place.id);
    if (destColor) badge.style.background = destColor;
    btn.appendChild(badge);

    const nameSpan = document.createElement('span');
    nameSpan.textContent = place.short;
    btn.appendChild(nameSpan);

    if (stopOrder > 0) {
      const ordSpan = document.createElement('span');
      ordSpan.className = 'loc-order';
      ordSpan.style.color = '#111827';
      ordSpan.textContent = `#${stopOrder}`;
      btn.appendChild(ordSpan);
    }

    btn.addEventListener('click', () => {
      if (!map) return;
      map.setView([place.lat, place.lng], Math.max(map.getZoom(), 16), { animate: false });
      const marker = markerById.get(place.id);
      if (marker) marker.openPopup();
    });
    container.appendChild(btn);
  }
}

function syncMarkers(places, bestRoute, focusLeg = -1) {
  markerLayer.clearLayers();
  markerById = new Map();

  const totalLegs = bestRoute.length >= 2 ? bestRoute.length - 1 : 0;
  const hasFocus = focusLeg >= 0 && focusLeg < totalLegs;
  const focusA = hasFocus ? bestRoute[focusLeg] : -1;
  const focusB = hasFocus ? bestRoute[focusLeg + 1] : -1;

  const stopMap = new Map();
  if (Array.isArray(bestRoute)) {
    for (let k = 1; k < bestRoute.length - 1; k++) {
      stopMap.set(bestRoute[k], k);
    }
  }

  for (const place of places) {
    const isDepot = place.id === 0;
    const stopOrder = stopMap.get(place.id) || 0;
    const isFocused = !hasFocus || place.id === focusA || place.id === focusB;
    const fill = isDepot
      ? '#f59e0b'
      : stopOrder > 0
        ? badgeColor(stopOrder - 1, totalLegs)
        : '#0284c7';
    const marker = L.circleMarker([place.lat, place.lng], {
      renderer: mapRenderer,
      radius: isDepot ? 13 : 11,
      fillColor: fill,
      color: isDepot ? '#111827' : '#ffffff',
      weight: hasFocus && isFocused ? 3.5 : 2.5,
      fillOpacity: isFocused ? 1 : 0.28,
      opacity: isFocused ? 1 : 0.35,
    });
    marker.bindPopup(popupHtml(place, isDepot, stopOrder, totalLegs), { maxWidth: 240 });
    marker.bindTooltip(`${isDepot ? 'S0' : place.id} - ${place.name}`, {
      direction: 'top',
      offset: [0, -10],
      className: 'map-label',
    });
    markerLayer.addLayer(marker);
    markerById.set(place.id, marker);
  }

  syncLocationChips(places, stopMap, totalLegs);
}

export function fitMap(places) {
  if (!ensureMap() || !places.length) return;
  const bounds = L.latLngBounds(places.map(p => [p.lat, p.lng]));
  map.fitBounds(bounds, {
    paddingTopLeft: [52, 46],
    paddingBottomRight: [24, 34],
    animate: false,
  });
  drawOverlay();
}

export function fitFocusLeg(places, bestRoute, focusLeg) {
  if (!ensureMap() || !bestRoute || focusLeg < 0 || focusLeg >= bestRoute.length - 1) return;
  const roadData = getActiveRoadData(bestRoute, currentState);
  const legPts = roadData?.legs?.[focusLeg]?.latlngs;
  const pts = legPts?.length
    ? legPts
    : [
        [places[bestRoute[focusLeg]].lat, places[bestRoute[focusLeg]].lng],
        [places[bestRoute[focusLeg + 1]].lat, places[bestRoute[focusLeg + 1]].lng],
      ];
  map.fitBounds(L.latLngBounds(pts), {
    paddingTopLeft: [64, 60],
    paddingBottomRight: [44, 52],
    maxZoom: 16,
    animate: false,
  });
  drawOverlay();
}

export function renderMap(places, matrix, state = {}) {
  const {
    activePath = [],
    bestRoute = [],
    modeLabel = '',
    focusLeg = -1,
    blockades = [],
    blockadeMode = false,
  } = state;

  currentPlaces = places;
  currentMatrix = matrix;
  currentState = state;

  const mapEl = document.getElementById('osmMap');
  if (mapEl) mapEl.classList.toggle('blockade-cursor', Boolean(blockadeMode));

  if (!ensureMap()) {
    updateBadge(modeLabel);
    return;
  }

  const isSearching = Boolean(state.searching);
  const shownBest = isSearching ? [] : bestRoute;
  const placesKey = `${places.map(p => p.id).join(',')}|${shownBest.join(',')}|f:${focusLeg}`;
  const geoKey = places.map(p => p.id).join(',');
  const geoChanged = geoKey !== lastPlacesKey;

  if (geoChanged || markerLayer.getLayers().length === 0 || placesKey !== markerLayer._lastKey) {
    syncMarkers(places, shownBest, focusLeg);
    markerLayer._lastKey = placesKey;
  }

  syncBlockadeMarkers(blockades);

  const routeKey = bestRoute.length >= 2 ? bestRoute.join(',') : '';
  const roadData = routeKey ? getActiveRoadData(bestRoute, state) : null;

  if (roadData && !isSearching) {
    pendingOsrmKey = '';
    bindHitPolylines(places, bestRoute, roadData);
    const roadKm = (roadData.totalDist / 1000).toFixed(2);
    updateBadge(modeLabel ? `${modeLabel} | Jalan: ${roadKm} km` : `Jalan: ${roadKm} km`);
  } else {
    routeLayer.clearLayers();
    updateBadge(modeLabel);
  }

  drawActiveRoadPath(activePath, state);

  if (geoChanged) {
    lastPlacesKey = geoKey;
    fitMap(places);
  } else {
    drawOverlay();
  }

  if (!isSearching && routeKey && !roadData && !activePath.length && !blockades.length) {
    // Never restart or cancel an in-flight OSRM fetch during 60fps vehicle redraws for the same route
    if (pendingOsrmKey === routeKey) {
      updateBadge(modeLabel ? `${modeLabel} | Memuat jalur jalan...` : 'Memuat jalur jalan...');
      return;
    }
    pendingOsrmKey = routeKey;
    const seq = ++roadFetchSeq;
    const baseBadge = modeLabel;
    updateBadge(baseBadge ? `${baseBadge} | Memuat jalur jalan...` : 'Memuat jalur jalan...');
    fetchRoadRoute(places, bestRoute)
      .catch(async () => {
        // Automatic offline/rate-limit fallback to local street graph so route lines always remain visible
        const { legGeometries } = await computeBlockedRoadGraph(places, []);
        const legs = [];
        let totalDist = 0;
        for (let k = 0; k < bestRoute.length - 1; k++) {
          const leg = legGeometries.get(`${bestRoute[k]}->${bestRoute[k + 1]}`);
          if (!leg) throw new Error('Missing fallback road leg');
          legs.push(leg);
          totalDist += leg.distance;
        }
        const fallback = { totalDist, legs };
        roadCache.set(routeKey, fallback);
        return fallback;
      })
      .then(fetched => {
        if (seq !== roadFetchSeq) return;
        pendingOsrmKey = '';
        if ((currentState.bestRoute || []).join(',') !== routeKey || currentState.blockades?.length) return;
        bindHitPolylines(currentPlaces, currentState.bestRoute, fetched);
        const roadKm = (fetched.totalDist / 1000).toFixed(2);
        updateBadge(baseBadge ? `${baseBadge} | Jalan: ${roadKm} km` : `Jalan: ${roadKm} km`);
        drawOverlay();
        if (handlers.onRoadReady) handlers.onRoadReady();
      })
      .catch(() => {
        if (seq !== roadFetchSeq) return;
        pendingOsrmKey = '';
        routeLayer.clearLayers();
        drawOverlay();
        updateBadge(baseBadge ? `${baseBadge} | Jalur jalan gagal dimuat` : 'Jalur jalan gagal dimuat');
      });
  } else {
    pendingOsrmKey = '';
  }
}

export function invalidateMap() {
  if (!map) return;
  map.invalidateSize({ animate: false });
  drawOverlay();
}
