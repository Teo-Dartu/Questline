# Questline

Questline is a multi-agent AI team manager for student group projects in Microsoft Teams. It reads the team's chat, works out who is available, who has which skills and how the work is going, and proposes task assignments, rebalances and meetings. Nothing changes until a person approves it.

Team: Teo Dartu (project lead), Janeth Kiongozi, Nazeeha Armein Muhammed.

## How it works

Every chat message goes through the same pipeline:

1. **Parser** (`src/tools/messageParser.ts`) splits the message into facts: availability, skills, progress, deadlines, deliverables and meetings.
2. **Three agents run in parallel:**
   - **Schedule Agent** (`src/agents/scheduleAgent`): free hours, free days, busy days and constraints such as illness.
   - **Skills Agent** (`src/agents/skillsAgent`): skills people claim, tasks they volunteer for, and skill gaps (friction).
   - **Progress Agent** (`src/agents/progressAgent`): completed and blocked tasks, deadlines and milestone status.
3. **Delegator** (`src/agents/delegator`) combines the three reports and decides: assign tasks, rebalance work, pair people up, propose a meeting, ask a question, or take no action.
4. **Human approval:** the decision is shown as a card with **Approve** / **Reject**. The project board only changes after **Approve**.

The project board (tasks, owners, team, hours, schedules and meetings) is saved in `data/projectState.json`, so it survives server restarts. The `data/` folder is not committed to Git.

## Requirements

- **Node.js LTS.** Tested with Node 26 and npm 11 on Windows.
- **A Groq API key** (optional). Get one free at <https://console.groq.com>, under **API Keys**.

## Setup

```bash
npm install
```

To upload Word (`.docx`) and PDF files in the simulator, also install the two file readers once:

```bash
npm install mammoth unpdf
```

Markdown and text uploads work without them.

Create a file named `.env` in the project folder:

```
GROQ_API_KEY=gsk_your_key_here
```

- With a Groq key, the parser and Delegator use the `openai/gpt-oss-20b` model. (`llama-3.1-8b-instant` is not available on this project's key.)
- `OPENAI_API_KEY` also works, with `gpt-4o-mini`.
- With no key, or if the model call fails or the daily token limit is used up, the agents use their **local fallback rules**, and everything still runs.
- `.env` is in `.gitignore`. Never commit it or share the key.

## Run the Teams simulator

The project cannot connect to a real Microsoft 365 tenant, so it includes a Teams-style simulator.

```bash
npm start
```

Then open <http://localhost:3000>. `npm start` loads `.env` automatically, and the file must exist, even if it is empty.

In the simulator:

- **👥 Load Team** puts the team's names, skills and weekly schedules on the Project Board (from `src/team/team.ts`).
- **+ Add Task** adds a task to the board. **🔄 Reset Board** clears the board, team and chat.
- **📎** (next to Send) uploads a project file: `.md`, `.txt`, `.docx` or `.pdf`, up to 10 MB. Questline reads its tasks, assigns them with the skills matcher (and Groq, when a key is set), and replies with an Approve / Reject card.
- **📄 Sample Proposal** uploads the example project *The Importance of AI in Banking* (`public/samples/`).
- **Chat:** type who is speaking (for example Alice) and a message, then press **Send**. Questline replies with a card, and **Approve** / **Reject** updates the board.
- **Calendar** tab: group meetings and each member's availability.
- **Agents** tab: what the parser and each agent produced for the last message.

## Team and skills module

`src/team/` matches tasks to the best-qualified teammate with free time.

- `skills.ts`: catalog of 23 skills in 6 categories, rated 1 (beginner) to 5 (expert).
- `team.ts`: the roster with skills, hours, weekly schedule and project lead. **Alice, Bob and Charlie are placeholders with demo data.** Replace them with real values.
- `matcher.ts`: a member is eligible only if they meet every required skill at its minimum level and have enough confirmed hours. The highest skill score wins. If nobody qualifies, the task goes to **manual review** for the project lead.
- `delegate.ts`: optional Groq step that chooses only among eligible members, and falls back to the matcher's pick.
- `seedBoard.ts`: loads the roster onto the simulator's board (the **Load Team** button).
- `projectUpload.ts`: reads an uploaded project file and turns its tasks into a proposal. It finds tasks in a table with **Task**, **Skills** and **Hours** columns (for example `Python (3), SQL` and `3`, where `(3)` is the minimum level), or in a bullet list under a **Tasks** heading. If neither exists, which is common in PDFs, the Groq model extracts the tasks.
- `skills.py`: the same matching logic as a single Python file (`python skills.py` for a demo, `python skills.py --test` for its tests).

## API endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/project-state` | Current project board |
| POST | `/api/simulate-chat` | Simulator message: `{ text, senderName }` |
| POST | `/api/card-action` | Approve or reject a proposal: `{ action: "APPROVE" \| "REJECT", proposalId }` |
| POST | `/api/tasks` | Add a task: `{ name }` |
| POST | `/api/reset-project` | Reset the board: `{ projectName?, tasks? }` |
| POST | `/api/teams-webhook` | Microsoft Teams outgoing webhook |
| GET | `/api/team` | Skills roster and hours |
| POST | `/api/team/recommend` | Recommend an assignee: `{ title, requiredSkills?, estimatedHours? }` or `{ tasks: [...] }` |
| POST | `/api/team/approve` | Record an approved assignment: `{ memberId, hours }` |
| POST | `/api/team/load-board` | Load the roster onto the Project Board |
| POST | `/api/team/upload-project` | Upload a project file as `application/octet-stream` with an `X-File-Name` header, or JSON `{ fileName, text }` |

## Tests

| Command | What it checks |
|---|---|
| `npx tsc --noEmit` | TypeScript type-check of the whole project |
| `npm run test:project` | Full multi-turn project: kickoff, assignments, approvals, meetings |
| `npm run test:pipeline` | Parser → three agents → Delegator |
| `npm run test:delegator` | Delegator decisions on fixed agent outputs |
| `npm run test:parser` | Message parser |
| `npm run test:skills` | Skills module, delegation, endpoints, Load Team and project upload (no key needed) |
| `python skills.py --test` | Python version of the skills module |

The `test:project`, `test:pipeline` and `test:delegator` scripts write to temporary files in `data/` instead of the live board. They set `QUESTLINE_STATE_PATH` in a way that only works on macOS and Linux. **On Windows PowerShell**, run them like this:

```powershell
$env:QUESTLINE_STATE_PATH="data/tmp-project.json"; npx tsx --env-file=.env tests/test-full-project.ts
```

## Project structure

```
public/index.html          Teams simulator (chat, Project Board, Calendar, Agents)
public/samples/            Sample project: The Importance of AI in Banking (.md, .docx, .pdf)
src/server.ts              Express server and pipeline
src/tools/                 Message parser, availability rules, skill catalog, auto-documentation
src/agents/                Schedule, Skills, Progress agents and the Delegator
src/state/projectState.ts  Project board, saved to data/projectState.json
src/team/                  Skills catalog, roster, matcher, Load Team and project upload
src/types/                 Shared TypeScript types
tests/                     Project, pipeline, delegator, parser and skills tests
docs/                      AI governance framework
skills.py                  Python version of the skills module
```

## Incident logs

Each agent keeps an `INCIDENT_LOG.md` in its folder, recording problems found during development and how they were fixed. The parser's log is in `src/tools/`. If an agent fails at runtime, it adds an entry automatically.

Each agent's `README.md` has an **Automated Live Status** section that is rewritten every time the agents run. These files therefore show up as changed in Git after any test or chat. Only commit them on purpose.

## Deployment

Not deployed yet. The plan is a free Render web service linked to this repository:

- **Build command:** `npm install && touch .env`. `npm start` needs a `.env` file to exist, and `.env` is never committed, so the build creates an empty one.
- **Start command:** `npm start`
- **Environment variable:** `GROQ_API_KEY`, set in Render's dashboard, never in the repository. Render sets `PORT`, which the server already reads.
