// Every moving light in the Glass look, one line each, so any of them can be tuned
// here without reading the drawing code. The arrow pulse is deliberately quiet,
// since a brighter pulse along the arrows was too much.

export const TUNE = {
  // Arrow pulse: a quiet flow noticed on the second look, never a blink.
  PULSE_PERIOD_MS: 2800,    // one pulse per arrow this often
  PULSE_TRAVEL_MS: 1700,    // time along the arrow, constant speed
  PULSE_STEP_MS: 350,       // delay per step of the flow order, so pulses run in link order
  PULSE_BRIGHTNESS: 0.42,   // 0..1 peak opacity of the pulse
  PULSE_GLOW: 0.42,         // glow radius as a fraction of the label size
  PULSE_TAIL: 0.05,         // fading tail as a fraction of the arrow length
  PULSE_FADE: 0.18,         // first and last part of the trip spent fading in and out
  ARRIVE_MS: 700,           // how long the target pane's edge stays lifted
  ARRIVE_LIFT: 0.22,        // 0..1 how much that edge brightens; 0 switches it off

  // Lights under the hands and while waiting.
  HOVER_LIGHT: 0.26,        // peak opacity of the highlight under a hand
  HOVER_FOLLOW: 1,          // 1 = the highlight sits under the hand, 0 = it stays centred
  WAIT_SWEEP_MS: 1600,      // one wave of light across the waiting panes
  WAIT_LIGHT: 0.2,          // its peak opacity
  SPINNER_TURN_MS: 800,     // one turn of the small ring in the title while waiting
  LEAN_DEG: 8,              // how far the side columns turn toward the middle
};
