// Run with: npm run test:skills   (runs this file after test-skills.ts)
// Uses a fake LLM, so no Groq key or network is needed.
import assert from "node:assert/strict";
import {
  TEAM,
  delegateTask,
  delegateTasks,
  approveAssignment,
  groqCaller,
  registerTeamRoutes,
  recommendAssignee,
  toDelegatorRoster,
  type LlmCaller,
} from "../../src/team/index.js";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}

const replyWith = (text: string): LlmCaller => async () => text;
const failing: LlmCaller = async () => {
  throw new Error("timeout");
};

await test("toDelegatorRoster matches the existing Delegator's roster shape", () => {
  const roster = toDelegatorRoster();
  assert.deepEqual(roster.map((m) => m.userId), ["usr_alice", "usr_bob", "usr_charlie"]);
  assert.equal(roster[1]!.skills[0], "Project tools (5/5)");
  assert.equal(roster[0]!.availableHours, 6);
});

await test("no API key → no Groq caller", () => {
  assert.equal(groqCaller(""), null);
});

await test("matcher only: recommends and waits for Alice", async () => {
  const r = await delegateTask({ title: "Write the Groq prompt for the parser agent", estimatedHours: 2 }, { llm: null });
  assert.equal(r.status, "pending-approval");
  assert.equal(r.assignee?.name, "Charlie");
  assert.equal(r.approver?.name, "Alice");
  assert.equal(r.decidedBy, "matcher");
  assert.ok(r.teamsMessage.includes("Waiting for approval from Alice"));
});

await test("LLM's valid choice is used", async () => {
  const r = await delegateTask(
    { title: "Connect the Teams webhook in TypeScript", estimatedHours: 2 },
    { llm: replyWith('{"assigneeId":"usr_bob","reason":"TypeScript expert"}') },
  );
  assert.equal(r.decidedBy, "llm");
  assert.equal(r.assignee?.id, "usr_bob");
  assert.equal(r.reason, "TypeScript expert");
});

await test("LLM naming an ineligible person falls back to the matcher", async () => {
  const r = await delegateTask(
    { title: "Connect the Teams webhook in TypeScript", estimatedHours: 2 },
    { llm: replyWith('{"assigneeId":"usr_alice"}') },
  );
  assert.equal(r.decidedBy, "matcher");
  assert.equal(r.assignee?.id, "usr_bob");
});

await test("Groq error falls back to the matcher and says so", async () => {
  const r = await delegateTask({ title: "Write SQL queries", estimatedHours: 2 }, { llm: failing });
  assert.equal(r.assignee?.id, "usr_charlie");
  assert.ok(r.reason.startsWith("LLM unavailable (timeout)"));
});

await test("manual review skips the LLM and names Alice", async () => {
  let called = false;
  const r = await delegateTask(
    { title: "Configure AWS", requiredSkills: [{ skill: "cloud", minLevel: 5 }] },
    { llm: async () => ((called = true), "{}") },
  );
  assert.equal(r.status, "manual-review");
  assert.equal(called, false);
  assert.ok(r.teamsMessage.includes("Needs manual review"));
  assert.ok(r.teamsMessage.includes("Alice (project lead) to decide"));
});

await test("batch matches the documented demo", async () => {
  const results = await delegateTasks(
    [
      { title: "Clean the survey data and remove outliers", estimatedHours: 3 },
      { title: "Connect the Teams webhook to the Express server in TypeScript", estimatedHours: 3 },
      { title: "Write the Groq prompt for the parser agent", estimatedHours: 2 },
      { title: "Write SQL queries for the task table", estimatedHours: 2 },
      { title: "Build a Power BI dashboard", estimatedHours: 3 },
      { title: "Train a classification model", estimatedHours: 4 },
    ],
    { llm: null },
  );
  assert.deepEqual(
    results.map((r) => r.assignee?.id ?? null),
    ["usr_alice", "usr_bob", "usr_charlie", "usr_charlie", "usr_alice", null],
  );
  assert.equal(TEAM.find((m) => m.id === "usr_alice")!.availableHours, 6, "original roster unchanged");
});

await test("approveAssignment subtracts the task's hours", async () => {
  const r = await delegateTask({ title: "Write SQL queries", estimatedHours: 2 }, { llm: null });
  const updated = approveAssignment(TEAM, r);
  assert.equal(updated.find((m) => m.id === "usr_charlie")!.availableHours, 8);
});

await test("unknown skill from the parser is rejected", () => {
  assert.throws(
    () => recommendAssignee({ title: "x", requiredSkills: ["cooking" as never] }, TEAM),
    /Unknown skill "cooking"/,
  );
});

// ── Express routes, with a fake app so no server is started ──
type Handler = (req: { body?: unknown }, res: FakeRes) => unknown;
class FakeRes {
  statusCode = 200;
  body: unknown;
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  json(body: unknown) {
    this.body = body;
    return this;
  }
}
const routes = new Map<string, Handler>();
const fakeApp = {
  get: (path: string, h: Handler) => routes.set(`GET ${path}`, h),
  post: (path: string, h: Handler) => routes.set(`POST ${path}`, h),
};
registerTeamRoutes(fakeApp as never, { llm: null });
const call = async (key: string, body?: unknown) => {
  const res = new FakeRes();
  await routes.get(key)!({ body }, res);
  return res;
};

await test("GET /api/team lists the roster", async () => {
  const res = await call("GET /api/team");
  const body = res.body as { team: { name: string }[]; problems: string[] };
  assert.equal(body.team.length, 3);
  assert.deepEqual(body.problems, []);
});

await test("POST /api/team/recommend handles one task and a list", async () => {
  const one = await call("POST /api/team/recommend", { title: "Write SQL queries", estimatedHours: 2 });
  assert.equal((one.body as { assignee: { id: string } }).assignee.id, "usr_charlie");
  const many = await call("POST /api/team/recommend", { tasks: [{ title: "Write SQL queries" }, { title: "Build a Power BI dashboard" }] });
  assert.equal((many.body as { results: unknown[] }).results.length, 2);
});

await test("POST /api/team/recommend rejects bad input", async () => {
  assert.equal((await call("POST /api/team/recommend", {})).statusCode, 400);
  assert.equal((await call("POST /api/team/recommend", { title: "x", requiredSkills: ["cooking"] })).statusCode, 400);
});

await test("POST /api/team/approve updates hours", async () => {
  const ok = await call("POST /api/team/approve", { memberId: "usr_bob", hours: 3 });
  assert.equal((ok.body as { member: { availableHours: number } }).member.availableHours, 2);
  const after = await call("GET /api/team");
  assert.equal((after.body as { team: { id: string; availableHours: number }[] }).team.find((m) => m.id === "usr_bob")!.availableHours, 2);
  assert.equal((await call("POST /api/team/approve", { memberId: "nobody", hours: 1 })).statusCode, 400);
});

console.log(`\n${passed} tests passed`);
