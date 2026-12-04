// Page wiring: canvas and render loop, keys, mouse, test hook.

import { hands, startTracking, setStageSize, setTestHands, detectStats, camInfo, setFlipInput } from './tracking.js';
import { view, prefetchStats, current, setHooks, showDemo, HOW, HOW_CHILDREN, clearLevels, requestRoot, beginRoot, endWait,
  goBack, goForward, drawLevels, updateLevels, remeasure } from './levels.js';
import { music, isHoldingString, setMusicStage, updateMusic, enterMusic, leaveMusic, dropPreset, clearStrings, flingStrings, strumVeto, lastPluckAt } from './music.js';
import { checkClap, claimClap, clapRing, clapRead, clapVeto, CLOSE_SPEED, START_DIST } from './clap.js';
import { startClapSound, takeSoundClap, soundRead, injectAudio } from './clapsound.js';
import { checkSwipe, swipeRead } from './swipe.js';
import { drawMusic } from './musicdraw.js';
import { toggleMusicLook } from './musiclook.js';
import { pluckLog, voiceCount, maxVoices, cycleVoice, selectVoice, cycleDepth, toggleDrone, togglePhrase, cancelPhrases } from './pluck.js';
import { mouse, pointers, updateGestures, setGestureStage, dropGrabs, flingAll, gestureState, setAirClick, setHoldVeto, isHoldFilling, isHolding as isGrabbing } from './gestures.js';
import { panel, setPanelStage, showStream, startScreen, stopScreen, hidePanel, revealPanel, revealT, place } from './panel.js';
import { checkFrame, frameIdle, frameBusy, frameLine } from './frame.js';
import { live, setLiveStage, syncLive, drawLiveHands } from './live.js';
import { unlockAudio, audioContext, play, playLanding, cycleSet, toggleMute, soundState } from './sound.js';
import { look, toggleLook, toggleBlur, drawPanelFrame } from './look.js';
import { beginGlass, endGlass, setGlassHidden, syncCursors } from './glass.js';
import { flow } from './flow.js';
import { reveal, revealNext, revealPrev, revealAll } from './reveal.js';
import { drawCursors, drawSkeletons } from './cursors.js';
import { tags, setTagStage, toggleTags, updateTags, setHeldQuery, setHoldQuery, spotEvent, aboveHands, keyChip } from './tags.js';
import { showCaption, submitTopic, startListening, stopListening, isHolding } from './voice.js';
import { physics, setPhysicsSize, togglePhysics, clearPhysics, updatePhysics } from './physics.js';

const stageEl = document.getElementById('stage');
const canvas = document.getElementById('fx');
const ctx = canvas.getContext('2d');
const mcanvas = document.getElementById('mx');   // music mode draws on its own layer
const mctx = mcanvas.getContext('2d');
const screenEl = document.getElementById('screen');
const liveEl = document.getElementById('live');
const modeLabel = document.getElementById('modeLabel');
const typeBox = document.getElementById('typeBox');
const typeInput = document.getElementById('typeInput');
const legend = document.getElementById('legend');
const statusEl = document.getElementById('status');
const revealState = document.getElementById('revealState');
const swipeEl = document.getElementById('swipeRead');

let W = 1, H = 1, fs = 20;
let stageLeft = 0, stageTop = 0;
let showSkeleton = false;
// Record mode (X): the whole stage is drawn mirrored, camera excepted, so one horizontal flip
// of the recording in the edit shows him the true way round with every letter readable.
let recordMode = false;
// Mouse position in stage coordinates; mirrored in record mode like the hands.
const stageX = (clientX) => (recordMode ? W - (clientX - stageLeft) : clientX - stageLeft);
let dirty = true;
let hadPointer = false;   // a hand or a pressed mouse was drawn last frame

function resize() {
  const r = stageEl.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  W = r.width; H = r.height; stageLeft = r.left; stageTop = r.top;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mcanvas.width = canvas.width;
  mcanvas.height = canvas.height;
  mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fs = Math.round(H * 0.026);
  view.ctx = ctx;
  view.fs = fs;
  setStageSize(W, H);
  setPhysicsSize(W, H);
  setGestureStage(W, H, fs);
  setPanelStage(W, H);
  setLiveStage(W, H);
  setMusicStage(W, H, fs);
  setTagStage(W, H, fs);
  remeasure();
  dirty = true;
}

// Frame timing, read by the machine checks.
const perf = { frames: 0, drawn: 0, drawMsTotal: 0, drawMsMax: 0, reset() { this.frames = this.drawn = this.drawMsTotal = this.drawMsMax = 0; } };
let lastNow = 0;

function frame(now) {
  requestAnimationFrame(frame);
  perf.frames++;
  const dt = lastNow ? Math.min((now - lastNow) / 1000, 0.05) : 0.016;
  lastNow = now;
  const t0 = performance.now();
  if (physics.on) {
    updatePhysics(hands, dt, ctx, now);
    if (showSkeleton) drawSkeletons(ctx, hands);
    return countFrame(t0);
  }
  if (showSkeleton && perf.frames % 6 === 0) {
    swipeEl.textContent = `swipe ${swipeRead.travel.toFixed(2)} W (peak ${swipeRead.peak.toFixed(2)}, needs 0.30)  open ${Math.round(swipeRead.open * 100)}%`
      + `\nclap closing ${clapRead.speed.toFixed(2)} W/s (peak ${clapRead.peak.toFixed(2)}, needs ${CLOSE_SPEED.toFixed(2)})  from ${clapRead.start.toFixed(2)} W (needs ${START_DIST.toFixed(2)})`
      + `\nsound peak ${soundRead.peak.toFixed(2)} (needs ${soundRead.need.toFixed(2)})  high/low ${soundRead.ratio.toFixed(2)}  ${Math.round(soundRead.ms)} ms: ${soundRead.verdict}`
      + `\nback/forward ${gestureState.nav.state}  travel ${gestureState.nav.travel.toFixed(3)} W (needs ${gestureState.nav.need.toFixed(2)})${gestureState.click ? `  ${gestureState.click}` : ''}`
      // What the camera really delivered, so a quiet fallback below 4K is visible.
      + `\ncamera ${camInfo.w ? `${camInfo.w}x${camInfo.h} ${Math.round(camInfo.fps)} fps` : 'off'}  hand model ${detectStats.ms.toFixed(1)} ms${recordMode ? '  record' : ''}`
      // The frame gesture's checks, live, and which one fails: for tuning it from a recording.
      + `\n${frameLine()}`;
  }
  // A clap toggles music mode, from either side; only the ring of light answers it.
  // No UI sound: the real clap is already on the mic, an app sound on top made every clap sound double.
  // Two paths, the hands seen closing and the clap heard; claimClap lets one clap through once.
  // Nothing is a clap while Space is held for speech.
  let clap = isHolding() ? null : checkClap(now, W, music.on ? lastPluckAt : null);
  const heard = takeSoundClap(W, H);
  if (!clap && heard && claimClap(now)) clap = heard;
  if (clap && frameBusy()) clap = null;   // hands held in a frame are never a clap
  if (clap) {
    toggleMusic();
    clapRing(clap.x, clap.y, music.on);
    // Both clap paths (camera and sound) end here. Above the hands when the camera sees them;
    // a sound only clap with no hands in view goes in the lower third, clear of his face.
    const top = aboveHands(hands);
    if (top === null) spotEvent('clap', W / 2, H * 0.72);
    else spotEvent('clap', clap.x, top);
  }
  // Callout tags follow the hands in both modes, ahead of the early returns below.
  if (tags.on) updateTags(hands, now, dt, music.on ? null : current());
  if (music.on) {
    frameIdle('music mode');   // the frame gesture is for diagram mode only
    const sd = checkSwipe(now, W, musicSwipeVeto);   // a strum across strings never clears them, nor does a clap
    if (sd) flingStrings(sd);
    const busy = updateMusic(pointers, now, dt);
    if (look.glass) syncCursors(pointers, mouse);   // the same Glass cursors as in diagram mode
    const anyPointer = hands[0].visible || hands[1].visible || mouse.pinching;
    // A pointer just went away: draw once more, so its skeleton and cursor go with it.
    if (hadPointer && !anyPointer) dirty = true;
    hadPointer = anyPointer;
    if (!(dirty || busy || anyPointer)) return;
    dirty = false;
    drawMusic(mctx, now, W, H, fs);
    // The same hand indicators as diagram mode, on top of the strings.
    if (showSkeleton) drawSkeletons(mctx, hands);
    if (!look.glass) drawCursors(mctx, pointers, mouse, false);
    mctx.globalAlpha = 1;
    return countFrame(t0);
  }
  const moving = updateGestures(now, dt);
  // The frame gesture: does nothing unless a screen is armed and hidden, or the readout is on.
  const framing = checkFrame(hands, now, W, H, showSkeleton);
  // The panel's grow in after a frame gesture is placed every frame until it is done.
  const growing = panel.active && revealT() < 1;
  if (growing) place();
  const hadLevel = !!current();
  const levelsBusy = updateLevels(now);
  // The W live panes: open or close with the level, and the hands pane follows the hands.
  syncLive(current());
  drawLiveHands(hands);
  // The last pane just left the frame: draw once more, so the title and dim go with it.
  if (hadLevel && !current()) dirty = true;
  const anyPointer = hands[0].visible || hands[1].visible || mouse.pinching;
  // A pointer just went away: draw once more, so its skeleton and cursor go with it.
  if (hadPointer && !anyPointer) dirty = true;
  hadPointer = anyPointer;
  // Flow pulses move all the time while a diagram is on screen.
  const live = flow.on && current() && current().diagram;
  if (!(dirty || moving || levelsBusy || anyPointer || live || framing || growing)) return;   // nothing changes: keep the last picture
  dirty = false;

  ctx.clearRect(0, 0, W, H);
  // Glass keeps its panes as elements: they are placed by the same calls that draw the
  // canvas, and whatever was not asked for between begin and end leaves the screen.
  if (look.glass) beginGlass(W, H, fs, pointers, mouse);
  drawLevels(ctx, now, W, H, fs);
  drawPanelFrame(panel, revealT());
  if (showSkeleton) drawSkeletons(ctx, hands);
  if (look.glass) endGlass(); else drawCursors(ctx, pointers, mouse, false);
  ctx.globalAlpha = 1;
  countFrame(t0);
}

const musicSwipeVeto = (slot, since) => clapVeto() || strumVeto(slot, since);

function countFrame(t0) {
  const ms = performance.now() - t0;
  perf.drawn++;
  perf.drawMsTotal += ms;
  if (ms > perf.drawMsMax) perf.drawMsMax = ms;
}

setHooks((msg) => showCaption(msg, true), (d) => { dropGrabs(); playLanding(d); dirty = true; });

window.addEventListener('keydown', (e) => {
  unlockAudio();
  startClapSound(audioContext());   // the microphone for the clap, asked for once
  if (document.activeElement === typeInput) {
    if (e.key === 'Escape') { typeInput.blur(); typeBox.classList.add('hidden'); }
    return;
  }
  if (physics.on && e.key === 'Escape') { togglePhysics(); dirty = true; showCaption('physics playground closed', true, 1200); return; }
  if (e.code === 'Space') {
    e.preventDefault();
    if (music.on) { if (!e.repeat) showCaption('music mode: K goes back to the diagram', true, 1500); return; }
    if (!e.repeat && !isHolding()) startListening();
    return;
  }
  if (e.repeat || e.metaKey || e.ctrlKey) return;
  // Letters by physical key (KeyD is d on any layout, Russian included); the typed character
  // only for layout independent keys (Enter, Backspace, arrows) or when there is no code.
  const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  // chip: what the explain layer shows for this key, [cap, words]; null for keys it skips.
  let chip = null;
  if (physics.on) {
    if (k === 'e') { togglePhysics(); chip = [cap, 'exit physics']; }
    else if (k === 'c') { clearPhysics(); showCaption('all physics objects cleared', true, 1000); }
    else if (k === 'p') { physics.paused = !physics.paused; showCaption(physics.paused ? 'physics paused' : 'physics resumed', true, 1000); }
    else if (k === 'arrowup' || k === '+') { physics.gravity = Math.min(3000, physics.gravity + 250); showCaption(`gravity ${physics.gravity}`, true, 900); }
    else if (k === 'arrowdown' || k === '-') { physics.gravity = Math.max(-1200, physics.gravity - 250); showCaption(`gravity ${physics.gravity}`, true, 900); }
    else if (k === 'k') { /* reserved while playground is active */ }
    else { showCaption('Physics mode: E exit · C clear · P pause · arrows change gravity', true, 1100); }
    dirty = true;
    return;
  }
  if (k === 'e') { const on = togglePhysics(); if (on) { dropGrabs(); clearPhysics(); showCaption('DOODLE PHYSICS: point with one finger to draw', true, 2400); } dirty = true; return; }
  const cap = k.length === 1 ? k.toUpperCase() : k === 'arrowright' ? '\u2192' : k === 'arrowleft' ? '\u2190' : e.key;
  if (k === 'k') { toggleMusic(); chip = [cap, music.on ? 'music mode' : 'diagram mode']; }
  else if (music.on && k === 'c') { clearStrings(); chip = [cap, 'clear strings']; }
  else if (music.on && k === 'p') { dropPreset(); chip = [cap, 'strings']; }
  // Z: the music look, cycling fire (heat colours, the default), arc (white and one accent), spectrum (colour by pitch).
  else if (k === 'z') { const l = toggleMusicLook(); say(`music look: ${l}`, 1200); chip = [cap, `look: ${l}`]; }
  // A: phrase mode for the current voice (follow up notes on the tempo grid).
  else if (music.on && k === 'a') { const on = togglePhrase(); say(`phrase ${on ? 'on' : 'off'}`, 1200); chip = [cap, `phrase ${on ? 'on' : 'off'}`]; }
  // 1 to 7 pick a string voice directly in music mode (V still cycles).
  else if (music.on && /^[1-7]$/.test(k)) { const v = selectVoice(+k - 1); say(`string voice: ${v}`, 1500); chip = [cap, `voice: ${v}`]; }
  else if (music.on && 'dbfstw'.includes(k)) showCaption('music mode: K goes back to the diagram', true, 1500);
  else if (k === 'd') { dropGrabs(); showDemo(); chip = [cap, 'demo']; }
  else if (k === 'w') { dropGrabs(); showDemo(HOW, HOW_CHILDREN); chip = [cap, 'how this works']; }
  else if (k === 'c') { if (current() && !current().diagram) clearLevels(); else flingAll(1, 0); chip = [cap, 'clear']; }
  else if (k === 'b' || k === 'backspace') { e.preventDefault(); dropGrabs(); if (goBack()) { play('back'); chip = [cap, 'back']; } }
  else if (k === 'f') { dropGrabs(); if (goForward()) { play('open'); chip = [cap, 'forward']; } }
  // Shift+S arms a screen before the take (picked now, shown later by the frame gesture or S);
  // again it ends the capture. S shows or hides an armed screen, else it shares as before.
  else if (k === 's' && e.shiftKey) {
    if (panel.armed || panel.active) { stopScreen(); chip = [cap, 'screen off']; } else { armScreen(); chip = ['Shift S', 'arm screen']; }
  } else if (k === 's' && panel.armed) {
    if (panel.active) { hidePanel(); chip = [cap, 'hide screen']; } else { revealPanel(panel.x, panel.y, panel.w, true); chip = [cap, 'show screen']; }
  } else if (k === 's') { chip = [cap, panel.active ? 'stop sharing' : 'share a window']; toggleScreen(); }
  else if (k === 'v') { const v = cycleVoice(); say(`string voice: ${v}`, 1500); chip = [cap, `voice: ${v}`]; }
  else if (k === 'y') { const v = cycleDepth(); say(`string sound: ${v}`, 1500); chip = [cap, `sound: ${v}`]; }
  else if (k === 'j') { const v = toggleDrone() ? 'on' : 'off'; say(`drone ${v}`, 1500); chip = [cap, `drone ${v}`]; }
  else if (k === 'n') { const v = cycleSet(); say(`sound: ${v}`, 1500); chip = [cap, `sound set: ${v}`]; }
  else if (k === 'm') { const off = toggleMute(); if (off) cancelPhrases(); showCaption(off ? 'sound off' : 'sound on', true, 1500); }
  else if (k === 'u') { const v = toggleLook() ? 'glass' : 'clean'; say(`look: ${v}`, 1200); remeasure(); chip = [cap, `look: ${v}`]; }
  else if (k === 'g') { const v = toggleBlur() ? 'on' : 'off'; say(`glass blur ${v}`, 1200); chip = [cap, `blur ${v}`]; }
  else if (k === 'o') { flow.on = !flow.on; say(`flow ${flow.on ? 'on' : 'off'}`, 1200); chip = [cap, `flow ${flow.on ? 'on' : 'off'}`]; }
  else if (k === 'r') { toggleReveal(); chip = [cap, `step by step ${reveal.on ? 'on' : 'off'}`]; }
  else if (k === 'arrowright' || k === 'enter') { nextStep(); if (reveal.on) chip = [cap, 'next step']; }
  else if (k === 'arrowleft') { if (revealPrev(currentDiagram())) { play('release'); chip = [cap, 'hide step']; } }
  else if (k === 'h') { showSkeleton = !showSkeleton; swipeEl.classList.toggle('hidden', !showSkeleton); }
  else if (k === 'l') legend.classList.toggle('hidden');
  else if (k === 'x') toggleRecord();
  // No caption: he turns the layer on during a take, and the tags appearing are the answer.
  else if (k === 'i') toggleTags();
  else if (k === 't') { typeBox.classList.remove('hidden'); typeInput.focus(); e.preventDefault(); chip = [cap, 'type a topic']; }
  if (chip) keyChip(chip[0], chip[1], legend.classList.contains('hidden') ? 0 : legend.offsetHeight);
  dirty = true;
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && isHolding()) { e.preventDefault(); stopListening(); }
});

/** Music mode on or off: the diagram and panel fade out and are kept, the strings layer fades in. */
function toggleMusic() {
  dropGrabs();
  if (music.on) leaveMusic(); else enterMusic();
  canvas.classList.toggle('faded', music.on);
  setGlassHidden(music.on);   // the Glass panes are elements, so they are faded separately
  screenEl.classList.toggle('faded', music.on);
  liveEl.classList.toggle('faded', music.on);
  mcanvas.classList.toggle('faded', !music.on);
  modeLabel.classList.toggle('hidden', !music.on);
  dirty = true;
}

/**
 * Record mode on or off. Diagrams and strings keep their stage positions, so what is on
 * screen jumps to the mirrored side; held items are let go first so nothing is dragged along.
 */
function toggleRecord() {
  recordMode = !recordMode;
  dropGrabs();
  setFlipInput(recordMode);
  mouse.vx = mouse.vy = 0;
  stageEl.classList.toggle('record', recordMode);
  showCaption(`record mode ${recordMode ? 'on: flip the video in the edit' : 'off'}`, true, 1500);
}

/** A state caption; with the explain layer on, the key chip says it instead, so it is not said twice. */
function say(msg, ms) { if (!tags.on) showCaption(msg, true, ms); }

// The explain layer names a held pane or string "grab" instead of "pinch".
setHeldQuery((i) => (music.on ? isHoldingString(i) : isGrabbing(i)));

const currentDiagram = () => (current() ? current().diagram : null);

/** Next step in reveal mode (Right Arrow, Enter, or an air click). */
function nextStep() {
  if (reveal.on && revealNext(currentDiagram(), performance.now())) { play('land'); dirty = true; }
}
setAirClick(nextStep);
// No hold to reveal while Space is held for speech; the explain layer shows "hold" while a ring fills.
setHoldVeto(() => isHolding());
setHoldQuery(isHoldFilling);

/** Reveal mode on or off. Off shows anything still hidden at once. */
function toggleReveal() {
  reveal.on = !reveal.on;
  if (!reveal.on && currentDiagram()) revealAll(currentDiagram(), performance.now());
  revealState.textContent = reveal.on ? 'on' : 'off';
  say(`step by step reveal ${reveal.on ? 'on' : 'off'}`, 1200);
}

async function armScreen() {
  const err = await startScreen(true);
  showCaption(err || 'screen armed: frame it with both hands, or press S', true, 2000);
}

async function toggleScreen() {
  if (panel.active) return stopScreen();
  const err = await startScreen();
  if (err) showCaption(err, true);
}

typeBox.addEventListener('submit', (e) => {
  e.preventDefault();
  const topic = typeInput.value.trim();
  typeInput.value = '';
  typeInput.blur();
  typeBox.classList.add('hidden');
  if (topic) submitTopic(topic);
});

// Mouse mode: button down is a pinch at the mouse position.
let idleTimer = 0;
stageEl.addEventListener('mousedown', (e) => {
  unlockAudio();
  startClapSound(audioContext());   // the microphone for the clap, asked for once
  // Left button only: a right click or two finger tap opens a menu that swallows the mouseup.
  if (e.target === typeInput || e.button !== 0) return;
  mouse.visible = true; mouse.pinching = true;
  mouse.x = stageX(e.clientX); mouse.y = e.clientY - stageTop;
});
window.addEventListener('mousemove', (e) => {
  const x = stageX(e.clientX), y = e.clientY - stageTop;
  const now = performance.now();
  const dt = Math.max((now - mouse.lastMove) / 1000, 0.004);
  if (dt < 0.1) {
    // Smoothed velocity, used for throws.
    mouse.vx += 0.5 * ((x - mouse.x) / dt - mouse.vx);
    mouse.vy += 0.5 * ((y - mouse.y) / dt - mouse.vy);
  }
  mouse.x = x; mouse.y = y; mouse.lastMove = now;
  mouse.visible = true;
  // The button is up but no mouseup arrived (released outside the window, a menu, a drag): let go.
  if (mouse.pinching && !(e.buttons & 1)) { mouse.pinching = false; dirty = true; }
  // Hide the system cursor when the mouse rests, so it stays out of the recording.
  stageEl.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stageEl.classList.add('idle'), 1500);
});
window.addEventListener('mouseup', () => { mouse.pinching = false; dirty = true; });
window.addEventListener('blur', () => { mouse.pinching = false; dirty = true; });
stageEl.addEventListener('mouseleave', () => { mouse.visible = mouse.pinching; dirty = true; });

window.addEventListener('resize', resize);
resize();
requestAnimationFrame(frame);

// Machine checks only: inspect state, feed synthetic hands, show a test stream in the panel.
window.__gp = { swipeRead, clapRead, soundRead, perf, view, prefetchStats, panel, gestureState, soundState, music, live, pluckLog, voiceCount, maxVoices, detectStats, look, flow, reveal, tags,
  W: () => W, H: () => H, record: () => recordMode };
window.__test = { setHands: setTestHands, showStream, clapAudio: injectAudio };

startTracking(document.getElementById('cam')).then((s) => {
  statusEl.textContent = s;
  resize();
});
