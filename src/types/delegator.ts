/**
 * Type definitions and decision schemas for the Questline Delegator Agent.
 * Summaries use the contracts already returned by the schedule, skills, and progress agents.
 */

import { ParsedMessageEnvelope } from './parser.js';
import { ScheduleSummary, SkillsSummary, ProgressSummary } from './agentOutputs.js';

export type RebalanceSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface DelegatorDecision {
  rebalanceProposed: boolean;
  severity: RebalanceSeverity;
  actionSummary: string;
  reassignedTo?: string;
  taskId?: string;
  suggestedPairing?: {
    mentor: string;
    mentee: string;
    topic: string;
  };
  rationale: string;
  requiresApproval: boolean;
}

export interface TeamMember {
  userId: string;
  name: string;
  skills: string[];
  availableHours: number;
}

export interface DelegatorInputContext {
  message: ParsedMessageEnvelope;
  schedule: ScheduleSummary;
  skills: SkillsSummary;
  progress: ProgressSummary;
  teamRoster?: TeamMember[];
}
