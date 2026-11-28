# delegator — Incident & Debugging Log

### INC-001 — Build-plan model is not on this Groq key
- **When:** 2026-11-28
- **Component:** `src/agents/delegator/index.ts`
- **Rupture (What happened):** The delegator build plan calls Groq with `llama-3.1-8b-instant`. That id returns `model_not_found` for the project key. The same failure previously broke the parser (see `src/tools/INCIDENT_LOG.md`, INC-004).
- **Response (How we responded):** The delegator calls `openai/gpt-oss-20b`, the production chat model already verified for this key. The error path now keeps Groq's response body instead of logging only the status code.
- **Result (Current outcome):** `npm run test:delegator` passed 3 of 3. Alice's rupture proposed a rebalance to `usr_bob` that requires approval. Bob's nominal update kept the status quo. Charlie's Docker question produced a pairing with Bob.

---

### INC-002 — Live pipeline did not rebalance Alice
- **When:** 2026-11-28
- **Component:** `tests/test-pipeline.ts`, schedule and progress agents
- **Rupture (What happened):** Alice's live compound message includes the flu and no time before Friday, but `runScheduleAgent` still returns 4 free hours today and `runProgressAgent` still returns `criticalPathStatus: "on_track"` with no blocked tasks. The delegator followed those facts.
- **Response (How we responded):** Left the sub-agent placeholders in place. The isolated Alice fixture, which does mark the path `at_risk` and zero hours, is what verifies the rebalance rule.
- **Result (Current outcome):** `npm run test:pipeline` completed. The decision was a Docker pairing with Bob, `rebalanceProposed: false`. The webhook `POST /api/teams-webhook` returned HTTP 200 with a Teams `type: "message"` payload for the same reason.

---
