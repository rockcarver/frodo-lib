/**
 * The algorithm of a signed token follows from the key: the service account
 * login signs with a JSON Web Key, the Amster login with a PEM or OpenSSH key.
 * An RSA key behaves as it did when RS256 was the only algorithm.
 *
 * Every key is made by the test. ML-DSA takes a runtime with it (Node.js 24.7
 * or 26); its tests are skipped on an older one.
 */
import { generateKeyPairSync, KeyObject } from 'crypto';
import { compactVerify, decodeProtectedHeader, importJWK, SignJWT } from 'jose';
import sshpk from 'sshpk';
import {
  getJwkSigningAlgorithm,
  getKeyObjectSigningAlgorithm,
} from '../utils/SigningAlgorithmUtils';
import {
  amsterPrivateKeyPkcs8,
  createAmsterAssertion,
} from './AuthenticateOps';
import {
  createSignedJwtToken,
  getJwkRsaPublic,
  JwkPrivate,
  verifySignedJwtToken,
} from './JoseOps';

type Kind = 'rsa' | 'P-256' | 'P-384' | 'P-521' | 'Ed25519';
type Pair = { privateKey: KeyObject; publicKey: KeyObject };

const CURVES = {
  'P-256': 'prime256v1',
  'P-384': 'secp384r1',
  'P-521': 'secp521r1',
};
const ALGORITHMS: Record<Kind, string> = {
  rsa: 'RS256',
  'P-256': 'ES256',
  'P-384': 'ES384',
  'P-521': 'ES512',
  Ed25519: 'EdDSA',
};
const KINDS = Object.keys(ALGORITHMS) as Kind[];

function generate(kind: Kind): Pair {
  if (kind === 'rsa') {
    return generateKeyPairSync('rsa', { modulusLength: 2048 });
  }
  if (kind === 'Ed25519') return generateKeyPairSync('ed25519');
  return generateKeyPairSync('ec', { namedCurve: CURVES[kind] });
}

const jwkOf = (key: KeyObject) =>
  key.export({ format: 'jwk' }) as unknown as JwkPrivate;

const pairs = {} as Record<Kind, Pair>;
beforeAll(() => {
  for (const kind of KINDS) pairs[kind] = generate(kind);
});

let hasMlDsa = true;
try {
  generateKeyPairSync('ml-dsa-44' as any);
} catch {
  hasMlDsa = false;
}
const itMlDsa = hasMlDsa ? it : it.skip;
const itWithoutMlDsa = hasMlDsa ? it.skip : it;

describe('a service account key', () => {
  it.each(KINDS)(
    'signs a token with the algorithm of its type: %s',
    async (kind) => {
      const jwk = jwkOf(pairs[kind].privateKey);

      const token = await createSignedJwtToken({ sub: 'a' }, jwk);

      expect(decodeProtectedHeader(token)).toEqual({
        alg: ALGORITHMS[kind],
        typ: 'JWT',
      });
      await compactVerify(token, pairs[kind].publicKey);
    }
  );

  it.each(KINDS)(
    'has a public key without a private part, which verifies: %s',
    async (kind) => {
      const jwk = jwkOf(pairs[kind].privateKey);
      const token = await createSignedJwtToken({ sub: 'a' }, jwk);

      const publicJwk = await getJwkRsaPublic(jwk);

      expect(publicJwk).toMatchObject({ alg: ALGORITHMS[kind], use: 'sig' });
      for (const member of ['d', 'p', 'q', 'dp', 'dq', 'qi', 'priv']) {
        expect(publicJwk).not.toHaveProperty(member);
      }
      const verified = await verifySignedJwtToken(token, publicJwk);
      expect(JSON.parse(verified.payload.toString())).toEqual({ sub: 'a' });
    }
  );

  it.each([undefined, 'RS256', 'PS256', 'RS512'])(
    'signs exactly as before when it is an RSA key, whatever alg it names: %s',
    async (alg) => {
      const jwk = { ...jwkOf(pairs.rsa.privateKey), ...(alg && { alg }) };
      // RS256 signatures of the same text are the same: this is what was made
      // when the algorithm was fixed
      const before = await new SignJWT({ sub: 'a' })
        .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
        .sign(await importJWK(jwk as any, 'RS256'));

      expect(await createSignedJwtToken({ sub: 'a' }, jwk)).toBe(before);
    }
  );

  it('keeps the alg of an Ed25519 key that names the newer name', () => {
    const jwk = { ...jwkOf(pairs.Ed25519.privateKey), alg: 'Ed25519' };
    expect(getJwkSigningAlgorithm(jwk)).toBe('Ed25519');
  });

  it.each([
    [{ kty: 'oct', k: 'AAAA' }, 'key type oct'],
    [{ kty: 'EC', crv: 'secp256k1' }, 'key type EC, curve secp256k1'],
    [{ kty: 'EC', crv: 'toString' }, 'key type EC, curve toString'],
    [{ kty: 'OKP', crv: 'X25519' }, 'key type OKP, curve X25519'],
    [{ kty: 'AKP', alg: 'RS256' }, 'key type AKP, algorithm RS256'],
    [{}, 'key type undefined'],
  ])('is refused when it cannot sign: %j', async (jwk, description) => {
    expect(() => getJwkSigningAlgorithm(jwk as any)).toThrow(
      `Unsupported key for signing a token: ${description}`
    );
  });

  itWithoutMlDsa(
    'says what is missing on a runtime without ML-DSA, and nothing of the key',
    async () => {
      // made up: the runtime refuses the algorithm before it reads the key
      const jwk = {
        kty: 'AKP',
        alg: 'ML-DSA-65',
        pub: 'A'.repeat(43),
        priv: 'B'.repeat(43),
      } as JwkPrivate;
      const failures = await Promise.all(
        [
          createSignedJwtToken({ sub: 'a' }, jwk),
          getJwkRsaPublic(jwk),
          verifySignedJwtToken('a.b.c', jwk as any),
        ].map((call) => call.catch((error) => error))
      );

      for (const failure of failures) {
        expect(failure.getCombinedMessage()).toContain(
          'ML-DSA takes Node.js 24.7 or later, or 26'
        );
        expect(failure.getCombinedMessage()).not.toContain('B'.repeat(43));
      }
    }
  );

  itMlDsa.each(['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'])(
    'signs with ML-DSA when it is a post-quantum key: %s',
    async (alg) => {
      const pair = generateKeyPairSync(alg.toLowerCase() as any) as any;
      const jwk = { ...jwkOf(pair.privateKey), alg };

      const token = await createSignedJwtToken({ sub: 'a' }, jwk);
      const publicJwk = await getJwkRsaPublic(jwk);

      expect(decodeProtectedHeader(token).alg).toBe(alg);
      expect(publicJwk).toMatchObject({ kty: 'AKP', alg });
      expect(publicJwk).not.toHaveProperty('priv');
      await verifySignedJwtToken(token, publicJwk);
    }
  );
});

describe('the Amster key', () => {
  const pem = (kind: Kind, type: 'pkcs8' | 'pkcs1' | 'sec1' = 'pkcs8') =>
    pairs[kind].privateKey.export({ type, format: 'pem' } as any) as string;
  const openssh = (kind: Kind) =>
    sshpk.parsePrivateKey(pem(kind), 'auto').toString('openssh');

  const forms: [string, Kind, () => string][] = [
    ...KINDS.flatMap((kind): [string, Kind, () => string][] => [
      ['PKCS#8', kind, () => pem(kind)],
      ['OpenSSH', kind, () => openssh(kind)],
    ]),
    ['PKCS#1', 'rsa', () => pem('rsa', 'pkcs1')],
    ['SEC1', 'P-384', () => pem('P-384', 'sec1')],
  ];

  it.each(forms)('signs the nonce, as %s: %s', async (_form, kind, key) => {
    const token = await createAmsterAssertion({
      privateKey: key(),
      username: 'amAdmin',
      nonce: 'n',
    });

    const { payload, protectedHeader } = await compactVerify(
      token,
      pairs[kind].publicKey
    );
    expect(protectedHeader).toEqual({
      alg: ALGORITHMS[kind],
      typ: 'jwt',
      kid: sshpk
        .parsePrivateKey(pem(kind), 'auto')
        .toPublic()
        .toString('ssh')
        .split(' ')[1],
    });
    expect(JSON.parse(Buffer.from(payload).toString())).toEqual({
      sub: 'amAdmin',
      nonce: 'n',
    });
  });

  // Node.js 22.12 (OpenSSL 3.0) does not read the form that sshpk writes an
  // Ed25519 key in, newer releases do: the form is what is checked
  it('is made into the standard PKCS#8 of an Ed25519 key, from PEM and from OpenSSH', () => {
    for (const key of [pem('Ed25519'), openssh('Ed25519')]) {
      expect(amsterPrivateKeyPkcs8(key)).toBe(pem('Ed25519'));
    }
  });

  it('is refused when it cannot sign', () => {
    const { privateKey } = generateKeyPairSync('x25519');
    expect(() => getKeyObjectSigningAlgorithm(privateKey)).toThrow(
      'Unsupported key for signing a token: key type x25519'
    );
  });
});
