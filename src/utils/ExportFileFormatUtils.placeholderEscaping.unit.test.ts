/**
 * Run tests
 *
 *        npm run test:only -- src/utils/ExportFileFormatUtils.placeholderEscaping
 *
 * Where a placeholder of a JSON text sits decides what a value becomes: inside a string it is the content of the string (every
 * character of it literal), and as a whole value (outside a string) it is put in as it is.
 *
 * Hermetic: made-up data.
 */
import {
  asJsonStringContent,
  resolvePlaceholders,
  wholeValuePlaceholdersAsNull,
} from './ExportFileFormatUtils';

/** The values that every test of a value in a string goes through. */
const VALUES: [string, string][] = [
  ['a quote', 'say "hello"'],
  ['a backslash', 'C:\\zion\\nebuchadnezzar'],
  ['a backslash and an n, typed', 'one\\ntwo'],
  ['a newline', 'one\ntwo'],
  ['a tab and a carriage return', 'a\tb\rc'],
  ['a closing brace and a comma', '}, "x": 1'],
  ['control characters', 'a\u0000b\u0007c\u001bd\u001fe\u007f'],
  ['a line and a paragraph separator', 'a\u2028b\u2029c'],
  ['text of other scripts and a surrogate pair', 'Grüße, Ζιόν 🚀'],
  ['a lone surrogate', 'a\ud800b'],
  ['the patterns of a replacement', "$& $1 $$ $` $' $<x>"],
  ['a placeholder of another name', 'see ${OTHER} and \\${OTHER}'],
  ['a member that would be added', 'x", "description": "injected'],
  ['a JSON object', '{"keys":[{"kty":"oct","k":"a\\"b"}]}'],
  ['an empty text', ''],
  ['a long text', `${'"\\\n'.repeat(100_000)}end`],
];

/** Fill the text as a file set push does: every value that sits in a string is the content of a string. */
const fill = (content: string, values: Record<string, string>): string =>
  resolvePlaceholders({
    content,
    lookup: (name) => (Object.hasOwn(values, name) ? values[name] : undefined),
    formatInString: asJsonStringContent,
  });

describe('asJsonStringContent', () => {
  it.each(VALUES)(
    'gives %s back once it is read between quotes',
    (_what, v) => {
      expect(JSON.parse(`"${asJsonStringContent(v)}"`)).toBe(v);
    }
  );
});

describe('a value that is not a text, as a JavaScript caller can give one', () => {
  it.each([
    ['a number', 8443, '8443'],
    ['a boolean', false, 'false'],
    ['null', null, 'null'],
  ])('%s is its text in a string, as it was', (_what, value, expected) => {
    const filled = resolvePlaceholders({
      content: '{"a": "${NAME}"}',
      lookup: () => value as unknown as string,
      formatInString: asJsonStringContent,
    });

    expect(JSON.parse(filled)).toEqual({ a: expected });
  });
});

describe('resolvePlaceholders with `formatInString`', () => {
  it.each(VALUES)('keeps %s literal in a string', (_what, value) => {
    const filled = fill('{ "a": "${NAME}", "z": 1 }', { NAME: value });

    expect(JSON.parse(filled)).toEqual({ a: value, z: 1 });
  });

  it('reads a value once: a `${...}` in a value is not filled', () => {
    const filled = fill('["${A}", "${B}"]', { A: '${B}', B: 'second' });

    expect(JSON.parse(filled)).toEqual(['${B}', 'second']);
  });

  it.each([
    ['a number', '{"a": ${V}}', '7', { a: 7 }],
    ['a boolean', '{"a": ${V}}', 'true', { a: true }],
    ['a text with its quotes', '{"a": ${V}}', '"x"', { a: 'x' }],
    ['an object', '{"a": ${V}}', '{"b":"c\\"d"}', { a: { b: 'c"d' } }],
    ['a list element', '[1, ${V}, 3]', '2', [1, 2, 3]],
    ['a whole text', '${V}', '{"a":1}', { a: 1 }],
    ['a member', '{${V}}', '"a": 1', { a: 1 }],
  ])(
    'puts %s in as it is where the placeholder stands outside a string',
    (_what, text, value, expected) => {
      expect(JSON.parse(fill(text, { V: value }))).toEqual(expected);
    }
  );

  it.each([
    ['at the start of a string', '"${V} end"', 'q"q end'],
    ['at the end of a string', '"start ${V}"', 'start q"q'],
    ['as the whole string', '"${V}"', 'q"q'],
    ['several in one string', '"${V}-${V}-${V}"', 'q"q-q"q-q"q'],
    ['after an escaped quote', '"a\\"${V}"', 'a"q"q'],
    ['between escaped quotes', '"\\"${V}\\""', '"q"q"'],
    ['after two escaped quotes', '"\\"\\" ${V}"', '"" q"q'],
    ['after an escaped backslash', '"a\\\\${W}${V}"', 'a\\Wq"q'],
  ])('keeps a value literal %s', (_what, text, expected) => {
    // `${W}` of the last row is written with two backslashes, so it is escaped and stays the text `${W}`
    const filled = fill(text, { V: 'q"q', W: 'unused' });

    expect(JSON.parse(filled)).toBe(expected.replace('a\\W', 'a${W}'));
  });

  it.each([
    [
      'a string that ends with an escaped backslash',
      '{"a": "x\\\\", "b": ${V}}',
    ],
    ['a string that holds `\\"`', '{"a": "say \\"hi\\"", "b": ${V}}'],
    ['a string that ends with `\\"`', '{"a": "\\"", "b": ${V}}'],
    [
      'a placeholder that is escaped in a string',
      '{"a": "\\\\${W}", "b": ${V}}',
    ],
    [
      'a brace and a quote in strings before',
      '{"a": "}", "\\"": "{", "b": ${V}}',
    ],
  ])('sees that the string is closed after %s', (_what, text) => {
    expect(JSON.parse(fill(text, { V: '"raw"' })).b).toBe('raw');
  });

  it('reads an escaped placeholder as text: the quotes in it are the quotes of the file', () => {
    // the lazy match of `${...}` runs from the first string into the next one
    const filled = fill('["\\\\${a", "}", ${V}, "${V}"]', { V: '"q"' });

    expect(JSON.parse(filled)).toEqual(['${a', '}', 'q', '"q"']);
  });

  it('counts a quote that only an escaped placeholder holds, so what stands behind it is seen outside a string', () => {
    // the escaped text `\\${a"}` closes the string, and the list goes on with a whole value
    const filled = fill('[{"x": "\\\\${a"}, ${V}]', { V: '"q"' });

    expect(JSON.parse(filled)).toEqual([{ x: '${a' }, 'q']);
  });

  it('keeps a value literal in a key', () => {
    const filled = fill('{"${KEY}": 1, "a_${KEY}": 2}', { KEY: 'k":0,"x' });

    expect(JSON.parse(filled)).toEqual({ 'k":0,"x': 1, 'a_k":0,"x': 2 });
  });

  it('keeps the Base64 decoded value literal in a string', () => {
    const value = 'x", "injected": "\n\\';
    const filled = fill('{"a": "${BASE64:NAME}", "b": 1}', {
      NAME: Buffer.from(value).toString('base64'),
    });

    expect(JSON.parse(filled)).toEqual({ a: value, b: 1 });
  });

  it('asks the formatter for the values in strings only, with the placeholder as written', () => {
    const asked: [string, string][] = [];
    resolvePlaceholders({
      content: '{"a": "${A}", "b": ${B}, "c": "${BASE64:C}", "d": "\\\\${D}"}',
      lookup: (name) => (name === 'C' ? 'YQ==' : `value of ${name}`),
      formatInString: (value, placeholder) => {
        asked.push([value, placeholder]);
        return value;
      },
    });

    expect(asked).toEqual([
      ['value of A', '${A}'],
      ['a', '${BASE64:C}'],
    ]);
  });

  it('gives the text of the lookup error of a name with no value, as without a formatter', () => {
    expect(() => fill('{"a": "${GONE}"}', {})).toThrow(
      'No value found for placeholder "GONE"'
    );
    expect(() => fill('{"a": "${__proto__}"}', {})).toThrow(
      'No value found for placeholder "__proto__"'
    );
    expect(() => fill('{"a": "${constructor}"}', {})).toThrow(
      'No value found for placeholder "constructor"'
    );
  });

  // the default, which the paths that are not file set pushes use: that a value can add a member there is their known limit
  it('puts every value in as it is without a formatter, as before', () => {
    const filled = resolvePlaceholders({
      content: '{"a": "${A}"}',
      lookup: () => 'x", "b": "\\n',
    });

    expect(filled).toBe('{"a": "x", "b": "\\n"}');
  });
});

describe('resolvePlaceholders with `formatOutsideString`', () => {
  const TEXT =
    '{ "a": ${A}, "b": "x ${B} y", "c": "\\\\${C} \\" ${D}", "d": ${E} }';
  const values = (name: string): string => `value of ${name}`;

  it('is told the placeholders that stand for a whole value and no other, with or without `formatInString`', () => {
    for (const formatInString of [undefined, (value: string) => value]) {
      const told: string[] = [];

      const text = resolvePlaceholders({
        content: TEXT,
        lookup: values,
        formatInString,
        formatOutsideString: (_value, placeholder) => {
          told.push(placeholder);
          return 'null';
        },
      });

      expect(told).toEqual(['${A}', '${E}']);
      expect(text).toBe(
        '{ "a": null, "b": "x value of B y", "c": "${C} \\" value of D", "d": null }'
      );
    }
  });
});

describe('wholeValuePlaceholdersAsNull', () => {
  it.each([
    ['a whole value', '{"a": ${N}}', '{"a": null}'],
    ['two in a list', '[${N}, ${BASE64:M}]', '[null, null]'],
    ['the whole text', '${N}', 'null'],
    ['one inside a string', '{"a": "x ${N} y"}', '{"a": "x ${N} y"}'],
    [
      'one behind an escaped quote of a string',
      '{"a": "\\"${N}\\""}',
      '{"a": "\\"${N}\\""}',
    ],
    [
      'an escaped one, inside and outside a string',
      '{"a": "\\\\${N}", "b": \\\\${N}}',
      '{"a": "\\\\${N}", "b": \\\\${N}}',
    ],
    [
      'one behind a string that ends in a backslash',
      '{"a": "c:\\\\", "b": ${N}}',
      '{"a": "c:\\\\", "b": null}',
    ],
    ['an opener that is not closed', '{"a": "${N"}', '{"a": "${N"}'],
    ['a text without one', '{"a": 1}', '{"a": 1}'],
  ])('reads %s', (_what, text, written) => {
    expect(wholeValuePlaceholdersAsNull(text)).toBe(written);
  });
});
