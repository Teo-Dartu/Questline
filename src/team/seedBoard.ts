// Loads the team from src/team/team.ts onto the simulator's Project Board:
// names, skills and weekly schedule. Uses the same state functions the agents use
// when someone says "I know SQL" or "I'm free Wednesday afternoon" in chat.

import { addSkills, ensureMember, rememberAvailability, snapshot } from "../state/projectState.js";
import { getSkill, type SkillId } from "./skills.js";
import { TEAM, type TeamMember } from "./team.js";

/** Skill names, strongest first, e.g. ["SQL", "Excel (advanced)"]. */
export function boardSkills(member: TeamMember): string[] {
  return Object.entries(member.skills)
    .sort(([, a], [, b]) => (b ?? 0) - (a ?? 0))
    .map(([id]) => getSkill(id as SkillId).name);
}

/**
 * Adds each member to the board (or updates them if they already joined through chat)
 * and returns the new board. Safe to run more than once: skills are not duplicated.
 */
export function loadTeamOntoBoard(team: TeamMember[] = TEAM) {
  for (const m of team) {
    const member = ensureMember(m.name, m.id);
    addSkills(member.userId, boardSkills(m));
    const freeTimes = m.schedule?.freeTimes ?? [];
    rememberAvailability(member.userId, {
      hours: m.availableHours,
      windows: freeTimes,
      blockedDays: m.schedule?.busyDays ?? [],
      availableDays: [...new Set(freeTimes.map((time) => time.split(" ")[0]!))],
    });
  }
  return snapshot();
}
