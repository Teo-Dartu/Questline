// Connects the skills matcher to the rest of the Questline agent.
//
// Your delegator or pipeline calls delegateTask() (one task) or delegateTasks() (a list from the parser).
// Each result says who is recommended, why, who approves it (the project lead), and includes a
// Teams-ready message. Nothing is assigned until the lead approves; then call approveAssignment().
//
// Groq: uses openai/gpt-oss-20b (the model in the README) through Node's built-in fetch, so no new
// libraries. Reads GROQ_API_KEY from the environment. Run with `tsx --env-file=.env ...` so it loads.
// No key, or a Groq error → the matcher's own pick is used and the result says so.

import { getSkill } from "./skills.js";
import { applyApproval, TEAM, type TeamMember } from "./team.js";
import {
  buildDelegationPrompt,
  recommendAssignee,
  resolveAssignee,
  type MatchOptions,
  type Recommendation,
  type TaskInput,
} from "./matcher.js";

export const GROQ_MODEL = process.env.QUESTLINE_MODEL?.trim() || "llama-3.1-8b-instant";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** Anything that takes a prompt and returns the model's text. Swap in a fake for tests. */
export type LlmCaller = (prompt: string) => Promise<string>;

/** Groq caller, or null when no API key is set. */
export function groqCaller(apiKey = process.env.GROQ_API_KEY, model = GROQ_MODEL): LlmCaller | null {
  if (!apiKey) return null;
  return async (prompt) => {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, temperature: 0, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) throw new Error(`Groq request failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content ?? "";
  };
}

export interface DelegationResult {
  /** "pending-approval": a recommendation waiting for the lead. "manual-review": the lead must decide. */
  status: "pending-approval" | "manual-review";
  task: string;
  estimatedHours: number;
  assignee: { id: string; name: string; email?: string } | null;
  approver: { id: string; name: string; email?: string } | null;
  requiredSkills: { skill: string; name: string; minLevel: number; source: "stated" | "detected" }[];
  reason: string;
  decidedBy: "llm" | "matcher";
  /** Top candidates, so the lead can pick someone else. */
  alternatives: { id: string; name: string; eligible: boolean; skillScore: number; reason: string }[];
  /** Markdown text ready to post in the Teams channel. */
  teamsMessage: string;
}

export interface DelegateOptions {
  team?: TeamMember[];
  /** LLM to use. Default: Groq if GROQ_API_KEY is set. Pass null to use the matcher only. */
  llm?: LlmCaller | null;
  match?: MatchOptions;
}

const person = (m: TeamMember | null) => (m ? { id: m.id, name: m.name, ...(m.email ? { email: m.email } : {}) } : null);

export function formatTeamsMessage(r: Omit<DelegationResult, "teamsMessage">): string {
  const skills = r.requiredSkills.length
    ? r.requiredSkills.map((s) => `${s.name} ≥ ${s.minLevel}`).join(", ")
    : "none detected";
  const lines = [`**Task:** ${r.task} (${r.estimatedHours}h)`, `**Skills needed:** ${skills}`];
  if (r.status === "pending-approval") {
    lines.push(`**Recommended:** ${r.assignee!.name}`, `**Why:** ${r.reason}`);
    if (r.approver) lines.push(`Waiting for approval from ${r.approver.name} (project lead).`);
  } else {
    lines.push(`**Needs manual review:** ${r.reason}`);
  }
  return lines.join("\n\n");
}

function toResult(rec: Recommendation, assignee: TeamMember | null, reason: string, decidedBy: "llm" | "matcher"): DelegationResult {
  const base: Omit<DelegationResult, "teamsMessage"> = {
    status: rec.status === "recommended" && assignee ? "pending-approval" : "manual-review",
    task: rec.task.title,
    estimatedHours: rec.estimatedHours,
    assignee: person(assignee),
    approver: person(rec.approver),
    requiredSkills: rec.requirements.map((r) => ({
      skill: r.skill,
      name: getSkill(r.skill).name,
      minLevel: r.minLevel,
      source: r.source,
    })),
    reason,
    decidedBy,
    alternatives: rec.candidates.map((c) => ({
      id: c.member.id,
      name: c.member.name,
      eligible: c.eligible,
      skillScore: c.skillScore,
      reason: c.reason,
    })),
  };
  return { ...base, teamsMessage: formatTeamsMessage(base) };
}

/** Recommends who should own one task. */
export async function delegateTask(task: TaskInput, options: DelegateOptions = {}): Promise<DelegationResult> {
  const team = options.team ?? TEAM;
  const llm = options.llm === undefined ? groqCaller() : options.llm;
  const rec = recommendAssignee(task, team, options.match);

  const prompt = llm ? buildDelegationPrompt(rec) : null;
  if (!llm || !prompt) return toResult(rec, rec.selected, rec.reason, "matcher");

  try {
    const chosen = resolveAssignee(await llm(prompt), rec);
    return toResult(rec, chosen.assignee, chosen.reason, chosen.source);
  } catch (err) {
    const note = `LLM unavailable (${(err as Error).message}); used the matcher's pick. ${rec.reason}`;
    return toResult(rec, rec.selected, note, "matcher");
  }
}

/**
 * Recommends a list of tasks (e.g. everything the parser pulled from one Teams message) in order.
 * Each recommendation tentatively takes hours from its assignee so later tasks see what's left.
 * The roster you pass in is not changed.
 */
export async function delegateTasks(tasks: TaskInput[], options: DelegateOptions = {}): Promise<DelegationResult[]> {
  let working = (options.team ?? TEAM).map((m) => ({ ...m, skills: { ...m.skills } }));
  const results: DelegationResult[] = [];
  for (const task of tasks) {
    const result = await delegateTask(task, { ...options, team: working });
    if (result.status === "pending-approval" && result.assignee) {
      const id = result.assignee.id;
      working = working.map((m) =>
        m.id === id ? { ...m, availableHours: (m.availableHours ?? 0) - result.estimatedHours } : m,
      );
    }
    results.push(result);
  }
  return results;
}

/** After the lead approves: returns a new roster with the task's hours taken from the assignee. */
export function approveAssignment(team: TeamMember[], result: DelegationResult, memberId = result.assignee?.id): TeamMember[] {
  if (!memberId) throw new Error(`"${result.task}" has no assignee; the lead must choose one.`);
  return applyApproval(team, memberId, result.estimatedHours);
}
