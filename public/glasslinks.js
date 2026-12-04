// Glass look, canvas part: the arrows and the quiet pulse along them. Arrows are
// straight, edge to edge, on the geometry the product already computes (linkGeom);
// the pulse position comes from flow.js, so it follows dragged panes and the O key.

import { linkGeom, P1, P2, LINK_MS } from './diagram.js';
import { linkPhase } from './flow.js';
import { TUNE } from './glass-tune.js';

const LINK_FADE_MS = 300;   // same as the clean look: arrows of a thrown pane fade out
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 4);

// A soft round glow, drawn once and stamped under the pulse: far cheaper than a blur per frame.
const GLOW = document.createElement('canvas');
{
  GLOW.width = GLOW.height = 96;
  const c = GLOW.getContext('2d'), g = c.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  g.addColorStop(0.2, 'rgba(255, 255, 255, 0.42)');
  g.addColorStop(0.55, 'rgba(255, 255, 255, 0.1)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 96, 96);
}

/** The pulse at fraction f of the arrow P1 to P2: a short fading tail and a soft point of light. */
function drawPulse(ctx, f, alpha, fs) {
  const dx = P2.x - P1.x, dy = P2.y - P1.y;
  // Fades in after leaving and out before arriving, so it never pops on or off.
  const ends = Math.min(1, f / TUNE.PULSE_FADE, (1 - f) / TUNE.PULSE_FADE);
  const a = alpha * TUNE.PULSE_BRIGHTNESS * ends;
  const x = P1.x + dx * f, y = P1.y + dy * f;
  const t0 = Math.max(0, f - TUNE.PULSE_TAIL);
  ctx.beginPath();
  ctx.moveTo(P1.x + dx * t0, P1.y + dy * t0);
  ctx.lineTo(x, y);
  ctx.lineWidth = fs * 0.09;
  ctx.globalAlpha = a * 0.6;
  ctx.stroke();
  const r = fs * TUNE.PULSE_GLOW;
  ctx.globalAlpha = a;
  ctx.drawImage(GLOW, x - r, y - r, r * 2, r * 2);
}

/** Draws every arrow of d. fs is the Glass label size; alpha the level's opacity. */
export function drawGlassLinks(ctx, d, now, W, H, fs, alpha) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#fff';
  for (const l of d.links) {
    const p = easeOut((now - l.born) / LINK_MS);   // born is Infinity while reveal hides the arrow
    if (!(p > 0) || !linkGeom(l, W, H, fs * 0.24)) continue;
    const a = l.fadeAt ? alpha * (1 - clamp01((now - l.fadeAt) / LINK_FADE_MS)) : alpha;
    const dx = P2.x - P1.x, dy = P2.y - P1.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, ex = P1.x + dx * p, ey = P1.y + dy * p;
    ctx.beginPath();
    ctx.moveTo(P1.x, P1.y);
    ctx.lineTo(ex, ey);
    if (p > 0.6) {
      // Open chevron head, grown in over the last part of the line draw.
      const s = fs * 0.26 * clamp01((p - 0.6) / 0.4);
      ctx.moveTo(ex - ux * s - uy * s * 0.62, ey - uy * s + ux * s * 0.62);
      ctx.lineTo(ex, ey);
      ctx.lineTo(ex - ux * s + uy * s * 0.62, ey - uy * s - ux * s * 0.62);
    }
    // A dark, wider stroke under the white one: invisible on a dark room, and the
    // only reason a thin white line survives light wood and a white shirt.
    ctx.strokeStyle = '#000';
    ctx.lineWidth = fs * 0.22;
    ctx.globalAlpha = a * 0.22;
    ctx.stroke();
    // Then a faint wide pass and the core: a line of light with a little bloom.
    ctx.strokeStyle = '#fff';
    ctx.globalAlpha = a * 0.08;
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, fs * 0.065);
    ctx.globalAlpha = a * 0.86;
    ctx.stroke();
    // Small port where the arrow leaves its source.
    ctx.beginPath();
    ctx.arc(P1.x, P1.y, fs * 0.075, 0, Math.PI * 2);
    ctx.globalAlpha = a * 0.9;
    ctx.fill();
    const f = p >= 1 ? linkPhase(l, now) : -1;
    if (f >= 0) drawPulse(ctx, f, a, fs);
  }
}
