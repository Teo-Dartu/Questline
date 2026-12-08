/**
 * Shared reading rules for messy student availability.
 * The parser prompt and the schedule agent both follow this text.
 */

export const AVAILABILITY_RULES = `When reading availability claims, extract both qualitative statements and approximate bandwidth. Do not require a rigid phrase like "I have X hours".
1. Specific windows: "I'm free Wednesday and Friday", "free on Wed and Fri", "free Wednesday afternoon and Friday", "Wednesday and Friday work for me", "I can meet Wednesday", "free after Thursday", "completely free starting Thursday afternoon".
   - Casual day lists are availability, not skills. Save the named days even when no hour count is given.
   - availableWindows keeps the spoken window, such as ["Wednesday afternoon", "Friday"] or ["Thursday afternoon"].
   - "Swamped Mon and Tue" blocks only those days. A later free window still counts.
   - "Can't make Friday", "cannot make the meeting", "no longer free Friday", and "unavailable Friday" block that day. Do not record it as free.
   - Afternoon or evening blocks with no wider phrase estimate to 4 hours.
   - "Completely free starting <day>" estimates to about 6 hours.
   - A named day with no hour count and no wider phrase is ambiguous. Do not invent a full-day number.
2. Vague availability:
   - "A little time" or "can pitch in" estimates to 3 hours (light).
   - "Pretty open", "have time this week", or "a decent chunk of time" estimates to 8 hours (standard).
   - "Swamped", "drowning in exams", or "sick" with no later free window estimates to 0 hours (blocked).
3. An explicit number of hours always wins over these estimates.
4. If a day is named but the hours are too ambiguous to assign a critical-path task, ask: "Sounds good! Do you think you'll have about 3–4 hours on <day>, or more?"`;

export type AvailabilityBand = 'explicit' | 'blocked' | 'light' | 'standard' | 'day_block' | 'meeting' | 'ambiguous' | 'unknown';

export interface AvailabilityReading {
  availableDays: string[];
  availableWindows: string[];
  blockedDays: string[];
  estimatedHours: number | null;
  band: AvailabilityBand;
  needsClarification: boolean;
}

const DAY_TOKEN = String.raw`mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?`;

function canonicalDay(token: string): string {
  const lower = token.toLowerCase();
  if (lower.startsWith('mon')) return 'Monday';
  if (lower.startsWith('tue')) return 'Tuesday';
  if (lower.startsWith('wed')) return 'Wednesday';
  if (lower.startsWith('thu')) return 'Thursday';
  if (lower.startsWith('fri')) return 'Friday';
  if (lower.startsWith('sat')) return 'Saturday';
  return 'Sunday';
}

function collectWindows(fragment: string): string[] {
  const windows: string[] = [];
  const pattern = new RegExp(`\\b(${DAY_TOKEN})(?:\\s+(morning|afternoon|evening))?\\b`, 'gi');
  for (const match of fragment.matchAll(pattern)) {
    const day = canonicalDay(match[1]);
    const label = match[2] ? `${day} ${match[2].toLowerCase()}` : day;
    if (!windows.some(item => item.toLowerCase() === label.toLowerCase())) windows.push(label);
  }
  return windows.filter(window => {
    const day = window.split(' ')[0];
    const richer = windows.some(other => other !== window && other.startsWith(`${day} `));
    return !(richer && !window.includes(' '));
  });
}

const NEGATIVE_SPAN = /\b(?:can(?:not|'t)|cannot|unable to|won'?t|will not|no longer|not)\b[\s\S]{0,40}?\b(?:make|attend|do|come|join|free|available)\b(?:\s+(?:the|a|an|on|this|our|that))?[^.,;]*?(?=\b(?:but|however|although)\b|[,.;]|$)|\b(?:unavailable|not free|not available|no longer free)\b[^.,;]{0,40}/gi;

function blockedDaysIn(rawText: string): string[] {
  const days: string[] = [];
  const swamped = rawText.match(/\b(?:swamped|slammed|drowning|busy|midterms?|exams?)[^.]{0,60}/i);
  if (swamped) days.push(...collectWindows(swamped[0]).map(window => window.split(' ')[0]));
  for (const match of rawText.matchAll(NEGATIVE_SPAN)) {
    days.push(...collectWindows(match[0]).map(window => window.split(' ')[0]));
  }
  return [...new Set(days)];
}

export function clarificationQuestion(day = 'that day'): string {
  return `Sounds good! Do you think you'll have about 3–4 hours on ${day}, or more?`;
}

const TIME_WORD = `(?:${DAY_TOKEN}|tomorrow|today|tonight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?)`;

/** "Friday", "2pm", or "December 4th" — not a skill or a deliverable. */
export function isScheduleObject(value: string): boolean {
  return new RegExp(`^(?:on\\s+|at\\s+)?(?:the\\s+|a\\s+|an\\s+)?${TIME_WORD}\\b`, 'i').test(value.trim());
}

const CASUAL_AVAILABILITY = /\b(?:free|available|open|starting|around|can meet|down for|works? for me|i'?m good|i am good)\b/i;

function canDoNamesATime(clause: string): boolean {
  const match = clause.match(/\bcan do\b\s+(.+)/i);
  return Boolean(match && isScheduleObject(match[1]));
}

function freeWindows(rawText: string): string[] {
  const windows: string[] = [];
  for (const clause of rawText.split(/[.!?;]+/)) {
    if (!CASUAL_AVAILABILITY.test(clause) && !canDoNamesATime(clause)) continue;
    const withoutDeadlines = clause.replace(/\b(?:before|until|by|due)\s+(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi, '');
    for (const window of collectWindows(withoutDeadlines)) {
      if (!windows.some(item => item.toLowerCase() === window.toLowerCase())) windows.push(window);
    }
  }
  return windows;
}

export function readAvailability(rawText: string): AvailabilityReading {
  const lower = rawText.toLowerCase();
  const blockedDays = blockedDaysIn(rawText);
  const withoutDeadlines = rawText.replace(/\b(?:before|until|by|due)\s+(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi, '');
  const mentioned = collectWindows(withoutDeadlines).filter(window => !blockedDays.includes(window.split(' ')[0]));
  const availableWindows = freeWindows(rawText).filter(window => !blockedDays.includes(window.split(' ')[0]));
  const daySource = availableWindows.length > 0 ? availableWindows : mentioned;
  const availableDays = [...new Set(daySource.map(window => window.split(' ')[0]))];
  const explicit = rawText.match(/\b(\d+(?:\.\d+)?)\s*(?:free\s*)?(?:hours?|hrs?)\b/i);
  const hardIllness = /\b(sick|ill|flu|fever|unwell|out of commission)\b/i.test(lower);
  const partialBlock = /\b(swamped|drowning|slammed)\b/i.test(lower);
  const freeLater = /\bcompletely free\b|\bfree starting\b/i.test(lower);
  const standard = /\b(pretty open|pretty free|wide open|mostly free|have time this week|got time this week|time this week|decent chunk of time)\b/i.test(lower);
  const light = /\b(a little time|a bit of time|pitch in|help out a little)\b/i.test(lower);
  const dayBlock = /\b(afternoon|evening|tonight|after class)\b/i.test(lower)
    || /\bafter\s+(?:mon|tue|wed|thu|fri|sat|sun)/i.test(lower);

  const base = { availableDays, availableWindows, blockedDays };

  if (explicit) {
    const hours = Number(explicit[1]);
    return { ...base, estimatedHours: hours, band: hours === 0 ? 'blocked' : 'explicit', needsClarification: false };
  }
  if (hardIllness || (partialBlock && !freeLater && !standard)) {
    return { ...base, estimatedHours: 0, band: 'blocked', needsClarification: false };
  }
  if (freeLater) {
    return { ...base, estimatedHours: 6, band: 'standard', needsClarification: false };
  }
  if (standard) {
    return { ...base, estimatedHours: 8, band: 'standard', needsClarification: false };
  }
  if (light) {
    return { ...base, estimatedHours: 3, band: 'light', needsClarification: false };
  }
  if (dayBlock) {
    return { ...base, estimatedHours: 4, band: 'day_block', needsClarification: false };
  }
  if (availableDays.length > 0 && (CASUAL_AVAILABILITY.test(lower) || /\bcan do\b/i.test(lower)) && !/\b(hours?|hrs?|\btime\b)\b/i.test(lower)) {
    return { ...base, estimatedHours: null, band: 'meeting', needsClarification: false };
  }
  if (availableDays.length > 0 && /\b(free|time|available|around|can work)\b/i.test(lower)) {
    return { ...base, estimatedHours: null, band: 'ambiguous', needsClarification: true };
  }
  if (blockedDays.length > 0 && availableDays.length === 0) {
    return { ...base, estimatedHours: null, band: 'blocked', needsClarification: false };
  }
  return { ...base, estimatedHours: null, band: 'unknown', needsClarification: false };
}

export function describeAvailability(reading: AvailabilityReading): string {
  const windows = reading.availableWindows.join(', ');
  const blocked = reading.blockedDays.length ? ` Blocked ${reading.blockedDays.join(', ')}.` : '';
  if (reading.band === 'explicit') return `${reading.estimatedHours} hours${windows ? ` (${windows})` : ''}`;
  if (reading.band === 'blocked' && reading.blockedDays.length > 0 && reading.estimatedHours == null) {
    return `Unavailable ${reading.blockedDays.join(', ')}.`;
  }
  if (reading.band === 'blocked') return `Blocked, 0 hours.${blocked}`.trim();
  if (reading.band === 'light') return `Light availability, about 3 hours${windows ? ` (${windows})` : ''}`;
  if (reading.band === 'standard') return `About ${reading.estimatedHours} hours${windows ? ` (${windows})` : ''}.${blocked}`.trim();
  if (reading.band === 'day_block') return `About 4 hours${windows ? ` (${windows})` : ''}`;
  if (reading.band === 'meeting') return `Available ${windows || reading.availableDays.join(', ')}`;
  if (reading.band === 'ambiguous') return `Available ${windows}; hours not specified`;
  return 'Availability was not stated';
}
