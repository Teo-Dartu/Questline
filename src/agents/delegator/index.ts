import { ParsedMessageEnvelope } from '../../types/parser';
import { ScheduleSummary, SkillsSummary, ProgressSummary } from '../../types/agentOutputs';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc';

export interface DelegatorDecision {
  action: 'NO_ACTION' | 'PROPOSE_TASK_REBALANCE' | 'ANSWER_QUESTION' | 'REQUEST_CLARIFICATION';
  details: string;
  requiresHumanApproval: boolean;
  proposedRebalance?: {
    fromMemberId: string;
    toMemberId: string;
    taskId: string;
    reason: string;
  };
}

/**
 * Delegator Agent (Central Brain):
 * Synthesizes outputs from Schedule, Skills, and Progress agents.
 * Operates under strict gated execution: cannot unilaterally modify tasks
 * or commit changes without human approval via Adaptive Cards.
 */
export async function runDelegator(
  message: ParsedMessageEnvelope,
  schedule: ScheduleSummary,
  skills: SkillsSummary,
  progress: ProgressSummary
): Promise<DelegatorDecision> {
  try {
    console.log(`[Delegator] Evaluating decision loop for message ${message.messageId}`);

    let decision: DelegatorDecision = {
      action: 'NO_ACTION',
      details: 'All milestones and schedules are on track.',
      requiresHumanApproval: false
    };

    // Rule 1: Check if critical path is threatened or member reported friction/illness
    const hasFriction = skills.reportedFriction.length > 0;
    const hasScheduleConstraint = schedule.activeConstraints.length > 0;

    if (progress.criticalPathStatus === 'at_risk' || (hasFriction && hasScheduleConstraint)) {
      decision = {
        action: 'PROPOSE_TASK_REBALANCE',
        details: `Rebalance recommended: ${schedule.activeConstraints.join(', ')}`,
        requiresHumanApproval: true,
        proposedRebalance: {
          fromMemberId: message.senderId,
          toMemberId: 'available_teammate',
          taskId: 'pending_task',
          reason: `Friction/availability detected: ${schedule.activeConstraints.join('; ')}`
        }
      };
    }

    // Autodocument decision to delegator's README.md
    updateAgentReadme({
      agentFolder: 'delegator',
      status: 'Ready',
      lastActionSummary: `Evaluated inputs from ${message.senderName}. Decision: ${decision.action} (Approval Required: ${decision.requiresHumanApproval})`
    });

    return decision;
  } catch (error: any) {
    // Autodocument failure to delegator's INCIDENT_LOG.md
    logAgentIncident({
      agentFolder: 'delegator',
      title: 'Delegation Decision Rupture',
      rupture: error.message || String(error),
      response: 'Halted automated decisions and initiated fallback supervisor alert',
      result: 'Protected task allocations from invalid automated overrides'
    });

    updateAgentReadme({
      agentFolder: 'delegator',
      status: 'Blocked',
      lastActionSummary: `Decision cycle ruptured: ${error.message}`
    });

    throw error;
  }
}