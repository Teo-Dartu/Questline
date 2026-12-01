// Team roster: who is on the project, how strong each person is in each skill, and how much time they have.
// EDIT THIS FILE: each person confirms their own skill levels and hours below.
//
// Skill levels: 1 beginner · 2 basic · 3 intermediate · 4 advanced · 5 expert.
// Leave a skill out if the person doesn't have it.

import { getSkill, isSkillId, type Proficiency, type SkillId } from "./skills.js";

export interface TeamMember {
  /** Stable id the delegator returns, e.g. "member-1". */
  id: string;
  name: string;
  /** Teams / Outlook address, used to @mention or notify the assignee. */
  email?: string;
  role?: string;
  /** The project lead approves recommendations and decides tasks that go to manual review. */
  isLead?: boolean;
  skills: Partial<Record<SkillId, Proficiency>>;
  /**
   * Hours this person has confirmed they can still give the project (e.g. this week).
   * null means they haven't confirmed yet; the matcher won't assign them anything until they do.
   * After a person approves an assignment, use applyApproval() to subtract the task's hours.
   */
  availableHours: number | null;
  /**
   * Weekly schedule, written the way the Schedule Agent records chat availability:
   * freeTimes like "Wednesday afternoon" or "Friday", busyDays like "Monday".
   * Shown on the simulator's Project Board and Calendar when the team is loaded.
   */
  schedule?: { freeTimes: string[]; busyDays: string[] };
}

// Questline team. Each person fills in their own skills and hours.
// Skill ids you can use (see skills.ts for what each covers):
//   Programming:      python, sql, r, scripting, typescript
//   Analysis:         data-cleaning, statistics, machine-learning, predictive-analytics
//   Visualization/BI: bi-tools, excel, data-storytelling
//   Data engineering: relational-db, cloud-data-platforms, etl, cloud
//   AI/automation:    llm-agents, api-integrations, no-code-automation, microsoft-graph
//   Tools:            git, ide, project-tools
// Example:  skills: { python: 4, sql: 3, "data-cleaning": 5 },  availableHours: 6,
// The skills, levels and hours below were RANDOMLY ASSIGNED for testing and demos.
// Replace them with each person's real skills before using Questline for real work.
export const TEAM: TeamMember[] = [
  {
    id: "usr_alice",
    name: "Alice",
    // email: "",
    role: "Project lead",
    isLead: true,
    skills: {
      statistics: 5,
      "no-code-automation": 3,
      "data-cleaning": 3,
      "data-storytelling": 3,
      cloud: 3,
      etl: 3,
      r: 2,
      "bi-tools": 2,
    },
    availableHours: 6,
    schedule: { freeTimes: ["Monday evening", "Wednesday afternoon"], busyDays: ["Friday"] },
  },
  {
    id: "usr_bob",
    name: "Bob",
    // email: "",
    // role: "",
    skills: {
      "project-tools": 5,
      "predictive-analytics": 5,
      "api-integrations": 5,
      typescript: 5,
      "relational-db": 4,
      "cloud-data-platforms": 3,
      "machine-learning": 3,
      "microsoft-graph": 2,
    },
    availableHours: 5,
    schedule: { freeTimes: ["Tuesday afternoon", "Thursday evening"], busyDays: ["Monday"] },
  },
  {
    id: "usr_charlie",
    name: "Charlie",
    // email: "",
    // role: "",
    skills: {
      ide: 4,
      scripting: 4,
      excel: 4,
      "llm-agents": 4,
      sql: 4,
      python: 3,
      git: 3,
    },
    availableHours: 10,
    schedule: { freeTimes: ["Monday afternoon", "Wednesday", "Saturday morning"], busyDays: [] },
  },
];

/**
 * Checks a roster, including one loaded from JSON at runtime.
 * Returns a list of problems; an empty list means the roster is valid.
 */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function validateTeam(team: TeamMember[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const m of team) {
    if (!m.id) errors.push(`A member is missing an id (name: ${m.name ?? "?"}).`);
    if (seen.has(m.id)) errors.push(`Duplicate member id "${m.id}".`);
    seen.add(m.id);

    for (const [skill, level] of Object.entries(m.skills)) {
      if (!isSkillId(skill)) errors.push(`${m.name}: unknown skill "${skill}".`);
      if (!Number.isInteger(level) || (level as number) < 1 || (level as number) > 5) {
        errors.push(`${m.name}: skill "${skill}" has level ${level}; use 1–5.`);
      }
    }
    for (const time of [...(m.schedule?.freeTimes ?? []), ...(m.schedule?.busyDays ?? [])]) {
      if (!DAYS.includes(time.split(" ")[0]!)) errors.push(`${m.name}: schedule entry "${time}" must start with a day, e.g. "Wednesday afternoon".`);
    }
    if (m.availableHours !== null && !(m.availableHours >= 0)) {
      errors.push(`${m.name}: availableHours must be 0 or more, or null if not confirmed.`);
    }
  }
  const leads = team.filter((m) => m.isLead);
  if (leads.length > 1) errors.push(`Only one project lead allowed; found ${leads.map((m) => m.name).join(", ")}.`);
  return errors;
}

/**
 * Converts the roster to the shape the existing Delegator expects (src/types/delegator.ts):
 * { userId, name, skills: string[], availableHours: number }.
 * Skill names include the level, e.g. "Python (4/5)", so the Delegator's LLM can see proficiency.
 * Unconfirmed hours become 0, so the Delegator won't pick that person.
 */
export function toDelegatorRoster(
  team: TeamMember[] = TEAM,
): { userId: string; name: string; skills: string[]; availableHours: number }[] {
  return team.map((m) => ({
    userId: m.id,
    name: m.name,
    skills: Object.entries(m.skills)
      .sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
      .map(([id, level]) => `${getSkill(id as SkillId).name} (${level}/5)`),
    availableHours: m.availableHours ?? 0,
  }));
}

/** The project lead, or null if nobody is marked isLead. */
export function getProjectLead(team: TeamMember[]): TeamMember | null {
  return team.find((m) => m.isLead) ?? null;
}

/**
 * Call this after a person approves an assignment: returns a new roster with the task's hours
 * subtracted from that member. The roster you pass in is not changed.
 */
export function applyApproval(team: TeamMember[], memberId: string, hours: number): TeamMember[] {
  const member = team.find((m) => m.id === memberId);
  if (!member) throw new Error(`No team member with id "${memberId}".`);
  if (member.availableHours === null) throw new Error(`${member.name} has not confirmed their hours.`);
  return team.map((m) =>
    m.id === memberId ? { ...m, availableHours: Math.max(0, (m.availableHours ?? 0) - hours) } : m,
  );
}
