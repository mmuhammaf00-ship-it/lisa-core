// Skills: a task written down once, run by voice ("run morning brief"), by a dashboard button, or on a
// schedule. Each skill is a Markdown note in the vault (skills/<name>.md) — the user can edit it in any editor.
//   ---
//   name: Morning Brief
//   triggers: morning brief, intel brief, daily brief
//   schedule: daily 07:30          (daily HH:MM | weekdays HH:MM | mon,thu HH:MM | off)
//   engine: research               (research = report board you can present | agent = files | brain = answer | team:<id>)
//   ---
//   The task, in plain words.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { VAULT, ensureVault } from './vault.mjs';
import { DATA_DIR } from '../config.mjs';

const DIR = () => join(VAULT, 'skills');
const STATE = join(DATA_DIR, 'skills-state.json');

const DEFAULTS = [
  { file: 'Morning Brief.md', body: `---
name: Morning Brief
triggers: morning brief, intel brief, morning intel, daily brief, the brief
schedule: daily 07:30
engine: research
---
Prepare my morning intel brief for today. Search the web for: the 5 most important AI news items of the last 24 hours; the 3 most interesting architecture, urban design or construction-tech stories; today's weather in Baghdad (temperature, wind, dust). Then add one block with what LISA is still working on (read wiki/index.md in the vault for the latest outputs). Keep every block short and concrete, with the source.` },
  { file: 'Weekly Review.md', body: `---
name: Weekly Review
triggers: weekly review, week review, my week
schedule: fri 18:00
engine: agent
---
Read the last 7 days of notes in the vault's raw/ folder and the outputs/ from this week. Write wiki/Weekly Review YYYY-Www.md: what I worked on, decisions made, open loops and next steps (max 12 bullets). Then update or create topic notes in wiki/ for each project mentioned (one note per project, append dated bullets, link them with [[wikilinks]]). Do not edit raw/.` },
  { file: 'Suggest Skills.md', body: `---
name: Suggest Skills
triggers: suggest skills, find skills, what skills should we make
schedule: off
engine: agent
---
Read everything in the vault's raw/ folder from the last 30 days. Find tasks I asked for more than once or that follow a repeatable pattern. Write wiki/Skill ideas.md with up to 8 proposed skills: name, why (with dates I asked), suggested trigger words, schedule (or "on demand") and the task text. Start with the ones that would save me the most time.` },
  { file: 'Deep Research.md', body: `---
name: Deep Research
triggers: deep research, research report, state of
schedule: off
engine: research
---
{topic}` },
];

export function ensureSkills() {
  ensureVault();
  mkdirSync(DIR(), { recursive: true });
  for (const d of DEFAULTS) { const f = join(DIR(), d.file); if (!existsSync(f)) writeFileSync(f, d.body, 'utf8'); }
}

function parse(file) {
  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  const meta = {};
  if (m) for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); }
  const name = meta.name || file.split(/[\\/]/).pop().replace(/\.md$/, '');
  return { name, file, triggers: (meta.triggers || name).split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    schedule: (meta.schedule || 'off').toLowerCase(), engine: (meta.engine || 'brain').toLowerCase(), task: (m ? m[2] : raw).trim() };
}

export function listSkills() {
  ensureSkills();
  const st = state();
  return readdirSync(DIR()).filter(f => f.endsWith('.md')).map(f => parse(join(DIR(), f))).map(s => ({ ...s, lastRun: st[s.name]?.at || null, lastOutput: st[s.name]?.output || null, lastDir: st[s.name]?.dir || null }));
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();
export function findSkill(text) {
  const t = norm(text);
  let best = null, len = 0;
  for (const s of listSkills()) for (const trig of [norm(s.name), ...s.triggers.map(norm)]) {
    if (trig && (t === trig || t.includes(trig)) && trig.length > len) { best = s; len = trig.length; }
  }
  return best;
}

export function createSkill({ name, task, schedule = 'off', engine = 'brain', triggers = '' }) {
  ensureSkills();
  const file = join(DIR(), `${String(name).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)}.md`);
  writeFileSync(file, `---\nname: ${name}\ntriggers: ${triggers || name.toLowerCase()}\nschedule: ${schedule}\nengine: ${engine}\n---\n${task}\n`, 'utf8');
  return parse(file);
}

function state() { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } }
export function markRun(name, output, dir = '') { const s = state(); s[name] = { at: new Date().toISOString(), output, dir: dir || s[name]?.dir || '' }; mkdirSync(DATA_DIR, { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 1)); }

// "daily 07:30" | "weekdays 08:00" | "mon,thu 09:15" | "fri 18:00" | "off"
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export function dueNow(skill, now = new Date()) {
  const m = skill.schedule.match(/^(daily|weekdays|[a-z,]+)\s+(\d{1,2}):(\d{2})$/);
  if (!m) return false;
  const dayOk = m[1] === 'daily' || (m[1] === 'weekdays' ? ![5, 6].includes(now.getDay()) : m[1].split(',').map(d => d.trim().slice(0, 3)).includes(DAYS[now.getDay()]));
  if (!dayOk) return false;
  const at = new Date(now); at.setHours(+m[2], +m[3], 0, 0);
  if (now < at || now - at > 3 * 3600e3) return false;                    // within 3 h after the time (PC may have slept)
  const last = state()[skill.name]?.at;
  return !last || new Date(last) < at;
}

// Parse "every day at 8", "weekdays at 7:30", "every friday at 6 pm" into a schedule string.
export function scheduleFromWords(s) {
  const t = String(s || '').toLowerCase();
  const tm = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (!tm || !/\b(every|each|daily|weekdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/.test(t)) return 'off';
  let h = +tm[1]; const mi = tm[2] || '00';
  if (tm[3] === 'pm' && h < 12) h += 12; if (tm[3] === 'am' && h === 12) h = 0;
  const hhmm = `${String(h).padStart(2, '0')}:${mi}`;
  if (/weekday/.test(t)) return `weekdays ${hhmm}`;
  const days = DAYS.filter(d => new RegExp(`\\b${d}`).test(t));
  return days.length ? `${days.join(',')} ${hhmm}` : `daily ${hhmm}`;
}
