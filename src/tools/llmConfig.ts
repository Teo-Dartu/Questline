/**
 * One model setting for the parser and the delegator.
 * QUESTLINE_MODEL defaults to llama-3.1-8b-instant so calls stay off the
 * gpt-oss-20b daily cap. OPENAI_BASE_URL redirects that model at GitHub Models.
 */

export interface LlmTarget {
  endpoint: string;
  apiKey: string;
  model: string;
}

export function resolveLlm(): LlmTarget | null {
  const model = process.env.QUESTLINE_MODEL?.trim() || 'llama-3.1-8b-instant';
  const base = process.env.OPENAI_BASE_URL?.trim();
  if (base) {
    const apiKey = process.env.OPENAI_API_KEY?.trim() || process.env.GITHUB_TOKEN?.trim() || '';
    if (!apiKey) return null;
    const root = base.replace(/\/+$/, '');
    const endpoint = /\/chat\/completions$/.test(root) ? root : `${root}/chat/completions`;
    return { endpoint, apiKey, model };
  }
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    return { endpoint: 'https://api.groq.com/openai/v1/chat/completions', apiKey: groqKey, model };
  }
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      endpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: openaiKey,
      model: process.env.QUESTLINE_MODEL?.trim() || 'gpt-4o-mini'
    };
  }
  return null;
}

export function rateLimitError(status: number, body: string): Error | null {
  if (status !== 429 && !/rate_limit|tokens per (day|minute)/i.test(body)) return null;
  return new Error(`HTTP 429 rate limit on ${process.env.QUESTLINE_MODEL?.trim() || 'llama-3.1-8b-instant'}. Deterministic rules will apply.`);
}
