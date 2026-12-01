/**
 * Approval-gated project lifecycle.
 * Tasks and meetings are proposed first. The board changes only after APPROVE.
 */

import { readFileSync } from 'node:fs';
import { parseChatMessage, extractProjectFacts } from '../src/tools/messageParser.js';
import { runScheduleAgent } from '../src/agents/scheduleAgent/index.js';
import { runSkillsAgent } from '../src/agents/skillsAgent/index.js';
import { runProgressAgent } from '../src/agents/progressAgent/index.js';
import { runDelegator } from '../src/agents/delegator/index.js';
import { recordProjectFacts, resetProjectState, resolveProposal, rosterFromState, snapshot } from '../src/state/projectState.js';
import { RecentChatMessage } from '../src/types/parser.js';

let failed = 0;
const history: RecentChatMessage[] = [];

function checkpoint(ok: boolean, label: string) {
  console.log(`   ${ok ? 'PASS' : 'FAIL'}: ${label}`);
  if (!ok) failed += 1;
}

async function ingest(senderId: string, senderName: string, text: string) {
  const envelope = await parseChatMessage(text, senderId, senderName, `msg_${Date.now()}`, history.slice(-8));
  recordProjectFacts(extractProjectFacts(envelope.resolvedText || text), senderName);
  const [schedule, skills, progress] = await Promise.all([
    runScheduleAgent(envelope),
    runSkillsAgent(envelope),
    runProgressAgent(envelope)
  ]);
  history.push({ senderName, text });
  return { envelope, schedule, skills, progress };
}

async function decide(trace: Awaited<ReturnType<typeof ingest>>) {
  return runDelegator({
    message: trace.envelope,
    schedule: trace.schedule,
    skills: trace.skills,
    progress: trace.progress,
    teamRoster: rosterFromState()
  });
}

async function runLifecycle() {
  console.log('==================================================');
  console.log('APPROVAL-GATED PROJECT LIFECYCLE');
  console.log('==================================================');

  resetProjectState();

  console.log('\n--------------------------------------------------');
  console.log('TURN 1 — Alex defines the project and deadline');
  console.log('--------------------------------------------------');
  const kickoff = "Hey, we have a project due on December 4th. We're supposed to make a multi-agent tool for managing people's finances.";
  console.log(`   Alex: "${kickoff}"`);
  await ingest('usr_alex', 'Alex', kickoff);
  const defined = snapshot();
  const saved = readFileSync(process.env.QUESTLINE_STATE_PATH || 'data/projectState.json', 'utf8');
  checkpoint(defined.projectDeadline === 'December 4th', 'Deadline is December 4th');
  checkpoint(defined.tasks.some(task => task.name === 'Finance Multi-Agent Tool' && task.status === 'unassigned'), 'Finance Multi-Agent Tool is an unassigned task');
  checkpoint(saved.includes('December 4th') && saved.includes('Finance Multi-Agent Tool'), 'Board was written to the state file');

  console.log('\n--------------------------------------------------');
  console.log('TURN 2 — Alex adds a presentation');
  console.log('--------------------------------------------------');
  const presentation = 'We also need to make a presentation.';
  console.log(`   Alex: "${presentation}"`);
  const added = await ingest('usr_alex', 'Alex', presentation);
  const board = snapshot();
  const presentationTask = board.tasks.find(task => task.name === 'Presentation');
  checkpoint(Boolean(presentationTask && presentationTask.status === 'unassigned' && !presentationTask.assigneeId), 'Presentation is added and unassigned');
  checkpoint(added.envelope.chunks.some(chunk => chunk.type === 'new_task'), 'Parser tags the deliverable as new_task');

  console.log('\n--------------------------------------------------');
  console.log('TURN 3 — Lena volunteers, then the card is approved');
  console.log('--------------------------------------------------');
  const volunteer = 'I can do that.';
  console.log(`   Lena: "${volunteer}"`);
  const claim = await decide(await ingest('usr_lena', 'Lena', volunteer));
  const before = snapshot();
  const stillOpen = before.tasks.find(task => task.name === 'Presentation');
  console.log(`   Action:  ${claim.action ?? '(none)'}`);
  console.log(`   Summary: ${claim.actionSummary}`);
  checkpoint(stillOpen?.status === 'unassigned' && !stillOpen.assigneeId, 'Presentation stays unassigned before approval');
  checkpoint(Boolean(claim.proposalId && claim.requiresApproval), 'Delegator stored a pending proposal');
  checkpoint((claim.assignments ?? []).some(item => item.memberName === 'Lena' && item.taskName === 'Presentation'), 'Proposal assigns Presentation to Lena');

  const approved = resolveProposal(claim.proposalId || '', 'APPROVE');
  const after = snapshot();
  const owned = after.tasks.find(task => task.name === 'Presentation');
  const lena = after.team.find(member => member.name === 'Lena');
  checkpoint(approved?.status === 'approved', 'APPROVE marks the proposal approved');
  checkpoint(owned?.status === 'in_progress' && lena?.assignedTasks.includes('Presentation'), 'APPROVE assigns Presentation to Lena');

  console.log('\n--------------------------------------------------');
  console.log('TURN 4 — Friday overlap becomes a meeting after approval');
  console.log('--------------------------------------------------');
  await ingest('usr_lena', 'Lena', "I'm free Wednesday and Friday.");
  const friday = await decide(await ingest('usr_alex', 'Alex', 'I can do Friday.'));
  const beforeMeeting = snapshot();
  console.log(`   Action:  ${friday.action ?? '(none)'}`);
  console.log(`   Summary: ${friday.actionSummary}`);
  checkpoint(friday.action === 'PROPOSE_MEETING', 'Delegator action is PROPOSE_MEETING');
  checkpoint(friday.actionSummary === 'Alex and Lena are both available Friday. Proposing project sync on Friday.', 'Proposal names the Friday overlap');
  checkpoint(!beforeMeeting.meetings.some(meeting => meeting.day === 'Friday'), 'Friday is not on the calendar before approval');
  resolveProposal(friday.proposalId || '', 'APPROVE');
  const scheduled = snapshot().meetings.find(meeting => meeting.day === 'Friday');
  checkpoint(Boolean(scheduled && scheduled.attendees.includes('Alex') && scheduled.attendees.includes('Lena')), 'APPROVE puts the Friday project sync on the calendar');

  console.log('\n==================================================');
  console.log(`SUMMARY: ${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`}`);
  console.log('==================================================');
  if (failed > 0) process.exit(1);
}

runLifecycle();
