/**
 * Central Delegator Orchestrator for Questline.
 * Evaluates multi-agent facts and returns a gated rebalance decision.
 */

import { DelegatorInputContext, DelegatorDecision, RebalanceSeverity } from '../../types/delegator.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';

const DELEGATOR_SYSTEM_PROMPT = `You are the Delegator Orchestrator for Questline, an autonomous team management system.
Your job is to evaluate objective status reports from sub-agents (Schedule, Skills, Progress) alongside a raw team chat message and make an executive rebalancing judgment.

Input facts use these fields:
- schedule.freeHoursToday, schedule.activeConstraints
- skills.proficiencies, skills.reportedFriction
- progress.criticalPathStatus ("on_track" | "at_risk" | "delayed"), progress.blockedTasks[].taskId
- teamRoster[].userId, skills, availableHours

Evaluation Rules:
1. RUPTURE: If criticalPathStatus is "at_risk" or "delayed" AND (freeHoursToday is 0 OR activeConstraints is non-empty OR blockedTasks is non-empty), set rebalanceProposed to true and requiresApproval to true.
2. CANDIDATE SELECTION: Choose reassignedTo from teamRoster where availableHours > 0 and skills overlap the blocked work. Do not assign the blocked member.
3. SKILLS PAIRING: If the message contains a technical question and the critical path is on_track, set rebalanceProposed to false and fill suggestedPairing with a roster member who has that skill.
4. HUMAN-IN-THE-LOOP: Any task reassignment sets requiresApproval to true.
5. STATUS QUO: If criticalPathStatus is "on_track", blockedTasks is empty, activeConstraints is empty, and reportedFriction is empty, set rebalanceProposed to false and requiresApproval to false.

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

function readPairing(value: unknown): DelegatorDecision['suggestedPairing'] {
  if (!value || typeof value !== 'object') return undefined;
  const pairing = value as { mentor?: unknown; mentee?: unknown; topic?: unknown };
  if (typeof pairing.mentor !== 'string' || typeof pairing.mentee !== 'string' || typeof pairing.topic !== 'string') {
    return undefined;
  }
  return { mentor: pairing.mentor, mentee: pairing.mentee, topic: pairing.topic };
}

export async function runDelegator(context: DelegatorInputContext): Promise<DelegatorDecision> {
  const { message, schedule, skills, progress, teamRoster } = context;

  try {
    console.log(`[Delegator] Analyzing context for event from ${message.senderName}...`);

    const apiKey = process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY;
    const replacement = teamRoster?.find(member => member.userId !== message.senderId && member.availableHours > 0);

    if (!apiKey) {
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

      return fallbackDecision;
    }

    const endpoint = process.env.GROQ_API_KEY
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';

    // llama-3.1-8b-instant is not available on this Groq key. gpt-oss-20b is.
    const model = process.env.GROQ_API_KEY ? 'openai/gpt-oss-20b' : 'gpt-4o-mini';

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: DELEGATOR_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Evaluate the following team status package and return your decision:\n${JSON.stringify({ message, schedule, skills, progress, teamRoster })}`
          }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.1
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`LLM API error status ${response.status}: ${errText}`);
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

    updateAgentReadme({
      agentFolder: 'delegator',
      status: 'Ready',
      lastActionSummary: `Evaluated ${message.senderName}: ${decision.actionSummary}`
    });

    return decision;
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

    throw error;
  }
}
