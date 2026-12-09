/**
 * Run tests
 *
 *        npm run test:only EsvPlaceholderUtils.data.unit
 *
 * The walker that finds the ESV placeholders `&{esv.<name>}` in the strings and the member names of an object, in any depth,
 * in lists, and nowhere else (`findEsvPlaceholdersInData`, pure: data in, list out). It reads each string with the scanner of
 * text (`findEsvPlaceholders`), so what a placeholder is, what a default is and what is inside a default stay the scanner's;
 * what is tested here is where the walker looks, how it joins what it found, and that it survives what a file can hold. Unit
 * test: no network, no recordings, no state. The names are made up.
 */
import ts from 'typescript';
import { parsedSource } from '../test/utils/SourceText';
import {
  findEsvPlaceholders,
  findEsvPlaceholdersInData,
  type EsvPlaceholder,
} from './EsvPlaceholderUtils';

/** the ids of the placeholders that need their ESV to exist: no default, not inside a default */
const needed = (data: unknown): string[] =>
  findEsvPlaceholdersInData(data)
    .filter((p) => !p.withDefault && !p.insideDefault)
    .map((p) => p.esvId);

const ID = 'esv-example-name';
const PLAIN = '&{esv.example.name}';

describe('findEsvPlaceholdersInData: where it looks', () => {
  /** each row is data that names the placeholder `&{esv.example.name}` once, in the place that the label says */
  const PLACES: [string, unknown][] = [
    ['a string that is the whole of the data', PLAIN],
    ['a value of the object', { a: PLAIN }],
    ['a member name of the object', { [PLAIN]: 1 }],
    ['a member name that holds an object', { [PLAIN]: { b: 2 } }],
    ['a value two levels down', { a: { b: PLAIN } }],
    [
      'a value ten levels down',
      JSON.parse(`${'{"a":'.repeat(10)}"${PLAIN}"${'}'.repeat(10)}`),
    ],
    ['a member name two levels down', { a: { [PLAIN]: true } }],
    ['an item of a list', [PLAIN]],
    ['an item of a list in an object', { a: ['x', PLAIN, 'y'] }],
    ['an item of a list in a list', [[['x'], [PLAIN]]]],
    ['an object in a list', [{ a: 1 }, { b: PLAIN }]],
    ['a member name of an object in a list', [{ [PLAIN]: 1 }]],
    ['the middle of a longer text', `jdbc:${PLAIN}:5432/db`],
    ['a text of several lines', `line 1\nline 2 ${PLAIN}\r\nline 3`],
    ['a script in a member', { script: `var x = 1;\n// ${PLAIN}\n` }],
    ['a block comment of a script', { script: `/* see ${PLAIN} */ x();` }],
    ['an unusual member name', { 'a b/c.d': PLAIN }],
    ['a member that holds the literal text of a list', { a: `["${PLAIN}"]` }],
  ];

  test.each(PLACES)('1: %s is found', (_label, data) => {
    expect(needed(data)).toEqual([ID]);
    expect(findEsvPlaceholdersInData(data)).toEqual([
      {
        name: 'esv.example.name',
        esvId: ID,
        withDefault: false,
        insideDefault: false,
      },
    ]);
  });

  test('2: nothing is found in data that holds no string with a placeholder', () => {
    expect(findEsvPlaceholdersInData({})).toEqual([]);
    expect(findEsvPlaceholdersInData([])).toEqual([]);
    expect(findEsvPlaceholdersInData('')).toEqual([]);
    expect(findEsvPlaceholdersInData('plain text')).toEqual([]);
    expect(
      findEsvPlaceholdersInData({ a: 'x', b: ['y', { c: 'z' }], d: { e: [] } })
    ).toEqual([]);
  });

  test('3: a value that is no string and no object holds nothing: numbers, booleans, null, undefined, functions, symbols, big integers', () => {
    const values = [
      1,
      0,
      NaN,
      true,
      false,
      null,
      undefined,
      () => PLAIN,
      Symbol(PLAIN),
      10n,
    ];
    expect(findEsvPlaceholdersInData(values)).toEqual([]);
    for (const value of values) {
      expect(findEsvPlaceholdersInData({ a: value })).toEqual([]);
      expect(findEsvPlaceholdersInData(value)).toEqual([]);
    }
  });

  test('4: a function as a member is not called and does not hide the strings next to it', () => {
    const data = { a: () => PLAIN, b: PLAIN };
    expect(needed(data)).toEqual([ID]);
  });

  test('5: data that is not what a file holds does not throw: a date, a regular expression, a map, a set, a typed array', () => {
    const data = [
      new Date(0),
      /&{esv.a}/,
      new Map([[PLAIN, PLAIN]]),
      new Set([PLAIN]),
      new Uint8Array([1, 2]),
    ];
    expect(() => findEsvPlaceholdersInData(data)).not.toThrow();
    expect(findEsvPlaceholdersInData(data)).toEqual([]);
  });

  test('6: a member that is inherited is not looked at, and a member that is not enumerable is not either', () => {
    const inherited = Object.create({ a: PLAIN });
    const hidden = Object.defineProperty({}, 'a', {
      value: PLAIN,
      enumerable: false,
    });
    expect(findEsvPlaceholdersInData(inherited)).toEqual([]);
    expect(findEsvPlaceholdersInData(hidden)).toEqual([]);
  });

  test('7: a member that JSON names __proto__ is an own member and is read, and so are the names of members that objects have', () => {
    const data = JSON.parse(
      `{"__proto__":{"a":"&{esv.in.proto}"},"constructor":"&{esv.in.constructor}","toString":["&{esv.in.tostring}"]}`
    );
    expect(needed(data).sort()).toEqual([
      'esv-in-constructor',
      'esv-in-proto',
      'esv-in-tostring',
    ]);
  });
});

describe('findEsvPlaceholdersInData: what counts as a placeholder', () => {
  test.each([
    ['a default', '&{esv.a|d}'],
    ['a default that is empty', '&{esv.a|}'],
    ['a default that holds braces', '&{esv.a|{x:{y:1}}}'],
    ['another namespace', '&{openidm.a}'],
    ['a secret of the router', '&{rs.client.secret|password}'],
    ['a bare esv.x', 'systemEnv.getProperty("esv.a") + esv.b'],
    ['a dollar placeholder', '${esv.a}'],
    ['upper case', '&{ESV.a}'],
    ['a blank inside the braces', '&{ esv.a }'],
    ['an empty name', '&{esv.}'],
    ['a name that is not closed', '&{esv.a'],
    ['a name with a character outside the set', '&{esv.a b}'],
    ['a name with a percent sign', '&{esv.a%b}'],
    ['a name with a non-ASCII letter', '&{esv.ä}'],
    ['an ampersand without the brace', '&esv.a}'],
  ])('8: %s is not one that needs an ESV', (_label, text) => {
    expect(needed(text)).toEqual([]);
    expect(needed({ a: text })).toEqual([]);
    expect(needed({ [text]: 1 })).toEqual([]);
    expect(needed([text])).toEqual([]);
  });

  test('9: a default is reported with its flag, so that the caller decides, as the scanner does', () => {
    expect(findEsvPlaceholdersInData({ a: '&{esv.a|d}' })).toEqual([
      {
        name: 'esv.a',
        esvId: 'esv-a',
        withDefault: true,
        insideDefault: false,
      },
    ]);
  });

  test('10: a placeholder inside the default of another is reported as inside a default, in a string of its own', () => {
    expect(
      findEsvPlaceholdersInData({ a: '&{esv.outer|&{esv.inner}}' })
    ).toEqual([
      {
        name: 'esv.outer',
        esvId: 'esv-outer',
        withDefault: true,
        insideDefault: false,
      },
      {
        name: 'esv.inner',
        esvId: 'esv-inner',
        withDefault: false,
        insideDefault: true,
      },
    ]);
    expect(needed({ a: '&{esv.outer|&{esv.inner}}' })).toEqual([]);
  });

  test('11: a name that types a hyphen is found with the id that the dots would give, and the caller judges the name', () => {
    expect(findEsvPlaceholdersInData({ a: '&{esv.a-b}' })).toEqual([
      {
        name: 'esv.a-b',
        esvId: 'esv-a-b',
        withDefault: false,
        insideDefault: false,
      },
    ]);
  });

  test('12: a name keeps its case and its underscore, and two spellings are two placeholders', () => {
    const found = findEsvPlaceholdersInData(['&{esv.A_b}', '&{esv.a_b}']);
    expect(found.map((p) => p.esvId)).toEqual(['esv-A_b', 'esv-a_b']);
  });

  test('13: a script that names a placeholder in a comment, in a string and in code is one placeholder', () => {
    const script = [
      '// &{esv.example.name}',
      '/* &{esv.example.name} */',
      'var s = "&{esv.example.name}";',
      "var t = '&{esv.example.name}';",
      'var u = `&{esv.example.name}`;',
    ].join('\n');
    expect(findEsvPlaceholdersInData({ script })).toEqual([
      {
        name: 'esv.example.name',
        esvId: ID,
        withDefault: false,
        insideDefault: false,
      },
    ]);
  });

  test('14: a script is read as the scanner reads it: an unclosed default ends with its line, in a member as in a text', () => {
    const script = 'var s = "&{esv.a|";\nvar t = "&{esv.b}";';
    expect(findEsvPlaceholdersInData({ script })).toEqual(
      findEsvPlaceholders(script)
    );
    expect(needed({ script })).toEqual(['esv-b']);
  });
});

describe('findEsvPlaceholdersInData: how it joins what it found', () => {
  const entry = (
    name: string,
    withDefault: boolean,
    insideDefault = false
  ): EsvPlaceholder => ({
    name,
    esvId: name.replaceAll('.', '-'),
    withDefault,
    insideDefault,
  });

  test('15: the same placeholder in many places is one entry, in the order of its first place', () => {
    const data = {
      first: '&{esv.b}',
      list: ['&{esv.a}', '&{esv.b}', { deep: '&{esv.a} &{esv.c}' }],
      [PLAIN]: PLAIN,
    };
    expect(findEsvPlaceholdersInData(data).map((p) => p.name)).toEqual([
      'esv.b',
      'esv.a',
      'esv.c',
      'esv.example.name',
    ]);
  });

  test('16: a member name is read before its value, and the members in the order of the object', () => {
    const data = { ['&{esv.k1}']: '&{esv.v1}', ['&{esv.k2}']: '&{esv.v2}' };
    expect(findEsvPlaceholdersInData(data).map((p) => p.name)).toEqual([
      'esv.k1',
      'esv.v1',
      'esv.k2',
      'esv.v2',
    ]);
  });

  test('17: a plain place of a name makes it plain, wherever it is: a default elsewhere does not hide it', () => {
    expect(
      findEsvPlaceholdersInData({ a: '&{esv.a|d}', b: '&{esv.a}' })
    ).toEqual([entry('esv.a', false)]);
    expect(
      findEsvPlaceholdersInData({ a: '&{esv.a}', b: '&{esv.a|d}' })
    ).toEqual([entry('esv.a', false)]);
    expect(
      findEsvPlaceholdersInData([
        ['&{esv.a|d}'],
        { x: '&{esv.a|e}' },
        '&{esv.a}',
      ])
    ).toEqual([entry('esv.a', false)]);
    expect(needed({ a: '&{esv.a|d}', b: '&{esv.a}' })).toEqual(['esv-a']);
  });

  test('18: a name that has a default in every place is with a default', () => {
    expect(
      findEsvPlaceholdersInData({ a: '&{esv.a|d}', [`&{esv.a|e}`]: 1 })
    ).toEqual([entry('esv.a', true)]);
  });

  test('19: a name that is inside a default in every place is inside a default, and a plain place makes it plain', () => {
    const inside = '&{esv.o|&{esv.i}}';
    expect(findEsvPlaceholdersInData({ a: inside, b: inside })).toEqual([
      entry('esv.o', true),
      entry('esv.i', false, true),
    ]);
    expect(findEsvPlaceholdersInData({ a: inside, b: '&{esv.i}' })).toEqual([
      entry('esv.o', true),
      entry('esv.i', false, false),
    ]);
    expect(needed({ a: inside, b: '&{esv.i}' })).toEqual(['esv-i']);
  });

  test('20: the data is not changed, also when it is frozen', () => {
    const data = Object.freeze({
      a: Object.freeze(['&{esv.a}', Object.freeze({ b: '&{esv.b}' })]),
      [PLAIN]: PLAIN,
    });
    const before = JSON.stringify(data);
    expect(needed(data)).toEqual(['esv-a', 'esv-b', ID]);
    expect(JSON.stringify(data)).toBe(before);
  });
});

describe('findEsvPlaceholdersInData: what a file can hold', () => {
  test('21: a very long string is read to its end', () => {
    const filler = 'x'.repeat(5_000_000);
    expect(needed({ a: `${filler}${PLAIN}` })).toEqual([ID]);
    expect(needed({ a: `${PLAIN}${filler}` })).toEqual([ID]);
    expect(needed({ a: filler })).toEqual([]);
  });

  test('22: a very deep object does not overflow the stack: a hundred thousand levels', () => {
    let deep: unknown = PLAIN;
    for (let level = 0; level < 100_000; level++) deep = { a: deep };
    expect(needed(deep)).toEqual([ID]);
    let deepList: unknown = [PLAIN];
    for (let level = 0; level < 100_000; level++) deepList = [deepList];
    expect(needed(deepList)).toEqual([ID]);
  });

  test('23: a very wide object and list are read: a hundred thousand members and items', () => {
    const members: Record<string, string> = {};
    for (let n = 0; n < 100_000; n++) members[`m${n}`] = `v${n}`;
    members.last = PLAIN;
    expect(needed(members)).toEqual([ID]);
    const items = Array.from({ length: 100_000 }, (_, n) => `v${n}`);
    items.push(PLAIN);
    expect(needed(items)).toEqual([ID]);
  });

  test('24: data that holds itself is read once and ends: a cycle in an object, in a list, and between the two', () => {
    const object: Record<string, unknown> = { a: PLAIN };
    object.self = object;
    const list: unknown[] = ['&{esv.in.list}'];
    list.push(list);
    const mixed: Record<string, unknown> = { b: '&{esv.in.mixed}' };
    mixed.list = [mixed, { back: mixed }];
    expect(needed(object)).toEqual([ID]);
    expect(needed(list)).toEqual(['esv-in-list']);
    expect(needed(mixed)).toEqual(['esv-in-mixed']);
  });

  test('25: an object that is held in two places is read, and what it holds counts in both', () => {
    const shared = { a: '&{esv.shared}' };
    expect(needed({ x: shared, y: shared })).toEqual(['esv-shared']);
    expect(needed([shared, shared, shared])).toEqual(['esv-shared']);
  });

  test('26: hostile strings end quickly and name only what they name: braces, ampersands, a name that never ends, a default that never closes', () => {
    const hostile = [
      '&{esv.'.repeat(200_000),
      '&{esv.a'.repeat(200_000),
      '&{esv.a|'.repeat(200_000),
      `&{esv.${'a'.repeat(1_000_000)}`,
      `&{esv.${'a.'.repeat(500_000)}}`,
      '&'.repeat(1_000_000),
      '{'.repeat(1_000_000),
      `&{esv.x|${'{'.repeat(500_000)}`,
      `&{esv.x|${'&{esv.y|'.repeat(100_000)}`,
      '\n'.repeat(1_000_000),
      '\u0000&{esv.a\u0000}',
      '&{esv.a} &{esv.b}',
    ];
    const started = Date.now();
    for (const text of hostile) {
      expect(() => findEsvPlaceholdersInData({ a: text })).not.toThrow();
    }
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(needed({ a: hostile[3] })).toEqual([]);
    expect(needed({ a: hostile[4] }).map((id) => id.length)).toEqual([
      4 + 1_000_000,
    ]);
    expect(needed({ a: '\u0000&{esv.a\u0000}' })).toEqual([]);
    expect(needed({ a: '&{esv.a} &{esv.b}' })).toEqual(['esv-a', 'esv-b']);
  });

  test('27: a member name that is very long is read as a string is', () => {
    expect(needed({ [`${'k'.repeat(1_000_000)}${PLAIN}`]: 1 })).toEqual([ID]);
  });

  test('28: a hostile member name does not change what the walker does: it is only a string', () => {
    const data = JSON.parse(
      '{"__proto__":"x","constructor":{"prototype":"&{esv.a}"},"hasOwnProperty":null}'
    );
    expect(needed(data)).toEqual(['esv-a']);
    expect(Object.prototype).not.toHaveProperty('a');
  });
});

describe('the module of the walker stays pure', () => {
  const source = parsedSource('utils/EsvPlaceholderUtils.ts');

  test('29: it imports nothing, so that it reaches no state, no file and no network', () => {
    expect(source.statements.filter(ts.isImportDeclaration)).toEqual([]);
  });

  test('30: it has no dynamic import, no require and no call of a function of the process or of the machine', () => {
    const calls: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (
          callee.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(callee) &&
            ['require', 'fetch', 'eval'].includes(callee.text)) ||
          (ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            ['process', 'fs', 'os', 'child_process'].includes(
              callee.expression.text
            ))
        ) {
          calls.push(callee.getText());
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(calls).toEqual([]);
  });
});
