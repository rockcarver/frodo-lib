/**
 * The scanner of the vocabulary guard of the MCP surface (`src/mcp/McpVocabulary.unit.test.ts` and
 * `src/mcp/McpVocabulary.source.unit.test.ts`). A capability is an entry of the library's catalog and a skill is only an agent skill, a
 * folder with a SKILL.md; the words are fixed by
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md
 * (a capability is an entry of the catalog, a tool is an MCP tool, a skill is a folder with a SKILL.md).
 *
 * It sits here, not in one of the tests, so that a test that comes later (the MCP server that serves agent skills) can widen the
 * allow list by a phrase without importing a test file, which would run the tests of that file again.
 */

/**
 * The phrases that may contain the letters "skill": an agent skill is a folder with a SKILL.md, and the protocol of skills over
 * MCP names its resources and methods in these words. A phrase counts only as a whole: "agent skillId" is not "agent skill".
 * The list is one constant so that a later change (the MCP server that serves agent skills) widens it narrowly, by a new phrase.
 */
export const SKILL_WORDING_ALLOW_LIST: readonly string[] = [
  'SKILL.md',
  'skill://',
  'skills/list',
  'skills/get',
  'agent skill',
  'agent skills',
  'Skills over MCP',
];

const WORD = /[A-Za-z0-9_]/;

/** The allow list as one regular expression: a phrase must not continue into or start inside a longer word. */
const ALLOWED = new RegExp(
  SKILL_WORDING_ALLOW_LIST.map((phrase) => {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const before = WORD.test(phrase[0]) ? '(?<![A-Za-z0-9_])' : '';
    const after = WORD.test(phrase[phrase.length - 1])
      ? '(?![A-Za-z0-9_])'
      : '';
    return `${before}${escaped}${after}`;
  }).join('|'),
  'g'
);

/**
 * Finds the word "skill" in a text, in any case and as part of any identifier, once the allowed phrases are taken out.
 *
 * @param text Any text: a description, a note, an answer, the source of a module.
 * @returns A few characters around each place that is left, in the order of the text; empty when the text is clean.
 */
export function findSkillWording(text: string): string[] {
  const rest = text.replace(ALLOWED, (phrase) => ' '.repeat(phrase.length));
  const found: string[] = [];
  for (const match of rest.matchAll(/skill/gi)) {
    const at = match.index ?? 0;
    found.push(
      text
        .slice(Math.max(0, at - 24), at + 32)
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return found;
}

/** Every key and every string of a value, nested as deep as it goes. */
export function textsOf(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  if (seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return value.flatMap((item) => textsOf(item, seen));
  return Object.entries(value).flatMap(([key, inner]) => [
    key,
    ...textsOf(inner, seen),
  ]);
}

/** The places of a value that carry the word, each with the label of the surface. */
export function wordingIn(label: string, value: unknown): string[] {
  return textsOf(value).flatMap((text) =>
    findSkillWording(text).map((place) => `${label}: ${place}`)
  );
}
