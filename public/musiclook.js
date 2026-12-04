// Which look music mode draws in. "fire" (default since build-22) is described in sparks.js.
// "arc" (the default in build-21): white hot lines and
// one cold accent, the brand blue, or hot amber for the distorted guitar voices, so sound
// and picture match; precise, like instrumentation. "spectrum": the build-04 look, every
// pitch its own colour, kept selectable (Z).

import { voiceTint } from './pluck.js';
import { setFirePalette } from './sparks.js';

// fire (default since build-22): the spectrum look's motion with a heat ramp for colour.
export const musicLook = { arc: false, fire: true, name: 'fire' };
export const ACCENT_BLUE = 15, ACCENT_AMBER = 16;   // spark colour indices (sparks.js)

const LOOKS = ['fire', 'arc', 'spectrum'];
/** Applies a look: fire and spectrum share all drawing, fire takes its colours from the heat ramp. */
function apply(name) {
  musicLook.name = name;
  musicLook.arc = name === 'arc';
  musicLook.fire = name === 'fire';
  setFirePalette(musicLook.fire);
}
apply('fire');
/** Z: cycles fire, arc, spectrum. Returns the new look's name. */
export function toggleMusicLook() { apply(LOOKS[(LOOKS.indexOf(musicLook.name) + 1) % LOOKS.length]); return musicLook.name; }

/** The accent colour index for the current voice in the arc look. */
export const accent = () => (voiceTint() === 'hot' ? ACCENT_AMBER : ACCENT_BLUE);
