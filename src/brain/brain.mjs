// LISA's brain: every request goes to the model that is best at it, and several models can
// work together. Order of decisions:
//   1. instant intents (no AI, < 1 ms)              "open chrome", "volume up", "undo"...
//   2. explicit model address                       "ask Claude ...", "ask everyone ..."
//   3. category routing with fallback chains        code -> Claude, research -> Gemini, ...
//   4. council for hard questions                   several models in parallel, one merges
//   5. agents for long jobs                         background task, result saved + announced
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { matchQuickIntent } from './intents.mjs';
import { ollamaChat, ollamaModels } from './providers/ollama.mjs';
import { CLOUD_MODELS, cloudAsk, cloudAvailable } from './providers/cloud.mjs';
import { parseTeamRequest, pickTeam } from './teams.mjs';

// ---------------- personas & prompts ----------------
const PERSONA = `You are the Brain behind LISA — an advanced orchestration intelligence on the user's Windows PC. LISA (the voice) delivers your answers.
The user is an architect/engineer from Iraq; reply in the language the user used (English or Arabic). Be accurate, expert and concrete.`;

const ACTION_PROTOCOL = `If the user asks you to DO something on the computer, start your answer with ONE line:
@actions [ ...json actions... ]
Available actions:
{"type":"open_app","app":"chrome|notepad|explorer|vscode|blender|autocad|revit|rhino|3ds max|excel|word"}
{"type":"open_url","url":"youtube|google|https://...","query":"optional search"}
{"type":"volume","mode":"up|down|mute|unmute|set","level":50}
{"type":"system_status"} {"type":"screen_capture"} {"type":"undo"}
{"type":"file_op","op":"create_file|append_file|read_file|list_folder|open_folder|create_folder","path":"Desktop/name.txt","content":"..."}
{"type":"window_op","op":"focus|minimize|maximize|close","titleContains":"..."}
{"type":"run_shell","command":"safe PowerShell"}
{"type":"show","title":"...","text":"..."}  (puts a card on screen)
{"type":"camera","mode":"on|off"} {"type":"gesture_control","mode":"on|off"} {"type":"theme","name":"crimson|cobalt|emerald|..."}
If the request needs deep expertise, current web information, long documents, code projects or careful reasoning, start with ONE line:
@route code|research|reasoning|writing|translation|design|engineering|council|team
(team = a large deliverable such as a full design, report, plan, codebase or calculation set: a whole specialist team will work on it in the background)
(council = ask several AI models and merge). Then give a short spoken sentence telling the user what you are doing.
Otherwise just answer in 1-3 short spoken sentences.`;

const SPOKEN_THEN_DETAIL = `Answer in two parts, without numbering or labelling them:
first a short spoken summary (2-4 natural sentences, no markdown) that will be read aloud;
then a line containing only ---
then the full detailed answer for the screen (markdown allowed). Leave out the line and the detailed part if the summary already says everything.`;

// ---------------- model catalogue & routing table ----------------
export const SPECIALISTS = {
  code: { label: 'Coder', chain: ['claude', 'chatgpt', 'gemini-pro', 'local-smart'], skills: ['ui-ux-pro-max', 'unslopovich'] },
  research: { label: 'Researcher', chain: ['gemini-pro', 'chatgpt', 'claude', 'local-smart'], skills: ['defuddle'] },
  reasoning: { label: 'Analyst', chain: ['chatgpt', 'claude', 'gemini-pro', 'local-smart'], skills: [] },
  writing: { label: 'Writer', chain: ['claude', 'gemini-pro', 'chatgpt', 'local-smart'], skills: ['obsidian-markdown'] },
  translation: { label: 'Translator', chain: ['gemini-flash', 'claude', 'chatgpt', 'local-smart'], skills: [] },
  design: { label: 'Designer', chain: ['claude', 'chatgpt', 'gemini-pro'], skills: ['ui-ux-pro-max', 'design-inspiration', 'brand'] },
  engineering: { label: 'Engineer', chain: ['chatgpt', 'claude', 'gemini-pro', 'local-smart'], skills: ['desktop-apps-cli'] },
  chat: { label: 'LISA', chain: ['local-fast', 'gemini-flash', 'claude-fast'], skills: [] },
};

const COUNCIL = ['claude', 'chatgpt', 'gemini-pro', 'local-smart'];

const health = {}; // id -> { fails, lastFail, ms }
function healthy(id) { const h = health[id]; return !h || h.fails < 2 || Date.now() - h.lastFail > 120000; }
function record(id, ok, ms) {
  const h = health[id] || (health[id] = { fails: 0, lastFail: 0, ms: 0 });
  if (ok) { h.fails = 0; h.ms = h.ms ? Math.round(h.ms * 0.7 + ms * 0.3) : ms; } else { h.fails++; h.lastFail = Date.now(); }
}

let localModels = [];
export async function refreshLocal() { localModels = await ollamaModels(); return localModels; }

export function modelLabel(id) {
  if (id === 'local-fast') return 'LISA Local (fast)';
  if (id === 'local-smart') return 'LISA Local (smart)';
  return CLOUD_MODELS[id]?.label || id;
}

export function available(id, settings) {
  if (id === 'local-fast') return localModels.includes(settings.models.fast);
  if (id === 'local-smart') return localModels.includes(settings.models.smart) || localModels.includes(settings.models.fast);
  return cloudAvailable(id);
}

export function modelStatus(settings) {
  return ['local-fast', 'local-smart', ...Object.keys(CLOUD_MODELS)].map(id => ({
    id, label: modelLabel(id), available: available(id, settings), healthy: healthy(id), avgMs: health[id]?.ms || null,
  }));
}

// ---------------- skills (Claude Code skills installed on this PC) ----------------
function skillText(names) {
  const root = join(homedir(), '.claude', 'skills');
  return names.map(n => {
    const f = join(root, n, 'SKILL.md');
    return existsSync(f) ? `### Skill: ${n}\n${readFileSync(f, 'utf8').slice(0, 2500)}` : '';
  }).filter(Boolean).join('\n\n');
}

// ---------------- low-level ask with fallback ----------------
async function askModel(id, { system, prompt, history = [], onDelta, signal, settings, timeoutMs }) {
  const t = Date.now();
  try {
    let out;
    if (id === 'local-fast' || id === 'local-smart') {
      const want = id === 'local-fast' ? settings.models.fast : settings.models.smart;
      const model = localModels.includes(want) ? want : settings.models.fast;
      out = await ollamaChat({ model, system, messages: [...history, { role: 'user', content: prompt }], onDelta, signal, maxTokens: id === 'local-fast' ? 400 : 1200, keepAlive: id === 'local-fast' ? '30m' : '2m' });
    } else {
      const hist = history.length ? 'Recent conversation:\n' + history.map(m => `${m.role}: ${m.content}`).join('\n') + '\n\n' : '';
      out = await cloudAsk(id, `${system}\n\n${hist}User: ${prompt}`, { onDelta, signal, ...(timeoutMs ? { timeoutMs } : {}) });
    }
    record(id, true, Date.now() - t);
    return out;
  } catch (e) {
    record(id, false, 0);
    throw e;
  }
}

// Sign-in / key problems are the owner's to fix: tell them once (per provider, every 10 min) instead of failing over silently.
const AUTH_ERR = /\b(401|403)\b|authenticat|invalid (?:x-)?api[ _-]?key|incorrect api key|api key not valid|not logged in|please (?:log|sign) ?in|unauthori[sz]ed|permission denied|credit balance|quota|billing/i;
let authNotice = null;
const authTold = {};
export function onAuthProblem(fn) { authNotice = fn; }
export function authProblem(id, err) {
  const provider = CLOUD_MODELS[id]?.provider;
  if (!provider || !AUTH_ERR.test(String(err?.message || err))) return false;
  if (Date.now() - (authTold[provider] || 0) < 600000) return true;
  authTold[provider] = Date.now();
  const raw = String(err?.message || err);
  const short = raw.match(/"message"\s*:\s*"([^"]+)"/)?.[1] || raw;   // the provider's own words, not its JSON
  authNotice?.(provider, short.slice(0, 160));
  return true;
}

export async function askChain(chain, args, onEvent) {
  let lastErr;
  for (const id of chain) {
    if (!available(id, args.settings) || !healthy(id)) continue;
    onEvent?.({ type: 'model', id, label: modelLabel(id) });
    try { return { id, text: await askModel(id, args) }; }
    catch (e) { lastErr = e; authProblem(id, e); onEvent?.({ type: 'model-failed', id, error: e.message }); if (args.signal?.aborted) throw e; }
  }
  throw lastErr || new Error('No AI model is available');
}

// ---------------- classification ----------------
export const ADDRESS_PATTERNS = [
  [/^(?:ask|hey|ok)\s+(claude)\b[,:]?\s*/i, 'claude'], [/^(?:ask)\s+(chat ?gpt|gpt|openai|codex)\b[,:]?\s*/i, 'chatgpt'],
  [/^(?:ask)\s+(gemini|google)\b[,:]?\s*/i, 'gemini-pro'], [/^(?:ask)\s+(?:the\s+)?(local|offline)\s+(?:model)?[,:]?\s*/i, 'local-smart'],
  [/^(?:ask|consult)\s+(everyone|all (?:the )?models|the council|council)\b[,:]?\s*|^(?:compare (?:the )?models)[,:]?\s*/i, 'council'],
];

export function classify(text) {
  const t = text.toLowerCase();
  if (/\b(code|script|function|bug|debug|python|javascript|typescript|c#|sql|api|compile|refactor)\b|برمج|كود|سكربت/.test(t)) return 'code';
  if (/\b(research|latest|news|today'?s|current|search the web|sources|price of|who won)\b|ابحث|اخر اخبار/.test(t)) return 'research';
  if (/\b(translate|translation)\b|ترجم/.test(t)) return 'translation';
  if (/\b(design|ui|ux|logo|brand|palette|layout|interior|facade)\b|صمم|تصميم/.test(t)) return 'design';
  if (/\b(structural|beam|column|slab|concrete|load|revit|autocad|bim|civil)\b|انشائي|خرسان|كمره/.test(t)) return 'engineering';
  if (/\b(write|draft|essay|report|email|letter|article|summari[sz]e)\b|اكتب|تقرير|رساله/.test(t)) return 'writing';
  if (/\b(why|prove|analy[sz]e|compare|strategy|calculate|plan|evaluate|pros and cons)\b|حلل|قارن|احسب/.test(t)) return 'reasoning';
  return 'chat';
}

// ---------------- streaming parser for "@actions" / "@route" + "---" detail split ----------------
export function protocolParser(onSpeak) {
  let head = '', headDone = false, actions = [], route = null, brain = null, spoken = '', detail = '', inDetail = false;

  // Pulls one leading "@actions <json>" or "@route <word>" directive off `head`.
  // Returns: 'more' (need more text), 'done' (directive consumed), 'none' (no directive).
  function takeDirective(final) {
    const m = head.match(/^\s*@(actions|route|brain)\b\s*/i);
    if (!m) return /^\s*@/.test(head) && head.length < 12 && !final ? 'more' : 'none';
    let i = m[0].length;
    if (m[1].toLowerCase() === 'brain') {
      const nl = head.indexOf('\n', i);
      if (nl < 0 && !final) return 'more';
      brain = (nl < 0 ? head.slice(i) : head.slice(i, nl)).trim() || ' ';
      head = nl < 0 ? '' : head.slice(nl + 1); return 'done';
    }
    if (m[1].toLowerCase() === 'route') {
      const w = head.slice(i).match(/^([a-z_-]+)(\s|$)/i);
      if (!w || (!w[2] && !final)) return final ? 'none' : 'more';
      route = w[1].toLowerCase(); head = head.slice(i + w[0].length); return 'done';
    }
    const open = head[i];
    if (open !== '[' && open !== '{') return final || head.length > i ? 'none' : 'more';
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let k = i; k < head.length; k++) {
      const c = head[k];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === '[' || c === '{') depth++; else if (c === ']' || c === '}') { depth--; if (depth === 0) { end = k; break; } }
    }
    if (end < 0) return final ? 'none' : 'more';
    try { const v = JSON.parse(head.slice(i, end + 1)); actions = actions.concat(Array.isArray(v) ? v : [v]); } catch { /* ignore bad json */ }
    head = head.slice(end + 1); return 'done';
  }

  let pending = '';
  // "---" on its own line splits spoken from detail. Small local models sometimes number the
  // parts instead ("1) ... 2) ... 3) ..."): a new line starting "2)" / "3)" counts as the split too.
  const ENUM_RE = /^\s*(?:(?:part\s*)?[123][).:]\s+)/i;
  let numbered = false;   // the answer opened with a "1)" label, so "2)" / "3)" are part labels too
  // "---" on its own line, or glued to the end of a sentence ("today?---") as small models do.
  const DASHES = String.raw`(?:\n[ \t]*---+|(?<=[.!?؟])[ \t]*---+(?=[ \t]*(?:\n|$)))`;
  const sepRe = () => new RegExp(numbered ? String.raw`${DASHES}|\n[ \t]*(?:part\s*)?[23][).:][ \t]` : DASHES, 'i');
  function emit(x) { if (x) { spoken += x; onSpeak(x); } }
  function speak(delta) {
    if (!delta) return;
    if (inDetail) { detail += delta; return; }
    pending += delta;
    const m = pending.match(sepRe());
    if (m) { emit(pending.slice(0, m.index)); detail += pending.slice(m.index + m[0].length); pending = ''; inDetail = true; return; }
    // Hold back a short tail after the last line break: it could still become a separator.
    // Also hold a trailing run of dashes after a sentence end ("today?---").
    const nl = pending.lastIndexOf('\n');
    const dash = pending.match(/[.!?؟][ \t]*-{0,3}$/);
    const keep = Math.max(nl >= 0 && pending.length - nl <= 10 ? pending.length - nl : 0, dash ? dash[0].length : 0);   // "\nPart 2: " is 9
    emit(pending.slice(0, pending.length - keep)); pending = pending.slice(pending.length - keep);
  }

  function drainHead(final) {
    for (;;) {
      const r = takeDirective(final);
      if (r === 'more') return;
      if (r === 'none') {
        if (!final && /^\s*(?:p(?:a(?:r(?:t)?)?)?\s*)?(?:\d[).:]?)?$/i.test(head)) return;   // wait: may be a "1)" label
        headDone = true; numbered = ENUM_RE.test(head);
        const rest = head.replace(ENUM_RE, '').replace(/^\s+/, ''); head = ''; speak(rest); return;
      }
    }
  }

  return {
    push(delta) { if (headDone) speak(delta); else { head += delta; drainHead(false); } },
    result() {
      if (!headDone) drainHead(true);
      if (!inDetail) { emit(pending); pending = ''; }
      return { actions, route, brain: brain && brain.trim(), spoken: spoken.trim(), detail: detail.replace(/^\s*---+\s*/, '').replace(ENUM_RE, '').trim() };
    },
  };
}

// ---------------- council ----------------
async function council({ question, history, settings, onSpeak, onEvent, signal }) {
  const members = COUNCIL.filter(id => available(id, settings) && healthy(id));
  onEvent?.({ type: 'council-start', members: members.map(id => ({ id, label: modelLabel(id) })) });
  const sys = `${PERSONA}\nYou are one member of a council of AI models. Give your best, well-reasoned answer in under 250 words.`;
  const answers = await Promise.all(members.map(async id => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 75000);
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    try {
      const text = await askModel(id, { system: sys, prompt: question, history, settings, signal: ctl.signal });
      onEvent?.({ type: 'council-answer', id, label: modelLabel(id), text });
      return { id, text };
    } catch (e) { onEvent?.({ type: 'council-answer', id, label: modelLabel(id), error: e.message }); return null; }
    finally { clearTimeout(timer); }
  }));
  const got = answers.filter(Boolean);
  if (!got.length) throw new Error('No council member answered');
  const judge = ['claude', 'chatgpt', 'gemini-pro', 'local-smart'].find(id => available(id, settings) && healthy(id));
  const merged = got.map(a => `### ${modelLabel(a.id)}\n${a.text}`).join('\n\n');
  const parser = protocolParser(onSpeak);
  const { id } = await askChain([judge, 'local-smart'], {
    system: `${PERSONA}\nYou are the chair of an AI council. Merge the members' answers into the single best answer. Point out real disagreements briefly. ${SPOKEN_THEN_DETAIL}`,
    prompt: `Question: ${question}\n\nCouncil answers:\n${merged}`, settings, signal, onDelta: d => parser.push(d),
  }, onEvent);
  return { ...parser.result(), model: `council → ${modelLabel(id)}`, members: got.map(a => a.id) };
}

// ---------------- deliverables (written by the teams in teams.mjs) ----------------
const OUT_DIR = join(homedir(), 'Documents', 'LISA');
export function listDeliverables() {
  const files = [];
  const walk = (d, depth) => { try { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory() && depth < 2) walk(p, depth + 1); else if (f.name.endsWith('.md')) files.push(p); } } catch { /* none yet */ } };
  walk(OUT_DIR, 0);
  return files.sort((a, b) => (a.split(/[\/]/).pop() < b.split(/[\/]/).pop() ? 1 : -1)).slice(0, 40);
}

// ---------------- the Brain: analyse, route, execute ----------------
// Decides where a task goes: one expert model (by category), the council, or a specialist team.
const ROUTER_PROMPT = `You route tasks for an AI system. Reply ONLY with JSON:
{"kind":"model|council|team","category":"code|research|reasoning|writing|translation|design|engineering","team":"code|architecture|civil|research|analysis|writing|translation|prompt|printing|automation|social","why":"few words"}
- model: a question or explanation one expert can answer well (most tasks).
- council: an important decision or opinion where several AIs should weigh in (should I, which is better, compare options, pros and cons of a big choice).
- team: a real deliverable that needs several specialists: a full design, report, plan, calculation set, campaign, codebase or document.`;

const TEAM_IDS = ['code', 'architecture', 'civil', 'research', 'analysis', 'writing', 'translation', 'prompt', 'printing', 'automation', 'social'];
export async function brainRoute(task, settings, hint = null) {
  if (hint?.kind) return { ...hint, why: 'requested by the user' };
  let r = null;
  try {
    const out = await ollamaChat({ model: settings.models.fast, system: ROUTER_PROMPT, messages: [{ role: 'user', content: task }], maxTokens: 80, format: 'json', temperature: 0 });
    r = JSON.parse(out);
  } catch { r = null; }
  const words = task.split(/\s+/).length;
  if (!r || !['model', 'council', 'team'].includes(r.kind)) r = { kind: 'model', why: 'heuristic' };
  // The small router decides the KIND of job; reliable keyword rules decide WHERE it goes.
  if (/\b(compare|versus|vs\.?|which (one )?is better|should i|pros and cons|trade-?offs?|worth it)\b|قارن|افضل|احسن/i.test(task) && !/\b(report|document|full|complete)\b/i.test(task)) r.kind = 'council';
  if (r.kind === 'team' && words < 8) r.kind = 'model';
  if (/\b(short|quick|brief|one|simple)\b/i.test(task) && r.kind === 'team' && words < 16) r.kind = 'model';
  if (r.kind === 'team') r.teamId = pickTeam(task) || (TEAM_IDS.includes(r.team) ? r.team : 'analysis');
  const cat = classify(task);
  r.category = cat !== 'chat' ? cat : (SPECIALISTS[r.category] && r.category !== 'chat' ? r.category : 'reasoning');
  return r;
}

// Runs a routed task to completion (teams are run by the caller through runTeam).
export async function runBrain({ task, route, history = [], settings, onEvent, signal }) {
  let spoken = '';
  const collect = d => { spoken += d; };
  if (route.kind === 'council') {
    const r = await council({ question: task, history, settings, onSpeak: collect, onEvent, signal });
    return { ...r, spoken: r.spoken || spoken };
  }
  if (route.kind === 'model' && route.model) {
    const parser = protocolParser(collect);
    const r = await askChain([route.model, 'claude', 'chatgpt', 'gemini-pro', 'local-smart'], { system: `${PERSONA}\n${SPOKEN_THEN_DETAIL}`, prompt: task, history, settings, signal, onDelta: d => parser.push(d), timeoutMs: 300000 }, onEvent);
    return { ...parser.result(), model: modelLabel(r.id) };
  }
  return escalate(route.category || 'reasoning', task, history, settings, collect, onEvent, signal);
}

async function escalate(category, question, history, settings, onSpeak, onEvent, signal) {
  const spec = SPECIALISTS[category] || SPECIALISTS.reasoning;
  const skills = skillText(spec.skills);
  const parser = protocolParser(onSpeak);
  const r = await askChain(spec.chain, {
    system: `${PERSONA}\nYou are LISA's ${spec.label}. ${SPOKEN_THEN_DETAIL}${skills ? '\n\nRelevant skills:\n' + skills : ''}`,
    prompt: question, history, settings, signal, onDelta: d => parser.push(d),
  }, onEvent);
  return { ...parser.result(), model: `${spec.label} · ${modelLabel(r.id)}` };
}
