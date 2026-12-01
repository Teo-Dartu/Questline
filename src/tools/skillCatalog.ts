/**
 * Skills students actually name in chat, including aliases like "docs".
 */

const CATALOG: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\breact\b/i, name: 'React' },
  { pattern: /\btailwind\b/i, name: 'Tailwind' },
  { pattern: /\bui\b/i, name: 'UI' },
  { pattern: /\bpython\b/i, name: 'Python' },
  { pattern: /\bexpress\b/i, name: 'Express' },
  { pattern: /\bpostgre(?:s|sql)\b/i, name: 'PostgreSQL' },
  { pattern: /\bdocker\b/i, name: 'Docker' },
  { pattern: /\bdocumentation\b|\bdocs\b/i, name: 'Documentation' },
  { pattern: /\bnode(?:\.js)?\b/i, name: 'Node' },
  { pattern: /\bsql\b/i, name: 'SQL' },
  { pattern: /\bfrontend\b/i, name: 'Frontend' }
];

export function catalogSkills(rawText: string): string[] {
  return CATALOG.filter(entry => entry.pattern.test(rawText)).map(entry => entry.name);
}
