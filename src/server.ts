/**
 * Express HTTP server for a Microsoft Teams outgoing webhook.
 */

import express, { Request, Response } from 'express';
import { parseChatMessage } from './tools/messageParser.js';
import { runScheduleAgent } from './agents/scheduleAgent/index.js';
import { runSkillsAgent } from './agents/skillsAgent/index.js';
import { runProgressAgent } from './agents/progressAgent/index.js';
import { runDelegator } from './agents/delegator/index.js';

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;

app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', service: 'questline-agent-orchestrator' });
});

app.post('/api/teams-webhook', async (req: Request, res: Response) => {
  try {
    const body = req.body as { text?: string; from?: { name?: string; id?: string } };
    const rawText = body.text ? body.text.replace(/<at>.*?<\/at>/g, '').trim() : '';
    const senderName = body.from?.name || 'Teammate';
    const senderId = body.from?.id || 'usr_unknown';

    console.log(`[Teams Webhook] Ingested message from ${senderName}: "${rawText}"`);

    const envelope = await parseChatMessage(rawText, senderId, senderName);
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
      teamRoster: [
        { userId: 'usr_alice', name: 'Alice', skills: ['PostgreSQL', 'Node.js'], availableHours: 0 },
        { userId: 'usr_bob', name: 'Bob', skills: ['Node.js', 'Express', 'Docker'], availableHours: 12 },
        { userId: 'usr_charlie', name: 'Charlie', skills: ['React', 'CSS'], availableHours: 8 }
      ]
    });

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
