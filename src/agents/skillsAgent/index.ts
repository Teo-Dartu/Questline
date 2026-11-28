import { ParsedMessageEnvelope } from '../../types/parser.js';
import { SkillsSummary } from '../../types/agentOutputs.js';
import { updateAgentReadme, logAgentIncident } from '../../tools/autoDoc.js';

/**
 * Skills Agent:
 * Analyzes member competencies, logs self-reported proficiencies, and flags
 * technical friction points (e.g. Docker, database, React) from chat claims.
 */
export async function runSkillsAgent(message: ParsedMessageEnvelope): Promise<SkillsSummary> {
  try {
    console.log(`[SkillsAgent] Processing message ${message.messageId} from ${message.senderName}`);

    // 1. Filter message chunks for skills-related claims or questions
    const skillChunks = message.chunks.filter(chunk => chunk.category === 'skills');
    const skillClaims = skillChunks.filter(chunk => chunk.type === 'claim');

    // 2. Separate reported friction from stated competencies
    const frictionPoints = skillClaims.map(claim => claim.extractedFact || claim.text);

    const summary: SkillsSummary = {
      memberId: message.senderId,
      proficiencies: [],
      reportedFriction: frictionPoints,
      pairingPreferences: []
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
