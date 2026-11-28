# Parser fixture — Incident & Debugging Log

### INC-001 — Test import could not resolve the parser
- **When:** 2026-11-14
- **Component:** `tests/fixtures/test-parser.ts`
- **Rupture (What happened):** The fixture imported `../src/tools/messageParser`. From `tests/fixtures/`, `../` is `tests/`, so TypeScript reported that the module could not be found.
- **Response (How we responded):** Changed the import to `../../src/tools/messageParser`.
- **Result (Current outcome):** The project typecheck passed. The live parser run is recorded in `src/tools/INCIDENT_LOG.md`.

---
