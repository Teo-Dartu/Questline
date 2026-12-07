
import { ParsedMessageEnvelope } from '../../types/parser.js';
import { ProgressSummary } from '../../types/agentOutputs.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';
import { snapshot } from '../../state/projectState.js';

function hoursUntilStoredDeadline(): number | null {
  const deadline = snapshot().projectDeadline;
  if (!deadline) return null;
  const cleaned = deadline.replace(/(\d+)(st|nd|rd|th)\b/gi, '$1');
  const when = Date.parse(`${cleaned}, ${new Date().getFullYear()}`);
  if (Number.isNaN(when)) return null;
  return Math.round((when - Date.now()) / 36e5);
}

function unique(values: string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

export async function runProgressAgent(
  message: ParsedMessageEnvelope
): Promise<ProgressSummary> {
  try {
    console.log(
      `[ProgressAgent] Processing message ${message.messageId} from ${message.senderName}`
    );

    // Only process progress-related claims.
    const progressChunks = message.chunks.filter(
      chunk => chunk.category === 'progress' && chunk.type === 'claim'
    );

    const progressTexts = [message.rawText];

    const progressText = progressTexts.join(' ');
    const lowerText = progressText.toLowerCase();

    // 1. Identify explicitly completed tasks.
    const completedTasks: string[] = [];

    const completionPatterns = [
      /\b(?:completed|finished|successfully completed)\s+(?:the\s+)?(.+?)(?=[.!?,;]|$)/gi,
      /\b(.+?)\s+(?:is|has been|was)\s+(?:completed|finished)(?=[.!?,;]|$)/gi,
      /\b(?:done with)\s+(?:the\s+)?(.+?)(?=[.!?,;]|$)/gi
    ];

    for (const pattern of completionPatterns) {
      for (const match of progressText.matchAll(pattern)) {
        if (match[1]) {
          completedTasks.push(match[1].trim());
        }
      }
    }

    // 2. Identify blocked tasks and their blockers.
    const blockedTasks: ProgressSummary['blockedTasks'] = [];

    const blockerPatterns = [
      /\b(?:task\s+)?(.+?)\s+(?:is|has been|was)\s+blocked\s+by\s+(.+?)(?:\s+because\s+(.+))?$/i,
      /\b(?:task\s+)?(.+?)\s+(?:is|has been|was)\s+blocked\s+on\s+(.+?)(?:\s+because\s+(.+))?$/i,
      /\b(?:task\s+)?(.+?)\s+(?:is|has been|was)\s+blocked\s+because\s+(.+)$/i
    ];

    for (const text of progressTexts) {
      for (const pattern of blockerPatterns) {
        const match = text.match(pattern);

        if (match) {
          const taskId = match[1]?.trim() || 'Unspecified task';
          const blockedBy = pattern.source.includes('blocked\\\\s+because')
            ? 'Unspecified blocker'
            : match[2]?.trim() || 'Unspecified blocker';

          const reason = pattern.source.includes('blocked\\\\s+because')
            ? match[2]?.trim() || 'A blocker was reported.'
            : match[3]?.trim() || 'A dependency or blocker is preventing progress.';

          blockedTasks.push({
            taskId,
            blockedBy,
            reason
          });

          break;
        }
      }
    }

    // Also recognize general blocker statements when the task is unclear.
    if (
      blockedTasks.length === 0 &&
      /\b(blocked|waiting on|waiting for|cannot proceed|unable to proceed)\b/i.test(
        progressText
      )
    ) {
      blockedTasks.push({
        taskId: 'Unspecified task',
        blockedBy: 'Unspecified blocker',
        reason: progressText
      });
    }

    // "won't have time to work on the API before Friday" is unfinished work, not a status update.
    const cannotWork = progressText.match(
      /\b(?:won't|will not|can't|cannot|unable to)\s+(?:have time to\s+)?work on\s+(?:the\s+)?(.+?)(?=\s+before|\s+until|[.!?,]|$)/i
    );
    if (cannotWork?.[1]) {
      const taskId = cannotWork[1].trim();
      blockedTasks.push({
        taskId,
        blockedBy: 'assignee unavailable',
        reason: 'Assignee said they cannot work on this task.'
      });
    }

    // 3. Determine critical path status.
    const delayedPattern =
      /\b(delayed|behind schedule|missed deadline|past due|will not meet the deadline|cannot meet the deadline)\b/i;

    const atRiskPattern =
      /\b(at risk|might miss|may miss|could miss|potential delay|could be delayed|waiting on|waiting for)\b/i;

    let criticalPathStatus: ProgressSummary['criticalPathStatus'] =
      'on_track';

    if (delayedPattern.test(lowerText)) {
      criticalPathStatus = 'delayed';
    } else if (
      blockedTasks.length > 0 ||
      atRiskPattern.test(lowerText)
    ) {
      criticalPathStatus = 'at_risk';
    }

    // 4. Calculate hours until deadline when explicitly provided.
    // Default remains 48 hours when no usable deadline is reported.
    let hoursUntilDeadline = 48;

    const hoursMatch = progressText.match(
      /\b(?:due|deadline|deliver|finish|complete)\b.{0,30}?\bin\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?)\b/i
    );

    const daysMatch = progressText.match(
      /\b(?:due|deadline|deliver|finish|complete)\b.{0,30}?\bin\s+(\d+(?:\.\d+)?)\s*(days?)\b/i
    );

    const tomorrowMatch = /\b(?:due|deadline)\b.{0,30}\btomorrow\b/i.test(
      progressText
    );

    const todayMatch = /\b(?:due|deadline)\b.{0,30}\btoday\b/i.test(
      progressText
    );

    const projectHours = hoursUntilStoredDeadline();
    if (hoursMatch) {
      hoursUntilDeadline = Number(hoursMatch[1]);
    } else if (daysMatch) {
      hoursUntilDeadline = Number(daysMatch[1]) * 24;
    } else if (tomorrowMatch) {
      hoursUntilDeadline = 24;
    } else if (todayMatch) {
      hoursUntilDeadline = 12;
    } else if (projectHours !== null) {
      hoursUntilDeadline = projectHours;
    }
    if (projectHours !== null && projectHours < 0) {
      criticalPathStatus = 'delayed';
    }

    // 5. Build the final progress summary.
    const summary: ProgressSummary = {
      milestoneId: 'milestone-1',
      completedTasks: unique(completedTasks),
      blockedTasks,
      criticalPathStatus,
      hoursUntilDeadline
    };

    // 6. Update Progress Agent documentation.
    updateAgentReadme({
      agentFolder: 'progressAgent',
      status: 'Ready',
      lastActionSummary:
        `Processed ${progressChunks.length} progress claims from ${message.senderName}. ` +
        `Completed tasks: ${summary.completedTasks.length}. ` +
        `Blocked tasks: ${summary.blockedTasks.length}. ` +
        `Milestone status: ${summary.criticalPathStatus}.`
    });

    return summary;

  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);

    logAgentIncident({
      agentFolder: 'progressAgent',
      title: 'Progress Evaluation Rupture',
      rupture: errorMessage,
      response: 'Logged the failure and propagated the error to the pipeline.',
      result: 'Progress summary was not produced.'
    });

    updateAgentReadme({
      agentFolder: 'progressAgent',
      status: 'Blocked',
      lastActionSummary: `Progress evaluation failed: ${errorMessage}`
    });

    throw error;
  }
}
