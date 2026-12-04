// Phrase mode for the strings: a pluck sounds at once, then two or three follow up notes play
// on their own, a short figure from the instrument's own scale, so pulling a string sounds like
// a bit of melody instead of one guitar note. One shared tempo grid: the follow ups land on its
// eighth note steps, so phrases from different strings, and the echo, lock into one piece.
// Pure timing and note logic only; pluck.js schedules the notes through the normal voice chain,
// and the offline renders call the same functions.

import { NOTES } from './voices.js';

export const BPM = 96;
export const EIGHTH = 60 / BPM / 2;            // 0.3125 s: one grid step
export const ECHO_PHRASE = EIGHTH * 1.5;       // a dotted eighth echo, the classic delay that locks to the grid
export const STRUM_MS = 150;                   // plucks this close together are one strum
const MIN_GAP = 0.08;                          // the first follow up comes at least this long after the pluck
const STEP_DB = -3;                            // each follow up this much quieter than the one before
const LAST = NOTES.length - 1;

/**
 * The figure for a plucked scale index, as follow up steps (scale index offsets) and how many
 * grid steps apart they are. Low strings: a slow riff on quarter notes (fifth, octave, fifth).
 * Middle: up one step, up two, back to the root. High: down one, down two, the octave below.
 */
export function patternFor(idx) {
  if (idx <= 5) return { steps: [4, 7, 4], every: 2 };
  if (idx <= 10) return { steps: [1, 2, 0], every: 1 };
  const below = NOTES.findIndex((n) => n.midi === NOTES[idx].midi - 12);
  return { steps: [-1, -2, (below >= 0 ? below : idx - 5) - idx], every: 1 };
}

/** Keeps an index inside the instrument by folding it back from the end it would leave. */
const fold = (i) => (i > LAST ? 2 * LAST - i : i < 0 ? -i : i);

/** Grid time of step n (the grid starts at the audio clock's zero, so every phrase shares it). */
export const gridTime = (n) => n * EIGHTH;

/**
 * Follow up notes for a pluck of idx at audio time tPluck, none earlier than tEarliest:
 * [{ idx, t, gain }], every one in the scale, on the grid.
 */
export function followUps(idx, tPluck, tEarliest = tPluck) {
  const { steps, every } = patternFor(idx);
  let n = Math.ceil((Math.max(tPluck + MIN_GAP, tEarliest)) / EIGHTH - 1e-9);
  return steps.map((off, k) => {
    const t = gridTime(n);
    n += every;
    return { idx: fold(idx + off), t, gain: Math.pow(10, (STEP_DB * (k + 1)) / 20) };
  });
}

/**
 * A strum must not explode: of plucks within STRUM_MS of each other, only the lowest and the
 * highest get a phrase, the others just sound. items: [{ idx, ... }]; returns the chosen ones.
 */
export function pickStarts(items) {
  if (items.length <= 2) return items;
  let lo = items[0], hi = items[0];
  for (const it of items) { if (it.idx < lo.idx) lo = it; if (it.idx > hi.idx) hi = it; }
  return lo === hi ? [lo] : [lo, hi];
}
