/**
 * The ids of the internal system roles and the spellings of each of them that a caller, a file or a request path can hold. The
 * tests of the regular and the system role modules run every function over all of them: a spelling that reaches a system role
 * through a function that only compared the id with the list is a leak, and a spelling that a function accepts as a system role
 * id when it is not one is a leak of the other side. Test-only: plain data, no import.
 */

/** the seven internal system role ids, as the guards are meant to know them (a copy, so that a change of the list shows) */
export const SEVEN_SYSTEM_ROLE_IDS = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

/**
 * What a spelling is to the regular module, and to the system module:
 * - `case`: the id, apart from the case of its ASCII letters; refused by the regular module as a system role, and the only kind that
 *   the system module accepts (it sends the listed spelling);
 * - `folded`: one name that is not the id but folds onto it (a format character, a dash, a compatibility form, a combining mark);
 *   refused by the regular module as a system role, and by the system module as not a member;
 * - `not-one-name`: an id that is not one name (a blank at an end, also before a `;`, a tab, a slash, `?`, `#`, `%`, a control
 *   character, dots that a request layer resolves); refused by the regular module as an id that is not one name, before it is
 *   compared with the list, and by the system module as not a member;
 * - `parameter`: one name that a server that cuts the path parameters off reads as the system role before the `;`; refused by the
 *   regular module as a system role, and by the system module as not a member.
 */
export type SpellingKind = 'case' | 'folded' | 'not-one-name' | 'parameter';

export type Spelling = { text: string; kind: SpellingKind };

/**
 * The spellings of an internal system role id that are not about Unicode folding: three in the case of the letters, and the ones
 * that a request path, a query, a fragment, a blank or a path parameter make of an id.
 * @param {string} id one of the seven ids
 * @returns {Spelling[]} the spellings, the id itself first
 */
export function spellingsOf(id: string): Spelling[] {
  const alternating = id
    .split('')
    .map((c, i) => (i % 2 ? c.toUpperCase() : c))
    .join('');
  return [
    { text: id, kind: 'case' },
    { text: id.toUpperCase(), kind: 'case' },
    { text: alternating, kind: 'case' },
    { text: `${id} `, kind: 'not-one-name' },
    { text: ` ${id}`, kind: 'not-one-name' },
    { text: `${id}\t`, kind: 'not-one-name' },
    { text: `${id}%20`, kind: 'not-one-name' },
    { text: id.replace('-', '%2D'), kind: 'not-one-name' },
    { text: id.replace('-', '%2d'), kind: 'not-one-name' },
    { text: id.toUpperCase().replace('-', '%2D'), kind: 'not-one-name' },
    { text: `${id}/`, kind: 'not-one-name' },
    { text: `./${id}`, kind: 'not-one-name' },
    { text: `x/../${id}`, kind: 'not-one-name' },
    { text: `${id}?a=b`, kind: 'not-one-name' },
    { text: `${id}#f`, kind: 'not-one-name' },
    { text: `${id};x`, kind: 'parameter' },
    { text: `${id}\u0000`, kind: 'not-one-name' },
    { text: id.replace('o', '%6F'), kind: 'not-one-name' },
    // a blank, of any kind, at the end of the name that a `;` ends: the part before the `;` has to be one name too
    { text: `${id} ;x`, kind: 'not-one-name' },
    { text: `${id}\u00A0;x`, kind: 'not-one-name' },
    { text: `${id}\u2003;x`, kind: 'not-one-name' },
    { text: `${id}\u3000;x`, kind: 'not-one-name' },
    { text: `${id}\u2028;x`, kind: 'not-one-name' },
    { text: `${id}\t;x`, kind: 'not-one-name' },
    // a format character is no blank, and is no part of the name of a role: it folds away
    { text: `\uFEFF${id}`, kind: 'folded' },
    { text: `\uFEFF${id};x`, kind: 'folded' },
    { text: `${id}\u200B`, kind: 'folded' },
    { text: `${id}\u00AD;x`, kind: 'folded' },
    // something that is not one name after a `;`: the whole id has to be one name, not only the part before the `;`
    { text: `x;y/../${id}`, kind: 'not-one-name' },
    { text: `x;y%2F..%2F${id}`, kind: 'not-one-name' },
    { text: `${id};x/y`, kind: 'not-one-name' },
    { text: `${id};x?y`, kind: 'not-one-name' },
    { text: `${id};x;y/..`, kind: 'not-one-name' },
  ];
}

export type Folding = {
  name: string;
  /** the spelling of an id, or undefined when the id has no character for the folding to change */
  make: (id: string) => string | undefined;
};

/** the id with the first `from` replaced by `to`, or undefined when the id has no `from` */
const replaceFirst = (id: string, from: string, to: string) =>
  id.includes(from) ? id.replace(from, to) : undefined;

/** the id with `insert` after `at` characters, the middle of the id when `at` is `middle` */
const insertAt = (
  id: string,
  at: number | 'middle' | 'end',
  insert: string
) => {
  const index =
    at === 'middle' ? Math.floor(id.length / 2) : at === 'end' ? id.length : at;
  return `${id.slice(0, index)}${insert}${id.slice(index)}`;
};

/** the id with every letter a to z, and the hyphen, in its full width form */
const fullWidth = (id: string) =>
  id
    .replace(/[a-z]/g, (c) =>
      String.fromCharCode(0xff41 + c.charCodeAt(0) - 97)
    )
    .replace('-', '\uFF0D');

/**
 * Spellings that fold onto an id although no letter of them is a case of it: the compatibility forms of the letters, the dashes,
 * the combining marks (all kinds), the format characters, the Hangul fillers and the unassigned default ignorables, and the
 * Mongolian free variation sign, inserted and as a dash. Each is one name (`isRequestSegment` accepts it), so only the comparison
 * with the list can stop it. The table is what the regular functions fold (`canonicalInternalRoleId`), a documented superset of
 * what a platform may match (Unicode string preparation, Java `equalsIgnoreCase`; the platform's own matching is not verified):
 * the regular functions refuse all of them, the system functions accept none. What it does not hold, because the functions do not
 * fold it, is a path that a server normalises before it parses it (U+037E, U+FF1B, U+FE54 as `;`, U+FF0F as `/`).
 */
export const FOLDINGS: Folding[] = [
  {
    name: 'dotless i (U+0131) for the first i',
    make: (id) => replaceFirst(id, 'i', '\u0131'),
  },
  {
    name: 'capital I with a dot (U+0130) for the first i',
    make: (id) => replaceFirst(id, 'i', '\u0130'),
  },
  {
    name: 'long s (U+017F) for the first s',
    make: (id) => replaceFirst(id, 's', '\u017F'),
  },
  {
    name: 'Kelvin sign (U+212A) for the first k',
    make: (id) => replaceFirst(id, 'k', '\u212A'),
  },
  { name: 'full width letters and hyphen', make: fullWidth },
  {
    name: 'a full width first letter',
    make: (id) =>
      String.fromCharCode(0xff41 + id.charCodeAt(0) - 97) + id.slice(1),
  },
  {
    name: 'a mathematical bold first letter',
    make: (id) =>
      String.fromCodePoint(0x1d41a + id.charCodeAt(0) - 97) + id.slice(1),
  },
  {
    name: 'superscript o (U+1D52) for the first o',
    make: (id) => replaceFirst(id, 'o', '\u1D52'),
  },
  {
    name: 'circled o (U+24DE) for the first o',
    make: (id) => replaceFirst(id, 'o', '\u24DE'),
  },
  ...[
    ['hyphen', '\u2010'],
    ['non-breaking hyphen', '\u2011'],
    ['figure dash', '\u2012'],
    ['en dash', '\u2013'],
    ['em dash', '\u2014'],
    ['horizontal bar', '\u2015'],
    ['minus sign', '\u2212'],
    ['full width hyphen-minus', '\uFF0D'],
    ['small em dash', '\uFE58'],
    ['small hyphen-minus', '\uFE63'],
    ['Armenian hyphen', '\u058A'],
    ['Hebrew maqaf', '\u05BE'],
    ['Mongolian soft hyphen', '\u1806'],
    ['hyphen bullet', '\u2043'],
    ['superscript minus', '\u207B'],
    ['subscript minus', '\u208B'],
    ['double oblique hyphen', '\u2E17'],
    ['wave dash', '\u301C'],
  ].map(([name, dash]) => ({
    name: `${name} (U+${dash.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}) for the hyphen`,
    make: (id: string) => replaceFirst(id, '-', dash),
  })),
  {
    name: 'a combining acute accent after the first letter',
    make: (id) => insertAt(id, 1, '\u0301'),
  },
  {
    name: 'a combining tilde at the end',
    make: (id) => insertAt(id, 'end', '\u0303'),
  },
  {
    name: 'a combining grapheme joiner in the middle',
    make: (id) => insertAt(id, 'middle', '\u034F'),
  },
  {
    name: 'o with an acute accent (U+00F3) for the first o',
    make: (id) => replaceFirst(id, 'o', '\u00F3'),
  },
  {
    name: 'o with an acute accent in its decomposed form for the first o',
    make: (id) => replaceFirst(id, 'o', 'o\u0301'),
  },
  {
    name: 'a soft hyphen at the start',
    make: (id) => insertAt(id, 0, '\u00AD'),
  },
  {
    name: 'a soft hyphen in the middle',
    make: (id) => insertAt(id, 'middle', '\u00AD'),
  },
  {
    name: 'a soft hyphen at the end',
    make: (id) => insertAt(id, 'end', '\u00AD'),
  },
  {
    name: 'a zero width space at the start',
    make: (id) => insertAt(id, 0, '\u200B'),
  },
  {
    name: 'a zero width space in the middle',
    make: (id) => insertAt(id, 'middle', '\u200B'),
  },
  {
    name: 'a zero width space at the end',
    make: (id) => insertAt(id, 'end', '\u200B'),
  },
  {
    name: 'a zero width non-joiner in the middle',
    make: (id) => insertAt(id, 'middle', '\u200C'),
  },
  {
    name: 'a zero width joiner in the middle',
    make: (id) => insertAt(id, 'middle', '\u200D'),
  },
  {
    name: 'a word joiner in the middle',
    make: (id) => insertAt(id, 'middle', '\u2060'),
  },
  {
    name: 'a byte order mark in the middle',
    make: (id) => insertAt(id, 'middle', '\uFEFF'),
  },
  {
    name: 'a left-to-right mark in the middle',
    make: (id) => insertAt(id, 'middle', '\u200E'),
  },
  {
    name: 'a right-to-left override at the start',
    make: (id) => insertAt(id, 0, '\u202E'),
  },
  {
    name: 'a bidirectional isolate at the end',
    make: (id) => insertAt(id, 'end', '\u2066'),
  },
  {
    name: 'a spacing mark (U+0903) in the middle',
    make: (id) => insertAt(id, 'middle', '\u0903'),
  },
  {
    name: 'an enclosing mark (U+20DD) in the middle',
    make: (id) => insertAt(id, 'middle', '\u20DD'),
  },
  {
    name: 'a Mongolian free variation sign (U+1806) at the start',
    make: (id) => insertAt(id, 0, '\u1806'),
  },
  {
    name: 'a Mongolian free variation sign (U+1806) in the middle',
    make: (id) => insertAt(id, 'middle', '\u1806'),
  },
  {
    name: 'a Mongolian free variation sign (U+1806) at the end',
    make: (id) => insertAt(id, 'end', '\u1806'),
  },
  {
    name: 'a Mongolian free variation sign (U+1806) next to the hyphen',
    make: (id) => insertAt(id, id.indexOf('-'), '\u1806'),
  },
  {
    name: 'a Hangul choseong filler (U+115F) in the middle',
    make: (id) => insertAt(id, 'middle', '\u115F'),
  },
  {
    name: 'a Hangul jungseong filler (U+1160) in the middle',
    make: (id) => insertAt(id, 'middle', '\u1160'),
  },
  {
    name: 'a Hangul filler (U+3164) in the middle',
    make: (id) => insertAt(id, 'middle', '\u3164'),
  },
  {
    name: 'a half width Hangul filler (U+FFA0) in the middle',
    make: (id) => insertAt(id, 'middle', '\uFFA0'),
  },
  {
    name: 'an unassigned default ignorable (U+2065) in the middle',
    make: (id) => insertAt(id, 'middle', '\u2065'),
  },
  {
    name: 'an unassigned default ignorable (U+FFF0) in the middle',
    make: (id) => insertAt(id, 'middle', '\uFFF0'),
  },
  {
    name: 'an unassigned default ignorable (U+E0000) in the middle',
    make: (id) => insertAt(id, 'middle', '\u{E0000}'),
  },
  {
    name: 'an unassigned default ignorable (U+E0080) in the middle',
    make: (id) => insertAt(id, 'middle', '\u{E0080}'),
  },
];

/** the start of the message of the plain error that a regular function refuses an id that is not one name with */
export const NOT_ONE_NAME_MESSAGE = 'The internal role id is not one name';

/**
 * The text of the plain error that a regular function refuses the id of a system role with, for the listed id: the refusal never
 * holds the spelling that was given, only the id of the role that it names.
 * @param {string} listedId one of the seven ids
 * @returns {string} the message
 */
export const SYSTEM_ROLE_REFUSAL = (listedId: string) =>
  `Internal role '${listedId}' is an internal system role. Use the internal system role functions for this role.`;
