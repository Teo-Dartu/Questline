// Reads an uploaded project file (Markdown, text, Word or PDF), finds its tasks, and has
// Questline assign them with the skills matcher (and Groq, when GROQ_API_KEY is set).
// The result is a normal proposal: nothing changes on the board until someone clicks Approve.
//
// Task formats it understands, best first:
//   1. A table with a Task column, plus optional Skills and Hours columns:
//        | Task | Skills | Hours |
//        | Clean the data | Data cleaning (3), Python | 3 |
//      "(3)" is the minimum level, 1 to 5. Word (.docx) tables work the same way.
//   2. A bullet or numbered list under a heading such as "Tasks" or "Work plan".
//   3. Anything else, including most PDFs: the Groq model extracts the tasks (needs GROQ_API_KEY).
//
// Word and PDF need two extra packages, loaded only when such a file is uploaded:
//   npm install mammoth unpdf

import { addProjectTask, snapshot, stageProposal, type AssignmentProposal } from "../state/projectState.js";
import { delegateTasks, groqCaller, type DelegationResult, type LlmCaller } from "./delegate.js";
import type { TaskInput } from "./matcher.js";
import { loadTeamOntoBoard } from "./seedBoard.js";
import { SKILLS, isSkillId, type Proficiency, type SkillId } from "./skills.js";
import { TEAM, getProjectLead, type TeamMember } from "./team.js";

export const UPLOAD_TYPES = [".md", ".markdown", ".txt", ".docx", ".pdf"];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_TASKS = 30;

export interface ParsedProject {
  title: string;
  tasks: TaskInput[];
  warnings: string[];
  /** Where the tasks came from. */
  source: "table" | "list" | "ai" | "none";
}

// ── File to text ────────────────────────────────────────────────────────

function extension(fileName: string): string {
  return fileName.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
}

async function loadOptional(name: string): Promise<any> {
  try {
    return await import(name);
  } catch {
    throw new Error(`Reading this file type needs the "${name}" package. In the project folder run: npm install mammoth unpdf`);
  }
}

function decodeHtml(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Turns Word's HTML (from mammoth) into Markdown-like text, keeping headings, lists and tables. */
export function htmlToText(html: string): string {
  let out = html.replace(/<table[\s\S]*?<\/table>/gi, (table) => {
    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((row) =>
      [...row[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => decodeHtml(cell[1] ?? "").replace(/\|/g, "/")),
    );
    if (!rows.length) return "\n";
    const lines = rows.map((cells) => `| ${cells.join(" | ")} |`);
    lines.splice(1, 0, `| ${rows[0]!.map(() => "---").join(" | ")} |`);
    return `\n${lines.join("\n")}\n`;
  });
  out = out
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, text: string) => `\n# ${decodeHtml(text)}\n`)
    .replace(/<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>/gi, (_m, text: string) => `\n## ${decodeHtml(text)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, text: string) => `\n- ${decodeHtml(text)}\n`)
    .replace(/<\/p>|<br\s*\/?>/gi, "\n");
  return out
    .split("\n")
    .map((line) => (line.trim().startsWith("|") ? line.trim() : line.startsWith("#") || line.startsWith("- ") ? line : decodeHtml(line)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Extracts the text of an uploaded file. */
export async function fileToText(fileName: string, data: Uint8Array): Promise<string> {
  const ext = extension(fileName);
  if (ext === ".md" || ext === ".markdown" || ext === ".txt") return new TextDecoder().decode(data);
  if (ext === ".docx") {
    const mod = await loadOptional("mammoth");
    const mammoth = mod.default ?? mod;
    const result = await mammoth.convertToHtml({ buffer: Buffer.from(data) });
    return htmlToText(String(result.value ?? ""));
  }
  if (ext === ".pdf") {
    const mod = await loadOptional("unpdf");
    const unpdf = mod.getDocumentProxy ? mod : mod.default;
    const pdf = await unpdf.getDocumentProxy(new Uint8Array(data));
    const { text } = await unpdf.extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n") : String(text ?? "");
  }
  throw new Error(`"${fileName}" is not a supported file. Upload one of: ${UPLOAD_TYPES.join(", ")}.`);
}

// ── Text to tasks ───────────────────────────────────────────────────────

const STOP_WORDS = new Set(["and", "with", "the", "of", "a", "an", "for", "in"]);
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").split(" ").filter((w) => w && !STOP_WORDS.has(w));

/** "Data cleaning", "excel", "Power BI" or a skill id → the skill id, or null if it is not in the catalog. */
export function matchSkill(label: string): SkillId | null {
  const cleaned = label.trim().toLowerCase();
  if (isSkillId(cleaned)) return cleaned;
  const wanted = words(cleaned);
  if (!wanted.length) return null;
  for (const skill of SKILLS) {
    const have = words(skill.name);
    if (wanted.every((w) => have.includes(w))) return skill.id as SkillId;
  }
  return null;
}

/** "Python (3), SQL ≥ 2; Excel" → required skills, plus any names not in the catalog. */
export function parseSkillsCell(cell: string): { skills: { skill: SkillId; minLevel?: Proficiency }[]; unknown: string[] } {
  const skills: { skill: SkillId; minLevel?: Proficiency }[] = [];
  const unknown: string[] = [];
  for (const part of cell.split(/[,;]/).map((p) => p.trim()).filter(Boolean)) {
    const level = part.match(/(?:\(|≥|>=|:|level)\s*([1-5])\s*\)?\s*$/i);
    const name = level ? part.slice(0, level.index).trim() : part;
    const skill = matchSkill(name);
    if (!skill) {
      unknown.push(name);
      continue;
    }
    if (!skills.some((s) => s.skill === skill)) {
      skills.push(level ? { skill, minLevel: Number(level[1]) as Proficiency } : { skill });
    }
  }
  return { skills, unknown };
}

const cleanCell = (text: string) => text.replace(/\*\*|__|`/g, "").trim();
const splitRow = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isSeparator = (cells: string[]) => cells.every((c) => /^:?-{2,}:?$/.test(c));
const hoursIn = (text: string) => {
  const match = text.match(/(\d+(?:\.\d+)?)/);
  const hours = match ? Number(match[1]) : NaN;
  return hours > 0 ? hours : undefined;
};

function toTask(title: string, skillsText: string | undefined, hoursText: string | undefined, warnings: string[]): TaskInput | null {
  const name = cleanCell(title).replace(/^\d+[.)]?\s+/, "").trim();
  if (!name || /^-+$/.test(name)) return null;
  const { skills, unknown } = skillsText ? parseSkillsCell(cleanCell(skillsText)) : { skills: [], unknown: [] };
  if (unknown.length) warnings.push(`"${name}": skills not in the catalog were ignored (${unknown.join(", ")}).`);
  const task: TaskInput = { title: name, detectFromText: skills.length === 0 };
  if (skills.length) task.requiredSkills = skills;
  const hours = hoursText ? hoursIn(hoursText) : undefined;
  if (hours !== undefined) task.estimatedHours = hours;
  return task;
}

function tasksFromTables(lines: string[], warnings: string[]): TaskInput[] {
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.trim().startsWith("|")) continue;
    const block: string[] = [];
    while (i < lines.length && lines[i]!.trim().startsWith("|")) block.push(lines[i++]!);
    const header = splitRow(block[0]!).map((c) => cleanCell(c).toLowerCase());
    const taskCol = header.findIndex((h) => /task|deliverable|activit/.test(h));
    if (taskCol < 0) continue;
    const skillCol = header.findIndex((h) => /skill/.test(h));
    const hourCol = header.findIndex((h) => /hour|effort/.test(h));
    const tasks = block
      .slice(1)
      .map(splitRow)
      .filter((cells) => !isSeparator(cells))
      .map((cells) => toTask(cells[taskCol] ?? "", skillCol >= 0 ? cells[skillCol] : undefined, hourCol >= 0 ? cells[hourCol] : undefined, warnings))
      .filter((task): task is TaskInput => task !== null);
    if (tasks.length) return tasks;
  }
  return [];
}

function tasksFromList(lines: string[], warnings: string[]): TaskInput[] {
  const start = lines.findIndex((line) => /^#{1,6}\s/.test(line) && /task|work ?plan|deliverable|activit/i.test(line));
  if (start < 0) return [];
  const tasks: TaskInput[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    const item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)/)?.[1];
    if (!item) continue;
    const skills = item.match(/skills?:\s*([^;|]+)/i)?.[1];
    const hours = item.match(/(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)\b/i)?.[0];
    const title = item.split(/\s+[—–-]\s+|\s*\(|\s+skills?:/i)[0] ?? item;
    const task = toTask(title, skills, hours, warnings);
    if (task) tasks.push(task);
  }
  return tasks;
}

/** Finds the project title and tasks in a file's text, without the AI. */
export function parseProject(text: string, fileName = "project"): ParsedProject {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const heading = lines.find((line) => /^#\s+\S/.test(line));
  const title = heading ? cleanCell(heading.replace(/^#\s+/, "")) : fileName.replace(/\.[^.]+$/, "");
  const warnings: string[] = [];
  let tasks = tasksFromTables(lines, warnings);
  let source: ParsedProject["source"] = tasks.length ? "table" : "none";
  if (!tasks.length) {
    tasks = tasksFromList(lines, warnings);
    if (tasks.length) source = "list";
  }
  if (tasks.length > MAX_TASKS) {
    warnings.push(`Only the first ${MAX_TASKS} of ${tasks.length} tasks were used.`);
    tasks = tasks.slice(0, MAX_TASKS);
  }
  return { title, tasks, warnings, source };
}

/** Asks the LLM to list the tasks when the file has no table or task list (e.g. most PDFs). */
export async function extractTasksWithAI(text: string, llm: LlmCaller): Promise<TaskInput[]> {
  const prompt = [
    "Extract the work tasks from this project document.",
    `Skill ids you may use: ${SKILLS.map((s) => `${s.id} (${s.name})`).join(", ")}.`,
    'Reply with JSON only: {"tasks":[{"title":"...","skills":[{"skill":"<skill id>","minLevel":3}],"hours":3}]}',
    `At most ${MAX_TASKS} tasks. Use an empty skills list if none fit. Give hours only if the document states them.`,
    "",
    "Document:",
    text.slice(0, 12000),
  ].join("\n");
  const json = (await llm(prompt)).match(/\{[\s\S]*\}/)?.[0];
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  const items = (parsed as { tasks?: unknown }).tasks;
  if (!Array.isArray(items)) return [];
  return items
    .flatMap((item): TaskInput[] => {
      const t = item as { title?: unknown; skills?: unknown; hours?: unknown };
      if (typeof t.title !== "string" || !t.title.trim()) return [];
      const skills = (Array.isArray(t.skills) ? t.skills : []).flatMap((s) => {
        const entry = s as { skill?: unknown; minLevel?: unknown };
        if (typeof entry.skill !== "string" || !isSkillId(entry.skill)) return [];
        const level = Number(entry.minLevel);
        return [Number.isInteger(level) && level >= 1 && level <= 5 ? { skill: entry.skill, minLevel: level as Proficiency } : { skill: entry.skill }];
      });
      const task: TaskInput = { title: t.title.trim(), detectFromText: skills.length === 0 };
      if (skills.length) task.requiredSkills = skills;
      if (typeof t.hours === "number" && t.hours > 0) task.estimatedHours = t.hours;
      return [task];
    })
    .slice(0, MAX_TASKS);
}

// ── Upload: file → tasks → matcher → proposal card ──────────────────────

export interface UploadResult {
  title: string;
  source: ParsedProject["source"];
  warnings: string[];
  proposalId: string | null;
  results: DelegationResult[];
  /** Same card shape the chat pipeline returns; the simulator shows it with Approve / Reject. */
  card: ReturnType<typeof buildCard>;
  project: ReturnType<typeof snapshot>;
}

function buildCard(title: string, summary: string, results: DelegationResult[], warnings: string[], proposalId: string | null, leadName: string) {
  const facts = results.map((r) => ({
    title: r.task,
    value:
      r.status === "pending-approval" && r.assignee
        ? `${r.assignee.name} · ${r.estimatedHours}h${r.decidedBy === "llm" ? " · chosen with AI" : ""}`
        : `Needs ${leadName} to decide · ${r.reason.split(". ")[0]}`,
  }));
  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: `Project uploaded: ${title}`, weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: summary, wrap: true },
      { type: "FactSet", facts },
      {
        type: "TextBlock",
        text: ["Matched by skill level and confirmed hours. Approve to put these owners on the Project Board.", ...warnings].join(" "),
        wrap: true,
        isSubtle: true,
      },
    ],
    actions: proposalId
      ? [
          { type: "Action.Submit", title: "Approve", data: { action: "approve", proposalId } },
          { type: "Action.Submit", title: "Reject", data: { action: "reject", proposalId } },
        ]
      : [{ type: "Action.Submit", title: "Acknowledge", data: { action: "acknowledge" } }],
  };
}

export async function uploadProject(
  input: { fileName: string; data: Uint8Array },
  options: { llm?: LlmCaller | null; team?: TeamMember[] } = {},
): Promise<UploadResult> {
  const llm = options.llm === undefined ? groqCaller() : options.llm;
  const team = options.team ?? TEAM;
  const text = await fileToText(input.fileName, input.data);
  if (!text.trim()) throw new Error(`"${input.fileName}" has no readable text.`);

  const parsed = parseProject(text, input.fileName);
  if (!parsed.tasks.length && llm) {
    try {
      const tasks = await extractTasksWithAI(text, llm);
      if (tasks.length) Object.assign(parsed, { tasks, source: "ai" });
    } catch (error) {
      parsed.warnings.push(`The AI could not read the tasks (${(error as Error).message}).`);
    }
  }
  if (!parsed.tasks.length) {
    throw new Error(
      'No tasks found. Add a table with Task, Skills and Hours columns, or a bullet list under a "Tasks" heading.' +
        (llm ? "" : " With GROQ_API_KEY set in .env, the AI can also find tasks in plain text and PDFs."),
    );
  }

  // Make sure the team is on the board, then add the tasks and match them.
  const board = loadTeamOntoBoard(team);
  const boardTasks = parsed.tasks.map((task) => addProjectTask(task.title));
  const results = await delegateTasks(parsed.tasks, { team, llm });

  const assignments: AssignmentProposal[] = [];
  results.forEach((result, i) => {
    const task = boardTasks[i];
    const member = board.team.find((m) => m.name === result.assignee?.name);
    if (result.status === "pending-approval" && task && member) {
      assignments.push({ memberId: member.userId, memberName: member.name, taskId: task.id, taskName: task.name, reason: result.reason });
    }
  });
  const reviews = results.length - assignments.length;
  const leadName = getProjectLead(team)?.name ?? "the project lead";
  const summary =
    `Questline read ${results.length} tasks from ${input.fileName} and proposes owners for ${assignments.length}.` +
    (reviews ? ` ${reviews} ${reviews === 1 ? "needs" : "need"} ${leadName} to decide.` : "");
  const proposal = assignments.length ? stageProposal({ action: "PROPOSE_INITIAL_ASSIGNMENTS", summary, assignments }) : null;

  return {
    title: parsed.title,
    source: parsed.source,
    warnings: parsed.warnings,
    proposalId: proposal?.id ?? null,
    results,
    card: buildCard(parsed.title, summary, results, parsed.warnings, proposal?.id ?? null, leadName),
    project: snapshot(),
  };
}
