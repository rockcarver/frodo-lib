/**
 * Run tests
 *
 *        npm run test:only EsvPlaceholderUtils.unit
 *
 * The scanner that finds the ESV placeholders `&{esv.<name>}` in text (pure: text in, list out) and the mapping of a
 * placeholder name to the id of an ESV. Unit test: no network, no recordings, no state. The names are made up.
 */
import {
  findEsvPlaceholders,
  placeholderNameToEsvId,
  type EsvPlaceholder,
} from './EsvPlaceholderUtils';

/** the ids of the placeholders that need their ESV to exist: no default, not inside a default */
const needed = (text: string): string[] =>
  findEsvPlaceholders(text)
    .filter((p) => !p.withDefault && !p.insideDefault)
    .map((p) => p.esvId);

const ID = 'esv-example-name';

describe('placeholderNameToEsvId', () => {
  test.each([
    ['esv.example.name', 'esv-example-name'],
    ['esv.a', 'esv-a'],
    ['esv.a.b.c', 'esv-a-b-c'],
    ['esv.a-b', 'esv-a-b'],
    ['esv.a_b', 'esv-a_b'],
    ['esv.Example.Name', 'esv-Example-Name'],
  ])('1: %s is %s', (name, id) => {
    expect(placeholderNameToEsvId(name)).toBe(id);
  });
});

describe('findEsvPlaceholders: what is found', () => {
  /** each row is a text that names the placeholder `&{esv.example.name}` that needs its ESV */
  const FLAGGED: [string, string][] = [
    ['the placeholder alone', '&{esv.example.name}'],
    ['a string in code', 'var x = "&{esv.example.name}";'],
    ['a line comment', '// &{esv.example.name}\nvar x = 1;'],
    ['a block comment', '/* see &{esv.example.name} */\nvar x = 1;'],
    ['a javadoc comment of several lines', '/**\n * &{esv.example.name}\n */'],
    ['a template literal', 'var s = `&{esv.example.name}`;'],
    ['LF lines', 'a\nb\n&{esv.example.name}\nc'],
    ['CRLF lines', 'a\r\nb\r\n&{esv.example.name}\r\nc\r\n'],
    ['the last characters of the text', 'var x = 1;\n&{esv.example.name}'],
    ['text without a newline', 'x=&{esv.example.name}&y'],
    [
      'a name with a default at another id before it',
      '&{esv.other|d} &{esv.example.name}',
    ],
    ['next to a malformed one', '&{esv.a b} &{esv.example.name}'],
  ];

  test.each(FLAGGED)('2: %s is found', (_label, text) => {
    expect(needed(text)).toContain(ID);
    expect(findEsvPlaceholders(text).find((p) => p.esvId === ID)).toEqual({
      name: 'esv.example.name',
      esvId: ID,
      withDefault: false,
      insideDefault: false,
    });
  });

  /** a twin of each flagged text that is one character away from it, and that must not be found */
  const TWINS: [string, string, string][] = [
    ['a default', '&{esv.example.name}', '&{esv.example.name|d}'],
    [
      'a default in a string',
      'var x = "&{esv.example.name}";',
      'var x = "&{esv.example.name|d}";',
    ],
    ['another namespace', '&{esv.example.name}', '&{esx.example.name}'],
    ['a blank after the brace', '&{esv.example.name}', '&{ esv.example.name}'],
    ['no ampersand', '&{esv.example.name}', '{esv.example.name}'],
    [
      'a dollar instead of the ampersand',
      '&{esv.example.name}',
      '${esv.example.name}',
    ],
    [
      'a parenthesis instead of the brace',
      '&{esv.example.name}',
      '&(esv.example.name}',
    ],
    [
      'the namespace in upper case',
      '&{esv.example.name}',
      '&{Esv.example.name}',
    ],
    ['a blank inside the name', '&{esv.example.name}', '&{esv.example name}'],
    ['no closing brace', '&{esv.example.name}', '&{esv.example.name'],
    ['a bare reference', '// &{esv.example.name}', '// esv.example.name'],
    [
      'a comment about it with the ampersand removed',
      '/* &{esv.example.name} */',
      '/* &esv.example.name} */',
    ],
  ];

  test.each(TWINS)('3: %s: the twin is not needed', (_label, flagged, twin) => {
    expect(needed(flagged)).toEqual([ID]);
    expect(needed(twin)).toEqual([]);
  });

  test('4: two placeholders are found in the order of the text, each id once', () => {
    expect(
      needed('&{esv.b} and &{esv.a.x} and &{esv.b} again, and &{esv.a-x}')
    ).toEqual(['esv-b', 'esv-a-x']);
  });

  test('5: the name is kept as it was written and the id is its mapping', () => {
    expect(findEsvPlaceholders('&{esv.My.Name_1-x}')).toEqual([
      {
        name: 'esv.My.Name_1-x',
        esvId: 'esv-My-Name_1-x',
        withDefault: false,
        insideDefault: false,
      },
    ]);
  });

  test('6: a text with no placeholder gives an empty list', () => {
    for (const text of [
      '',
      'var x = 1;',
      'systemEnv.getProperty("esv.example.name")',
      '&{openidm.host}',
      '&{fqdn}',
      '&{am.session.maxtime|120}',
      '${esv.example.name}',
      '&{esv.}',
      '&{esv',
      '&{ESV.example.name}',
    ]) {
      expect(findEsvPlaceholders(text)).toEqual([]);
    }
  });

  test('7: a value that is not text gives an empty list', () => {
    for (const value of [undefined, null, 42, {}, ['&{esv.a}']]) {
      expect(findEsvPlaceholders(value as unknown as string)).toEqual([]);
    }
  });
});

describe('findEsvPlaceholders: defaults', () => {
  test('8: a default makes the placeholder resolve without its ESV, and it is still listed', () => {
    expect(findEsvPlaceholders('&{esv.a.b|x}')).toEqual([
      {
        name: 'esv.a.b',
        esvId: 'esv-a-b',
        withDefault: true,
        insideDefault: false,
      },
    ]);
  });

  test('9: an empty default is a default', () => {
    expect(findEsvPlaceholders('&{esv.a|}')).toEqual([
      {
        name: 'esv.a',
        esvId: 'esv-a',
        withDefault: true,
        insideDefault: false,
      },
    ]);
  });

  test('10: a placeholder inside a default is listed as inside, and is not needed', () => {
    const found = findEsvPlaceholders('&{esv.a.b|&{esv.c}}');
    expect(found).toEqual([
      {
        name: 'esv.a.b',
        esvId: 'esv-a-b',
        withDefault: true,
        insideDefault: false,
      },
      {
        name: 'esv.c',
        esvId: 'esv-c',
        withDefault: false,
        insideDefault: true,
      },
    ]);
    expect(needed('&{esv.a.b|&{esv.c}}')).toEqual([]);
  });

  test('11: a default ends at its matching brace, so a placeholder after it is needed again', () => {
    expect(needed('&{esv.a|&{esv.c}} &{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|{x}} &{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|{x{y}}&{esv.c}} &{esv.d}')).toEqual(['esv-d']);
    // a placeholder with a default inside a default, then the end of the outer one
    expect(needed('&{esv.a|&{esv.b|&{esv.c}}} &{esv.d}')).toEqual(['esv-d']);
  });

  test('12: a default that is not closed ends with its line', () => {
    expect(needed('&{esv.a|&{esv.c}\n&{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|x\r\n&{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|x\r&{esv.d}')).toEqual(['esv-d']);
  });

  test('13: a plain occurrence of an id is not hidden by an earlier occurrence with a default', () => {
    const found = findEsvPlaceholders('&{esv.a|x} then &{esv.a}');
    expect(found).toEqual([
      {
        name: 'esv.a',
        esvId: 'esv-a',
        withDefault: false,
        insideDefault: false,
      },
    ]);
    expect(needed('&{esv.a|&{esv.b}} then &{esv.b}')).toEqual(['esv-b']);
    // the other order, and an id that always has a default stays with the default
    expect(needed('&{esv.a} then &{esv.a|x}')).toEqual(['esv-a']);
    expect(needed('&{esv.a|x} then &{esv.a|y}')).toEqual([]);
  });

  test('14: the name of the entry is the one of the occurrence that needs the ESV', () => {
    const [entry] = findEsvPlaceholders('&{esv.a.b|x} then &{esv.a-b}');
    expect(entry.name).toBe('esv.a-b');
    expect(entry.esvId).toBe('esv-a-b');
  });
});

describe('findEsvPlaceholders: what is not a placeholder of this kind', () => {
  test.each([
    ['an empty name', '&{esv.}'],
    ['a blank in the name', '&{esv.a b}'],
    ['the end of the text', '&{esv.a'],
    ['a character that is not a terminator', '&{esv.a)'],
    ['a colon', '&{esv.a:b}'],
    ['upper case namespace', '&{ESV.a}'],
  ])('15: %s is not reported', (_label, text) => {
    expect(findEsvPlaceholders(text)).toEqual([]);
  });

  test('16: a malformed one does not hide a placeholder that follows it, also when it is written inside it', () => {
    expect(needed('&{esv.a&{esv.b}}')).toEqual(['esv-b']);
    expect(needed('&{esv.} &{esv.b}')).toEqual(['esv-b']);
    expect(needed('&{esv.a b&{esv.c}')).toEqual(['esv-c']);
  });

  test('17: a malformed placeholder that is written inside a default is still inside it', () => {
    expect(needed('&{esv.a|&{esv.b c}&{esv.d}} &{esv.e}')).toEqual(['esv-e']);
  });
});

describe('findEsvPlaceholders: size', () => {
  test('18: a large text with one placeholder at the end is read in one pass', () => {
    const text = `${'var x = 1; // nothing here\n'.repeat(50000)}&{esv.example.name}`;
    expect(needed(text)).toEqual([ID]);
  });

  test('19: many defaults that are never closed on one line do not slow it down and are not needed', () => {
    const text = '&{esv.a|'.repeat(50000) + '&{esv.z}';
    const found: EsvPlaceholder[] = findEsvPlaceholders(text);
    // every occurrence of `esv.a` has a default, and `esv.z` is inside the last default of the line
    expect(found.map((p) => p.esvId)).toEqual(['esv-a', 'esv-z']);
    expect(needed(text)).toEqual([]);
  });
});
