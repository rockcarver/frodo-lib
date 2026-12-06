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

  test('4: two placeholders are found in the order of the text, each name once', () => {
    expect(
      needed('&{esv.b} and &{esv.a.x} and &{esv.b} again, and &{esv.c}')
    ).toEqual(['esv-b', 'esv-a-x', 'esv-c']);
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
    expect(needed('&{esv.a|x\n&{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|x\r\n&{esv.d}')).toEqual(['esv-d']);
    expect(needed('&{esv.a|x\r&{esv.d}')).toEqual(['esv-d']);
  });

  test('12a: a placeholder that was written inside a default that is not closed is needed: it is not hidden by it', () => {
    // the default of `esv.a` is closed by its line, not by a brace: what was written inside it is read as written outside
    expect(needed('&{esv.a|&{esv.c}\n&{esv.d}')).toEqual(['esv-c', 'esv-d']);
    expect(needed('&{esv.a|&{esv.c}')).toEqual(['esv-c']);
    expect(needed('&{esv.a|&{esv.c}\r\n')).toEqual(['esv-c']);
    // inside a default that is closed it is still inside, and the same text on the next line does not change that
    expect(needed('&{esv.a|&{esv.c}}\n&{esv.d}')).toEqual(['esv-d']);
    // a placeholder with a default of its own stays a placeholder with a default
    expect(needed('&{esv.a|&{esv.c|x}\n')).toEqual([]);
    // the line break ends the default whichever line break it is, and what follows it is outside, with the closing brace plain
    for (const lineBreak of ['\n', '\r', '\r\n']) {
      expect(needed(`&{esv.a|&{esv.c}${lineBreak}&{esv.d}}`)).toEqual([
        'esv-c',
        'esv-d',
      ]);
    }
  });

  test('12b: a default that is left open does not hide a plain placeholder that follows it on the same line', () => {
    // an open brace of the default itself that is never closed
    expect(needed('&{esv.a|{x} &{esv.b}')).toEqual(['esv-b']);
    // a default that is opened inside a string of a minified script and never closed
    expect(needed('var s="&{esv.a|"; var t="&{esv.b}";')).toEqual(['esv-b']);
    // the placeholder with the default itself is still not needed, and the first one is the only one that needs its ESV
    expect(findEsvPlaceholders('&{esv.a|{x} &{esv.b}')).toEqual([
      {
        name: 'esv.a',
        esvId: 'esv-a',
        withDefault: true,
        insideDefault: false,
      },
      {
        name: 'esv.b',
        esvId: 'esv-b',
        withDefault: false,
        insideDefault: false,
      },
    ]);
  });

  test('12c: a default that is closed after another one that was left open on the same line', () => {
    // the first default is open at the line break: `esv.c` is then outside; the second line is a closed default
    expect(needed('&{esv.a|&{esv.c}\n&{esv.b|&{esv.e}} &{esv.d}')).toEqual([
      'esv-c',
      'esv-d',
    ]);
  });

  test('12e: KNOWN LIMIT: a `}` of the surrounding code closes a default that was left open, and what was written in it before that `}` is not checked', () => {
    // `esv.a` is opened with `|` and never closed: the `}` that ends the function closes it, so `esv.b` is read as written inside a default.
    // The text is malformed and what the platform reads from it is not measured. This pins the limit that the record and MIGRATION.md
    // state, so that a change of it is a conscious one.
    const closedByCode = 'function f(){var s="&{esv.a|";return "&{esv.b}"}';
    expect(needed(closedByCode)).toEqual([]);
    expect(
      findEsvPlaceholders(closedByCode).find((p) => p.name === 'esv.b')
    ).toEqual({
      name: 'esv.b',
      esvId: 'esv-b',
      withDefault: false,
      insideDefault: true,
    });
    // a block of the code that is opened and closed in between does not change it: the `}` that balances the default is the last one
    expect(
      needed('function f(){var s="&{esv.a|";if(x){y()}var t="&{esv.b}";}')
    ).toEqual([]);
    // the same text with no `}` of the code after the default is the case of 12b, and is checked
    expect(needed('var s="&{esv.a|";var t="&{esv.b}";')).toEqual(['esv-b']);
  });

  test('12d: a nested default does not close the default that it is written in', () => {
    // `esv.c` has a default of its own inside the default of `esv.a`: the brace of `esv.c` does not end the outer default
    expect(needed('&{esv.a|&{esv.c|x} &{esv.d}} &{esv.e}')).toEqual(['esv-e']);
    const found = findEsvPlaceholders('&{esv.a|&{esv.c|x} &{esv.d}}');
    expect(found.find((p) => p.name === 'esv.d')).toEqual({
      name: 'esv.d',
      esvId: 'esv-d',
      withDefault: false,
      insideDefault: true,
    });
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

  test('14: a name that types a hyphen is an entry of its own, whatever the ids of the others: it is never hidden by a placeholder that maps to the same id', () => {
    const found = findEsvPlaceholders(
      '&{esv.a.b|x} then &{esv.a-b} and &{esv.a.b}'
    );
    expect(found.map((p) => [p.name, p.esvId, p.withDefault])).toEqual([
      ['esv.a.b', 'esv-a-b', false],
      ['esv.a-b', 'esv-a-b', false],
    ]);
    // the plain one first, the one with a default after it
    expect(
      findEsvPlaceholders('&{esv.a.b} and &{esv.a-b|x}').map((p) => [
        p.name,
        p.withDefault,
      ])
    ).toEqual([
      ['esv.a.b', false],
      ['esv.a-b', true],
    ]);
  });
});

describe('findEsvPlaceholders: what is not a placeholder of this kind', () => {
  test.each([
    ['an empty name', '&{esv.}'],
    ['a blank in the name', '&{esv.a b}'],
    ['a percent-encoded dot in the name', '&{esv.a%2Eb}'],
    ['a non-ASCII letter in the name', '&{esv.a\u00e4b}'],
    ['a non-ASCII letter where the name begins', '&{esv.\u00e4b}'],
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

  test('19: many defaults that are never closed on one line do not slow it down; the default that is left open hides nothing', () => {
    const text = '&{esv.a|'.repeat(50000) + '&{esv.z}';
    const found: EsvPlaceholder[] = findEsvPlaceholders(text);
    // every occurrence of `esv.a` has a default; no default is closed, so `esv.z` is read as written outside of them
    expect(found.map((p) => p.esvId)).toEqual(['esv-a', 'esv-z']);
    expect(needed(text)).toEqual(['esv-z']);
  });
});
