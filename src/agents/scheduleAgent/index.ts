
import { ParsedMessageEnvelope } from '../../types/parser.js';
import { ScheduleSummary } from '../../types/agentOutputs.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';
import { ensureMember, rememberAvailability, setFreeHours, snapshot } from '../../state/projectState.js';
import { readAvailability } from '../../tools/availability.js';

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
    ensureMember(message.senderName, message.senderId);

    const scheduleClaims = message.chunks.filter(
      chunk => chunk.category === 'schedule' && (chunk.type === 'claim' || chunk.type === 'availability')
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
      /\b(won't have time|will not have time|can't work|cannot work|unavailable|out sick|unable to work|no time to work|out of commission|won't be able to|will not be able to)\b/i;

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

    const statedZeroHours = /\b0\s*(?:free\s*)?(?:hours?|hrs?)\b/i.test(fullText);
    const reading = readAvailability(fullText);
    const blockedDays = [...reading.blockedDays];
    const availableDays = reading.availableDays.filter(day => !blockedDays.some(blocked => blocked.toLowerCase() === day.toLowerCase()));
    const availableWindows = reading.availableWindows.filter(window => !blockedDays.some(blocked => window.toLowerCase().startsWith(blocked.toLowerCase())));
    const declinesMeeting = /\b(?:can(?:not|'t)|cannot|unable to|won'?t|will not)\b[\s\S]{0,40}?\b(?:make|attend|join|come to)\b[\s\S]{0,24}?\b(?:the\s+)?meeting\b/i.test(fullText);
    if (blockedDays.length === 0 && availableDays.length === 0 && declinesMeeting) {
      const board = snapshot();
      const pendingDay = board.pendingProposal?.meeting?.day;
      const savedDay = [...board.meetings].reverse().find(meeting => meeting.day && meeting.day !== 'Not set')?.day;
      const day = pendingDay && pendingDay !== 'Not set' ? pendingDay : savedDay;
      if (day) blockedDays.push(day);
    }
    const dayDecline = blockedDays.length > 0 && availableDays.length === 0 && reading.estimatedHours == null && !statedZeroHours;
    if ((statedZeroHours || reading.band === 'blocked' || isUnavailable) && !dayDecline) {
      freeHoursToday = 0;
      freeHoursThisWeek = 0;
      constraints.push(reading.band === 'blocked'
        ? 'Member is blocked and estimated at 0 hours.'
        : 'Member reported 0 available hours.');
    } else if (reading.estimatedHours !== null && freeHoursToday === null && freeHoursThisWeek === null) {
      freeHoursThisWeek = reading.estimatedHours;
      constraints.push(`Estimated ${reading.estimatedHours} hours (${reading.band}).`);
    } else if (reading.needsClarification) {
      constraints.push(`Named ${reading.availableDays.join(', ')} but did not say how many hours.`);
    }
    if (blockedDays.length > 0) {
      constraints.push(`Blocked ${blockedDays.join(', ')}.`);
    }
    if (availableWindows.length > 0) {
      constraints.push(`Available ${availableWindows.join(', ')}.`);
    }

    if (
      hoursMatches.length === 0 &&
      !statedZeroHours &&
      reading.band === 'unknown' &&
      /\b(hours?|hrs?)\b/i.test(fullText)
    ) {
      constraints.push(
        'Hours were mentioned, but the applicable time period is unclear.'
      );
    }

    // A full outage overrides stated availability. A single blocked day does not.
    if ((isUnavailable || statedZeroHours) && !dayDecline) {
      freeHoursToday = 0;
      freeHoursThisWeek = 0;
    }

    if (freeHoursToday === null && freeHoursThisWeek === null && !reading.needsClarification && reading.band === 'unknown') {
      constraints.push(
        'Exact free hours are unknown; availability has not been confirmed.'
      );
    }

    if (hasIllness && !isUnavailable && !statedZeroHours && freeHoursToday === null && freeHoursThisWeek === null) {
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

    const intake = message.chunks.find(chunk => chunk.intake === 'availability_intake');
    const intakeHours = intake?.extractedFact?.match(/(\d+(?:\.\d+)?)/);
    const hours = reading.needsClarification
      ? null
      : intakeHours
        ? Number(intakeHours[1])
        : reading.estimatedHours ?? freeHoursToday ?? freeHoursThisWeek ?? (!dayDecline && (isUnavailable || hasIllness) ? 0 : null);
    if (hours !== null) setFreeHours(message.senderId, hours);
    if (hours !== null || availableWindows.length > 0 || availableDays.length > 0 || blockedDays.length > 0) {
      rememberAvailability(message.senderId, {
        hours,
        windows: availableWindows,
        blockedDays,
        availableDays
      });
    }
    const sharedDays = reading.availableDays.filter(day => snapshot().team.some(member =>
      member.userId !== message.senderId && member.availableDays.some(item => item.toLowerCase() === day.toLowerCase())
    ));
    if (sharedDays.length > 0) {
      constraints.push(`Shared days with teammates: ${sharedDays.join(', ')}.`);
    }

    const summary: ScheduleSummary = {
      memberId: message.senderId,
      freeHoursToday,
      freeHoursThisWeek,
      upcomingHardDeadlines,
      activeConstraints: unique(constraints),
      availableDays,
      availableWindows,
      blockedDays,
      estimatedHours: dayDecline ? null : reading.estimatedHours,
      needsClarification: reading.needsClarification
      availableDays: reading.availableDays,
      availableWindows: reading.availableWindows,
      blockedDays: reading.blockedDays,
      estimatedHours: reading.estimatedHours,
      needsClarification: reading.needsClarification,
      sharedDays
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
