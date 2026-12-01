# Tools — Incident & Debugging Log

### INC-001 — Node builtins unresolved in autoDoc
- **When:** 2026-11-13
- **Component:** `src/tools/autoDoc.ts`, `tsconfig.json`
- **Rupture (What happened):** TypeScript 6 reported TS2591 on `fs`, `path`, and `process`. `@types/node` was installed, but `compilerOptions.types` did not include `node`, so those names stayed unresolved.
- **Response (How we responded):** Added `"types": ["node"]` to `tsconfig.json`.
- **Result (Current outcome):** `tsc --noEmit` passed and the four TS2591 errors cleared.

---

### INC-002 — Parser endpoints were placeholders
- **When:** 2026-11-14
- **Component:** `src/tools/messageParser.ts`
- **Rupture (What happened):** Both branches of `endpoint` were the literal placeholder `[suspicious link removed]`, so the parser could not call Groq or OpenAI.
- **Response (How we responded):** Set the Groq branch to `https://api.groq.com/openai/v1/chat/completions` and the OpenAI branch to `https://api.openai.com/v1/chat/completions`.
- **Result (Current outcome):** Typecheck passed. No live request was sent in that session. The Groq model string was still `llama-3.3-70b-versatile`, which this key cannot call (see INC-004).

---

### INC-003 — Parser test rejected by Groq
- **When:** 2026-11-28
- **Component:** `src/tools/messageParser.ts`
- **Rupture (What happened):** `npm run test:parser` reached Groq and received HTTP 401. The parser logged only the status code, then classified every fixture with the keyword fallback.
- **Response (How we responded):** No code change. A later run with a present `GROQ_API_KEY` (`gsk_` prefix, no `OPENAI_API_KEY`) got past authentication.
- **Result (Current outcome):** The 401 stopped. The same fixtures then failed with 404 (INC-004).

---

### INC-004 — Groq model not available
- **When:** 2026-11-28
- **Component:** `src/tools/messageParser.ts`
- **Rupture (What happened):** After authentication succeeded, every `test:parser` sample returned HTTP 404 and fell back to one keyword chunk. The thrown error dropped the response body. A direct call returned `model_not_found` for `llama-3.1-8b-instant`. This key's model list does not include `llama-3.1-8b-instant` or `llama-3.3-70b-versatile`. Chat models on the account are `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, and `qwen/qwen3.8-27b`.
- **Response (How we responded):** Changed the Groq model to `openai/gpt-oss-20b`.
- **Result (Current outcome):** `npm run test:parser` completed on the model path with no fallback warning. Alice split into a progress claim, two schedule claims, and a skills question. Bob was noise. Charlie was a schedule question.

---

### INC-005 — Relative imports rejected under NodeNext
- **When:** 2026-11-28
- **Component:** `src/agents/*`, `src/tools/messageParser.ts`, `tests/fixtures/test-parser.ts`
- **Rupture (What happened):** After `package.json` set `"type": "module"`, `npx tsc --noEmit` reported TS2835 on every relative import. NodeNext requires the emitted `.js` extension. Unresolved imports also surfaced as implicit-any errors in the agent filters.
- **Response (How we responded):** Added `.js` extensions to the relative imports in the agents, the parser, and the parser fixture.
- **Result (Current outcome):** `npx tsc --noEmit` passed with zero errors. `npm run test:parser` still classified Alice, Bob, and Charlie on the Groq path.

---

### INC-006 — Skills questions dropped in the end-to-end pipeline
- **When:** 2026-11-30
- **Component:** `src/agents/skillsAgent/index.ts`, `tests/test-pipeline.ts`
- **Rupture (What happened):** `runSkillsAgent` kept only skills chunks with `type === 'claim'`. Alice's end-to-end message includes a skills question about deploying Docker to Render. That chunk was discarded, so `reportedFriction` came back empty and the pipeline never recorded the technical question as friction.
- **Response (How we responded):** The skills filter now keeps both `claim` and `question` chunks. Noise chunks in the skills category are still excluded.
- **Result (Current outcome):** A direct call with a Docker question, a PostgreSQL claim, and a noise chunk returned the question and the claim in `reportedFriction`, and left the noise chunk out.

---
