import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEAMS, TEAM_ROUTES } from '../src/brain/teams-data.mjs';
import { parseTeamRequest, pickTeam } from '../src/brain/teams.mjs';

const MODELS = new Set(['claude', 'claude-fast', 'chatgpt', 'gemini-pro', 'gemini-flash', 'local-smart', 'local-fast']);

test('same 11 teams and 36 agents as Raven Core', () => {
  assert.equal(TEAMS.length, 11);
  assert.equal(TEAMS.reduce((n, t) => n + t.agents.length, 0), 36);
  assert.deepEqual(TEAMS.map(t => t.id), ['code', 'architecture', 'civil', 'research', 'analysis', 'writing', 'translation', 'prompt', 'printing', 'automation', 'social']);
});

test('every team has exactly one lead, a playbook, and agents with briefs and valid models', () => {
  for (const t of TEAMS) {
    assert.equal(t.agents.filter(a => a.role === 'lead').length, 1, t.id);
    assert.ok(t.playbook.length > 150, t.id + ' playbook');
    for (const a of t.agents) {
      assert.ok(a.brief && a.brief.length > 60, a.id + ' brief');
      assert.ok(MODELS.has(a.model), a.id + ' model ' + a.model);
    }
  }
});

test('teams mix several AI families (not one model for everything)', () => {
  const families = new Set(TEAMS.flatMap(t => t.agents.map(a => a.model.split('-')[0])));
  assert.ok(['claude', 'chatgpt', 'gemini'].every(f => families.has(f)));
});

test('explicit team requests are understood', () => {
  assert.deepEqual(parseTeamRequest('ask the civil team to size a beam'), { teamId: 'civil', task: 'size a beam' });
  assert.equal(parseTeamRequest('Lisa, have the architecture team design a courtyard house').teamId, 'architecture');
  assert.equal(parseTeamRequest('team: write an instagram plan for my studio').teamId, 'social');
  assert.equal(parseTeamRequest('get the 3D printing team to tune PETG settings').teamId, 'printing');
  assert.equal(parseTeamRequest('what time is it'), null);
});

test('keyword routing picks sensible teams', () => {
  assert.equal(pickTeam('slice this STL for PETG'), 'printing');
  assert.equal(pickTeam('check the rebar in this slab'), 'civil');
  assert.equal(pickTeam('translate this paragraph to Arabic'), 'translation');
  assert.equal(pickTeam('write a python script'), 'code');
  assert.equal(TEAM_ROUTES.length, 11);
});
