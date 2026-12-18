/**
 * Run tests
 *
 *        npm run test:only FeatureIdUtils
 *
 * What may be a feature id before it goes into a request path. The request path guard refuses a path that leaves its route;
 * it does not read a `?` (the start of the query), a `;` or a `%`, so this check refuses them where the id is known to be one:
 * `remote-mcp?_action=uninstall` must not turn an install into an uninstall. The answer is a fixed phrase that never holds the
 * id.
 */
import { describe, expect, test } from '@jest/globals';
import { FEATURE_ID_MAX_LENGTH, featureIdProblem } from './FeatureIdUtils';

const ONE = 1;
const MANY = Number.POSITIVE_INFINITY;

describe('feature ids that are usable', () => {
  test.each([
    ['remote-mcp', ONE],
    ['iga-access-analytics', ONE],
    ['groups', MANY],
    ['am/2fa/profiles', MANY],
    ['audit/activity/watchedFields/wildcard', MANY],
    ['indexed/strings/6thru20', MANY],
    ['name.with.dots_and-hyphens', ONE],
  ])('%s is usable as an id of at most %d names', (id, max) => {
    expect(featureIdProblem(id, max)).toBeUndefined();
  });
});

describe('values that are not a usable feature id', () => {
  test.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 5],
    ['a list', ['remote-mcp']],
    ['an object with a toString', { toString: () => 'remote-mcp' }],
    ['a String object', new String('remote-mcp')],
    ['a symbol', Symbol('remote-mcp')],
    ['a bigint', 5n],
    ['a function', () => 'remote-mcp'],
  ])('%s is not a text', (_label, id) => {
    expect(featureIdProblem(id, ONE)).toBe('the feature id is not a text');
  });

  test('a revoked Proxy is not a text and is not read', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(featureIdProblem(proxy, ONE)).toBe('the feature id is not a text');
  });

  test('the empty text', () => {
    expect(featureIdProblem('', ONE)).toBe('the feature id is empty');
  });

  test('the limit of the length is 256 characters: 255 and 256 are accepted, 257 is refused (literal numbers, not the constant)', () => {
    expect(FEATURE_ID_MAX_LENGTH).toBe(256);
    expect(featureIdProblem('a'.repeat(255), ONE)).toBeUndefined();
    expect(featureIdProblem('a'.repeat(256), ONE)).toBeUndefined();
    expect(featureIdProblem('a'.repeat(257), ONE)).toBe(
      'the feature id is too long'
    );
    // also for an id of several names, which counts the slashes
    expect(
      featureIdProblem(`${'a'.repeat(127)}/${'b'.repeat(128)}`, Infinity)
    ).toBeUndefined();
    expect(
      featureIdProblem(`${'a'.repeat(128)}/${'b'.repeat(128)}`, Infinity)
    ).toBe('the feature id is too long');
  });

  test.each([
    ['a query', 'remote-mcp?_action=uninstall'],
    ['a question mark at the end', 'remote-mcp?'],
    ['a fragment', 'remote-mcp#x'],
    ['a path parameter', 'remote-mcp;x=1'],
    ['an escape', 'remote%2Dmcp'],
    ['an escaped slash', 'a%2fb'],
    ['an escaped dot', '%2e%2e'],
    ['a backslash', 'a\\b'],
  ])('%s: a character that does not belong to a name', (_label, id) => {
    expect(featureIdProblem(id, MANY)).toBe(
      'the feature id holds a character that does not belong to a name (one of ? # ; % \\)'
    );
  });

  test.each([
    ['a space', 'remote mcp'],
    ['a space at the end', 'remote-mcp '],
    ['a tab', 'remote\tmcp'],
    ['a line feed', 'remote\nmcp'],
    ['a carriage return', 'remote\rmcp'],
    ['a NUL', 'remote\u0000mcp'],
    ['a DEL', 'remote\u007fmcp'],
    ['a no-break space', 'remote\u00a0mcp'],
    ['a line separator', 'remote\u2028mcp'],
  ])('%s: a blank or a control character', (_label, id) => {
    expect(featureIdProblem(id, MANY)).toBe(
      'the feature id holds a blank or a control character'
    );
  });

  test.each([
    ['a slash at the start', '/groups'],
    ['a slash at the end', 'groups/'],
    ['two slashes in a row', 'a//b'],
    ['only a slash', '/'],
  ])('%s: an empty name', (_label, id) => {
    expect(featureIdProblem(id, MANY)).toBe(
      'the feature id has an empty name (a slash at the start or the end, or two in a row)'
    );
  });

  test.each([
    ['one dot', 'a/./b'],
    ['two dots', 'a/../b'],
    ['two dots first', '../managed/svcacct/x'],
    ['two dots only', '..'],
  ])('%s: a name that is a dot', (_label, id) => {
    expect(featureIdProblem(id, MANY)).toBe(
      'the feature id has a name that is a dot or two dots'
    );
  });

  test('a cloud id is one name: a slash is refused, with a phrase that says so', () => {
    expect(featureIdProblem('a/b', ONE)).toBe(
      'the feature id holds a slash, and this id is one name'
    );
    expect(featureIdProblem('remote-mcp/..', ONE)).toBe(
      'the feature id has a name that is a dot or two dots'
    );
  });

  test('an id with more names than allowed is refused', () => {
    expect(featureIdProblem('a/b/c', 2)).toBe(
      'the feature id has too many names'
    );
    expect(featureIdProblem('a/b', 2)).toBeUndefined();
  });

  test('no phrase holds a part of the id', () => {
    const hostile = 'zz-secret-4711?;%\\ /../';
    const phrase = featureIdProblem(hostile, ONE);
    expect(phrase).toBeDefined();
    expect(phrase).not.toContain('zz-secret-4711');
  });
});
