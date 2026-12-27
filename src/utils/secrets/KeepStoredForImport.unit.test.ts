/**
 * Run tests
 *
 *        npm run test:only KeepStoredForImport
 *
 * What an import sends for the secrets of an export that it could not open: the value of the tenant at the same place, or
 * nothing. Every value is made up.
 */
import { UNOPENED_SECRET as U } from './FrodoSecret';
import { keepStoredForImport } from './KeepStored';

describe('each secret that could not be opened', () => {
  test('gets the value of the tenant at the same place, and the rest of the object is written', () => {
    const stored = {
      auth: { password: 'stored', user: 'zion' },
      host: 'zion.example',
      enabled: true,
    };
    const body = {
      auth: { password: U, user: 'matrix' },
      host: 'zion.example',
      enabled: false,
    };
    expect(keepStoredForImport(body, stored)).toEqual({
      body: { ...body, auth: { password: 'stored', user: 'matrix' } },
      kept: [['auth', 'password']],
      left: [],
      hidden: [],
    });
    expect(body.auth.password).toBe(U);
  });

  test('of an entry of a list takes that of the entry that its names tell', () => {
    const stored = {
      handlers: [
        { name: 'b', password: 'stored-b' },
        { name: 'a', password: 'stored-a' },
      ],
    };
    const body = {
      handlers: [
        { name: 'a', password: U },
        { name: 'c', password: U },
        { name: 'b', password: U },
      ],
    };
    expect(keepStoredForImport(body, stored)).toMatchObject({
      body: {
        handlers: [
          { name: 'a', password: 'stored-a' },
          { name: 'c' },
          { name: 'b', password: 'stored-b' },
        ],
      },
      left: [['handlers', 1, 'password']],
    });
  });

  test('is left out where the tenant has no value, and where it shows none', () => {
    expect(
      keepStoredForImport(
        { a: { password: U }, b: { password: U }, c: 1 },
        { b: { password: null } }
      )
    ).toEqual({
      body: { a: {}, b: {}, c: 1 },
      kept: [],
      left: [['a', 'password']],
      hidden: [['b', 'password']],
    });
  });

  test('is left out of a new object', () => {
    expect(keepStoredForImport({ password: U, a: 1 }, undefined)).toEqual({
      body: { a: 1 },
      kept: [],
      left: [['password']],
      hidden: [],
    });
  });

  test('sent as base64 gets the stored value as it is stored', () => {
    const script = Buffer.from(U).toString('base64');
    expect(
      keepStoredForImport({ script }, { script: 'c3RvcmVk' })
    ).toMatchObject({ body: { script: 'c3RvcmVk' }, kept: [['script']] });
  });

  test('for a list of lines gets the stored list', () => {
    expect(
      keepStoredForImport({ script: [U] }, { script: ['a', 'b'] })
    ).toMatchObject({ body: { script: ['a', 'b'] }, kept: [['script']] });
  });

  test('inside a longer text is left out', () => {
    expect(
      keepStoredForImport({ url: `https://u:${U}@h` }, { url: 'x' })
    ).toMatchObject({ body: {}, left: [['url']] });
  });

  test('tells a place where the tenant holds an entry of an export', () => {
    expect(
      keepStoredForImport(
        { password: U },
        { password: { $frodoSecret: { version: 1 } } }
      )
    ).toMatchObject({ storedEntryAt: ['password'] });
  });
});

describe('a kept value never goes to another destination', () => {
  const stored = { host: 'zion.example', password: 'stored' };

  test.each([
    ['another host', { host: 'evil.example', password: U }, ['host']],
    [
      'a new URL',
      { host: 'zion.example', password: U, hook: 'https://evil.example' },
      ['hook'],
    ],
  ])('%s', (_name, body, moved) => {
    expect(keepStoredForImport(body, stored).moved).toEqual(moved);
  });

  test('also when the tenant shows no value there', () => {
    expect(
      keepStoredForImport(
        { host: 'evil.example', password: U },
        { host: 'zion.example', password: null }
      ).moved
    ).toEqual(['host']);
  });

  test('the same destination, or one that is left out, is no change', () => {
    expect(
      keepStoredForImport({ host: 'zion.example', password: U }, stored).moved
    ).toBeUndefined();
    expect(keepStoredForImport({ password: U }, stored).moved).toBeUndefined();
  });

  test('nothing is kept: the destination may change', () => {
    expect(
      keepStoredForImport(
        { host: 'evil.example', secret: U },
        { host: 'zion.example' }
      ).moved
    ).toBeUndefined();
  });
});
