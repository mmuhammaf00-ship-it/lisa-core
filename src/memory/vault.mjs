// LISA's memory vault — plain Markdown, Obsidian-compatible (open the folder as a vault in Obsidian any time).
//   raw/       everything captured: one note per day with every conversation turn
//   wiki/      organised notes LISA keeps (index of outputs, decisions, people, projects)
//   outputs/   what LISA and her teams ship: reports, research, briefs, files
//   skills/    tasks written down once that LISA runs by voice, button or schedule
//   CLAUDE.md  the map: what goes where (every agent reads it first)
// Recall is a fast keyword search (BM25) over all notes — no vector DB, the folder structure does the work.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, basename } from 'node:path';

export const VAULT = join(homedir(), 'Documents', 'LISA', 'Vault');
const DIRS = ['raw', 'wiki', 'outputs', 'skills'];

const MAP = `# LISA vault — the map

LISA (the user's assistant) and her agents read this first. Keep everything in plain Markdown.

- \`raw/\` — everything captured. \`raw/YYYY-MM-DD.md\` holds each day's conversation with LISA, turn by turn. Never edit old days.
- \`wiki/\` — organised knowledge. \`wiki/index.md\` lists every output with a one-line summary. Add topic notes here (projects, decisions, people), one note per topic, linked with [[wikilinks]].
- \`outputs/\` — finished work: reports, research, briefs, scripts, explainers. File name: \`YYYY-MM-DD HHmm - Title.md\`, with front matter (kind, team/model, date). Generated files go in a folder with the same name.
- \`skills/\` — one note per skill: front matter (name, triggers, schedule, engine) + the task written once in plain words.

Rules: the user is an architect/engineer in Iraq. Prefer updating an existing wiki note over creating a near-duplicate. Never delete notes; mark outdated facts with ~~strikethrough~~ and the date.
`;

export function ensureVault() {
  for (const d of DIRS) mkdirSync(join(VAULT, d), { recursive: true });
  const map = join(VAULT, 'CLAUDE.md');
  if (!existsSync(map)) writeFileSync(map, MAP, 'utf8');
  const idx = join(VAULT, 'wiki', 'index.md');
  if (!existsSync(idx)) writeFileSync(idx, '# Outputs index\n\nEvery report, brief and deliverable LISA has produced, newest first.\n\n', 'utf8');
  return VAULT;
}

const pad = n => String(n).padStart(2, '0');
const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const safe = s => String(s || 'note').replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70) || 'note';

// Every conversation turn, appended to today's raw note.
export function logTurn({ user, assistant, source = 'typed', model = '' }) {
  try {
    ensureVault();
    const f = join(VAULT, 'raw', `${day()}.md`);
    if (!existsSync(f)) writeFileSync(f, `# ${day()} — conversations with LISA\n\n`, 'utf8');
    const lines = [`### ${hhmm()} · ${source}${model ? ' · ' + model : ''}`];
    if (user) lines.push(`**You:** ${String(user).trim()}`);
    if (assistant) lines.push(`**LISA:** ${String(assistant).trim()}`);
    appendFileSync(f, lines.join('\n') + '\n\n', 'utf8');
    invalidate();
  } catch { /* memory must never break a reply */ }
}

// A finished piece of work. Returns the note path.
export function saveOutput({ title, text, kind = 'report', by = '', summary = '', files = [] }) {
  ensureVault();
  const now = new Date();
  const name = `${day(now)} ${pad(now.getHours())}${pad(now.getMinutes())} - ${safe(title)}`;
  const file = join(VAULT, 'outputs', `${name}.md`);
  const fm = ['---', `kind: ${kind}`, `date: ${now.toISOString()}`, by ? `by: ${String(by).replace(/\n/g, ' ')}` : '', summary ? `summary: ${JSON.stringify(String(summary).slice(0, 240))}` : '', '---', ''].filter(Boolean).join('\n');
  const links = files.length ? `\n\n## Files\n${files.map(f => `- [${basename(f)}](${encodeURI(f.replace(/\\/g, '/'))})`).join('\n')}\n` : '';
  writeFileSync(file, `${fm}\n# ${title}\n\n${text}${links}`, 'utf8');
  appendFileSync(join(VAULT, 'wiki', 'index.md'), `- ${day(now)} · [[${name}]] — ${String(summary || title).replace(/\n/g, ' ').slice(0, 160)}\n`, 'utf8');
  invalidate();
  return file;
}

export function latestOutputs(n = 12) {
  ensureVault();
  return readdirSync(join(VAULT, 'outputs')).filter(f => f.endsWith('.md')).sort().reverse().slice(0, n).map(f => {
    const p = join(VAULT, 'outputs', f);
    const head = readFileSync(p, 'utf8').slice(0, 800);
    return { title: f.replace(/^\d{4}-\d{2}-\d{2} \d{4} - /, '').replace(/\.md$/, ''), file: p, when: f.slice(0, 15), kind: (head.match(/^kind: (.+)$/m) || [])[1] || 'note',
      summary: ((head.match(/^summary: (.+)$/m) || [])[1] || '').replace(/^"|"$/g, '') };
  });
}

// ---------------- recall: BM25 over every note ----------------
let index = null;
function invalidate() { index = null; }
const tokens = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(w => w.length > 1 && !STOP.has(w));
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'did', 'was', 'are', 'you', 'your', 'our', 'about', 'from', 'have', 'has', 'had', 'into', 'its', 'last', 'time', 'tell', 'me', 'my', 'we', 'it', 'of', 'to', 'in', 'on', 'is', 'a', 'an', 'be', 'or', 'as', 'at', 'by', 'do', 'remind', 'show', 'find', 'notes', 'note']);

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.')) walk(p, out); }
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

function build() {
  ensureVault();
  const docs = [];
  for (const f of walk(VAULT)) {
    const text = readFileSync(f, 'utf8');
    // raw day notes are split per turn so a hit returns the exact exchange
    const parts = /[\\/]raw[\\/]/.test(f) ? text.split(/\n(?=### )/) : text.split(/\n(?=## )/);
    for (const part of parts) {
      const tk = tokens(part);
      if (tk.length < 3) continue;
      const tf = new Map(); for (const t of tk) tf.set(t, (tf.get(t) || 0) + 1);
      docs.push({ file: f, text: part.trim(), len: tk.length, tf, mtime: statSync(f).mtimeMs });
    }
  }
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
  index = { docs, df, avg, N: docs.length };
}

export function search(query, k = 6) {
  if (!index) build();
  const q = [...new Set(tokens(query))];
  if (!q.length || !index.N) return [];
  const { docs, df, avg, N } = index, k1 = 1.4, b = 0.75;
  const now = Date.now();
  return docs.map(d => {
    let s = 0;
    for (const t of q) {
      const f = d.tf.get(t); if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avg));
    }
    if (s > 0) s *= 1 + 0.25 * Math.exp(-(now - d.mtime) / (7 * 864e5));   // recent notes rank a little higher
    return { score: s, file: d.file, note: relative(VAULT, d.file), text: d.text };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
}

// Words that mean the user is asking about the past (gate for the memory lane).
export const MEMORY_CUE = /\b(did we|we decided|decided|last time|earlier|yesterday|this morning|last week|remind me|my notes?|notes? (on|about)|you (said|told|made|gave|wrote)|i (said|told|asked|ask(?:ed)? you)|did i (ask|say|tell)|(a moment|minutes?|hours?|days?) ago|just now|before that|we (talked|spoke|discussed)|you (just )?(said|told)|the last (report|brief|answer)|history|remember|what was (in|the)|previous)\b/i;
