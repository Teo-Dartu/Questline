/**
 * Central Delegator Orchestrator for Questline.
 * Evaluates multi-agent facts and returns a gated rebalance decision.
 */

import { DelegatorInputContext, DelegatorDecision, RebalanceSeverity } from '../../types/delegator.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';
import { assignedTaskNames, declineTask, hasDeclinedTask, nextAssignee, proposeInitialAssignments, resolveProposal, snapshot, stageProposal, taskIdForLabel } from '../../state/projectState.js';
import { clarificationQuestion, isScheduleObject } from '../../tools/availability.js';
import { assignedTaskNames, proposeInitialAssignments, snapshot, stageProposal, taskIdForLabel } from '../../state/projectState.js';
import { clarificationQuestion } from '../../tools/availability.js';
import { rateLimitError, resolveLlm } from '../../tools/llmConfig.js';

const DELEGATOR_SYSTEM_PROMPT = `You are the Delegator Orchestrator for Questline, an autonomous team management system.
Your job is to evaluate objective status reports from sub-agents (Schedule, Skills, Progress) alongside a raw team chat message and make an executive rebalancing judgment.

Input facts use these fields:
- schedule.freeHoursToday, schedule.availableDays, schedule.estimatedHours, schedule.needsClarification, schedule.activeConstraints
- skills.proficiencies, skills.reportedFriction
- progress.criticalPathStatus ("on_track" | "at_risk" | "delayed"), progress.blockedTasks[].taskId
- teamRoster[].userId, skills, availableHours

Evaluation Rules:
1. RUPTURE: If freeHoursToday is 0 OR blockedTasks is non-empty OR criticalPathStatus is "at_risk" or "delayed", set rebalanceProposed to true and requiresApproval to true. Set taskId to the blocked task. A side question does not cancel this reassignment.
2. CANDIDATE SELECTION: Choose reassignedTo from teamRoster where availableHours > 0 and skills overlap the blocked work. Do not assign the sender.
3. SKILLS PAIRING: Only when the sender is available, blockedTasks is empty, and the critical path is "on_track", set rebalanceProposed to false, fill suggestedPairing, and set requiresApproval to true.
4. HUMAN-IN-THE-LOOP: Any task reassignment or pairing sets requiresApproval to true.
5. STATUS QUO: Only when criticalPathStatus is "on_track", blockedTasks is empty, freeHoursToday is not 0, reportedFriction is empty, and nobody volunteered or asked who can take a task, set rebalanceProposed to false and requiresApproval to false. Unknown free hours are not a rupture.
6. KICKOFF CLAIMS: If skills.proficiencies contains "Volunteered:", assign that task to the sender when their availableHours > 0, otherwise to another roster member whose skills match. If pairingPreferences contains "Open task:" or reportedFriction contains "Does not know:", propose the available member whose skills match and set rebalanceProposed and requiresApproval to true.
7. AMBIGUOUS AVAILABILITY: If schedule.needsClarification is true, do not assign a critical-path task. Ask whether they have about 3–4 hours on schedule.availableDays[0], or more.

Output JSON only:
{
  "rebalanceProposed": boolean,
  "severity": "low" | "medium" | "high" | "critical",
  "actionSummary": "Brief summary of the intervention",
  "reassignedTo": "userId or null",
  "taskId": "taskId or null",
  "suggestedPairing": { "mentor": "userId", "mentee": "userId", "topic": "topic" } or null,
  "rationale": "Factual justification",
  "requiresApproval": boolean
}`;

const SEVERITIES: RebalanceSeverity[] = ['low', 'medium', 'high', 'critical'];

function asSeverity(value: unknown): RebalanceSeverity {
  return SEVERITIES.includes(value as RebalanceSeverity) ? value as RebalanceSeverity : 'low';
}

function ensureAssignment(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const { message, schedule, progress, teamRoster } = context;
  const blocked = progress.blockedTasks[0];
  const senderUnavailable = schedule.freeHoursToday === 0;
  const pathThreatened = senderUnavailable || progress.criticalPathStatus !== 'on_track' || progress.blockedTasks.length > 0;
  const ownsWork = assignedTaskNames(message.senderId).length > 0;
  const reportedBlock = progress.blockedTasks.length > 0;
  const replacement = teamRoster?.find(member => member.userId !== message.senderId && (member.availableHours ?? 0) > 0);
  const chosen = teamRoster?.find(member => member.userId === decision.reassignedTo);
  const chosenCanTake = Boolean(chosen && chosen.userId !== message.senderId && (chosen.availableHours ?? 0) > 0);

  if (pathThreatened && (senderUnavailable || reportedBlock) && (ownsWork || reportedBlock)) {
    decision.rebalanceProposed = true;
    decision.requiresApproval = true;
    if (!decision.taskId && blocked) decision.taskId = blocked.taskId;
    if (!chosenCanTake && replacement) decision.reassignedTo = replacement.userId;
    if (decision.severity === 'low') decision.severity = 'high';
    if (decision.reassignedTo) {
      const lead = teamRoster?.find(member => member.userId === decision.reassignedTo);
      decision.actionSummary = `Reassign ${decision.taskId || 'the blocked work'} from ${message.senderName} to ${lead?.name || decision.reassignedTo}.`;
    }
    decision.action = 'PROPOSE_TASK_REBALANCE';
    decision.proposalId = stageRebalance(message.senderId, decision.reassignedTo, decision.actionSummary);
    return decision;
  }

  if (schedule.estimatedHours === 0 && !ownsWork && !reportedBlock) {
    decision.action = 'NO_ACTION';
    decision.rebalanceProposed = false;
    decision.requiresApproval = false;
    decision.actionSummary = `${message.senderName} is blocked, so no task was assigned.`;
    decision.rationale = 'Swamped, sick, or otherwise unavailable maps to 0 hours.';
    return decision;
  }

  if (schedule.needsClarification) {
    const day = schedule.availableDays?.[0] ?? 'that day';
    decision.action = 'ASK_CLARIFICATION';
    decision.rebalanceProposed = false;
    decision.requiresApproval = false;
    decision.reassignedTo = undefined;
    decision.assignments = undefined;
    decision.severity = 'low';
    decision.actionSummary = clarificationQuestion(day);
    decision.rationale = `${message.senderName} named ${day} without saying whether that is a short block or a longer window, so no critical-path task was assigned.`;
    return decision;
  }

  if (isTaskDecline(context)) return declineAssignments(context, decision);
  if (proposesMeeting(message.rawText)) return acknowledgeMeetingProposal(context, decision);

  const declinedDays = schedule.blockedDays ?? [];
  const stillFree = schedule.availableDays ?? [];
  if (declinedDays.length > 0 && stillFree.length === 0) {
    return proposeMeeting(context, decision);
  }

  if (decision.suggestedPairing) {
    decision.requiresApproval = true;
  }
  const volunteered = context.skills.proficiencies.some(item => item.startsWith('Volunteered:'));
  if (schedule.estimatedHours == null && !volunteered) {
    const meeting = proposeMeeting(context, decision);
    if (meeting.action === 'PROPOSE_MEETING') return meeting;
  }
  return proposeMeeting(context, proposeKickoff(context, applyClaimProposal(context, decision)));
}

function memberFreeOn(member: { blockedDays: string[]; availableDays: string[]; availabilityWindows: string[] }, day: string): boolean {
  const key = day.toLowerCase();
  if (member.blockedDays.some(item => item.toLowerCase() === key)) return false;
  return member.availableDays.some(item => item.toLowerCase() === key)
    || member.availabilityWindows.some(window => window.toLowerCase().startsWith(key));
}

function bestOverlap(excludeDays: string[]): { day: string; names: string[] } | null {
  const excluded = new Set(excludeDays.map(day => day.toLowerCase()));
  const team = snapshot().team;
  const candidates = new Set<string>();
  for (const member of team) {
    for (const day of member.availableDays) {
      if (!excluded.has(day.toLowerCase()) && memberFreeOn(member, day)) candidates.add(day);
    }
  }
  let best: { day: string; names: string[] } | null = null;
  for (const day of candidates) {
    const names = team.filter(member => memberFreeOn(member, day)).map(member => member.name);
    if (names.length >= 2 && (!best || names.length > best.names.length)) best = { day, names };
  }
  return best;
}

function stageMeeting(decision: DelegatorDecision, day: string, names: string[]): DelegatorDecision {
  const ordered = [...names].sort((a, b) => a.localeCompare(b));
  const who = ordered.length === 2
    ? `${ordered[0]} and ${ordered[1]} are both available ${day}.`
    : `${ordered.slice(0, -1).join(', ')} and ${ordered[ordered.length - 1]} are both available ${day}.`;
  const summary = `${who} Proposing project sync on ${day}.`;
  const proposal = stageProposal({
    action: 'PROPOSE_MEETING',
    summary,
    meeting: { title: 'Group meeting', day, attendees: ordered }
  });
  decision.proposalId = proposal.id;
  decision.action = 'PROPOSE_MEETING';
  decision.rebalanceProposed = false;
  decision.requiresApproval = true;
  decision.reassignedTo = undefined;
  decision.assignments = undefined;
  decision.suggestedPairing = undefined;
  decision.actionSummary = summary;
  decision.rationale = summary;
  return decision;
}

function proposesMeeting(text: string): boolean {
  if (/\b(?:can(?:not|'t)|cannot|unable to|won'?t|will not|no longer)\b/i.test(text)) return false;
  return /\b(?:let'?s|lets|we should|should we|can we|propose[ds]?|proposing|need to|have to|want to)\b[\s\S]{0,48}?\b(?:meet|meeting|sync)\b|\b(?:have|schedule|set up|setup|hold|call)\b[\s\S]{0,24}?\ba\s+meeting\b|\bmeeting\s+(?:this|next)\s+week\b|\bsync up\b/i.test(text);
}

function acknowledgeMeetingProposal(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const blockedNow = context.schedule.blockedDays ?? [];
  const stated = (context.schedule.availableDays ?? []).filter(day =>
    !blockedNow.some(blocked => blocked.toLowerCase() === day.toLowerCase())
  );
  let best: { day: string; names: string[] } | null = null;
  if (stated.length > 0) {
    for (const day of stated) {
      const names = snapshot().team.filter(member => memberFreeOn(member, day)).map(member => member.name);
      if (names.length >= 2 && (!best || names.length > best.names.length)) best = { day, names };
    }
  } else {
    best = bestOverlap([]);
  }
  if (best) {
    const staged = stageMeeting(decision, best.day, best.names);
    staged.actionSummary = `${context.message.senderName} proposed a meeting. ${staged.actionSummary}`;
    staged.rationale = staged.actionSummary;
    return staged;
  }
  decision.action = 'ASK_CLARIFICATION';
  decision.rebalanceProposed = false;
  decision.requiresApproval = false;
  decision.proposalId = undefined;
  decision.reassignedTo = undefined;
  decision.assignments = undefined;
  decision.suggestedPairing = undefined;
  decision.severity = 'low';
  decision.actionSummary = `${context.message.senderName} proposed a meeting. When can everyone meet?`;
  decision.rationale = decision.actionSummary;
  return decision;
}

function proposeMeeting(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const blockedNow = context.schedule.blockedDays ?? [];
  const stated = (context.schedule.availableDays ?? []).filter(day =>
    !blockedNow.some(blocked => blocked.toLowerCase() === day.toLowerCase())
  );
  if (blockedNow.length > 0 && stated.length === 0 && decision.action !== 'PROPOSE_TASK_REBALANCE') {
    const pending = snapshot().pendingProposal;
    const pendingDay = pending?.meeting?.day;
    if (pending?.meeting && pendingDay && blockedNow.some(day => day.toLowerCase() === pendingDay.toLowerCase())) {
      resolveProposal(pending.id, 'REJECT');
    }
    const exclude = [...blockedNow];
    if (pendingDay && pendingDay !== 'Not set' && !exclude.some(day => day.toLowerCase() === pendingDay.toLowerCase())) {
      exclude.push(pendingDay);
    }
    const alternative = bestOverlap(exclude);
    if (alternative) return stageMeeting(decision, alternative.day, alternative.names);
    const list = blockedNow.length === 1 ? blockedNow[0] : blockedNow.join(', ');
    decision.action = 'ASK_CLARIFICATION';
    decision.rebalanceProposed = false;
    decision.requiresApproval = false;
    decision.proposalId = undefined;
    decision.reassignedTo = undefined;
    decision.assignments = undefined;
    decision.suggestedPairing = undefined;
    decision.severity = 'low';
    decision.actionSummary = `${context.message.senderName} is unavailable on ${list}. When else can everyone meet?`;
    decision.rationale = decision.actionSummary;
    return decision;
  }

  if (decision.action === 'PROPOSE_TASK_REBALANCE') return decision;
  if ((decision.assignments ?? []).length > 0) return decision;
  if (stated.length === 0) return decision;

  let best: { day: string; names: string[] } | null = null;
  for (const day of stated) {
    const names = snapshot().team.filter(member => memberFreeOn(member, day)).map(member => member.name);
    if (names.length >= 2 && (!best || names.length > best.names.length)) best = { day, names };
  }
  if (!best) return decision;
  return stageMeeting(decision, best.day, best.names);
}

function stageRebalance(fromUserId: string, toUserId: string | undefined, summary: string): string | undefined {
  if (!toUserId) return undefined;
  const member = snapshot().team.find(person => person.userId === toUserId);
  const assignments = assignedTaskNames(fromUserId).flatMap(taskName => {
    const taskId = taskIdForLabel(taskName);
    if (!taskId || !member) return [];
    return [{ memberId: member.userId, memberName: member.name, taskId, taskName, reason: summary }];
  });
  return stageProposal({ action: 'PROPOSE_TASK_REBALANCE', summary, assignments }).id;
}

function statedWindows(schedule: DelegatorInputContext['schedule']): string[] {
  if (schedule.availableWindows?.length) return schedule.availableWindows;
  return schedule.availableDays ?? [];
}

function acknowledgeDays(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const days = statedWindows(context.schedule);
  const volunteered = context.skills.proficiencies.some(item => item.startsWith('Volunteered:'));
  if (!days.length || volunteered || decision.action === 'PROPOSE_TASK_REBALANCE' || decision.action === 'PROPOSE_MEETING') {
    if (!volunteered && !decision.suggestedPairing && decision.action !== 'PROPOSE_TASK_REBALANCE' && decision.action !== 'PROPOSE_MEETING') {
      decision.rebalanceProposed = false;
    }
    return decision;
  }
  const list = days.length === 1 ? days[0] : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`;
  decision.action = 'NO_ACTION';
  decision.rebalanceProposed = false;
  decision.requiresApproval = false;
  decision.reassignedTo = undefined;
  decision.assignments = undefined;
  decision.actionSummary = `${context.message.senderName} is free ${list}.`;
  decision.rationale = 'Those days were saved on the board. Hours were not stated, so no task was assigned.';
  return decision;
}

function isTaskDecline(context: DelegatorInputContext): boolean {
  const volunteered = context.skills.proficiencies.some(item => item.startsWith('Volunteered:'));
  if (volunteered) return false;
  const text = context.message.rawText;
  const declinedWork = text.match(/\b(?:can(?:not|'t)|cannot)\s+(?:do|take|handle|finish|own|complete)\s+(.+)/i);
  if (declinedWork && !isScheduleObject(declinedWork[1]) && !/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|meeting)\b/i.test(declinedWork[1])) return true;
  if (/\b(?:unable to|no longer able|not able to)\b/i.test(text)) return true;
  const namesADay = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|meeting)\b/i.test(text);
  if (/\bunavailable\b/i.test(text) && !namesADay) return true;
  return (context.schedule.blockedDays?.length ?? 0) > 0 && (context.schedule.availableDays?.length ?? 0) === 0 && !namesADay;
}

function tasksBeingDeclined(context: DelegatorInputContext): { id: string; name: string; assigneeId?: string }[] {
  const board = snapshot();
  const named = context.message.rawText.match(/\b(?:do|take|handle|finish|own|complete)\s+(?:the\s+|that\s+|this\s+)?([^.?!,]+)/i);
  const label = named?.[1]?.trim() ?? '';
  const vague = !label || /^(?:that|it|this|that task|the task|this task)$/i.test(label);
  if (!vague) {
    const taskId = taskIdForLabel(label);
    const task = board.tasks.find(item => item.id === taskId);
    if (task) return [task];
  }
  const pending = board.pendingProposal?.assignments.filter(item => item.memberId === context.message.senderId) ?? [];
  if (pending.length > 0) {
    return pending.flatMap(item => {
      const task = board.tasks.find(candidate => candidate.id === item.taskId);
      return task ? [task] : [];
    });
  }
  return board.tasks.filter(task => task.assigneeId === context.message.senderId);
}

function declineAssignments(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const senderId = context.message.senderId;
  const declined = tasksBeingDeclined(context);
  for (const task of declined) declineTask(senderId, task.id);
  const pending = snapshot().pendingProposal;
  if (pending && pending.action !== 'PROPOSE_MEETING' && pending.assignments.some(item => item.memberId === senderId && (declined.length === 0 || declined.some(task => task.id === item.taskId)))) {
    resolveProposal(pending.id, 'REJECT');
  }
  const owned = declined.filter(task => task.assigneeId === senderId || assignedTaskNames(senderId).includes(task.name));
  const ask = (taskName: string) => {
    decision.action = 'ASK_CLARIFICATION';
    decision.rebalanceProposed = false;
    decision.requiresApproval = false;
    decision.proposalId = undefined;
    decision.reassignedTo = undefined;
    decision.assignments = undefined;
    decision.suggestedPairing = undefined;
    decision.severity = 'low';
    decision.actionSummary = `${context.message.senderName} can't take ${taskName}. Who else can cover it?`;
    decision.rationale = decision.actionSummary;
    decision.taskId = undefined;
    return decision;
  };
  if (owned.length > 0) {
    const task = owned[0];
    const replacement = nextAssignee(task.id, senderId);
    if (!replacement) return ask(task.name);
    const summary = `Reassign ${task.name} from ${context.message.senderName} to ${replacement.name}.`;
    decision.action = 'PROPOSE_TASK_REBALANCE';
    decision.rebalanceProposed = true;
    decision.requiresApproval = true;
    decision.reassignedTo = replacement.userId;
    decision.taskId = task.id;
    decision.severity = decision.severity === 'low' ? 'high' : decision.severity;
    decision.actionSummary = summary;
    decision.rationale = summary;
    decision.proposalId = stageRebalance(senderId, replacement.userId, summary);
    return decision;
  }
  const replacements = proposeInitialAssignments().filter(item => declined.some(task => task.id === item.taskId) && item.memberId !== senderId);
  if (replacements.length === 0) return ask(declined[0]?.name ?? 'that task');
  const summary = replacements.map(item => `${item.memberName} → ${item.taskName}`).join('; ');
  const proposal = stageProposal({ action: 'PROPOSE_INITIAL_ASSIGNMENTS', summary, assignments: replacements });
  decision.proposalId = proposal.id;
  decision.action = 'PROPOSE_INITIAL_ASSIGNMENTS';
  decision.rebalanceProposed = true;
  decision.requiresApproval = true;
  decision.assignments = replacements;
  decision.reassignedTo = replacements[0].memberId;
  decision.taskId = replacements[0].taskName;
  decision.actionSummary = summary;
  decision.rationale = `${context.message.senderName} can't take ${declined.map(task => task.name).join(', ')}. ${summary}`;
  return decision;
}

function proposeKickoff(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  if (decision.action === 'PROPOSE_TASK_REBALANCE') return decision;
  if (isTaskDecline(context)) return declineAssignments(context, decision);

  const intake = context.message.chunks.some(chunk => chunk.intake === 'skill_profile' || chunk.intake === 'availability_intake');
  const claim = context.skills.proficiencies.some(item => item.startsWith('Volunteered:'))
    || context.skills.pairingPreferences.some(item => item.startsWith('Open task:') || item.startsWith('Claim:'))
    || context.skills.reportedFriction.some(item => item.startsWith('Does not know:'));
  if (!intake && !claim) return acknowledgeDays(context, decision);

  const queued = queueAssignments(decision, proposeInitialAssignments()).filter(item => !hasDeclinedTask(item.memberId, item.taskId));
  if (queued.length > 0) {
    const summary = queued.map(proposal => `${proposal.memberName} → ${proposal.taskName}`).join('; ');
    const proposal = stageProposal({ action: 'PROPOSE_INITIAL_ASSIGNMENTS', summary, assignments: queued });
    decision.proposalId = proposal.id;
    decision.action = 'PROPOSE_INITIAL_ASSIGNMENTS';
    decision.rebalanceProposed = true;
    decision.requiresApproval = true;
    decision.assignments = queued;
    decision.reassignedTo = queued[0].memberId;
    decision.taskId = queued[0].taskName;
    if (decision.severity === 'low') decision.severity = 'medium';
    decision.actionSummary = summary;
    decision.rationale = queued.map(item => item.reason).join(' ');
    return decision;
  }
  if (queued.length === 0) {
    const before = decision.actionSummary;
    const noted = acknowledgeDays(context, decision);
    if (noted.actionSummary !== before) return noted;
    if (decision.rebalanceProposed) {
      decision.action = decision.action ?? 'PROPOSE_INITIAL_ASSIGNMENTS';
      return decision;
    }
    decision.action = 'PROPOSE_INITIAL_ASSIGNMENTS';
    decision.requiresApproval = false;
    decision.actionSummary = 'Recorded the introduction. Tasks stay unassigned until a skill matches an open task and that person has at least 3 hours.';
    decision.rationale = snapshot().team.map(member => `${member.name}: ${member.skills.join(', ') || 'no skills'} · ${member.freeHours ?? 'unknown'}h`).join('; ');
    return decision;
  }
  return decision;
}

function queueAssignments(decision: DelegatorDecision, kickoff: ReturnType<typeof proposeInitialAssignments>) {
  const queued = [...kickoff];
  if (decision.reassignedTo && decision.taskId) {
    const taskId = taskIdForLabel(decision.taskId);
    const member = snapshot().team.find(person => person.userId === decision.reassignedTo);
    const taskName = snapshot().tasks.find(task => task.id === taskId)?.name;
    if (taskId && member && taskName && !hasDeclinedTask(member.userId, taskId) && !queued.some(item => item.taskId === taskId)) {
      queued.unshift({
        memberId: member.userId,
        memberName: member.name,
        taskId,
        taskName,
        reason: decision.actionSummary || `${member.name} volunteered for ${taskName}.`
      });
    }
  }
  return queued;
}

function tokens(value: string): string[] {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length >= 3);
}

function textOverlaps(left: string, right: string): boolean {
  const a = left.toLowerCase().trim();
  const b = right.toLowerCase().trim();
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const leftTokens = tokens(a);
  const rightTokens = tokens(b);
  return leftTokens.some(token => rightTokens.some(other => token === other || token.includes(other) || other.includes(token)));
}

function topicLabel(text: string): string {
  const cleaned = text.trim();
  const ranked = snapshot().tasks
    .map(task => ({ name: task.name, score: textOverlaps(task.name, cleaned) ? tokens(task.name).filter(token => tokens(cleaned).includes(token)).length + 1 : 0 }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.name ?? cleaned;
}

function memberMatches(skills: string[], topic: string): boolean {
  return skills.some(skill => textOverlaps(skill, topic));
}

function applyClaimProposal(context: DelegatorInputContext, decision: DelegatorDecision): DelegatorDecision {
  const { message, skills, teamRoster = [] } = context;
  const volunteered = skills.proficiencies.find(item => item.startsWith('Volunteered:'));
  const openTask = skills.pairingPreferences.find(item => item.startsWith('Open task:') || item.startsWith('Claim:'));
  const gap = skills.reportedFriction.find(item => item.startsWith('Does not know:'));
  const question = message.chunks.find(chunk => chunk.category === 'skills' && chunk.type === 'question');
  const looseGap = skills.reportedFriction.find(item => item.trim()) ?? skills.pairingPreferences.find(item => item.trim());
  const claim = volunteered ?? openTask ?? gap ?? (question ? `Question: ${question.extractedFact || question.text}` : undefined) ?? (looseGap ? `Gap: ${looseGap}` : undefined);
  if (!claim) return decision;

  const rawTopic = claim.includes(':') ? claim.split(':').slice(1).join(':').trim() : claim.trim();
  const topic = topicLabel(rawTopic);
  const asking = Boolean(!volunteered && (gap || question || looseGap));
  if (asking) {
    const mentor = teamRoster.find(member => member.userId !== message.senderId && (member.availableHours ?? 0) > 0 && memberMatches(member.skills, topic))
      ?? teamRoster.find(member => member.userId !== message.senderId && memberMatches(member.skills, topic));
    if (!mentor) return decision;
    decision.rebalanceProposed = false;
    decision.requiresApproval = true;
    decision.suggestedPairing = { mentor: mentor.userId, mentee: message.senderId, topic };
    decision.actionSummary = `Pair ${message.senderName} with ${mentor.name} on ${topic}.`;
    decision.rationale = `${message.senderName} asked about "${rawTopic}". ${mentor.name} can pair on ${topic}.`;
    return decision;
  }
  const sender = teamRoster.find(member => member.userId === message.senderId);
  const senderCanTake = Boolean(volunteered && sender && sender.availableHours !== 0);
  const match = senderCanTake
    ? sender
    : teamRoster.find(member => (member.availableHours ?? 0) > 0 && member.userId !== message.senderId && memberMatches(member.skills, topic))
      ?? teamRoster.find(member => (member.availableHours ?? 0) > 0 && member.userId !== message.senderId);

  if (!match) return decision;

  decision.rebalanceProposed = true;
  decision.requiresApproval = true;
  decision.taskId = topic;
  decision.reassignedTo = match.userId;
  if (decision.severity === 'low') decision.severity = 'medium';
  decision.actionSummary = `Assign ${topic} to ${match.name} based on stated skills and availability.`;
  const hoursLabel = match.availableHours == null ? 'unstated' : String(match.availableHours);
  decision.rationale = `${message.senderName} raised "${rawTopic}". ${match.name} has ${hoursLabel} open hours${match.skills.length ? ` and skills ${match.skills.join(', ')}` : ''}.`;
  if (gap) {
    decision.suggestedPairing = {
      mentor: match.userId,
      mentee: message.senderId,
      topic
    };
  }
  return decision;
}

function readPairing(value: unknown): DelegatorDecision['suggestedPairing'] {
  if (!value || typeof value !== 'object') return undefined;
  const pairing = value as { mentor?: unknown; mentee?: unknown; topic?: unknown };
  if (typeof pairing.mentor !== 'string' || typeof pairing.mentee !== 'string' || typeof pairing.topic !== 'string') {
    return undefined;
  }
  return { mentor: pairing.mentor, mentee: pairing.mentee, topic: pairing.topic };
}

function delegatorPackage(context: DelegatorInputContext) {
  const board = snapshot();
  const { message, schedule, skills, progress } = context;
  return {
    sender: { userId: message.senderId, name: message.senderName },
    schedule: {
      memberId: schedule.memberId,
      freeHoursToday: schedule.freeHoursToday,
      freeHoursThisWeek: schedule.freeHoursThisWeek,
      availableDays: schedule.availableDays ?? [],
      availableWindows: schedule.availableWindows ?? [],
      blockedDays: schedule.blockedDays ?? [],
      estimatedHours: schedule.estimatedHours ?? null,
      needsClarification: Boolean(schedule.needsClarification),
      sharedDays: schedule.sharedDays ?? [],
      constraints: schedule.activeConstraints
    },
    skills: {
      proficiencies: skills.proficiencies,
      reportedFriction: skills.reportedFriction,
      pairingPreferences: skills.pairingPreferences
    },
    progress: {
      completedTasks: progress.completedTasks,
      blockedTasks: progress.blockedTasks,
      criticalPathStatus: progress.criticalPathStatus,
      hoursUntilDeadline: progress.hoursUntilDeadline
    },
    board: {
      projectDeadline: board.projectDeadline,
      tasks: board.tasks.map(task => ({ name: task.name, status: task.status, assigneeId: task.assigneeId ?? null })),
      team: board.team.map(member => ({
        userId: member.userId,
        name: member.name,
        skills: member.skills,
        freeHours: member.freeHours,
        availableDays: member.availableDays,
        assignedTasks: member.assignedTasks
      })),
      meetings: board.meetings.map(meeting => ({ title: meeting.title, day: meeting.day, attendees: meeting.attendees }))
    }
  };
}

export async function runDelegator(context: DelegatorInputContext): Promise<DelegatorDecision> {
  const { message, schedule, skills, progress, teamRoster } = context;

  try {
    console.log(`[Delegator] Analyzing context for event from ${message.senderName}...`);

    const llm = resolveLlm();
    const replacement = teamRoster?.find(member => member.userId !== message.senderId && (member.availableHours ?? 0) > 0);

    if (!llm) {
      console.warn('[Delegator] No API key detected. Invoking deterministic fallback.');
      const isCritical = progress.criticalPathStatus !== 'on_track' || schedule.freeHoursToday === 0;
      const fallbackDecision: DelegatorDecision = {
        rebalanceProposed: isCritical,
        severity: isCritical ? 'high' : 'low',
        actionSummary: isCritical
          ? `Flagged bottleneck for ${message.senderName}: rebalance suggested.`
          : 'All milestones on track; no intervention required.',
        reassignedTo: isCritical ? replacement?.userId : undefined,
        taskId: progress.blockedTasks[0]?.taskId,
        rationale: isCritical
          ? 'Critical path is at risk or assignee reported zero hours. Fallback rule executed.'
          : 'Workload within safe operating parameters.',
        requiresApproval: isCritical
      };

      updateAgentReadme({
        agentFolder: 'delegator',
        status: 'Ready',
        lastActionSummary: fallbackDecision.actionSummary
      });

      return ensureAssignment(context, fallbackDecision);
    }

    const response = await fetch(llm.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${llm.apiKey}`
      },
      body: JSON.stringify({
        model: llm.model,
        messages: [
          { role: 'system', content: DELEGATOR_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Evaluate this status package and return your decision:\n${JSON.stringify(delegatorPackage(context))}`
          }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.1
      }),
      signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw rateLimitError(response.status, errText) ?? new Error(`LLM API error status ${response.status}`);
    }

    const resJson = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const parsed = JSON.parse(resJson.choices?.[0]?.message?.content || '{}') as Record<string, unknown>;

    const decision: DelegatorDecision = {
      rebalanceProposed: Boolean(parsed.rebalanceProposed),
      severity: asSeverity(parsed.severity),
      actionSummary: typeof parsed.actionSummary === 'string' ? parsed.actionSummary : 'Evaluated agent facts.',
      reassignedTo: typeof parsed.reassignedTo === 'string' ? parsed.reassignedTo : undefined,
      taskId: typeof parsed.taskId === 'string' ? parsed.taskId : undefined,
      suggestedPairing: readPairing(parsed.suggestedPairing),
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale : 'Model evaluated team facts and formulated decision.',
      requiresApproval: parsed.requiresApproval !== undefined ? Boolean(parsed.requiresApproval) : true
    };
    const finalDecision = ensureAssignment(context, decision);

    updateAgentReadme({
      agentFolder: 'delegator',
      status: 'Ready',
      lastActionSummary: `Evaluated ${message.senderName}: ${finalDecision.actionSummary}`
    });

    return finalDecision;
  } catch (error: unknown) {
    const messageText = error instanceof Error ? error.message : String(error);
    console.error('[Delegator Failure]:', messageText);

    logAgentIncident({
      agentFolder: 'delegator',
      title: 'Delegation Decision Failure',
      rupture: messageText,
      response: 'Retained existing assignment and flagged human intervention requirement',
      result: 'Safe degradation without system crash'
    });

    updateAgentReadme({
      agentFolder: 'delegator',
      status: 'Blocked',
      lastActionSummary: `Execution error encountered: ${messageText}`
    });

    return ensureAssignment(context, {
      rebalanceProposed: false,
      severity: 'low',
      actionSummary: 'Model response was unusable. Applied the local assignment rules.',
      rationale: 'The model call failed, so the local skill and bandwidth rules made this decision.',
      requiresApproval: false
    });
  }
}
