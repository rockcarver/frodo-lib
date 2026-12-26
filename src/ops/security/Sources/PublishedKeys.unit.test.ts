/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Sources/PublishedKeys
 *
 * The source of the published keys of the OAuth 2.0 provider of a realm: one
 * record for each use, type and size, and no key id and no count, so that a
 * rotation of a key changes nothing. Hermetic: the read is a function of the
 * test.
 */
import StateImpl from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import {
  derivePublishedKeys,
  readPublishedKeysSecuritySource,
} from './PublishedKeys';

const state = (deploymentType = 'cloud', realm = 'alpha') =>
  StateImpl({
    deploymentType,
    realm,
    host: 'https://example.invalid/am',
  });

/** A modulus of exactly `bits` bits: the first bit is set, so that the size is that of the text. */
const modulus = (bits: number): string => {
  const bytes = Buffer.alloc(Math.ceil(bits / 8), 0xab);
  bytes[0] = bits % 8 === 0 ? 0x80 : 1 << ((bits % 8) - 1);
  return bytes.toString('base64url');
};

const rsa = (use: unknown, bits: number, more: object = {}) => ({
  kty: 'RSA',
  use,
  n: modulus(bits),
  e: 'AQAB',
  kid: `k-${Math.random()}`,
  ...more,
});
const ec = (crv: string, use: unknown = 'sig') => ({
  kty: 'EC',
  use,
  crv,
  x: 'AA',
  y: 'AA',
  kid: `k-${Math.random()}`,
});

const failure = (status: number) =>
  Object.assign(new Error('failed'), { response: { status } });

describe('the records of the published keys', () => {
  it('are one for each use, type and size, without a key id or a count', () => {
    const records = derivePublishedKeys({
      keys: [
        rsa('sig', 2048),
        rsa('sig', 2048),
        rsa('enc', 2048),
        rsa('sig', 4096),
        ec('P-256'),
        ec('P-521'),
        { kty: 'OKP', use: 'sig', crv: 'Ed25519', x: 'AA' },
      ],
    });
    expect(records).toEqual([
      { _id: 'sig RSA 2048', use: 'sig', kty: 'RSA', bits: 2048 },
      { _id: 'enc RSA 2048', use: 'enc', kty: 'RSA', bits: 2048 },
      { _id: 'sig RSA 4096', use: 'sig', kty: 'RSA', bits: 4096 },
      { _id: 'sig EC P-256', use: 'sig', kty: 'EC', crv: 'P-256' },
      { _id: 'sig EC P-521', use: 'sig', kty: 'EC', crv: 'P-521' },
      { _id: 'sig OKP Ed25519', use: 'sig', kty: 'OKP', crv: 'Ed25519' },
    ]);
  });

  it('count the bits of a modulus, without the leading zero bytes that some providers write', () => {
    for (const bits of [1024, 2047, 2048, 3072])
      expect(derivePublishedKeys({ keys: [rsa('sig', bits)] })[0].bits).toBe(
        bits
      );
    const padded = Buffer.concat([
      Buffer.alloc(1),
      Buffer.from(modulus(2048), 'base64url'),
    ]).toString('base64url');
    expect(
      derivePublishedKeys({ keys: [rsa('sig', 2048, { n: padded })] })[0].bits
    ).toBe(2048);
  });

  it('name a key without a use as of an unspecified use, which counts for both', () => {
    expect(
      derivePublishedKeys({
        keys: [rsa(undefined, 2048), rsa('unheard-of', 2048)],
      })
    ).toEqual([
      {
        _id: 'unspecified RSA 2048',
        use: 'unspecified',
        kty: 'RSA',
        bits: 2048,
      },
    ]);
  });

  it('keep a type that the library does not know, so that a new one is never taken for an old one', () => {
    expect(
      derivePublishedKeys({
        keys: [{ kty: 'AKP', use: 'sig', alg: 'ML-DSA-65', pub: 'AA' }],
      })
    ).toEqual([{ _id: 'sig AKP', use: 'sig', kty: 'AKP' }]);
  });

  it('of a provider that publishes no key is an empty list', () => {
    expect(derivePublishedKeys({ keys: [] })).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['no answer', undefined],
    ['a text', '<html>sign in</html>'],
    ['a list', [rsa('sig', 2048)]],
    ['an object without keys', {}],
    ['keys that are no list', { keys: {} }],
    ['a key that is no object', { keys: ['RSA'] }],
    ['a key without a type', { keys: [{ use: 'sig' }] }],
    ['a type that is no text', { keys: [{ kty: 1 }] }],
    ['a use that is no text', { keys: [rsa(1, 2048)] }],
    ['an RSA key without a modulus', { keys: [rsa('sig', 2048, { n: '' })] }],
    ['a modulus that is no base64url', { keys: [rsa('sig', 8, { n: '!!' })] }],
    ['a modulus of zero', { keys: [rsa('sig', 8, { n: 'AAAA' })] }],
    ['an EC key without a curve', { keys: [{ kty: 'EC', use: 'sig' }] }],
    ['a curve that is a long text', { keys: [ec('x'.repeat(100))] }],
    ['a sparse list', { keys: new Array(2) }],
    ['too many keys', { keys: new Array(1001).fill(rsa('sig', 2048)) }],
  ])('refuses %s', (_name, answer) => {
    expect(() => derivePublishedKeys(answer)).toThrow(
      'Error reading security published keys'
    );
  });

  it('never runs a getter of the answer and never keeps a member that a prototype holds', () => {
    const answer = {
      get keys(): unknown[] {
        throw new Error('MARKER');
      },
    };
    expect(() => derivePublishedKeys(answer)).toThrow(
      'Error reading security published keys'
    );
    const inherited = Object.create({ keys: [] });
    expect(() => derivePublishedKeys(inherited)).toThrow(
      'Error reading security published keys'
    );
  });
});

describe('the read of the published keys', () => {
  const read = (
    answer: () => unknown,
    options: ReturnType<typeof state> = state()
  ) =>
    readPublishedKeysSecuritySource({ state: options }, async () => answer());

  it('derives the records of the answer', async () => {
    await expect(read(() => ({ keys: [ec('P-256')] }))).resolves.toEqual([
      { _id: 'sig EC P-256', use: 'sig', kty: 'EC', crv: 'P-256' },
    ]);
  });

  it('takes a 404, a realm without a provider, for an empty list', async () => {
    await expect(
      read(() => {
        throw failure(404);
      })
    ).resolves.toEqual([]);
  });

  it('is unreadable, with the status, for any other failure', async () => {
    for (const status of [401, 403, 500, 502])
      await expect(
        read(() => {
          throw failure(status);
        })
      ).rejects.toThrow(
        `Error reading security published keys (HTTP ${status})`
      );
    await expect(
      read(() => {
        // a failure that wraps a 404 and another failure is not a 404
        throw new FrodoError('wrapped', [
          failure(404) as never,
          failure(500) as never,
        ]);
      })
    ).rejects.toThrow('Error reading security published keys');
  });

  it('is not offered in the root realm of a Cloud deployment that refuses it', async () => {
    await expect(
      read(
        () => {
          throw failure(403);
        },
        state('cloud', '/')
      )
    ).rejects.toThrow(SecuritySourceNotApplicableError);
    await expect(
      read(
        () => {
          throw failure(403);
        },
        state('forgeops', '/')
      )
    ).rejects.toThrow('(HTTP 403)');
  });
});
