/**
 * Shared types for the experimental, read-only PingOne client spike (P1-02 of
 * `_scratch/briefs/p1264/PINGONE/PLAN.md`).
 *
 * @remarks
 * Everything under `src/api/pingone/` is **experimental** (core decision
 * 0019): names, shapes and paths here may still change once the real read
 * commands are built (`PR-01` of the PingOne plan). This module only proves
 * the client/auth/recording pattern; it is not wired into the `frodo` facade,
 * the ops layer, or `State`.
 *
 * `src/api/pingone/` imports no AM, IDM or cloud ops code, and no AM-side
 * code imports from here (the seam rule of `DECISIONS.md` #1; enforced by
 * `PingOneSeam.unit.test.ts`).
 */

/**
 * The PingOne regions this client resolves a host for. Only `'US'` (North
 * America) was exercised against a live environment in this spike; the
 * other TLDs are taken from Ping's public documentation and are unverified
 * here.
 */
export type PingOneRegion = 'US' | 'EU' | 'CA' | 'AP' | 'AU';

/**
 * The credentials and environment this client authenticates against: one
 * environment, one worker application, `client_credentials` grant. Holding
 * this is the caller's job; this spike never persists it (no `State`, no
 * token-cache file), it only caches the access token in memory for the life
 * of the process (see `PingOneClient.ts`).
 */
export type PingOneCredentials = {
  /** The id of the environment (`/environments/{environmentId}`). */
  environmentId: string;
  /** Which regional host to use. */
  region: PingOneRegion;
  /** The id of the worker application (its OAuth2 `client_id`). */
  clientId: string;
  /** The secret of the worker application (its OAuth2 `client_secret`). Never logged, never recorded, never put in an error message. */
  clientSecret: string;
};

/**
 * One page of a HAL-style list answer. PingOne's list endpoints page with
 * `_links.next.href`; an answer with no `next` link is the last page. The
 * exact member names were read from Ping's public developer docs
 * (`PLAN.md` 3.1/3.2, tag `[V]`); this type is deliberately loose (an
 * unknown extra member does not break parsing).
 */
export type PingOneHalPage<T> = {
  _links?: {
    self?: { href: string };
    next?: { href: string };
    previous?: { href: string };
    [rel: string]: { href: string } | undefined;
  };
  _embedded?: Record<string, T[]>;
  count?: number;
  size?: number;
  [key: string]: unknown;
};

/**
 * One risk predictor of PingOne Protect. Kept loose: this spike lists, it
 * does not interpret the fields (that is `PR-01`).
 */
export type PingOneRiskPredictor = Record<string, unknown>;

/** One risk policy set of PingOne Protect. Kept loose; see {@link PingOneRiskPredictor}. */
export type PingOneRiskPolicySet = Record<string, unknown>;

/** One verify policy of PingOne Verify. Kept loose; see {@link PingOneRiskPredictor}. */
export type PingOneVerifyPolicy = Record<string, unknown>;

/** One role assignment of a PingOne application (here: the worker itself). Kept loose; see {@link PingOneRiskPredictor}. */
export type PingOneRoleAssignment = Record<string, unknown>;

/**
 * The Bill of Materials of an environment: which PingOne services it has
 * provisioned. `PLAN.md` marks the exact path and shape `[A]` (assumed, not
 * verified): this spike's own live read of it is the first verification.
 * Kept loose for the same reason.
 */
export type PingOneBillOfMaterials = Record<string, unknown>;
