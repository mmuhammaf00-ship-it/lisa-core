// Account linking: finds the AI apps (CLIs) the owner has installed, checks whether they are
// signed in, starts each provider's own sign-in, and keeps optional API keys encrypted with
// Windows DPAPI (Electron safeStorage). LISA never ships with, shares or reads anyone else's account.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from '../../config.mjs';

const LOCAL = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
const NPM = join(ROAMING, 'npm');

const subdirs = dir => { try { return readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => join(dir, d.name)); } catch { return []; } };
const byVersion = (a, b) => b.localeCompare(a, undefined, { numeric: true });   // newest first
const newestIn = (dir, file) => subdirs(dir).map(d => join(d, file)).filter(existsSync).sort().at(-1) || '';

// First hit on PATH (where.exe), preferring real .exe files over .cmd shims.
export function onPath(name) {
  const r = spawnSync('where.exe', [name], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return '';
  const hits = r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return hits.find(h => /\.exe$/i.test(h)) || hits.find(h => /\.(cmd|bat)$/i.test(h)) || '';
}

// Every place a normal install of each app ends up on Windows, in order of preference.
const FINDERS = {
  claude: () => [
    onPath('claude'),
    join(homedir(), '.local', 'bin', 'claude.exe'),                                   // native installer
    ...subdirs(join(LOCAL, 'Claude-3p', 'claude-code')).sort(byVersion).map(v => newestIn(v, 'claude.exe')),   // bundled with the Claude desktop app
    ...subdirs(join(ROAMING, 'Claude', 'claude-code')).sort(byVersion).map(v => newestIn(v, 'claude.exe')),
    join(NPM, 'claude.cmd'),
  ],
  chatgpt: () => [
    onPath('codex'),
    newestIn(join(LOCAL, 'OpenAI', 'Codex', 'bin'), 'codex.exe'),                    // Codex desktop app
    join(NPM, 'node_modules', '@openai', 'codex', 'vendor', 'x86_64-pc-windows-msvc', 'codex', 'codex.exe'),
    join(NPM, 'codex.cmd'),
  ],
  // Gemini: the Antigravity CLI (agy) when an app ships it, else Google's Gemini CLI.
  agy: () => [
    onPath('agy'),
    ...subdirs(join(LOCAL, 'Programs')).flatMap(p => [join(p, 'runtime', 'engines', 'agy.exe'), join(p, 'resources', 'bin', 'agy.exe'), join(p, 'bin', 'agy.exe')]),
  ],
  geminiCli: () => [onPath('gemini'), join(NPM, 'gemini.cmd')],
};

export function findClis(overrides = {}) {
  const out = {};
  for (const [k, list] of Object.entries(FINDERS)) {
    const o = overrides[k];
    out[k] = (o && existsSync(o)) ? o : (list().find(p => p && existsSync(p)) || '');
  }
  return out;
}

// .cmd / .bat shims cannot be spawned directly; run them through cmd.exe with careful quoting.
const q = a => (/[\s"&|<>^()]/.test(a) ? `"${String(a).replace(/"/g, '\\"')}"` : String(a));
export function spawnCli(exe, args, opts = {}) {
  if (/\.(cmd|bat)$/i.test(exe)) return spawn('cmd.exe', ['/d', '/s', '/c', `"${[q(exe), ...args.map(q)].join(' ')}"`], { ...opts, windowsVerbatimArguments: true });
  return spawn(exe, args, opts);
}

function run(exe, args, timeoutMs = 10000) {
  return new Promise(resolve => {
    let out = '', done = false;
    let p;
    try { p = spawnCli(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { resolve({ code: -1, out: e.message }); return; }
    const end = code => { if (!done) { done = true; clearTimeout(t); resolve({ code, out }); } };
    const t = setTimeout(() => { try { p.kill(); } catch { /* */ } end(-1); }, timeoutMs);
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('error', () => end(-1)); p.on('exit', code => end(code));
  });
}

// ---------- API keys (encrypted at rest) ----------
const KEYS_FILE = join(DATA_DIR, 'keys.json');
let safe = null;
async function safeStorage() {
  if (safe !== null) return safe;
  try { const e = await import('electron'); safe = e.safeStorage && e.safeStorage.isEncryptionAvailable() ? e.safeStorage : false; } catch { safe = false; }
  return safe;
}
const readKeys = () => { try { return JSON.parse(readFileSync(KEYS_FILE, 'utf8')); } catch { return {}; } };
const keyCache = {};

export async function setKey(provider, key) {
  const all = readKeys();
  key = String(key || '').trim();
  if (!key) { delete all[provider]; delete keyCache[provider]; }
  else {
    const s = await safeStorage();
    if (!s) throw new Error('Windows encryption is not available, so the key was not saved.');
    all[provider] = s.encryptString(key).toString('base64');
    keyCache[provider] = key;
  }
  writeFileSync(KEYS_FILE, JSON.stringify(all, null, 2), 'utf8');
}

export async function loadKeys() {
  const s = await safeStorage();
  const all = readKeys();
  for (const [p, v] of Object.entries(all)) {
    try { if (s) keyCache[p] = s.decryptString(Buffer.from(v, 'base64')); } catch { /* key from another Windows user: ignore */ }
  }
  return Object.keys(keyCache);
}
export const getKey = provider => keyCache[provider] || '';
export const hasKey = provider => Boolean(keyCache[provider]);

// ---------- provider table shown in Settings → Accounts ----------
export const PROVIDERS = {
  claude: {
    name: 'Claude', by: 'Anthropic', appName: 'Claude Code',
    installUrl: 'https://claude.com/product/claude-code', keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Uses your Claude Pro / Max plan through Claude Code, or your own API key.',
  },
  chatgpt: {
    name: 'ChatGPT', by: 'OpenAI', appName: 'Codex',
    installUrl: 'https://developers.openai.com/codex/cli', keyUrl: 'https://platform.openai.com/api-keys',
    note: 'Uses your ChatGPT plan through Codex, or your own API key.',
  },
  gemini: {
    name: 'Gemini', by: 'Google', appName: 'Gemini CLI',
    installUrl: 'https://github.com/google-gemini/gemini-cli', keyUrl: 'https://aistudio.google.com/apikey',
    note: 'Uses your Google account through the Gemini CLI (or Antigravity), or your own API key.',
  },
};

async function appStatus(id, clis) {
  if (id === 'claude') {
    if (!clis.claude) return { found: false };
    const r = await run(clis.claude, ['auth', 'status', '--json']);
    let j = null; try { j = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch { /* older CLI */ }
    const signedIn = j ? Boolean(j.loggedIn) : r.code === 0;
    return { found: true, path: clis.claude, signedIn, detail: signedIn ? [j?.subscriptionType, j?.email].filter(Boolean).join(' · ') : 'not signed in' };
  }
  if (id === 'chatgpt') {
    if (!clis.chatgpt) return { found: false };
    const r = await run(clis.chatgpt, ['login', 'status']);
    const signedIn = r.code === 0 && /logged in/i.test(r.out) && !/not logged in/i.test(r.out);
    return { found: true, path: clis.chatgpt, signedIn, detail: signedIn ? r.out.trim().split(/\r?\n/).pop() : 'not signed in' };
  }
  if (clis.agy) return { found: true, path: clis.agy, signedIn: true, detail: 'Antigravity' };
  if (clis.geminiCli) {
    const signedIn = existsSync(join(homedir(), '.gemini', 'oauth_creds.json')) || Boolean(process.env.GEMINI_API_KEY);
    return { found: true, path: clis.geminiCli, signedIn, detail: signedIn ? 'Google account' : 'not signed in' };
  }
  return { found: false };
}

export async function accountStatus(clis, modes = {}) {
  const out = [];
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const app = await appStatus(id, clis);
    const mode = modes[id] || 'auto';
    const key = hasKey(id);
    const using = mode === 'off' ? null
      : mode === 'app' ? (app.found ? 'app' : null)
      : mode === 'key' ? (key ? 'key' : null)
      : (app.found && app.signedIn ? 'app' : key ? 'key' : app.found ? 'app' : null);
    out.push({ id, ...p, mode, app, key, using, canSignIn: Boolean(app.found && (id !== 'gemini' || !clis.agy)) });
  }
  let ollama = { found: false, models: [] };
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) });
    ollama = { found: true, models: (await r.json()).models.map(m => m.name) };
  } catch { /* not running */ }
  out.push({ id: 'local', name: 'LISA Local', by: 'Ollama (on this PC)', app: { found: ollama.found, signedIn: ollama.found, detail: ollama.found ? `${ollama.models.length} models` : 'not running' }, installUrl: 'https://ollama.com/download', note: 'Free, private, works offline. LISA uses it for instant replies.', using: ollama.found ? 'app' : null, models: ollama.models });
  return out;
}

// Opens the provider's own sign-in in a visible console window (the provider then opens its login page).
export function signIn(id, clis) {
  const cmd = id === 'claude' ? [clis.claude, 'auth', 'login']
    : id === 'chatgpt' ? [clis.chatgpt, 'login']
    : id === 'gemini' && clis.geminiCli ? [clis.geminiCli] : null;
  if (!cmd || !cmd[0]) return false;
  const line = cmd.map(q).join(' ');
  spawn('cmd.exe', ['/c', 'start', '"LISA - sign in"', 'cmd', '/k', `"${line}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
  return true;
}
