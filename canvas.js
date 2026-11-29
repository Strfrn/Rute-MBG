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
