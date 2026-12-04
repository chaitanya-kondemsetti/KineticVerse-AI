// Floating live screen: a captured window shown as a panel over the webcam picture.
// It is a DOM <video>, so the browser composites it on the GPU; the canvas with the
// diagram stays above it. Position and size are kept in frame fractions.

const el = document.getElementById('screen');

/**
 * The panel as a grabbable item. x, y = centre, w = width, all frame fractions. active means
 * shown. armed means a capture taken with Shift+S before the take: it lives on while the panel
 * is hidden, so the frame gesture (frame.js) or S can bring it up on camera without the picker.
 * revealAt is when the panel last appeared out of a frame gesture, for its grow in.
 */
export const panel = { active: false, armed: false, x: 0.86, y: 0.85, w: 0.2, aspect: 16 / 9, vx: 0, vy: 0, held: false, revealAt: -1e9 };
export const REVEAL_MS = 350;
const easeOut = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);
/** 0 to 1 while the panel grows in after a frame gesture, 1 otherwise. */
export const revealT = () => easeOut((performance.now() - panel.revealAt) / REVEAL_MS);

let stream = null;
let W = 1, H = 1;

export function setPanelStage(w, h) { W = w; H = h; place(); }

/** Applies the panel's position and size to the element. */
export function place() {
  if (!panel.active) return;
  const pw = panel.w * W;
  const ph = pw / panel.aspect;
  el.style.width = `${pw}px`;
  el.style.height = `${ph}px`;
  // Growing in from 80 percent and fading up, about its own centre, right after a frame gesture.
  const t = revealT();
  el.style.transform = `translate(${panel.x * W - pw / 2}px, ${panel.y * H - ph / 2}px)${t < 1 ? ` scale(${(0.8 + 0.2 * t).toFixed(3)})` : ''}`;
  el.style.opacity = t < 1 ? t.toFixed(3) : '';
  el.classList.toggle('held', panel.held);
}

/**
 * Takes any video stream for the panel. Screen capture and the test stream both come through
 * here. hidden: armed only, the panel stays off screen until summoned.
 */
export async function showStream(s, hidden = false) {
  stream = s;
  el.srcObject = s;
  await el.play();
  panel.aspect = (el.videoWidth / el.videoHeight) || 16 / 9;
  panel.armed = hidden;
  // The captured app can end the share itself (Chrome's "Stop sharing" bar); that also disarms.
  s.getVideoTracks()[0].addEventListener('ended', stopScreen);
  if (hidden) return;
  // Starts small in the lower right corner.
  revealPanel(0.86, 0.85, 0.2, false);
}

/** Shows the armed capture at x, y (centre) and width w, frame fractions; grow: the frame gesture's grow in. */
export function revealPanel(x, y, w, grow) {
  panel.x = x; panel.y = y; panel.w = w; panel.vx = panel.vy = 0;
  panel.held = false;
  panel.active = true;
  panel.revealAt = grow ? performance.now() : -1e9;
  el.classList.remove('hidden');
  place();
}

/** Hides the panel and keeps an armed capture running for the next summon. */
export function hidePanel() {
  if (!panel.armed) return stopScreen();
  panel.active = false;
  panel.held = false;
  el.classList.add('hidden');
}

/** Asks for a window to share. hidden arms it without showing it. Resolves to an error string or ''. */
export async function startScreen(hidden = false) {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    await showStream(s, hidden);
    return '';
  } catch (e) {
    return e.name === 'NotAllowedError' ? 'screen share cancelled' : `screen share failed (${e.name})`;
  }
}

/** Ends the capture: the panel goes and nothing stays armed. */
export function stopScreen() {
  if (!stream) return;
  panel.active = false;
  panel.armed = false;
  panel.held = false;
  for (const t of stream.getTracks()) t.stop();
  stream = null;
  el.srcObject = null;
  el.classList.add('hidden');
}

/** True when the point (px) is on the panel, with a margin. */
export function panelHit(px, py, margin) {
  if (!panel.active) return false;
  const hw = panel.w * W / 2 + margin;
  const hh = panel.w * W / panel.aspect / 2 + margin;
  return Math.abs(px - panel.x * W) < hw && Math.abs(py - panel.y * H) < hh;
}
