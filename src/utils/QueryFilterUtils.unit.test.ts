/**
 * Run tests
 *
 *        npm run test:only -- src/utils/QueryFilterUtils.unit
 *
 * `escapeFilterValue()` makes a value that a caller typed one string value inside a quoted string of a CREST `_queryFilter`. The
 * grammar (https://docs.pingidentity.com/pingidm/8/crest/crest-query.html and the section "Special characters in queries" of
 * https://docs.pingidentity.com/pingidm/8/objects-guide/queries.html) makes the backslash the escape character of a string and a
 * quote that is not escaped the end of it, so the backslash is escaped first and then the quote that the site uses. The value is
 * not URL encoded here: that is the job of the request that carries the filter.
 *
 * The expected texts below are written by hand, and every row is read back with a reader that follows the rules of the filter
 * parser (`src/test/utils/QueryFilterLiteral.ts`): the literal has to read as the typed value and has to end at the quote that
 * the site puts after it, so that nothing of the value is read as filter text.
 *
 * Unit test: no recordings, no tenant.
 */
import { readFilterLiteral } from '../test/utils/QueryFilterLiteral';
import { escapeFilterValue } from './QueryFilterUtils';

type Row = {
  name: string;
  value: string;
  /** the text inside a literal that is quoted with a double quote */
  double: string;
  /** the text inside a literal that is quoted with an apostrophe */
  single: string;
};

const ROWS: Row[] = [
  { name: 'plain name', value: 'plain', double: 'plain', single: 'plain' },
  { name: 'empty name', value: '', double: '', single: '' },
  {
    name: 'name with blanks, dots, hyphens and underscores',
    value: 'My Script 1.0-beta_2',
    double: 'My Script 1.0-beta_2',
    single: 'My Script 1.0-beta_2',
  },
  { name: 'double quote', value: 'a"b', double: 'a\\"b', single: 'a"b' },
  { name: 'apostrophe', value: "a'b", double: "a'b", single: "a\\'b" },
  { name: 'backslash', value: 'a\\b', double: 'a\\\\b', single: 'a\\\\b' },
  {
    name: 'backslash at the end (it must not escape the closing quote)',
    value: 'CORP\\',
    double: 'CORP\\\\',
    single: 'CORP\\\\',
  },
  {
    name: 'a quote that is already escaped (backslash and quote)',
    value: 'a\\"b',
    double: 'a\\\\\\"b',
    single: 'a\\\\"b',
  },
  {
    name: 'two backslashes',
    value: 'a\\\\b',
    double: 'a\\\\\\\\b',
    single: 'a\\\\\\\\b',
  },
  {
    name: 'filter text that ends the string and adds a clause (double quote)',
    value: 'x" or name pr or name eq "',
    double: 'x\\" or name pr or name eq \\"',
    single: 'x" or name pr or name eq "',
  },
  {
    name: 'filter text that ends the string and adds a clause (apostrophe)',
    value: "x' or name pr or name eq '",
    double: "x' or name pr or name eq '",
    single: "x\\' or name pr or name eq \\'",
  },
  {
    name: 'both quotes and a backslash',
    value: `a"b'c\\d`,
    double: `a\\"b'c\\\\d`,
    single: `a"b\\'c\\\\d`,
  },
  { name: 'asterisk', value: 'a*b', double: 'a*b', single: 'a*b' },
  { name: 'slash', value: 'a/b', double: 'a/b', single: 'a/b' },
  { name: 'percent sign', value: 'a%b', double: 'a%b', single: 'a%b' },
  { name: 'ampersand', value: 'A&B', double: 'A&B', single: 'A&B' },
  { name: 'plus sign', value: 'a+b', double: 'a+b', single: 'a+b' },
  { name: 'number sign', value: 'a#b', double: 'a#b', single: 'a#b' },
  {
    name: 'unicode name',
    value: 'Zoë 名前 🙂',
    double: 'Zoë 名前 🙂',
    single: 'Zoë 名前 🙂',
  },
  {
    name: 'leading and trailing blank (kept: a name is looked up as it was typed)',
    value: ' a ',
    double: ' a ',
    single: ' a ',
  },
  {
    name: 'control character (left as it is)',
    value: 'a\nb\tc',
    double: 'a\nb\tc',
    single: 'a\nb\tc',
  },
];

describe('escapeFilterValue', () => {
  describe.each(ROWS)('$name', ({ value, double, single }) => {
    test('1: escapes the backslash and the double quote of a double quoted string', () => {
      expect(escapeFilterValue(value, '"')).toBe(double);
    });

    test('2: escapes the backslash and the apostrophe of a string with apostrophes', () => {
      expect(escapeFilterValue(value, "'")).toBe(single);
    });

    test.each(['"', "'"] as const)(
      '3: the literal quoted with %s reads back as the typed value and ends at its closing quote',
      (quote) => {
        const filter = `name eq ${quote}${escapeFilterValue(value, quote)}${quote} and x pr`;
        const read = readFilterLiteral(filter, 'name eq '.length);
        expect(read.value).toBe(value);
        expect(filter.slice(read.end)).toBe(' and x pr');
      }
    );
  });

  test('4: a value that is not text is written the way a template string writes it', () => {
    expect(escapeFilterValue(42 as unknown as string, '"')).toBe('42');
    expect(escapeFilterValue(undefined as unknown as string, '"')).toBe(
      'undefined'
    );
  });

  test('5: the reader of the tests reads an unescaped quote as the end of the string (the defect that the escape prevents)', () => {
    const filter = `name eq "a"b"`;
    const read = readFilterLiteral(filter, 'name eq '.length);
    expect(read.value).toBe('a');
    expect(filter.slice(read.end)).toBe('b"');
  });

  test('6: the reader of the tests refuses a string that ends in a backslash and a string that is not closed', () => {
    expect(() => readFilterLiteral('name eq "CORP\\', 8)).toThrow(/escape/);
    expect(() => readFilterLiteral('name eq "a\\"', 8)).toThrow(/not closed/);
  });
});
