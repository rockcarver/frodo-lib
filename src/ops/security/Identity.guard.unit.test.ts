/**
 * Run tests
 *
 *        npm run test:only Identity.guard
 *
 * The text of the identity of a finding is made in one place, `Identity.ts`. A
 * second copy (in the baseline code, in another module, or in a test that works
 * out the text it expects) is a copy that is changed by hand, or is not changed,
 * when the identity changes: a test then proves the old text and not the code,
 * and two parts of the library could decide differently whether a record is
 * about a finding. This guard fails when a file of the security module, or one
 * of its test kits, writes the text out again: a list of the members of an
 * identity that is turned into text. It reads the files as text and starts
 * nothing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const kits = join(here, '..', '..', 'test', 'utils');

/**
 * The lists of members that are written inside a call of `JSON.stringify` or in
 * front of `.join(`, except the join with a NUL character, which is the recipe
 * of the id of a finding and has a guard of its own.
 */
const LISTS =
  /JSON\.stringify\(\s*\[([^\]]*)\]|\[([^\]]*)\]\s*\.join\((?!NUL\))/g;

/** How many times a text turns a list that holds a check and a realm (or a subject) into text: the shape of a copy of the identity. */
const copiesOfTheIdentity = (text: string): number =>
  [...text.matchAll(LISTS)].filter((match) => {
    const list = match[1] ?? match[2] ?? '';
    return (
      /\bcheck\b/.test(list) &&
      (/\brealm\b/.test(list) ||
        /\bsubject/.test(list) ||
        /canonicalSecurityRealm/.test(list))
    );
  }).length;

const filesOf = (directory: string, keep: (name: string) => boolean) =>
  (readdirSync(directory, { recursive: true }) as string[])
    .filter((name) => name.endsWith('.ts') && keep(basename(name)))
    .map((name) => join(directory, name));

describe('the text of an identity is written once', () => {
  const own = basename(fileURLToPath(import.meta.url));
  const production = filesOf(here, (name) => !name.endsWith('.test.ts'));
  const tests = [
    ...filesOf(here, (name) => name.endsWith('.test.ts') && name !== own),
    ...filesOf(kits, (name) => name.startsWith('Security')),
  ];

  it('looks at the files of the module and its test kits', () => {
    expect(production.map((file) => basename(file))).toEqual(
      expect.arrayContaining(['Identity.ts', 'Baseline.ts', 'Evaluate.ts'])
    );
    expect(tests.map((file) => basename(file))).toEqual(
      expect.arrayContaining([
        'Baseline.unit.test.ts',
        'Identity.unit.test.ts',
        'SecurityLoopbackKit.ts',
      ])
    );
  });

  it('turns the members of an identity into text in one place of the library, the module Identity', () => {
    const found = Object.fromEntries(
      production
        .map((file) => [
          basename(file),
          copiesOfTheIdentity(readFileSync(file, 'utf8')),
        ])
        .filter(([, count]) => count > 0)
    );
    expect(found).toEqual({ 'Identity.ts': 1 });
  });

  it('has no test and no test kit that makes the text itself: a test writes the text it expects as a literal', () => {
    expect(
      tests
        .filter((file) => copiesOfTheIdentity(readFileSync(file, 'utf8')) > 0)
        .map((file) => basename(file))
    ).toEqual([]);
  });

  it('keeps the module free of anything that reads a file or a process, and takes only the realm function from the baseline code', () => {
    const text = readFileSync(join(here, 'Identity.ts'), 'utf8');
    expect(text).not.toMatch(/from 'node:|from 'fs'|process\./);
    // the one import from the baseline code is a function that is only called later, so the cycle is safe
    const fromBaseline = [
      ...text.matchAll(/import \{([^}]*)\} from '\.\/Baseline'/g),
    ].flatMap(([, names]) =>
      names
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
    );
    expect(fromBaseline).toEqual(['canonicalSecurityRealm']);
    // the one function that turns the members into text is the only one that calls JSON.stringify
    expect(text.match(/JSON\.stringify\(/g)).toHaveLength(1);
  });

  it('is used by the code that compares a baseline', () => {
    const text = readFileSync(join(here, 'Baseline.ts'), 'utf8');
    expect(text).toMatch(/securityFindingIdentity\(/);
    expect(text).toMatch(/securityRecordIdentity\(/);
  });

  describe('sees a copy of the text', () => {
    it.each([
      ['JSON.stringify([component, check, realm, type, id])'],
      [
        'JSON.stringify([\n  c.component,\n  c.check,\n  canonicalSecurityRealm(r),\n])',
      ],
      ['JSON.stringify([finding.check, finding.subject.type])'],
      ["[component, check, realm, type, id].join('|')"],
      ['const key = [check, realm ?? null, subject.id].join(String(0))'],
    ])('in %s', (text) => {
      expect(copiesOfTheIdentity(text)).toBeGreaterThan(0);
    });

    it.each([
      ['JSON.stringify([check, type, id])'],
      ['JSON.stringify({ check, realm, subject })'],
      ["[realm, 'x'].join('/')"],
      ['JSON.stringify([realm, type])'],
      ["const ids = ['a', 'b'].join(',')"],
      ['[component, check, realm ?? "", type, id].join(NUL)'],
    ])('and not in %s', (text) => {
      expect(copiesOfTheIdentity(text)).toBe(0);
    });
  });
});
