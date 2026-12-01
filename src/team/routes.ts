// Express endpoints for the skills system. Register them in src/server.ts:
//
//   import { registerTeamRoutes } from "./team/routes.js";
//   app.use(express.json());          // skip if server.ts already has it
//   registerTeamRoutes(app);
//
// Endpoints
//   GET  /api/team             roster, current hours, and any roster problems
//   POST /api/team/recommend   body: one task  { title, description?, requiredSkills?, estimatedHours? }
//                              or a list       { tasks: [ ... ] }
//   POST /api/team/approve     body: { memberId, hours }  (the lead approved; subtracts the hours)
//   POST /api/team/load-board  puts the team's names, skills and schedule on the simulator's Project Board
//
// Hours are kept in memory and reset to team.ts when the server restarts.

import type { Express, Request, Response } from "express";
import { TEAM, applyApproval, validateTeam, type TeamMember } from "./team.js";
import { delegateTask, delegateTasks, type LlmCaller } from "./delegate.js";
import type { TaskInput } from "./matcher.js";
import { loadTeamOntoBoard } from "./seedBoard.js";

export function registerTeamRoutes(app: Express, options: { llm?: LlmCaller | null } = {}): void {
  let team: TeamMember[] = TEAM.map((m) => ({ ...m, skills: { ...m.skills } }));

  app.get("/api/team", (_req: Request, res: Response) => {
    res.json({ team, problems: validateTeam(team) });
  });

  app.post("/api/team/recommend", async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Partial<TaskInput> & { tasks?: TaskInput[] };
    const tasks = Array.isArray(body.tasks) ? body.tasks : [body as TaskInput];
    if (!tasks.length || tasks.some((t) => !t || typeof t.title !== "string" || !t.title.trim())) {
      res.status(400).json({ error: "Each task needs a title." });
      return;
    }
    try {
      const results = await delegateTasks(tasks, { team, llm: options.llm });
      res.json(Array.isArray(body.tasks) ? { results } : results[0]);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Simulator: put the team's names, skills and schedule on the Project Board.
  app.post("/api/team/load-board", (_req: Request, res: Response) => {
    res.json(loadTeamOntoBoard());
  });

  app.post("/api/team/approve", (req: Request, res: Response) => {
    const { memberId, hours } = (req.body ?? {}) as { memberId?: string; hours?: number };
    if (typeof memberId !== "string" || typeof hours !== "number" || hours < 0) {
      res.status(400).json({ error: "Send { memberId, hours } with hours as a number of 0 or more." });
      return;
    }
    try {
      team = applyApproval(team, memberId, hours);
      res.json({ member: team.find((m) => m.id === memberId) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });
}

// Re-exported so a caller can also use the single-task helper directly.
export { delegateTask };
