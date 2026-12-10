/**
 * Run tests
 *
 *        npm run test:only -- src/utils/ExportImportUtils.unSubstitute
 *
 * `unSubstituteEnvParams` (on the facade as `utils.unSubstituteEnvParams`) puts the value of each name of a reader into the text
 * where `${NAME}` stands. A value is data, so it is put in as it is: the characters of the replacement patterns of a string
 * (`$$`, `$&`, `` $` ``, `$'`, `$1`, `$<name>`) are characters of a password like any other.
 *
 * Hermetic: made-up names and values, no network, no files.
 */
import { unSubstituteEnvParams } from './ExportImportUtils';

/** The values that the replacement patterns of a string would change. */
const PATTERN_VALUES: [string, string][] = [
  ['two dollar signs', 'p$$w'],
  ['an ampersand pattern', 'a$&b'],
  ['a pattern of the text before the match', 'a$`b'],
  ['a pattern of the text after the match', "a$'b"],
  ['a pattern of a group', 'a$1b'],
  ['a pattern of a named group', 'a$<n>b'],
  ['a dollar sign at the end', 'abc$'],
  ['only dollar signs', '$$$$'],
];

describe('unSubstituteEnvParams', () => {
  it.each(PATTERN_VALUES)(
    'puts a value with %s in as it is',
    (_what, value) => {
      expect(unSubstituteEnvParams('x ${KEY} y ${KEY} z', { KEY: value })).toBe(
        `x ${value} y ${value} z`
      );
    }
  );

  it.each([
    ['a plain value', 'plain', 'x plain y'],
    ['an empty value', '', 'x  y'],
    ['a value with a backslash', 'a\\b', 'x a\\b y'],
    ['a value with a newline', 'a\nb', 'x a\nb y'],
    ['a value that holds a closing brace', 'a}b', 'x a}b y'],
    ['a value with blanks around it', '  two  spaces ', 'x   two  spaces  y'],
  ])('puts %s in', (_what, value, expected) => {
    expect(unSubstituteEnvParams('x ${KEY} y', { KEY: value })).toBe(expected);
  });

  it('puts the values of several names in, each as it is', () => {
    expect(
      unSubstituteEnvParams('${A}:${B}:${A}', { A: 'a$$a', B: 'b$&b' })
    ).toBe('a$$a:b$&b:a$$a');
  });

  it('leaves a name that the reader does not hold, and a text without a placeholder, alone', () => {
    expect(unSubstituteEnvParams('x ${OTHER} y', { KEY: 'v$$' })).toBe(
      'x ${OTHER} y'
    );
    expect(unSubstituteEnvParams('no placeholder $$ here', { KEY: 'v' })).toBe(
      'no placeholder $$ here'
    );
  });
});
