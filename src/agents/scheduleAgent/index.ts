
import { ParsedMessageEnvelope } from '../../types/parser.js';
import { ScheduleSummary } from '../../types/agentOutputs.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';

function unique(values: string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

export async function runScheduleAgent(
  message: ParsedMessageEnvelope
): Promise<ScheduleSummary> {
  try {
    console.log(
      `[ScheduleAgent] Processing message ${message.messageId} from ${message.senderName}`
    );

    const scheduleClaims = message.chunks.filter(
      chunk => chunk.category === 'schedule' && chunk.type === 'claim'
    );

    const claimTexts = scheduleClaims.map(
      chunk => chunk.extractedFact || chunk.text
    );

    const fullText = message.rawText;
    const lowerText = fullText.toLowerCase();

    // Detect illness separately from confirmed unavailability.
    const illnessPattern =
      /\b(sick|ill|flu|fever|unwell|medical emergency)\b/i;

    const unavailablePattern =
      /\b(won't have time|will not have time|can't work|cannot work|unavailable|out sick|unable to work|no time to work)\b/i;

    const hasIllness = illnessPattern.test(lowerText);
    const isUnavailable = unavailablePattern.test(lowerText);

    const constraints = [...claimTexts];

    if (hasIllness) {
      constraints.push('Member reported an illness.');
    }

    if (isUnavailable) {
      constraints.push(
        'Member explicitly reported being unavailable for work.'
      );
    }

    // null means availability is unknown, not zero.
    let freeHoursToday: number | null = null;
    let freeHoursThisWeek: number | null = null;

    // Extract multiple availability statements from one message.
    // Examples:
    // "3 hours today and 5 hours tomorrow"
    // "10 free hours this week"
    // "I can work 4 hrs tonight"
    const hoursMatches = [
      ...fullText.matchAll(
        /\b(\d+(?:\.\d+)?)\s*(?:free\s*)?(?:hours?|hrs?)\s*(today|tonight|tomorrow|this week|per week|weekly)\b/gi
      )
    ];

    for (const match of hoursMatches) {
      const hours = Number(match[1]);
      const period = match[2].toLowerCase();

      if (period === 'today' || period === 'tonight') {
        freeHoursToday = hours;
      } else {
        freeHoursThisWeek = hours;

        if (period === 'tomorrow') {
          constraints.push(
            'Member reported availability for tomorrow.'
          );
        }
      }
    }

    if (
      hoursMatches.length === 0 &&
      /\b(hours?|hrs?)\b/i.test(fullText)
    ) {
      constraints.push(
        'Hours were mentioned, but the applicable time period is unclear.'
      );
    }

    // Explicit unavailability overrides stated availability.
    if (isUnavailable) {
      freeHoursToday = 0;
      freeHoursThisWeek = 0;
    }

    if (freeHoursToday === null && freeHoursThisWeek === null) {
      constraints.push(
        'Exact free hours are unknown; availability has not been confirmed.'
      );
    }

    if (hasIllness && !isUnavailable) {
      constraints.push(
        'Illness reported; the message does not establish exact working availability.'
      );
    }

    // Detect explicit hard deadlines.
    const upcomingHardDeadlines: {
      taskId: string;
      deadline: string;
    }[] = [];

    const deadlineMatch = fullText.match(
      /\b(?:due|deadline|must be finished|must finish|complete)\b.{0,60}?\b(?:by|on)?\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|tomorrow|today)\b/i
    );

    if (deadlineMatch) {
      upcomingHardDeadlines.push({
        taskId: 'Unspecified task',
        deadline: deadlineMatch[1]
      });
    }

    const summary: ScheduleSummary = {
      memberId: message.senderId,
      freeHoursToday,
      freeHoursThisWeek,
      upcomingHardDeadlines,
      activeConstraints: unique(constraints)
    };

    updateAgentReadme({
      agentFolder: 'scheduleAgent',
      status: 'Ready',
      lastActionSummary:
        `Processed ${scheduleClaims.length} schedule claims from ${message.senderName}. ` +
        `Detected ${summary.activeConstraints.length} active constraints.`
    });

    return summary;

  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);

    logAgentIncident({
      agentFolder: 'scheduleAgent',
      title: 'Schedule Processing Rupture',
      rupture: errorMessage,
      response: 'Logged the failure and propagated the error to the pipeline.',
      result: 'Schedule summary was not produced.'
    });

    updateAgentReadme({
      agentFolder: 'scheduleAgent',
      status: 'Blocked',
      lastActionSummary: `Error encountered: ${errorMessage}`
    });

    throw error;
  }
}
