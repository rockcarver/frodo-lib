import type { State } from '../../../shared/State';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import type { SessionGateRecord } from '../Journeys/Analysis';
import type { LockoutCoverageRecord } from '../Journeys/LockoutCoverage';
import { securityOwnMember } from '../Safety';
import { readAuthenticationSecuritySource } from './AuthenticationSettings';
import {
  readJourneysSecuritySource,
  scopedSecurityJourneyReaders,
} from './Journeys';
import { readStoredProviderSecuritySource } from './OAuth2ProviderStored';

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

/** What is known of one candidate default journey once the journeys source has answered for it. */
export interface DefaultJourneyFinding {
  /** Where the candidate's name was read from. */
  source: DefaultJourneySource;
  /** The journey's name, as the setting names it. */
  journeyId: string;
  /**
   * The lockout-coverage analysis shows one of its two gaps for sure: the
   * journey's own failing credential check loops back with nothing that ever
   * counts it (`lockoutUnbounded`), or is bounded by a Retry Limit Decision
   * node that no effective Account Lockout node follows
   * (`lockoutRetryWithoutLock`), or an inner journey that it evaluates has a
   * loop of the first kind. The second kind inside an inner journey is no such
   * proof: the journey that evaluates it may lock the account after it.
   */
  unprotected: boolean;
  /**
   * Not `unprotected`, and not read as free of both gaps either: a flag is
   * raised or missing on a node the analysis could not read or classify or on a
   * walk that was cut short, the journey evaluates an inner journey (whose
   * outcomes the analysis does not follow), or it is disabled, inner tree only
   * or transactional only while a flag is raised.
   */
  doubt: boolean;
  /** With `unprotected`, the inner journey that holds the loop, when the journey's own graph does not. */
  innerJourneyId?: string;
  /** The path that shows `unprotected`, in the journey that holds it; empty when none was found. */
  path: string[];
}

/**
 * A named candidate that the journeys source could not assess: a classic auth
 * chain (`ldapService` and the like are never journeys) or a name the realm
 * does not list. Never a finding either way.
 */
export interface DefaultJourneyNotAssessed {
  source: DefaultJourneySource;
  journeyId: string;
}

/** The setting that a password grant takes its journey from when the token request names none. */
export interface PasswordGrantJourney {
  source: 'passwordGrantAuthService' | 'orgConfig';
  journeyId: string;
}

/** What {@link resolveDefaultJourneys} found. */
export interface DefaultJourneyResolution {
  /** One entry for every named candidate the journeys source could assess, protected or not. */
  findings: DefaultJourneyFinding[];
  /** One entry for every named candidate the journeys source could not assess. */
  notAssessed: DefaultJourneyNotAssessed[];
  /**
   * The OAuth2 provider's `passwordGrantAuthService`, or else the realm's
   * `core.orgConfig`. Absent when the realm has no OAuth2 provider, or when it
   * cannot be told.
   */
  passwordGrant?: PasswordGrantJourney;
  /** Why a setting or the journeys could not be read; what was found without it stands. */
  unread?: string;
}

/**
 * The one finding to show as evidence when a realm names more than one
 * candidate: the worst, in the fixed order `unprotected` (confident), doubt,
 * then the first of whatever is left (a clean candidate, so a journey id is
 * still there to show). `undefined` when `findings` is empty. Evidence holds
 * scalars and arrays of scalars only ({@link safeSecurityEvidenceValue} in
 * `../Safety`), never a plain object or an array of them, so a caller that
 * attaches this to a record for a check to read must flatten the fields of the
 * one it picks, never attach the list itself as one evidence path.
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
    findings[0]
  );
}

type LockoutRecord = SessionGateRecord &
  Partial<LockoutCoverageRecord> & {
    innerJourneys?: string[];
    innerJourneysUnread?: boolean;
    nodesUnread?: boolean;
    wiringUnread?: boolean;
  };

/** True when a request can run the journey by its name; the journey checks of the two gaps ask the same. */
const isDoor = (record: LockoutRecord): boolean =>
  record.enabled === true &&
  record.innerTreeOnly === false &&
  record.transactionalOnly === false;

const isUnbounded = (record: LockoutRecord): boolean =>
  record.lockoutUnbounded === true && record.lockoutUnboundedDoubt === false;

const isRetryWithoutLock = (record: LockoutRecord): boolean =>
  record.lockoutRetryWithoutLock === true &&
  record.lockoutRetryWithoutLockDoubt === false;

/** True only when every flag was read and none is raised, and there is no inner journey: a missing or a non-boolean flag is not. */
const isReadClean = (record: LockoutRecord): boolean =>
  record.lockoutUnbounded === false &&
  record.lockoutUnboundedDoubt === false &&
  record.lockoutRetryWithoutLock === false &&
  record.lockoutRetryWithoutLockDoubt === false &&
  record.innerJourneys?.length === 0 &&
  record.innerJourneysUnread === false;

/** The inner journeys that a journey evaluates, and that those evaluate, each once; a disabled one leads no further. */
function innerRecordsOf(
  root: LockoutRecord,
  byId: ReadonlyMap<string, LockoutRecord>
): LockoutRecord[] {
  const seen = new Set<string>([root._id]);
  const queue: LockoutRecord[] = [root];
  for (let at = 0; at < queue.length; at++) {
    for (const name of queue[at].innerJourneys ?? []) {
      const inner = byId.get(name);
      if (seen.has(name) || inner?.enabled !== true) continue;
      seen.add(name);
      queue.push(inner);
    }
  }
  return queue.slice(1);
}

/** True when the journey, or one that it evaluates, is not known to have been read in full: its wiring, its nodes, and which journeys it evaluates. */
const isReadInPart = (
  record: LockoutRecord,
  byId: ReadonlyMap<string, LockoutRecord>
): boolean =>
  [record, ...innerRecordsOf(record, byId)].some(
    (journey) =>
      journey.wiringUnread !== false ||
      journey.nodesUnread !== false ||
      journey.innerJourneysUnread !== false
  );

/** The gap that a journey shows for sure, and where; `undefined` when none is shown. */
function gapOf(
  record: LockoutRecord,
  byId: ReadonlyMap<string, LockoutRecord>
): { path: string[]; innerJourneyId?: string } | undefined {
  if (!isDoor(record)) return undefined;
  if (isUnbounded(record)) return { path: record.lockoutUnboundedPath ?? [] };
  if (isRetryWithoutLock(record))
    return { path: record.lockoutRetryWithoutLockPath ?? [] };
  const inner = innerRecordsOf(record, byId).find(isUnbounded);
  return (
    inner && {
      path: inner.lockoutUnboundedPath ?? [],
      innerJourneyId: inner._id,
    }
  );
}

/** Build the finding of one candidate from its journeys-source record and those of its inner journeys. */
function findingFromRecord(
  candidate: NamedCandidate,
  record: LockoutRecord,
  byId: ReadonlyMap<string, LockoutRecord>
): DefaultJourneyFinding {
  const gap = gapOf(record, byId);
  return {
    source: candidate.source,
    journeyId: candidate.journeyId,
    unprotected: gap !== undefined,
    doubt: gap === undefined && !isReadClean(record),
    ...(gap?.innerJourneyId === undefined
      ? {}
      : { innerJourneyId: gap.innerJourneyId }),
    path: gap?.path ?? [],
  };
}

/** The journey that a setting names: `undefined` when it names none; an answer that cannot say throws. */
function journeyOfSetting(
  answer: unknown,
  section: string,
  member: string
): string | undefined {
  const cannot = `The journey that \`${section}.${member}\` names cannot be told`;
  const holder = securityOwnMember(answer, section);
  if (!holder || typeof holder !== 'object' || Array.isArray(holder))
    throw new Error(`${cannot}: the answer has no \`${section}\` section`);
  const value = securityOwnMember(holder, member);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`${cannot}: it is not a text`);
  return value === '' || value === NO_JOURNEY ? undefined : value;
}

/**
 * Resolve the realm's "default journey" candidates and look up each one's
 * lockout-coverage flags: `authn-settings`' `core.orgConfig` (the journey of a
 * sign-in that names none) and `core.adminAuthModule` (the administrators'),
 * and `oauth2-provider`'s `advancedOAuth2Config.passwordGrantAuthService` (the
 * journey of a password grant whose request names none in `auth_chain`; where
 * the provider names none, Access Management takes `core.orgConfig`). A name
 * that is a classic auth chain rather than a journey (the journeys source
 * lists journeys only) or that the realm does not list answers in
 * `notAssessed`, never as a finding.
 *
 * Never throws for what it reads: a failed read, or an answer that does not
 * say what a setting names, is told in `unread`, and what can be found without
 * it is found. A realm that has no OAuth2 provider has no password grant, and
 * a source that the deployment does not offer names nothing; neither is
 * unread.
 *
 * @param options - The state, the settings objects already read, when the caller has them, and `passwordGrantOnly` to resolve only the journey of the password grant.
 * @param readers - The readers; the library's own when left out (for tests).
 * @returns The findings, the candidates that could not be assessed, and what could not be read.
 */
export async function resolveDefaultJourneys(
  {
    state,
    authnSettings,
    oauth2Provider,
    passwordGrantOnly = false,
  }: {
    state: State;
    authnSettings?: unknown;
    oauth2Provider?: unknown;
    passwordGrantOnly?: boolean;
  },
  readers: {
    readAuthenticationSettings?: typeof readAuthenticationSecuritySource;
    readProvider?: typeof readStoredProviderSecuritySource;
    readJourneys?: typeof readJourneysSecuritySource;
  } = {}
): Promise<DefaultJourneyResolution> {
  const resolution: DefaultJourneyResolution = {
    findings: [],
    notAssessed: [],
  };
  /** Run one step; what it cannot read is noted, and it answers `undefined`. */
  const attempt = async <T>(step: () => T | Promise<T>): Promise<T> => {
    try {
      return await step();
    } catch (error) {
      if (!(error instanceof SecuritySourceNotApplicableError))
        resolution.unread ??= (error as Error).message;
      return undefined;
    }
  };

  // `null` is a realm without a provider, `undefined` a read that failed
  const provider =
    oauth2Provider !== undefined
      ? oauth2Provider
      : await attempt(() =>
          (readers.readProvider ?? readStoredProviderSecuritySource)({ state })
        );
  const grantName = provider
    ? await attempt(
        () =>
          journeyOfSetting(
            provider,
            'advancedOAuth2Config',
            'passwordGrantAuthService'
          ) ?? NO_JOURNEY
      )
    : undefined;
  // the provider names no journey, so a password grant takes the realm's
  const fallsBack = grantName === NO_JOURNEY;
  if (grantName !== undefined && !fallsBack)
    resolution.passwordGrant = {
      source: 'passwordGrantAuthService',
      journeyId: grantName,
    };

  const named: NamedCandidate[] = [];
  if (!passwordGrantOnly || fallsBack) {
    const settings =
      authnSettings !== undefined
        ? authnSettings
        : await attempt(() =>
            (
              readers.readAuthenticationSettings ??
              readAuthenticationSecuritySource
            )({ state })
          );
    if (settings !== undefined) {
      const org = await attempt(() =>
        journeyOfSetting(settings, 'core', 'orgConfig')
      );
      if (fallsBack) {
        if (org)
          resolution.passwordGrant = { source: 'orgConfig', journeyId: org };
        else if (passwordGrantOnly)
          resolution.unread ??=
            'The journey of the password grant cannot be told: neither the OAuth2 provider nor the realm names one';
      }
      if (!passwordGrantOnly) {
        if (org) named.push({ source: 'orgConfig', journeyId: org });
        const admin = await attempt(() =>
          journeyOfSetting(settings, 'core', 'adminAuthModule')
        );
        if (admin) named.push({ source: 'adminAuthModule', journeyId: admin });
      }
    }
  }
  const grant = resolution.passwordGrant;
  // without `passwordGrantOnly`, a grant that falls back is already the `orgConfig` candidate
  if (grant && (passwordGrantOnly || !fallsBack)) named.push(grant);
  if (!named.length) return resolution;

  const records = (await attempt(() => {
    const options = {
      state,
      scope: {
        subjects: [...new Set(named.map((candidate) => candidate.journeyId))],
      },
      innerJourneys: true,
    };
    return readers.readJourneys
      ? readers.readJourneys(options)
      : readJourneysSecuritySource(options, scopedSecurityJourneyReaders());
  })) as LockoutRecord[] | undefined;
  if (!records) return resolution;
  const byId = new Map(records.map((record) => [record._id, record]));

  for (const candidate of named) {
    const record = byId.get(candidate.journeyId);
    if (!record) {
      resolution.notAssessed.push(candidate);
      continue;
    }
    const finding = findingFromRecord(candidate, record, byId);
    resolution.findings.push(finding);
    // a gap cannot be ruled out in what was never read
    if (!finding.unprotected && isDoor(record) && isReadInPart(record, byId))
      resolution.unread ??= `The journey \`${candidate.journeyId}\`, or one it evaluates, could not be read in full`;
  }
  return resolution;
}
