// Run with: npm run test:skills
import assert from "node:assert/strict";
import {
  TEAM as REAL_TEAM,
  validateTeam,
  getProjectLead,
  applyApproval,
  detectSkills,
  requirementsFor,
  recommendAssignee,
  recommendBatch,
  buildDelegationPrompt,
  resolveAssignee,
  type TeamMember,
} from "../../src/team/index.js";

// Fixed sample roster so the tests don't change when the real roster in src/team/team.ts is filled in.
const TEAM: TeamMember[] = [
  {
    id: "member-1",
    name: "Member 1",
    role: "Agent / backend lead",
    skills: { typescript: 4, "llm-agents": 4, "api-integrations": 4, "microsoft-graph": 3, scripting: 4, python: 3, git: 4, ide: 4 },
    availableHours: 6,
  },
  {
    id: "member-2",
    name: "Member 2",
    role: "Data analyst",
    skills: { python: 4, sql: 4, "data-cleaning": 5, statistics: 4, excel: 4, "relational-db": 3 },
    availableHours: 8,
  },
  {
    id: "member-3",
    name: "Member 3",
    role: "Modeling",
    skills: { python: 5, "machine-learning": 5, "predictive-analytics": 4, statistics: 4, r: 3, "cloud-data-platforms": 3 },
    availableHours: 5,
  },
  {
    id: "member-4",
    name: "Member 4",
    role: "BI and presentation",
    skills: { "bi-tools": 5, "data-storytelling": 5, excel: 4, "no-code-automation": 3, "project-tools": 4, sql: 2 },
    availableHours: null,
  },
];

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

// ── Roster ──
test("real Questline roster is valid", () => {
  assert.deepEqual(validateTeam(REAL_TEAM), []);
  assert.deepEqual(REAL_TEAM.map((m) => m.name), ["Alice", "Bob", "Charlie"]);
});

test("Alice is the project lead and approves recommendations", () => {
  assert.equal(getProjectLead(REAL_TEAM)?.name, "Alice");
  const rec = recommendAssignee({ title: "Set up AWS", requiredSkills: [{ skill: "cloud", minLevel: 5 }] }, REAL_TEAM);
  assert.equal(rec.status, "manual-review");
  assert.equal(rec.approver?.id, "usr_alice");
  assert.ok(rec.reason.includes("Alice (project lead) to decide"));
});

test("only one project lead allowed", () => {
  const twoLeads = REAL_TEAM.map((m) => ({ ...m, isLead: true }));
  assert.ok(validateTeam(twoLeads).some((e) => e.includes("Only one project lead")));
});

test("sample roster is valid", () => {
  assert.deepEqual(validateTeam(TEAM), []);
});

test("validateTeam catches bad skills, levels and hours", () => {
  const bad = [{ ...TEAM[0], skills: { cooking: 3, python: 9 }, availableHours: -1 }] as unknown as TeamMember[];
  const errors = validateTeam(bad);
  assert.ok(errors.some((e) => e.includes('unknown skill "cooking"')));
  assert.ok(errors.some((e) => e.includes("level 9")));
  assert.ok(errors.some((e) => e.includes("availableHours")));
});

// ── Requirements ──
test("detects skills from task text, whole words only", () => {
  assert.ok(detectSkills("Build a Power BI dashboard with DAX").some((d) => d.skill === "bi-tools"));
  assert.ok(!detectSkills("Write the final report").some((d) => d.skill === "r"));
});

test("stated min levels win over the default", () => {
  const reqs = requirementsFor({ title: "Clean data in Python", requiredSkills: [{ skill: "python", minLevel: 4 }] });
  assert.equal(reqs.find((r) => r.skill === "python")?.minLevel, 4);
  assert.equal(reqs.find((r) => r.skill === "data-cleaning")?.source, "detected");
});

// ── Recommendation ──
test("recommends a qualified member with enough hours", () => {
  const rec = recommendAssignee(
    {
      title: "Clean customer dataset",
      estimatedHours: 3,
      requiredSkills: [
        { skill: "python", minLevel: 3 },
        { skill: "data-cleaning", minLevel: 3 },
      ],
    },
    TEAM,
  );
  assert.equal(rec.status, "recommended");
  assert.equal(rec.selected?.id, "member-2");
});

test("Teams/Graph integration goes to the backend member", () => {
  const rec = recommendAssignee(
    { title: "Connect the Teams webhook to Microsoft Graph in TypeScript", estimatedHours: 3 },
    TEAM,
  );
  assert.equal(rec.selected?.id, "member-1");
});

test("rejects a member without enough hours", () => {
  const rec = recommendAssignee(
    { title: "Train a classification model", estimatedHours: 6, requiredSkills: [{ skill: "machine-learning", minLevel: 4 }] },
    TEAM,
  );
  assert.equal(rec.status, "manual-review");
  assert.equal(rec.closestMatch?.member.id, "member-3");
  assert.ok(rec.reason.includes("enough confirmed hours"));
});

test("rejects a member whose hours aren't confirmed", () => {
  const rec = recommendAssignee(
    { title: "Build a dashboard", estimatedHours: 2, requiredSkills: [{ skill: "bi-tools", minLevel: 4 }] },
    TEAM,
  );
  assert.equal(rec.status, "manual-review");
  assert.ok(rec.closestMatch?.reason.includes("hours not confirmed"));
});

test("sends tasks nobody is qualified for to manual review", () => {
  const rec = recommendAssignee({ title: "Configure AWS infrastructure", estimatedHours: 5, requiredSkills: ["cloud"] }, TEAM);
  assert.equal(rec.status, "manual-review");
  assert.equal(rec.selected, null);
  assert.ok(rec.reason.includes("No one meets"));
});

test("does not recommend someone below the minimum level", () => {
  // member-4 has SQL 2, but hours unconfirmed; member-2 has SQL 4. Require 5: nobody qualifies.
  const rec = recommendAssignee({ title: "Optimize SQL queries", requiredSkills: [{ skill: "sql", minLevel: 5 }] }, TEAM);
  assert.equal(rec.status, "manual-review");
});

// ── Batch and approval ──
test("batch uses up hours as it goes", () => {
  const tasks = [1, 2].map((i) => ({
    title: `Data cleaning part ${i}`,
    estimatedHours: 5,
    requiredSkills: [{ skill: "data-cleaning" as const, minLevel: 4 as const }],
  }));
  const [first, second] = recommendBatch(tasks, TEAM);
  assert.equal(first!.selected?.id, "member-2");
  assert.equal(second!.status, "manual-review", "member-2 has only 3h left after the first task");
  assert.equal(TEAM.find((m) => m.id === "member-2")!.availableHours, 8, "original roster unchanged");
});

test("applyApproval subtracts hours", () => {
  const updated = applyApproval(TEAM, "member-2", 3);
  assert.equal(updated.find((m) => m.id === "member-2")!.availableHours, 5);
  assert.throws(() => applyApproval(TEAM, "member-4", 1), /not confirmed/);
});

// ── LLM step ──
test("prompt lists only eligible members", () => {
  const rec = recommendAssignee({ title: "Write SQL joins for the orders table", estimatedHours: 2 }, TEAM);
  const prompt = buildDelegationPrompt(rec)!;
  assert.ok(prompt.includes("member-2"));
  assert.ok(!prompt.includes("member-4"), "member-4 hasn't confirmed hours");
});

test("no prompt for manual-review tasks", () => {
  const rec = recommendAssignee({ title: "Set up AWS", requiredSkills: ["cloud"] }, TEAM);
  assert.equal(buildDelegationPrompt(rec), null);
});

test("resolveAssignee accepts an eligible choice and rejects others", () => {
  const rec = recommendAssignee({ title: "Python script to automate JSON export", estimatedHours: 2 }, TEAM);
  const ok = resolveAssignee(`{"assigneeId":"${rec.candidates.find((c) => c.eligible)!.member.id}"}`, rec);
  assert.equal(ok.source, "llm");
  const bad = resolveAssignee('{"assigneeId":"member-4"}', rec);
  assert.equal(bad.source, "matcher");
  assert.equal(bad.assignee?.id, rec.selected?.id);
});

console.log(`\n${passed} tests passed`);
