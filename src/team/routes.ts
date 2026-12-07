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
//   POST /api/team/upload-project  a project file (.md, .txt, .docx, .pdf); Questline proposes owners for its tasks
//   GET  /api/chat-feed?after=N    shared chat for the simulator, so every open browser sees the same messages
//   POST /api/chat-feed            body: { clientId, items: [ { kind, senderName?, text?, card?, proposalId? } ] }
//   POST /api/chat-feed/clear      empties the shared chat (Reset Board calls it)
//
// Hours are kept in memory and reset to team.ts when the server restarts.

import express, { type Express, type Request, type Response } from "express";
import { TEAM, applyApproval, validateTeam, type TeamMember } from "./team.js";
import { delegateTask, delegateTasks, type LlmCaller } from "./delegate.js";
import type { TaskInput } from "./matcher.js";
import { loadTeamOntoBoard } from "./seedBoard.js";
import { MAX_UPLOAD_BYTES, uploadProject } from "./projectUpload.js";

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

  // Simulator: upload a project file (.md, .txt, .docx or .pdf); Questline assigns its tasks.
  // Send the file itself as application/octet-stream with its name in an X-File-Name header,
  // or JSON { fileName, text } for plain text.
  app.post(
    "/api/team/upload-project",
    express.raw({ type: "application/octet-stream", limit: MAX_UPLOAD_BYTES }),
    async (req: Request, res: Response) => {
      const body = req.body as unknown;
      let fileName = decodeURIComponent(req.header("x-file-name") ?? "") || "project.md";
      let data: Uint8Array | null = null;
      if (body instanceof Uint8Array) {
        data = body;
      } else if (body && typeof body === "object" && typeof (body as { text?: unknown }).text === "string") {
        const json = body as { fileName?: unknown; text: string };
        if (typeof json.fileName === "string" && json.fileName.trim()) fileName = json.fileName.trim();
        data = new TextEncoder().encode(json.text);
      }
      if (!data || data.length === 0) {
        res.status(400).json({ error: "Upload a file, or send { fileName, text }." });
        return;
      }
      try {
        res.json(await uploadProject({ fileName, data }, { llm: options.llm }));
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    },
  );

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

  // Simulator: one shared chat, so a message typed in one browser shows up in every other one.
  // Kept in memory like the hours above, so it is empty again after a restart.
  type FeedItem = { id: number; clientId: string; kind: "user" | "card" | "error"; senderName?: string; text?: string; card?: unknown; proposalId?: string };
  const feed: FeedItem[] = [];
  let nextId = 1;
  let epoch = Date.now();

  app.get("/api/chat-feed", (req: Request, res: Response) => {
    const after = Number(req.query.after) || 0;
    res.json({ epoch, items: feed.filter((item) => item.id > after) });
  });

  app.post("/api/chat-feed", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { clientId?: unknown; items?: unknown };
    const clientId = typeof body.clientId === "string" ? body.clientId.slice(0, 64) : "";
    const items = Array.isArray(body.items) ? body.items.slice(0, 5) : [];
    for (const raw of items as Array<Record<string, unknown>>) {
      const kind = (["user", "card", "error"] as const).find((k) => k === raw?.kind);
      if (!kind) continue;
      feed.push({
        id: nextId++,
        clientId,
        kind,
        senderName: typeof raw.senderName === "string" ? raw.senderName.slice(0, 80) : undefined,
        text: typeof raw.text === "string" ? raw.text.slice(0, 4000) : undefined,
        card: kind === "card" ? raw.card : undefined,
        proposalId: kind === "card" && typeof raw.proposalId === "string" ? raw.proposalId.slice(0, 100) : undefined,
      });
    }
    if (feed.length > 200) feed.splice(0, feed.length - 200);
    res.json({ epoch, lastId: nextId - 1 });
  });

  app.post("/api/chat-feed/clear", (_req: Request, res: Response) => {
    feed.splice(0, feed.length);
    epoch = Date.now();
    res.json({ epoch });
  });
}

// Re-exported so a caller can also use the single-task helper directly.
export { delegateTask };
