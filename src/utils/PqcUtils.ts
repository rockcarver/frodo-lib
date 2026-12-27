/**
 * What holds for a connection while post-quantum TLS is required (`state.setRequirePqc(true)` or
 * `FRODO_REQUIRE_PQC`), and what is said when it cannot be met. The TLS settings themselves are in
 * `shared/PqcPolicy.ts`.
 *
 * The requirement is about the key exchange: TLS 1.3 with the hybrid group X25519MLKEM768, so that what is recorded
 * today cannot be decrypted by a quantum computer later. It says nothing about the signatures of certificates and
 * tokens.
 */
import tls from 'tls';
import { FrodoError } from '../ops/FrodoError';
import {
  applyPqcTlsDefaults,
  PQC_TLS_GROUP,
  PQC_TLS_VERSION,
} from '../shared/PqcPolicy';
import type { State } from '../shared/State';

/** The code of the error that refuses a plain HTTP address while its connection is made. */
const PLAIN_HTTP_REFUSED = 'PQC_PLAIN_HTTP_REFUSED';

/** Throws if the runtime cannot make a TLS context that offers the hybrid group. */
function createPqcContext(): void {
  tls.createSecureContext({
    ecdhCurve: PQC_TLS_GROUP,
    minVersion: PQC_TLS_VERSION,
  });
}

let runtimeCapable: boolean | undefined;

/**
 * Whether this runtime can offer the hybrid group: OpenSSL 3.5 or later, which Node.js has from 22.20 and 24.5 and in
 * every 26. It is asked of the TLS stack, not read from a version number.
 * @param {() => void} probe what is tried, a parameter for a test
 * @returns {boolean} true if the runtime can do it
 */
export function isPqcRuntime(probe?: () => void): boolean {
  if (!probe && runtimeCapable !== undefined) return runtimeCapable;
  let capable = true;
  try {
    (probe ?? createPqcContext)();
  } catch {
    capable = false;
  }
  if (!probe) runtimeCapable = capable;
  return capable;
}

/**
 * Refuse to connect on a runtime that cannot offer the hybrid group.
 * @param {() => void} probe what is tried, a parameter for a test
 * @throws {FrodoError} `PQC_RUNTIME_UNSUPPORTED`
 */
export function assertPqcRuntime(probe?: () => void): void {
  if (isPqcRuntime(probe)) return;
  throw new FrodoError(
    `Post-quantum TLS is required, and this runtime cannot do it: Node.js ${process.versions.node} with OpenSSL ${process.versions.openssl} has no ${PQC_TLS_GROUP}. It takes OpenSSL 3.5 or later: Node.js 22.20 or later, 24.5 or later, or 26. Nothing was sent.`,
    null,
    'PQC_RUNTIME_UNSUPPORTED'
  );
}

/**
 * While post-quantum TLS is required, apply it to the TLS defaults of the process and refuse what cannot meet it: a
 * runtime without the hybrid group and a connection that checks no certificate. Without the requirement it does
 * nothing. Every request of the library passes it.
 * @param {State} state library state
 * @param {() => void} probe what tells whether the runtime can do it, a parameter for a test
 * @throws {FrodoError} `PQC_RUNTIME_UNSUPPORTED` or `PQC_INSECURE_REFUSED`
 */
export function enforcePqcRequirement(state: State, probe?: () => void): void {
  if (!state.getRequirePqc()) return;
  applyPqcTlsDefaults(true);
  assertPqcRuntime(probe);
  const unchecked = state.getAllowInsecureConnection()
    ? 'insecure connections are allowed for this connection'
    : process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
      ? 'the environment variable NODE_TLS_REJECT_UNAUTHORIZED is 0'
      : undefined;
  if (unchecked) {
    throw new FrodoError(
      `Post-quantum TLS is required, and a connection that does not check the certificate of the server is refused: ${unchecked}. Nothing was sent.`,
      null,
      'PQC_INSECURE_REFUSED'
    );
  }
}

/** A host name or address of this computer, as the `hostname` of a URL writes it. */
function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

/**
 * Refuse a request to an http: target while post-quantum TLS is required: it has no encryption at all. An address of
 * this computer that no proxy is used for is accepted, because what is sent to it does not leave the computer. A
 * request to an https: target passes: its TLS settings see to it.
 * @param {string} url the URL of the request
 * @param {string | undefined} proxy the proxy chosen for it, if any
 * @throws {FrodoError} `PQC_PLAIN_HTTP_REFUSED`
 */
export function assertPqcTarget(url: string, proxy: string | undefined): void {
  const target = new URL(url);
  if (target.protocol !== 'http:' && target.protocol !== 'ws:') return;
  if (!proxy && isLoopback(target.hostname)) return;
  // not a `FrodoError`: this is raised while the connection of a request is
  // made, and the HTTP client makes the error of the request from it, which
  // would keep the name of the class and none of what it can do.
  // `pqcRefusalOf` makes the `FrodoError` when the request ends.
  throw Object.assign(
    new Error(
      `Post-quantum TLS is required, and ${target.protocol}//${target.host} is plain HTTP, which is not encrypted. Only an address of this computer that no proxy is used for is accepted over plain HTTP. Nothing was sent.`
    ),
    { code: PLAIN_HTTP_REFUSED }
  );
}

/**
 * What a TLS stack says when the two sides have no version or key exchange group in common. The first words are the
 * alerts of the peer, the others what OpenSSL says of an answer that offers what was not asked for.
 */
const HANDSHAKE_REFUSAL =
  /handshake[ _]failure|protocol[ _]version|unsupported[ _]protocol|wrong[ _]curve|no[ _]suitable[ _]key[ _]share|illegal[ _]parameter/i;

/**
 * The error that a request ends with when the requirement for post-quantum TLS ended it: a TLS handshake that failed
 * because the two sides have nothing in common, or a plain HTTP address that was refused. Another failure, and an
 * answer of the server, is returned as it is.
 * @param {unknown} failure the error of a request that ran while post-quantum TLS was required
 * @returns {unknown} a `FrodoError` with the code `PQC_HANDSHAKE_FAILED` (with the error of the request in its
 * `originalErrors`) or `PQC_PLAIN_HTTP_REFUSED`, else `failure`
 */
export function pqcRefusalOf(failure: unknown): unknown {
  const error = failure as Error;
  const failed = failure as {
    code?: unknown;
    message?: unknown;
    response?: unknown;
  };
  if (
    !failed ||
    typeof failed !== 'object' ||
    failed.response ||
    failure instanceof FrodoError
  ) {
    return failure;
  }
  const code = String(failed.code ?? '');
  const message = String(failed.message ?? '');
  if (code === PLAIN_HTTP_REFUSED) {
    return new FrodoError(message, null, 'PQC_PLAIN_HTTP_REFUSED');
  }
  if (code !== 'EPROTO' && !code.startsWith('ERR_SSL_')) return failure;
  if (!HANDSHAKE_REFUSAL.test(`${code} ${message}`)) return failure;
  return new FrodoError(
    `The TLS handshake failed. Post-quantum TLS is required, so only TLS 1.3 with the key exchange group ${PQC_TLS_GROUP} was offered: the server, or a proxy that ends TLS on the way, may not support it.`,
    error,
    'PQC_HANDSHAKE_FAILED'
  );
}
