// Pinch cursors (a soft ring, or a small reticle in the futuristic look) and the
// optional hand skeleton (H).

// The standard 21 point hand connections, as start and end index pairs.
export const EDGES = [0, 1, 1, 2, 2, 3, 3, 4, 0, 5, 5, 6, 6, 7, 7, 8, 5, 9, 9, 10, 10, 11, 11, 12,
  9, 13, 13, 14, 14, 15, 15, 16, 13, 17, 17, 18, 18, 19, 19, 20, 0, 17];

/** Reticle: a thin ring with four ticks; pinching tightens it and lights the centre. */
function reticle(ctx, x, y, pinching) {
  const r = pinching ? 7 : 10;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x - r - 6, y); ctx.lineTo(x - r - 2, y);
  ctx.moveTo(x + r + 2, y); ctx.lineTo(x + r + 6, y);
  ctx.moveTo(x, y - r - 6); ctx.lineTo(x, y - r - 2);
  ctx.moveTo(x, y + r + 2); ctx.lineTo(x, y + r + 6);
  ctx.globalAlpha = pinching ? 0.95 : 0.6;
  ctx.stroke();
  if (pinching) { ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill(); }
}

export function drawCursors(ctx, pointers, mouse, holo) {
  const color = holo ? 'rgb(170, 228, 255)' : '#fff';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.2;
  for (const p of pointers) {
    if (!p.visible || (p === mouse && !p.pinching)) continue;
    if (holo) { reticle(ctx, p.x, p.y, p.pinching); continue; }
    ctx.beginPath();
    if (p.pinching) {
      ctx.globalAlpha = 0.9;
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.globalAlpha = 0.25;
      ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    } else {
      ctx.globalAlpha = 0.5;
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
}

export function drawSkeletons(ctx, hands) {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 1;
  for (const h of hands) {
    if (!h.visible) continue;
    const p = h.pts;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    for (let e = 0; e < EDGES.length; e += 2) {
      const a = EDGES[e] * 2, b = EDGES[e + 1] * 2;
      ctx.moveTo(p[a], p[a + 1]);
      ctx.lineTo(p[b], p[b + 1]);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    for (let k = 0; k < 42; k += 2) {
      ctx.moveTo(p[k] + 2.5, p[k + 1]);
      ctx.arc(p[k], p[k + 1], 2.5, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}
