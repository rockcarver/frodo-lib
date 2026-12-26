/**
 * The algorithm that a private key signs a token with follows from the key: for a JSON Web Key, for a key that was read
 * from PEM and for one that was imported already.
 */
import type { KeyObject } from 'crypto';
import { FrodoError } from '../ops/FrodoError';
import type { JwkPrivate, JwkPublic } from '../ops/JoseOps';

/** The JWS algorithm of an elliptic curve, by the name the curve has in a JWK, in WebCrypto and in OpenSSL. */
const EC_ALGORITHMS: Record<string, string> = {
  'P-256': 'ES256',
  'P-384': 'ES384',
  'P-521': 'ES512',
  prime256v1: 'ES256',
  secp384r1: 'ES384',
  secp521r1: 'ES512',
};

const ML_DSA_ALGORITHMS = ['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];

function unsupportedKey(description: string): FrodoError {
  return new FrodoError(
    `Unsupported key for signing a token: ${description}. An RSA, an EC (P-256, P-384, P-521), an Ed25519 or an ML-DSA key is needed.`
  );
}

/**
 * The algorithm that a JSON Web Key signs a token with. It follows from the type of the key. An RSA key signs with
 * RS256, whatever `alg` it names.
 * @param {JwkPrivate | JwkPublic} jwk the key
 * @returns {string} the JWS algorithm
 * @throws {FrodoError} for a key that cannot sign a token
 */
export function getJwkSigningAlgorithm(jwk: JwkPrivate | JwkPublic): string {
  const { kty, alg, crv } = jwk as {
    kty?: string;
    alg?: string;
    crv?: string;
  };
  if (kty === 'RSA') return 'RS256';
  if (kty === 'EC' && Object.hasOwn(EC_ALGORITHMS, crv)) {
    return EC_ALGORITHMS[crv];
  }
  // the name of the algorithm of an Ed25519 key that the key itself gives, else the older one, which more servers know
  if (kty === 'OKP' && crv === 'Ed25519') {
    return alg === 'Ed25519' ? alg : 'EdDSA';
  }
  if (kty === 'AKP' && ML_DSA_ALGORITHMS.includes(alg)) return alg;
  throw unsupportedKey(
    `key type ${String(kty)}${crv ? `, curve ${crv}` : ''}${kty === 'AKP' ? `, algorithm ${String(alg)}` : ''}`
  );
}

/**
 * The algorithm that a private key object of Node.js signs a token with, for a key that was read from PEM
 * @param {KeyObject} key the private key
 * @returns {string} the JWS algorithm
 * @throws {FrodoError} for a key that cannot sign a token
 */
export function getKeyObjectSigningAlgorithm(key: KeyObject): string {
  const type = String(key.asymmetricKeyType);
  if (type === 'rsa') return 'RS256';
  const curve = key.asymmetricKeyDetails?.namedCurve;
  if (type === 'ec' && Object.hasOwn(EC_ALGORITHMS, curve)) {
    return EC_ALGORITHMS[curve];
  }
  if (type === 'ed25519') return 'EdDSA';
  const mlDsa = ML_DSA_ALGORITHMS.find((alg) => alg.toLowerCase() === type);
  if (mlDsa) return mlDsa;
  throw unsupportedKey(`key type ${type}${curve ? `, curve ${curve}` : ''}`);
}

/**
 * The algorithm that a key that was imported already (a `CryptoKey`) signs a token with
 * @param {CryptoKey | Uint8Array} key the key
 * @returns {string} the JWS algorithm; RS256 for a key that says nothing else
 */
export function getCryptoKeySigningAlgorithm(
  key: CryptoKey | Uint8Array
): string {
  const { name, namedCurve } = ((key as CryptoKey).algorithm ?? {}) as {
    name?: string;
    namedCurve?: string;
  };
  if (name === 'ECDSA' && Object.hasOwn(EC_ALGORITHMS, namedCurve)) {
    return EC_ALGORITHMS[namedCurve];
  }
  if (name === 'Ed25519') return 'EdDSA';
  if (ML_DSA_ALGORITHMS.includes(name)) return name;
  return 'RS256';
}
