
# Schedule Agent — Incident & Debugging Log

## INC-001 — Unknown availability incorrectly treated as zero hours

- **When:** 2026-11-29
- **Component:** `src/agents/scheduleAgent/index.ts`, `src/types/agentOutputs.ts`
- **Rupture (What happened):** The Schedule Agent initially assigned zero hours when a team member did not provide availability information. This incorrectly treated unknown availability as confirmed unavailability and could trigger unnecessary workload reassignments.
- **Response (How we responded):** Updated the `ScheduleSummary` interface to allow `number | null` for `freeHoursToday` and `freeHoursThisWeek`. Changed the Schedule Agent to use `null` when availability is unknown and reserve zero for explicitly stated unavailability.
- **Result (Current outcome):** The illness-only test returned `null` for both availability fields. The Delegator correctly determined that no rebalance was necessary.

---

## INC-002 — Tomorrow's availability was not extracted

- **When:** 2026-11-29
- **Component:** `src/agents/scheduleAgent/index.ts`
- **Rupture (What happened):** The message "I am available for 5 hours tomorrow" returned `null` for both availability fields. The original regular expression failed to extract hours associated with tomorrow.
- **Response (How we responded):** Updated the hours-matching regular expression to recognize tomorrow and temporarily store tomorrow's hours in `freeHoursThisWeek`, since the current shared interface does not contain a separate tomorrow field.
- **Result (Current outcome):** The pipeline correctly returned `freeHoursToday: null` and `freeHoursThisWeek: 5`. The Delegator did not propose a rebalance.

---

## INC-003 — Illness incorrectly interpreted as unavailability

- **When:** 2026-11-29
- **Component:** `src/agents/scheduleAgent/index.ts`
- **Rupture (What happened):** A message such as "I caught the flu and I am feeling sick" could be interpreted as zero available hours, even though the team member never explicitly stated that they could not work.
- **Response (How we responded):** Separated illness detection from explicit unavailability detection. Illness now creates an active constraint without automatically setting availability to zero. Zero hours are assigned only when the member explicitly reports being unavailable.
- **Result (Current outcome):** The illness-only test returned `null` for both availability fields. The Delegator returned NO rebalance, LOW severity, and no approval requirement.

---

## INC-004 — Explicit unavailability not properly reflected in schedule

- **When:** 2026-11-29
- **Component:** `src/agents/scheduleAgent/index.ts`
- **Rupture (What happened):** The Schedule Agent needed to correctly identify messages where a team member explicitly stated they could not work, including messages that also mentioned illness.
- **Response (How we responded):** Added explicit unavailability detection for phrases such as "cannot work this week," "can't work," and "unavailable." When explicit unavailability is detected, both availability fields are set to zero, regardless of whether illness is also mentioned.
- **Result (Current outcome):** The message "I cannot work this week because I am sick" returned `freeHoursToday: 0` and `freeHoursThisWeek: 0`. The Delegator proposed a rebalance to `usr_bob`, assigned HIGH severity, and required approval.

---

## INC-005 — Multiple availability statements were not extracted

- **When:** 2026-11-30
- **Component:** `src/agents/scheduleAgent/index.ts`
- **Rupture (What happened):** The Schedule Agent originally used `String.match()`, which only extracted the first availability statement in a message. Messages containing multiple time periods, such as "I have 3 hours today and 5 hours tomorrow," did not return both values.
- **Response (How we responded):** Replaced `String.match()` with `String.matchAll()` and added a loop to process every matching availability statement. The agent now independently identifies today's availability and tomorrow's availability.
- **Result (Current outcome):** The pipeline correctly returned `freeHoursToday: 3` and `freeHoursThisWeek: 5` for "I have 3 hours today and 5 hours tomorrow." TypeScript compilation and the end-to-end pipeline completed successfully.

---

## Testing & Validation Summary

| Test | Expected behavior | Result |
|---|---|---|
| Available for 5 hours tomorrow | This-week availability = 5 | PASS |
| Sick but no unavailability stated | Both availability fields = null | PASS |
| Cannot work this week because sick | Both availability fields = 0 | PASS |
| Hard deadline: "The API is due Friday" | Friday deadline extracted | PASS |
| Ambiguous availability: "I might have some time tomorrow" | Availability remains unknown | PASS |
| Multiple availability statements | 3 hours today and 5 hours tomorrow extracted | PASS |
| TypeScript compilation (`npx tsc --noEmit`) | No errors | PASS |
| End-to-end pipeline (`npm run test:pipeline`) | Schedule output reaches Delegator | PASS |

## Current Status

**Core Schedule Agent functionality implemented and validated.**

Successfully tested:
1. Unknown availability handling.
2. Tomorrow's availability extraction.
3. Illness versus explicit unavailability.
4. Explicit unavailability overriding stated availability.
5. Hard deadline extraction.
6. Ambiguous availability handling.
7. Multiple availability statements in one message.
8. TypeScript compilation.
9. End-to-end multi-agent pipeline integration.

**Known limitations / future improvements:**
1. Tomorrow's availability is temporarily stored in `freeHoursThisWeek` because the current `ScheduleSummary` interface has no separate tomorrow field.
2. Deadline extraction currently uses `Unspecified task` when a task name is not identified.
3. Weekday deadlines are extracted as weekday names, not resolved into calendar dates.
4. More complex availability phrasing and conflicting statements still need additional testing.

**Responsible component:** Schedule Agent  
**Source file:** `src/agents/scheduleAgent/index.ts`  
**Incident log:** `src/agents/scheduleAgent/INCIDENT_LOG.md`
