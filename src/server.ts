/**
 * Express HTTP server for a Microsoft Teams outgoing webhook.
 */

import express, { Request, Response } from 'express';
import { extractProjectFacts, parseMessageEnvelope } from './tools/messageParser.js';
import type { RecentChatMessage } from './types/parser.js';
import { runScheduleAgent } from './agents/scheduleAgent/index.js';
import { runSkillsAgent } from './agents/skillsAgent/index.js';
import { runProgressAgent } from './agents/progressAgent/index.js';
import { runDelegator } from './agents/delegator/index.js';
import { registerTeamRoutes } from './team/index.js';
import { addProjectTask, ensureMember, recordProjectFacts, resetProjectState, resolveProposal, rosterFromState, snapshot } from './state/projectState.js';
import type { DelegatorDecision } from './types/delegator.js';
import type { ParsedChunk } from './types/parser.js';
import type { ProgressSummary, ScheduleSummary, SkillsSummary } from './types/agentOutputs.js';

const app = express();
app.use(express.json());
app.use(express.static('public'));

const PORT = process.env.PORT || 3000;

app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'questline-agent-orchestrator' });
});

app.get('/api/project-state', (_req: Request, res: Response) => {
  res.status(200).json(snapshot());
});

const chatLog: RecentChatMessage[] = [];

function readHistory(value: unknown): RecentChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const turn = item as { senderName?: unknown; text?: unknown };
    const senderName = typeof turn.senderName === 'string' ? turn.senderName.trim() : '';
    const text = typeof turn.text === 'string' ? turn.text.trim() : '';
    return senderName && text ? [{ senderName, text }] : [];
  }).slice(-8);
}

app.post('/api/reset-project', (req: Request, res: Response) => {
  const body = req.body as { projectName?: string; tasks?: unknown };
  const tasks = Array.isArray(body.tasks) ? body.tasks.filter((task): task is string => typeof task === 'string') : [];
  chatLog.splice(0, chatLog.length);
  res.status(200).json(resetProjectState({ projectName: body.projectName, tasks }));
});

app.post('/api/tasks', (req: Request, res: Response) => {
  const name = (req.body as { name?: string }).name?.trim() ?? '';
  if (!name) return res.status(400).json({ error: 'name is required' });
  addProjectTask(name);
  return res.status(200).json(snapshot());
});

// Skills endpoints: GET /api/team, POST /api/team/recommend, POST /api/team/approve
registerTeamRoutes(app);

interface SimulationTrace {
  chunks: ParsedChunk[];
  schedule: ScheduleSummary;
  skills: SkillsSummary;
  progress: ProgressSummary;
  decision: DelegatorDecision;
  proposalId: string | null;
  card: ReturnType<typeof renderAdaptiveCard>;
  project: ReturnType<typeof snapshot>;
}

function proposalIdFor(decision: DelegatorDecision): string | null {
  const own = decision.proposalId?.trim();
  if (own) return own;
  const proposes = decision.action === 'PROPOSE_INITIAL_ASSIGNMENTS'
    || decision.action === 'PROPOSE_TASK_REBALANCE'
    || decision.action === 'PROPOSE_MEETING';
  if (!proposes) return null;
  return snapshot().pendingProposal?.id ?? null;
}

/** Same path as tests/test-pipeline.ts: parse, then the three agents, then the delegator. */
async function runAgentPipeline(text: string, senderId: string, senderName: string, recentHistory: RecentChatMessage[] = []): Promise<SimulationTrace> {
  const envelope = await parseMessageEnvelope(text, senderId, senderName, `msg_${Date.now()}`, recentHistory);
  recordProjectFacts(extractProjectFacts(envelope.resolvedText || envelope.rawText), senderName);
  const [schedule, skills, progress] = await Promise.all([
    runScheduleAgent(envelope),
    runSkillsAgent(envelope),
    runProgressAgent(envelope)
  ]);
  const decision = await runDelegator({
    message: envelope,
    schedule,
    skills,
    progress,
    teamRoster: rosterFromState()
  });
  const proposalId = proposalIdFor(decision);
  const published: DelegatorDecision = {
    ...decision,
    action: decision.action ?? 'NO_ACTION',
    proposalId: proposalId ?? undefined
  };
  return {
    chunks: envelope.chunks,
    schedule,
    skills,
    progress,
    decision: published,
    proposalId,
    card: renderAdaptiveCard(published),
    project: snapshot()
  };
}

function renderAdaptiveCard(decision: DelegatorDecision) {
  const facts = [
    { title: 'Severity', value: decision.severity },
    { title: 'Approval', value: decision.requiresApproval ? 'Required' : 'Not required' }
  ];
  for (const assignment of decision.assignments ?? []) {
    facts.push({ title: assignment.taskName, value: `${assignment.memberName} — ${assignment.reason}` });
  }
  if (decision.reassignedTo) facts.push({ title: 'Recommended lead', value: decision.reassignedTo });
  if (decision.taskId && !(decision.assignments ?? []).some(item => item.taskName === decision.taskId)) {
    facts.push({ title: 'Task', value: decision.taskId });
  }
  if (decision.suggestedPairing) {
    facts.push({
      title: 'Pairing',
      value: `${decision.suggestedPairing.mentor} with ${decision.suggestedPairing.mentee} on ${decision.suggestedPairing.topic}`
    });
  }

  const proposalId = decision.proposalId?.trim() ?? '';
  const title = decision.action === 'ASK_CLARIFICATION'
    ? 'Quick question'
    : decision.action === 'PROPOSE_MEETING'
    ? 'Meeting time proposed'
    : decision.action === 'PROPOSE_INITIAL_ASSIGNMENTS'
    ? (decision.rebalanceProposed ? 'Initial assignments proposed' : 'Kickoff recorded')
    : decision.action === 'NO_ACTION' && /\bis free\b/.test(decision.actionSummary)
      ? 'Availability recorded'
    : decision.rebalanceProposed
      ? 'Task assignment proposed'
      : decision.suggestedPairing
        ? 'Pairing assignment proposed'
        : 'Update acknowledged';
  const actions = proposalId
    ? [
        { type: 'Action.Submit', title: 'Approve', data: { action: 'APPROVE', proposalId } },
        { type: 'Action.Submit', title: 'Reject', data: { action: 'REJECT', proposalId } }
      ]
    : [{ type: 'Action.Submit', title: 'Acknowledge', data: { action: 'acknowledge' } }];

  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.5',
    body: [
      { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium' },
      { type: 'TextBlock', text: decision.actionSummary, wrap: true },
      { type: 'FactSet', facts },
      ...(decision.rationale && decision.rationale !== decision.actionSummary
        ? [{ type: 'TextBlock', text: decision.rationale, wrap: true, isSubtle: true }]
        : [])
    ],
    actions
  };
}

app.post('/api/card-action', (req: Request, res: Response) => {
  const body = req.body as { action?: string; proposalId?: string };
  const action = body.action === 'APPROVE' || body.action === 'REJECT' ? body.action : '';
  const proposalId = body.proposalId?.trim() ?? '';
  if (!action || !proposalId) return res.status(400).json({ error: 'action and proposalId are required' });
  const proposal = resolveProposal(proposalId, action);
  if (!proposal) return res.status(404).json({ error: 'No pending proposal with that id' });
  return res.status(200).json({ proposal, project: snapshot() });
});

app.post('/api/simulate-chat', async (req: Request, res: Response) => {
  try {
    const body = req.body as { text?: string; senderName?: string; senderId?: string; recentHistory?: unknown };
    const text = body.text?.trim() ?? '';
    if (!text) {
      return res.status(400).json({ error: 'text is required' });
    }
    const senderName = body.senderName?.trim() || '';
    if (!senderName) return res.status(400).json({ error: 'senderName is required' });
    const member = ensureMember(senderName, body.senderId);
    const recentHistory = readHistory(body.recentHistory);
    const history = (recentHistory.length ? recentHistory : chatLog).slice(-8);
    console.log(`[Simulator] ${member.name}: "${text}"`);
    const trace = await runAgentPipeline(text, member.userId, member.name, history);
    chatLog.push({ senderName: member.name, text });
    if (chatLog.length > 8) chatLog.splice(0, chatLog.length - 8);
    return res.status(200).json(trace);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[Simulate Chat Error]:', message);
    return res.status(500).json({ error: message });
  }
});

app.post('/api/teams-webhook', async (req: Request, res: Response) => {
  try {
    const body = req.body as { text?: string; from?: { name?: string; id?: string } };
    const rawText = body.text ? body.text.replace(/<at>.*?<\/at>/g, '').trim() : '';
    const senderName = body.from?.name?.trim() || 'Teammate';
    const member = ensureMember(senderName, body.from?.id);

    console.log(`[Teams Webhook] Ingested message from ${senderName}: "${rawText}"`);

    const { decision } = await runAgentPipeline(rawText, member.userId, member.name, chatLog.slice(-8));
    chatLog.push({ senderName: member.name, text: rawText });
    if (chatLog.length > 8) chatLog.splice(0, chatLog.length - 8);

    let replyText = `### Questline AI Orchestrator\n\n`;
    if (decision.rebalanceProposed) {
      replyText += `Intervention proposed (${decision.severity.toUpperCase()}): ${decision.actionSummary}\n\n`;
      replyText += `Rationale: ${decision.rationale}\n\n`;
      if (decision.reassignedTo) {
        replyText += `Recommended lead: \`${decision.reassignedTo}\`\n\n`;
      }
      replyText += `Status: Awaiting supervisor / team approval in Teams.`;
    } else {
      replyText += `Update acknowledged: No schedule or milestone risks detected.\n\n${decision.rationale}`;
    }

    return res.status(200).json({
      type: 'message',
      text: replyText
    });
  } catch (error: unknown) {
    console.error('[Webhook Processing Error]:', error);
    return res.status(200).json({
      type: 'message',
      text: '[Questline Bot] An error occurred while evaluating team status. Incident logged.'
    });
  }
});

app.listen(PORT, () => {
  console.log(`Questline server listening on port ${PORT}`);
});
