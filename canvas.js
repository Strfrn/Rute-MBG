const LEG_COLORS = [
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
const RETURN_LEG_COLOR = '#14b8a6';

function legColor(k, totalLegs) {
  if (k === totalLegs - 1) return RETURN_LEG_COLOR;
  return LEG_COLORS[k % LEG_COLORS.length];
}

export function drawCarSprite(ctx, x, y, angleRad) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);

  // Flat delivery van body (pointing +X, zero shadow)
  ctx.fillStyle = '#f59e0b';
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-12, -8, 24, 16, 4);
  ctx.fill();
  ctx.stroke();

  // Windshield cab
  ctx.fillStyle = '#111827';
  ctx.fillRect(3, -5.5, 5, 11);

  // Headlights
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(10, -5.5, 2, 3);
  ctx.fillRect(10, 2.5, 2, 3);

  ctx.restore();
}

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
  ctx.fillStyle = '#f3f4f6';
  ctx.fillRect(0, 0, width, height);

  if (!points.length) return;

  const { activePath = [], trailPaths = [], searching = false, bestRoute = [], modeLabel = '', focusLeg = -1, carProgress = -1 } = state;

  // Background complete graph edges + blocked (Infinity) edges
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const blocked = !Number.isFinite(matrix?.[i]?.[j]) || !Number.isFinite(matrix?.[j]?.[i]);
      if (blocked) {
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
      } else {
        ctx.strokeStyle = 'rgba(17, 24, 39, 0.14)';
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.moveTo(points[i].x, points[i].y);
      ctx.lineTo(points[j].x, points[j].y);
      ctx.stroke();

      if (blocked) {
        const mx = (points[i].x + points[j].x) / 2;
        const my = (points[i].y + points[j].y) / 2;
        ctx.setLineDash([]);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx - 5, my - 5);
        ctx.lineTo(mx + 5, my + 5);
        ctx.moveTo(mx + 5, my - 5);
        ctx.lineTo(mx - 5, my + 5);
        ctx.stroke();
      }
    }
  }
  ctx.setLineDash([]);

  // Optimal route lines per destination leg with optional Next/Prev step highlight
  const hasFocus = focusLeg >= 0 && bestRoute.length >= 2 && focusLeg < bestRoute.length - 1;
  const focusA = hasFocus ? bestRoute[focusLeg] : -1;
  const focusB = hasFocus ? bestRoute[focusLeg + 1] : -1;

  if (bestRoute.length >= 2) {
    const totalLegs = bestRoute.length - 1;
    if (searching) {
      // Mask full destination colors during DFS search so active search remains focal
      ctx.save();
      ctx.strokeStyle = 'rgba(107, 114, 128, 0.28)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      for (let k = 0; k < totalLegs; k++) {
        const a = points[bestRoute[k]];
        const b = points[bestRoute[k + 1]];
        if (!a || !b) continue;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      ctx.restore();
    } else {
      const drawOrder = [];
      for (let k = 0; k < totalLegs; k++) {
        if (k !== focusLeg) drawOrder.push(k);
      }
      if (hasFocus) drawOrder.push(focusLeg);

      for (const k of drawOrder) {
        const a = points[bestRoute[k]];
        const b = points[bestRoute[k + 1]];
        if (!a || !b) continue;
        const focused = !hasFocus || k === focusLeg;
        const color = legColor(k, totalLegs);

        ctx.save();
        ctx.globalAlpha = focused ? 1 : 0.2;
        ctx.strokeStyle = color;
        ctx.lineWidth = hasFocus && k === focusLeg ? 5 : 3;
        if (k === totalLegs - 1) ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }

      ctx.font = '600 11px Outfit, system-ui, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < totalLegs; k++) {
        if (hasFocus && k !== focusLeg) continue;
        const a = points[bestRoute[k]];
        const b = points[bestRoute[k + 1]];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const dist = matrix[bestRoute[k]][bestRoute[k + 1]];
        const label = dist >= 1000 ? `${(dist / 1000).toFixed(2)}km` : `${Math.round(dist)}m`;
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(mx - tw / 2, my - 10, tw, 20);
        ctx.strokeStyle = legColor(k, totalLegs);
        ctx.lineWidth = 2;
        ctx.strokeRect(mx - tw / 2, my - 10, tw, 20);
        ctx.fillStyle = '#111827';
        ctx.fillText(label, mx, my);
      }
    }
  }

  // Fading ghost trails of recent DFS branches
  const trailAlphas = [0.16, 0.28, 0.44];
  for (let tIdx = 0; tIdx < trailPaths.length; tIdx++) {
    const tp = trailPaths[tIdx];
    if (!tp || tp.length < 2) continue;
    ctx.save();
    ctx.globalAlpha = trailAlphas[Math.min(tIdx, trailAlphas.length - 1)];
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(points[tp[0]].x, points[tp[0]].y);
    for (let k = 1; k < tp.length; k++) ctx.lineTo(points[tp[k]].x, points[tp[k]].y);
    ctx.stroke();
    ctx.restore();
  }

  // Active DFS branch on top with crisp casing
  if (activePath.length >= 2) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(points[activePath[0]].x, points[activePath[0]].y);
    for (let k = 1; k < activePath.length; k++) ctx.lineTo(points[activePath[k]].x, points[activePath[k]].y);
    ctx.stroke();

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(points[activePath[0]].x, points[activePath[0]].y);
    for (let k = 1; k < activePath.length; k++) ctx.lineTo(points[activePath[k]].x, points[activePath[k]].y);
    ctx.stroke();
    ctx.restore();
  }

  // Nodes (0 = SPPG depot square, 1..N-1 = school circles)
  for (const p of points) {
    const isDepot = p.index === 0;
    const isActiveEnd = activePath.length && activePath[activePath.length - 1] === p.index;
    const isFocusedNode = !hasFocus || p.index === focusA || p.index === focusB;

    ctx.save();
    ctx.globalAlpha = isFocusedNode ? 1 : 0.35;
    ctx.beginPath();
    if (isDepot) {
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 2;
      ctx.fillRect(p.x - 14, p.y - 14, 28, 28);
      ctx.strokeRect(p.x - 14, p.y - 14, 28, 28);
    } else {
      ctx.fillStyle = isActiveEnd ? '#2563eb' : '#ffffff';
      ctx.strokeStyle = isActiveEnd ? '#1e40af' : '#111827';
      ctx.lineWidth = hasFocus && (p.index === focusA || p.index === focusB) ? 3 : 2;
      ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = isDepot ? '#111827' : isActiveEnd ? '#ffffff' : '#111827';
    ctx.font = '700 11px Outfit, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isDepot ? 'S0' : String(p.index), p.x, p.y + 0.5);

    ctx.fillStyle = '#111827';
    ctx.font = '600 11px Outfit, system-ui, sans-serif';
    ctx.fillText(p.short, p.x, p.y + 23);
    ctx.restore();
  }

  // Animated delivery car along 2D route edges
  if (carProgress >= 0 && carProgress <= 1 && bestRoute.length >= 2) {
    const segLens = [];
    let totalLen = 0;
    for (let k = 0; k < bestRoute.length - 1; k++) {
      const a = points[bestRoute[k]];
      const b = points[bestRoute[k + 1]];
      const d = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
      segLens.push(d);
      totalLen += d;
    }
    if (totalLen > 0) {
      let rem = carProgress * totalLen;
      for (let k = 0; k < segLens.length; k++) {
        const d = segLens[k];
        if (rem <= d || k === segLens.length - 1) {
          const a = points[bestRoute[k]];
          const b = points[bestRoute[k + 1]];
          const frac = d > 0 ? Math.min(1, Math.max(0, rem / d)) : 0;
          const cx = a.x + (b.x - a.x) * frac;
          const cy = a.y + (b.y - a.y) * frac;
          drawCarSprite(ctx, cx, cy, Math.atan2(b.y - a.y, b.x - a.x));
          break;
        }
        rem -= d;
      }
    }
  }

  if (modeLabel) {
    const bw = Math.min(width - 24, 320);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(12, 12, bw, 28);
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 12, bw, 28);
    ctx.fillStyle = '#111827';
    ctx.font = '600 12px Outfit, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(modeLabel, 22, 26);
  }
}
