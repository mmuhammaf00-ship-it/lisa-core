#!/usr/bin/env node
import { TEAMS } from '../src/brain/teams-data.mjs';
import { parseTeamRequest, pickTeam } from '../src/brain/teams.mjs';
import { matchQuickIntent } from '../src/brain/intents.mjs';
import { scheduleFromWords } from '../src/memory/skills.mjs';

const [, , cmd, ...rest] = process.argv;
const input = rest.join(' ').trim();

function help() {
  console.log(`
LISA Core CLI (Open-Source Edition)

Usage:
  lisa-core teams                  List all built-in specialist agent teams
  lisa-core route "<prompt>"       Show which specialist team handles a prompt
  lisa-core intent "<phrase>"      Test zero-latency bilingual quick intent matching
  lisa-core schedule "<words>"     Parse natural-language skill schedule
  lisa-core help                   Show this help message
`.trim());
}

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  help();
} else if (cmd === 'teams') {
  for (const team of TEAMS) {
    console.log(`- ${team.id.padEnd(14)} ${team.en.padEnd(26)} (${(team.agents || []).length} agents)`);
  }
} else if (cmd === 'route') {
  if (!input) { console.error('Provide a prompt to route.'); process.exit(1); }
  const explicit = parseTeamRequest(input);
  const picked = explicit || pickTeam(input);
  console.log(JSON.stringify({ input, explicit, picked }, null, 2));
} else if (cmd === 'intent') {
  if (!input) { console.error('Provide a phrase to test.'); process.exit(1); }
  console.log(JSON.stringify(matchQuickIntent(input), null, 2));
} else if (cmd === 'schedule') {
  if (!input) { console.error('Provide a schedule phrase (e.g. "every weekday at 6:30 am").'); process.exit(1); }
  console.log(JSON.stringify({ input, cronSpec: scheduleFromWords(input) }, null, 2));
} else {
  console.error(`Unknown command: ${cmd}`);
  help();
  process.exit(1);
}
