/**
 * Run tests
 *
 *        npm run test:only IdRecipe.guard
 *
 * The recipe of a finding id is written once, in `securityFindingDigest`. A
 * second copy (in a test that works out the id it expects, or in other code)
 * is a copy that is changed by hand, or is not changed, when the recipe changes:
 * the test then proves the old recipe and not the code. This guard fails when
 * a file of the security module writes the recipe out again, that is, joins
 * parts with a NUL character. It reads the files as text and starts nothing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const kits = join(here, '..', '..', 'test', 'utils');

/** A NUL character written as an escape, in any of the forms that source text has. */
const NUL = /\\u0000|\\x00|\\0(?![0-9])|fromCharCode\(\s*0\s*\)/g;

/** How many times a text writes a NUL character as an escape. */
const nulEscapes = (text: string): number => (text.match(NUL) ?? []).length;

/** Whether a text hashes something and also writes a NUL character: the shape of a copy of the recipe. */
const looksLikeTheRecipe = (text: string): boolean =>
  /createHash|\.digest\(/.test(text) && nulEscapes(text) > 0;

const filesOf = (directory: string, keep: (name: string) => boolean) =>
  (readdirSync(directory, { recursive: true }) as string[])
    .filter((name) => name.endsWith('.ts') && keep(basename(name)))
    .map((name) => join(directory, name));

describe('the recipe of a finding id is written once', () => {
  const own = basename(fileURLToPath(import.meta.url));
  const production = filesOf(here, (name) => !name.endsWith('.test.ts'));
  const tests = [
    ...filesOf(here, (name) => name.endsWith('.test.ts') && name !== own),
    ...filesOf(kits, (name) => name.startsWith('Security')),
  ];

  it('looks at the files of the module and its test kits', () => {
    expect(production.map((file) => basename(file))).toContain('Evaluate.ts');
    expect(tests.map((file) => basename(file))).toEqual(
      expect.arrayContaining([
        'Evaluate.unit.test.ts',
        'Mitigate.unit.test.ts',
        'SecurityLoopbackKit.ts',
      ])
    );
  });

  it('joins parts with a NUL character in one place of the library, the function of the digest', () => {
    const found = Object.fromEntries(
      production
        .map((file) => [basename(file), nulEscapes(readFileSync(file, 'utf8'))])
        .filter(([, count]) => count > 0)
    );
    expect(found).toEqual({ 'Evaluate.ts': 1 });
    expect(readFileSync(join(here, 'Evaluate.ts'), 'utf8')).toMatch(
      /export function securityFindingDigest[\s\S]*?\.join\('\\u0000'\)/
    );
  });

  it('has no test and no test kit that hashes parts joined with a NUL character itself', () => {
    expect(
      tests
        .filter((file) => looksLikeTheRecipe(readFileSync(file, 'utf8')))
        .map((file) => basename(file))
    ).toEqual([]);
  });

  describe('sees a copy of the recipe', () => {
    const nul = String.fromCharCode(92) + 'u0000';
    it.each([
      [`createHash('sha256').update([a, b].join('${nul}'))`],
      [`const hash = createHash('sha256'); hash.update(a + '${nul}' + b)`],
      [`x.digest('hex'); parts.join("${String.fromCharCode(92)}x00")`],
      [`createHash('sha256').update(parts.join(String.fromCharCode(0)))`],
      [
        `createHash('sha256').update(parts.join('${String.fromCharCode(92)}0'))`,
      ],
    ])('in %s', (text) => {
      expect(looksLikeTheRecipe(text)).toBe(true);
    });

    it.each([
      [`createHash('sha256').update(text).digest('hex')`],
      [`const text = 'a${nul}b'; expect(rejects(text)).toBe(true)`],
      [`parts.join(',')`],
      [`createHash('sha256').update('x${String.fromCharCode(92)}01')`],
    ])('and not in %s', (text) => {
      expect(looksLikeTheRecipe(text)).toBe(false);
    });
  });
});
