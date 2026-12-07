// Recommends the right person for a task. A person approves the recommendation before anything goes to Teams.
//
// Flow: Teams request → parser → requirementsFor() → recommendAssignee() → (optional) LLM picks among the
//       eligible people → resolveAssignee() → human approval → applyApproval() → assign in Teams.
//
// A member is ELIGIBLE only if:
//   1. they meet every required skill at its minimum level,
//   2. they have confirmed their available hours, and
//   3. their available hours cover the task's estimated hours.
// Eligible members are ranked by skill score (proficiency points ÷ maximum possible × 100),
// then by remaining hours. If nobody is eligible, the task goes to MANUAL REVIEW with the closest match shown;
// the matcher never recommends an unqualified person.

import { getSkill, isSkillId, PROFICIENCY_LABELS, SKILLS, type Proficiency, type SkillId } from "./skills.js";
import { getProjectLead, type TeamMember } from "./team.js";

export const DEFAULT_MIN_LEVEL: Proficiency = 2;
export const DEFAULT_TASK_HOURS = 2;

export interface SkillRequirement {
  skill: SkillId;
  minLevel: Proficiency;
  /** "stated" = from the parser or user; "detected" = found in the task text by keyword. */
  source: "stated" | "detected";
}

export interface TaskInput {
  id?: string;
  title: string;
  description?: string;
  /** From the parser. A bare skill id uses the default minimum level. */
  requiredSkills?: (SkillId | { skill: SkillId; minLevel?: Proficiency })[];
  /** Estimated hours to finish the task. Defaults to DEFAULT_TASK_HOURS. */
  estimatedHours?: number;
  /** Per-task override of MatchOptions.detectFromText, e.g. false when an uploaded file lists the skills. */
  detectFromText?: boolean;
}

export interface MatchOptions {
  /** Minimum level for skills that don't state one. Default 2 (basic). */
  defaultMinLevel?: Proficiency;
  /** Hours assumed when a task has no estimate. Default 2. */
  defaultTaskHours?: number;
  /** Also detect skills from the task text. Default true. Set false if the parser always lists skills. */
  detectFromText?: boolean;
  /** How many candidates to keep in the result and show the LLM. Default 3. */
  topN?: number;
}

export interface SkillGap {
  skill: SkillId;
  has: number;
  needs: Proficiency;
}

export interface Candidate {
  member: TeamMember;
  eligible: boolean;
  /** 0–100: proficiency points on the required skills ÷ maximum possible points. */
  skillScore: number;
  meetsSkills: boolean;
  availabilityConfirmed: boolean;
  hasCapacity: boolean;
  gaps: SkillGap[];
  reason: string;
}

export type RecommendationStatus = "recommended" | "manual-review";

export interface Recommendation {
  task: TaskInput;
  requirements: SkillRequirement[];
  estimatedHours: number;
  /** "recommended" still needs a person's approval before the task is assigned. */
  status: RecommendationStatus;
  selected: TeamMember | null;
  /** Closest person when status is "manual-review", so the reviewer has a starting point. */
  closestMatch: Candidate | null;
  candidates: Candidate[];
  /** Who approves a "recommended" task or decides a "manual-review" one: the project lead. */
  approver: TeamMember | null;
  reason: string;
}

// ── Skill detection ─────────────────────────────────────────────────────

export interface DetectedSkill {
  skill: SkillId;
  matchedKeywords: string[];
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Keywords match whole words only, so "r" never matches inside "report".
const KEYWORD_PATTERNS: { skill: SkillId; keyword: string; re: RegExp }[] = SKILLS.flatMap((s) =>
  s.keywords.map((k) => ({
    skill: s.id as SkillId,
    keyword: k,
    re: new RegExp(`(?<![a-z0-9])${escapeRegex(k.toLowerCase())}(?![a-z0-9])`, "i"),
  })),
);

export function detectSkills(text: string): DetectedSkill[] {
  const found = new Map<SkillId, string[]>();
  for (const { skill, keyword, re } of KEYWORD_PATTERNS) {
    if (re.test(text)) {
      const list = found.get(skill) ?? [];
      list.push(keyword);
      found.set(skill, list);
    }
  }
  return [...found].map(([skill, matchedKeywords]) => ({ skill, matchedKeywords }));
}

/** Combines the parser's stated skills with skills detected in the task text. */
export function requirementsFor(task: TaskInput, options: MatchOptions = {}): SkillRequirement[] {
  const defaultMin = options.defaultMinLevel ?? DEFAULT_MIN_LEVEL;
  const reqs = new Map<SkillId, SkillRequirement>();

  for (const r of task.requiredSkills ?? []) {
    const skill = typeof r === "string" ? r : r.skill;
    // The parser's output isn't type-checked at runtime, so check the id here.
    if (!isSkillId(skill)) throw new Error(`Unknown skill "${skill}" in task "${task.title}".`);
    const minLevel = (typeof r === "string" ? undefined : r.minLevel) ?? defaultMin;
    const existing = reqs.get(skill);
    if (!existing || minLevel > existing.minLevel) reqs.set(skill, { skill, minLevel, source: "stated" });
  }

  if (task.detectFromText ?? options.detectFromText ?? true) {
    for (const d of detectSkills(`${task.title} ${task.description ?? ""}`)) {
      if (!reqs.has(d.skill)) reqs.set(d.skill, { skill: d.skill, minLevel: defaultMin, source: "detected" });
    }
  }
  return [...reqs.values()];
}

// ── Matching ────────────────────────────────────────────────────────────

function hoursFor(task: TaskInput, options: MatchOptions): number {
  return task.estimatedHours ?? options.defaultTaskHours ?? DEFAULT_TASK_HOURS;
}

function describeCandidate(c: Omit<Candidate, "reason">, reqs: SkillRequirement[], hours: number): string {
  const parts: string[] = [];
  const met = reqs.filter((r) => !c.gaps.some((g) => g.skill === r.skill));
  if (met.length) {
    parts.push(
      "meets " +
        met
          .map((r) => `${getSkill(r.skill).name} (${PROFICIENCY_LABELS[c.member.skills[r.skill]!]}, needs ${r.minLevel})`)
          .join(", "),
    );
  }
  if (c.gaps.length) {
    parts.push(
      "short on " +
        c.gaps.map((g) => `${getSkill(g.skill).name} (has ${g.has}, needs ${g.needs})`).join(", "),
    );
  }
  if (!reqs.length) parts.push("no specific skills required");
  if (!c.availabilityConfirmed) parts.push("hours not confirmed");
  else if (!c.hasCapacity) parts.push(`only ${c.member.availableHours}h available, task needs ${hours}h`);
  else parts.push(`${c.member.availableHours}h available for a ${hours}h task`);
  return parts.join("; ");
}

/** Scores every member and sorts them: eligible first, then skill score, then remaining hours. */
export function evaluateCandidates(task: TaskInput, team: TeamMember[], options: MatchOptions = {}): Candidate[] {
  const reqs = requirementsFor(task, options);
  const hours = hoursFor(task, options);

  return team
    .map((member): Candidate => {
      const gaps: SkillGap[] = reqs
        .filter((r) => (member.skills[r.skill] ?? 0) < r.minLevel)
        .map((r) => ({ skill: r.skill, has: member.skills[r.skill] ?? 0, needs: r.minLevel }));
      const points = reqs.reduce((sum, r) => sum + (member.skills[r.skill] ?? 0), 0);
      const skillScore = reqs.length ? Math.round((points / (reqs.length * 5)) * 100) : 100;
      const availabilityConfirmed = member.availableHours !== null;
      const hasCapacity = availabilityConfirmed && member.availableHours! >= hours;
      const base = {
        member,
        meetsSkills: gaps.length === 0,
        availabilityConfirmed,
        hasCapacity,
        eligible: gaps.length === 0 && hasCapacity,
        skillScore,
        gaps,
      };
      return { ...base, reason: describeCandidate(base, reqs, hours) };
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        Number(b.meetsSkills) - Number(a.meetsSkills) ||
        b.skillScore - a.skillScore ||
        (b.member.availableHours ?? -1) - (a.member.availableHours ?? -1) ||
        a.gaps.length - b.gaps.length,
    );
}

export function recommendAssignee(task: TaskInput, team: TeamMember[], options: MatchOptions = {}): Recommendation {
  const topN = options.topN ?? 3;
  const requirements = requirementsFor(task, options);
  const estimatedHours = hoursFor(task, options);
  const candidates = evaluateCandidates(task, team, options);
  const best = candidates[0];
  const approver = getProjectLead(team);
  const base = { task, requirements, estimatedHours, candidates: candidates.slice(0, topN), approver };

  if (best?.eligible) {
    return {
      ...base,
      status: "recommended",
      selected: best.member,
      closestMatch: null,
      reason: `${best.member.name}: ${best.reason}. Highest skill score (${best.skillScore}) among eligible members.`,
    };
  }

  let reason: string;
  if (!best) reason = "The team roster is empty.";
  else if (!candidates.some((c) => c.meetsSkills)) {
    reason = "No one meets all the skill requirements.";
  } else {
    reason = "Qualified members don't have enough confirmed hours.";
  }
  return {
    ...base,
    status: "manual-review",
    selected: null,
    closestMatch: best ?? null,
    reason:
      (best ? `${reason} Closest match: ${best.member.name} (${best.reason}).` : reason) +
      (approver ? ` ${approver.name} (project lead) to decide.` : ""),
  };
}

/**
 * Recommends a batch of tasks in order. Each recommendation tentatively takes hours from the
 * recommended person so the next task sees what's left. Nothing is final until a person approves
 * each one and you call applyApproval(). The roster you pass in is not changed.
 */
export function recommendBatch(tasks: TaskInput[], team: TeamMember[], options: MatchOptions = {}): Recommendation[] {
  let working = team.map((m) => ({ ...m, skills: { ...m.skills } }));
  return tasks.map((task) => {
    const rec = recommendAssignee(task, working, options);
    if (rec.status === "recommended" && rec.selected) {
      const id = rec.selected.id;
      working = working.map((m) =>
        m.id === id ? { ...m, availableHours: (m.availableHours ?? 0) - rec.estimatedHours } : m,
      );
      rec.selected = team.find((m) => m.id === id)!;
    }
    if (rec.approver) rec.approver = team.find((m) => m.id === rec.approver!.id)!;
    return rec;
  });
}

// ── LLM step ────────────────────────────────────────────────────────────

/** Summary of the team's skills and hours, e.g. for the delegator's system prompt. */
export function buildTeamContext(team: TeamMember[]): string {
  return team
    .map((m) => {
      const skills = Object.entries(m.skills)
        .sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
        .map(([s, lvl]) => `${getSkill(s as SkillId).name}=${lvl}`)
        .join(", ");
      const hours = m.availableHours === null ? "hours not confirmed" : `${m.availableHours}h available`;
      return `- id: ${m.id} | ${m.name}${m.role ? ` (${m.role})` : ""} | ${hours} | skills: ${skills}`;
    })
    .join("\n");
}

/**
 * Builds a prompt that asks the LLM (Groq openai/gpt-oss-20b) to choose among the ELIGIBLE members only.
 * Returns null when the task is in manual review: there is nobody for the LLM to choose.
 */
export function buildDelegationPrompt(rec: Recommendation): string | null {
  const eligible = rec.candidates.filter((c) => c.eligible);
  if (rec.status !== "recommended" || !eligible.length) return null;

  const needs = rec.requirements.length
    ? rec.requirements.map((r) => `${getSkill(r.skill).name} ≥ ${r.minLevel}`).join(", ")
    : "none stated";

  return [
    "You recommend which team member should own a group-project task. A person approves your choice afterwards.",
    "Skill levels: 1 beginner, 2 basic, 3 intermediate, 4 advanced, 5 expert.",
    "",
    `Task: ${rec.task.title}`,
    rec.task.description ? `Details: ${rec.task.description}` : "",
    `Skills needed: ${needs}`,
    `Estimated hours: ${rec.estimatedHours}`,
    "",
    "Eligible members (all meet the skill and hour requirements), ranked by the matcher:",
    ...eligible.map(
      (c, i) => `${i + 1}. ${c.member.id} (${c.member.name}) skill score ${c.skillScore}: ${c.reason}`,
    ),
    "",
    'Reply with JSON only: {"assigneeId": "<member id from the list>", "reason": "<one sentence>"}.',
    "Choose only from the list. Prefer #1 unless the task details give a clear reason to choose someone else.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * Reads the LLM's reply and returns an eligible member.
 * If the reply is malformed or names someone who isn't eligible, it uses the matcher's pick instead.
 */
export function resolveAssignee(
  llmReply: string,
  rec: Recommendation,
): { assignee: TeamMember | null; reason: string; source: "llm" | "matcher" } {
  if (rec.status !== "recommended") return { assignee: null, reason: rec.reason, source: "matcher" };

  const match = llmReply.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as { assigneeId?: unknown; reason?: unknown };
      const chosen = rec.candidates.find((c) => c.eligible && c.member.id === parsed.assigneeId);
      if (chosen) return { assignee: chosen.member, reason: String(parsed.reason ?? chosen.reason), source: "llm" };
    } catch {
      // fall through to the matcher's pick
    }
  }
  return { assignee: rec.selected, reason: `Matcher's pick: ${rec.reason}`, source: "matcher" };
}
