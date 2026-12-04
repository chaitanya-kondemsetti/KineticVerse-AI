// Pooled sparks for music mode: fixed typed arrays with a hard cap, so spawning and
// drawing never allocate. Sparks are short bright streaks along their motion, drawn
// additively and batched by colour and brightness: about 20 strokes per frame no
// matter how many sparks are alive. Glows (flares, pulses, glints) use small
// pre-rendered sprites.

const CAP = 1600;
const x = new Float32Array(CAP), y = new Float32Array(CAP);
const vx = new Float32Array(CAP), vy = new Float32Array(CAP);
const life = new Float32Array(CAP), maxLife = new Float32Array(CAP);
const col = new Uint8Array(CAP);
let next = 0;        // ring index: when full, the oldest spark is reused, so the cap always holds
let alive = 0;

// Colour 0 white, 1 warm yellow, 2 to 4 pastel tints (pink, cyan, lime), 5 to 14 a
// saturated spectrum from red to violet (music mode colours by pitch), 15 the brand blue
// accent (#2563EB, channel/design.md) and 16 hot amber (#FFB347) for the arc look.
function hsl(h) {
  const f = (n) => { const k = (n + h / 30) % 12; return 255 * (0.62 - 0.38 * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [Math.round(f(0)), Math.round(f(8)), Math.round(f(4))];
}
export const RGB = [[255, 255, 255], [255, 236, 180], [255, 196, 228], [190, 238, 255], [228, 255, 178],
  ...Array.from({ length: 10 }, (_, i) => hsl(i * 30)), [37, 99, 235], [255, 179, 71]];
const css = ([r, g, b]) => `rgb(${r}, ${g}, ${b})`;

// The fire look's heat ramp, like a body getting hotter: ember red, deep red, orange, pale hot
// orange white, white, then an electric blue white for the hottest. No green, yellow, purple
// or pink anywhere, so it reads as heat, not as candy.
export const HEAT_STOPS = [[0, '#3A0A05'], [0.2, '#B3200F'], [0.42, '#FF6A1A'], [0.62, '#FFD9A8'], [0.78, '#FFFFFF'], [0.9, '#9CC9FF'], [1, '#4D8DFF']];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Colour at position p (0 to 1) on the heat ramp. */
export function heat(p) {
  p = Math.max(0, Math.min(1, p));
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [p1, c1] = HEAT_STOPS[i];
    if (p > p1) continue;
    const [p0, c0] = HEAT_STOPS[i - 1], k = (p - p0) / (p1 - p0), a = hex(c0), b = hex(c1);
    return a.map((v, j) => Math.round(v + (b[j] - v) * k));
  }
  return hex(HEAT_STOPS[HEAT_STOPS.length - 1][1]);
}
/**
 * Where each colour index sits on the heat ramp in the fire look. The spectrum's pitch colours
 * (5 low to 14 high) run from red orange to blue white, so low notes glow red and orange and
 * high notes white and blue; 0 (white sparks) is white hot, 1 (warm sparks) pale orange. The
 * lowest end starts above deep red, so a low string still reads on warm brown wood.
 */
const HEAT_POS = RGB.map((_, i) => (i === 0 ? 0.78 : i <= 4 ? 0.58 : i <= 14 ? 0.3 + 0.7 * (i - 5) / 9 : 0.78));
const FIRE = HEAT_POS.map(heat);
let fire = false;
/** The fire look swaps every colour of the spectrum look for its place on the heat ramp. */
export function setFirePalette(on) { fire = on; }
export const isFire = () => fire;
/** CSS colour for index c in the current palette: the one place the music visuals take colour from. */
export const cssOf = (c) => (fire ? FIRE_CSS[c] : CSS[c]);
const CSS = RGB.map(css), FIRE_CSS = FIRE.map(css);
const LEVELS = 4;    // brightness buckets for batching

export const SPARK_CAP = CAP;
export const sparkCount = () => alive;

/** A soft round glow, rendered once per colour. */
function sprite([r, g, b]) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.16, `rgba(${r}, ${g}, ${b}, 0.8)`);
  grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.2)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return c;
}
const SPRITES = RGB.map(sprite), FIRE_SPRITES = FIRE.map(sprite);
// Fire sparks cool as they die: young ones at their own heat, old ones down to ember red.
const EMBER = HEAT_POS.map((p) => Array.from({ length: 4 }, (_, lv) => css(heat(p * (0.35 + 0.65 * lv / 3)))));

/** One spark. v in px per second, lifeS in seconds, c = colour index. */
export function spawn(px, py, pvx, pvy, lifeS, c) {
  const i = next;
  next = (next + 1) % CAP;
  if (life[i] <= 0) alive++;
  x[i] = px; y[i] = py; vx[i] = pvx; vy[i] = pvy;
  life[i] = maxLife[i] = lifeS;
  col[i] = c;
}

/**
 * A burst from one point, thrown mostly along (dirX, dirY) with some spray around it.
 * Mostly white and warm yellow, about a quarter in the string's tint. warm false: white only
 * besides the tint (the arc look has one accent and nothing else).
 */
export function burst(px, py, dirX, dirY, n, speed, spread, tint, lifeMul = 1, share = 0.25, warm = true) {
  const base = Math.atan2(dirY, dirX);
  for (let k = 0; k < n; k++) {
    const a = base + (Math.random() - 0.5) * 2 * spread;
    const sp = speed * (0.3 + Math.random() * 1.0);
    const r = Math.random();
    spawn(px, py, Math.cos(a) * sp, Math.sin(a) * sp, (0.45 + Math.random() * 0.45) * lifeMul, r < share ? tint : !warm || r < share + (1 - share) * 0.55 ? 0 : 1);
  }
}

/** Moves and ages every spark: drag slows them and a little gravity makes them fall. */
export function updateSparks(dt) {
  if (!alive) return;
  for (let i = 0; i < CAP; i++) {
    if (life[i] <= 0) continue;
    life[i] -= dt;
    if (life[i] <= 0) { alive--; continue; }
    const f = Math.exp(-2.6 * dt);
    vx[i] *= f;
    vy[i] = vy[i] * f + 220 * dt;
    x[i] += vx[i] * dt;
    y[i] += vy[i] * dt;
  }
}

/** Draws a single glow (pulses, glints, flares). Expects additive blending already set. */
export function glow(ctx, px, py, s, a, c) {
  if (a <= 0) return;
  // The fire look is darker and more serious: every glow a third smaller and a third fainter.
  if (fire) { s *= 0.67; a *= 0.67; }
  ctx.globalAlpha = a > 1 ? 1 : a;
  ctx.drawImage((fire ? FIRE_SPRITES : SPRITES)[c], px - s / 2, py - s / 2, s, s);
}

/**
 * Draws all live sparks as streaks (a dot when slow), one stroke per colour and brightness.
 * thin: the arc look's welding spray, finer lines with shorter trails.
 */
export function drawSparks(ctx, thin = false) {
  if (!alive) return;
  ctx.lineCap = 'round';
  for (let c = 0; c < RGB.length; c++) {
    for (let lv = 0; lv < LEVELS; lv++) {
      let any = false;
      ctx.beginPath();
      for (let i = 0; i < CAP; i++) {
        if (life[i] <= 0 || col[i] !== c) continue;
        const t = life[i] / maxLife[i];
        if (Math.min(LEVELS - 1, Math.floor(t * LEVELS)) !== lv) continue;
        // Streak length follows speed: fast sparks are dashes, slow ones shrink to dots.
        const k = thin ? 0.03 : 0.05;
        ctx.moveTo(x[i] - vx[i] * k - 0.5, y[i] - vy[i] * k);
        ctx.lineTo(x[i] + 0.5, y[i]);
        any = true;
      }
      if (!any) continue;
      ctx.strokeStyle = fire ? EMBER[c][lv] : CSS[c];
      ctx.globalAlpha = (lv + 1) / LEVELS;
      ctx.lineWidth = thin ? 1 + lv * 0.25 : 1.8 + lv * 0.6;
      ctx.stroke();
    }
  }
}
