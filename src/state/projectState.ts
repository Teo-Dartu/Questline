/**
 * Project board persisted to data/projectState.json.
 * Assignment changes wait in pendingProposal until a card action approves them.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export type TaskStatus = 'unassigned' | 'in_progress' | 'completed';

export interface ProjectTask {
  id: string;
  name: string;
  status: TaskStatus;
  assigneeId?: string;
  parentId?: string;
}

export interface ProjectMeeting {
  id: string;
  title: string;
  day: string;
  attendees: string[];
}

export interface TeamMemberState {
  userId: string;
  name: string;
  skills: string[];
  freeHours: number | null;
  assignedTasks: string[];
  availabilityWindows: string[];
  blockedDays: string[];
  availableDays: string[];
}

export interface AssignmentProposal {
  memberId: string;
  memberName: string;
  taskId: string;
  taskName: string;
  reason: string;
}

export type ProposalStatus = 'pending_approval' | 'approved' | 'rejected';

export interface PendingProposal {
  id: string;
  status: ProposalStatus;
  action: 'PROPOSE_INITIAL_ASSIGNMENTS' | 'PROPOSE_TASK_REBALANCE' | 'PROPOSE_MEETING';
  summary: string;
  assignments: AssignmentProposal[];
  meeting?: { title: string; day: string; attendees: string[] };
}

const SKILL_GROUPS = [
  ['frontend', 'react', 'ui', 'css', 'tailwind'],
  ['api', 'rest', 'backend', 'node', 'express'],
  ['database', 'sql', 'postgres', 'postgresql', 'db'],
  ['docs', 'documentation', 'writing'],
  ['docker', 'container', 'devops']
];

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
}

function keysFor(taskName: string): string[] {
  const tokens = taskName.toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length > 1);
  const related = SKILL_GROUPS
    .filter(group => group.some(key => tokens.some(token => token.includes(key) || key.includes(token))))
    .flat();
  return [...new Set([...tokens, ...related])];
}

function taskFromName(name: string, taken: Set<string>): ProjectTask | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  let id = slug(trimmed);
  let suffix = 2;
  while (taken.has(id)) {
    id = `${slug(trimmed)}-${suffix}`;
    suffix += 1;
  }
  taken.add(id);
  return { id, name: trimmed, status: 'unassigned' };
}

let projectName = 'My Group Project';
let projectDeadline: string | null = null;
const tasks: ProjectTask[] = [];
const meetings: ProjectMeeting[] = [];
const team: TeamMemberState[] = [];
const proposals: PendingProposal[] = [];
const declinedAssignments: { userId: string; taskId: string }[] = [];
let loaded = false;

function stateFile(): string {
  return process.env.QUESTLINE_STATE_PATH?.trim() || resolve(process.cwd(), 'data/projectState.json');
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const file = stateFile();
    if (!existsSync(file)) return;
    const saved = JSON.parse(readFileSync(file, 'utf8')) as {
      name?: string;
      projectDeadline?: string | null;
      tasks?: ProjectTask[];
      meetings?: ProjectMeeting[];
      team?: TeamMemberState[];
      proposals?: PendingProposal[];
      declinedAssignments?: { userId: string; taskId: string }[];
    };
    if (saved.name) projectName = saved.name;
    projectDeadline = saved.projectDeadline ?? null;
    tasks.splice(0, tasks.length, ...(saved.tasks ?? []));
    meetings.splice(0, meetings.length, ...(saved.meetings ?? []).map(meeting => ({ ...meeting, attendees: [...(meeting.attendees ?? [])] })));
    team.splice(0, team.length, ...(saved.team ?? []).map(member => ({
      ...member,
      skills: [...(member.skills ?? [])],
      assignedTasks: [...(member.assignedTasks ?? [])],
      availabilityWindows: [...(member.availabilityWindows ?? [])],
      blockedDays: [...(member.blockedDays ?? [])],
      availableDays: [...(member.availableDays ?? [])]
    })));
    proposals.splice(0, proposals.length, ...(saved.proposals ?? []).map(proposal => ({
      ...proposal,
      assignments: [...(proposal.assignments ?? [])],
      meeting: proposal.meeting ? { ...proposal.meeting, attendees: [...proposal.meeting.attendees] } : undefined
    })));
    declinedAssignments.splice(0, declinedAssignments.length, ...(saved.declinedAssignments ?? []).filter(item => item.userId && item.taskId));
  } catch (error) {
    console.warn('[ProjectState] Could not read saved board:', error instanceof Error ? error.message : error);
  }
}

function persist() {
  const file = stateFile();
  mkdirSync(dirname(file), { recursive: true });
  const pending = [...proposals].reverse().find(proposal => proposal.status === 'pending_approval') ?? null;
  writeFileSync(file, JSON.stringify({
    name: projectName,
    milestone: 'Milestone 1',
    projectDeadline,
    tasks,
    meetings,
    team,
    proposals,
    declinedAssignments,
    pendingProposal: pending
  }, null, 2));
}

export function resetProjectState(options?: { projectName?: string; tasks?: string[] }) {
  ensureLoaded();
  projectName = options?.projectName?.trim() || 'My Group Project';
  projectDeadline = null;
  const taken = new Set<string>();
  const next = (options?.tasks ?? []).map(name => taskFromName(name, taken)).filter((task): task is ProjectTask => Boolean(task));
  tasks.splice(0, tasks.length, ...next);
  meetings.splice(0, meetings.length);
  team.splice(0, team.length);
  proposals.splice(0, proposals.length);
  declinedAssignments.splice(0, declinedAssignments.length);
  persist();
  return snapshot();
}

export function recordProjectFacts(facts: {
  deadline?: string;
  deliverables: string[];
  subtasks?: { parent: string; name: string }[];
  meetings?: { title: string; day: string }[];
}, senderName?: string) {
  ensureLoaded();
  if (facts.deadline) projectDeadline = facts.deadline;
  for (const name of facts.deliverables) addProjectTask(name);
  for (const subtask of facts.subtasks ?? []) addProjectTask(subtask.name, subtask.parent);
  for (const meeting of facts.meetings ?? []) {
    scheduleMeeting({ title: meeting.title, day: meeting.day, attendees: senderName ? [senderName] : [] });
  }
  persist();
}

export function addProjectTask(name: string, parentName?: string): ProjectTask | null {
  ensureLoaded();
  const parent = parentName ? ensureParentTask(parentName) : undefined;
  const task = taskFromName(name, new Set(tasks.map(item => item.id)));
  if (!task) return null;
  const existing = tasks.find(item => item.name.toLowerCase() === task.name.toLowerCase() && item.parentId === parent?.id);
  if (existing) return existing;
  if (parent) task.parentId = parent.id;
  tasks.push(task);
  persist();
  return task;
}

function ensureParentTask(name: string): ProjectTask | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const existing = tasks.find(item => item.name.toLowerCase() === trimmed.toLowerCase() && !item.parentId)
    ?? tasks.find(item => !item.parentId && (item.name.toLowerCase().includes(trimmed.toLowerCase()) || trimmed.toLowerCase().includes(item.name.toLowerCase())));
  if (existing) return existing;
  return addProjectTask(trimmed);
}

export function scheduleMeeting(meeting: { title: string; day: string; attendees?: string[] }): ProjectMeeting | null {
  ensureLoaded();
  const title = meeting.title.trim() || 'Group meeting';
  const day = meeting.day.trim() || 'Not set';
  const existing = meetings.find(item => item.title.toLowerCase() === title.toLowerCase() && item.day.toLowerCase() === day.toLowerCase());
  if (existing) {
    for (const name of meeting.attendees ?? []) {
      if (!existing.attendees.some(person => person.toLowerCase() === name.toLowerCase())) existing.attendees.push(name);
    }
    persist();
    return existing;
  }
  const created: ProjectMeeting = {
    id: slug(`${title}-${day}`),
    title,
    day,
    attendees: [...new Set(meeting.attendees ?? [])]
  };
  meetings.push(created);
  persist();
  return created;
}

export function ensureMember(name: string, senderId?: string): TeamMemberState {
  ensureLoaded();
  const trimmed = name.trim() || 'Teammate';
  const existing = team.find(person => person.name.toLowerCase() === trimmed.toLowerCase() || (senderId && person.userId === senderId));
  if (existing) return existing;
  const base = senderId?.trim() || `usr_${slug(trimmed).replace(/-/g, '_')}`;
  let userId = base;
  let suffix = 2;
  while (team.some(person => person.userId === userId)) {
    userId = `${base}_${suffix}`;
    suffix += 1;
  }
  const member: TeamMemberState = {
    userId,
    name: trimmed,
    skills: [],
    freeHours: null,
    assignedTasks: [],
    availabilityWindows: [],
    blockedDays: [],
    availableDays: []
  };
  team.push(member);
  persist();
  return member;
}

const HOURS_PER_TASK = 3;

export function snapshot() {
  ensureLoaded();
  const pendingProposal = [...proposals].reverse().find(proposal => proposal.status === 'pending_approval') ?? null;
  return {
    name: projectName,
    milestone: 'Milestone 1',
    projectDeadline,
    pendingProposal: pendingProposal ? { ...pendingProposal, assignments: [...pendingProposal.assignments] } : null,
    tasks: tasks.map(task => ({ ...task })),
    meetings: meetings.map(meeting => ({ ...meeting, attendees: [...meeting.attendees] })),
    team: team.map(member => ({
      ...member,
      skills: [...member.skills],
      assignedTasks: [...member.assignedTasks],
      availabilityWindows: [...member.availabilityWindows],
      blockedDays: [...member.blockedDays],
      availableDays: [...member.availableDays]
    }))
  };
}

export function rosterFromState() {
  return team.map(member => ({
    userId: member.userId,
    name: member.name,
    skills: [...member.skills],
    availableHours: member.freeHours
  }));
}

export function addSkills(userId: string, skills: string[]) {
  ensureLoaded();
  const member = team.find(person => person.userId === userId);
  if (!member) return;
  for (const skill of skills) {
    const cleaned = skill.trim();
    if (!cleaned) continue;
    if (!member.skills.some(existing => existing.toLowerCase() === cleaned.toLowerCase())) {
      member.skills.push(cleaned);
    }
  }
  persist();
}

export function setFreeHours(userId: string, hours: number) {
  ensureLoaded();
  const member = team.find(person => person.userId === userId);
  if (!member || Number.isNaN(hours)) return;
  member.freeHours = Math.max(0, hours);
  persist();
}

function sameDay(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function dayIsBlocked(day: string, blocked: string[]): boolean {
  return blocked.some(item => sameDay(item, day));
}

export function rememberAvailability(userId: string, details: { hours?: number | null; windows: string[]; blockedDays: string[]; availableDays?: string[] }) {
  ensureLoaded();
  const member = team.find(person => person.userId === userId);
  if (!member) return;
  if (typeof details.hours === 'number' && !Number.isNaN(details.hours)) {
    member.freeHours = Math.max(0, details.hours);
  }
  const incomingBlocked = details.blockedDays.map(day => day.trim()).filter(Boolean);
  if (incomingBlocked.length > 0) {
    for (const day of incomingBlocked) {
      if (!member.blockedDays.some(item => sameDay(item, day))) member.blockedDays.push(day);
    }
    member.availableDays = member.availableDays.filter(day => !dayIsBlocked(day, member.blockedDays));
    member.availabilityWindows = member.availabilityWindows.filter(window => !dayIsBlocked(window.split(' ')[0] ?? '', member.blockedDays));
    for (const window of details.windows) {
      const day = window.split(' ')[0] ?? '';
      if (!day || dayIsBlocked(day, member.blockedDays)) continue;
      if (!member.availabilityWindows.some(item => item.toLowerCase() === window.toLowerCase())) member.availabilityWindows.push(window);
      if (!member.availableDays.some(item => sameDay(item, day))) member.availableDays.push(day);
    }
    for (const day of details.availableDays ?? []) {
      if (!day || dayIsBlocked(day, member.blockedDays)) continue;
      if (!member.availableDays.some(item => sameDay(item, day))) member.availableDays.push(day);
    }
  } else {
    member.availabilityWindows = [...details.windows];
    member.blockedDays = [...details.blockedDays];
    const days = details.availableDays?.length
      ? details.availableDays
      : details.windows.map(window => window.split(' ')[0]);
    member.availableDays = [...new Set(days)].filter(day => !dayIsBlocked(day, member.blockedDays));
    member.availabilityWindows = member.availabilityWindows.filter(window => !dayIsBlocked(window.split(' ')[0] ?? '', member.blockedDays));
  }
  persist();
}

export function assignTask(taskId: string, userId: string) {
  ensureLoaded();
  const task = tasks.find(item => item.id === taskId);
  const member = team.find(person => person.userId === userId);
  if (!task || !member || task.status === 'completed') return;
  for (const person of team) {
    person.assignedTasks = person.assignedTasks.filter(name => name !== task.name);
  }
  task.status = 'in_progress';
  task.assigneeId = userId;
  if (!member.assignedTasks.includes(task.name)) member.assignedTasks.push(task.name);
  persist();
}

export function stageProposal(input: {
  action: PendingProposal['action'];
  summary: string;
  assignments?: AssignmentProposal[];
  meeting?: PendingProposal['meeting'];
}): PendingProposal {
  ensureLoaded();
  const proposal: PendingProposal = {
    id: `proposal_${Date.now()}_${proposals.length + 1}`,
    status: 'pending_approval',
    action: input.action,
    summary: input.summary,
    assignments: input.assignments ?? [],
    meeting: input.meeting
  };
  proposals.push(proposal);
  persist();
  return proposal;
}

export function resolveProposal(proposalId: string, action: 'APPROVE' | 'REJECT'): PendingProposal | null {
  ensureLoaded();
  const proposal = proposals.find(item => item.id === proposalId);
  if (!proposal || proposal.status !== 'pending_approval') return null;
  if (action === 'REJECT') {
    proposal.status = 'rejected';
    persist();
    return proposal;
  }
  proposal.status = 'approved';
  for (const assignment of proposal.assignments) assignTask(assignment.taskId, assignment.memberId);
  if (proposal.meeting) scheduleMeeting(proposal.meeting);
  persist();
  return proposal;
}

export function assignedTaskNames(userId: string): string[] {
  return [...(team.find(person => person.userId === userId)?.assignedTasks ?? [])];
}

export function hasDeclinedTask(userId: string, taskId: string): boolean {
  ensureLoaded();
  return declinedAssignments.some(item => item.userId === userId && item.taskId === taskId);
}

export function declineTask(userId: string, taskId: string) {
  ensureLoaded();
  if (!userId || !taskId || hasDeclinedTask(userId, taskId)) return;
  declinedAssignments.push({ userId, taskId });
  persist();
}

function memberUnavailable(member: TeamMemberState): boolean {
  if (member.freeHours === 0) return true;
  return member.blockedDays.length > 0 && member.availableDays.length === 0 && member.availabilityWindows.length === 0;
}

export function proposeInitialAssignments(): AssignmentProposal[] {
  const proposals: AssignmentProposal[] = [];
  const reserved = new Map<string, number>();

  for (const task of tasks.filter(item => item.status === 'unassigned')) {
    const keys = keysFor(task.name);
    const candidates = team
      .map(member => {
        const remaining = (member.freeHours ?? 0) - (reserved.get(member.userId) ?? 0);
        const skill = member.skills.find(name => keys.some(key => name.toLowerCase().includes(key)));
        return { member, remaining, skill };
      })
      .filter(candidate => candidate.remaining >= HOURS_PER_TASK && candidate.skill && !memberUnavailable(candidate.member) && !hasDeclinedTask(candidate.member.userId, task.id))
      .sort((a, b) => b.remaining - a.remaining);

    const pick = candidates[0];
    if (!pick?.skill) continue;
    const windows = pick.member.availabilityWindows.length ? ` Windows: ${pick.member.availabilityWindows.join(', ')}.` : '';
    const blocked = pick.member.blockedDays.length ? ` Blocked: ${pick.member.blockedDays.join(', ')}.` : '';
    proposals.push({
      memberId: pick.member.userId,
      memberName: pick.member.name,
      taskId: task.id,
      taskName: task.name,
      reason: `${pick.member.name} offered ${pick.skill} and has about ${pick.member.freeHours ?? 0} open hours.${windows}${blocked}`
    });
    reserved.set(pick.member.userId, (reserved.get(pick.member.userId) ?? 0) + HOURS_PER_TASK);
  }

  return proposals;
}

export function nextAssignee(taskId: string, exceptUserId: string): TeamMemberState | undefined {
  ensureLoaded();
  const task = tasks.find(item => item.id === taskId);
  if (!task) return undefined;
  const keys = keysFor(task.name);
  const open = team.filter(member => member.userId !== exceptUserId && !memberUnavailable(member) && (member.freeHours ?? 0) > 0 && !hasDeclinedTask(member.userId, taskId));
  return open.find(member => member.skills.some(name => keys.some(key => name.toLowerCase().includes(key)))) ?? open[0];
}

export function taskIdForLabel(label: string): string | undefined {
  const lower = label.toLowerCase();
  return tasks.find(task => {
    const keys = keysFor(task.name);
    return task.name.toLowerCase() === lower
      || task.name.toLowerCase().includes(lower)
      || lower.includes(task.name.toLowerCase())
      || keys.some(key => lower.includes(key));
  })?.id;
}
