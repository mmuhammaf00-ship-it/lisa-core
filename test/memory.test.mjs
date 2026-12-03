import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleFromWords, dueNow } from '../src/memory/skills.mjs';
import { MEMORY_CUE } from '../src/memory/vault.mjs';
import { matchQuickIntent } from '../src/brain/intents.mjs';

test('skill schedules from plain words', () => {
  assert.equal(scheduleFromWords('every day at 8'), 'daily 08:00');
  assert.equal(scheduleFromWords('every weekday at 6:30 am'), 'weekdays 06:30');
  assert.equal(scheduleFromWords('every friday at 6 pm'), 'fri 18:00');
  assert.equal(scheduleFromWords('whenever I ask'), 'off');
});

test('a scheduled skill is due once, after its time', () => {
  const at = new Date(); at.setHours(7, 45, 0, 0);
  const skill = { name: '__test_never_run__' + Math.random(), schedule: 'daily 07:30' };
  assert.equal(dueNow(skill, at), true);
  const early = new Date(at); early.setHours(7, 0);
  assert.equal(dueNow(skill, early), false);
});

test('memory lane only for questions about the past', () => {
  assert.ok(MEMORY_CUE.test('what did I ask you a moment ago'));
  assert.ok(MEMORY_CUE.test('what did we decide about the villa'));
  assert.ok(!MEMORY_CUE.test('translate this sentence to arabic'));
});

test('quick intents match zero-latency bilingual commands', () => {
  const time = matchQuickIntent('what time is it');
  assert.ok(time && time.quick && /It is /.test(time.spoken_reply));
  const bye = matchQuickIntent('مع السلامة');
  assert.equal(bye.end_session, true);
  const site = matchQuickIntent('open github');
  assert.equal(site.pc_actions[0].url, 'github');
});
