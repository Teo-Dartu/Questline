import { ParsedMessageEnvelope } from '../../types/parser.js';
import { SkillsSummary } from '../../types/agentOutputs.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';
import { addSkills, ensureMember } from '../../state/projectState.js';
import { catalogSkills } from '../../tools/skillCatalog.js';
import { isScheduleObject } from '../../tools/availability.js';

/**
 * Skills Agent:
 * Analyzes member competencies, logs self-reported proficiencies, and flags
 * technical friction points (e.g. Docker, database, React) from chat claims.
 */
export async function runSkillsAgent(message: ParsedMessageEnvelope): Promise<SkillsSummary> {
  try {
    console.log(`[SkillsAgent] Processing message ${message.messageId} from ${message.senderName}`);
    ensureMember(message.senderName, message.senderId);

    // 1. Keep skills claims and technical questions. Questions are friction, not noise.
    const skillChunks = message.chunks.filter(chunk => chunk.category === 'skills');
    const skillSignals = skillChunks.filter(chunk => chunk.type === 'claim' || chunk.type === 'question');

    // 2. Separate reported friction from stated competencies, including kickoff claims in the raw text.
    const frictionPoints = skillSignals.map(chunk => chunk.extractedFact || chunk.text);
    const proficiencies: string[] = [];
    const pairingPreferences: string[] = [];
    const analysisText = message.resolvedText || message.rawText;
    const source = `${analysisText}\n${message.chunks.map(chunk => chunk.text).join('\n')}`;

    for (const chunk of message.chunks) {
      if (chunk.type === 'task_volunteer' && chunk.extractedFact) {
        proficiencies.push(`Volunteered: ${chunk.extractedFact}`);
        pairingPreferences.push(`Claim: ${chunk.extractedFact}`);
      }
    }

    const volunteered = source.match(/\b(?:i can|i'll|i will|i volunteer to)\s+(?:take|do|own|handle|help with)\s+(?:the\s+)?(.+?)(?=\s+since\b|\s+because\b|[.?!]|$)/i);
    if (volunteered?.[1] && !isScheduleObject(volunteered[1])) {
      const task = volunteered[1].trim();
      proficiencies.push(`Volunteered: ${task}`);
      pairingPreferences.push(`Claim: ${task}`);
    }

    const gap = source.match(/\bi (?:don't|do not) know(?: how to(?: do)?)?\s+(.+?)(?=[.?!]|$)/i);
    if (gap?.[1]) {
      frictionPoints.push(`Does not know: ${gap[1].trim()}`);
    }

    const openTask = source.match(/\bwho can\s+(?:take|do|own|handle)\s+(?:the\s+)?(.+?)(?=[.?!]|$)/i);
    if (openTask?.[1]) {
      pairingPreferences.push(`Open task: ${openTask[1].trim()}`);
    }

    const declared = message.chunks
      .filter(chunk => chunk.intake === 'skill_profile')
      .flatMap(chunk => (chunk.extractedFact || chunk.text).split(',').map(skill => skill.trim()));
    const uniqueSkills = [...new Set([
      ...spokenSkills(analysisText),
      ...catalogSkills(message.rawText),
      ...declared,
      ...proficiencies.map(item => item.replace(/^Volunteered:\s*/i, ''))
    ].map(skill => skill.trim()).filter(skill => skill && skill.split(/\s+/).length <= 4 && !/^(claim|open task)/i.test(skill) && !isScheduleObject(skill)))];
    addSkills(message.senderId, uniqueSkills);

    const summary: SkillsSummary = {
      memberId: message.senderId,
      proficiencies,
      reportedFriction: frictionPoints,
      pairingPreferences
    };

    // 3. Autodocument success directly to skillsAgent's README.md
    updateAgentReadme({
      agentFolder: 'skillsAgent',
      status: 'Ready',
      lastActionSummary: `Assessed skills claims from ${message.senderName}. Logged ${frictionPoints.length} friction points.`
    });

    return summary;
  } catch (error: any) {
    // 4. Autodocument errors directly to skillsAgent's INCIDENT_LOG.md
    logAgentIncident({
      agentFolder: 'skillsAgent',
      title: 'Skills Analysis Rupture',
      rupture: error.message || String(error),
      response: 'Maintained empty friction list; prevented unhandled rejection',
      result: 'Logged rupture and notified delegator'
    });

    updateAgentReadme({
      agentFolder: 'skillsAgent',
      status: 'Blocked',
      lastActionSummary: `Skills analysis failed: ${error.message}`
    });

    throw error;
  }
}

function spokenSkills(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bi know\s+([^.?!]+)/gi,
    /\bi(?:'m| am) good at\s+([^.?!]+)/gi,
    /\bmy skills are\s+([^.?!]+)/gi,
    /\bi can work on\s+(?:the\s+)?([^.?!]+)/gi
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      for (const part of match[1].split(/,|\band\b/i)) {
        const skill = part.trim();
        if (skill && skill.split(/\s+/).length <= 3 && !isScheduleObject(skill)) found.push(skill);
      }
    }
  }
  return found;
}
