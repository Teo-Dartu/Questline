# Skills Agent — Incident & Debugging Log

## INC-001 — Matcher could recommend someone missing a required skill

- **When:** 2026-11-29
- **Component:** `src/team/matcher.ts`
- **Rupture (What happened):** The first version of the matcher ranked members by a blended score (80% skill fit, 20% workload). When nobody had every skill a task needed, it still recommended the "least bad" person, so a task could go to a member who lacked a required skill.
- **Response (How we responded):** Replaced the blended score with strict eligibility. A member is eligible only if they meet every required skill at its minimum level (default 2, basic), have confirmed their hours, and have enough hours for the task. Eligible members are ranked by skill score, with ties going to whoever has more hours left. When nobody is eligible, the result is `manual-review` with the closest match shown, and the project lead decides.
- **Result (Current outcome):** The matcher never recommends an unqualified member. The AWS demo task, which no one qualifies for, goes to manual review with the reason and the closest match.

---

## INC-002 — Broad keywords flagged skills a task did not need

- **When:** 2026-11-29
- **Component:** `src/team/skills.ts`
- **Rupture (What happened):** Skills are detected from task text by keyword. General words such as "model", "train", "report", "merge", "branch", "index", "rest" and "schedule" marked tasks as needing skills they did not need. Under strict eligibility (INC-001), one false match can send a task to manual review.
- **Response (How we responded):** Removed or narrowed the broad keywords, for example "rest" became "rest api" and "merge" became "merge conflict". Kept whole-word matching, so the R skill never matches inside words such as "report".
- **Result (Current outcome):** The test "detects skills from task text, whole words only" passes. "Write the final report" no longer triggers R.

---

## INC-003 — Python test failed with StopIteration

- **When:** 2026-11-29
- **Component:** `skills.py` (built-in tests)
- **Rupture (What happened):** The test `resolve_checks_llm_answer` crashed with `StopIteration`. Its sample task, "Python script to automate JSON export", needs both Python and scripting, and no member of the small test team had scripting, so there was no eligible candidate to pick.
- **Response (How we responded):** Identified it as a problem in the test data, not the matcher, which correctly found nobody eligible. Changed the test task to "Write a Python function for the parser", which only needs Python.
- **Result (Current outcome):** `python skills.py --test` passes 13 of 13.

---

## INC-004 — Unknown skill IDs from the parser were not caught

- **When:** 2026-11-29
- **Component:** `src/team/matcher.ts`, `src/team/routes.ts`
- **Rupture (What happened):** TypeScript checks skill IDs at compile time, but the parser's output arrives at runtime. A misspelled or invented skill ID would have become a requirement nobody could meet, sending the task to manual review with no clear reason.
- **Response (How we responded):** `requirementsFor()` now checks every stated skill against the catalog and throws `Unknown skill "<id>"`. `POST /api/team/recommend` returns HTTP 400 with that message.
- **Result (Current outcome):** The tests "unknown skill from the parser is rejected" and "POST /api/team/recommend rejects bad input" pass.

---

## INC-005 — Delegator received a placeholder roster without skill levels

- **When:** 2026-11-29
- **Component:** `src/server.ts`, `src/team/team.ts`
- **Rupture (What happened):** `server.ts` passed the Delegator a hard-coded roster of plain skill lists with no proficiency levels, kept separately from the skills module's roster.
- **Response (How we responded):** Added `toDelegatorRoster()`, which converts the skills roster into the Delegator's existing `TeamMember` shape (`userId`, `name`, `skills: string[]`, `availableHours`). Skill names include the level, such as "SQL (4/5)", and unconfirmed hours become 0. `server.ts` now calls it, and the Delegator itself is unchanged.
- **Result (Current outcome):** The test "toDelegatorRoster matches the existing Delegator's roster shape" passes, and the type-check confirms the shapes match.

---

## INC-006 — Line endings changed, so Git showed whole files as rewritten

- **When:** 2026-11-29
- **Component:** `src/server.ts`, `package.json`
- **Rupture (What happened):** The project uses Windows line endings (CRLF). The first edit to `server.ts` saved it with Unix line endings (LF), so the diff showed all 76 lines as changed instead of the three real edits.
- **Response (How we responded):** Restored CRLF line endings in the edited files and used CRLF for all new files, matching the rest of the repository.
- **Result (Current outcome):** Pull request #3 shows only the real changes: 11 files, +2,027 and −6 lines. The existing agents and their tests are untouched.

---

## INC-007 — `npm` and `node` not recognized on Windows

- **When:** 2026-11-29
- **Component:** Local development environment
- **Rupture (What happened):** `npm install` and `node -v` failed with "not recognized as the name of a cmdlet" because Node.js was not installed on the machine.
- **Response (How we responded):** Installed Node.js LTS with `winget install OpenJS.NodeJS.LTS` (Node 26.13.1, npm 11.20.0). Refreshed the terminal's Path, because a terminal opened before the install cannot find new programs. The project was also being run one folder too high, from `Questionline_AI` instead of `Questionline_AI\Questline`.
- **Result (Current outcome):** `npm install` added 83 packages, and `npm run test:skills` passed on the local machine.

---

## Testing & Validation Summary

| Test | Expected behavior | Result |
|---|---|---|
| Qualified member with enough hours | Recommended, project lead set as approver | PASS |
| Member below a minimum skill level | Not recommended | PASS |
| Member without enough hours | Manual review, closest match shown | PASS |
| Member whose hours are not confirmed | Skipped | PASS |
| Task nobody is qualified for | Manual review, project lead decides | PASS |
| Several tasks in one batch | Hours used up as tasks are assigned; no one overloaded | PASS |
| LLM names an ineligible member, or Groq fails | Falls back to the matcher's pick | PASS |
| Unknown skill ID from the parser | Rejected with a clear error (HTTP 400) | PASS |
| `npm run test:skills` | 18 + 14 TypeScript tests | PASS (32/32) |
| `python skills.py --test` | 13 Python tests | PASS (13/13) |
| TypeScript compilation (`npx tsc --noEmit`) | No errors | PASS |

## Current Status

**Skills matching implemented, tested, and merged into `main` through pull request #3 (approved by Teo Dartu).**

Successfully tested:
1. Skill catalog: 23 skills in 6 categories, rated 1 to 5.
2. Skill detection from task text, whole words only.
3. Strict eligibility: minimum skill levels plus confirmed hours.
4. Ranking by skill score (level points ÷ maximum points × 100), ties going to whoever has more hours left.
5. Manual review when nobody is eligible, decided by the project lead.
6. Batch recommendations that use up hours as they go.
7. Groq (`openai/gpt-oss-20b`) choosing only among eligible members, with fallback to the matcher.
8. Express endpoints: `GET /api/team`, `POST /api/team/recommend`, `POST /api/team/approve`.
9. Roster passed to the existing Delegator through `toDelegatorRoster()`.

**Known limitations / future improvements:**
1. Skills, levels and hours in `src/team/team.ts` are demo data for the placeholder members Alice, Bob and Charlie. Each member should replace them with real values.
2. Hours are entered by hand. The Schedule Agent's `freeHoursThisWeek` can fill `availableHours` later.
3. Approved hours are kept in memory and reset when the server restarts.
4. Keyword detection can miss tasks phrased in unusual words. Skills stated by the parser always take priority.
5. Friction flagging in `src/agents/skillsAgent/index.ts` is not yet connected to the matcher.
6. `npm run test:delegator` and `npm run test:pipeline` should be re-run on `main` now that pull request #3 is merged.

**Responsible component:** Skills Agent  
**Source files:** `src/team/` (catalog, roster, matcher, delegation, routes), `src/agents/skillsAgent/index.ts`, `skills.py`  
**Incident log:** `src/agents/skillsAgent/INCIDENT_LOG.md`
