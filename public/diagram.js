// Diagram model, layout, hit testing, and the clean look's drawing on a 2D canvas.
// Positions are stored normalized to the frame (0..1) so a resize keeps the layout;
// sizes are in CSS pixels and recomputed from the font size by measure().

import { linkPhase } from './flow.js';
import { glow } from './sparks.js';

const STROKE_MS = 650;     // one box outline drawing itself
const BOX_STAGGER = 140;   // delay between boxes starting
const LABEL_MS = 380;
export const LINK_MS = 420;
const LINK_STAGGER = 110;
const FADE_OUT_MS = 320;

// Boxes sit in the left and right thirds; the centre column stays free for the presenter.
const DEFAULT_REGION = { leftX: 0.165, rightX: 0.835, top: 0.25, bottom: 0.85 };

// Reused every frame so drawing allocates nothing.
const DASH = [0, 0];
const NO_DASH = [];

const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/**
 * Slot centres for n boxes as a U: left column top to bottom, right column
 * bottom to top, so a flow crosses the centre once, low, under the face.
 * The region parameter lets a later sub-diagram lay itself out elsewhere.
 */
export function slotPositions(n, region = DEFAULT_REGION) {
  const left = Math.ceil(n / 2);
  const right = n - left;
  const out = [];
  const span = region.bottom - region.top;
  for (let i = 0; i < left; i++) out.push({ x: region.leftX, y: region.top + span * (i + 0.5) / left });
  for (let i = 0; i < right; i++) out.push({ x: region.rightX, y: region.bottom - span * (i + 0.5) / right });
  return out;
}

/** Builds a live diagram from validated server data ({title, boxes, links}). */
export function createDiagram(data, now) {
  const pos = slotPositions(data.boxes.length);
  const byId = new Map();
  const boxes = data.boxes.map((b, i) => {
    // children stays null until a later "open this box" step fills it with a sub-diagram.
    const box = { id: b.id, label: b.label, x: pos[i].x, y: pos[i].y, w: 0, h: 0,
      born: now + i * BOX_STAGGER, lift: 0, hover: 0, held: false, children: null,
      vx: 0, vy: 0,          // momentum, frame fractions per second
      sw: 0, sh: 0,          // extra width and height in px while pulled open with two hands
      openP: 0,              // 0..1, how close the pull is to opening
      gone: false,           // flung out of the frame
      shown: true,           // false while hidden by step-by-step reveal
      flash: 0,              // 0..1, edge brightening when a flow pulse arrives
      exitAt: 0,             // futuristic look: when its collapse-and-blink exit started
      idx: '' };             // flow order number shown on futuristic panels
    byId.set(b.id, box);
    return box;
  });
  const boxesDone = now + (boxes.length - 1) * BOX_STAGGER + STROKE_MS * 0.7;
  const links = data.links.map((l, i) => ({ a: byId.get(l.from), b: byId.get(l.to), born: boxesDone + i * LINK_STAGGER, fadeAt: 0 }));
  const settled = boxesDone + links.length * LINK_STAGGER + LINK_MS;
  return { title: data.title, boxes, links, born: now, settled, fadeOutAt: 0 };
}

/** Sets box sizes from their labels at the current font size. */
export function measure(d, ctx, fs) {
  ctx.font = `500 ${fs}px ${FONT}`;
  for (const b of d.boxes) {
    b.w = Math.max(ctx.measureText(b.label).width + fs * 2.2, fs * 5.6);
    b.h = fs * 2.5;
  }
}

export const FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif';

/** Box under the point (px), with a forgiving margin; the closest centre wins. */
export function hitTest(d, px, py, W, H, margin) {
  let best = null;
  let bestDist = Infinity;
  for (const b of d.boxes) {
    if (b.gone || !b.shown || b.exitAt) continue;
    const dx = Math.abs(px - b.x * W);
    const dy = Math.abs(py - b.y * H);
    if (dx > b.w / 2 + margin || dy > b.h / 2 + margin) continue;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) { bestDist = dist; best = b; }
  }
  return best;
}

export function isAnimating(d, now) {
  return now < d.settled || d.fadeOutAt > 0 || d.links.some((l) => l.fadeAt);
}

/** Marks a box as gone (it left the frame); its arrows fade out, then both are dropped. */
export function removeBox(d, b, now) {
  b.gone = true;
  for (const l of d.links) if ((l.a === b || l.b === b) && !l.fadeAt) l.fadeAt = now;
}

/** Drops gone boxes and fully faded arrows. */
export function prune(d, now) {
  if (d.boxes.some((b) => b.gone)) d.boxes = d.boxes.filter((b) => !b.gone);
  if (d.links.some((l) => l.fadeAt && now - l.fadeAt > LINK_FADE_MS)) d.links = d.links.filter((l) => !l.fadeAt || now - l.fadeAt <= LINK_FADE_MS);
}

const LINK_FADE_MS = 300;

export function isGone(d, now) {
  return d.fadeOutAt > 0 && now - d.fadeOutAt > FADE_OUT_MS;
}

/**
 * Cheap glow: the current path stroked three times, wide and faint to thin and
 * bright. Far cheaper than shadowBlur on lines, and it looks the same at this size.
 */
export function glowStroke(ctx, alpha, boost) {
  ctx.lineWidth = 7;
  ctx.globalAlpha = alpha * 0.045 * boost;
  ctx.stroke();
  ctx.lineWidth = 3.2;
  ctx.globalAlpha = alpha * 0.11 * boost;
  ctx.stroke();
  ctx.lineWidth = 1.25;
  ctx.globalAlpha = alpha * 0.92;
  ctx.stroke();
}

/** Point where the ray from a box centre toward (dx, dy) leaves the box, pushed out by gap. */
function edgePoint(cx, cy, hw, hh, dx, dy, gap, out) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const t = Math.min(ux ? hw / Math.abs(ux) : Infinity, uy ? hh / Math.abs(uy) : Infinity) + gap;
  out.x = cx + ux * t;
  out.y = cy + uy * t;
}

export const P1 = { x: 0, y: 0 };
export const P2 = { x: 0, y: 0 };

/**
 * Arrow end points for a link into P1 and P2 (box edges, pushed out by gap).
 * Returns false when the link should not be drawn: an end hidden, or the boxes overlap
 * (the edge points cross over, so an arrow would point backwards).
 */
export function linkGeom(l, W, H, gap) {
  if (!l.a.shown || !l.b.shown) return false;
  const ax = l.a.x * W, ay = l.a.y * H, bx = l.b.x * W, by = l.b.y * H;
  const sa = 1 + 0.04 * l.a.lift, sb = 1 + 0.04 * l.b.lift;
  edgePoint(ax, ay, (l.a.w * sa + l.a.sw) / 2, (l.a.h * sa + l.a.sh) / 2, bx - ax, by - ay, gap, P1);
  edgePoint(bx, by, (l.b.w * sb + l.b.sw) / 2, (l.b.h * sb + l.b.sh) / 2, ax - bx, ay - by, gap, P2);
  return (P2.x - P1.x) * (bx - ax) + (P2.y - P1.y) * (by - ay) > 0;
}

function drawLink(ctx, l, now, W, H, alpha) {
  const p = easeOut(clamp01((now - l.born) / LINK_MS));
  if (p <= 0) return;
  if (l.fadeAt) alpha *= 1 - clamp01((now - l.fadeAt) / LINK_FADE_MS);
  if (!linkGeom(l, W, H, 7)) return;
  const dx = P2.x - P1.x, dy = P2.y - P1.y;
  const ex = P1.x + dx * p, ey = P1.y + dy * p;
  ctx.beginPath();
  ctx.moveTo(P1.x, P1.y);
  ctx.lineTo(ex, ey);
  // Small open chevron head, grown in over the last part of the line draw.
  if (p > 0.6) {
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    const s = 9 * clamp01((p - 0.6) / 0.4);
    ctx.moveTo(ex - ux * s - uy * s * 0.6, ey - uy * s + ux * s * 0.6);
    ctx.lineTo(ex, ey);
    ctx.lineTo(ex - ux * s + uy * s * 0.6, ey - uy * s - ux * s * 0.6);
  }
  glowStroke(ctx, alpha * 0.85, 1);
  // Flow: a soft white pulse travelling from source to target.
  const f = p >= 1 ? linkPhase(l, now) : -1;
  if (f >= 0) {
    const a0 = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, P1.x + dx * f, P1.y + dy * f, 22, alpha * 0.9, 0);
    ctx.globalCompositeOperation = a0;
  }
}

function drawBox(ctx, b, now, W, H, fs, alpha) {
  const t = (now - b.born) / STROKE_MS;
  if (t <= 0 || !b.shown) return;
  const s = 1 + 0.04 * b.lift;
  const w = b.w * s + b.sw, h = b.h * s + b.sh;
  const x = b.x * W - w / 2, y = b.y * H - h / 2;
  const r = Math.min(h * 0.32, 14);
  const p = easeOut(clamp01(t));
  const fillA = easeOut(clamp01(t - 0.55));

  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fillA > 0) {
    // Dark glass behind the label so it reads over any background.
    ctx.fillStyle = 'rgb(8, 10, 14)';
    ctx.globalAlpha = alpha * fillA * (0.42 + 0.12 * b.lift);
    ctx.fill();
  }
  if (p < 1) {
    const perim = 2 * (w + h) - (8 - 2 * Math.PI) * r;
    DASH[0] = perim * p;
    DASH[1] = perim;
    ctx.setLineDash(DASH);
  }
  glowStroke(ctx, alpha * (0.85 + 0.15 * Math.max(b.lift, b.hover)), 1 + 1.4 * Math.max(b.lift, b.hover * 0.6) + 2.5 * b.openP + 2 * b.flash);
  if (p < 1) ctx.setLineDash(NO_DASH);

  const la = easeOut(clamp01((now - b.born - STROKE_MS * 0.45) / LABEL_MS));
  if (la > 0) {
    ctx.fillStyle = '#fff';
    ctx.globalAlpha = alpha * la;
    ctx.shadowBlur = 10;
    ctx.fillText(b.label, b.x * W, b.y * H + fs * 0.04);
    ctx.shadowBlur = 0;
  }
}

/** Draws the whole diagram; the context's styles are set here once per frame. */
export function drawDiagram(ctx, d, now, W, H, fs, opacity = 1) {
  const alpha = opacity * (d.fadeOutAt ? 1 - clamp01((now - d.fadeOutAt) / FADE_OUT_MS) : 1);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const l of d.links) drawLink(ctx, l, now, W, H, alpha);

  ctx.font = `500 ${fs}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
  for (const b of d.boxes) drawBox(ctx, b, now, W, H, fs, alpha);
  drawTitle(ctx, d.title, (now - d.born) / 500, W, H, fs, alpha);
}

/** Small letter-spaced title above the left column. */
export function drawTitle(ctx, text, t, W, H, fs, alpha) {
  const a = easeOut(clamp01(t));
  if (a <= 0 || !text) return;
  ctx.font = `500 ${Math.round(fs * 0.62)}px ${FONT}`;
  ctx.letterSpacing = `${(fs * 0.14).toFixed(1)}px`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = alpha * a * 0.62;
  ctx.shadowBlur = 8;
  ctx.fillText(text.toUpperCase(), W * 0.065, H * 0.115);
  ctx.shadowBlur = 0;
  ctx.letterSpacing = '0px';
}

/**
 * The wait state: faint outlines where boxes will land, each with a short bright
 * segment running around it, so the frame is alive for however long the model takes.
 */
export function drawThinking(ctx, startedAt, endedAt, now, W, H, fs) {
  const out = endedAt ? 1 - clamp01((now - endedAt) / 350) : 1;
  if (out <= 0) return;
  const pos = slotPositions(6);
  const w = fs * 7, h = fs * 2.5, r = Math.min(h * 0.32, 14);
  const perim = 2 * (w + h) - (8 - 2 * Math.PI) * r;
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const appear = easeOut(clamp01((now - startedAt - i * 90) / 400));
    if (appear <= 0) continue;
    const x = pos[i].x * W - w / 2, y = pos[i].y * H - h / 2;
    const pulse = 0.5 + 0.5 * Math.sin((now - startedAt) / 1000 * Math.PI * 1.4 - i * 0.6);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.lineWidth = 1;
    ctx.globalAlpha = out * appear * (0.08 + 0.1 * pulse);
    ctx.stroke();
    DASH[0] = perim * 0.16;
    DASH[1] = perim * 0.84;
    ctx.setLineDash(DASH);
    ctx.lineDashOffset = -((now - startedAt) * 0.09 + i * perim * 0.17);
    glowStroke(ctx, out * appear * 0.7, 1);
    ctx.setLineDash(NO_DASH);
    ctx.lineDashOffset = 0;
  }
}
