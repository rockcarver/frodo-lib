/**
 * The process-wide part of the requirement for post-quantum TLS (`state.setRequirePqc(true)` or
 * `FRODO_REQUIRE_PQC`): what the requirement allows, and the TLS defaults of the process while it holds. It imports
 * nothing of the library, so that the state can use it. What a connection that cannot meet the requirement is told
 * is in `utils/PqcUtils.ts`.
 */
import tls, { type SecureVersion } from 'tls';

/** The only key exchange group that is offered while post-quantum TLS is required: the hybrid of X25519 and ML-KEM-768. */
export const PQC_TLS_GROUP = 'X25519MLKEM768';

/** The oldest TLS version that is offered while post-quantum TLS is required. */
export const PQC_TLS_VERSION: SecureVersion = 'TLSv1.3';

/**
 * Whether `FRODO_REQUIRE_PQC` asks for post-quantum TLS. A variable that is set asks for it, unless it says no in so
 * many words (`0`, `false`, `no`, `off` or empty): a mistyped value must not leave the requirement off unnoticed.
 * @returns {boolean} true if the environment requires post-quantum TLS
 */
export function isPqcRequiredByEnvironment(): boolean {
  const value = (process.env.FRODO_REQUIRE_PQC ?? '').trim().toLowerCase();
  return !['', '0', 'false', 'no', 'off'].includes(value);
}

/** Whether a caller asked for the requirement (`setPqcRequired`). */
let requested = false;

/**
 * Whether post-quantum TLS is required, by a caller or by the environment. It is a requirement of the process: every
 * instance of the library answers the same.
 * @returns {boolean} true if it is required
 */
export function isPqcRequired(): boolean {
  return requested || isPqcRequiredByEnvironment();
}

/**
 * Ask for the requirement, or take the request back, and apply the result to the TLS defaults of the process. Taking
 * it back does not override `FRODO_REQUIRE_PQC`.
 * @param {boolean} required whether the caller requires post-quantum TLS
 */
export function setPqcRequired(required: boolean): void {
  requested = required;
  applyPqcTlsDefaults(isPqcRequired());
}

/** The TLS defaults of the process as they were before the requirement, while it is applied. */
let previousDefaults:
  { ecdhCurve: string; minVersion: SecureVersion } | undefined;

/**
 * Set the TLS defaults of the process to what the requirement allows, or put back what was there before. The defaults
 * are what every connection uses that does not say otherwise: the requests of the library, the tunnel through a proxy
 * and `fetch`. On a runtime that has no {@link PQC_TLS_GROUP} no TLS connection can be made at all while the
 * requirement is applied, so that none is made without it.
 * @param {boolean} required whether post-quantum TLS is required
 */
export function applyPqcTlsDefaults(required: boolean): void {
  if (required) {
    previousDefaults ??= {
      ecdhCurve: tls.DEFAULT_ECDH_CURVE,
      minVersion: tls.DEFAULT_MIN_VERSION,
    };
    tls.DEFAULT_ECDH_CURVE = PQC_TLS_GROUP;
    tls.DEFAULT_MIN_VERSION = PQC_TLS_VERSION;
  } else if (previousDefaults) {
    tls.DEFAULT_ECDH_CURVE = previousDefaults.ecdhCurve;
    tls.DEFAULT_MIN_VERSION = previousDefaults.minVersion;
    previousDefaults = undefined;
  }
}
