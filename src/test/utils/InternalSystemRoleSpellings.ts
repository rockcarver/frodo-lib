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
 * What a spelling is to the regular module:
 * - `case`: the id, apart from case; a system role id, refused as one;
 * - `not-one-name`: an id that is not one name (a blank at an end, a tab, a slash, `?`, `#`, `%`, a control character, dots
 *   that a request layer resolves); refused as an id that is not one name, before it is compared with the list;
 * - `parameter`: one name that a server that cuts the path parameters off reads as the system role before the `;`; refused as one.
 */
export type SpellingKind = 'case' | 'not-one-name' | 'parameter';

export type Spelling = { text: string; kind: SpellingKind };

/**
 * The 18 spellings of an internal system role id: three in the case of the letters and fifteen that are not exactly the id.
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
  ];
}

/** the start of the message of the plain error that a regular function refuses an id that is not one name with */
export const NOT_ONE_NAME_MESSAGE = 'The internal role id is not one name';
