/**
 * Run tests
 *
 *        npm run test:only src/ops/internal/NodeVersionInput
 *
 * The input check of the node type version that a caller gives (`normaliseNodeTypeVersion`): `undefined` and the word
 * `latest` mean that none was given, a text of two or three numbers joined by dots is kept, and everything else is refused with
 * the code `NODE_VERSION_INVALID`, before any request, with a text that never holds the value. The values are the hostile
 * classes of the check: every JavaScript type, blanks, a path, an escape, a control character, a very long text, and objects
 * that would raise an error of their own if the check read anything from them.
 *
 * Unit test, no recording, nothing here talks to a server.
 */
import { jest } from '@jest/globals';
import { FrodoError } from '../FrodoError';
import {
  isNodeTypeVersion,
  normaliseNodeTypeVersion,
  requireNodeTypeVersion,
} from './NodeVersionInput';

/** What the check refuses, by the class of the value (the label is for the report of a failure). */
const REFUSED: [string, unknown][] = [
  ['an empty text', ''],
  ['a blank', ' '],
  ['blanks around a version', ' 2.0 '],
  ['a trailing blank', '2.0 '],
  ['a trailing newline', '2.0\n'],
  ['a newline inside', '2.\n0'],
  ['a NUL character', '2.0\u0000'],
  ['a tab', '2\t0'],
  ['a number', 2],
  ['a number with a fraction', 2.0],
  ['a bigint', BigInt(2)],
  ['NaN', NaN],
  ['null', null],
  ['true', true],
  ['false', false],
  ['a symbol', Symbol('2.0')],
  ['an object', { version: '2.0' }],
  ['an empty object', {}],
  ['an array of one version', ['2.0']],
  ['an empty array', []],
  ['a function', () => '2.0'],
  ['a string object', new String('2.0')],
  ['a date', new Date(0)],
  ['one number without a dot', '2'],
  ['a dot only', '.'],
  ['a missing minor', '2.'],
  ['a missing major', '.0'],
  ['four numbers', '1.2.3.4'],
  ['two dots in a row', '1..0'],
  ['a letter in the number', '1.0a'],
  ['a v in front', 'v1.0'],
  ['a minus sign', '-1.0'],
  ['a plus sign', '+1.0'],
  ['an exponent', '1e1.0'],
  ['five digits', '12345.0'],
  ['five digits in the minor', '1.12345'],
  ['an upper case LATEST', 'LATEST'],
  ['a mixed case Latest', 'Latest'],
  ['a latest with a blank', 'latest '],
  ['another word', 'newest'],
  ['a path', '1.0/../x'],
  ['a path with a leading slash', '/1.0'],
  ['an escaped dot dot', '%2e%2e'],
  ['an escaped dot dot with a version', '1.0%2f..%2fx'],
  ['a dot dot', '..'],
  ['a backslash', '1.0\\x'],
  ['a query', '1.0?x=1'],
  ['a fragment', '1.0#x'],
  ['a semicolon', '1.0;x'],
  ['an arabic digit', '٢.٠'],
  ['a full width digit', '２.０'],
  ['the name of the prototype', '__proto__'],
  ['constructor', 'constructor'],
  ['toString', 'toString'],
  ['thirteen characters that match the pattern', '1234.5678.901'],
  ['fourteen characters that match the pattern', '1234.5678.9012'],
  ['a million characters', '1.'.repeat(500000)],
  ['a million digits', '1'.repeat(1000000)],
];

/** A value that no check may read anything from: every way of reading it raises a distinct error. */
function booby(): { value: object; reads: string[] } {
  const reads: string[] = [];
  const trap = (name: string) => () => {
    reads.push(name);
    throw new Error(`the check read ${name}`);
  };
  const handler: ProxyHandler<object> = {};
  for (const name of [
    'get',
    'has',
    'ownKeys',
    'getPrototypeOf',
    'getOwnPropertyDescriptor',
    'set',
    'defineProperty',
    'deleteProperty',
    'apply',
    'construct',
    'isExtensible',
    'preventExtensions',
    'setPrototypeOf',
  ] as const) {
    (handler as Record<string, unknown>)[name] = trap(name);
  }
  return { value: new Proxy(function () {}, handler), reads };
}

describe('normaliseNodeTypeVersion', () => {
  test.each([
    '2.0',
    '1.0',
    '1.1',
    '3.2',
    '0.0',
    '10.20',
    '1234.5678',
    '1.0.0',
    '1.2.3',
    '0001.0000',
    '1234.5678.90',
  ])('1: %p is a node type version and is kept as it is', (version) => {
    expect(normaliseNodeTypeVersion(version)).toBe(version);
    expect(isNodeTypeVersion(version)).toBe(true);
  });

  test.each([undefined, 'latest'])(
    '2: %p means that no version was given',
    (value) => {
      expect(normaliseNodeTypeVersion(value)).toBeUndefined();
    }
  );

  test('3: the word latest is not a node type version, it only stands for none', () => {
    expect(isNodeTypeVersion('latest')).toBe(false);
  });

  test.each(REFUSED)(
    '4: %s is refused with NODE_VERSION_INVALID',
    (_label, value) => {
      let thrown: unknown;
      try {
        normaliseNodeTypeVersion(value);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(FrodoError);
      expect((thrown as FrodoError).code).toBe('NODE_VERSION_INVALID');
      expect(isNodeTypeVersion(value)).toBe(false);
    }
  );

  test('5: the text names how to give a version and never holds the value', () => {
    const MARK = 'zz-marker';
    for (const value of [`${MARK}`, `1.0/../${MARK}`, `%2e%2e${MARK}`]) {
      let thrown: FrodoError | undefined;
      try {
        normaliseNodeTypeVersion(value);
      } catch (error) {
        thrown = error as FrodoError;
      }
      expect(thrown?.message).toContain("for example '2.0'");
      expect(thrown?.message).toContain('leave it out');
      expect(thrown?.message).not.toContain(MARK);
      expect(thrown?.getCombinedMessage()).not.toContain(MARK);
      expect(JSON.stringify(thrown)).not.toContain(MARK);
    }
  });

  test('6: a text longer than twelve characters is refused by its length, before the pattern runs', () => {
    const spy = jest.spyOn(RegExp.prototype, 'test');
    try {
      // read the count right after the call: the assertions of the test may use patterns of their own
      const results: [boolean, number][] = [];
      for (const value of [
        '1.'.repeat(500000),
        '1234.5678.901',
        '1234.5678.90',
      ]) {
        const before = spy.mock.calls.length;
        const result = isNodeTypeVersion(value);
        results.push([result, spy.mock.calls.length - before]);
      }
      // the two long texts: refused, the pattern was not run; the text of twelve characters: the pattern was run once
      expect(results).toEqual([
        [false, 0],
        [false, 0],
        [true, 1],
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test('7: twelve characters are the longest version, thirteen are refused', () => {
    expect(normaliseNodeTypeVersion('1234.5678.90')).toBe('1234.5678.90');
    expect(() => normaliseNodeTypeVersion('1234.5678.901')).toThrow(FrodoError);
  });

  test('8: nothing is read from a value that is not a text: a proxy whose every trap raises an error is refused as any value', () => {
    const { value, reads } = booby();
    let thrown: unknown;
    try {
      normaliseNodeTypeVersion(value);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as FrodoError).code).toBe('NODE_VERSION_INVALID');
    expect(reads).toEqual([]);
  });

  test('9: a revoked proxy is refused with the code, not with the error of the engine', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    let thrown: unknown;
    try {
      normaliseNodeTypeVersion(proxy);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as FrodoError).code).toBe('NODE_VERSION_INVALID');
  });

  test('10: an object whose conversions raise errors is refused without a conversion', () => {
    const calls: string[] = [];
    const hostile = {
      toString() {
        calls.push('toString');
        throw new Error('toString was called');
      },
      valueOf() {
        calls.push('valueOf');
        throw new Error('valueOf was called');
      },
      [Symbol.toPrimitive]() {
        calls.push('toPrimitive');
        throw new Error('toPrimitive was called');
      },
      get version() {
        calls.push('version');
        throw new Error('a getter was read');
      },
    };
    expect(() => normaliseNodeTypeVersion(hostile)).toThrow(FrodoError);
    expect(calls).toEqual([]);
  });

  test('11: an array that holds the word latest is not the word latest', () => {
    expect(() => normaliseNodeTypeVersion(['latest'])).toThrow(FrodoError);
    expect(() => normaliseNodeTypeVersion(new String('latest'))).toThrow(
      FrodoError
    );
  });
});

describe('requireNodeTypeVersion', () => {
  test('1: a node type version is returned', () => {
    expect(requireNodeTypeVersion('2.0')).toBe('2.0');
  });

  test.each([undefined, 'latest'])(
    '2: %p is refused as a missing version, with the same code',
    (value) => {
      let thrown: FrodoError | undefined;
      try {
        requireNodeTypeVersion(value);
      } catch (error) {
        thrown = error as FrodoError;
      }
      expect(thrown).toBeInstanceOf(FrodoError);
      expect(thrown?.code).toBe('NODE_VERSION_INVALID');
      expect(thrown?.message).toContain('8.1.0');
      expect(thrown?.message).toContain("for example '2.0'");
    }
  );

  test.each(REFUSED)('3: %s is refused', (_label, value) => {
    expect(() => requireNodeTypeVersion(value)).toThrow(FrodoError);
  });
});
