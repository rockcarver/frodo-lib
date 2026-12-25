/**
 * Run tests
 *
 *        npm run test:only -- src/utils/RequestPathUtils
 *
 * `isRequestSegment` is the test of an id that a push reads from the content of a file and puts into the path of a request:
 * the value is one segment of that path, and what a request layer or a server could read as more than one segment, as a
 * query, as a fragment, as an escape, as a path that goes up, or as another id once a blank at its end is cut off is refused. It is not the test of a file name (`isOneSafeSegment`, which refuses `C:`
 * because the library removes it from a path, and lets `?`, `#` and `%` through): the differences are shown row by row.
 *
 * Hermetic: no file is read or written, no network.
 */
import { jest } from '@jest/globals';
import { importSpecifiersOf } from '../test/exportFileFormat/importsOf';
import {
  REQUEST_SEGMENT_ACCEPTED,
  REQUEST_SEGMENT_BLANKS,
  REQUEST_SEGMENT_REFUSED,
} from '../test/requestPathRows';
import { isOneSafeSegment } from './FileSetPathUtils';
import {
  assertAddressableTarget,
  assertOneName,
  assertPlainId,
  encodePathName,
  encodeTargetName,
  encodeTargetPath,
  isAddressableTarget,
  isPlainId,
  isRequestSegment,
  listedIdOf,
} from './RequestPathUtils';

describe('isRequestSegment', () => {
  it.each(REQUEST_SEGMENT_ACCEPTED)(
    '%j is one segment of a request path',
    (candidate) => {
      expect(isRequestSegment(candidate)).toBe(true);
    }
  );

  it.each(REQUEST_SEGMENT_REFUSED)('%j is not (%s)', (candidate) => {
    expect(isRequestSegment(candidate)).toBe(false);
  });

  // the blanks that are refused at either end (the rows are in `requestPathRows.ts`, which says why)
  const BLANKS = REQUEST_SEGMENT_BLANKS;

  it.each(BLANKS)(
    'refuses %j (%s) at the end, at the start and at both ends, and takes it inside',
    (blank) => {
      expect(isRequestSegment(`a${blank}`)).toBe(false);
      expect(isRequestSegment(`${blank}a`)).toBe(false);
      expect(isRequestSegment(`${blank}a${blank}`)).toBe(false);
      expect(isRequestSegment(`..${blank}`)).toBe(false);
      expect(isRequestSegment(`${blank}`)).toBe(false);
      expect(isRequestSegment(`a${blank}b`)).toBe(true);
    }
  );

  it.each(BLANKS)(
    'refuses dots, %j (%s) and a `;`, because the part before the first `;` is no name, and takes a name there',
    (blank) => {
      for (const dots of ['', '.', '..']) {
        for (const rest of ['', 'x', '..', ';']) {
          expect(isRequestSegment(`${dots}${blank};${rest}`)).toBe(false);
          expect(isRequestSegment(`${dots}${blank}${blank};${rest}`)).toBe(
            false
          );
        }
      }
      // a letter after the blank makes it a name, and a name may be followed by a parameter
      expect(isRequestSegment(`.${blank}a;b`)).toBe(true);
      expect(isRequestSegment(`..${blank}a;`)).toBe(true);
    }
  );

  it('refuses a blank at either end of a value of any length, not only of a short one', () => {
    for (const blank of [' ', '\u00a0', '\u2003', '\u3000']) {
      for (const name of ['en-US', 'My Schedule', 'a'.repeat(300)]) {
        expect(isRequestSegment(`${blank}${name}`)).toBe(false);
        expect(isRequestSegment(`${name}${blank}`)).toBe(false);
        expect(isRequestSegment(`${blank}${name}${blank}`)).toBe(false);
        expect(isRequestSegment(`${name}${blank}${name}`)).toBe(true);
      }
    }
  });

  it('refuses a control character at either end too, as the URL parser removes them', () => {
    for (let code = 0; code <= 0x20; code++) {
      const unit = String.fromCharCode(code);
      expect(isRequestSegment(`a${unit}`)).toBe(false);
      expect(isRequestSegment(`${unit}a`)).toBe(false);
    }
  });

  it('takes a `;` as part of the name, except when the part before the first `;` is empty, one dot or two, or those and blanks, whatever follows', () => {
    // a server may cut the parameters off a segment before it reads the dots, and what is left (a server that trims the blanks
    // too has nothing but the dots left) is no name, or a dot
    for (const before of ['', '.', '..']) {
      for (const blanks of [
        '',
        ' ',
        '  ',
        '\u00a0',
        '\u2003',
        '\u3000',
        // a run of any length: not the first few blanks only
        ' '.repeat(50),
        '\u3000'.repeat(50),
      ]) {
        for (const rest of ['', 'x', 'x=y', '..', ';', '/']) {
          expect(isRequestSegment(`${before}${blanks};${rest}`)).toBe(false);
        }
      }
    }
    // the part before the first `;` is a name: what follows is a parameter of that name
    for (const name of [
      'a',
      '...',
      '.a',
      'a.',
      'a..',
      'My Schedule',
      '. a',
      '.. a',
      '.\u2003a',
    ]) {
      for (const rest of ['', 'x', '..', ';', '.']) {
        expect(isRequestSegment(`${name};${rest}`)).toBe(true);
      }
    }
  });

  it('refuses what is not a text', () => {
    for (const value of [undefined, null, 7, true, {}, [], ['a']]) {
      expect(isRequestSegment(value as never)).toBe(false);
    }
  });

  describe('against isOneSafeSegment, the test of a name of a file', () => {
    // the two differ on purpose: the file test has the rules of a path of a file system, this one those of an id in a request
    it.each([
      ['ABC:x', true, false],
      ['C:', true, false],
      ['a ', false, true],
      ['.. ', false, true],
      [' a', false, true],
      ['a?b', false, true],
      ['x?_action=y', false, true],
      ['a#b', false, true],
      ['a%2fb', false, true],
      ['100%', false, true],
      ['\ud800', false, true],
      ['x\udc00', false, true],
    ])(
      '%j: a request segment is %s, a safe segment of a path is %s',
      (candidate, isRequest, isSafe) => {
        expect(isRequestSegment(candidate)).toBe(isRequest);
        expect(isOneSafeSegment(candidate)).toBe(isSafe);
      }
    );

    it.each([
      ['x'],
      ['a b'],
      ['..foo'],
      ['a..b'],
      ['Login:SSO'],
      ['é'],
      [''],
      ['.'],
      ['..'],
      ['a/b'],
      ['a\\b'],
      ['a\tb'],
      ['a\u007fb'],
      ['a\u0085b'],
    ])('%j: the two agree', (candidate) => {
      expect(isRequestSegment(candidate)).toBe(isOneSafeSegment(candidate));
    });
  });

  describe('what it accepts reaches a request as one segment', () => {
    // every code unit alone, between two letters, at the start, at the end, and around `.` and `..`, as a text that a file can
    // hold: a value that passes must be encodable, and the URL that is built from it, as the request layer builds it with the
    // WHATWG parser, must have exactly the path that is expected: the folder, then the value, with no query and no fragment
    const units = Array.from({ length: 0x10000 }, (_, code) =>
      String.fromCharCode(code)
    );
    const forms = (unit: string): string[] => [
      unit,
      `a${unit}b`,
      `${unit}a`,
      `a${unit}`,
      `.${unit}`,
      `..${unit}`,
      `${unit}.`,
      `${unit}..`,
    ];
    const accepted = units.flatMap(forms).filter(isRequestSegment);
    const FOLDER = '/openidm/config/uilocale/';

    it('accepts most characters, so that the sweep is not empty', () => {
      expect(accepted.length).toBeGreaterThan(200000);
    });

    it('never makes encodeURIComponent throw, which a lone surrogate does', () => {
      for (const value of accepted) {
        expect(() => encodeURIComponent(value)).not.toThrow();
      }
      // the rule that the sweep checks: this is what a lone surrogate does to an encoder
      expect(() => encodeURIComponent('\ud800')).toThrow();
    });

    it('builds a URL whose path is the folder and the value, whatever the value ends in', () => {
      const retargeted: string[] = [];
      for (const value of accepted) {
        const url = new URL(
          `https://openam-matrix.example.com${FOLDER}${value}`
        );
        // the path is the folder and one segment that the value escapes to: the segment decodes to the value, so nothing was
        // cut off the end of it and nothing in it was read as a dot, a slash, a query or a fragment
        const segments = url.pathname.split('/');
        if (
          url.pathname.length <= FOLDER.length ||
          !url.pathname.startsWith(FOLDER) ||
          segments.length !== 5 ||
          decodeURIComponent(segments[4]) !== value ||
          url.search !== '' ||
          url.hash !== ''
        ) {
          retargeted.push(JSON.stringify(value));
        }
      }
      expect(retargeted).toEqual([]);
    });

    it('is the check that sees a value that is cut off the end of the URL: a space at the end is the value without it', () => {
      // what the sweep is for: these are values that the check refuses, because the URL for them is the URL for another path
      for (const [value, path] of [
        ['.. ', '/openidm/config/'],
        ['. ', FOLDER],
        ['fr ', `${FOLDER}fr`],
      ]) {
        expect(isRequestSegment(value)).toBe(false);
        expect(
          new URL(`https://openam-matrix.example.com${FOLDER}${value}`).pathname
        ).toBe(path);
      }
    });
  });
});

describe('assertOneName', () => {
  it.each(REQUEST_SEGMENT_REFUSED)(
    'refuses %j (%s) with a plain error that names the value and never holds it',
    (candidate) => {
      let error: unknown;
      try {
        assertOneName(candidate, 'managed object id');
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).constructor).toBe(Error);
      expect((error as Error).message).toMatch(
        /^The managed object id is not one name \(it is empty, /
      );
      if (candidate.length > 3) {
        expect((error as Error).message).not.toContain(candidate);
      }
    }
  );

  it.each([undefined, null, 42, true, {}, ['a'], { toString: () => 'a' }])(
    'refuses %j: it is not text',
    (candidate) => {
      expect(() => assertOneName(candidate, 'managed object id')).toThrow(
        'The managed object id is not one name'
      );
    }
  );

  it.each(REQUEST_SEGMENT_ACCEPTED)(
    'accepts %j, as isRequestSegment does',
    (candidate) => {
      // the part before the first `;` has to be one name too: a row that has no name before a `;` is refused by both
      const expected = isRequestSegment(candidate.split(';')[0]);
      if (expected) {
        expect(() => assertOneName(candidate, 'x')).not.toThrow();
      } else {
        expect(() => assertOneName(candidate, 'x')).toThrow('is not one name');
      }
    }
  );

  it.each([
    ['a ;x', 'a blank at the end of the name before a path parameter'],
    ['a;b/c', 'a slash behind a path parameter'],
    ['.;x', 'the current folder before a path parameter'],
    ['..;x', 'the parent folder before a path parameter'],
    [';x', 'no name before a path parameter'],
  ])('refuses %j (%s)', (candidate) => {
    expect(() => assertOneName(candidate, 'x')).toThrow('is not one name');
  });

  it.each(['a;b', 'a b', '${x}', 'svcacct', 'SVCACCT', 'a.b'])(
    'accepts %j: one name',
    (candidate) => {
      expect(() => assertOneName(candidate, 'x')).not.toThrow();
    }
  );

  it('says in words what a value that is not one name is, and names the value with the words that it is given', () => {
    expect(() => assertOneName('..', 'managed system object id')).toThrow(
      'The managed system object id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or has no name before a `;` (`;x`, `.;x`, `..;x`), or starts or ends with a blank, also before a `;`).'
    );
  });
});

describe('isPlainId and assertPlainId: the id that a list of the tenant gave', () => {
  // the rows that every other test of an id takes: the ones without a `;` are plain, and every other row is not
  const PLAIN = REQUEST_SEGMENT_ACCEPTED.filter(([id]) => !id.includes(';'));
  const WITH_PARAMETER = REQUEST_SEGMENT_ACCEPTED.filter(([id]) =>
    id.includes(';')
  );

  it.each(PLAIN)('%j is a plain id', (candidate) => {
    expect(isPlainId(candidate)).toBe(true);
    expect(() => assertPlainId(candidate, 'x')).not.toThrow();
  });

  it.each(WITH_PARAMETER)(
    '%j is one segment of a request path and still not a plain id: it holds a `;`',
    (candidate) => {
      expect(isRequestSegment(candidate)).toBe(true);
      expect(isPlainId(candidate)).toBe(false);
      expect(() => assertPlainId(candidate, 'x')).toThrow(
        'The x is not a plain id'
      );
    }
  );

  it.each(REQUEST_SEGMENT_REFUSED)('%j is not a plain id (%s)', (candidate) => {
    expect(isPlainId(candidate)).toBe(false);
    expect(() => assertPlainId(candidate, 'x')).toThrow(
      'The x is not a plain id'
    );
  });

  // what the decision names, and what the issues show: each row is what a list of a tenant could hold
  it.each([
    [
      'a?b',
      false,
      'a question mark: the query starts there, so it addresses a',
    ],
    ['a;b', false, 'a path parameter after a name'],
    ['a;', false, 'a path parameter that is empty'],
    [';x', false, 'a path parameter and no name'],
    [' x', false, 'a blank at the start'],
    ['x ', false, 'a blank at the end'],
    ['\u00a0x', false, 'a no-break space at the start'],
    ['a/b', false, 'a slash: a path below the object'],
    ['..', false, 'the parent folder'],
    ['.', false, 'the current folder'],
    ['a#b', false, 'a fragment'],
    ['', false, 'empty'],
    [
      '%3f',
      false,
      'an escape of a question mark: it is not decoded and accepted, a percent sign is refused',
    ],
    ['a%3fb', false, 'an escape of a question mark inside a name'],
    ['%3b', false, 'an escape of a semicolon'],
    ['a\u0000b', false, 'a null character'],
    ['plain', true, 'an ordinary id'],
    ['4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9', true, 'a uuid'],
    [
      'a'.repeat(5000),
      true,
      'a very long id: the length is not a rule of this check',
    ],
    ['é€😀', true, 'letters that are not ASCII'],
    ['My Role', true, 'a blank inside the name'],
    ['a:b', true, 'a colon'],
  ] as [string, boolean, string][])(
    '%j is a plain id: %s (%s)',
    (candidate, expected) => {
      expect(isPlainId(candidate)).toBe(expected);
    }
  );

  it('refuses every value that is not text, and never turns it into text', () => {
    const toString = jest.fn(() => 'a');
    const valueOf = jest.fn(() => 'a');
    const asText = { toString, valueOf, [Symbol.toPrimitive]: toString };
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    const values: unknown[] = [
      undefined,
      null,
      42,
      0,
      true,
      false,
      ['a'],
      [],
      {},
      asText,
      // eslint-disable-next-line no-new-wrappers
      new String('a'),
      Symbol('a'),
      10n,
      () => 'a',
      revocable.proxy,
    ];
    for (const value of values) {
      expect(isPlainId(value)).toBe(false);
      expect(() => assertPlainId(value, 'x')).toThrow(
        'The x is not a plain id'
      );
    }
    expect(toString).not.toHaveBeenCalled();
    expect(valueOf).not.toHaveBeenCalled();
  });

  it('says what a plain id is, in words, with the name that it is given, and never holds the value', () => {
    expect(() => assertPlainId('..', 'script id')).toThrow(
      'The script id is not a plain id (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank).'
    );
    for (const secret of ['zz-marker;x', 'zz-marker?x', ' zz-marker']) {
      let message = '';
      try {
        assertPlainId(secret, 'script id');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain('zz-marker');
    }
  });

  it('is stricter than assertOneName by a `;` and by nothing else', () => {
    for (const [candidate] of [
      ...REQUEST_SEGMENT_ACCEPTED,
      ...REQUEST_SEGMENT_REFUSED,
    ]) {
      expect(isPlainId(candidate)).toBe(
        isRequestSegment(candidate) && !candidate.includes(';')
      );
    }
  });
});

describe('listedIdOf: the id of an entry of a list that the tenant gave', () => {
  it('answers the own data property _id, whatever it holds, and does not look at it', () => {
    for (const value of ['a', '', 'a?b', 7, null, undefined, ['a'], { a: 1 }]) {
      expect(listedIdOf({ _id: value })).toBe(value);
    }
  });

  it('answers undefined for an entry that is not an object, and for an object without an own _id', () => {
    for (const entry of [
      undefined,
      null,
      'a',
      7,
      true,
      [],
      {},
      { id: 'a' },
      // a sparse list has holes, and a hole has no id
      [, 'a'],
    ]) {
      expect(listedIdOf(entry)).toBeUndefined();
    }
  });

  it('answers undefined for an _id that the object inherits: only an own property counts', () => {
    expect(listedIdOf(Object.create({ _id: 'a' }))).toBeUndefined();
    class Entry {
      get _id() {
        return 'a';
      }
    }
    expect(listedIdOf(new Entry())).toBeUndefined();
  });

  it('answers undefined for a getter and never runs it: a getter may answer another value the next time', () => {
    const getter = jest.fn(() => 'a');
    const entry = Object.defineProperty({}, '_id', {
      enumerable: true,
      get: getter,
    });

    expect(listedIdOf(entry)).toBeUndefined();
    expect(getter).not.toHaveBeenCalled();
  });

  it('answers undefined, and does not throw, for an entry that cannot be read', () => {
    const revoked = Proxy.revocable({ _id: 'a' }, {});
    revoked.revoke();
    const trap = new Proxy(
      { _id: 'a' },
      {
        getOwnPropertyDescriptor() {
          throw new Error('a trap that throws');
        },
      }
    );

    expect(listedIdOf(revoked.proxy)).toBeUndefined();
    expect(listedIdOf(trap)).toBeUndefined();
  });

  it('reads the value once and holds no reference to the entry afterwards', () => {
    const entry = { _id: 'a' };
    const id = listedIdOf(entry);
    entry._id = 'b';

    expect(id).toBe('a');
  });
});

describe('how an id is written into the path of a request', () => {
  test.each([
    ['an id without a `%` and a `/`', 'a b.c:d@e#f', 'a b.c:d@e#f'],
    ['two `%`', 'a%41%42', 'a%2541%2542'],
    ['two `/`', 'a/b/c', 'a%2Fb%2Fc'],
    ['an escape of a slash, which is no slash', 'a%2Fb', 'a%252Fb'],
    ['a `%` beside a `/`', '%/%', '%25%2F%25'],
    ['a surrogate pair', 'a\u{1f600}', 'a\u{1f600}'],
  ])(
    'encodePathName and encodeTargetName write %s alike',
    (_why, value, written) => {
      expect(encodePathName(value)).toBe(written);
      expect(encodeTargetName(value)).toBe(written);
    }
  );

  test('encodeTargetPath writes every `%` and keeps every slash', () => {
    expect(encodeTargetPath('a/%41/b%42')).toBe('a/%2541/b%2542');
  });

  test.each([undefined, null, 42, true])(
    'a value that is not text is returned as it is: %p',
    (value) => {
      for (const write of [
        encodePathName,
        encodeTargetName,
        encodeTargetPath,
      ]) {
        expect(write(value as never)).toBe(value);
      }
      expect(isAddressableTarget(value)).toBe(true);
    }
  );

  test.each(['..;x', '.;x'])(
    '%p is left to the request path guard, which refuses it as a dot segment',
    (value) => {
      expect(isAddressableTarget(value)).toBe(true);
      expect(encodeTargetName(value)).toBe(value);
    }
  );

  test.each([
    ['a `?`', 'zz-marker?x'],
    ['a `;` after a name', 'zz-marker;x'],
    ['a `;` and no name before it', ';zz-marker'],
    ['a lone surrogate', 'zz-marker\ud800'],
  ])(
    'a request that changes or deletes refuses %s, with a text that does not hold the id, and a read writes it as it is',
    (_why, value) => {
      expect(isAddressableTarget(value)).toBe(false);
      for (const refuse of [
        assertAddressableTarget,
        encodeTargetName,
        encodeTargetPath,
      ]) {
        expect(() => refuse(value)).toThrow(
          'The id is not one that a request can address (it holds `?` or `;`, or is not well formed text).'
        );
      }
      expect(encodePathName(value)).toBe(value);
    }
  );
});

describe('the module of the segment test', () => {
  it('is pure: it imports nothing', () => {
    expect(importSpecifiersOf('src/utils/RequestPathUtils.ts')).toEqual([]);
  });
});
