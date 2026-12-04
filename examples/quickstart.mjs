// Runnable quickstart example for LISA Core (zero API keys required)
import { intents, teams, skills, TEAMS } from '../src/index.mjs';

console.log('=== 1. Built-in Specialist Teams ===');
console.log(`Loaded ${TEAMS.length} teams (${TEAMS.reduce((n, t) => n + t.agents.length, 0)} agents total).`);

console.log('\n=== 2. Automatic Team Routing ===');
const prompts = [
  'Compare steel and concrete frames for a 2-storey building',
  'Refactor this Node.js API and write unit tests',
  'Research recent papers on local LLM routing',
];
for (const p of prompts) {
  console.log(`- "${p}" -> team: ${teams.pickTeam(p)}`);
}

console.log('\n=== 3. Bilingual Zero-Latency Quick Intents ===');
for (const phrase of ['what time is it', 'open github', 'مع السلامة']) {
  const match = intents.matchQuickIntent(phrase);
  console.log(`- "${phrase}" ->`, match ? { reply: match.spoken_reply, actions: match.pc_actions, end: match.end_session } : null);
}

console.log('\n=== 4. Natural-Language Skill Scheduling ===');
for (const phrase of ['every weekday at 6:30 am', 'every friday at 6 pm', 'every day at 8']) {
  console.log(`- "${phrase}" -> ${skills.scheduleFromWords(phrase)}`);
}
