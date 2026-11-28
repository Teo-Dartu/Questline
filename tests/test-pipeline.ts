/**
 * End-to-end harness: parser, three sub-agents, then the delegator.
 */

import { parseChatMessage } from '../src/tools/messageParser.js';
import { runScheduleAgent } from '../src/agents/scheduleAgent/index.js';
import { runSkillsAgent } from '../src/agents/skillsAgent/index.js';
import { runProgressAgent } from '../src/agents/progressAgent/index.js';
import { runDelegator } from '../src/agents/delegator/index.js';

async function runPipeline() {
  console.log('==================================================');
  console.log('RUNNING END-TO-END MULTI-AGENT PIPELINE');
  console.log('==================================================\n');

  const incomingMessage = "I finished the database setup, but I caught the flu and won't have time to work on the API before Friday. Does anyone know how to deploy Docker to Render?";
  console.log(`[Teams Input from Alice]: "${incomingMessage}"\n`);

  console.log('Step 1: Parsing compound statement...');
  const envelope = await parseChatMessage(incomingMessage, 'usr_alice', 'Alice');
  console.log(`   -> Extracted ${envelope.chunks.length} distinct clauses.`);
  envelope.chunks.forEach(chunk => console.log(`      - [${chunk.type.toUpperCase()}] [${chunk.category}] "${chunk.text}"`));

  console.log('\nStep 2: Querying sub-agents for objective facts...');
  const [scheduleFacts, skillsFacts, progressFacts] = await Promise.all([
    runScheduleAgent(envelope),
    runSkillsAgent(envelope),
    runProgressAgent(envelope)
  ]);

  console.log('   -> Schedule Facts:', JSON.stringify(scheduleFacts));
  console.log('   -> Skills Facts:  ', JSON.stringify(skillsFacts));
  console.log('   -> Progress Facts:', JSON.stringify(progressFacts));

  console.log('\nStep 3: Invoking Delegator for executive judgment...');
  const decision = await runDelegator({
    message: envelope,
    schedule: scheduleFacts,
    skills: skillsFacts,
    progress: progressFacts,
    teamRoster: [
      { userId: 'usr_alice', name: 'Alice', skills: ['PostgreSQL', 'Node.js'], availableHours: 0 },
      { userId: 'usr_bob', name: 'Bob', skills: ['Node.js', 'Express', 'Docker'], availableHours: 12 },
      { userId: 'usr_charlie', name: 'Charlie', skills: ['React', 'CSS'], availableHours: 10 }
    ]
  });

  console.log('\n==================================================');
  console.log('FINAL ORCHESTRATION DECISION');
  console.log('==================================================');
  console.log(`Rebalance Proposed:   ${decision.rebalanceProposed ? 'YES' : 'NO'}`);
  console.log(`Severity Level:       ${decision.severity.toUpperCase()}`);
  console.log(`Action Summary:       ${decision.actionSummary}`);
  console.log(`Recommended Assignee: ${decision.reassignedTo || 'None'}`);
  console.log(`Requires Approval:    ${decision.requiresApproval}`);
  console.log(`Rationale:            ${decision.rationale}`);
  console.log('==================================================\n');
}

runPipeline();
