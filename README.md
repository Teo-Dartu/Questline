# Questline

Questline is a multi-agent AI team manager for student group projects in Microsoft Teams. It reads the team's chat, works out who is available, who has which skills and how the work is going, and proposes task assignments, rebalances and meetings. Owners and proposed meetings stay off the board until a person approves that proposal. Deadlines, new deliverables, and stated availability are saved when the message is processed.

Team: Teo Dartu (project lead), Janeth Kiongozi, Nazeeha Armein Muhammed.

## How it works

Every chat message goes through the same pipeline:

1. **Parser** (`src/tools/messageParser.ts`) splits the message into facts: availability, skills, progress, deadlines, deliverables and meetings.
2. **Three agents run in parallel:**
   - **Schedule Agent** (`src/agents/scheduleAgent`): free hours, free days, busy days and constraints such as illness.
   - **Skills Agent** (`src/agents/skillsAgent`): skills people claim, tasks they volunteer for, and skill gaps (friction).
   - **Progress Agent** (`src/agents/progressAgent`): completed and blocked tasks, deadlines and milestone status.
3. **Delegator** (`src/agents/delegator`) reads the three reports and returns one action: propose initial assignments, rebalance work, propose a meeting, ask a question, or take no action. Local rules check that result before the card is shown, including when the model call fails.
4. **Human approval:** a proposal is stored with an id. The simulator shows **Approve** and **Reject** only when that id is present. **Approve** writes the assignments or the proposed meeting. **Reject** leaves them unchanged. A card with no proposal id shows **Acknowledge** and does not call the server. An explicit meeting phrase in the message is written to the calendar when the message is saved, before that approval step.

The project board (tasks, owners, team, hours, schedules, meetings, and pending proposals) is saved in `data/projectState.json`, so it survives server restarts. The chat transcript is kept only in memory: the screen clears on refresh, and the server keeps the last 8 turns until it restarts. The `data/` folder is not committed to Git.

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

- With a Groq key, the parser and Delegator use `openai/gpt-oss-20b`. `llama-3.1-8b-instant` is not available on this project's key. Each chat message calls the model twice, parser then Delegator, and each call stops after 20 seconds.
- `OPENAI_API_KEY` is used only when `GROQ_API_KEY` is absent, with `gpt-4o-mini`. The skills module's optional Groq step also uses `openai/gpt-oss-20b`.
- With no key, or if the model call fails or the token limit is used up, the agents use their local fallback rules, and the pipeline still returns a card. On this key, `openai/gpt-oss-20b` is limited to 8,000 tokens per minute and 200,000 tokens per day.
- `.env` is in `.gitignore`. Never commit it or share the key.

## Run the Teams simulator

The project cannot connect to a real Microsoft 365 tenant, so it includes a Teams-style simulator.

```bash
npm start
```

Then open <http://localhost:3000>. `npm start` loads `.env` automatically, and the file must exist, even if it is empty.

In the simulator:

- **👥 Load Team** adds the roster from `src/team/team.ts` onto the Project Board: names, skills, hours, and weekly schedules. People who already joined through chat are updated. Tasks already on the board stay.
- **+ Add Task** adds one unassigned task. **🔄 Reset Board** clears teammates, meetings, the deadline, pending proposals, and the on-screen chat. The task names currently listed are put back as unassigned tasks. A filled project name is kept; an empty one becomes "My Group Project".
- **📎** (next to Send) uploads a project file: `.md`, `.txt`, `.docx` or `.pdf`, up to 10 MB. Questline reads its tasks, assigns them with the skills matcher (and Groq, when a key is set), and replies with an Approve / Reject card.
- **📄 Sample Proposal** uploads the example project *The Importance of AI in Banking* (`public/samples/`).
- **Chat:** type who is speaking and a message, then press **Send**. The last 8 messages are sent with it. The reply card shows **Approve** and **Reject** when the response includes a `proposalId`. Those buttons post `{ action: "APPROVE" }` or `{ action: "REJECT" }` with that id. Other cards show **Acknowledge**. Messages and cards are shared, so everyone with the page open sees the same chat (each browser checks for new messages every 2 seconds).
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
| POST | `/api/simulate-chat` | Simulator message: `{ text, senderName, recentHistory? }`. The response includes `decision.action`, `proposalId`, `card`, and `project`. |
| POST | `/api/card-action` | Approve or reject a proposal: `{ action: "APPROVE" \| "REJECT", proposalId }` |
| POST | `/api/tasks` | Add a task: `{ name }` |
| POST | `/api/reset-project` | Clear teammates, meetings, the deadline, and proposals, then rebuild tasks from `{ projectName?, tasks? }`. The simulator sends the task names currently on the board. |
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
