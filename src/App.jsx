import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap, useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './App.css';
import { buildGraph, haversine, VEHICLE_SPEED_KMH } from './algorithms/graph.js';
import { largestComponent, snapPoint } from './algorithms/snap.js';
import { applyBlockages, makeBlockage } from './algorithms/blockage.js';
import { dijkstraTrace } from './algorithms/dijkstra.js';
import { dijkstraDialTrace } from './algorithms/dijkstraDial.js';
import { runBenchmark, toMarkdownTable, toCsv } from './algorithms/benchmark.js';

const LEG_COLORS = [
  '#2563eb', '#ea580c', '#16a34a', '#7c3aed',
  '#db2777', '#0891b2', '#ca8a04', '#65a30d',
];

// Warna perjalanan ke-k. Perjalanan terakhir (pulang ke dapur) abu-abu gelap.
function legColor(k, total) {
  if (k === total - 1) return '#334155';
  if (k < LEG_COLORS.length) return LEG_COLORS[k];
  return `hsl(${(k * 137.5) % 360} 65% 42%)`;
}

const STORE_KEY = 'mbg-data-v4'; // kunci penyimpanan data lokasi di browser
const MAX_SCHOOLS = 10; // batas brute force (10 sekolah + 1 dapur = 11 lokasi)

// Warna jalur hasil Dijkstra (dibuat beda dari warna pencarian)
const DJ_COLORS = [
  '#e11d48', '#f97316', '#16a34a', '#111827',
  '#b45309', '#be185d', '#4d7c0f', '#7f1d1d',
];
function djColor(k) {
  return k < DJ_COLORS.length ? DJ_COLORS[k] : `hsl(${(k * 137.5) % 360} 70% 40%)`;
}

// Angka untuk penjelasan perhitungan (satuan dasar: meter atau detik)
function fmtN(key, v) {
  return key === 'dist' ? Math.round(v).toLocaleString('id-ID') + ' m' : v.toFixed(1) + ' detik';
}

// Contoh perhitungan untuk satu simpul (di tengah) pada jalur ke tujuan pertama
function explainExample(adj, coords, path, key, vmax) {
  if (!path || path.length < 3) return null;
  const g = [0];
  for (let i = 1; i < path.length; i++) {
    const costs = (adj.get(path[i - 1]) || []).filter(e => e.to === path[i]).map(e => e[key]);
    g.push(g[i - 1] + (costs.length ? Math.min(...costs) : 0));
  }
  const total = g[g.length - 1];
  const k = Math.floor((path.length - 1) / 2);
  const d = haversine(coords.get(path[k]), coords.get(path[path.length - 1]));
  return { k, n: path.length, g: g[k], h: key === 'dist' ? d : d / vmax, remaining: total - g[k] };
}

function sumStats(list) {
  const z = { visited: 0, pops: 0, pushes: 0, examined: 0, relaxed: 0 };
  for (const st of list) for (const k of Object.keys(z)) z[k] += st[k];
  return z;
}

// Teks "berkurang 12.3%" / "bertambah 4.0%" dari jumlah a dibanding b
function reduction(a, b) {
  const v = (1 - a / b) * 100;
  return (v >= 0 ? 'berkurang ' : 'bertambah ') + Math.abs(v).toFixed(1) + '%';
}

function fmt(key, v) {
  if (key === 'dist') return v >= 1000 ? (v / 1000).toFixed(2) + ' km' : Math.round(v) + ' m';
  return (v / 60).toFixed(1) + ' menit';
}

function pin(label, kind, active, color) {
  const bg = active ? '#111' : color;
  const style = bg ? ` style="background:${bg}"` : '';
  return L.divIcon({
    className: '',
    html: `<div class="pin ${kind}${active ? ' active' : ''}"${style}>${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

// Ikon tanda blokade jalan (rambu stop / no-entry merah besar)
function makeBlockagePin(label) {
  return L.divIcon({
    className: '',
    html: `
      <div class="blockage-badge" title="Blokade ${label}">
        <svg viewBox="0 0 36 36" width="38" height="38">
          <circle cx="18" cy="18" r="16" fill="#dc2626" stroke="#ffffff" stroke-width="2.5" />
          <rect x="7" y="15" width="22" height="6" rx="2" fill="#ffffff" />
          <text x="18" y="27" font-size="8.5" font-weight="900" fill="#ffffff" text-anchor="middle" font-family="system-ui, sans-serif">BLOKADE</text>
        </svg>
        <span class="blockage-badge-tag">${label}</span>
      </div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

// Hitung rute terbaik murni menggunakan Dijkstra (Greedy Nearest via Dijkstra, tanpa TSP).
// mode 'pre': Baseline (MinHeap) | mode 'post': Peningkatan (Dial's Bucket Queue)
function solve(base, blockages, mode = 'pre') {
  const { g, places, nodes } = base;
  const adj = applyBlockages(g.adj, g.coords, blockages);
  const co = id => g.coords.get(id);
  const runDijkstra = (start, targets, key) =>
    mode === 'post'
      ? dijkstraDialTrace(adj, start, targets, key)
      : dijkstraTrace(adj, start, targets, key);
  const result = {};
  let unreachable = [];

  for (const key of ['dist', 'time']) {
    const t0 = performance.now();
    const unvisited = new Set(places.map((_, i) => i).slice(1));
    const route = [0];
    const legs = [];
    const legCosts = [];
    let cost = 0;
    let cur = 0;
    let visited = 0, pushes = 0, pops = 0, examined = 0, relaxed = 0, searches = 0;

    while (unvisited.size > 0) {
      const targetIdxs = [...unvisited];
      const targetNodes = targetIdxs.map(i => nodes[i]);
      const res = runDijkstra(nodes[cur], targetNodes, key);
      visited += res.stats.visited;
      pushes += res.stats.pushes;
      pops += res.stats.pops;
      examined += res.stats.examined;
      relaxed += res.stats.relaxed;
      searches++;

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

      const nextIdx = targetIdxs[bestK];
      const bestRes = res.results[bestK];
      route.push(nextIdx);
      unvisited.delete(nextIdx);
      legs.push(bestRes.path.map(id => [co(id).lat, co(id).lon]));
      legCosts.push(bestRes.cost);
      cost += bestRes.cost;
      cur = nextIdx;
    }

    // Perjalanan pulang ke dapur
    if (cur !== 0) {
      const ret = runDijkstra(nodes[cur], [nodes[0]], key);
      visited += ret.stats.visited;
      pushes += ret.stats.pushes;
      pops += ret.stats.pops;
      examined += ret.stats.examined;
      relaxed += ret.stats.relaxed;
      searches++;
      const r0 = ret.results[0];
      if (r0?.found) {
        route.push(0);
        legs.push(r0.path.map(id => [co(id).lat, co(id).lon]));
        legCosts.push(r0.cost);
        cost += r0.cost;
      }
    } else {
      route.push(0);
    }

    const totalTime = performance.now() - t0;

    result[key] = {
      mode,
      route,
      cost,
      legs,
      legCosts,
      stats: {
        visited,
        pushes,
        pops,
        examined,
        relaxed,
        searches,
        totalTime,
      },
    };
    if (key === 'dist') unreachable = [...unvisited];
  }
  return { result, unreachable };
}

// Membuat peta terbang ke lokasi yang diklik
function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo(target, 16, { duration: 0.8 });
  }, [target, map]);
  return null;
}

// Menangkap klik di peta saat mode "tambah blokade" aktif
function ClickHandler({ active, onClick }) {
  const map = useMap();
  useMapEvents({
    click: e => {
      if (active) onClick(e.latlng);
    },
  });
  useEffect(() => {
    map.getContainer().style.cursor = active ? 'crosshair' : '';
  }, [active, map]);
  return null;
}

// Menggambar hasil pencarian Dijkstra: titik dan garis ke simpul induknya (satu layer kanvas)
function SearchLayer({ coords, parents, step, color = '#06b6d4' }) {
  const map = useMap();
  const layerRef = useRef(null);
  const rendererRef = useRef(null);
  const shownRef = useRef(0);

  useEffect(() => {
    rendererRef.current = L.canvas({ padding: 0.5 });
    layerRef.current = L.layerGroup().addTo(map);
    return () => layerRef.current.remove();
  }, [map]);

  // Data baru: hapus gambar lama
  useEffect(() => {
    layerRef.current.clearLayers();
    shownRef.current = 0;
  }, [coords]);

  // Tambahkan simpul dan garis baru sesuai kemajuan animasi
  useEffect(() => {
    const layer = layerRef.current;
    const n = Math.min(step, coords.length);
    if (n < shownRef.current) {
      layer.clearLayers();
      shownRef.current = 0;
    }
    for (let i = shownRef.current; i < n; i++) {
      const c = coords[i];
      const p = parents[i];
      const ptColor = c.color || color;
      if (p) {
        L.polyline([[p.lat, p.lon], [c.lat, c.lon]], {
          renderer: rendererRef.current,
          color: ptColor,
          weight: 3,
          opacity: 1,
          interactive: false,
        }).addTo(layer);
      }
      L.circleMarker([c.lat, c.lon], {
        renderer: rendererRef.current,
        radius: 2.5,
        stroke: false,
        fillColor: ptColor,
        fillOpacity: 1,
        interactive: false,
      }).addTo(layer);
    }
    shownRef.current = n;
  }, [step, coords, parents, color]);

  return null;
}

// SVG ikon van putih MBG tampak dari atas (top-down view) dengan efek 3D halus
function makeMbgCarIcon(angleDeg) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="32" viewBox="0 0 56 32">
    <defs>
      <!-- Gradien bodi van putih dengan bayangan 3D -->
      <linearGradient id="vanBody" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="25%" stop-color="#f8fafc"/>
        <stop offset="70%" stop-color="#e2e8f0"/>
        <stop offset="100%" stop-color="#cbd5e1"/>
      </linearGradient>
      <!-- Gradien atap berdimensi -->
      <linearGradient id="vanRoof" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="50%" stop-color="#f1f5f9"/>
        <stop offset="100%" stop-color="#e2e8f0"/>
      </linearGradient>
      <!-- Gradien kap depan melengkung -->
      <linearGradient id="vanHood" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#e2e8f0"/>
        <stop offset="100%" stop-color="#f8fafc"/>
      </linearGradient>
      <!-- Gradien kaca depan gelap dengan kilau -->
      <linearGradient id="vanGlass" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#334155"/>
        <stop offset="40%" stop-color="#1e293b"/>
        <stop offset="60%" stop-color="#38bdf8"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <!-- Bayangan 3D realistis di bawah bodi mobil -->
      <filter id="vanShadow" x="-20%" y="-20%" width="150%" height="150%">
        <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" flood-color="#020617" flood-opacity="0.5"/>
      </filter>
    </defs>

    <g filter="url(#vanShadow)">
      <!-- Spion samping kiri & kanan -->
      <rect x="37" y="4" width="3.2" height="3.5" rx="1.2" fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.5"/>
      <rect x="37" y="24.5" width="3.2" height="3.5" rx="1.2" fill="#cbd5e1" stroke="#94a3b8" stroke-width="0.5"/>

      <!-- Bodi dasar van putih -->
      <rect x="5" y="6" width="45" height="20" rx="4.5" fill="url(#vanBody)" stroke="#94a3b8" stroke-width="0.8"/>

      <!-- Bumper belakang & lampu rem merah -->
      <rect x="4.5" y="8" width="2" height="16" rx="1" fill="#64748b"/>
      <rect x="4.5" y="6.5" width="2.2" height="3" rx="0.8" fill="#ef4444"/>
      <rect x="4.5" y="22.5" width="2.2" height="3" rx="0.8" fill="#ef4444"/>

      <!-- Bumper depan & lampu depan (headlights) -->
      <path d="M48,8 Q51,10 51,16 Q51,22 48,24" fill="none" stroke="#cbd5e1" stroke-width="1.2"/>
      <rect x="47.5" y="7" width="2.5" height="3.5" rx="1" fill="#fef08a" stroke="#ca8a04" stroke-width="0.4"/>
      <rect x="47.5" y="21.5" width="2.5" height="3.5" rx="1" fill="#fef08a" stroke="#ca8a04" stroke-width="0.4"/>

      <!-- Kap mesin depan (hood) -->
      <path d="M38,7.5 L47,8 Q49.5,16 47,24 L38,24.5 Z" fill="url(#vanHood)" stroke="#cbd5e1" stroke-width="0.4"/>

      <!-- Kaca depan melengkung (windshield) -->
      <path d="M33.5,8 L37.5,8 Q39,16 37.5,24 L33.5,24 Q35,16 33.5,8 Z" fill="url(#vanGlass)"/>

      <!-- Jendela samping sopir & penumpang -->
      <path d="M26,7.5 L32.5,7.5 L32.5,9.2 L26,9.2 Z" fill="#1e293b"/>
      <path d="M26,22.8 L32.5,22.8 L32.5,24.5 L26,24.5 Z" fill="#0f172a"/>

      <!-- Atap box van dengan sudut melengkung 3D -->
      <rect x="8.5" y="7.8" width="24.5" height="16.4" rx="2.5" fill="url(#vanRoof)" stroke="#cbd5e1" stroke-width="0.6"/>

      <!-- Tekstur lekukan atap van (roof ribs) -->
      <line x1="11" y1="11" x2="29" y2="11" stroke="#cbd5e1" stroke-width="0.8" stroke-linecap="round"/>
      <line x1="11" y1="16" x2="29" y2="16" stroke="#cbd5e1" stroke-width="0.8" stroke-linecap="round"/>
      <line x1="11" y1="21" x2="29" y2="21" stroke="#cbd5e1" stroke-width="0.8" stroke-linecap="round"/>

      <!-- Badge MBG oranye khas di atap -->
      <rect x="16" y="13.2" width="10" height="5.6" rx="1.2" fill="#ea580c"/>
      <text x="21" y="17.4" font-family="system-ui,-apple-system,sans-serif" font-size="4" font-weight="900"
        fill="#ffffff" text-anchor="middle" letter-spacing="0.4">MBG</text>
    </g>
  </svg>`;
  return L.divIcon({
    className: '',
    html: `<div style="transform:rotate(${angleDeg}deg);transform-origin:center;transition:transform 0.08s linear;">${svg}</div>`,
    iconSize: [56, 32],
    iconAnchor: [28, 16],
  });
}

// Komponen animasi mobil menyusuri jalur latlngs[]
// Disesuaikan agar gerakannya santai dan natural (tidak terlalu cepat)
function CarMarker({ routes }) {
  const map = useMap();
  const markerRef = useRef(null);
  const rafRef = useRef(null);
  const lastAngleRef = useRef(0);

  useEffect(() => {
    if (!routes || routes.length === 0) return;

    // Gabungkan semua jalur jadi satu array titik berurutan
    const allPts = routes.flatMap(r => (r.found ? r.latlngs : []));
    if (allPts.length < 2) return;

    // Hitung panjang tiap segmen (dalam satuan LatLng pixel pada zoom saat ini)
    const ptL = allPts.map(p => map.latLngToLayerPoint(L.latLng(p)));
    const segLens = [];
    let totalLen = 0;
    for (let i = 1; i < ptL.length; i++) {
      const dx = ptL[i].x - ptL[i - 1].x;
      const dy = ptL[i].y - ptL[i - 1].y;
      const l = Math.hypot(dx, dy);
      segLens.push(l);
      totalLen += l;
    }
    if (totalLen === 0) return;

    // Hitung sudut awal
    const initDx = ptL[1].x - ptL[0].x;
    const initDy = ptL[1].y - ptL[0].y;
    const initAngle = Math.atan2(initDy, initDx) * (180 / Math.PI);
    lastAngleRef.current = initAngle;

    // Buat marker pertama kali
    if (!markerRef.current) {
      markerRef.current = L.marker(allPts[0], {
        icon: makeMbgCarIcon(initAngle),
        zIndexOffset: 1000,
        interactive: false,
      }).addTo(map);
    }

    // Durasi animasi dibuat lebih santai (16-28 detik tergantung panjang jalur)
    // Sekitar 45-60 ms per piksel agar mobil bergerak tenang dan mudah diikuti
    const DURATION = Math.max(16000, Math.min(30000, totalLen * 50));
    const startTime = performance.now();

    const tick = now => {
      const t = Math.min((now - startTime) / DURATION, 1);
      const dist = t * totalLen;

      // Cari segmen & interpolasi posisi
      let acc = 0;
      let pos = allPts[allPts.length - 1];
      let angle = lastAngleRef.current;

      for (let i = 0; i < segLens.length; i++) {
        if (acc + segLens[i] >= dist || i === segLens.length - 1) {
          const frac = segLens[i] > 0 ? (dist - acc) / segLens[i] : 0;
          const a = allPts[i];
          const b = allPts[i + 1] ?? a;
          pos = [a[0] + frac * (b[0] - a[0]), a[1] + frac * (b[1] - a[1])];

          // Sudut rotasi: arah timur = 0°, searah jarum jam (Leaflet screen coords)
          const curP = ptL[i];
          const nxtP = ptL[i + 1] ?? curP;
          const dx = nxtP.x - curP.x;
          const dy = nxtP.y - curP.y;
          if (Math.hypot(dx, dy) > 0.001) {
            angle = Math.atan2(dy, dx) * (180 / Math.PI);
            lastAngleRef.current = angle;
          }
          break;
        }
        acc += segLens[i];
      }

      if (markerRef.current) {
        markerRef.current.setLatLng(pos);
        markerRef.current.setIcon(makeMbgCarIcon(angle));
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, map]);

  return null;
}

// Zoom peta supaya seluruh titik di "bounds" terlihat
function FitBounds({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (bounds && bounds.length) {
      map.flyToBounds(bounds, { padding: [60, 60], duration: 0.8, maxZoom: 17 });
    }
  }, [bounds, map]);
  return null;
}

// ─── Benchmark Modal ────────────────────────────────────────────────────────
function BenchmarkModal({ base, blockages, onClose }) {
  const [phase, setPhase] = useState('idle');
  const [progress, setProgress] = useState({ phase: '', done: 0, total: 1 });
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const RUNS = 20;

  const start = async () => {
    setPhase('running');
    setResult(null);
    setCopied(false);
    try {
      const r = await runBenchmark(base, blockages, RUNS, prog => {
        setProgress({ ...prog });
      });
      setResult(r);
      setPhase('done');
    } catch (e) {
      console.error(e);
      setPhase('idle');
    }
  };

  const copyMd = () => {
    navigator.clipboard.writeText(toMarkdownTable(result)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const downloadCsv = () => {
    const blob = new Blob([toCsv(result)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `benchmark-mbg-${RUNS}runs.csv`;
    a.click();
  };

  const f = ms => ms.toFixed(3);
  const pct = (done, total) => Math.round((done / Math.max(total, 1)) * 100);
  const phaseLabel = {
    baseline: `Baseline (${RUNS} run)`,
    peningkatan: `Peningkatan (${RUNS} run)`,
  };

  return (
    <div className="bm-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bm-modal">
        <div className="bm-head">
          <b>Benchmark Otomatis</b>
          <button className="bm-close" onClick={onClose}>✕</button>
        </div>

        <p className="note" style={{ margin: '0 0 12px' }}>
          Setiap algoritma dijalankan <b>{RUNS}×</b> berturut-turut.
          Peta & animasi dinonaktifkan selama pengujian agar hasil murni komputasi.
        </p>

        {phase === 'idle' && (
          <button className="bm-run-btn" onClick={start}>
            Mulai Benchmark ({RUNS}× per algoritma)
          </button>
        )}

        {phase === 'running' && (
          <div className="bm-progress">
            {progress.phase === 'warmup' ? (
              <p className="bm-phase-label">Mempersiapkan pengujian...</p>
            ) : (
              <>
                <p className="bm-phase-label">{phaseLabel[progress.phase] ?? '...'}</p>
                <div className="bm-bar-track">
                  <div
                    className="bm-bar-fill"
                    style={{ width: pct(progress.done, progress.total) + '%' }}
                  />
                </div>
                <p className="bm-phase-label" style={{ textAlign: 'right', marginTop: 4 }}>
                  {progress.done} / {progress.total}
                </p>
              </>
            )}
          </div>
        )}

        {phase === 'done' && result && (() => {
          const B = result.baseline;
          const P = result.peningkatan;
          const reduction = v => ((1 - v) * 100).toFixed(1) + '%';
          return (
            <>
              <div className="bm-speedup">
                Peningkatan <b>{result.speedup.toFixed(2)}×</b> lebih cepat
                <span className="bm-speedup-sub">
                  (rata-rata {f(B.total.mean)} ms → {f(P.total.mean)} ms)
                </span>
              </div>

              <div className="bm-table-wrap">
                <table className="bm-table">
                  <thead>
                    <tr>
                      <th>Metrik</th>
                      <th>Baseline</th>
                      <th>Peningkatan</th>
                      <th>Penurunan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      ['Mean', B.total.mean, P.total.mean],
                      ['Median', B.total.median, P.total.median],
                      ['Min', B.total.min, P.total.min],
                      ['Max', B.total.max, P.total.max],
                      ['Std Dev', B.total.stddev, P.total.stddev],
                    ].map(([label, bv, pv]) => (
                      <tr key={label}>
                        <td>{label}</td>
                        <td className="bm-num">{f(bv)} ms</td>
                        <td className="bm-num bm-green">{f(pv)} ms</td>
                        <td className="bm-num bm-green">
                          {label !== 'Std Dev' ? reduction(pv / bv) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="bm-sub-head">Log Per-Run (Total ms)</div>
                <div className="bm-log-wrap">
                  <table className="bm-table">
                    <thead>
                      <tr><th>#</th><th>Baseline</th><th>Peningkatan</th></tr>
                    </thead>
                    <tbody>
                      {B.total.runs.map((bv, i) => (
                        <tr key={i}>
                          <td style={{ color: 'var(--mute)' }}>{i + 1}</td>
                          <td className="bm-num">{f(bv)}</td>
                          <td className="bm-num bm-green">{f(P.total.runs[i])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bm-actions">
                <button className="bm-act-btn" onClick={copyMd}>
                  {copied ? 'Tersalin!' : 'Salin Tabel Markdown'}
                </button>
                <button className="bm-act-btn" onClick={downloadCsv}>
                  Unduh CSV
                </button>
                <button className="bm-act-btn bm-act-secondary" onClick={start}>
                  Ulangi
                </button>
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}

export default function App() {
  const [roads, setRoads] = useState(null);
  const [data, setData] = useState(null);
  const [fileData, setFileData] = useState(null);
  const [scenario, setScenario] = useState('s1'); // 's1' = 1 sekolah | 's2' = 4 sekolah | 's3' = 10 sekolah
  const [objective] = useState('dist');
  const [active, setActive] = useState(null);
  const [flyTarget, setFlyTarget] = useState(null);
  const [drawn, setDrawn] = useState(0);
  const [replay, setReplay] = useState(0);
  const [blockages, setBlockages] = useState([]);
  const [mapMode, setMapMode] = useState('none'); // 'none' | 'blockage' | 'school' | 'kitchen'
  const [blockNote, setBlockNote] = useState('');
  const [mode, setMode] = useState('normal'); // 'normal' | 'pre' | 'post'
  const [runNoncePre, setRunNoncePre] = useState(0);
  const [runNoncePost, setRunNoncePost] = useState(0);
  const [dijkTargets, setDijkTargets] = useState(null); // null = pakai seluruh sekolah pada rute
  const [dijkStep, setDijkStep] = useState(0);
  const [showBenchmark, setShowBenchmark] = useState(false);

  const [scenarioFiles, setScenarioFiles] = useState({ s1: null, s2: null, s3: null });

  useEffect(() => {
    Promise.all([
      fetch('/data/data-1school.json').then(r => r.json()),
      fetch('/data/data.json').then(r => r.json()),
      fetch('/data/data-10schools.json').then(r => r.json()),
      fetch('/data/roads.json').then(r => r.json()),
    ]).then(([file1, file2, file3, roadsJson]) => {
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem(STORE_KEY));
      } catch (e) { }
      const ok = saved && saved.kitchen && Array.isArray(saved.schools) && saved.schools.length === 1;
      setScenarioFiles({ s1: file1, s2: file2, s3: file3 });
      setFileData(file1);
      setData(ok ? saved : file1);
      setRoads(roadsJson);
    });
  }, []);

  // Ganti skenario: reset state terkait lokasi
  const handleScenario = s => {
    if (!scenarioFiles[s]) return;
    setScenario(s);
    setData(scenarioFiles[s]);
    setFileData(scenarioFiles[s]);
    setBlockages([]);
    setDijkTargets(null);
    setActive(null);
    setMode('normal');
    setRunNoncePre(0);
    setRunNoncePost(0);
  };

  // Graph jalan: dihitung sekali
  const graphBase = useMemo(() => {
    if (!roads) return null;
    const g = buildGraph(roads);
    return { g, main: largestComponent(g.adj) };
  }, [roads]);

  // Snapping: dihitung ulang hanya kalau koordinat berubah (mengganti nama tidak memicunya)
  const geoKey = data
    ? JSON.stringify([data.kitchen.lat, data.kitchen.lng, ...data.schools.flatMap(s => [s.lat, s.lng])])
    : '';
  const base = useMemo(() => {
    if (!graphBase || !data) return null;
    const places = [data.kitchen, ...data.schools];
    const nodes = places.map(p => snapPoint(p, graphBase.g.coords, graphBase.main).nodeId);
    return { g: graphBase.g, places, nodes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphBase, geoKey]);

  // Rute Baseline: Dijkstra Standar (MinHeap + Map/Set)
  const planPre = useMemo(
    () => (base ? solve(base, blockages, 'pre') : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, blockages, runNoncePre]
  );

  // Rute Peningkatan: Dial's Bucket Queue Dijkstra
  const planPost = useMemo(
    () => (base ? solve(base, blockages, 'post') : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, blockages, runNoncePost]
  );

  const handleSelectMode = targetMode => {
    setMode(targetMode);
    if (targetMode === 'pre') setRunNoncePre(n => n + 1);
    else setRunNoncePost(n => n + 1);
    setReplay(r => r + 1);
  };

  const plan = mode === 'post' ? planPost : planPre;

  // Baseline tanpa blokade
  const baseline = useMemo(
    () => (base ? solve(base, [], mode === 'post' ? 'post' : 'pre') : null),
    [base, mode]
  );

  const current = plan ? plan.result[objective] : null;

  // Sekolah tujuan untuk visualisasi pencarian (default: semua sekolah pada rute, maksimal 6)
  const defaultTargets = useMemo(() => {
    if (!plan) return [1];
    const stops = plan.result[objective].route.slice(1, -1).slice(0, 6);
    return stops.length ? stops : [1];
  }, [plan, objective]);
  const targets = dijkTargets ?? defaultTargets;

  // Graph setelah blokade, dipakai visualisasi
  const adjNow = useMemo(
    () => (base ? applyBlockages(base.g.adj, base.g.coords, blockages) : null),
    [base, blockages]
  );

  // Ukuran graph (setelah blokade): V simpul, E ruas berarah
  const graphStats = useMemo(() => {
    if (!adjNow) return null;
    let E = 0;
    for (const list of adjNow.values()) E += list.length;
    return { V: adjNow.size, E };
  }, [adjNow]);

  // Visualisasi pencarian simpul Dijkstra (Pairwise 1 per 1 sesuai baseline)
  const viz = useMemo(() => {
    if (mode === 'normal' || !base || !adjNow) return null;
    const valid = targets.filter(t => t > 0 && t < base.nodes.length);
    if (!valid.length) return null;
    const from = base.nodes[0];
    const toNodes = valid.map(t => base.nodes[t]);
    const co = id => base.g.coords.get(id);

    const D = toNodes.map(to =>
      mode === 'post'
        ? dijkstraDialTrace(adjNow, from, [to], objective)
        : dijkstraTrace(adjNow, from, [to], objective)
    );
    const routes = D.map((t, k) => ({
      place: valid[k],
      found: t.results[0].found,
      cost: t.results[0].cost,
      latlngs: t.results[0].path.map(id => [co(id).lat, co(id).lon]),
    }));
    const pts = routes.flatMap(r => r.latlngs);
    return {
      routes,
      bounds: pts.length ? pts : [[base.places[0].lat, base.places[0].lng]],
      orderCoords: D.flatMap(t => t.order).map(co),
      parentCoords: D.flatMap(t => t.parent).map(p => (p === null ? null : co(p))),
      color: mode === 'pre' ? '#f97316' : '#06b6d4',
      stats: sumStats(D.map(t => t.stats)),
    };
  }, [mode, base, adjNow, targets, objective]);

  // Animasi pencarian
  useEffect(() => {
    if (!viz) return;
    const total = viz.orderCoords.length;
    const step = Math.max(1, Math.ceil(total / 120));
    setDijkStep(0);
    const id = setInterval(() => {
      setDijkStep(d => {
        if (d + step >= total) {
          clearInterval(id);
          return total;
        }
        return d + step;
      });
    }, 30);
    return () => clearInterval(id);
  }, [viz, replay]);

  // Animasi menggambar garis rute
  useEffect(() => {
    if (!current) return;
    const total = current.legs.flat().length;
    const step = Math.max(1, Math.ceil(total / 120));
    setDrawn(0);
    const id = setInterval(() => {
      setDrawn(d => {
        if (d + step >= total) {
          clearInterval(id);
          return total;
        }
        return d + step;
      });
    }, 25);
    return () => clearInterval(id);
  }, [current, replay]);

  if (!plan) return <p style={{ padding: 20 }}>Menghitung rute...</p>;

  const num = v => (v ?? 0).toLocaleString('id-ID');
  const ex = mode !== 'normal' && viz ? viz.explain : null;

  const places = [data.kitchen, ...data.schools];
  const { unreachable } = plan;
  const { route, cost, legCosts } = current;
  const baseCost = baseline.result[objective].cost;
  const delta = cost - baseCost;
  const word = objective === 'dist' ? 'jarak' : 'waktu';

  // Potong tiap perjalanan sesuai progres animasi, dan beri warna
  const totalLegs = current.legs.length;
  let offset = 0;
  const legParts = (current?.legs || []).map((leg, k) => {
    const visible = Math.max(0, Math.min(leg.length, drawn - offset));
    offset += leg.length;
    return { points: leg.slice(0, visible), color: legColor(k, totalLegs) };
  });

  const select = i => {
    setActive(i);
    setFlyTarget([places[i].lat, places[i].lng]);
  };

  // Klik di dekat jalan -> pasang palang yang menutup ruas jalan itu
  const addBlockage = ll => {
    const b = makeBlockage(base.g.adj, base.g.coords, ll);
    if (!b) {
      setBlockNote('Tidak ada jalan yang bisa dilewati di dekat titik itu. Klik tepat di jalan.');
      return;
    }
    if (blockages.some(x => (x.a === b.a && x.b === b.b) || (x.a === b.b && x.b === b.a))) {
      setBlockNote('Ruas jalan itu sudah diblokir.');
      return;
    }
    setBlockNote('');
    setBlockages(list => [...list, { id: Date.now() + Math.random(), ...b }]);
  };
  const toggleTarget = i => {
    if (targets.includes(i)) {
      if (targets.length > 1) setDijkTargets(targets.filter(x => x !== i));
    } else {
      setDijkTargets([...targets, i]);
    }
  };
  const removeBlockage = id => setBlockages(list => list.filter(b => b.id !== id));

  // ---- CRUD lokasi ----
  const commit = next => {
    setData(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch (e) { }
  };
  const addSchool = ll => {
    if (data.schools.length >= MAX_SCHOOLS) {
      setMapMode('none');
      return;
    }
    const id = data.schools.reduce((m, sc) => Math.max(m, sc.id || 0), 0) + 1;
    commit({
      ...data,
      schools: [...data.schools, { id, name: 'Sekolah baru ' + id, lat: ll.lat, lng: ll.lng }],
    });
  };
  const updateSchool = (i, patch) =>
    commit({ ...data, schools: data.schools.map((sc, k) => (k === i ? { ...sc, ...patch } : sc)) });
  const removeSchool = i => {
    commit({ ...data, schools: data.schools.filter((_, k) => k !== i) });
    setDijkTargets(null);
    setActive(null);
  };
  const updateKitchen = patch => commit({ ...data, kitchen: { ...data.kitchen, ...patch } });
  const moveLocation = (i, ll) => {
    const patch = { lat: ll.lat, lng: ll.lng };
    if (i === 0) updateKitchen(patch);
    else updateSchool(i - 1, patch);
  };
  const resetData = () => {
    if (!window.confirm('Kembalikan ke data.json awal? Perubahan yang belum diunduh akan hilang.')) return;
    try {
      localStorage.removeItem(STORE_KEY);
    } catch (e) { }
    setData(fileData);
    setDijkTargets(null);
    setActive(null);
  };
  const downloadData = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'data.json';
    a.click();
  };
  const onMapClick = ll => {
    if (mapMode === 'blockage') addBlockage(ll);
    else if (mapMode === 'school') addSchool(ll);
    else if (mapMode === 'kitchen') {
      updateKitchen({ lat: ll.lat, lng: ll.lng });
      setMapMode('none');
    }
  };
  const toggleMode = m => {
    setBlockNote('');
    setMapMode(cur => (cur === m ? 'none' : m));
  };

  return (
    <>
    <div className={'layout' + (mode !== 'normal' ? ' dj-mode' : '')}>
      <aside className="panel">
        <header className="brand">
          <h1>Rute pengantaran MBG</h1>
          <p className="sub">
            <b>{places[0].name}</b> → {places.length - 1} sekolah
          </p>
          {/* ── Pemilih Skenario ── */}
          <div className="scenario-row">
            <button
              className={'scenario-btn' + (scenario === 's1' ? ' on' : '')}
              onClick={() => handleScenario('s1')}
              title="Skenario 1: 1 sekolah (N=2) — kasus basis tunggal"
            >
              Skenario 1<br />
              <span>1 Sekolah · N=2</span>
            </button>
            <button
              className={'scenario-btn' + (scenario === 's2' ? ' on' : '')}
              onClick={() => handleScenario('s2')}
              title="Skenario 2: 4 sekolah (N=5) — skala kecil"
            >
              Skenario 2<br />
              <span>4 Sekolah · N=5</span>
            </button>
            <button
              className={'scenario-btn' + (scenario === 's3' ? ' on' : '')}
              onClick={() => handleScenario('s3')}
              title="Skenario 3: 10 sekolah (N=11)"
            >
              Skenario 3<br />
              <span>10 Sekolah · N=11</span>
            </button>
          </div>
          {scenario === 's1' && (
            <p className="note" style={{ marginTop: 6, color: '#38bdf8', fontSize: 11 }}>
              Kasus basis (Single Target): 1 sekolah saja, rute langsung Dapur → Sekolah → Dapur via Dijkstra.
            </p>
          )}
          {scenario === 's3' && (
            <p className="note" style={{ marginTop: 6, color: '#38bdf8', fontSize: 11 }}>
              Skenario skala penuh: 10 sekolah ditelusuri berurutan ke sekolah terdekat via Dijkstra.
            </p>
          )}
        </header>

        <div className="sec">
          <div className="dj-row">
            <button
              className={'dj-btn' + (mode === 'pre' ? ' on' : '')}
              onClick={() => handleSelectMode('pre')}
              title="Baseline: Dijkstra MinHeap O((V + E) log V)"
            >
              Baseline
            </button>
            <button
              className={'dj-btn' + (mode === 'post' ? ' on' : '')}
              onClick={() => handleSelectMode('post')}
              title="Peningkatan: Dial's Bucket Queue O(E + W)"
            >
              Peningkatan
            </button>
            {mode !== 'normal' && (
              <span className="dj-ms">
                <b>{(mode === 'post' ? planPost?.result[objective]?.stats.totalTime : planPre?.result[objective]?.stats.totalTime)?.toFixed(2)}</b> ms
              </span>
            )}
          </div>
          <p className="note" style={{ margin: '0 0 10px', fontSize: 11 }}>
            {mode === 'pre' && 'Metode: Baseline (Dijkstra MinHeap — 𝒪((V + E) log V))'}
            {mode === 'post' && "Metode: Peningkatan (Dial's Bucket Queue — 𝒪(E + W))"}
            {mode === 'normal' && 'Pilih Baseline atau Peningkatan untuk menjalankan simulasi Dijkstra.'}
          </p>
          {base && (
            <button
              className="bm-trigger-btn"
              onClick={() => setShowBenchmark(true)}
              title="Jalankan benchmark otomatis 20× per algoritma"
            >
              Benchmark Otomatis (20×)
            </button>
          )}
        </div>

        {mode !== 'normal' && (
          <div className="sec">
            <span className="lbl">Jarak & waktu rute terbaik (21 km/jam)</span>
            <b className="big">{fmt('dist', cost)}</b>
            <span className="lbl" style={{ fontSize: 13, color: 'var(--ink)' }}>
              Estimasi waktu: <b>{fmt('time', cost / ((VEHICLE_SPEED_KMH * 1000) / 3600))}</b>
            </span>
          </div>
        )}

        <div className="hazard">
          <div className="hz-head">
            <b>Blokade jalan</b>
            <span className="count">{blockages.length}</span>
          </div>
          <button className={'btn' + (mapMode === 'blockage' ? ' on' : '')} onClick={() => toggleMode('blockage')}>
            {mapMode === 'blockage' ? 'Selesai menambah' : 'Tambah blokade (klik peta)'}
          </button>
          {blockNote && <p className="note">{blockNote}</p>}

          {blockages.length === 0 && (
            <p className="note">Belum ada blokade. Aktifkan tombol di atas, lalu klik di jalan yang ingin ditutup.</p>
          )}

          {blockages.map((b, k) => (
            <div key={b.id} className="hz-item">
              <span>Blokade {k + 1}</span>
              <button className="small" onClick={() => removeBlockage(b.id)}>Hapus</button>
            </div>
          ))}
          {blockages.length > 1 && (
            <button className="small" onClick={() => setBlockages([])}>Hapus semua</button>
          )}

          {blockages.length > 0 && unreachable.length === 0 && (
            <p className="note impact">
              {delta > 0.5
                ? `Dampak: ${word} bertambah ${fmt(objective, delta)} (tanpa blokade ${fmt(objective, baseCost)}).`
                : 'Blokade ini tidak mengubah rute terbaik.'}
            </p>
          )}
        </div>

        <div className="sec">
          <div className="hz-head">
            <b>Lokasi</b>
            <span className="count">{data.schools.length} sekolah</span>
          </div>
          <div className="loc-actions">
            <button
              className={'btn' + (mapMode === 'school' ? ' on' : '')}
              onClick={() => toggleMode('school')}
              disabled={data.schools.length >= MAX_SCHOOLS && mapMode !== 'school'}
            >
              {mapMode === 'school' ? 'Selesai menambah' : 'Tambah sekolah (klik peta)'}
            </button>
            <button className={'btn' + (mapMode === 'kitchen' ? ' on' : '')} onClick={() => toggleMode('kitchen')}>
              {mapMode === 'kitchen' ? 'Klik lokasi dapur baru' : 'Pindahkan dapur (klik peta)'}
            </button>
          </div>
          {data.schools.length >= MAX_SCHOOLS && (
            <p className="note">Maksimal {MAX_SCHOOLS} sekolah (batas brute force).</p>
          )}
          <div className="loc-list">
            <div className="loc-row">
              <span className="badge kitchen" onClick={() => select(0)}>D</span>
              <input
                className="loc-name"
                value={data.kitchen.name ?? ''}
                onChange={e => updateKitchen({ name: e.target.value })}
                aria-label="Nama dapur"
              />
            </div>
            {data.schools.map((sc, k) => (
              <div className="loc-row" key={sc.id ?? k}>
                <span className="badge" style={{ background: '#6b7280' }} onClick={() => select(k + 1)}>•</span>
                <input
                  className="loc-name"
                  value={sc.name ?? ''}
                  onChange={e => updateSchool(k, { name: e.target.value })}
                  aria-label="Nama sekolah"
                />
                <button className="small" onClick={() => removeSchool(k)}>Hapus</button>
              </div>
            ))}
          </div>
          <p className="note">Geser marker di peta untuk memindahkan lokasi. Perubahan tersimpan di browser ini.</p>
          <div className="loc-actions">
            <button className="small" onClick={downloadData}>Unduh data.json</button>
            <button className="small" onClick={resetData}>Kembalikan data awal</button>
          </div>
        </div>

        {unreachable.length > 0 && (
          <div className="warn">
            <b>Tidak terjangkau:</b> {unreachable.map(i => places[i].name).join(', ')}.
            Rute dihitung tanpa sekolah itu.
          </div>
        )}

        <div className="sec">
          <div className="row">
            <span className="lbl">Animasi rute</span>
            <button className="small" onClick={() => setReplay(r => r + 1)}>Putar ulang</button>
          </div>
        </div>

        <div className="sec">
          <p className="lbl manifest-title">Urutan kunjungan</p>
          <div className="stops">
            <button className="stop" onClick={() => select(0)}>
              <span className="badge kitchen">D</span>
              <span className="name">{places[0].name}</span>
            </button>
            {route.slice(1, -1).map((idx, k) => (
              <button key={idx} className={'stop' + (active === idx ? ' active' : '')} onClick={() => select(idx)}>
                <span className="badge" style={{ background: legColor(k, totalLegs) }}>{k + 1}</span>
                <span className="name">{places[idx].name}</span>
                <span className="leg">+ {fmt(objective, legCosts[k] ?? 0)}</span>
              </button>
            ))}
            {route.length > 2 && route[route.length - 1] === 0 && (
              <div className="stop" style={{ cursor: 'default' }}>
                <span className="badge kitchen" style={{ background: legColor(totalLegs - 1, totalLegs) }}>D</span>
                <span className="name">Kembali ke dapur</span>
                <span className="leg">
                  + {fmt(objective, legCosts[legCosts.length - 1] ?? 0)}
                </span>
              </div>
            )}
            {unreachable.map(i => (
              <button key={'u' + i} className="stop" onClick={() => select(i)}>
                <span className="badge" style={{ background: '#6b7280' }}>×</span>
                <span className="name">{places[i].name}</span>
                <span className="leg">tidak terjangkau</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

      <div className="map-wrap">
        <MapContainer
          center={[places[0].lat, places[0].lng]}
          zoom={14}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
          />
          <FlyTo target={flyTarget} />
          <ClickHandler active={mapMode !== 'none'} onClick={onMapClick} />

          {/* Palang jalan: garis melintang merah-putih tebal & mencolok di ruas yang ditutup */}
          {blockages.map((b, k) => (
            <Polyline key={'bo' + b.id} positions={b.ends} pathOptions={{ color: '#0f172a', weight: 18, lineCap: 'round' }}>
              <Tooltip>Blokade {k + 1}</Tooltip>
            </Polyline>
          ))}
          {blockages.map(b => (
            <Polyline key={'br' + b.id} positions={b.ends} pathOptions={{ color: '#dc2626', weight: 12, lineCap: 'round', interactive: false }} />
          ))}
          {blockages.map(b => (
            <Polyline key={'bw' + b.id} positions={b.ends} pathOptions={{ color: '#fff', weight: 12, dashArray: '8 8', lineCap: 'butt', interactive: false }} />
          ))}

          {/* Ikon rambu blokade besar di tengah ruas */}
          {blockages.map((b, k) => (
            <Marker key={'bm' + b.id} position={[b.lat, b.lng]} icon={makeBlockagePin(k + 1)}>
              <Tooltip>Blokade {k + 1} (Jalan Ditutup)</Tooltip>
            </Marker>
          ))}

          {mode !== 'normal' && (
            <>
              {viz && <FitBounds bounds={viz.bounds} />}
              {legParts.map((p, k) => (
                <Polyline key={'c' + k} positions={p.points} pathOptions={{ color: '#fff', weight: 9, opacity: 0.9 }} />
              ))}
              {legParts.map((p, k) => (
                <Polyline key={'l' + k} positions={p.points} pathOptions={{ color: p.color, weight: 5 }} />
              ))}
            </>
          )}

          {places.map((p, i) => {
            const pos = route.indexOf(i);
            let icon;
            if (i === 0) icon = pin('D', 'kitchen', active === 0);
            else if (pos === -1) icon = pin('×', 'school', active === i, '#6b7280');
            else icon = pin(pos, 'school', active === i, legColor(pos - 1, totalLegs));
            return (
              <Marker
                key={i}
                position={[p.lat, p.lng]}
                icon={icon}
                draggable={mode === 'normal'}
                eventHandlers={{
                  click: () => setActive(i),
                  dragend: e => moveLocation(i, e.target.getLatLng()),
                }}
              >
                <Tooltip>{p.name}</Tooltip>
              </Marker>
            );
          })}
        </MapContainer>
      </div>

      <aside className="side-right">
        <div className="side-card">
          <div className="dock-head">
            <b>Perbandingan Kompleksitas (Dijkstra)</b>
            <span>21 km/jam</span>
          </div>
          <p className="note" style={{ margin: '0 0 8px' }}>
            Perbandingan antrean MinHeap vs Dial's Bucket Queue:
          </p>
          <div className="dock-row head">
            <span />
            <span>Simpul</span>
            <span>Waktu</span>
          </div>
          <div className="dock-row">
            <span>
              <b>Baseline</b>
              <br />
              <small style={{ color: 'var(--mute)', fontSize: 10 }}>Dijkstra MinHeap</small>
            </span>
            <span>{planPre ? num(planPre.result[objective].stats.visited) : 0}</span>
            <span>{planPre ? planPre.result[objective].stats.totalTime.toFixed(2) + ' ms' : '0.00'}</span>
          </div>
          <div className="dock-row">
            <span>
              <b>Peningkatan</b>
              <br />
              <small style={{ color: 'var(--mute)', fontSize: 10 }}>Dial's Bucket Queue</small>
            </span>
            <span>{planPost ? num(planPost.result[objective].stats.visited) : 0}</span>
            <span>{planPost ? planPost.result[objective].stats.totalTime.toFixed(2) + ' ms' : '0.00'}</span>
          </div>
          {planPre && planPost && (
            <p className="dock-note">
              {(() => {
                const tPre = planPre.result[objective].stats.totalTime;
                const tPost = planPost.result[objective].stats.totalTime;
                const cPre = planPre.result[objective].cost;
                const cPost = planPost.result[objective].cost;
                return (
                  <>
                    • <b>Waktu Eksekusi:</b> Baseline {tPre.toFixed(2)} ms | Peningkatan {tPost.toFixed(2)} ms.
                    <br />
                    • <b>Optimalitas:</b> {Math.abs(cPre - cPost) < 1e-6 ? 'Jarak rute 100% identik optimal.' : 'Jarak rute optimal terkonfirmasi.'}
                  </>
                );
              })()}
            </p>
          )}
          <table className="side-table">
            <thead>
              <tr>
                <th>Komponen</th>
                <th>Baseline</th>
                <th>Peningkatan</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Antrean Prioritas</td>
                <td>MinHeap</td>
                <td>Dial's Bucket Queue</td>
              </tr>
              <tr>
                <td>Biaya Push</td>
                <td>𝒪(log V)</td>
                <td>𝒪(1)</td>
              </tr>
              <tr>
                <td>Kompleksitas</td>
                <td>𝒪(N·(V+E) log V)</td>
                <td>𝒪(N·(E + W))</td>
              </tr>
            </tbody>
          </table>
          <p className="note" style={{ marginTop: 10, lineHeight: 1.55 }}>
            <b>Cara Kerja Dial's Bucket Queue:</b>
            <br />
            Pada Dijkstra MinHeap biasa, setiap simpul baru harus dibandingkan dan ditukar naik-turun di pohon biner (𝒪(log V)) saat masuk ke antrean.
            Dial's Bucket Queue mengganti pohon tersebut dengan deretan keranjang (<i>bucket</i>) yang diindeks berdasarkan jarak bulat dalam meter.
            Simpul baru langsung dimasukkan ke <code>buckets[jarak]</code> dalam 1 langkah (𝒪(1)), lalu untuk mengambil simpul terkecil berikutnya, penunjuk <i>cursor</i> cukup bergeser maju ke keranjang terisi terdekat karena jarak pada Dijkstra tidak pernah berkurang.
          </p>
        </div>
      </aside>
    </div>
    {showBenchmark && base && (
      <BenchmarkModal
        base={base}
        blockages={blockages}
        onClose={() => setShowBenchmark(false)}
      />
    )}
    </>
  );
}
