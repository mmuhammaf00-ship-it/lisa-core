import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Load the private protocol parser from brain.mjs without starting any model.
const code = readFileSync(new URL('../src/brain/brain.mjs', import.meta.url), 'utf8');
const fn = code.slice(code.indexOf('function protocolParser'), code.indexOf('// ---------------- council'));
const protocolParser = new Function(fn + '; return protocolParser;')();

function run(text, chunk = 3) {
  let said = '';
  const p = protocolParser(d => { said += d; });
  for (let i = 0; i < text.length; i += chunk) p.push(text.slice(i, i + chunk));
  const r = p.result();   // result() releases any held-back tail, so read `said` after it
  return { said, ...r };
}

test('parses actions without brackets on the same line as speech', () => {
  const r = run('@actions {"type":"screen_capture"} The current time is shown.');
  assert.deepEqual(r.actions, [{ type: 'screen_capture' }]);
  assert.equal(r.said.trim(), 'The current time is shown.');
});

test('parses action arrays on their own line', () => {
  const r = run('@actions [{"type":"open_app","app":"chrome"}]\nOpening Chrome now.');
  assert.equal(r.actions[0].app, 'chrome');
  assert.equal(r.said.trim(), 'Opening Chrome now.');
});

test('parses routes, also at end of stream', () => {
  assert.equal(run('@route code\nLet me hand this to the coder.').route, 'code');
  assert.equal(run('@route research').route, 'research');
});

test('splits spoken summary from screen detail', () => {
  const r = run('Short answer.\n---\nLong detail here');
  assert.equal(r.said.trim(), 'Short answer.');
  assert.equal(r.detail, 'Long detail here');
});

test('handles braces inside JSON strings', () => {
  const r = run('@actions [{"type":"show","title":"a {b}","text":"x ] y"}] Done.');
  assert.equal(r.actions[0].text, 'x ] y');
  assert.equal(r.said.trim(), 'Done.');
});

test('LISA hands work to the Brain with @brain and keeps her spoken sentence', () => {
  const r = run('@brain Compare steel and concrete frames for a 2-storey villa in Baghdad\nSending that to the Brain now.');
  assert.equal(r.brain, 'Compare steel and concrete frames for a 2-storey villa in Baghdad');
  assert.equal(r.said.trim(), 'Sending that to the Brain now.');
});

test('@brain at end of stream without newline still hands off', () => {
  assert.equal(run('@brain write a structural report').brain, 'write a structural report');
});

test('small models that number the parts: labels are dropped, "2)" splits spoken from detail', () => {
  for (const chunk of [1, 3, 50]) {
    const r = run('1) Hello! How can I help today?\n2) Hello! I can help with architecture.', chunk);
    assert.equal(r.said.trim(), 'Hello! How can I help today?');
    assert.equal(r.detail, 'Hello! I can help with architecture.');
    const p = run('Part 1: Sure thing.\nPart 2: ---\nPart 3: the details', chunk);
    assert.equal(p.said.trim(), 'Sure thing.');
    assert.equal(p.detail, 'the details');
  }
});

test('a real numbered list is not mistaken for part labels', () => {
  const r = run('Steps:\n1) first\n2) second', 2);
  assert.equal(r.said.trim(), 'Steps:\n1) first\n2) second');
  assert.equal(r.detail, '');
  assert.equal(run('12 floors is the limit.', 1).said.trim(), '12 floors is the limit.');
});

test('"---" glued to the end of a sentence still splits; dashes inside words do not', () => {
  for (const chunk of [1, 2, 4, 40]) {
    const r = run('Hi there! How can I assist you today?---\nAs an architect, ask me anything.', chunk);
    assert.equal(r.said.trim(), 'Hi there! How can I assist you today?');
    assert.equal(r.detail, 'As an architect, ask me anything.');
  }
  assert.equal(run('A well---known fact.', 1).said.trim(), 'A well---known fact.');
});
