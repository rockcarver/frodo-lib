/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/RequestPathIds
 *
 * The check that a `delete*` function runs on an id before it puts the id into the path of a request: what it refuses and
 * accepts is the rule of `isRequestSegment` (the rows are shared with its own test), one name; the id of a configuration entity may
 * be one name or two joined by one slash; a listed id that is kept under a prefix is the prefix and one name. The error is a
 * `FrodoError` with no code, and its message never holds the id, also when the id is a control character.
 *
 * Hermetic: no file is read or written, no network.
 */
import { importSpecifiersOf } from '../../test/exportFileFormat/importsOf';
import {
  REQUEST_SEGMENT_ACCEPTED,
  REQUEST_SEGMENT_REFUSED,
} from '../../test/requestPathRows';
import { FrodoError } from '../FrodoError';
import {
  assertConfigEntityId,
  assertPrefixedSegment,
  assertRequestSegment,
} from './RequestPathIds';

/** What a check throws for a value, or undefined when it accepts it. */
function thrownBy(check: () => void): FrodoError | undefined {
  try {
    check();
  } catch (error) {
    return error as FrodoError;
  }
  return undefined;
}

/** A value that is none of the above in every position: the text that must never show up in a message. */
const PAYLOAD = 'zz-secret-payload';

describe('assertRequestSegment', () => {
  it.each(REQUEST_SEGMENT_ACCEPTED)('accepts %j', (value) => {
    expect(thrownBy(() => assertRequestSegment(value, 'test id'))).toBe(
      undefined
    );
  });

  it.each(REQUEST_SEGMENT_REFUSED)('refuses %j (%s)', (value) => {
    const error = thrownBy(() => assertRequestSegment(value, 'test id'));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toMatch(/^The test id is not one name \(/);
  });

  it('accepts the names of the families that the library deletes', () => {
    for (const value of [
      'a b',
      'My Schedule',
      'Test Policy',
      'ABC:x',
      'a;b',
      'zion-a',
      'é',
      '😀',
    ]) {
      expect(thrownBy(() => assertRequestSegment(value, 'test id'))).toBe(
        undefined
      );
    }
  });

  it.each([undefined, null, 7, true, {}, [], ['a']])(
    'refuses a value that is not text: %j',
    (value) => {
      expect(
        thrownBy(() => assertRequestSegment(value, 'test id'))
      ).toBeInstanceOf(FrodoError);
    }
  );

  it('throws an error with no code and no cause, whose message names what the id is and never holds the id', () => {
    for (const [value] of REQUEST_SEGMENT_REFUSED) {
      const error = thrownBy(() => assertRequestSegment(value, 'service id'));
      expect(error.code).toBeUndefined();
      expect(error.originalErrors).toEqual([]);
      expect(error.message).toContain('The service id is not one name');
      // the rules in the message use the same characters as some of the values, so compare the text around a payload
      expect(error.getCombinedMessage()).toBe(error.message);
    }
    for (const value of [
      `${PAYLOAD}/x`,
      `${PAYLOAD}\u0000`,
      `${PAYLOAD}\n`,
      `${PAYLOAD}\u0085`,
      `${PAYLOAD}%2f`,
      `..${PAYLOAD}/..`,
      ` ${PAYLOAD}`,
      `${PAYLOAD} `,
      `${PAYLOAD}\ud800`,
      `;${PAYLOAD}`,
    ]) {
      const error = thrownBy(() => assertRequestSegment(value, 'test id'));
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).not.toContain(PAYLOAD);
      expect(error.getCombinedMessage()).not.toContain(PAYLOAD);
      // not even the first character of a control id
      expect(error.message).not.toContain('\u0000');
      expect(error.message).not.toContain('\u0085');
      expect(error.message).not.toContain('\ud800');
    }
  });

  it('the message does not name an option, a command or an environment variable', () => {
    const error = thrownBy(() => assertRequestSegment('', 'test id'));
    expect(error.message).not.toMatch(/--|\bfrodo\b|\bFRODO_/i);
  });

  it('narrows the type of the value to a string', () => {
    const value: unknown = 'x';
    assertRequestSegment(value, 'test id');
    const text: string = value;
    expect(text).toBe('x');
  });
});

describe('assertPrefixedSegment', () => {
  const PREFIX = 'provisioner.openicf/';

  it.each([
    [`${PREFIX}x`],
    [`${PREFIX}ldap`],
    [`${PREFIX}My Connector`],
    [`${PREFIX}a:b`],
    [`${PREFIX}a;b`],
  ])('accepts %j', (value) => {
    expect(
      thrownBy(() => assertPrefixedSegment(value, PREFIX, 'connector id'))
    ).toBe(undefined);
  });

  it.each([
    [PREFIX, 'no name after the prefix'],
    [`${PREFIX}a/b`, 'a slash in the name'],
    [`${PREFIX}..`, 'the parent folder after the prefix'],
    [`${PREFIX}.`, 'the current folder after the prefix'],
    [`${PREFIX}a?b`, 'a query'],
    [`${PREFIX}a%2fb`, 'an escape'],
    [`${PREFIX}a\\b`, 'a backslash'],
    [`${PREFIX} a`, 'a blank at the start of the name'],
    [`${PREFIX}a `, 'a blank at the end of the name'],
    [`${PREFIX};x`, 'a path parameter and no name'],
    [`${PREFIX}\u0000`, 'a control character'],
    [`${PREFIX}\ud800`, 'a lone surrogate'],
    ['other/x', 'another prefix'],
    ['x', 'no prefix'],
    ['', 'empty'],
    ['provisioner.openicf', 'the prefix without its slash'],
    ['Provisioner.openicf/x', 'the prefix in other case'],
    [`x/${PREFIX}y`, 'the prefix not at the start'],
    [`${PREFIX}${PREFIX}x`, 'a prefix inside the name'],
  ])('refuses %j (%s)', (value) => {
    const error = thrownBy(() =>
      assertPrefixedSegment(value, PREFIX, 'connector id')
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toMatch(
      /^The connector id is not the prefix "provisioner\.openicf\/" followed by one name \(/
    );
  });

  it('refuses a value that is not text', () => {
    for (const value of [undefined, null, 7, {}, ['a']]) {
      expect(
        thrownBy(() => assertPrefixedSegment(value, PREFIX, 'connector id'))
      ).toBeInstanceOf(FrodoError);
    }
  });

  it('the message holds the prefix, which is a constant of the type, and never the id', () => {
    for (const value of [
      `${PREFIX}${PAYLOAD}/x`,
      `${PAYLOAD}/x`,
      `${PREFIX}${PAYLOAD}\u0000`,
      `${PREFIX}${PAYLOAD}?`,
    ]) {
      const error = thrownBy(() =>
        assertPrefixedSegment(value, PREFIX, 'connector id')
      );
      expect(error.message).not.toContain(PAYLOAD);
      expect(error.code).toBeUndefined();
    }
  });
});

describe('assertConfigEntityId', () => {
  it.each([
    ['managed'],
    ['sync'],
    ['ui/configuration'],
    ['ui/themerealm'],
    ['ui.context/admin'],
    ['webserver.listener/https'],
    ['fieldPolicy/alpha_user'],
    ['servletfilter/cors'],
    ['emailTemplate/welcome'],
    ['schedule/My Schedule'],
    ['uilocale/fr'],
    ['endpoint/x'],
    ['mapping/x'],
    ['provisioner.openicf/x'],
    ['selfservice.terms'],
    ['a;b/c;d'],
  ])('accepts %j', (value) => {
    expect(thrownBy(() => assertConfigEntityId(value, 'config id'))).toBe(
      undefined
    );
  });

  it.each([
    ['', 'empty'],
    ['a/b/c', 'three segments'],
    ['a/b/', 'a trailing slash after two segments'],
    ['/a', 'a leading slash'],
    ['a/', 'a trailing slash'],
    ['/', 'a slash only'],
    ['//', 'two slashes'],
    ['a//b', 'an empty middle segment'],
    ['ui/..', 'the parent folder as second segment'],
    ['../x', 'the parent folder as first segment'],
    ['..', 'the parent folder'],
    ['.', 'the current folder'],
    ['./x', 'the current folder as first segment'],
    ['x/.', 'the current folder as second segment'],
    ['../managed/alpha_user', 'a path to another object'],
    ['a\\b', 'a backslash'],
    ['a/b\\c', 'a backslash in the second segment'],
    ['a?b', 'a query'],
    ['a/b?c', 'a query in the second segment'],
    ['a#b', 'a fragment'],
    ['a%2fb', 'an escape'],
    ['a/%2e%2e', 'an escape of the parent folder'],
    [' a', 'a blank at the start'],
    ['a ', 'a blank at the end'],
    ['a /b', 'a blank at the end of the first segment'],
    ['a/ b', 'a blank at the start of the second segment'],
    ['a/b ', 'a blank at the end of the second segment'],
    [';x', 'a path parameter and no name'],
    ['a/;x', 'a path parameter and no name in the second segment'],
    ['a/..;x', 'the parent folder with a path parameter in the second segment'],
    ['a\u0000b', 'a control character'],
    ['a/\u0085', 'a control character in the second segment'],
    ['\ud800', 'a lone surrogate'],
  ])('refuses %j (%s)', (value) => {
    const error = thrownBy(() => assertConfigEntityId(value, 'config id'));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toMatch(
      /^The config id is not one name, or two names joined by one "\/"/
    );
  });

  it('refuses a value that is not text', () => {
    for (const value of [undefined, null, 7, {}, ['a/b']]) {
      expect(
        thrownBy(() => assertConfigEntityId(value, 'config id'))
      ).toBeInstanceOf(FrodoError);
    }
  });

  it('the message never holds the id', () => {
    for (const value of [
      `${PAYLOAD}/a/b`,
      `ui/..${PAYLOAD}/..`,
      `${PAYLOAD}\u0000`,
      `${PAYLOAD}/${PAYLOAD}?`,
      `../${PAYLOAD}`,
    ]) {
      const error = thrownBy(() => assertConfigEntityId(value, 'config id'));
      expect(error.message).not.toContain(PAYLOAD);
      expect(error.code).toBeUndefined();
    }
  });
});

describe('the module of the checks', () => {
  it('imports the segment rule and the error, and nothing else', () => {
    expect(
      [...importSpecifiersOf('src/ops/internal/RequestPathIds.ts')].sort()
    ).toEqual(['../../utils/RequestPathUtils', '../FrodoError']);
  });

  it('is not on the facade or the package root: it exports three functions and no value of another kind', async () => {
    const module = await import('./RequestPathIds');
    expect(Object.keys(module).sort()).toEqual([
      'assertConfigEntityId',
      'assertPrefixedSegment',
      'assertRequestSegment',
    ]);
  });
});
