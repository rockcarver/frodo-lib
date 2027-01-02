import type { State } from '../../../shared/State';
import type { SessionGateRecord } from '../Journeys/Analysis';
import type { LockoutCoverageRecord } from '../Journeys/LockoutCoverage';
import { securityOwnMember } from '../Safety';
import { readAuthenticationSecuritySource } from './AuthenticationSettings';
import { readJourneysSecuritySource } from './Journeys';
import { readProviderSecuritySource } from './OAuth2Provider';

/**
 * The placeholder that a journey picker of Access Management shows for "no
 * journey" (the same sentinel `src/ops/JourneyOps.ts`'s own, unexported
 * `NO_JOURNEY` reads for `advancedOAuth2Config.passwordGrantAuthService`, and
 * the realm's `core.orgConfig` / `core.adminAuthModule` read the same way).
 */
const NO_JOURNEY = '[Empty]';

/** Where a candidate default-journey name was read from. */
export type DefaultJourneySource =
  'orgConfig' | 'adminAuthModule' | 'passwordGrantAuthService';

/** A named candidate, before it is known whether the journeys source can assess it. */
interface NamedCandidate {
  source: DefaultJourneySource;
  journeyId: string;
}

/**
 * What is known of one candidate default journey once the journeys source has
 * answered for it.
 *
 * `unprotected` and `diluted` are a deliberate reading of the lockout-coverage
 * flags (`LockoutCoverageRecord`), not a mechanical default; see the field
 * doc of each for the reasoning, which a maintainer may override.
 */
export interface DefaultJourneyFinding {
  /** Where the candidate's name was read from. */
  source: DefaultJourneySource;
  /** The journey's name, as the setting names it. */
  journeyId: string;
  /**
   * The journey's own graph has no protection of its own against guessing on
   * this door: a failing path either loops with nothing that ever counts it
   * (`lockoutUnbounded`), or is bounded by a Retry Limit Decision node that no
   * Account Lockout node of the journey's own follows (`lockoutRetryWithoutLock`).
   * Never set from `lockoutRealmDiluted` alone: that flag says a realm's own
   * fallback counter sees this journey's failures at a weaker rate than its
   * configured count implies, which is a real gap, but not the same claim as
   * "nothing protects this door" — `journey.lockout-realm-fallback-diluted`
   * itself is rated medium, not critical, for exactly that reason, and the
   * flag can be set even where the journey's own Account Lockout node already
   * locks the account (a Retry Limit node on the path still dilutes what a
   * realm counts, independent of the journey's own lock). `diluted` below
   * carries that information separately.
   */
  unprotected: boolean;
  /** `unprotected` rests on a node the lockout-coverage analysis could not read or classify, so it is not shown as definite. */
  doubt: boolean;
  /** The journey's own Retry Limit Decision node dilutes whatever a realm's own fallback counter sees for it, whether or not `unprotected` is also true. */
  diluted: boolean;
  /** With `diluted`, when it could be read: the node's own `retryLimit`. */
  dilutedRetryLimit?: number;
  /** The path that shows `unprotected`, or, absent that, the one that shows `diluted`. Empty when neither was found. */
  path: string[];
}

/**
 * A named candidate that the journeys source could not assess: a classic auth
 * chain (`ldapService` and the like are never journeys) or a name the realm
 * does not list. Never a finding either way; report it as not assessed.
 */
export interface DefaultJourneyNotAssessed {
  source: DefaultJourneySource;
  journeyId: string;
}

/** What {@link resolveDefaultJourneys} found. */
export interface DefaultJourneyResolution {
  /** One entry for every named candidate the journeys source could assess, protected or not. */
  findings: DefaultJourneyFinding[];
  /** One entry for every named candidate the journeys source could not assess. */
  notAssessed: DefaultJourneyNotAssessed[];
}

/**
 * The one finding to show as evidence when a realm names more than one
 * candidate: the worst, in the fixed order `unprotected` (confident), doubt,
 * diluted, then the first of whatever is left (a clean candidate, so a path
 * and a journey id are still there to show). `undefined` when `findings` is
 * empty. Evidence holds scalars and arrays of scalars only
 * ({@link safeSecurityEvidenceValue} in `../Safety`), never a plain object or
 * an array of them, so a caller that attaches this to a record for a check to
 * read must flatten the fields of the one it picks, never attach the list
 * itself as one evidence path.
 *
 * @param findings - The findings of a resolution, in the order {@link resolveDefaultJourneys} names its candidates.
 * @returns The one to show, or `undefined`.
 */
export function worstDefaultJourneyFinding(
  findings: readonly DefaultJourneyFinding[]
): DefaultJourneyFinding | undefined {
  return (
    findings.find((finding) => finding.unprotected) ??
    findings.find((finding) => finding.doubt) ??
    findings.find((finding) => finding.diluted) ??
    findings[0]
  );
}

const EMPTY_RESOLUTION: DefaultJourneyResolution = {
  findings: [],
  notAssessed: [],
};

/** The journey name a field holds, or `undefined` when it names none (absent, empty, or the "no journey" placeholder). */
function namedJourney(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value !== NO_JOURNEY
    ? value
    : undefined;
}

type LockoutRecord = SessionGateRecord & Partial<LockoutCoverageRecord>;

/** Build the finding of one candidate from its journeys-source record. */
function findingFromRecord(
  candidate: NamedCandidate,
  record: LockoutRecord
): DefaultJourneyFinding {
  const unboundedFires = record.lockoutUnbounded === true;
  const unboundedDoubt = record.lockoutUnboundedDoubt === true;
  const retryFires = record.lockoutRetryWithoutLock === true;
  const retryDoubt = record.lockoutRetryWithoutLockDoubt === true;
  const dilutedFires = record.lockoutRealmDiluted === true;
  const dilutedDoubt = record.lockoutRealmDilutedDoubt === true;
  const unboundedConfident = unboundedFires && !unboundedDoubt;
  const retryConfident = retryFires && !retryDoubt;
  const diluted = dilutedFires && !dilutedDoubt;
  const path = unboundedConfident
    ? (record.lockoutUnboundedPath ?? [])
    : retryConfident
      ? (record.lockoutRetryWithoutLockPath ?? [])
      : diluted
        ? (record.lockoutRealmDilutedPath ?? [])
        : [];
  return {
    source: candidate.source,
    journeyId: candidate.journeyId,
    unprotected: unboundedConfident || retryConfident,
    doubt: (unboundedFires && unboundedDoubt) || (retryFires && retryDoubt),
    diluted,
    dilutedRetryLimit: diluted ? record.lockoutRetryLimit : undefined,
    path,
  };
}

/**
 * Resolve the realm's "default journey" candidates and look up each one's
 * already-computed lockout-coverage flags: `authn-settings`' `core.orgConfig`
 * (the org/default authentication chain) and `core.adminAuthModule` (the
 * admin authentication chain), and `oauth2-provider`'s
 * `advancedOAuth2Config.passwordGrantAuthService` (the journey AM resolves an
 * OAuth2 resource-owner-password-credentials request to, unless the caller
 * overrides it some other way — see the check files that read this for that
 * caveat). A name that is a classic auth chain rather than a journey (the
 * journeys source lists journeys only) or that the realm does not list
 * answers in `notAssessed`, never as a finding.
 *
 * Best-effort and read-only: a failure of the authn-settings read, the
 * OAuth2-provider read or the scoped journeys read never throws. The caller
 * (`Sources/AuthenticationSettings.ts`, `Sources/OAuth2Clients.ts`) already
 * has its own primary read to protect; losing the derived fields here is
 * preferable to failing every other check of that source over a read this
 * function only added. Pass `authnSettings` when the caller already has a
 * fresh read, to avoid reading it twice; `oauth2Provider` is always read
 * again by this function unless given, because neither
 * `Sources/AuthenticationSettings.ts` nor `Sources/OAuth2Clients.ts` read it
 * for their own purpose.
 *
 * @param options - The state, and the settings objects already read, when the caller has them.
 * @param readers - The readers; the library's own when left out (for tests).
 * @returns The findings and the candidates that could not be assessed.
 */
export async function resolveDefaultJourneys(
  {
    state,
    authnSettings,
    oauth2Provider,
  }: { state: State; authnSettings?: unknown; oauth2Provider?: unknown },
  readers: {
    readAuthenticationSettings?: typeof readAuthenticationSecuritySource;
    readProvider?: typeof readProviderSecuritySource;
    readJourneys?: typeof readJourneysSecuritySource;
  } = {}
): Promise<DefaultJourneyResolution> {
  let settings = authnSettings;
  if (settings === undefined) {
    try {
      const reader =
        readers.readAuthenticationSettings ?? readAuthenticationSecuritySource;
      settings = await reader({ state });
    } catch {
      settings = undefined;
    }
  }
  let provider = oauth2Provider;
  if (provider === undefined) {
    try {
      const reader = readers.readProvider ?? readProviderSecuritySource;
      provider = await reader({ state });
    } catch {
      provider = undefined;
    }
  }

  const named: NamedCandidate[] = [];
  const core = securityOwnMember(settings, 'core');
  const org = namedJourney(securityOwnMember(core, 'orgConfig'));
  if (org) named.push({ source: 'orgConfig', journeyId: org });
  const admin = namedJourney(securityOwnMember(core, 'adminAuthModule'));
  if (admin) named.push({ source: 'adminAuthModule', journeyId: admin });
  const advanced = securityOwnMember(provider, 'advancedOAuth2Config');
  const passwordGrant = namedJourney(
    securityOwnMember(advanced, 'passwordGrantAuthService')
  );
  if (passwordGrant)
    named.push({
      source: 'passwordGrantAuthService',
      journeyId: passwordGrant,
    });
  if (!named.length) return EMPTY_RESOLUTION;

  const uniqueIds = [...new Set(named.map((candidate) => candidate.journeyId))];
  let records: LockoutRecord[];
  try {
    const readJourneys = readers.readJourneys ?? readJourneysSecuritySource;
    records = (await readJourneys({
      state,
      scope: { subjects: uniqueIds },
    })) as LockoutRecord[];
  } catch {
    return EMPTY_RESOLUTION;
  }
  const byId = new Map(records.map((record) => [record._id, record]));

  const findings: DefaultJourneyFinding[] = [];
  const notAssessed: DefaultJourneyNotAssessed[] = [];
  for (const candidate of named) {
    const record = byId.get(candidate.journeyId);
    if (!record) {
      notAssessed.push(candidate);
      continue;
    }
    findings.push(findingFromRecord(candidate, record));
  }
  return { findings, notAssessed };
}
