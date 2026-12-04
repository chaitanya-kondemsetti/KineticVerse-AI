// Which look draws the diagrams: Glass (default, frosted panes as DOM elements with
// arrows on the canvas) or the clean look (all canvas). Everything that draws a
// diagram goes through here, so U can switch live.

import { measure, drawDiagram as drawClean, drawTitle as titleClean, drawThinking as thinkClean } from './diagram.js';
import { measureGlass, glassDiagram, glassTitle, glassCrumb, glassThinking, glassPortal, glassFrame, clearGlass } from './glass.js';
import { updateFlash, setFlowTiming, CLEAN_TIMING } from './flow.js';
import { TUNE } from './glass-tune.js';

export const look = { glass: true };   // Glass on load; U switches

// Glass has its own, calmer pulse timing; the clean look keeps the one it always had.
const GLASS_TIMING = { period: TUNE.PULSE_PERIOD_MS, travel: TUNE.PULSE_TRAVEL_MS, step: TUNE.PULSE_STEP_MS, flash: TUNE.ARRIVE_MS };

function apply() {
  document.body.classList.toggle('glass', look.glass);
  setFlowTiming(look.glass ? GLASS_TIMING : CLEAN_TIMING);
  if (!look.glass) clearGlass();
}
apply();

/** Switches the look. The caller remeasures, since the two looks size their boxes differently. */
export function toggleLook() {
  look.glass = !look.glass;
  apply();
  return look.glass;
}

/** G: Glass without the live blur, for when recording makes the blur expensive. */
export function toggleBlur() {
  return !document.body.classList.toggle('noblur');
}

export function measureDiagram(d, ctx, fs) {
  if (look.glass) measureGlass(d, ctx, fs); else measure(d, ctx, fs);
}

export function drawDiagram(ctx, d, now, W, H, fs, opacity = 1) {
  updateFlash(d, now);
  if (look.glass) glassDiagram(ctx, d, now, W, H, opacity); else drawClean(ctx, d, now, W, H, fs, opacity);
}

export function drawTitle(ctx, text, t, W, H, fs, alpha) {
  if (look.glass) glassTitle(text, t, alpha); else titleClean(ctx, text, t, W, H, fs, alpha);
}

/** The title of a level with no diagram (a live pane): shown plainly, no waiting spinner. */
export function drawCrumb(ctx, text, W, H, fs) {
  if (look.glass) glassCrumb(text); else titleClean(ctx, text, 1, W, H, fs, 1);
}

export function drawThinking(ctx, startedAt, endedAt, now, W, H, fs) {
  if (look.glass) glassThinking(startedAt, endedAt, now); else thinkClean(ctx, startedAt, endedAt, now, W, H, fs);
}

/** The opened box's frame growing out to the picture's edges (t 0..1). */
export function drawPortal(ctx, p, t, W, H) {
  if (look.glass) return glassPortal(p, t);
  const m = 0.03;
  ctx.beginPath();
  ctx.roundRect(p.x + (m * W - p.x) * t, p.y + (m * H - p.y) * t,
    p.w + ((1 - 2 * m) * W - p.w) * t, p.h + ((1 - 2 * m) * H - p.h) * t, 14 + 10 * t);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.25;
  ctx.globalAlpha = 0.8 * (1 - t);
  ctx.stroke();
}

/** Glass frame around the screen-share panel; the clean look uses the video's own border. */
export function drawPanelFrame(panel, grow) {
  if (look.glass) glassFrame(panel, grow);
}
