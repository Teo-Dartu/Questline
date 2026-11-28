import { ParsedMessageEnvelope, ParsedChunk } from '../types/parser.js';

const SYSTEM_PROMPT = `You are the Message Parser for an automated team manager bot.
Analyze the student's group chat message, split compound thoughts into individual clauses, and classify each clause.

Rules:
1. "type":
   - "claim": Factual statements or status updates.
   - "question": Inquiries, help requests, or meeting time checks.
   - "noise": Chit-chat, greetings, or acknowledgments (e.g. "thanks!", "sounds good", "lol").

2. "category":
   - "schedule": Availability, sickness, delays, meeting times, deadlines.
   - "progress": Task completions, bugs, blockers, backlog status.
   - "skills": Asking for help with a tool, proficiency statements, technical struggles.
   - "other": Actionable statements not covered above.

3. "subType" (Only if category is "schedule"):
   - "availability": Sick days, free time, vacation, busy windows.
   - "deadline": Hard project deadlines or milestone dates.

4. "extractedFact": A concise 1-sentence factual summary of the clause.

Output MUST be valid JSON in this exact structure:
{
  "chunks": [
    {
      "type": "claim" | "question" | "noise",
      "category": "schedule" | "progress" | "skills" | "other",
      "subType": "availability" | "deadline" | null,
      "text": "original clause text",
      "extractedFact": "normalized summary"
    }
  ]
}`;

function heuristicFallbackParse(rawText: string): ParsedChunk[] {
  const lower = rawText.toLowerCase();

  if (/^(hi|hello|hey|thanks|thank you|ok|sounds good|haha|lol)[\s!.]*$/i.test(rawText.trim())) {
    return [{
      id: 'chunk-1',
      type: 'noise',
      category: 'other',
      text: rawText,
      extractedFact: 'Conversational filler or greeting'
    }];
  }

  if (lower.includes('sick') || lower.includes('busy') || lower.includes('available') || lower.includes('tomorrow')) {
    return [{
      id: 'chunk-1',
      type: 'claim',
      category: 'schedule',
      subType: 'availability',
      text: rawText,
      extractedFact: 'User stated an availability constraint'
    }];
  }

  if (lower.includes('finished') || lower.includes('done') || lower.includes('blocked')) {
    return [{
      id: 'chunk-1',
      type: 'claim',
      category: 'progress',
      text: rawText,
      extractedFact: 'User reported task progress or a blocker'
    }];
  }

  if (lower.includes('?') || lower.includes('anyone know') || lower.includes('how to')) {
    return [{
      id: 'chunk-1',
      type: 'question',
      category: lower.includes('docker') || lower.includes('react') || lower.includes('api') ? 'skills' : 'other',
      text: rawText,
      extractedFact: 'User asked a technical or procedural question'
    }];
  }

  return [{
    id: 'chunk-1',
    type: 'claim',
    category: 'other',
    text: rawText,
    extractedFact: rawText
  }];
}

export async function parseChatMessage(
  rawText: string,
  senderId: string,
  senderName: string,
  messageId: string = `msg_${Date.now()}`
): Promise<ParsedMessageEnvelope> {
  const timestamp = new Date().toISOString();
  let parsedChunks: ParsedChunk[] = [];

  try {
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      parsedChunks = heuristicFallbackParse(rawText);
    } else {
      const endpoint = process.env.GROQ_API_KEY
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';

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
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Sender: ${senderName}\nMessage: "${rawText}"` }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1
        })
      });

      if (!response.ok) {
        throw new Error(`API returned status ${response.status}`);
      }

      const data = await response.json();
      const parsedJson = JSON.parse(data.choices?.[0]?.message?.content || '{}');

      if (Array.isArray(parsedJson.chunks)) {
        parsedChunks = parsedJson.chunks.map((c: any, index: number) => ({
          id: `chunk-${index + 1}`,
          type: c.type || 'claim',
          category: c.category || 'other',
          subType: c.subType || undefined,
          text: c.text || rawText,
          extractedFact: c.extractedFact || ''
        }));
      } else {
        throw new Error('LLM response missing chunks array');
      }
    }

    const actionableChunks = parsedChunks.filter(c => c.type !== 'noise');

    return {
      messageId,
      senderId,
      senderName,
      timestamp,
      rawText,
      chunks: actionableChunks.length > 0 ? actionableChunks : parsedChunks
    };

  } catch (error: any) {
    console.warn('[Parser] Falling back to heuristic parsing:', error.message);
    
    return {
      messageId,
      senderId,
      senderName,
      timestamp,
      rawText,
      chunks: heuristicFallbackParse(rawText)
    };
  }
}