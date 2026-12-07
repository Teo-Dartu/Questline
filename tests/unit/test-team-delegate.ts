// Run with: npm run test:skills   (runs this file after test-skills.ts)
// Uses a fake LLM, so no Groq key or network is needed.
import assert from "node:assert/strict";
import {
  TEAM,
  validateTeam,
  delegateTask,
  delegateTasks,
  approveAssignment,
  groqCaller,
  registerTeamRoutes,
  recommendAssignee,
  toDelegatorRoster,
  parseProject,
  parseSkillsCell,
  htmlToText,
  uploadProject,
  extractTasksWithAI,
  type LlmCaller,
} from "../../src/team/index.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Board tests write to a temporary file, never to the real data/projectState.json.
process.env.QUESTLINE_STATE_PATH = join(tmpdir(), `questline-test-board-${Date.now()}.json`);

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
type Handler = (req: { body?: unknown; header: (name: string) => string | undefined }, res: FakeRes) => unknown;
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
// The last function is the handler; anything before it (like express.raw) is middleware.
const fakeApp = {
  get: (path: string, ...hs: Handler[]) => routes.set(`GET ${path}`, hs.at(-1)!),
  post: (path: string, ...hs: Handler[]) => routes.set(`POST ${path}`, hs.at(-1)!),
};
registerTeamRoutes(fakeApp as never, { llm: null });
const call = async (key: string, body?: unknown) => {
  const res = new FakeRes();
  await routes.get(key)!({ body, header: () => undefined }, res);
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

await test("POST /api/team/load-board puts names, skills and schedule on the board", async () => {
  type Board = { team: { name: string; skills: string[]; freeHours: number | null; availabilityWindows: string[]; blockedDays: string[] }[] };
  const first = (await call("POST /api/team/load-board")).body as Board;
  assert.deepEqual(first.team.map((m) => m.name), ["Alice", "Bob", "Charlie"]);
  const alice = first.team.find((m) => m.name === "Alice")!;
  assert.equal(alice.skills[0], "Statistics");
  assert.equal(alice.freeHours, 6);
  assert.deepEqual(alice.availabilityWindows, ["Monday evening", "Wednesday afternoon"]);
  assert.deepEqual(alice.blockedDays, ["Friday"]);
  const again = (await call("POST /api/team/load-board")).body as Board;
  assert.equal(again.team.length, 3, "loading twice adds no one");
  assert.equal(again.team[0]!.skills.length, alice.skills.length, "loading twice duplicates no skills");
});

await test("schedule entries must start with a day", () => {
  const bad = [{ ...TEAM[0]!, schedule: { freeTimes: ["afternoons"], busyDays: [] } }];
  assert.ok(validateTeam(bad).some((e) => e.includes('"afternoons"')));
});

// ── Project upload ──
const sample = readFileSync(new URL("../../public/samples/ai-in-banking-proposal.md", import.meta.url), "utf8");

await test("sample proposal: title and 8 tasks read from its table", () => {
  const parsed = parseProject(sample, "ai-in-banking-proposal.md");
  assert.equal(parsed.title, "Proposal: The Importance of AI in Banking");
  assert.equal(parsed.source, "table");
  assert.equal(parsed.tasks.length, 8);
  assert.deepEqual(parsed.tasks[1], {
    title: "Load and explore the fraud dataset",
    detectFromText: false,
    requiredSkills: [{ skill: "python", minLevel: 3 }, { skill: "sql", minLevel: 3 }],
    estimatedHours: 3,
  });
  assert.deepEqual(parsed.warnings, []);
});

await test("skill names, ids and levels are recognised; unknown names are reported", () => {
  const { skills, unknown } = parseSkillsCell("Predictive analytics (4), excel, power bi ≥ 2, Cooking");
  assert.deepEqual(skills, [{ skill: "predictive-analytics", minLevel: 4 }, { skill: "excel" }, { skill: "bi-tools", minLevel: 2 }]);
  assert.deepEqual(unknown, ["Cooking"]);
});

await test("a bullet list under a Tasks heading works too", () => {
  const parsed = parseProject("# Mini project\n\n## Tasks\n- Write SQL queries (3h)\n- Build a Power BI dashboard - skills: Power BI (2); 2 hours\n\n## Notes\n- not a task\n");
  assert.equal(parsed.source, "list");
  assert.deepEqual(parsed.tasks.map((t) => [t.title, t.estimatedHours]), [["Write SQL queries", 3], ["Build a Power BI dashboard", 2]]);
  assert.deepEqual(parsed.tasks[1]!.requiredSkills, [{ skill: "bi-tools", minLevel: 2 }]);
});

await test("Word tables (mammoth HTML) become readable task rows", () => {
  const html = "<h1>Bank project</h1><table><tr><td><p><strong>Task</strong></p></td><td><p>Skills</p></td><td><p>Hours</p></td></tr>" +
    "<tr><td><p>Clean the data</p></td><td><p>Data cleaning (3)</p></td><td><p>3</p></td></tr></table>";
  const parsed = parseProject(htmlToText(html), "bank.docx");
  assert.equal(parsed.title, "Bank project");
  assert.deepEqual(parsed.tasks, [{ title: "Clean the data", detectFromText: false, requiredSkills: [{ skill: "data-cleaning", minLevel: 3 }], estimatedHours: 3 }]);
});

await test("AI extraction keeps only valid skills and levels", async () => {
  const fakeAI: LlmCaller = async () =>
    'Here: {"tasks":[{"title":"Model fraud","skills":[{"skill":"machine-learning","minLevel":4},{"skill":"juggling"}],"hours":5},{"title":""}]}';
  assert.deepEqual(await extractTasksWithAI("plain pdf text", fakeAI), [
    { title: "Model fraud", detectFromText: false, requiredSkills: [{ skill: "machine-learning", minLevel: 4 }], estimatedHours: 5 },
  ]);
});

await test("uploading the sample proposes 7 owners and leaves 1 for Alice, matching the proposal", async () => {
  const result = await uploadProject({ fileName: "ai-in-banking-proposal.md", data: new TextEncoder().encode(sample) }, { llm: null });
  assert.deepEqual(
    result.results.map((r) => r.assignee?.name ?? "REVIEW"),
    ["Bob", "Charlie", "Alice", "Alice", "Bob", "Charlie", "Charlie", "REVIEW"],
  );
  assert.ok(result.proposalId);
  assert.equal(result.card.actions[0]!.title, "Approve");
  assert.ok(result.card.body[1]!.text!.includes("8 tasks") && result.card.body[1]!.text!.includes("1 needs Alice to decide"));
  assert.ok(result.project.tasks.some((t) => t.name === "Excel results dashboard" && t.status === "unassigned"), "tasks wait for approval");
});

await test("POST /api/team/upload-project: approve puts owners on the board", async () => {
  const res = await call("POST /api/team/upload-project", { fileName: "plan.md", text: "# Plan\n\n| Task | Skills | Hours |\n| --- | --- | --- |\n| Write SQL queries | SQL (3) | 2 |\n" });
  const body = res.body as { proposalId: string; results: { assignee: { name: string } | null }[] };
  assert.equal(res.statusCode, 200);
  assert.equal(body.results[0]!.assignee?.name, "Charlie");
  const { resolveProposal, snapshot } = await import("../../src/state/projectState.js");
  resolveProposal(body.proposalId, "APPROVE");
  const task = snapshot().tasks.find((t) => t.name === "Write SQL queries")!;
  assert.equal(task.status, "in_progress");
  assert.equal(task.assigneeId, "usr_charlie");
});

await test("POST /api/team/upload-project accepts raw file bytes with an X-File-Name header", async () => {
  const res = new FakeRes();
  const bytes = new TextEncoder().encode("# Raw\n\n## Tasks\n- Build a Power BI dashboard - skills: Power BI (2); 2 hours\n");
  await routes.get("POST /api/team/upload-project")!({ body: bytes, header: (name) => (name === "x-file-name" ? encodeURIComponent("raw plan.md") : undefined) }, res);
  assert.equal(res.statusCode, 200);
  const body = res.body as { title: string; card: { body: { text?: string }[] } };
  assert.equal(body.title, "Raw");
  assert.ok(body.card.body[1]!.text!.includes("raw plan.md"));
});

await test("upload rejects empty files, unsupported types and files without tasks", async () => {
  assert.equal((await call("POST /api/team/upload-project", {})).statusCode, 400);
  const exe = await call("POST /api/team/upload-project", { fileName: "virus.exe", text: "x" });
  assert.match((exe.body as { error: string }).error, /not a supported file/);
  const none = await call("POST /api/team/upload-project", { fileName: "notes.txt", text: "Just some notes." });
  assert.match((none.body as { error: string }).error, /No tasks found/);
});

await test("Word or PDF without the extra packages gives install instructions", async () => {
  const res = await call("POST /api/team/upload-project", { fileName: "plan.pdf", text: "%PDF" });
  if (res.statusCode === 400) assert.match((res.body as { error: string }).error, /npm install mammoth unpdf|No tasks found|readable text/);
});

console.log(`\n${passed} tests passed`);
