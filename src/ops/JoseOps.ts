import {
  CompactSign,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  SignJWT,
} from 'jose';
import { State } from '../shared/State';
import {
  getCryptoKeySigningAlgorithm,
  getJwkSigningAlgorithm,
} from '../utils/SigningAlgorithmUtils';
import { FrodoError } from './FrodoError';

export type Jose = {
  /**
   * Create a new private key: RSA with 4096 bits, to sign with RS256
   * @returns {Promise<JwkRsa>} the private key as a JSON Web Key
   */
  createJwkRsa(): Promise<JwkRsa>;
  /**
   * Get the public key of a private key. Despite its name it takes every private key that can sign a token. The `alg`
   * that the key names is copied to the public key: an RSA key that names another one (`PS256`) keeps that name,
   * although it signs with RS256.
   * @param {JwkPrivate} jwkJson the private key as a JSON Web Key (RSA, EC, Ed25519 or ML-DSA)
   * @returns {Promise<JwkPublic>} the public key as a JSON Web Key
   */
  getJwkRsaPublic(jwkJson: JwkPrivate): Promise<JwkPublic>;
  /**
   * Create a JSON Web Key Set
   * @param {JwkInterface[]} keys the keys of the set
   * @returns {JwksInterface} the key set
   */
  createJwks(...keys: JwkInterface[]): JwksInterface;
  /**
   * Sign a token. The algorithm follows the key: RS256 for an RSA key, ES256, ES384 or ES512 for an EC key by its
   * curve, EdDSA for an Ed25519 key and the algorithm that an ML-DSA key names (`alg`, which takes a runtime with
   * ML-DSA). Whether a server accepts a token depends on what it supports: for the login of a service account,
   * PingOne Advanced Identity Cloud accepts RS256 and ES256, and rejects ML-DSA (checked December 2026).
   * @param {string | object} payload the claims of the token, or a text that is signed as it is
   * @param {JwkPrivate} jwkJson the private key as a JSON Web Key
   * @returns {Promise<string>} the signed token
   */
  createSignedJwtToken(
    payload: string | object,
    jwkJson: JwkPrivate
  ): Promise<any>;
  /**
   * Verify the signature of a token
   * @param {string} jwt the token
   * @param {JwkPublic} jwkJson the public key as a JSON Web Key; the algorithm follows from it, as for signing
   * @returns {Promise<any>} the payload, the key and the header of the token
   */
  verifySignedJwtToken(jwt: string, jwkJson: JwkPublic): Promise<any>;
  /**
   * Verifies a JWT's signature against an arbitrary JWKS document (e.g. a
   * third-party OIDC provider's published key set) and returns its decoded
   * payload. Pure signature verification only — issuer, audience, and
   * expiry are the caller's responsibility.
   */
  verifyJwtAgainstJwks(
    jwt: string,
    jwks: ExternalJwksDocument
  ): Promise<Record<string, unknown>>;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export default (_state: State): Jose => {
  return {
    async createJwkRsa(): Promise<JwkRsa> {
      return createJwkRsa();
    },

    async getJwkRsaPublic(jwkJson: JwkPrivate): Promise<JwkPublic> {
      return getJwkRsaPublic(jwkJson);
    },

    createJwks(...keys: JwkInterface[]): JwksInterface {
      return createJwks(...keys);
    },

    async createSignedJwtToken(payload: string | object, jwkJson: JwkPrivate) {
      return createSignedJwtToken(payload, jwkJson);
    },

    async verifySignedJwtToken(jwt: string, jwkJson: JwkPublic) {
      return verifySignedJwtToken(jwt, jwkJson);
    },

    async verifyJwtAgainstJwks(
      jwt: string,
      jwks: ExternalJwksDocument
    ): Promise<Record<string, unknown>> {
      return verifyJwtAgainstJwks(jwt, jwks);
    },
  };
};

export interface JwkInterface {
  kty: string;
  use?: string;
  key_ops?: string[];
  alg: string;
  kid?: string;
  x5u?: string;
  x5c?: string;
  x5t?: string;
  'x5t#S256'?: string;
}

export type JwkRsa = JwkInterface & {
  d: string;
  dp: string;
  dq: string;
  e: string;
  n: string;
  p: string;
  q: string;
  qi: string;
};

export type JwkRsaPublic = JwkInterface & {
  e: string;
  n: string;
};

/** An elliptic curve private key (`kty` `EC`, curve `P-256`, `P-384` or `P-521`) */
export type JwkEc = JwkInterface & {
  crv: string;
  x: string;
  y: string;
  d: string;
};

export type JwkEcPublic = JwkInterface & {
  crv: string;
  x: string;
  y: string;
};

/** An Edwards curve private key (`kty` `OKP`, curve `Ed25519`) */
export type JwkOkp = JwkInterface & {
  crv: string;
  x: string;
  d: string;
};

export type JwkOkpPublic = JwkInterface & {
  crv: string;
  x: string;
};

/**
 * An ML-DSA private key (`kty` `AKP`, `alg` `ML-DSA-44`, `ML-DSA-65` or `ML-DSA-87`, RFC 9964). The library signs with
 * it on a runtime with ML-DSA. PingOne Advanced Identity Cloud creates a service account with the public key, but
 * rejects the login (`SIGNING_ALGORITHM_NOT_ACCEPTED`, checked December 2026).
 */
export type JwkAkp = JwkInterface & {
  pub: string;
  priv: string;
};

export type JwkAkpPublic = JwkInterface & {
  pub: string;
};

/** A private key that can sign a token */
export type JwkPrivate = JwkRsa | JwkEc | JwkOkp | JwkAkp;

/** The public key of a {@link JwkPrivate} */
export type JwkPublic =
  JwkRsaPublic | JwkEcPublic | JwkOkpPublic | JwkAkpPublic;

export interface JwksInterface {
  keys: JwkInterface[];
}

/**
 * A JWKS document as published by an arbitrary third-party OIDC provider,
 * consumed (not created) by frodo — deliberately looser than
 * {@link JwksInterface}/{@link JwkInterface}, which model keys frodo itself
 * creates and can guarantee the shape of (e.g. always carrying `alg`).
 * A real external IDP's JWKS entries commonly omit fields like `alg`
 * while still being perfectly valid, verifiable keys.
 */
export interface ExternalJwksDocument {
  keys: Record<string, unknown>[];
}

/**
 * `importJWK` for a key that signs or verifies a token, with a message that says what is missing when the runtime has no
 * ML-DSA (Node.js 22, and 24 before 24.7), where the runtime only says that it does not know the name.
 */
async function importTokenKey(
  jwk: JwkPrivate | JwkPublic,
  alg: string,
  options?: { extractable: boolean }
) {
  try {
    return await importJWK(
      jwk as unknown as Parameters<typeof importJWK>[0],
      alg,
      options
    );
  } catch (error) {
    if (
      alg.startsWith('ML-DSA') &&
      (error as Error).name === 'NotSupportedError'
    ) {
      throw new FrodoError(
        `This runtime cannot use an ${alg} key: ML-DSA takes Node.js 24.7 or later, or 26, and this is Node.js ${process.versions.node}.`,
        error as Error
      );
    }
    throw error;
  }
}

export async function createJwkRsa(): Promise<JwkRsa> {
  const { privateKey } = await generateKeyPair('RS256', {
    modulusLength: 4096,
    extractable: true,
  });
  const jwk = (await exportJWK(privateKey)) as unknown as JwkRsa;
  // Reproduce the shape node-jose produced (kty/alg/use/kid) — tests and
  // possibly external consumers rely on it.
  jwk.kty = 'RSA';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  jwk.kid = jwk.n.slice(0, 16);
  // include the private key
  return jwk;
}

export async function getJwkRsaPublic(jwkJson: JwkPrivate): Promise<JwkPublic> {
  const alg = getJwkSigningAlgorithm(jwkJson);
  // extractable: true is required to export the key back to JWK form below
  // (private-key imports default to non-extractable CryptoKeys).
  const key = await importTokenKey(jwkJson, alg, { extractable: true });
  const publicJwk = (await exportJWK(key)) as unknown as JwkPublic;
  publicJwk.kty = jwkJson.kty;
  publicJwk.alg = jwkJson.alg ?? alg;
  publicJwk.use = jwkJson.use ?? 'sig';
  if (jwkJson.kid) publicJwk.kid = jwkJson.kid;
  // do not include the private key
  const publicOnly = publicJwk as unknown as Record<string, unknown>;
  delete publicOnly.d;
  delete publicOnly.p;
  delete publicOnly.q;
  delete publicOnly.dp;
  delete publicOnly.dq;
  delete publicOnly.qi;
  delete publicOnly.priv;
  return publicJwk;
}

export function createJwks(...keys: JwkInterface[]): JwksInterface {
  return {
    keys,
  };
}

export async function createSignedJwtToken(
  payload: string | object,
  // Accepts either a JWK JSON (imported here) or an already-imported
  // CryptoKey (e.g. from importPKCS8 in AuthenticateOps' amster flow).
  jwkJson: JwkPrivate | CryptoKey | Uint8Array,
  header: object = {}
) {
  const isJwk = typeof jwkJson === 'object' && 'kty' in (jwkJson as object);
  // a header that names the algorithm has it; otherwise the key says it
  const alg =
    (header as { alg?: string }).alg ??
    (isJwk
      ? getJwkSigningAlgorithm(jwkJson as JwkPrivate)
      : getCryptoKeySigningAlgorithm(jwkJson as CryptoKey | Uint8Array));
  const key = isJwk
    ? await importTokenKey(jwkJson as JwkPrivate, alg)
    : (jwkJson as CryptoKey | Uint8Array);
  const protectedHeader = { alg, typ: 'JWT', ...header };
  if (typeof payload === 'object') {
    // node-jose serialized object payloads to JSON; SignJWT does the same and
    // additionally base64url-encodes it into the compact JWT body.
    return new SignJWT(payload as Record<string, unknown>)
      .setProtectedHeader(protectedHeader)
      .sign(key);
  }
  // Raw string payloads are signed verbatim as the JWT body (node-jose's
  // .update(String) behavior) via the generic compact-signing path.
  return new CompactSign(new TextEncoder().encode(payload))
    .setProtectedHeader(protectedHeader)
    .sign(key);
}

export async function verifySignedJwtToken(jwt: string, jwkJson: JwkPublic) {
  const key = await importTokenKey(jwkJson, getJwkSigningAlgorithm(jwkJson));
  const verifyResult = await jwtVerify(jwt, key);
  // node-jose returned an envelope with key, header, and payload (as Buffer);
  // callers use the payload, so return a compatible-ish shape with the
  // decoded payload string.
  return {
    payload: Buffer.from(JSON.stringify(verifyResult.payload), 'utf8'),
    key,
    header: verifyResult.protectedHeader,
  };
}

/**
 * Verifies a JWT's signature against an arbitrary JWKS document (e.g. a
 * third-party OIDC provider's published key set — the keystore selects the
 * right key by the token's own `kid` header) and returns its decoded payload.
 * Pure signature verification only — issuer, audience, and expiry are the
 * caller's responsibility.
 * @throws if the signature does not verify against any key in the JWKS,
 * or the payload is not valid JSON.
 */
export async function verifyJwtAgainstJwks(
  jwt: string,
  jwks: ExternalJwksDocument
): Promise<Record<string, unknown>> {
  const { payload } = await jwtVerify(jwt, createLocalJWKSet(jwks));
  return payload as Record<string, unknown>;
}
