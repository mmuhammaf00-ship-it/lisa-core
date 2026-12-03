# LISA Core

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/Tests-19%20passing-brightgreen.svg)](test/)

**Open-source multi-model AI routing engine, Obsidian-compatible memory vault, natural-language skill scheduler, and specialist agent teams.**

LISA Core is the open-source orchestration engine extracted from **LISA** — designed for developers, students, and university engineering/CS labs who want fast local-first LLM routing alongside cloud frontier models (**Ollama**, **Claude**, **Gemini**, and **OpenAI**) with zero framework lock-in.

---

## Key Features

- **Probability Router (`src/brain/router.mjs`)** — One-token local classifier (~30 ms) that routes requests by complexity tier and confidence before spending cloud tokens.
- **Streaming Protocol Parser (`src/brain/brain.mjs`)** — Incrementally parses `@actions`, `@route`, `@brain`, and spoken-vs-detail (`---`) splits from live token streams without breaking on partial chunks.
- **Unified Multi-Provider Layer (`src/brain/providers/`)** — Seamlessly chains local **Ollama** models with **Anthropic Claude**, **Google Gemini**, and **OpenAI** APIs or CLIs.
- **Specialist Agent Teams (`src/brain/teams.mjs`)** — Declarative multi-agent team routing for engineering, coding, research, and analysis tasks.
- **Obsidian-Style Memory Vault (`src/memory/vault.mjs`)** — Plain-Markdown long-term memory (`raw/`, `wiki/`, `outputs/`, `skills/`, `CLAUDE.md`) with semantic cue recall.
- **Natural-Language Skill Scheduler (`src/memory/skills.mjs`)** — Schedule recurring agent skills from plain English (e.g., `"every weekday at 6:30 am"`, `"every friday at 6 pm"`).
- **Bilingual Quick Intents (`src/brain/intents.mjs`)** — Sub-millisecond English & Arabic intent matcher for instant local commands.

---

## Architecture (Open-Core Model)

| Capability | **LISA Core** (This Repo — MIT) | **LISA Desktop** (Private / Full Suite) |
| :--- | :---: | :---: |
| Multi-Model Probability Router (~30 ms) | ✅ | ✅ |
| Ollama + Claude + Gemini + OpenAI Providers | ✅ | ✅ |
| Streaming Protocol Parser & Agent Teams | ✅ | ✅ |
| Obsidian-Compatible Memory Vault & Skills | ✅ | ✅ |
| Bilingual Quick Intent Engine (EN / AR) | ✅ | ✅ |
| Node.js ESM API + CLI + Unit Tests | ✅ | ✅ |
| 3D Hologram Desktop UI, Voice, Hand Gestures & PC Control | — | 🔒 |

---

## Quick Start

Requires **Node.js 20+**.

```bash
git clone https://github.com/mmuhammaf00-ship-it/lisa-core.git
cd lisa-core
npm test
```

### CLI Usage

```bash
# List specialist agent teams
node bin/lisa-core.mjs teams

# Test team routing for a task
node bin/lisa-core.mjs route "Compare steel and concrete frames for a 2-storey building"

# Test bilingual zero-latency intent matching
node bin/lisa-core.mjs intent "what time is it"

# Parse natural-language skill schedules
node bin/lisa-core.mjs schedule "every weekday at 6:30 am"
```

### Programmatic API

```js
import { intents, teams, skills, vault } from 'lisa-core';

// 1. Zero-latency local intent check
const quick = intents.matchQuickIntent('open github');

// 2. Route to a specialist agent team
const team = teams.pickTeam('audit this structural calculation and write a report');

// 3. Parse natural-language skill schedule
const schedule = skills.scheduleFromWords('every friday at 6 pm'); // -> "fri 18:00"
```

---

## Project Structure

```text
lisa-core/
├── bin/
│   └── lisa-core.mjs          # CLI entrypoint
├── src/
│   ├── index.mjs              # Public ESM API
│   ├── config.mjs             # Local config store
│   ├── brain/
│   │   ├── brain.mjs          # Streaming protocol parser & model chain
│   │   ├── router.mjs         # One-token local probability router
│   │   ├── intents.mjs        # Fast bilingual intent matcher
│   │   ├── teams.mjs          # Specialist team orchestration
│   │   ├── teams-data.mjs     # Team definitions & routing table
│   │   └── providers/         # Ollama, Claude, Gemini, OpenAI adapters
│   └── memory/
│       ├── vault.mjs          # Obsidian-compatible Markdown memory vault
│       └── skills.mjs         # Natural-language skill scheduler
└── test/
    ├── brain.test.mjs
    ├── memory.test.mjs
    └── teams.test.mjs
```

---

## License

MIT © 2026 — Free to use, study, modify, and share in academic and open-source projects.
