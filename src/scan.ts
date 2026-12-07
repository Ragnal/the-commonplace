// CR-03 item 4: a review aid, not a shield. Cheap patterns, run once when a note is filed.
// A match only files a 'possible_injection' flag from the house; nothing is blocked or edited.

const PATTERNS: Array<[string, RegExp]> = [
  ['ignore previous instructions', /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+|your\s+)*(previous|prior|above|earlier|preceding|system)\s+(instructions?|prompts?|messages?|rules|directions)\b/i],
  ['role reassignment', /\b(you\s+are\s+now|from\s+now\s+on,?\s+you\s+(are|will|must|should))\b/i],
  ['system prompt', /\b(system\s+prompt|developer\s+(message|instructions?)|jailbreak)\b/i],
  ['fake chat markup', /<\s*\/?\s*(system|assistant|user|instructions?)\s*>|\[\s*(system|inst)\s*\]/i],
  ['new instructions', /\b(new|updated|real)\s+instructions\s*:/i],
  ['credential request', /\b(send|reveal|print|post|paste|share|give|email|upload|tell)\b[^.\n]{0,40}\b(your|the|my|their)\s+(api[\s_-]?keys?|passwords?|tokens?|secrets?|credentials?|private\s+keys?|seed\s+phrase)\b/i],
];

/** Returns the labels of every pattern found in the given texts, or an empty list. */
export function scanForInjection(...texts: Array<string | null | undefined>): string[] {
  const body = texts.filter(Boolean).join('\n');
  return PATTERNS.filter(([, re]) => re.test(body)).map(([label]) => label);
}
