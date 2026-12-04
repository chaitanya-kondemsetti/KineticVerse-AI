// The open-hand swipe that clears the screen, measured as travel over a short window of
// raw (unsmoothed) palm samples, so motion blur and smoothing lag cannot hide it.
//
// Numbers and why:
// - Normal swipe: the palm travels 0.30 W sideways (|dx| at least twice |dy|) within 350 ms.
//   That is about 0.86 W/s sustained. A brisk talking wave measured 0.99 W/s at its peak
//   in build-02 tests but covers far less than 0.30 W in 350 ms, because talking gestures
//   reverse direction; a swipe goes all the way across.
// - Dropout: a hand lost for 90 ms, or last seen within 5 percent of a side edge, counts
//   if it had already travelled 0.22 W sideways in the 200 ms before (1.1 W/s; a slow
//   wave peaked at 0.18 W, so losing it mid wave cannot clear), since
//   fast hands blur out of tracking and hands leave the frame at the end of a swipe.
// - Open: at least 60 percent of the window's samples show 3 or more fingers extended,
//   and at most one sample shows a pinch. Blur may spoil a frame or two, not most.
// - 1.5 s cooldown after a clear.

import { hands, HIST_LEN } from './tracking.js';

const WINDOW_MS = 350;
const TRAVEL = 0.3;
const LOSS_WINDOW_MS = 200;
const LOSS_TRAVEL = 0.22;
const LOST_MS = 90;
const EDGE = 0.05;
const OPEN_SHARE = 0.6;
const COOLDOWN_MS = 1500;
const SLACK_MS = 40;   // one camera frame, so a sample just outside a window edge still counts

/** Last values, for the readout shown with the hand skeleton (H). */
export const swipeRead = { travel: 0, open: 0, peak: 0, peakAt: 0, cleared: 0 };
let lastClear = -1e9;

/**
 * Best sideways travel (px, signed) over samples newer than since, and the open
 * and pinch counts. Pairs are checked in time order so a hand going there and back
 * does not add up.
 */
function scan(slot, since, out) {
  const h = slot.hist, n = Math.min(slot.hn, HIST_LEN);
  let best = 0, opens = 0, pinches = 0, count = 0;
  for (let a = slot.hn - n; a < slot.hn; a++) {
    const i = (a % HIST_LEN) * 4;
    if (h[i] < since) continue;
    count++;
    if (h[i + 3] & 1) opens++;
    if (h[i + 3] & 2) pinches++;
    for (let b = a + 1; b < slot.hn; b++) {
      const j = (b % HIST_LEN) * 4;
      const dx = h[j + 1] - h[i + 1], dy = h[j + 2] - h[i + 2];
      if (Math.abs(dx) > Math.abs(best) && Math.abs(dx) >= 2 * Math.abs(dy)) best = dx;
    }
  }
  out.best = best; out.open = count ? opens / count : 0; out.pinches = pinches; out.count = count;
}

const res = { best: 0, open: 0, pinches: 0, count: 0 };
const checkedLoss = [0, 0];

/**
 * Returns +1 or -1 (direction) when a swipe just happened, else 0. Call every frame.
 * veto(slot, since), when given, can reject a motion (music mode: it was a strum);
 * a vetoed motion starts no cooldown.
 */
export function checkSwipe(now, W, veto) {
  if (now - lastClear < COOLDOWN_MS) return 0;
  for (let s = 0; s < 2; s++) {
    const slot = hands[s];
    if (!slot.hn) continue;
    const lastT = slot.hist[((slot.hn - 1) % HIST_LEN) * 4];
    const lastX = slot.hist[((slot.hn - 1) % HIST_LEN) * 4 + 1];
    const lost = now - lastT > LOST_MS;
    const atEdge = lastX < EDGE * W || lastX > (1 - EDGE) * W;
    let fire = false;
    if (!lost) {
      scan(slot, now - WINDOW_MS - SLACK_MS, res);
      swipeRead.travel = Math.abs(res.best) / W;
      swipeRead.open = res.open;
      if (swipeRead.travel > swipeRead.peak || now - swipeRead.peakAt > 2000) { swipeRead.peak = swipeRead.travel; swipeRead.peakAt = now; }
      fire = Math.abs(res.best) >= TRAVEL * W && res.open >= OPEN_SHARE && res.pinches <= 1
        && !(veto && veto(slot, now - WINDOW_MS - SLACK_MS));
    }
    if (!fire && (lost || atEdge) && checkedLoss[s] !== lastT) {
      // Lost mid swipe or leaving the frame: judge the motion just before.
      if (lost) checkedLoss[s] = lastT;
      scan(slot, lastT - LOSS_WINDOW_MS - SLACK_MS, res);
      fire = Math.abs(res.best) >= LOSS_TRAVEL * W && res.open >= OPEN_SHARE && res.pinches <= 1 && res.count >= 3
        && !(veto && veto(slot, lastT - LOSS_WINDOW_MS - SLACK_MS));
    }
    if (fire) {
      lastClear = now;
      swipeRead.cleared = now;
      swipeRead.slot = s;   // which hand swiped, for the explain layer's tag
      slot.hn = 0;   // the same motion cannot fire twice
      return Math.sign(res.best);
    }
  }
  return 0;
}
