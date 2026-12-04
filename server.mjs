// Local server for the gesture presenter: serves the page and turns a spoken
// topic into diagram JSON by calling the Claude Code CLI headless.
// Start it with ./go on Mac and Linux, or with "node server.mjs" on Windows.
// Needs Node 16 or newer. No npm install: only Node's own modules are used.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 4817;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const IS_WINDOWS = process.platform === 'win32';
// An empty working directory so the CLI finds no project CLAUDE.md or settings.
const EMPTY_CWD = path.join(tmpdir(), 'gesture-presenter-claude-cwd');
// The system prompt goes to the CLI as a file next to it, so no argument holds spaces,
// quotes or line breaks (Windows runs claude.cmd through cmd.exe, which would mangle them).
const SYSTEM_PROMPT_FILE = 'system-prompt.txt';
const CALL_TIMEOUT_MS = 25000;

const NOT_FOUND = 'Claude Code not found. Install it and sign in to ask your own questions.';

/**
 * Finds the Claude Code command on PATH, or in CLAUDE_BIN when that is set.
 * Looked up on every call, so installing Claude Code while the server runs works.
 * Returns { file, shell } or null. On Windows an npm install gives claude.cmd, which
 * Node can only start through the shell; the native installer gives claude.exe.
 */
function findClaude() {
  const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
  if (process.env.CLAUDE_BIN) return isFile(process.env.CLAUDE_BIN) ? { file: process.env.CLAUDE_BIN, shell: /\.(cmd|bat)$/i.test(process.env.CLAUDE_BIN) } : null;
  const exts = IS_WINDOWS ? ['.exe', '.cmd', '.bat'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const f = path.join(dir.replace(/^"|"$/g, ''), 'claude' + ext);
      if (isFile(f)) return { file: f, shell: ext === '.cmd' || ext === '.bat' };
    }
  }
  return null;
}

/** Turns a CLI failure into one line a stranger can act on. */
function friendlyError(text) {
  const t = text.toLowerCase();
  if (/log ?in|logged out|not authenticated|authentication|unauthorized|invalid api key|\/login/.test(t)) {
    return 'Claude Code is not signed in. Run claude in a terminal and sign in, then ask again.';
  }
  if (/unknown option|unknown argument/.test(t)) return 'Claude Code is too old for this app. Update it, then ask again.';
  return `Claude Code could not answer: ${text.trim().split('\n')[0].slice(0, 160)}`;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
};

const SYSTEM_PROMPT = `You turn a spoken topic into a small flow diagram for a video explainer.
Output ONLY one JSON object. No prose, no code fences.
Shape: {"title": string, "boxes": [{"id": "b1", "label": string}], "links": [{"from": "b1", "to": "b2"}]}
Rules:
- title: at most 5 words.
- 4 to 7 boxes, listed in the order the process flows. ids are b1, b2, b3 and so on.
- Every label is 1, 2 or 3 words. NEVER 4 or more words. Plain words a viewer knows, Title Case.
  Good: "Compressor", "Token Splitting", "Next Token Guess". Bad: "Hot Refrigerant Releases Heat".
- 3 to 8 links, each from and to an existing id, no link from a box to itself.
- Prefer a simple chain, plus at most two extra links where they really help.`;

/** Checks the model output at the system boundary. Returns an error string or null. */
function validate(d) {
  if (!d || typeof d !== 'object') return 'not an object';
  if (typeof d.title !== 'string') return 'missing title';
  if (!Array.isArray(d.boxes) || d.boxes.length < 4 || d.boxes.length > 7) return 'need 4 to 7 boxes';
  const ids = new Set();
  for (const b of d.boxes) {
    if (!b || typeof b.id !== 'string' || typeof b.label !== 'string') return 'box without id or label';
    const words = b.label.trim().split(/\s+/).filter(Boolean).length;
    if (words < 1 || words > 3) return `label "${b.label}" is not 1 to 3 words`;
    if (b.label.length > 32) return `label "${b.label}" is too long`;
    if (ids.has(b.id)) return `duplicate id ${b.id}`;
    ids.add(b.id);
  }
  if (!Array.isArray(d.links) || d.links.length < 1 || d.links.length > 12) return 'need 1 to 12 links';
  for (const l of d.links) {
    if (!l || !ids.has(l.from) || !ids.has(l.to)) return 'link to an unknown box';
    if (l.from === l.to) return 'self link';
  }
  return null;
}

/** Strips anything around the outermost JSON object and parses it. */
function parseLoose(text) {
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in model output');
  return JSON.parse(text.slice(a, b + 1));
}

/** Runs one headless CLI call with every customization off, which cuts startup time. */
function runClaude(userPrompt) {
  return new Promise((resolve, reject) => {
    const claude = findClaude();
    if (!claude) return reject(new Error(NOT_FOUND));
    // The user's words go in on stdin, never on the command line, so nothing they say
    // can be read as a shell command on Windows.
    const args = [
      '-p',
      '--model', 'haiku',
      '--safe-mode',
      // An empty tool list; through cmd.exe an empty argument must be written as "".
      '--tools', claude.shell ? '""' : '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--disable-slash-commands',
      '--effort', 'low',
      '--system-prompt-file', SYSTEM_PROMPT_FILE,
    ];
    // Haiku sometimes decides to think first, which doubled the wait in tests. Thinking is off.
    const env = { ...process.env, MAX_THINKING_TOKENS: '0' };
    // The path may hold spaces (C:\Program Files\...), so it is quoted for the shell.
    const command = claude.shell ? `"${claude.file}"` : claude.file;
    const child = spawn(command, args, { cwd: EMPTY_CWD, env, shell: claude.shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Claude Code took too long to answer. Try again.')); }, CALL_TIMEOUT_MS);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.stdin.on('error', () => {});   // the CLI may exit before it reads stdin
    child.stdin.end(userPrompt);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? NOT_FOUND : `Claude Code could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      // cmd.exe answers a missing command with exit code 9009.
      if (code === 9009) reject(new Error(NOT_FOUND));
      else if (code !== 0) reject(new Error(friendlyError(err || out)));
      else resolve(out);
    });
  });
}

/** Prompt for a top-level topic, or for one box inside it when path is given. */
function promptFor(topic, path) {
  if (!path.length) return `Topic: ${topic}`;
  const label = path[path.length - 1];
  return `Topic: ${label}\nContext: this is one part of a bigger diagram about "${topic}" (path: ${[topic, ...path].join(' > ')}).\n` +
    `Make a diagram that zooms into "${label}": its own inner steps or parts, in that context. Do not repeat the parent diagram.`;
}

/** Topic (and optional path) to validated diagram. One retry with the problem named, since small models sometimes overrun the word limit. */
async function makeDiagram(topic, path) {
  const base = promptFor(topic, path);
  let prompt = base;
  let problem = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await runClaude(prompt);
    let d;
    try { d = parseLoose(raw); problem = validate(d); } catch (e) { problem = e.message; }
    if (!problem) return { diagram: d, attempts: attempt + 1 };
    prompt = `${base}\nYour previous answer was rejected: ${problem}. Fix it and follow every rule.`;
  }
  throw new Error(`model returned a bad diagram: ${problem}`);
}

// Background prefetches run at most MAX_PARALLEL at a time. A request the presenter
// is waiting for (priority) starts at once, and pulls its key out of the queue if
// a prefetch for it was still waiting there.
const MAX_PARALLEL = 2;
const cache = new Map();   // key -> promise of { diagram, ms, attempts }
const queue = [];          // jobs not started yet: { key, run }
let running = 0;

function pump() {
  while (running < MAX_PARALLEL && queue.length) queue.shift().run();
}

// A root topic the presenter asks again must really call the model again (an instant
// answer with a 0 s timer looks fake on camera), and its old sub-diagrams belong to the
// old answer. So a fresh root ask drops every cached entry of that topic, and fails any
// of its prefetches still waiting in the queue. A root call still running is reused.
function forgetTopic(topic) {
  const t = topic.toLowerCase();
  const ofTopic = (key) => JSON.parse(key)[0] === t;
  for (const key of [...cache.keys()]) if (ofTopic(key)) cache.delete(key);
  for (let i = queue.length - 1; i >= 0; i--) {
    if (ofTopic(queue[i].key)) queue.splice(i, 1)[0].reject(new Error('replaced by a new answer'));
  }
}

function getDiagram(topic, path, priority, fresh) {
  const key = JSON.stringify([topic.toLowerCase(), ...path]);
  if (fresh && !path.length && !(cache.has(key) && cache.get(key).pending)) forgetTopic(topic);
  const queued = queue.findIndex((j) => j.key === key);
  if (queued >= 0 && priority) queue.splice(queued, 1)[0].run();
  if (cache.has(key)) return cache.get(key);
  let run, fail;
  const promise = new Promise((resolve, reject) => {
    fail = reject;
    run = () => {
      running++;
      const t0 = performance.now();
      makeDiagram(topic, path)
        .then((r) => {
          r.ms = Math.round(performance.now() - t0);
          console.log(`${priority ? 'diagram' : 'prefetch'} ${key} ${r.ms} ms, ${r.attempts} attempt(s)`);
          promise.pending = false;
          resolve(r);
        })
        .catch((e) => {
          promise.pending = false;
          // A failure is not cached, so a later request tries again. Only this call's own
          // entry: a fresh root ask may have replaced it with a newer call meanwhile.
          if (cache.get(key) === promise) cache.delete(key);
          console.log(`failed ${key}: ${e.message}`);
          reject(e);
        })
        .finally(() => { running--; pump(); });
    };
  });
  promise.pending = true;
  cache.set(key, promise);
  if (priority) run();
  else { queue.push({ key, run, reject: fail }); pump(); }
  return promise;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleDiagram(req, res) {
  let body = '';
  for await (const c of req) {
    body += c;
    if (body.length > 4000) return sendJson(res, 413, { error: 'request too large' });
  }
  let topic, path, prefetch, fresh;
  try {
    const j = JSON.parse(body);
    topic = String(j.topic || '').trim();
    path = Array.isArray(j.path) ? j.path.map((p) => String(p).trim()).filter(Boolean) : [];
    prefetch = j.prefetch === true;
    fresh = j.fresh === true;
  } catch { return sendJson(res, 400, { error: 'bad request JSON' }); }
  if (!topic || topic.length > 300) return sendJson(res, 400, { error: 'topic must be 1 to 300 characters' });
  if (path.length > 6 || path.some((p) => p.length > 40)) return sendJson(res, 400, { error: 'path too deep or too long' });
  const t0 = performance.now();
  try {
    const r = await getDiagram(topic, path, !prefetch, fresh);
    sendJson(res, 200, { diagram: r.diagram, ms: r.ms, attempts: r.attempts, waitedMs: Math.round(performance.now() - t0) });
  } catch (e) {
    sendJson(res, 502, { error: e.message });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/public/index.html';
  const file = path.normalize(path.join(ROOT, p));
  // Only the page and the vendored MediaPipe files are served.
  const allowed = [path.join(ROOT, 'public') + path.sep, path.join(ROOT, 'vendor') + path.sep];
  if (!allowed.some((dir) => file.startsWith(dir))) { res.writeHead(404); return res.end(); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
}

await mkdir(EMPTY_CWD, { recursive: true });
await writeFile(path.join(EMPTY_CWD, SYSTEM_PROMPT_FILE), SYSTEM_PROMPT);

const server = http.createServer((req, res) => {
  if (req.url === '/api/ping') return sendJson(res, 200, { app: 'gesture-presenter', pid: process.pid });
  if (req.url === '/api/diagram' && req.method === 'POST') return handleDiagram(req, res);
  if (req.method === 'GET') return serveStatic(req, res);
  res.writeHead(405);
  res.end();
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other copy of the app, or start with another PORT.` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`AI interactive interface is running. Open http://localhost:${PORT} in Chrome.`);
  if (!findClaude()) console.log(`${NOT_FOUND} Music mode and the built in diagrams work without it.`);
});
