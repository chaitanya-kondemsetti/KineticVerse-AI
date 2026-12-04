// Webcam plus MediaPipe Hand Landmarker: two hands, smoothed points, pinch state,
// pinch and palm velocity, open hand. Detection runs on the camera's own frame
// clock (requestVideoFrameCallback), separate from the render loop.

import { FilesetResolver, HandLandmarker } from '/vendor/vision_bundle.mjs';

// One Euro filter settings, in stage pixels. Low cutoff kills shake when the hand
// is still; beta opens the filter up when the hand moves fast so it does not lag.
const MIN_CUTOFF = 1.4;
const BETA = 0.012;
const D_CUTOFF = 1.0;

// Pinch is thumb tip to index tip, divided by hand size (wrist to middle knuckle).
// Two thresholds (hysteresis) so a pinch held near the edge does not flicker.
export const PINCH_ON = 0.3;
export const PINCH_OFF = 0.48;
const LOST_GRACE_MS = 250;   // keep a hand (and what it holds) through short tracking drops
const VEL_TAU_MS = 60;       // velocity smoothing; short, so a throw keeps its speed

const N = 21;
const HIST = 24;   // about 0.8 s of samples at 30 fps
export const HIST_LEN = HIST;

function makeSlot() {
  return {
    visible: false, pinching: false, open: false,
    x: 0, y: 0, vx: 0, vy: 0,              // pinch point and its velocity (px per second)
    gap: 1,                                // thumb tip to index tip over hand size: the pinch decides on this
    palmX: 0, palmY: 0, palmVx: 0, palmVy: 0,
    size: 1,                               // hand size in px, the unit for gesture thresholds
    // Index fingertip, unsmoothed, this and the previous detection: plucking uses
    // these because smoothing would add delay to a fast finger.
    tipX: 0, tipY: 0, prevTipX: 0, prevTipY: 0, tipT: 0, prevTipT: 0, lastPinchAt: -1e9,
    pts: new Float32Array(N * 2),          // smoothed landmark positions, for the skeleton view
    dPts: new Float32Array(N * 2),         // filtered derivatives (One Euro state)
    lastSeen: 0, lastT: 0, fresh: true,
    // Recent raw palm samples for the swipe: t, x, y, flags (1 open, 2 pinching), newest at hn - 1.
    hist: new Float64Array(HIST * 4), hn: 0,
  };
}

/** Hand state read by the render loop. Slot 0 is the right hand, slot 1 the left. */
export const hands = [makeSlot(), makeSlot()];

const stage = { W: 1, H: 1 };
const map = { scale: 1, offX: 0, offY: 0 };
let video = null;
let testMode = false;   // true once the test hook drives the hands; real detection is then ignored
let frameListener = null;
// Record mode: the whole stage is drawn flipped (style.css), so a hand seen at a screen
// position has its stage position mirrored. Only the mapping changes; the camera stays mirrored.
let flipInput = false;
export const detectStats = { ms: 0 };   // detectForVideo time, smoothed
// What the camera really delivers (track settings), shown in the H readout; 0 until it runs.
export const camInfo = { w: 0, h: 0, fps: 0 };

// The camera is asked for 4K so the full screen picture stays sharp, but the hand model
// only needs a small frame: it gets a copy scaled down to this width. Landmarks are
// normalised to the frame, and the copy keeps the video's aspect, so the mapping below
// still uses the real videoWidth and videoHeight.
const DETECT_W = 1280;
let small = null, sctx = null;

/** The frame the hand model reads: the video itself when it is small already, else a scaled copy. */
function detectSource() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (vw <= DETECT_W) return video;
  const h = Math.round(vh * DETECT_W / vw);
  if (!small || small.height !== h) {
    small = new OffscreenCanvas(DETECT_W, h);
    sctx = small.getContext('2d');
  }
  sctx.drawImage(video, 0, 0, DETECT_W, h);
  return small;
}

/** Called with (slot, t) right after each new hand sample, before the next render frame. */
export function setFrameListener(fn) { frameListener = fn; }

/** Called on resize: recomputes the object-fit: cover mapping from video to stage pixels. */
export function setStageSize(W, H) {
  stage.W = W;
  stage.H = H;
  if (!video || !video.videoWidth) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  map.scale = Math.max(W / vw, H / vh);
  map.offX = (W - vw * map.scale) / 2;
  map.offY = (H - vh * map.scale) / 2;
}

const alphaFor = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

function filterAxis(slot, k, raw, dt, aD) {
  const d = (raw - slot.pts[k]) / dt;
  slot.dPts[k] += aD * (d - slot.dPts[k]);
  const a = alphaFor(MIN_CUTOFF + BETA * Math.abs(slot.dPts[k]), dt);
  slot.pts[k] += a * (raw - slot.pts[k]);
}

const dist = (p, a, b) => Math.hypot(p[a * 2] - p[b * 2], p[a * 2 + 1] - p[b * 2 + 1]);

/**
 * Feeds one hand's raw points (stage px, already mirrored, x0 y0 x1 y1 ...) into a
 * slot: smoothing, pinch, velocities, open hand. Real detection and the test hook
 * both come through here, so tests exercise the same path.
 */
function ingest(slot, raw, t) {
  const dt = slot.fresh ? 0 : Math.max((t - slot.lastT) / 1000, 1e-3);
  const aD = alphaFor(D_CUTOFF, dt);
  const px = slot.x, py = slot.y, ppx = slot.palmX, ppy = slot.palmY;
  slot.prevTipX = slot.fresh ? raw[16] : slot.tipX;
  slot.prevTipY = slot.fresh ? raw[17] : slot.tipY;
  slot.prevTipT = slot.fresh ? t : slot.tipT;
  slot.tipX = raw[16]; slot.tipY = raw[17]; slot.tipT = t;
  for (let k = 0; k < N * 2; k++) {
    if (slot.fresh) { slot.pts[k] = raw[k]; slot.dPts[k] = 0; } else filterAxis(slot, k, raw[k], dt, aD);
  }
  const p = slot.pts;
  slot.size = dist(p, 0, 9) || 1;
  const gap = dist(p, 4, 8) / slot.size;
  slot.gap = gap;   // kept for the MediaPipe pane's pinch meter, the very value the pinch reads
  if (slot.pinching ? gap > PINCH_OFF : gap < PINCH_ON) slot.pinching = !slot.pinching;
  slot.x = (p[8] + p[16]) / 2;
  slot.y = (p[9] + p[17]) / 2;
  slot.palmX = p[18];
  slot.palmY = p[19];
  // Open hand: at least three of the four fingertips further from the wrist than their middle joints.
  let ext = 0;
  for (let f = 0; f < 4; f++) if (dist(p, 8 + f * 4, 0) > dist(p, 6 + f * 4, 0) * 1.15) ext++;
  slot.open = ext >= 3 && !slot.pinching;
  if (slot.fresh) {
    slot.vx = slot.vy = slot.palmVx = slot.palmVy = 0;
  } else {
    const a = 1 - Math.exp(-dt * 1000 / VEL_TAU_MS);
    slot.vx += a * ((slot.x - px) / dt - slot.vx);
    slot.vy += a * ((slot.y - py) / dt - slot.vy);
    slot.palmVx += a * ((slot.palmX - ppx) / dt - slot.palmVx);
    slot.palmVy += a * ((slot.palmY - ppy) / dt - slot.palmVy);
  }
  slot.fresh = false;
  slot.lastT = t;
  slot.visible = true;
  slot.lastSeen = t;
  if (slot.pinching) slot.lastPinchAt = t;
  const k = (slot.hn % HIST) * 4;
  slot.hist[k] = t; slot.hist[k + 1] = raw[18]; slot.hist[k + 2] = raw[19];
  slot.hist[k + 3] = (ext >= 3 ? 1 : 0) + (slot.pinching ? 2 : 0);
  slot.hn++;
  if (frameListener) frameListener(slot, t);
}

/** Hands not seen for longer than the grace time are dropped (and let go of what they held). */
function expire(now, seen) {
  for (let s = 0; s < 2; s++) {
    const slot = hands[s];
    if (seen[s] || !slot.visible || now - slot.lastSeen <= LOST_GRACE_MS) continue;
    slot.visible = false;
    slot.pinching = false;
    slot.open = false;
    slot.fresh = true;
  }
}

const raw = new Float32Array(N * 2);
const seen = [false, false];

/** Puts each detected hand in a stable slot by handedness, so filters do not mix hands. */
function assign(res, now) {
  seen[0] = false;
  seen[1] = false;
  const list = res.landmarks || [];
  const handed = res.handedness || res.handednesses || [];
  const vw = video.videoWidth, vh = video.videoHeight;
  for (let i = 0; i < list.length && i < 2; i++) {
    const label = handed[i] && handed[i][0] ? handed[i][0].categoryName : 'Right';
    let s = label === 'Left' ? 1 : 0;
    if (seen[s]) s = 1 - s;
    seen[s] = true;
    const lm = list[i];
    for (let j = 0; j < N; j++) {
      // The video is shown mirrored, so x is flipped around the stage centre; in record
      // mode the stage itself is flipped too, and the two flips cancel.
      const camX = map.offX + lm[j].x * vw * map.scale;
      raw[j * 2] = flipInput ? camX : stage.W - camX;
      raw[j * 2 + 1] = map.offY + lm[j].y * vh * map.scale;
    }
    ingest(hands[s], raw, now);
  }
  expire(now, seen);
}

/**
 * Starts the camera and the hand model. Resolves to a status string; never
 * throws, so the page keeps working in mouse mode without a camera.
 */
export async function startTracking(videoEl) {
  video = videoEl;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      // ideal, not exact: a camera without 4K falls back to its best size instead of failing.
      video: { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } }, audio: false,
    });
    video.srcObject = stream;
    await video.play();
    const st = stream.getVideoTracks()[0].getSettings();
    camInfo.w = st.width || video.videoWidth;
    camInfo.h = st.height || video.videoHeight;
    camInfo.fps = st.frameRate || 0;
  } catch (e) {
    return `camera unavailable (${e.name || 'error'}), mouse mode`;
  }
  setStageSize(stage.W, stage.H);

  let landmarker;
  const fileset = await FilesetResolver.forVisionTasks('/vendor/wasm');
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: '/vendor/hand_landmarker.task', delegate },
    runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5,
  });
  try {
    landmarker = await HandLandmarker.createFromOptions(fileset, options('GPU'));
  } catch {
    try {
      landmarker = await HandLandmarker.createFromOptions(fileset, options('CPU'));
    } catch (e) {
      return `hand model failed to load (${e.message}), mouse mode`;
    }
  }

  let lastTs = -1;
  const onFrame = (now) => {
    // detectForVideo needs strictly increasing timestamps.
    const ts = now > lastTs ? now : lastTs + 1;
    lastTs = ts;
    const d0 = performance.now();
    const res = landmarker.detectForVideo(detectSource(), ts);
    detectStats.ms += 0.1 * (performance.now() - d0 - detectStats.ms);
    if (!testMode) assign(res, now);
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
  return 'camera on, hands tracking';
}

/**
 * Test hook: builds a plausible 21 point hand around each given point and feeds it
 * through ingest(). list = [{x, y, pinch, open, gap, frame}] in stage fractions, null = no hand.
 */
export function setTestHands(list) {
  testMode = true;
  const now = performance.now();
  const S = stage.W * 0.07;   // hand size
  for (let s = 0; s < 2; s++) {
    const h = list[s];
    seen[s] = !!h;
    if (!h) continue;
    // tip: true places the index fingertip (of an open hand) exactly at x, y.
    // Test hands are given as screen positions, so record mode mirrors them like real hands.
    const x = (flipInput ? 1 - h.x : h.x) * stage.W + (h.tip ? 0.3 * S : 0), y = h.y * stage.H + (h.tip ? 0.9 * S : 0);
    const set = (j, dx, dy) => { raw[j * 2] = x + dx * S; raw[j * 2 + 1] = y + dy * S; };
    set(0, 0, 1.6); set(9, 0, 0.6);
    set(1, -0.4, 1.3); set(2, -0.6, 0.9); set(3, -0.5, 0.4);
    const tipY = h.open ? -0.9 : 0.45;   // fingers stretched up, or curled back to the palm
    for (let f = 0; f < 4; f++) {
      const fx = -0.3 + f * 0.2;
      set(5 + f * 4, fx, 0.6); set(6 + f * 4, fx, 0.05); set(7 + f * 4, fx, h.open ? -0.45 : 0.3); set(8 + f * 4, fx, tipY);
    }
    if (h.pinch) { set(4, -0.04, 0); set(8, 0.04, 0); } else if (!h.open) { set(4, -0.6, 0); set(8, 0.3, -0.3); } else set(4, -0.8, 0);
    // gap: thumb tip that far (in hand sizes) from the curled index tip, for the pinch meter checks.
    if (h.gap !== undefined) { set(8, 0.3, -0.3); set(4, 0.3 - h.gap, -0.3); }
    // frame: an L for the frame gesture, index straight up, thumb out to the side, the rest curled.
    // A negative frame points the thumb the other way.
    if (h.frame) {
      const sx = h.frame < 0 ? -1 : 1;
      set(5, -0.3, 0.6); set(6, -0.3, 0.05); set(7, -0.3, -0.45); set(8, -0.3, -0.9);
      set(1, -0.4 * sx, 1.3); set(2, -0.6 * sx, 0.9); set(3, -1.0 * sx, 0.8); set(4, -1.4 * sx, 0.7);
    }
    ingest(hands[s], raw, now);
  }
  expire(now, seen);
}

/**
 * Record mode on or off for the hand coordinates. Every hand jumps to its mirrored stage
 * position, so filters, velocities and the swipe history start over: a jump across the
 * frame must not read as a throw, a swipe or a pluck.
 */
export function setFlipInput(on) {
  flipInput = on;
  for (const slot of hands) { slot.fresh = true; slot.hn = 0; slot.vx = slot.vy = slot.palmVx = slot.palmVy = 0; }
}
