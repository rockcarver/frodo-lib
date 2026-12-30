/**
 * Run tests
 *
 *        npm run test:only Components.selector.unit
 *
 * The selector of components that a caller gives: copied once, refused with a
 * fixed text that holds no value, and never resolved through an object lookup.
 * Pure function, no tenant and no recording.
 */
import { jest } from '@jest/globals';
import { withPollutedPrototype } from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import { resolveSecurityComponents, securityComponents } from './Components';

const NOT_A_LIST = 'The components are not a list';
const CANNOT_BE_READ = 'The components cannot be read';
const TOO_LONG = 'The list of components has more than 16 entries';
const EMPTY = 'The list of components is empty';
const UNKNOWN = 'The components name a component that does not exist';

/** The sentence that a call refuses with, or `undefined` when it does not refuse. */
function refusal(value: unknown): string | undefined {
  try {
    resolveSecurityComponents(value);
  } catch (error) {
    expect(error).toBeInstanceOf(FrodoError);
    return (error as Error).message;
  }
  return undefined;
}

describe('the components that a caller selects', () => {
  it('select every component when the selector is left out, in the order of the registry', () => {
    expect(resolveSecurityComponents(undefined)).toEqual([
      'am',
      'idm',
      'cloud',
    ]);
    expect(securityComponents()).toEqual(['am', 'idm', 'cloud']);
  });

  it('hands out a new list each time, so that a caller cannot change what the next call gets', () => {
    resolveSecurityComponents(undefined).push('am');
    securityComponents().pop();
    expect(resolveSecurityComponents(undefined)).toEqual([
      'am',
      'idm',
      'cloud',
    ]);
  });

  it.each([
    [['am'], ['am']],
    [['idm'], ['idm']],
    [
      ['cloud', 'am'],
      ['am', 'cloud'],
    ],
    [
      ['am', 'idm'],
      ['am', 'idm'],
    ],
    [
      ['idm', 'am'],
      ['am', 'idm'],
    ],
    [
      ['idm', 'idm', 'am', 'am'],
      ['am', 'idm'],
    ],
  ])(
    'reads %j as %j: each component once, in the order of the registry',
    (given, expected) => {
      expect(resolveSecurityComponents(given)).toEqual(expected);
    }
  );

  it('accepts the longest list that is allowed', () => {
    expect(resolveSecurityComponents(Array(16).fill('idm'))).toEqual(['idm']);
  });

  it('refuses a value that is not a list, without naming it', () => {
    for (const given of [
      'am',
      'am,idm',
      5,
      null,
      true,
      { 0: 'am', length: 1 },
      new Set(['am']),
      () => ['am'],
    ])
      expect(refusal(given)).toBe(NOT_A_LIST);
  });

  it('refuses an empty list', () => {
    expect(refusal([])).toBe(EMPTY);
  });

  it('refuses a list that is longer than any list of components needs to be', () => {
    expect(refusal(Array(17).fill('am'))).toBe(TOO_LONG);
    // the length is looked at before any entry is read
    const getter = jest.fn(() => 'am');
    const list = Array(1000);
    Object.defineProperty(list, 0, { get: getter });
    expect(refusal(list)).toBe(TOO_LONG);
    expect(getter).not.toHaveBeenCalled();
  });

  it.each([
    'AM',
    'Idm',
    ' am',
    'am ',
    '',
    'cloud-environment',
    'am,idm',
    '__proto__',
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
    5,
    null,
    undefined,
    true,
    ['am'],
    { am: true },
  ])(
    'refuses the entry %j: only the word of a component is one, as it is written',
    (entry) => {
      expect(refusal([entry])).toBe(UNKNOWN);
      // one entry that is not a component spoils the list, whatever else is in it
      expect(refusal(['am', entry])).toBe(UNKNOWN);
    }
  );

  it('does not find a component through the prototype of an object', async () => {
    await withPollutedPrototype(
      { am: true, idm: true, polluted: true },
      async () => {
        expect(refusal(['polluted'])).toBe(UNKNOWN);
        expect(refusal(['__proto__'])).toBe(UNKNOWN);
        expect(resolveSecurityComponents(['idm'])).toEqual(['idm']);
      }
    );
  });

  it('does not read an entry that a prototype holds for a hole', async () => {
    // a hole in the list is not a value that the caller gave, even when a polluted prototype has one at the position
    await withPollutedPrototype({ 1: 'idm' }, async () => {
      // eslint-disable-next-line no-sparse-arrays
      expect(refusal(['am', , 'am'])).toBe(CANNOT_BE_READ);
      const sparse = ['am'];
      sparse.length = 2;
      expect(refusal(sparse)).toBe(CANNOT_BE_READ);
    });
  });

  it('refuses a list with a hole, and a list with a getter, and never calls the getter', () => {
    const sparse = ['am'];
    sparse.length = 3;
    expect(refusal(sparse)).toBe(CANNOT_BE_READ);
    const getter = jest.fn(() => 'idm');
    const list = ['am'];
    Object.defineProperty(list, 1, { get: getter, enumerable: true });
    expect(refusal(list)).toBe(CANNOT_BE_READ);
    expect(getter).not.toHaveBeenCalled();
  });

  it('refuses a proxy, a live one and a revoked one, with the same fixed text', () => {
    expect(refusal(new Proxy(['am'], {}))).toBe(CANNOT_BE_READ);
    const revocable = Proxy.revocable(['am'], {});
    revocable.revoke();
    expect(refusal(revocable.proxy)).toBe(CANNOT_BE_READ);
    const throwing = new Proxy(['am'], {
      get() {
        throw new Error('the proxy of the caller ran');
      },
      getOwnPropertyDescriptor() {
        throw new Error('the proxy of the caller ran');
      },
    });
    expect(refusal(throwing)).toBe(CANNOT_BE_READ);
  });

  it('holds no value of the caller in any sentence', () => {
    const sentences = [
      refusal('secret-value-1'),
      refusal([]),
      refusal(['secret-value-2']),
      refusal(Array(17).fill('secret-value-3')),
      refusal(Object.assign(['am'], { length: 2 })),
    ];
    for (const sentence of sentences) {
      expect(sentence).toBeDefined();
      expect(sentence).not.toContain('secret-value');
    }
  });
});
