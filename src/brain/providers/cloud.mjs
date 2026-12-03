// Cloud models through the owner's own accounts:
//   app mode -> the official CLI they are signed in to
//     Gemini  -> Antigravity CLI (agy) persistent stream-json session, or Google's Gemini CLI one-shot
//     Claude  -> Claude Code CLI         persistent stream-json session (first token ~1.3 s)
//     ChatGPT -> Codex CLI (exec --json) one-shot per request (~6 s)
//   key mode -> their own API key through the provider's official SDK (apis.mjs)
// No tools are granted: these sessions only think and write; LISA performs PC actions itself.
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findClis, spawnCli, getKey, hasKey } from './accounts.mjs';
import { apiAsk } from './apis.mjs';

const scratch = () => { const root = join(tmpdir(), 'lisa-cloud'); mkdirSync(root, { recursive: true }); return mkdtempSync(join(root, 's-')); };

// ---------- persistent stream-json session (agy + claude) ----------
class StreamSession {
  constructor(kind, exe, model) { Object.assign(this, { kind, exe, model, proc: null, buf: '', cur: null, turns: 0, chain: Promise.resolve(), queued: 0 }); }

  args() {
    if (this.kind === 'gemini') {
      // Read-only web research is allowed (search + read pages); everything that touches the PC is denied.
      const settings = JSON.stringify({ toolPermission: 'request-review', allowNonWorkspaceAccess: false, useG1Credits: false,
        permissions: { deny: ['command(*)', 'run_command(*)', 'unsandboxed(*)', 'write_file(*)', 'write_to_file(*)', 'replace_file_content(*)', 'multi_replace_file_content(*)', 'mcp(*)', 'browser_subagent(*)', 'invoke_subagent(*)', 'read_file(*)', 'view_file(*)', 'open_browser_url(*)', 'execute_url(*)'],
          allow: ['search_web(*)', 'read_url(*)', 'read_url_content(*)'] } });
      return ['--print=', '--input-format', 'stream-json', '--output-format', 'stream-json', '--sandbox', '--disable-slash-commands', `--model=${this.model}`, `--settings=${settings}`];
    }
    return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', this.model, '--no-session-persistence', '--strict-mcp-config',
      // Web search + fetch only (read-only); no file, shell or edit tools.
      '--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch', 'WebFetch'];
  }

  start() {
    const p = spawnCli(this.exe, this.args(), { cwd: scratch(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => this.onData(d));
    p.stderr.on('data', () => {});
    p.stdin.on('error', () => this.fail(new Error(`${this.kind} session closed`)));
    p.on('exit', () => { if (this.proc === p) { this.proc = null; this.fail(new Error(`${this.kind} session exited`)); } });
    this.proc = p; this.turns = 0; this.buf = '';
  }

  fail(err) { const c = this.cur; this.cur = null; if (c) { clearTimeout(c.timer); c.reject(err); } }

  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line || !this.cur) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      const c = this.cur;
      let delta = '';
      if (this.kind === 'gemini' && ev.event === 'step_update' && ev.step_update?.step_type === 'agent_response') delta = ev.step_update.text_delta || '';
      if (this.kind === 'claude' && ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') delta = ev.event.delta.text || '';
      if (delta) { c.text += delta; c.onDelta?.(delta); }
      const done = this.kind === 'gemini' ? ev.event === 'result' : ev.type === 'result';
      if (done) {
        this.cur = null; clearTimeout(c.timer);
        const err = this.kind === 'gemini' ? (ev.result?.status === 'ERROR' && (ev.result.error || 'gemini error')) : (ev.is_error && (ev.result || 'claude error'));
        const final = this.kind === 'gemini' ? (ev.result?.response || c.text) : (typeof ev.result === 'string' ? ev.result : c.text);
        if (err) c.reject(new Error(String(err))); else c.resolve(String(final || c.text).trim());
      }
    }
  }

  ask(prompt, { onDelta, signal, timeoutMs = 180000, images = [] } = {}) {
    this.queued++;
    const job = this.chain.then(() => new Promise((resolve, reject) => {
      if (this.turns >= 12 && this.proc) { try { this.proc.kill(); } catch { /* */ } this.proc = null; }
      if (!this.proc) this.start();
      this.cur = { resolve, reject, onDelta, text: '', timer: setTimeout(() => { try { this.proc?.kill(); } catch { /* */ } this.proc = null; reject(new Error(`${this.kind} timeout`)); }, timeoutMs) };
      if (signal) signal.addEventListener('abort', () => { if (this.cur) { try { this.proc?.kill(); } catch { /* */ } this.proc = null; this.fail(new Error('cancelled')); } }, { once: true });
      const fresh = `[Independent request — ignore earlier messages in this session]\n${prompt}`;
      const msg = this.kind === 'gemini'
        ? { event: 'user', message: { role: 'user', content: fresh } }
        : { type: 'user', message: { role: 'user', content: images.length ? [
          ...images.map(f => ({ type: 'image', source: { type: 'base64', media_type: f.endsWith('.jpg') ? 'image/jpeg' : 'image/png', data: readFileSync(f).toString('base64') } })),
          { type: 'text', text: fresh }] : fresh } };
      this.proc.stdin.write(JSON.stringify(msg) + '\n');
      this.turns++;
    }));
    this.chain = job.catch(() => {});
    job.then(() => { this.queued--; }, () => { this.queued--; });
    return job;
  }

  stop() { try { this.proc?.kill(); } catch { /* */ } this.proc = null; }
}

// ---------- Codex (ChatGPT) one-shot ----------
function codexAsk(exe, model, prompt, { onDelta, signal, timeoutMs = 120000, images = [] } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnCli(exe, ['--search', 'exec', '--skip-git-repo-check', '--ephemeral', '--json', '-m', model, '-s', 'read-only', ...images.flatMap(f => ['-i', f]), '-'], { cwd: scratch(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '', text = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('chatgpt timeout')); }, timeoutMs);
    signal?.addEventListener('abort', () => { p.kill(); reject(new Error('cancelled')); }, { once: true });
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try {
          const ev = JSON.parse(line);
          // Codex may send progress messages ("I'll check...") before the answer: keep only the last one.
          if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') text = ev.item.text;
          if (ev.type === 'turn.failed') err = ev.error?.message || 'chatgpt failed';
        } catch { /* log line */ }
      }
    });
    p.on('exit', () => { clearTimeout(timer); if (text) { onDelta?.(text); resolve(text.trim()); } else reject(new Error(err || 'chatgpt returned nothing')); });
    p.stdin.end(prompt);
  });
}

// ---------- Gemini CLI (Google) one-shot ----------
function geminiCliAsk(exe, model, prompt, { onDelta, signal, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnCli(exe, ['-m', model, '--output-format', 'json', '-p', 'Answer the request above.'], { cwd: scratch(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('gemini timeout')); }, timeoutMs);
    signal?.addEventListener('abort', () => { p.kill(); reject(new Error('cancelled')); }, { once: true });
    p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { out += d; });
    p.on('exit', () => {
      clearTimeout(timer);
      let text = ''; try { text = JSON.parse(out.slice(out.indexOf('{'))).response || ''; } catch { text = out; }
      if (text.trim()) { onDelta?.(text); resolve(text.trim()); } else reject(new Error('gemini returned nothing'));
    });
    p.stdin.end(prompt);
  });
}

// ---------- public provider table ----------
let clis = findClis();
let modeOf = () => 'auto';            // provider -> 'auto' | 'app' | 'key' | 'off'
let signedOut = new Set();            // apps found but not signed in (from the last account check)
const sessions = {};
const appExe = provider => (provider === 'gemini' ? clis.agy || clis.geminiCli : clis[provider]) || '';

export function configureCloud({ mode, overrides } = {}) {
  if (mode) modeOf = mode;
  if (overrides) { const old = JSON.stringify(clis); clis = findClis(overrides); if (JSON.stringify(clis) !== old) stopCloud(); }
}
export function noteSignedOut(ids) { signedOut = new Set(ids); }
export const cliPaths = () => clis;

// Which way this provider is reached right now: 'app', 'key' or null.
export function routeOf(provider) {
  const mode = modeOf(provider), app = Boolean(appExe(provider)), key = hasKey(provider);
  if (mode === 'off') return null;
  if (mode === 'app') return app ? 'app' : null;
  if (mode === 'key') return key ? 'key' : null;
  if (app && !signedOut.has(provider)) return 'app';
  return key ? 'key' : app ? 'app' : null;
}

// Up to 2 warm sessions per model so agents on the same model can work in parallel.
function session(kind, model) {
  const key = kind + ':' + model;
  const pool = sessions[key] || (sessions[key] = [new StreamSession(kind, appExe(kind), model)]);
  let best = pool.reduce((a, b) => (b.queued < a.queued ? b : a));
  if (best.queued > 0 && pool.length < 2) { best = new StreamSession(kind, appExe(kind), model); pool.push(best); }
  return best;
}

// model = the app's model name; api = { model, effort } for the owner's own API key.
export const CLOUD_MODELS = {
  'gemini-flash': { provider: 'gemini', label: 'Gemini Flash', model: 'gemini-3.8-flash-low', cliModel: 'gemini-flash-latest', api: { model: 'gemini-flash-latest' }, web: true },
  'gemini-pro': { provider: 'gemini', label: 'Gemini Pro', model: 'gemini-3.8-flash-high', cliModel: 'gemini-pro-latest', api: { model: 'gemini-pro-latest' }, web: true },
  'claude-fast': { provider: 'claude', label: 'Claude Haiku', model: 'haiku', api: { model: 'claude-haiku-5-5' } },
  'claude': { provider: 'claude', label: 'Claude Sonnet', model: 'sonnet', api: { model: 'claude-opus-5-5', effort: 'medium' } },
  'chatgpt': { provider: 'chatgpt', label: 'ChatGPT', model: 'gpt-6-luna', api: { model: 'gpt-6-luna' } },
};

export function cloudAvailable(id) {
  const m = CLOUD_MODELS[id];
  return Boolean(m && routeOf(m.provider));
}

export function cloudAsk(id, prompt, opts = {}) {
  const m = CLOUD_MODELS[id];
  const via = m && routeOf(m.provider);
  if (!via) return Promise.reject(new Error(id + ' is not linked'));
  if (via === 'key') return apiAsk(m.provider, getKey(m.provider), m.api, prompt, opts);
  if (m.provider === 'chatgpt') return codexAsk(clis.chatgpt, m.model, prompt, opts);
  if (m.provider === 'gemini' && !clis.agy) return geminiCliAsk(clis.geminiCli, m.cliModel, prompt, opts);
  return session(m.provider, m.model).ask(prompt, opts);
}

export function warmCloud(ids) {
  for (const id of ids) {
    const m = CLOUD_MODELS[id];
    if (m && routeOf(m.provider) === 'app' && m.provider !== 'chatgpt' && (m.provider !== 'gemini' || clis.agy)) cloudAsk(id, 'Reply with one word: ready').catch(() => {});
  }
}

export function stopCloud() { for (const k of Object.keys(sessions)) { for (const x of sessions[k]) x.stop(); delete sessions[k]; } }
