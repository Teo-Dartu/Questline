import { ParsedMessageEnvelope, ParsedChunk, IntakeTag, RecentChatMessage } from '../types/parser.js';
import { AVAILABILITY_RULES, describeAvailability, isScheduleObject, readAvailability } from './availability.js';
import { catalogSkills } from './skillCatalog.js';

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

4. "intake" when the clause is project kickoff:
   - "skill_profile": The person names skills or a task they can take ("I know React", "I can work on the database").
   - "availability_intake": The person states availability, including messy phrasing, not only "I have 10 hours".
   - null for ordinary claims, questions, and noise.

5. Availability claims:
${AVAILABILITY_RULES}
   Put the normalized bandwidth in "extractedFact". When a weekday is named, mention it there.

6. "extractedFact": A concise 1-sentence factual summary of the clause.

7. "can do", "free", or "available" followed by a day, time, or date (Friday, Wednesday, tomorrow, Dec 4th, 2pm) is category "schedule" and type "availability". Never category "skills".
   "Can't make Friday", "cannot make the meeting", "no longer free Friday", and "unavailable Friday" are category "schedule" and block that day. Do not treat the day as free.
   "can do" followed by a skill or task (Python, finance, presentation, UI) is category "skills" and type "task_volunteer".

8. An unrecorded deliverable ("we need to make a presentation") is category "progress" and type "new_task". Other kickoff goals are category "progress" and type "project_definition":
   - "we have a project due on December 4th" → extractedFact "December 4th"
   - "we're supposed to make a multi-agent tool for managing people's finances" → extractedFact "Finance Multi-Agent Tool"
   - "we need to make a presentation" → extractedFact "Presentation"
   - a group meeting or team sync → extractedFact "Group Meeting Sync"

Recent Conversation Context: {{recentHistory}}
When analyzing the incoming message, use the conversation context to resolve pronouns like 'that', 'it', or 'the former'. (e.g., if a previous message mentions 'making a presentation' and the user says 'I can do that', resolve the intent to volunteering for 'presentation').

Output MUST be valid JSON in this exact structure:
{
  "chunks": [
    {
      "type": "claim" | "question" | "noise" | "project_definition" | "availability" | "task_volunteer" | "new_task",
      "category": "schedule" | "progress" | "skills" | "other",
      "subType": "availability" | "deadline" | null,
      "intake": "skill_profile" | "availability_intake" | null,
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

  if (/\b(sick|busy|available|tomorrow|swamped|drowning|pitch in|pretty open|free|wednesday|thursday|friday|monday|tuesday|saturday|sunday)\b/i.test(lower)) {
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

function extractSkillNames(rawText: string): string[] {
  const found = new Set<string>(catalogSkills(rawText));
  const patterns = [
    /\bi know\s+([^.?!]+)/gi,
    /\bi(?:'m| am) good at\s+([^.?!]+)/gi,
    /\bmy skills are\s+([^.?!]+)/gi,
    /\bi can work on\s+(?:the\s+)?([^.?!]+)/gi
  ];
  for (const pattern of patterns) {
    for (const match of rawText.matchAll(pattern)) {
      for (const part of match[1].split(/\s*,\s*|\s+and\s+/i)) {
        const skill = part.replace(/\b(?:have|with|pretty well|really well)\b.*$/i, '').trim();
        if (!skill || /\d/.test(skill) || isScheduleObject(skill)) continue;
        found.add(skill);
      }
    }
  }
  return [...found];
}

function extractHours(rawText: string): number | null {
  const match = rawText.match(/\b(\d+(?:\.\d+)?)\s*(?:free\s*)?(?:hours?|hrs?)\b/i);
  return match ? Number(match[1]) : null;
}

function asIntake(value: unknown): IntakeTag | undefined {
  return value === 'skill_profile' || value === 'availability_intake' ? value : undefined;
}

const MONTHS: Record<string, string> = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June',
  jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December'
};

function ordinal(day: number): string {
  const teen = day % 100;
  if (teen >= 11 && teen <= 13) return `${day}th`;
  const suffix = ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th';
  return `${day}${suffix}`;
}

function normalizeDeadline(raw: string): string {
  const named = raw.match(/([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?/i);
  if (!named) return raw.trim();
  const month = MONTHS[named[1].slice(0, 3).toLowerCase()] ?? named[1];
  return `${month} ${ordinal(Number(named[2]))}`;
}

export interface ProjectFacts {
  deadline?: string;
  deliverables: string[];
  subtasks: { parent: string; name: string }[];
  meetings: { title: string; day: string }[];
}

function taskLabel(name: string): string {
  const cleaned = name.replace(/^(?:the|a|an)\s+/i, '').replace(/[.?!]+$/g, '').trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function splitTaskList(raw: string): string[] {
  return raw.split(/\s*,\s*|\s+and\s+/i)
    .map(part => part.replace(/^(?:and\s+)/i, ''))
    .map(taskLabel)
    .filter(name => name && name.split(/\s+/).length <= 6 && !isScheduleObject(name) && !/^(subtasks?|parts?|steps?|and|the)$/i.test(name));
}

function canonicalParent(raw: string, deliverables: string[]): string {
  const cleaned = raw.replace(/^(?:the|a|an)\s+/i, '').replace(/[.?!]+$/g, '').trim();
  const known = deliverables.find(name => name.toLowerCase().includes(cleaned.toLowerCase()) || cleaned.toLowerCase().includes(name.toLowerCase()));
  if (known) return known;
  if (/presentation/i.test(cleaned)) return 'Presentation';
  if (/finance/i.test(cleaned)) return 'Finance Multi-Agent Tool';
  return taskLabel(cleaned);
}

function extractSubtasks(text: string, deliverables: string[]): { parent: string; name: string }[] {
  const found: { parent: string; name: string }[] = [];
  const patterns = [
    /\bsubtasks?\s+(?:for|of|on|under)\s+(?:the\s+)?([^,.\n]{1,40}?)\s+(?:are|include|includes|:)\s+([^.!?]+)/gi,
    /\b(?:the\s+)?([^,.\n]{1,40}?)\s+subtasks?\s+(?:are|include|includes|:)\s+([^.!?]+)/gi,
    /\b(?:break|split|breaks|splits)\s+(?:the\s+)?([^,.\n]{1,40}?)\s+(?:down\s+)?into\s+([^.!?]+)/gi,
    /\bparts?\s+(?:of|for)\s+(?:the\s+)?([^,.\n]{1,40}?)\s+(?:are|include|includes|:)\s+([^.!?]+)/gi,
    /\bsubtasks?\s*(?::|are|include|includes)\s+([^.!?]+)/gi
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const explicitParent = match.length > 2 ? match[1] : '';
      const list = match[match.length - 1];
      const parent = explicitParent
        ? canonicalParent(explicitParent, deliverables)
        : deliverables[deliverables.length - 1] ?? 'Project';
      if (!parent || parent.split(/\s+/).length > 6 || /^(subtasks?|are|include|for|the|a|an|and)$/i.test(parent)) continue;
      for (const name of splitTaskList(list)) {
        if (!found.some(item => item.parent.toLowerCase() === parent.toLowerCase() && item.name.toLowerCase() === name.toLowerCase())) {
          found.push({ parent, name });
        }
      }
    }
  }
  return found;
}

function extractMeetings(text: string): { title: string; day: string }[] {
  const clauses = text.split(/[.!?]+/).map(clause => clause.trim()).filter(clause =>
    /\b(group meeting|team sync|meeting sync|let'?s meet|lets meet|meet on|meeting on|group meet)\b/i.test(clause)
  );
  if (!clauses.length) return [];
  const meetings: { title: string; day: string }[] = [];
  for (const clause of clauses) {
    const days = readAvailability(clause).availableDays;
    const when = days.length ? days : ['Not set'];
    for (const day of when) {
      if (!meetings.some(item => item.day.toLowerCase() === day.toLowerCase())) {
        meetings.push({ title: 'Group meeting', day });
      }
    }
  }
  return meetings;
}

/** Pull a due date, deliverables, subtasks, and group meetings out of a kickoff message. */
export function extractProjectFacts(text: string): ProjectFacts {
  const deliverables: string[] = [];
  const deadlineMatch = text.match(/\b(?:due|deadline)\s+(?:on\s+|by\s+)?((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i);
  if (/multi-agent tool for managing (?:people'?s )?finances/i.test(text)) deliverables.push('Finance Multi-Agent Tool');
  if (/\b(?:make|making|create|creating|build|building|do|doing|prepare|preparing|put together)\s+(?:a\s+|the\s+)?presentation\b|\bpresentation\b/i.test(text)) deliverables.push('Presentation');
  if (/\bgroup meeting(?:\s+sync)?\b|\bteam sync\b|\bmeeting sync\b/i.test(text)) deliverables.push('Group Meeting Sync');
  return {
    deadline: deadlineMatch ? normalizeDeadline(deadlineMatch[1]) : undefined,
    deliverables,
    subtasks: extractSubtasks(text, deliverables),
    meetings: extractMeetings(text)
  };
}

function spokenDeliverable(name: string): string {
  if (name === 'Presentation') return 'the presentation';
  if (name === 'Finance Multi-Agent Tool') return 'the finance multi-agent tool';
  if (name === 'Group Meeting Sync') return 'the group meeting sync';
  return `the ${name}`;
}

function referentFrom(history: RecentChatMessage[], former: boolean): string | null {
  for (const turn of [...history].reverse()) {
    const facts = extractProjectFacts(turn.text);
    if (facts.deliverables.length === 0) continue;
    const picked = former ? facts.deliverables[0] : facts.deliverables[facts.deliverables.length - 1];
    return spokenDeliverable(picked);
  }
  return null;
}

/** Replace that/it/the former using the last few messages. */
export function resolvePronouns(rawText: string, history: RecentChatMessage[]): string {
  if (!history.length || !/\b(that|it|the former)\b/i.test(rawText)) return rawText;
  const former = /\bthe former\b/i.test(rawText);
  const referent = referentFrom(history, former);
  if (!referent) return rawText;
  return rawText
    .replace(/\bthe former\b/gi, referent)
    .replace(/\b(do|take|handle|finish|own)\s+(?:that|it)\b/gi, `$1 ${referent}`);
}

function isPureDayAvailability(text: string): boolean {
  if (!/\b(can do|free|available)\b/i.test(text)) return false;
  if (/\b(know|python|react|tailwind|docker|presentation|figma|ui|api|sql|finance)\b/i.test(text)) return false;
  return isScheduleObject(text.replace(/^[\s\S]*?\b(?:can do|free|available)\b\s+/i, '')) || readAvailability(text).band === 'meeting';
}

function definitionChunk(fact: string, text: string, index: number, kind: 'project_definition' | 'new_task' = 'project_definition'): ParsedChunk {
  return {
    id: `chunk-def-${index}`,
    type: kind,
    category: 'progress',
    text,
    extractedFact: fact
  };
}

function mergeUnderstanding(text: string, chunks: ParsedChunk[]): ParsedChunk[] {
  const next = chunks.map(chunk => {
    if (chunk.type === 'project_definition' || !isPureDayAvailability(chunk.text || text)) return chunk;
    return {
      ...chunk,
      type: 'availability' as const,
      category: 'schedule' as const,
      subType: 'availability' as const,
      intake: 'availability_intake' as const
    };
  });
  const facts = extractProjectFacts(text);
  let cursor = next.length;
  if (facts.deadline && !next.some(chunk => chunk.type === 'project_definition' && chunk.extractedFact === facts.deadline)) {
    next.push(definitionChunk(facts.deadline, text, ++cursor));
  }
  for (const name of facts.deliverables) {
    if (!next.some(chunk => (chunk.type === 'new_task' || chunk.type === 'project_definition') && chunk.extractedFact === name)) {
      next.push(definitionChunk(name, text, ++cursor, 'new_task'));
    }
  }
  for (const subtask of facts.subtasks) {
    const fact = `${subtask.parent}: ${subtask.name}`;
    if (!next.some(chunk => chunk.type === 'new_task' && chunk.extractedFact === fact)) {
      next.push(definitionChunk(fact, text, ++cursor, 'new_task'));
    }
  }
  const volunteer = text.match(/\b(?:i can|i'll|i will)\s+(?:do|take|handle)\s+(?:the\s+)?([^.?!,]+)/i);
  if (volunteer && !isScheduleObject(volunteer[1]) && !next.some(chunk => chunk.type === 'task_volunteer')) {
    next.push({
      id: `chunk-vol-${++cursor}`,
      type: 'task_volunteer',
      category: 'skills',
      text,
      extractedFact: taskLabel(volunteer[1])
    });
  }
  return next;
}

/** Guarantees kickoff tags even when the model omits them. */
export function annotateIntake(rawText: string, chunks: ParsedChunk[]): ParsedChunk[] {
  const next = chunks.map(chunk => ({ ...chunk }));
  const skills = extractSkillNames(rawText);
  const hours = extractHours(rawText);
  const availability = readAvailability(rawText);

  if (skills.length > 0) {
    const existing = next.find(chunk => chunk.intake === 'skill_profile');
    if (existing) {
      existing.extractedFact = skills.join(', ');
    } else {
      next.push({
        id: `chunk-${next.length + 1}`,
        type: 'claim',
        category: 'skills',
        intake: 'skill_profile',
        text: rawText,
        extractedFact: skills.join(', ')
      });
    }
  }

  if (availability.band !== 'unknown') {
    const fact = hours !== null ? `${hours} hours` : describeAvailability(availability);
    const existing = next.find(chunk => chunk.intake === 'availability_intake');
    const fields = {
      extractedFact: fact,
      availableDays: availability.availableDays,
      estimatedHours: availability.estimatedHours
    };
    if (existing) {
      Object.assign(existing, fields);
    } else {
      next.push({
        id: `chunk-${next.length + 1}`,
        type: 'claim',
        category: 'schedule',
        subType: 'availability',
        intake: 'availability_intake',
        text: rawText,
        ...fields
      });
    }
  }

  return next;
}

function asChunkType(value: unknown): ParsedChunk['type'] {
  return value === 'question' || value === 'noise' || value === 'project_definition' || value === 'availability' || value === 'task_volunteer' || value === 'new_task' ? value : 'claim';
}

function historyBlock(history: RecentChatMessage[]): string {
  if (!history.length) return '(none)';
  return history.map(turn => `${turn.senderName}: ${turn.text}`).join('\n');
}

export async function parseChatMessage(
  rawText: string,
  senderId: string,
  senderName: string,
  messageId: string = `msg_${Date.now()}`,
  recentHistory: RecentChatMessage[] = []
): Promise<ParsedMessageEnvelope> {
  const timestamp = new Date().toISOString();
  const history = recentHistory.slice(-8);
  const resolvedText = resolvePronouns(rawText, history);
  let parsedChunks: ParsedChunk[] = [];

  try {
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      parsedChunks = heuristicFallbackParse(resolvedText);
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
            { role: 'system', content: SYSTEM_PROMPT.split('{{recentHistory}}').join(historyBlock(history)) },
            { role: 'user', content: `Sender: ${senderName}\nRecent Conversation Context: ${historyBlock(history)}\nMessage: "${rawText}"${resolvedText !== rawText ? `\nResolved message: "${resolvedText}"` : ''}` }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1
        }),
        signal: AbortSignal.timeout(20000)
      });

      if (!response.ok) {
        throw new Error(`API returned status ${response.status}`);
      }

      const data = await response.json();
      const parsedJson = JSON.parse(data.choices?.[0]?.message?.content || '{}');

      if (Array.isArray(parsedJson.chunks)) {
        parsedChunks = parsedJson.chunks.map((c: any, index: number) => ({
          id: `chunk-${index + 1}`,
          type: asChunkType(c.type),
          category: c.category || 'other',
          subType: c.subType || undefined,
          intake: asIntake(c.intake),
          text: c.text || resolvedText,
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
      resolvedText,
      chunks: mergeUnderstanding(resolvedText, annotateIntake(resolvedText, actionableChunks.length > 0 ? actionableChunks : parsedChunks))
    };

  } catch (error: any) {
    console.warn('[Parser] Falling back to heuristic parsing:', error.message);

    return {
      messageId,
      senderId,
      senderName,
      timestamp,
      rawText,
      resolvedText,
      chunks: mergeUnderstanding(resolvedText, annotateIntake(resolvedText, heuristicFallbackParse(resolvedText)))
    };
  }
}

export const parseMessageEnvelope = parseChatMessage;