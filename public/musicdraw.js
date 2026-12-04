// Drawing for music mode. At rest: thin white strings with ticks and end caps; being
// stretched: dashed. Played: the string whips into a wide jagged wave that settles into
// a clean standing wave, splits into spectrum bands (red for low notes, violet for high)
// that recombine to white as the note dies, throws a shockwave ring, sparks and, when
// hit hard, lightning to nearby strings. Each echo repeat sends a fainter light pulse
// along the string, in time with the sound. A hard strum blooms the whole frame.
// That is the "spectrum" look. The "arc" look (default, drawArcString below) is white and one
// accent colour only: a crisp oscilloscope like standing wave, a welding spray, a thin ring.

import { hands } from './tracking.js';
import { NOTES, linger, ECHO_S, echoFb, isTrippy } from './pluck.js';
import { tauFor } from './voices.js';
import { FONT, glowStroke } from './diagram.js';
import { drawSparks, glow, cssOf, isFire } from './sparks.js';
import { music, fx, hueColor } from './music.js';
import { musicLook, accent } from './musiclook.js';

const SEGS = 28;
const PULSE_MS = 300;            // light pulse from the pluck point to the ends
const FLARE_MS = 450;
const SHOCK_MS = 420;
const ARC_MS = 200;
const BLOOM_MS = 320;
const FIRE_FLARE_MS = 200;       // the fire look's strum flare, shorter than the spectrum bloom
const ECHOES = 4;                // visible echo re-pulses
const BANDS = 5;                 // prism bands while ringing
const DASH = [0, 0];
const NO_DASH = [];
let W = 1, H = 1, fs = 20;

/**
 * Displacement (px) at position f (0..1). Early on a violent random crackle dominates,
 * strongest near the pluck point; it dies within about 0.4 s and leaves a clean
 * standing wave (three modes weighted by where it was plucked).
 */
function wave(s, f, age, A, fv) {
  if (A === 0) return 0;
  const w = 2 * Math.PI * fv * age;
  const near = Math.exp(-((f - s.pv) * (f - s.pv)) / 0.02);
  const shape = Math.sin(Math.PI * f);
  return A * (shape * Math.cos(w)
    + s.c2 * Math.sin(2 * Math.PI * f) * Math.cos(2 * w) * Math.exp(-age * 1.5)
    + s.c3 * Math.sin(3 * Math.PI * f) * Math.cos(3 * w) * Math.exp(-age * 3)
    + (Math.random() - 0.5) * 2.2 * shape * (0.4 + 1.2 * near) * Math.exp(-age * 6));
}

const pts = new Float32Array((SEGS + 1) * 2);
const offs = new Float32Array(SEGS + 1);

function trace(ctx, ax, ay, bx, by, nx, ny, shift) {
  ctx.beginPath();
  for (let k = 0; k <= SEGS; k++) {
    const f = k / SEGS, o = offs[k] * (1 + shift * 0.15) + shift * Math.sin(Math.PI * f) * fs * 0.25;
    const x = ax + (bx - ax) * f + nx * o, y = ay + (by - ay) * f + ny * o;
    if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    if (shift === 0) { pts[k * 2] = x; pts[k * 2 + 1] = y; }
  }
}

// Arc look timing.
const ARC_SHOCK_MS = 300;        // one thin white ring, fast and faint
const ARC_FLASH_MS = 120;        // a hard strum: a brief white line along the frame edge
const ARC_FLARE_MS = 160;        // a small white point at the pluck

/**
 * Arc look string: a hairline at rest; plucked, a clean standing wave like a scope trace,
 * a 1.5 px white core in a narrow accent halo, decaying with the note. Pitch shows as
 * shape, not colour: higher notes have more nodes and a faster shimmer, lower ones swing
 * wide and slow. Brightness follows loudness.
 */
function drawArcString(ctx, s, now, lm) {
  const ax = s.ax * W, ay = s.ay * H, bx = s.bx * W, by = s.by * H;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
  const age = (now - s.at) / 1000;
  const tau = (1.2 - s.note * 0.04) * lm;
  const env = age >= 0 && age < 6 ? s.amp * Math.exp(-age / tau) : 0;
  const bt = tauFor(s.note) * 1000;
  const body = isTrippy() && age >= 0 ? s.amp * Math.exp(-age * 1000 / bt) : 0;
  const sym = s.symAt ? 0.3 * Math.exp(-Math.max(0, now - s.symAt) / bt) : 0;
  const modes = 1 + Math.floor(s.note / 4);            // 1 node pair low, up to 4 high
  const fv = 2.5 + s.note * 0.9;                       // visual vibration rate, faster for high notes
  const scale = H * Math.min(1, len / (W * 0.12));
  // Swing: wide for low notes, tight for high ones; a held or ringing note keeps a fine steady one.
  const A = (env * (0.05 - s.note * 0.0022) + Math.max(body * 0.004, s.bowed ? 0.004 : 0)) * scale;
  const ac = accent(), w = 2 * Math.PI * fv * age;
  for (let k = 0; k <= SEGS; k++) {
    const f = k / SEGS;
    offs[k] = A === 0 ? 0 : A * (Math.sin(modes * Math.PI * f) * Math.cos(modes * w) * 0.8 + Math.sin(Math.PI * f) * Math.cos(w) * 0.35);
  }
  if (s.creating) {
    DASH[0] = fs * 0.45; DASH[1] = fs * 0.35;
    ctx.setLineDash(DASH);
    ctx.strokeStyle = '#fff';
    trace(ctx, ax, ay, bx, by, nx, ny, 0);
    ctx.lineWidth = 1.5; ctx.globalAlpha = 0.9; ctx.stroke();
    ctx.setLineDash(NO_DASH);
  } else {
    const e = Math.min(1, Math.max(env * 2, body * 0.8, s.bowed ? 0.55 : 0));
    trace(ctx, ax, ay, bx, by, nx, ny, 0);
    if (e > 0.02) {
      ctx.strokeStyle = cssOf(ac);
      ctx.lineWidth = 6; ctx.globalAlpha = 0.45 * e; ctx.stroke();   // narrow accent halo
      ctx.lineWidth = 3; ctx.globalAlpha = 0.55 * e; ctx.stroke();
    }
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = s.held ? 2.5 : 1.2 + 0.6 * e;
    ctx.globalAlpha = 0.75 + 0.25 * e; ctx.stroke();
    if (sym > 0.02 && e <= 0.02) {
      // A sympathetic answer: a faint accent hairline vibration, no glow.
      for (let k = 0; k <= SEGS; k++) offs[k] = sym * 0.01 * scale * Math.sin(Math.PI * k / SEGS) * Math.cos(w * 2);
      trace(ctx, ax, ay, bx, by, nx, ny, 0);
      ctx.strokeStyle = cssOf(ac); ctx.lineWidth = 1; ctx.globalAlpha = Math.min(1, sym * 2.5); ctx.stroke();
      for (let k = 0; k <= SEGS; k++) offs[k] = 0;
      trace(ctx, ax, ay, bx, by, nx, ny, 0);
    }
    if (s.bowed) {
      // Held: a small bright point under the finger.
      const k = Math.round((s.bowK || 0.5) * SEGS);
      glow(ctx, pts[k * 2], pts[k * 2 + 1], fs * 1.1, 0.8, ac);
      ctx.beginPath(); ctx.fillStyle = '#fff'; ctx.globalAlpha = 1;
      ctx.arc(pts[k * 2], pts[k * 2 + 1], 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  ticksAndLabel(ctx, s, ax, ay, ux, uy, nx, ny);
  if (age >= 0 && age < 1 && !s.creating) {
    const ms = now - s.at;
    if (ms < ARC_FLARE_MS) glow(ctx, s.flareX, s.flareY, fs * (1.4 + 1.6 * s.amp), (1 - ms / ARC_FLARE_MS) * 1.2, 0);
    if (ms < ARC_SHOCK_MS) {
      const t = ms / ARC_SHOCK_MS;
      ctx.beginPath();
      ctx.arc(s.flareX, s.flareY, W * (0.015 + 0.06 * s.amp) * Math.sqrt(t), 0, Math.PI * 2);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.globalAlpha = 0.5 * (1 - t); ctx.stroke();
    }
  }
}

/** Ruler ticks, end caps and the note name: the same in both looks. */
function ticksAndLabel(ctx, s, ax, ay, ux, uy, nx, ny) {
  const bx = s.bx * W, by = s.by * H;
  ctx.strokeStyle = '#fff';
  ctx.beginPath();
  const tick = fs * 0.18, cap = fs * 0.45;
  for (let k = 2; k < SEGS - 1; k += 2) {
    const px = pts[k * 2], py = pts[k * 2 + 1];
    ctx.moveTo(px - nx * tick, py - ny * tick); ctx.lineTo(px + nx * tick, py + ny * tick);
  }
  if (!s.creating) {
    ctx.moveTo(ax - nx * cap, ay - ny * cap); ctx.lineTo(ax + nx * cap, ay + ny * cap);
    ctx.moveTo(bx - nx * cap, by - ny * cap); ctx.lineTo(bx + nx * cap, by + ny * cap);
  }
  ctx.lineWidth = 1; ctx.globalAlpha = 0.45; ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = s.creating ? 0.95 : 0.55;
  ctx.fillText(NOTES[s.note].name, ax - ux * fs * 1.1, ay - uy * fs * 1.1);
}

function drawString(ctx, s, now, lm) {
  if (musicLook.arc) return drawArcString(ctx, s, now, lm);
  const ax = s.ax * W, ay = s.ay * H, bx = s.bx * W, by = s.by * H;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
  const age = (now - s.at) / 1000;
  const tau = (1.2 - s.note * 0.04) * lm;
  const env = age >= 0 && age < 6 ? s.amp * Math.exp(-age / tau) : 0;
  // While the note is still audible (long trippy body, a held bow, a sympathetic answer)
  // the string keeps a soft glow and a small clean standing wave.
  const bt = tauFor(s.note) * 1000;
  const body = isTrippy() && age >= 0 ? s.amp * Math.exp(-age * 1000 / bt) : 0;
  const sym = s.symAt ? 0.3 * Math.exp(-Math.max(0, now - s.symAt) / bt) : 0;
  const glowEnv = Math.max(body, sym, s.bowed ? 0.7 : 0);
  // A hard pluck swings about 5 percent of the frame height; low strings wider and slower.
  const A = (env * (0.065 - s.note * 0.0018) + glowEnv * 0.006) * H * Math.min(1, len / (W * 0.12));
  const fv = 3 + s.note * 0.7;
  for (let k = 0; k <= SEGS; k++) offs[k] = wave(s, k / SEGS, age, A, fv);
  const col = hueColor(s.note);
  if (s.creating) {
    DASH[0] = fs * 0.45; DASH[1] = fs * 0.35;
    ctx.setLineDash(DASH);
    ctx.strokeStyle = '#fff';
    trace(ctx, ax, ay, bx, by, nx, ny, 0);
    glowStroke(ctx, 1, 1.5);
    ctx.setLineDash(NO_DASH);
    glow(ctx, ax, ay, fs * 1.2, 0.9, 0);
    glow(ctx, bx, by, fs * 1.2, 0.9, 0);
  } else {
    const e = Math.min(1, env * 2.2);
    // Fire: the same motion, a third less glow (width and opacity), so it reads darker and more serious.
    const dk = isFire() ? 0.67 : 1;
    if (e > 0.02) {
      // Prism: spectrum bands fanned around the wave, wider while loud, merging as it dies.
      // In the fire look the bands are neighbouring heats: red, orange and a white hot core.
      const spread = e * 1.6;
      for (let b = 0; b < BANDS; b++) {
        const c = Math.max(5, Math.min(14, col + (b - 2) * 2));
        ctx.strokeStyle = cssOf(c);
        trace(ctx, ax, ay, bx, by, nx, ny, (b - 2) * spread);
        ctx.lineWidth = 2 + 3 * e; ctx.globalAlpha = 0.5 * e * dk; ctx.stroke();
      }
      ctx.strokeStyle = cssOf(col);
      trace(ctx, ax, ay, bx, by, nx, ny, 0);
      ctx.lineWidth = fs * 1.5 * dk; ctx.globalAlpha = 0.1 * e * dk; ctx.stroke();
      ctx.lineWidth = fs * 0.55 * dk; ctx.globalAlpha = 0.3 * e * dk; ctx.stroke();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.8; ctx.globalAlpha = 0.6 + 0.4 * (1 - e); ctx.stroke();
    } else {
      ctx.strokeStyle = '#fff';
      trace(ctx, ax, ay, bx, by, nx, ny, 0);
      glowStroke(ctx, 0.9, s.held ? 2.5 : 1);
      if (s.held) { ctx.lineWidth = 3; ctx.globalAlpha = 1; ctx.stroke(); }   // grabbed: brighter and thicker
      if (glowEnv > 0.02) {
        ctx.strokeStyle = cssOf(col);
        ctx.lineWidth = fs * 0.7 * dk; ctx.globalAlpha = 0.22 * glowEnv * dk; ctx.stroke();
        ctx.lineWidth = 2.4; ctx.globalAlpha = 0.6 * glowEnv * dk; ctx.stroke();
      }
    }
    if (s.bowed) {
      // Held: a shimmer of light under the finger.
      const k = Math.round((s.bowK || 0.5) * SEGS);
      glow(ctx, pts[k * 2], pts[k * 2 + 1], fs * (2.2 + 0.6 * Math.sin(now / 90)), 0.8, col);
    }
  }
  // Ruler ticks and end caps.
  ctx.strokeStyle = '#fff';
  ctx.beginPath();
  const tick = fs * 0.18, cap = fs * 0.45;
  for (let k = 2; k < SEGS - 1; k += 2) {
    const px = pts[k * 2], py = pts[k * 2 + 1];
    ctx.moveTo(px - nx * tick, py - ny * tick); ctx.lineTo(px + nx * tick, py + ny * tick);
  }
  if (!s.creating) {
    ctx.moveTo(ax - nx * cap, ay - ny * cap); ctx.lineTo(ax + nx * cap, ay + ny * cap);
    ctx.moveTo(bx - nx * cap, by - ny * cap); ctx.lineTo(bx + nx * cap, by + ny * cap);
  }
  ctx.lineWidth = 1; ctx.globalAlpha = 0.45; ctx.stroke();
  if (age >= 0 && age < 3.5 && !s.creating) effects(ctx, s, now, age, ax, ay, bx, by, col);
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = s.creating ? 0.95 : 0.55;
  ctx.fillText(NOTES[s.note].name, ax - ux * fs * 1.1, ay - uy * fs * 1.1);
}

/** Flare, shockwave ring, light pulse to the ends with glints, and the echo re-pulses. */
function effects(ctx, s, now, age, ax, ay, bx, by, col) {
  const ms = now - s.at;
  if (ms < FLARE_MS) {
    const t = ms / FLARE_MS;
    glow(ctx, s.flareX, s.flareY, fs * (7 + 10 * s.amp) * (1 - 0.4 * t), (1 - t) * 1.1, col);
    glow(ctx, s.flareX, s.flareY, fs * (2.5 + 3 * s.amp), (1 - t) * 1.4, 0);
  }
  if (ms < SHOCK_MS) {
    const t = ms / SHOCK_MS;
    ctx.beginPath();
    ctx.arc(s.flareX, s.flareY, W * (0.02 + 0.12 * s.amp) * Math.sqrt(t), 0, Math.PI * 2);
    ctx.strokeStyle = cssOf(col);
    ctx.lineWidth = 1 + 5 * (1 - t) * s.amp; ctx.globalAlpha = (1 - t) * (isFire() ? 0.6 : 0.9); ctx.stroke();
  }
  // The pluck's own pulse, then one fainter re-pulse per echo repeat, in time with the delay.
  for (let k = 0; k <= ECHOES; k++) {
    const p = (ms - k * ECHO_S * 1000) / PULSE_MS;
    const a = s.amp * Math.pow(echoFb(), k) * 1.4;
    if (p >= 0 && p < 1) {
      const k1 = Math.round(s.pv * (1 - p) * SEGS), k2 = Math.round((s.pv + (1 - s.pv) * p) * SEGS);
      glow(ctx, pts[k1 * 2], pts[k1 * 2 + 1], fs * 3.2, a, col);
      glow(ctx, pts[k2 * 2], pts[k2 * 2 + 1], fs * 3.2, a, col);
    } else if (p >= 1 && p < 2) {
      glow(ctx, ax, ay, fs * 3.4, a * (2 - p), col);
      glow(ctx, bx, by, fs * 3.4, a * (2 - p), col);
    }
  }
}

/**
 * Short lightning bolts: a jagged line re-randomized every frame, with a coloured halo. In the
 * arc look only a short branch at the pluck point, white, thin, no halo.
 */
function drawArcs(ctx, now) {
  for (const a of fx.arcs) {
    const t = (now - a.at) / ARC_MS;
    if (t < 0 || t > 1) continue;
    let dx = a.x2 - a.x1, dy = a.y2 - a.y1, len = Math.hypot(dx, dy) || 1;
    if (musicLook.arc) {
      const k = Math.min(1, W * 0.03 / len);
      dx *= k; dy *= k; len *= k;
      const nx = -dy / len, ny = dx / len;
      ctx.beginPath();
      ctx.moveTo(a.x1, a.y1);
      for (let j = 1; j <= 4; j++) {
        const f = j / 4, o = (Math.random() - 0.5) * len * 0.35;
        ctx.lineTo(a.x1 + dx * f + nx * o, a.y1 + dy * f + ny * o);
      }
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.globalAlpha = 0.8 * (1 - t); ctx.stroke();
      continue;
    }
    const nx = -dy / len, ny = dx / len;
    ctx.beginPath();
    ctx.moveTo(a.x1, a.y1);
    for (let k = 1; k < 10; k++) {
      const f = k / 10, j = (Math.random() - 0.5) * len * 0.18 * Math.sin(Math.PI * f);
      ctx.lineTo(a.x1 + dx * f + nx * j, a.y1 + dy * f + ny * j);
    }
    ctx.lineTo(a.x2, a.y2);
    ctx.strokeStyle = cssOf(a.col);
    ctx.lineWidth = 6; ctx.globalAlpha = 0.35 * (1 - t); ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.4; ctx.globalAlpha = 1 - t; ctx.stroke();
  }
}

export function drawMusic(ctx, now, w, h, f) {
  W = w; H = h; fs = f;
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.font = `500 ${Math.round(fs * 0.55)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lm = linger();
  for (const s of music.strings) drawString(ctx, s, now, lm);
  drawArcs(ctx, now);
  drawSparks(ctx, musicLook.arc);
  // A hard strum: in the arc look a brief white line along the frame edge, else a bloom over the frame.
  const ft = (now - fx.bloomAt) / ARC_FLASH_MS;
  if (musicLook.arc && ft >= 0 && ft < 1) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3; ctx.globalAlpha = 0.85 * (1 - ft);
    ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
    ctx.lineWidth = 14; ctx.globalAlpha = 0.12 * (1 - ft);
    ctx.strokeRect(7, 7, W - 14, H - 14);
  }
  // Fire: a short warm white to orange flare that decays fast, not a wash over the picture.
  const bt = (now - fx.bloomAt) / (isFire() ? FIRE_FLARE_MS : BLOOM_MS);
  if (!musicLook.arc && bt >= 0 && bt < 1) {
    ctx.fillStyle = isFire() ? (bt < 0.4 ? '#FFD9A8' : '#FF6A1A') : '#fff';
    ctx.globalAlpha = (isFire() ? 0.11 : 0.16) * (1 - bt) * (1 - bt);
    ctx.fillRect(0, 0, W, H);
  }
  // The fingertip dot that plucks. The pinch cursors and the H skeleton are the
  // diagram mode ones, drawn by main.js on top of this layer.
  ctx.fillStyle = '#fff';
  for (const hd of hands) {
    if (!hd.visible) continue;
    ctx.beginPath(); ctx.globalAlpha = 0.7; ctx.arc(hd.pts[16], hd.pts[17], 3.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
