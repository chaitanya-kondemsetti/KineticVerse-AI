// Caption line and voice input. Hold Space to talk, release to send. Chrome's
// recognizer delivers the final words a moment after stop(), so the send happens in onend.

import { requestRoot, beginRoot, endWait, showDemo, HOW, HOW_CHILDREN } from './levels.js';
import { dropGrabs } from './gestures.js';
import { keyChip } from './tags.js';

const captionEl = document.getElementById('caption');
const captionText = document.getElementById('captionText');

let captionTimer = 0;
export function showCaption(text, isError, ms = 4000) {
  clearTimeout(captionTimer);
  captionText.textContent = text;
  captionEl.classList.toggle('error', !!isError);
  captionEl.classList.remove('hidden');
  if (isError) captionTimer = setTimeout(hideCaption, ms);
}
export function hideCaption() { captionEl.classList.add('hidden'); }

/**
 * True when a topic asks about this app itself ("how does this work"), so the built-in W
 * diagram answers instead of the model. Lower cased, punctuation dropped, at most 7 words,
 * a "how", and a "work" word whose word just before is the app itself (this, it, you, that,
 * these, app, thing). The neighbour rule is what keeps "how does that alarm work" with the model.
 * Accepted: "how does this work", "How does this work?", "how does it work", "how do you work",
 *   "how does this thing work", "how does this app work", "how this works", "how is this work",
 *   "how does these work", "how do this work", "how does that work", "explain how it works".
 * Rejected (to the model): "how does an alarm work", "how does a transformer work",
 *   "how espresso is made", "how does this country's tax system work" (8 words),
 *   "how does that alarm work", "how do neural networks work".
 */
const SELF = new Set(['this', 'it', 'you', 'that', 'these', 'app', 'thing']);
const WORK = new Set(['work', 'works', 'working']);
export function isAboutApp(text) {
  const w = text.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim().split(' ');
  if (w.length > 7 || !w.includes('how')) return false;
  return w.some((x, i) => WORK.has(x) && i > 0 && SELF.has(w[i - 1]));
}

/** A spoken or typed topic: the built-in diagram for a question about the app, else the model. */
export function submitTopic(topic) {
  hideCaption();
  if (isAboutApp(topic)) {
    // Exactly what W does, with no model call, so no timer and the Claude Code pane keeps its data.
    dropGrabs();
    showDemo(HOW, HOW_CHILDREN);
    // With the explain layer on, say plainly that no model wrote this diagram.
    const legend = document.getElementById('legend');
    keyChip('', 'built in', legend.classList.contains('hidden') ? 0 : legend.offsetHeight);
    return;
  }
  requestRoot(topic);
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let heard = '';
let holding = false;
let recEnded = true;

export const isHolding = () => holding;

export function startListening() {
  if (!SR) return showCaption('speech recognition not available, press T to type', true);
  heard = '';
  holding = true;
  recEnded = false;
  rec = new SR();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    let text = '';
    for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
    heard = text.trim();
    showCaption(heard || 'listening', false);
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') showCaption('microphone blocked, press T to type', true);
  };
  rec.onend = () => {
    recEnded = true;
    if (!holding) finishListening();
  };
  showCaption('listening', false);
  rec.start();
}

export function stopListening() {
  holding = false;
  if (heard) { dropGrabs(); beginRoot(heard); }   // the wait animation starts on release, not on the final words
  if (recEnded) finishListening();
  else rec.stop();
}

function finishListening() {
  if (heard) submitTopic(heard);
  else if (!captionEl.classList.contains('error')) { hideCaption(); endWait(); }
  heard = '';
}
