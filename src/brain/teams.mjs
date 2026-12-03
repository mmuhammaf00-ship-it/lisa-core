// LISA team engine. A team works like a real studio:
//   1. PLAN    — the lead turns the request into a goal, acceptance criteria and assignments
//   2. WORK    — the assigned specialists work in parallel, each on its own best model
//   3. REVIEW  — a reviewer on a DIFFERENT model checks the drafts against the criteria
//   4. FINAL   — the lead merges the drafts and fixes every review issue
// Deliverables are saved to Documents\LISA\<team>\, and each team keeps a short memory of past jobs.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { TEAMS, TEAM_ROUTES } from './teams-data.mjs';
import { askChain, available, modelLabel } from './brain.mjs';

const DATA = process.env.LISA_DATA_DIR || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'LISA');
const OUT = join(homedir(), 'Documents', 'LISA');
const MODEL_ORDER = ['claude', 'chatgpt', 'gemini-pro', 'gemini-flash', 'local-smart', 'local-fast'];

export function listTeams(settings) {
  return TEAMS.map(t => ({
    id: t.id, en: t.en, ar: t.ar, color: t.color, skills: t.skills,
    agents: t.agents.map(a => ({ id: a.id, en: a.en, ar: a.ar, role: a.role, specialty: a.specialty, model: a.model, modelLabel: modelLabel(a.model), available: available(a.model, settings) })),
  }));
}

const norm = s => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');

// "ask the architecture team to ...", "civil team: ...", or keyword routing.
export function pickTeam(text) {
  const t = norm(text);
  for (const team of TEAMS) {
    const names = [team.id, team.en.toLowerCase(), norm(team.ar), team.en.split(' ')[0].toLowerCase()];
    if (names.some(n => n.length > 2 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b.{0,6}(team|فريق)|(team|فريق).{0,6}\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t))) return team.id;
  }
  for (const [id, re] of TEAM_ROUTES) if (re.test(t)) return id;
  return null;
}

// Explicit team request in speech/text → { teamId, task } or null
export function parseTeamRequest(text) {
  const m = String(text).match(/^\s*(?:hey\s+)?(?:lisa[,\s]+)?(?:ask|have|get|let|tell)\s+(?:the\s+)?(.{2,40}?)\s+team\s+(?:to\s+)?(.+)$/i)
    || String(text).match(/^\s*(?:team|agents?|فريق)\s*[:,]\s*(.+)$/i);
  if (!m) return null;
  if (m.length === 2) return { teamId: pickTeam(m[1]) || 'analysis', task: m[1].trim() };
  const teamId = pickTeam(m[1] + ' team') || pickTeam(m[2]) || 'analysis';
  return { teamId, task: m[2].trim() };
}

// ---------- memory ----------
function memFile(id) { mkdirSync(join(DATA, 'teams'), { recursive: true }); return join(DATA, 'teams', `${id}.json`); }
function readMemory(id) { try { return JSON.parse(readFileSync(memFile(id), 'utf8')); } catch { return []; } }
function addMemory(id, entry) { const m = readMemory(id); m.push(entry); writeFileSync(memFile(id), JSON.stringify(m.slice(-12), null, 1), 'utf8'); }

// ---------- skills ----------
let pluginSkillDirs = null;
function skillFile(name) {
  if (!name.includes(':')) return join(homedir(), '.claude', 'skills', name, 'SKILL.md');
  // Plugin skills (engineering:code-review, data:statistical-analysis ...) live under ~/.claude/plugins.
  if (!pluginSkillDirs) {
    pluginSkillDirs = {};
    const walk = (dir, depth) => {
      let es; try { es = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        if (!e.isDirectory()) continue;
        const p = join(dir, e.name);
        if (e.name === 'skills') {
          const plugin = dir.split(/[\\/]/).pop();
          for (const k of (() => { try { return readdirSync(p, { withFileTypes: true }); } catch { return []; } })()) {
            if (k.isDirectory() && existsSync(join(p, k.name, 'SKILL.md'))) pluginSkillDirs[plugin + ':' + k.name] ??= join(p, k.name, 'SKILL.md');
          }
        } else if (depth < 4) walk(p, depth + 1);
      }
    };
    walk(join(homedir(), '.claude', 'plugins'), 0);
  }
  return pluginSkillDirs[name] || '';
}

function skillText(names, task, max = 3) {
  const words = norm(task).match(/[a-z]{4,}/g) || [];
  return names.map(n => {
    const f = skillFile(n);
    if (!f || !existsSync(f)) return null;
    const txt = readFileSync(f, 'utf8');
    const head = txt.slice(0, 900).toLowerCase();
    return { n, txt, score: words.filter(w => head.includes(w)).length };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, max)
    .map(s => `### Skill: ${s.n}\n${s.txt.replace(/^---[\s\S]*?---\s*/, '').slice(0, 2200)}`).join('\n\n');
}

function chainFor(model, settings) {
  const order = [model, ...MODEL_ORDER.filter(m => m !== model)];
  return order.filter(m => available(m, settings));
}

function firstJson(text) {
  const s = String(text || ''); const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

// Code blocks become real files next to the report (index.html, script.py, ...), ready to open/run.
const EXT = { html: 'html', css: 'css', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', csharp: 'cs', cs: 'cs', 'c#': 'cs', sql: 'sql', powershell: 'ps1', ps1: 'ps1', bash: 'sh', json: 'json', gcode: 'gcode', xml: 'xml', yaml: 'yaml' };
function saveCodeBlocks(markdown, dir) {
  const out = [], used = new Set();
  const re = /```([\w#+-]*)[^\n]*\n([\s\S]*?)```/g;
  let m, n = 0;
  while ((m = re.exec(markdown))) {
    const lang = (m[1] || '').toLowerCase(), ext = EXT[lang];
    const code = m[2];
    if (!ext || code.split('\n').length < 8) continue;          // skip snippets and unknown languages
    const named = code.match(/^\s*(?:\/\/|#|<!--|--)\s*(?:file(?:name)?:)?\s*([\w.-]+\.[a-z0-9]{1,5})/i);
    let name = named ? named[1] : (ext === 'html' && !used.has('index.html') ? 'index.html' : `part-${++n}.${ext}`);
    while (used.has(name)) name = name.replace(/(\.[a-z0-9]+)$/i, `-${++n}$1`);
    used.add(name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), code, 'utf8');
    out.push(join(dir, name));
  }
  return out;
}

const slug = s => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

// ---------- rules every agent follows (from the agent exam: invented facts, padding and wrong sums cost the most) ----------
const QUALITY_RULES = () => `QUALITY RULES (strict)
1. Never invent facts, prices, statistics, product features, version numbers, dates, names or links. If you are not sure, say so in one line and say how to verify it. Only cite links you actually opened.
2. Do exactly what was asked, completely. If the task is fully specified (code, tests, a calculation, a schema, a translation, a plan), DO it — never refuse or ask for more data; state any assumption in one line and continue. Where real data is missing, use typical industry ranges clearly labelled "typical", never invented exact figures. No unrequested extras, no filler, no generic advice.
3. Check every number before you write it: recompute the arithmetic, keep units consistent, state assumptions in one short list.
4. Geometry must add up: room areas sum to the stated floor area, the footprint fits the plot after setbacks, dimensions match areas.
5. Finish completely and stay concise — a short complete answer beats a long one that stops mid-sentence.
6. Today's date is ${new Date().toISOString().slice(0, 10)}. Your training data may be older than today: for anything recent (versions, prices, releases) use web results, and never call a current release "future".`;

// ---------- self-check: a checker on ANOTHER AI family recomputes the draft, the author fixes it ----------
// From the agent exam: single drafts lost most points on wrong sums, gross/net mix-ups, area totals that
// don't add up and buggy scripts. A second family catches those far better than the same model re-reading.
const CHECKED_TEAMS = new Set(['civil', 'architecture', 'automation', 'code', 'printing', 'analysis']);
const NUMERIC = /\d+(?:[.,]\d+)?\s?(?:m²|m2|m³|m3|kN|kPa|MPa|mm|cm|kg|ton|%|°C|USD|IQD)|```/;
export function needsCheck(teamId, text) { return CHECKED_TEAMS.has(teamId) || NUMERIC.test(String(text || '')); }

function checkerChain(usedModel, settings) {
  const order = /claude/.test(String(usedModel)) ? ['chatgpt', 'claude', 'gemini-pro'] : ['claude', 'chatgpt', 'gemini-pro'];
  return order.filter(m => available(m, settings));
}

export async function verifyAndFix({ team, agent, system, task, draft, usedModel, settings, signal, onStage }) {
  if (!needsCheck(team.id, draft)) return { text: draft, checked: false, issues: 0 };
  onStage?.('check');
  let issues = [];
  try {
    const chk = await askChain(checkerChain(usedModel, settings), {
      system: `You are an exacting senior checker for LISA's ${team.en} team. You sign off on work only when it is right. Today's date is ${new Date().toISOString().slice(0, 10)}.`,
      prompt: `TASK GIVEN TO THE SPECIALIST:
"""${task}"""

THEIR DRAFT:
"""${String(draft).slice(0, 24000)}"""

Check it like you will be held responsible for it:
- recompute every calculation step and unit; check that areas, quantities and totals add up and fit the stated limits (plot, setbacks, floor area)
- check engineering logic: load factors, gross vs net bearing, missing code checks, wrong formulas
- run any code or script in your head: bugs, unsafe file operations, wrong success checks, unhandled edge cases
- check every part of the task is answered
Report ONLY real, concrete errors, each with the corrected value or the exact fix. Do not report style preferences.
Reply ONLY as JSON: {"issues":[{"where":"...","problem":"...","fix":"..."}]} (an empty list if it is correct).`,
      settings, signal, timeoutMs: 240000,
    });
    issues = (firstJson(chk.text)?.issues || []).filter(x => x && (x.problem || x.fix)).slice(0, 12);
  } catch { return { text: draft, checked: false, issues: 0 }; }
  if (!issues.length) return { text: draft, checked: true, issues: 0 };
  onStage?.('fix');
  try {
    const fixed = await askChain(chainFor(agent.model, settings), {
      system,
      prompt: `${task}

YOUR PREVIOUS DRAFT:
"""${String(draft).slice(0, 24000)}"""

An independent checker found these problems:
${issues.map((x, i) => `${i + 1}. ${x.where ? x.where + ': ' : ''}${x.problem || ''}${x.fix ? ' -> ' + x.fix : ''}`).join('\n')}

Verify each point yourself (if a point is wrong, keep your correct version). Then output the corrected, COMPLETE answer only — same format, no mention of the review.`,
      settings, signal, timeoutMs: 300000,
    });
    return { text: fixed.text, checked: true, issues: issues.length, id: fixed.id };
  } catch { return { text: draft, checked: true, issues: issues.length }; }
}

// ---------- one agent alone ----------
export function agentSystem(teamId, agentId, task) {
  const team = TEAMS.find(t => t.id === teamId);
  const agent = team?.agents.find(a => a.id === agentId);
  if (!agent) throw new Error('unknown agent ' + agentId);
  const skills = skillText(team.skills, task);
  const system = `You are ${agent.en} (${agent.specialty}) in LISA's ${team.en} team.
${agent.brief}
The client is an architect/engineer based in Iraq. Answer in the language of the request (Arabic or English).
Write maths as plain text with units (e.g. Mu = wu·L²/8 = 176.2 kN·m) — never LaTeX. Use markdown tables for numbers. No preamble like "I'll check" — start with the content.
${QUALITY_RULES()}

TEAM PLAYBOOK
${team.playbook}${skills ? `\n\nSKILLS YOU CAN APPLY\n${skills}` : ''}`;
  return { team, agent, system };
}

export async function askAgent({ teamId, agentId, task, settings, signal, timeoutMs = 300000, check = true }) {
  const { team, agent, system } = agentSystem(teamId, agentId, task);
  const r = await askChain(chainFor(agent.model, settings), { system, prompt: task, settings, signal, timeoutMs });
  if (!check) return r;
  const v = await verifyAndFix({ team, agent, system, task, draft: r.text, usedModel: r.id, settings, signal });
  return { id: r.id, text: v.text, checked: v.checked, issues: v.issues };
}

export const skillsAvailable = names => names.map(n => ({ name: n, found: Boolean(skillFile(n) && existsSync(skillFile(n))) }));

// ---------- the pipeline ----------
export async function runTeam({ teamId, task, settings, onEvent, signal, history = [] }) {
  const team = TEAMS.find(t => t.id === teamId) || TEAMS.find(t => t.id === 'analysis');
  const lead = team.agents.find(a => a.role === 'lead');
  const specialists = team.agents.filter(a => a.role !== 'lead');
  const t0 = Date.now();
  const emit = e => onEvent?.({ team: team.id, teamName: team.en, ...e });
  const memory = readMemory(team.id).slice(-4).map(m => `- ${m.date}: ${m.task.slice(0, 120)} → ${m.summary.slice(0, 200)}`).join('\n');
  const skills = skillText(team.skills, task);
  const context = history.length ? `\nRecent conversation with the user:\n${history.slice(-6).map(m => `${m.role}: ${m.content}`).join('\n')}\n` : '';
  const header = (agent) => `You are ${agent.en} (${agent.specialty}) in LISA's ${team.en} team.
${agent.brief}
The client is an architect/engineer based in Iraq. Answer in the language of the request (Arabic or English).
Write maths as plain text with units (e.g. Mu = wu·L²/8 = 176.2 kN·m) — never LaTeX. Use markdown tables for numbers. No preamble like "I'll check" — start with the content.
${QUALITY_RULES()}

TEAM PLAYBOOK
${team.playbook}${skills ? `\n\nSKILLS YOU CAN APPLY\n${skills}` : ''}${memory ? `\n\nTEAM MEMORY (earlier jobs)\n${memory}` : ''}`;
  const used = [];
  const ask = async (agent, prompt, stage, extra = {}) => {
    emit({ type: 'team-agent', stage, agent: agent.en, agentId: agent.id, state: 'working' });
    const r = await askChain(chainFor(extra.model || agent.model, settings), { system: header(agent), prompt, settings, signal, onDelta: extra.onDelta, timeoutMs: 420000 },
      ev => { if (ev.type === 'model-failed') emit({ type: 'team-agent', stage, agent: agent.en, agentId: agent.id, state: 'working', model: `${modelLabel(ev.id)} failed → next` }); });
    used.push({ agent: agent.en, stage, model: modelLabel(r.id) });
    emit({ type: 'team-agent', stage, agent: agent.en, agentId: agent.id, state: 'done', model: modelLabel(r.id) });
    return r;
  };

  emit({ type: 'team-start', task, agents: team.agents.map(a => ({ id: a.id, en: a.en, model: modelLabel(a.model) })) });

  // 1. PLAN
  emit({ type: 'team-stage', stage: 'plan' });
  const planR = await ask(lead, `${context}
Client request:
"""${task}"""

Plan the job for your team. Return ONLY JSON:
{"goal":"one sentence","deliverable":"what the final document contains","acceptance":["3-6 concrete checks the result must pass"],
 "assignments":[{"agent":"<one of: ${specialists.map(s => s.id).join(', ')}>","task":"precise sub-task with expected output"}]}
Use your specialists: assign every specialist whose expertise covers part of this request (each gets a distinct, non-overlapping sub-task). Only a one-line question may need none.`, 'plan');
  const plan = firstJson(planR.text) || {};
  const acceptance = Array.isArray(plan.acceptance) && plan.acceptance.length ? plan.acceptance : ['Complete, correct and directly usable by the client'];
  let assignments = (Array.isArray(plan.assignments) ? plan.assignments : []).filter(a => specialists.some(s => s.id === a.agent));
  // A real job always uses the team: if the lead skipped everyone, give each specialist its own angle.
  if (!assignments.length && task.split(/\s+/).length > 12) {
    assignments = specialists.map(s => ({ agent: s.id, task: `Cover the ${s.specialty} part of the request in full detail.` }));
  }
  emit({ type: 'team-plan', goal: plan.goal || task, acceptance, assignments });

  // 2. WORK (parallel)
  emit({ type: 'team-stage', stage: 'work' });
  const drafts = await Promise.all(assignments.map(async a => {
    const agent = specialists.find(s => s.id === a.agent);
    try {
      const r = await ask(agent, `Overall goal: ${plan.goal || task}
Full client request: """${task}"""
YOUR sub-task: ${a.task}
Acceptance criteria for the final deliverable:
${acceptance.map(c => `- ${c}`).join('\n')}

Produce your section in markdown, at most ~700 words: dense, specific (real numbers, units, names, steps, code), no repetition, no preamble.`, 'work');
      const v = await verifyAndFix({ team, agent, system: header(agent), task: `${a.task}\n(Part of: ${task})`, draft: r.text, usedModel: r.id, settings, signal,
        onStage: st => emit({ type: 'team-agent', stage: 'work', agent: agent.en, agentId: agent.id, state: 'working', model: st === 'check' ? 'self-check (other AI)' : 'fixing checked errors' }) });
      if (v.issues) emit({ type: 'team-agent', stage: 'work', agent: agent.en, agentId: agent.id, state: 'done', model: `fixed ${v.issues} checked issue${v.issues > 1 ? 's' : ''}` });
      return { agent: agent.en, text: v.text };
    } catch (e) { emit({ type: 'team-agent', stage: 'work', agent: agent.en, agentId: agent.id, state: 'failed', error: e.message }); return null; }
  }));
  const got = drafts.filter(Boolean);
  const draftBlock = got.map(d => `## Draft from ${d.agent}\n${d.text}`).join('\n\n');

  // 3. LEAD DRAFT (integration) — streamed so the user sees progress
  emit({ type: 'team-stage', stage: 'draft' });
  const draftR = await ask(lead, `Client request: """${task}"""
Goal: ${plan.goal || task}
Deliverable: ${plan.deliverable || 'a complete professional answer'}
Acceptance criteria:
${acceptance.map(c => `- ${c}`).join('\n')}
${got.length ? `\nYour specialists' drafts:\n${draftBlock}\n` : ''}
Write the complete deliverable in markdown, integrating the drafts into one coherent document (no duplicated content, consistent numbers).`, 'draft');

  // 4. REVIEW on a different model
  emit({ type: 'team-stage', stage: 'review' });
  const leadModel = draftR && used.at(-1)?.model;
  const reviewerModel = ['chatgpt', 'claude', 'gemini-pro', 'local-smart'].find(m => available(m, settings) && modelLabel(m) !== leadModel) || lead.model;
  const reviewer = { id: `${team.id}-review`, en: 'Reviewer', specialty: 'Independent quality review', brief: 'A senior reviewer from another studio. Find real problems only: wrong numbers or units, unsafe or non-compliant advice, missing requirements, bugs, contradictions, vague parts. Be concrete and brief.' };
  const reviewR = await ask(reviewer, `Client request: """${task}"""
Acceptance criteria:
${acceptance.map(c => `- ${c}`).join('\n')}

Deliverable to review:
"""${draftR.text}"""

Return ONLY JSON: {"score": 0-10, "issues": ["concrete problem + exact fix", ...]} (empty issues if it is excellent).`, 'review', { model: reviewerModel });
  const review = firstJson(reviewR.text) || { score: null, issues: [] };
  const issues = (review.issues || []).filter(Boolean).slice(0, 12);
  emit({ type: 'team-review', score: review.score, issues });

  // 5. FINAL — fix every issue (skipped when the review found nothing)
  let finalText = draftR.text;
  if (issues.length) {
    emit({ type: 'team-stage', stage: 'final' });
    const finalR = await ask(lead, `Here is your deliverable and an independent review. Produce the corrected FINAL deliverable in full (markdown), fixing every valid issue. Where an issue is about facts, versions, dates, prices or links and you have web search, check the real source before fixing it; remove anything you cannot verify. Do not mention the review.

Deliverable:
"""${draftR.text}"""

Review issues:
${issues.map((x, i) => `${i + 1}. ${x}`).join('\n')}`, 'final');
    finalText = finalR.text;
  }

  // 6. Spoken summary (fast model) + save
  let summary = '';
  try {
    const sumChain = ['gemini-flash', 'claude-fast', 'local-fast'].filter(m => available(m, settings));
    summary = (await askChain(sumChain, { system: 'You announce finished work out loud. Write exactly 2 short natural sentences (no markdown, no numbers lists) stating the key result, in the same language as the document.', prompt: `Document:
${finalText.slice(0, 6000)}`, settings, signal }, null)).text.trim();
    summary = summary.split(/(?<=[.!?؟])\s+/).filter(x => !/^i('|’)ll\b/i.test(x)).slice(0, 2).join(' ');
  } catch { summary = `The ${team.en} team finished the work.`; }

  const dir = join(OUT, team.en);
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = join(dir, `${stamp} ${slug(plan.goal || task)}.md`);
  const credits = used.map(u => `${u.agent} (${u.stage}) — ${u.model}`).join('\n- ');
  writeFileSync(file, `# ${plan.goal || task}\n\n${finalText}\n\n---\n_LISA ${team.en} team · ${new Date().toLocaleString('en-GB')}_\n\n<details><summary>How this was made</summary>\n\n- ${credits}\n\nReview score: ${review.score ?? '—'}/10\n\n${issues.length ? 'Issues fixed:\n' + issues.map(i => `- ${i}`).join('\n') : 'No issues found.'}\n</details>\n`, 'utf8');
  addMemory(team.id, { date: new Date().toISOString().slice(0, 10), task, summary, file });
  const codeFiles = saveCodeBlocks(finalText, file.replace(/\.md$/, ' - files'));

  const result = { team: team.en, teamId: team.id, file, codeFiles, summary, text: finalText, score: review.score, issues, used, ms: Date.now() - t0 };
  emit({ type: 'team-done', ...result, text: undefined });
  return result;
}
