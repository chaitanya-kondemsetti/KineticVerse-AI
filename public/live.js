// Live panes of the "How this works" diagram (W). Pulling open MediaPipe or Claude Code
// opens a level that holds one pane instead of a sub-diagram:
// - hands: both hands as the model sees them, 21 points each, drawn live on one small canvas
//   that stands for the whole camera frame;
//   Under it a pinch meter per hand: the thumb to index ratio the pinch decides on.
// - json: what he asked, what ran, and the returned data becoming the diagram (livejson.js).
// The pane is a grabbable item like the floating screen (x, y = centre, w = width, frame
// fractions), so gestures.js moves, resizes and throws it the same way.
// levels.js decides which pane the current level wants; syncLive follows that each frame,
// so back, forward, clear and a new diagram all close or reopen it with no extra calls.

import { EDGES } from './cursors.js';
import { HOW } from './demo.js';
import { PINCH_ON } from './tracking.js';
import { buildClaude } from './livejson.js';

const el = document.getElementById('live');
const head = el.querySelector('.head');
const handsBox = el.querySelector('.hands');
const cv = handsBox.querySelector('canvas');
const hint = handsBox.querySelector('.hint');
const claude = el.querySelector('.claude');
const meters = [...el.querySelectorAll('.meter')].map((m) => ({
  el: m, fill: m.querySelector('.fill'), val: m.querySelector('.val'), shown: false,
}));
// The meter's full length stands for this ratio; an open hand sits near or past it.
const METER_RANGE = 1.2;
meters.forEach((m) => { m.el.querySelector('.tick').style.left = m.el.querySelector('.tlab').style.left = `${(PINCH_ON / METER_RANGE * 100).toFixed(1)}%`; });
let claudeBW = 1;   // the width the Claude pane content was last laid out at
// The hands pane's opening width as a share of the stage: its text, dots and lines are sized
// for this and grow in proportion when the pane is enlarged.
const HANDS_W = 0.34;
const FS_PER_W = 0.04 * 9 / 16 / HANDS_W;   // the Glass label size (4 percent of frame height) per pane width
const c = cv.getContext('2d');

export const live = { active: false, kind: '', x: 0.2, y: 0.52, w: 0.34, aspect: 16 / 9, vx: 0, vy: 0, held: false };

// The model's answer for the newest root diagram from T or speech; null until there is one.
let lastModel = null;
export function rememberModel(topic, data, secs) { lastModel = { topic, data, secs }; }

let W = 1, H = 1, cw = 0, ch = 0;
let drawnEmpty = false;   // the empty hands pane is drawn once, not every frame

export function setLiveStage(w, h) { W = w; H = h; placeLive(); }

/** Applies position and size. The canvas follows the pane's size only when that changes. */
export function placeLive() {
  if (!live.active) return;
  // Whole device pixels for size and place: a layer at a fractional offset draws its text soft.
  const dpr = window.devicePixelRatio || 1;
  const snap = (v) => Math.round(v * dpr) / dpr;
  const pw = snap(live.w * W), ph = snap(pw / live.aspect);
  el.style.width = `${pw}px`;
  el.style.height = `${ph}px`;
  el.style.transform = `translate3d(${snap(live.x * W - pw / 2)}px,${snap(live.y * H - ph / 2)}px,0)`;
  el.classList.toggle('held', live.held);
  // Everything inside is sized from the pane's own width, so an enlarged pane lays its text
  // out again at the larger size. A transform scale would stretch the rasterised text instead.
  el.style.setProperty('--fs', `${(pw * FS_PER_W).toFixed(2)}px`);
  if (live.kind === 'json' && Math.abs(pw - claudeBW) > 0.5) {
    claudeBW = pw;
    buildClaude(claude, lastModel, HOW, pw, ph, false);   // laid out again, already finished
  }
  if (live.kind === 'hands') {
    const w = Math.round(handsBox.clientWidth * dpr), h = Math.round(handsBox.clientHeight * dpr);
    if (w !== cw || h !== ch) { cw = cv.width = w; ch = cv.height = h; drawnEmpty = false; }
  }
}

/** Opens a pane in the side third the opened box came from, so his face in the middle stays free. */
function openLive(kind, fromX) {
  live.kind = kind;
  live.active = true;
  live.held = false;
  live.vx = live.vy = 0;
  // The Claude pane holds two columns, so it gets a little more width; both stay in a side third.
  live.w = kind === 'json' ? 0.38 : 0.34;
  live.x = fromX > 0.5 ? 1 - 0.035 - live.w / 2 : 0.035 + live.w / 2;
  live.y = 0.52;
  el.className = kind;
  if (kind === 'json') {
    // Never empty and never claims a call that did not happen: without a typed topic it shows W's own data.
    const dpr = window.devicePixelRatio || 1;
    claudeBW = Math.round(live.w * W * dpr) / dpr;
    buildClaude(claude, lastModel, HOW, claudeBW, Math.round(claudeBW / live.aspect * dpr) / dpr, true);
  } else {
    head.innerHTML = '<span>21 points per hand, live</span><em>thumb to index distance decides a pinch</em>';
    view.s = 0; lastT = 0;   // starts from the full frame
    for (const m of meters) { m.shown = false; m.el.style.opacity = '0'; }
  }
  el.classList.add('shown');
  placeLive();
}

function closeLive() {
  live.active = false;
  live.held = false;
  live.kind = '';
  el.classList.remove('shown');
}

/** Called each frame with the current level: opens, switches or closes the pane to match it. */
export function syncLive(level) {
  const want = level && level.live ? level.live : '';
  if (want === live.kind) return;
  if (live.kind) closeLive();
  if (want) openLive(want, level.liveFromX);
}

/** True when the point (px) is on the pane, with a margin. */
export function liveHit(px, py, margin) {
  if (!live.active) return false;
  const hw = live.w * W / 2 + margin, hh = live.w * W / live.aspect / 2 + margin;
  return Math.abs(px - live.x * W) < hw && Math.abs(py - live.y * H) < hh;
}

// Auto framing of the hands pane: a view (centre cx, cy in stage px, s = canvas px per stage
// px) eased toward the box around all visible landmarks, so the hands are the picture.
const VIEW_TAU = 0.3;      // seconds; the view glides when a hand enters or leaves instead of snapping
const PAD = 0.18;          // space around the hands, as a share of their box
const MAX_ZOOM = 6;        // times the true scale, so one small far hand does not blow up
const view = { cx: 0, cy: 0, s: 0 };
let lastT = 0;
const TIPS = new Set([4, 8, 12, 16, 20]);
// Index labels per hand, on or off with hysteresis so they do not blink at the limit.
const labelsOn = [false, false];
const rects = new Float32Array(21 * 4);

/** Full frame view: the whole stage fills the pane, as when no hand is seen. */
function fullView() { view.cx = W / 2; view.cy = H / 2; view.s = cw / W; }

/** True when no two of the 21 label boxes overlap, each grown by margin (px). */
function labelsFit(margin) {
  for (let a = 0; a < 21; a++) {
    for (let b = a + 1; b < 21; b++) {
      if (rects[a * 4] - margin < rects[b * 4 + 2] && rects[b * 4] - margin < rects[a * 4 + 2]
        && rects[a * 4 + 1] - margin < rects[b * 4 + 3] && rects[b * 4 + 1] - margin < rects[a * 4 + 3]) return false;
    }
  }
  return true;
}

// Displayed meter numbers, per hand slot, lightly smoothed so two decimals can be read;
// the bar itself takes the live value every frame.
const shownGap = [0, 0];
let lastText = 0;

/**
 * The pinch meters: one per visible hand, left and right as the hands are in the frame. The bar
 * is the same thumb to index ratio over hand size the pinch reads (tracking.js), the tick is
 * where a pinch starts, and bar and tick light up while the app's pinch state is on.
 */
function updateMeters(hands, dt, now) {
  const vis = [0, 1].filter((i) => hands[i].visible);
  // Two hands: by position. One hand: the meter on its own side of the frame.
  const slotOf = [-1, -1];
  if (vis.length === 2) {
    const [a, b] = hands[0].palmX <= hands[1].palmX ? [0, 1] : [1, 0];
    slotOf[a] = 0; slotOf[b] = 1;
  } else if (vis.length === 1) slotOf[vis[0]] = hands[vis[0]].palmX < W / 2 ? 0 : 1;
  const k = dt ? 1 - Math.exp(-dt / 0.12) : 1;
  const writeText = now - lastText > 100;
  if (writeText) lastText = now;
  for (let m = 0; m < 2; m++) {
    const M = meters[m];
    const i = slotOf.indexOf(m);
    if (i < 0) { if (M.shown) { M.shown = false; M.el.style.opacity = '0'; } continue; }
    const h = hands[i];
    if (!M.shown) { M.shown = true; M.el.style.opacity = '1'; shownGap[i] = h.gap; }
    shownGap[i] += k * (h.gap - shownGap[i]);
    M.fill.style.transform = `scaleX(${Math.min(1, h.gap / METER_RANGE).toFixed(3)})`;
    M.el.classList.toggle('on', h.pinching);
    if (writeText) M.val.textContent = shownGap[i].toFixed(2);
  }
}

/**
 * Draws the hands pane from the smoothed points the tracker already made; no extra tracking.
 * Stage coordinates are already mirrored for record mode and the pane mirrors with the stage,
 * so the hand on the left of the frame stays on the left of the pane.
 */
export function drawLiveHands(hands) {
  if (live.kind !== 'hands' || !cw) return;
  const now = performance.now();
  const dt = lastT ? Math.min((now - lastT) / 1000, 0.1) : 0;
  lastT = now;
  const any = hands[0].visible || hands[1].visible;
  hint.style.opacity = any ? '0' : '1';
  updateMeters(hands, dt, now);
  if (!any) {
    // Nothing to show: the view waits at the full frame, so returning hands ease in from there.
    fullView();
    if (drawnEmpty) return;
    drawnEmpty = true;
    c.clearRect(0, 0, cw, ch);
    return;
  }
  drawnEmpty = false;
  if (!view.s) fullView();

  // Target: the box around every visible landmark plus padding, fitted into the pane.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const h of hands) {
    if (!h.visible) continue;
    for (let k = 0; k < 42; k += 2) {
      const x = h.pts[k], y = h.pts[k + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const bw = (x1 - x0) * (1 + 2 * PAD), bh = (y1 - y0) * (1 + 2 * PAD);
  const full = cw / W;
  const ts = Math.max(full, Math.min(full * MAX_ZOOM, cw / Math.max(bw, 1), ch / Math.max(bh, 1)));
  const k = dt ? 1 - Math.exp(-dt / VIEW_TAU) : 1;
  view.cx += k * ((x0 + x1) / 2 - view.cx);
  view.cy += k * ((y0 + y1) / 2 - view.cy);
  view.s += k * (ts - view.s);
  const X = (x) => (x - view.cx) * view.s + cw / 2, Y = (y) => (y - view.cy) * view.s + ch / 2;

  // Sizes in canvas pixels, which are the recording's pixels on his retina screen.
  const dpr = window.devicePixelRatio || 1;
  // Drawn in device pixels at the pane's current size: enlarging the pane draws bigger, never stretches.
  const z = live.w / HANDS_W;
  const r = 2.8 * dpr * z, lw = dpr * Math.max(1, z), fsz = Math.round(10 * dpr * z);
  c.clearRect(0, 0, cw, ch);
  c.lineCap = 'round';
  c.font = `500 ${fsz}px Menlo, "SF Mono", Monaco, monospace`;
  c.textBaseline = 'middle';
  for (let hi = 0; hi < 2; hi++) {
    const h = hands[hi];
    if (!h.visible) continue;
    const p = h.pts;
    c.beginPath();
    for (let e = 0; e < EDGES.length; e += 2) {
      const a = EDGES[e] * 2, b = EDGES[e + 1] * 2;
      c.moveTo(X(p[a]), Y(p[a + 1]));
      c.lineTo(X(p[b]), Y(p[b + 1]));
    }
    c.lineWidth = lw;
    c.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    c.stroke();
    // A pinch is thumb tip to index tip to the model: that segment lights up while it is on.
    if (h.pinching) {
      c.beginPath();
      c.moveTo(X(p[8]), Y(p[9]));
      c.lineTo(X(p[16]), Y(p[17]));
      c.lineWidth = lw * 1.6;
      c.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      c.stroke();
    }
    // Joints, then fingertips a little brighter.
    for (const tips of [false, true]) {
      c.beginPath();
      for (let j = 0; j < 21; j++) {
        if (TIPS.has(j) !== tips) continue;
        const x = X(p[j * 2]), y = Y(p[j * 2 + 1]);
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, Math.PI * 2);
      }
      c.fillStyle = tips ? '#fff' : 'rgba(255, 255, 255, 0.78)';
      c.fill();
    }
    // Index numbers beside each dot, only while all 21 have room; hidden when the hand is small
    // in the pane or the fingers bunch up. Turning on needs extra room, so they do not blink.
    // Neighbouring fingers sit only a label's width apart, so middle and little finger labels go
    // below their dots and the others above: side by side labels never share a line.
    for (let j = 0; j < 21; j++) {
      const finger = j ? (j - 1) >> 2 : 0, below = finger === 2 || finger === 4;
      const x = X(p[j * 2]) + r * 1.5, y = Y(p[j * 2 + 1]) + (below ? r * 2.6 : -r * 2.6);
      const w = fsz * 0.62 * (j > 9 ? 2 : 1);
      rects[j * 4] = x; rects[j * 4 + 1] = y - fsz / 2; rects[j * 4 + 2] = x + w; rects[j * 4 + 3] = y + fsz / 2;
    }
    labelsOn[hi] = labelsFit(labelsOn[hi] ? 0 : fsz * 0.4);
    if (!labelsOn[hi]) continue;
    c.fillStyle = 'rgba(255, 255, 255, 0.5)';
    for (let j = 0; j < 21; j++) c.fillText(String(j), rects[j * 4], (rects[j * 4 + 1] + rects[j * 4 + 3]) / 2);
  }
}
