// LISA settings + data locations. One JSON file, atomic writes, safe defaults.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DATA_DIR = process.env.LISA_DATA_DIR || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'LISA');
export const LISA_HOME = process.env.LISA_HOME || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'LISA');   // models + voice runtime
export const MODELS_DIR = join(LISA_HOME, 'models');
mkdirSync(DATA_DIR, { recursive: true });

const FILE = join(DATA_DIR, 'settings.json');

export const DEFAULTS = {
  theme: 'crimson',
  language: 'en',                 // interface language: en | ar
  voice: 'af_heart',              // Kokoro voice
  cameraId: '',                   // '' = Windows default camera, else a deviceId (built-in or USB)
  voiceSpeed: 1.05,
  wakeWord: true,                 // "Lisa ..." starts a conversation
  conversationWindowSec: 20,      // keep listening after a reply
  lockOnStart: false,
  favoriteSong: '',
  phoneCallOnJobDone: false,      // ring the phone when a Brain/team job that took over a minute finishes               // "play my favourite song on all phones"             // show the holographic lock screen when LISA starts
  accounts: { claude: 'auto', chatgpt: 'auto', gemini: 'auto' },   // per provider: auto | app (signed-in CLI) | key (own API key) | off
  cliPaths: {},                   // owner-chosen app locations: { claude, chatgpt, agy, geminiCli }
  setupDone: false,               // first-run setup finished
  permissionMode: 'ask',          // 'ask' = ask before risky actions (default) | 'full' = full access; destructive commands stay blocked either way
  councilForHardQuestions: true,  // ask several models and merge for complex questions
  gestures: { sensitivity: 1.0, smoothing: 0.5 },
  models: {
    fast: 'qwen2.5:3b',           // local, voice replies
    smart: 'qwen2.5:7b',          // local, harder offline work
  },
};

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
}

let cache = null;

export function loadSettings() {
  if (cache) return cache;
  try {
    const saved = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
    if (saved.permissionMode === undefined && saved.askBeforeRisky === false) saved.permissionMode = 'full';   // keep the owner's earlier choice
    if (saved.setupDone === undefined && Object.keys(saved).length) saved.setupDone = true;                     // existing installs were set up by hand
    cache = merge(DEFAULTS, saved);
  }
  catch { cache = { ...DEFAULTS }; }
  return cache;
}

export function saveSettings(patch) {
  cache = merge(loadSettings(), patch || {});
  const tmp = FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  renameSync(tmp, FILE);
  return cache;
}
