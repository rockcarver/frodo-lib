import { deriveState, type State } from '../../../shared/State';
import { securityWritingSteps } from '../Levels';
import { securityReadBackDifferences } from '../ReadBack';
import type {
  SecurityDeployment,
  SecurityMitigation,
  SecurityMitigationStrategy,
  SecurityOrigin,
  SecurityResolvedWrite,
  SecurityScriptStep,
  SecuritySourceName,
  SecuritySubject,
} from '../SecurityTypes';
import { createAuthenticationSettingsWriter } from './AuthenticationSettings';
import { createJourneysWriter } from './Journeys';
import { createOAuth2ProviderWriter } from './OAuth2Provider';

/**
 * What a writer of one source can do: read the whole object of the source,
 * say whether an object may be sent, and write the whole object back. It
 * mirrors `SecuritySourceReader`, which only reads. A writer is the only code
 * that sends a change to a tenant, and it is reached only for a write that is
 * on the list {@link ALLOWED_SECURITY_WRITES}.
 *
 * @internal
 */
export interface SecuritySourceWriter {
  /** The whole object of the source, raw, as the platform answers now. */
  read(): Promise<unknown>;
  /** The stored object alone, read now: what is compared and read back before and after a request. A writer without one reads it with `read`. */
  readStored?(): Promise<unknown>;
  /** The stored object alone, of the data that the source answered: without what the source derives from other objects. A writer without one is given the data as it is. */
  storedOf?(data: unknown): unknown;
  /** Why the object may not be sent, as a fixed text that names no value, or `undefined` when it may. Asked before the journal is written, so that no entry says "not known" for a request that was never made. */
  refuse(whole: unknown): string | undefined;
  /** What the deployment must hold for these changes to be made, asked with its own requests right before the journal is written: why it does not, or `undefined` when it does. A writer without one needs nothing. */
  requirement?(
    changes: readonly { path: string; to: unknown }[]
  ): Promise<string | undefined>;
  /** Replace the whole object of the source; the answer of the platform is not trusted, a read follows. Refuses what `refuse` refuses, without a request. */
  write(whole: unknown): Promise<void>;
}

/**
 * The writer of one object that an element of a source names, such as the
 * stored tree of one journey of the list of the journeys.
 *
 * @internal
 */
export interface SecurityElementWriter extends SecuritySourceWriter {
  /** The whole subject id of the object that is written, such as the name of a journey: what the id of its finding is made from. */
  readonly subjectId: string;
  /** The element of the view as a stored object shows it: what the check is run on after the write. */
  element(stored: unknown): unknown;
}

/**
 * What a writer of a source can do when the check looks at each element of what
 * the source answers and the object that is written is not that element: the
 * data that the plan is made from, and the writer of the one object that an
 * element, or the subject of a journal entry, names. A writer of this sort is
 * told apart by having `locate` itself.
 *
 * @internal
 */
export interface SecurityElementSource {
  /** What the source answers, as the plan is made from it. */
  view(): Promise<unknown>;
  /** The writer of the object of one element of the view, or `undefined` when the element does not name one that can be addressed. */
  locate(element: unknown): SecurityElementWriter | undefined;
  /** The writer of the object that the subject of a journal entry names, or `undefined` when there is not exactly one. */
  find(subject: SecuritySubject): Promise<SecurityElementWriter | undefined>;
}

/**
 * Whether a writer of a source is one of the elements of the source. A member
 * that only a prototype holds does not make it one.
 *
 * @internal
 * @param writer - A writer of a source.
 * @returns Whether it has `locate` itself.
 */
export function isSecurityElementSource(
  writer: SecuritySourceWriter | SecurityElementSource
): writer is SecurityElementSource {
  return Object.hasOwn(writer, 'locate');
}

/** The maker of the writer of each source that has one. */
const WRITERS = {
  'authn-settings': createAuthenticationSettingsWriter,
  journeys: createJourneysWriter,
  'oauth2-provider': createOAuth2ProviderWriter,
};

/** Whether a writer is written for a source. */
const hasWriter = (
  source: SecuritySourceName | undefined
): source is keyof typeof WRITERS => Object.hasOwn(WRITERS, source ?? '');

/**
 * The writer of a source, for one realm, or `undefined` for a source that has
 * none: a source that no writer is written for is never written, whatever a
 * plan says. The state is a view of the one it is given, with the realm set, so
 * that the state of the caller is never changed.
 *
 * @internal
 * @param options - The source, the canonical realm and the state.
 * @returns The writer, or `undefined`.
 */
export function createSecuritySourceWriter({
  source,
  realm,
  state,
}: {
  source: SecuritySourceName | undefined;
  realm: string;
  state: State;
}): SecuritySourceWriter | SecurityElementSource | undefined {
  return hasWriter(source)
    ? WRITERS[source]({
        state: deriveState(state, { getRealm: () => realm }),
      })
    : undefined;
}

/**
 * One write that the library may make: the bundled check that it mitigates,
 * the path of the property, the value it has (`from`) and the value it is given
 * (`to`). A row names no source: a check of another layer that reads the same
 * source cannot write the same path through it.
 *
 * @internal
 */
export interface SecurityAllowedWrite {
  /** The id of a bundled check. */
  check: string;
  /** The path of the one property that is written. */
  path: string;
  /** The value that the property must have for the write to be made. */
  from: unknown;
  /** The value that the property is given. */
  to: unknown;
  /**
   * The types of deployment that the write has been shown to work on, a Cloud
   * tenant only when the row names none. A type joins a row only after the
   * write has been tried on a deployment of that type.
   */
  deployments?: readonly SecurityDeployment[];
}

/** What a row that names no types of deployment has been shown to work on. */
const CLOUD_ONLY: readonly SecurityDeployment[] = Object.freeze(['cloud']);

const NOT_SHOWN =
  'The change has not been shown to work on this type of deployment';

/**
 * Whether a row lists a type of deployment: what it lists itself, as data, or a
 * Cloud tenant when it names nothing. A member that a prototype holds names
 * nothing, and a list that cannot be read lists no type at all.
 */
const listsDeployment = (
  row: SecurityAllowedWrite,
  deployment: unknown
): boolean => {
  const own = Object.getOwnPropertyDescriptor(row, 'deployments');
  const listed: unknown = own === undefined ? CLOUD_ONLY : own.value;
  return (
    Array.isArray(listed) && (listed as readonly unknown[]).includes(deployment)
  );
};

/**
 * The rows of a list that a type of deployment is named by. A call that names no
 * type, as the journal does, is asked about the writes alone: every row counts.
 * A call that names one, also when it is `undefined`, is asked about that type.
 */
const rowsFor = (
  rows: readonly SecurityAllowedWrite[],
  options: { deployment?: SecurityDeployment }
): readonly SecurityAllowedWrite[] =>
  Object.hasOwn(options, 'deployment')
    ? rows.filter((row) => listsDeployment(row, options.deployment))
    : rows;

/** Freeze a value and everything in it, so that nothing can change the list while the library runs. */
const frozen = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') {
    for (const member of Object.values(value)) frozen(member);
    Object.freeze(value);
  }
  return value;
};

/**
 * Every write that the library makes to a tenant for a security finding, and
 * nothing else. A write that is not a row here is refused, whatever the plan
 * says. The list is frozen when the module is loaded.
 *
 * For the author of a check: a script alone does not make a check `assisted`.
 * The library tells `assisted` only for what is on this list (see
 * {@link securityStrategyOf}), and `manual` for everything else, the checks of a
 * customer layer always. A new row is a reviewed change (decision record 0044,
 * in `decisions/`) and needs: the check, the one path and the two values; a
 * writer for the source of the check; its own tests, with a fake tenant that
 * serves the requests; and, for each type of deployment that the row names, the
 * evidence of the write, of its revert and of their reads on a deployment of
 * that type. The labels follow the row with no other change; the tests that pin
 * the list and the levels that are not written say so.
 *
 * @internal
 */
export const ALLOWED_SECURITY_WRITES: readonly SecurityAllowedWrite[] = frozen([
  {
    check: 'authn.tree-cookie-not-httponly',
    path: 'trees.authenticationTreeCookieHttpOnly',
    from: false,
    to: true,
  },
  // level 1 (inner tree only), level 2 (no session) and the hard stop (disable) of the three journey checks, each shown on a Cloud tenant only
  ...[
    'journey.session-not-gated',
    'journey.gate-outcome-reaches-success',
    'journey.session-not-gated-no-subject',
  ].flatMap((check) => [
    { check, path: 'innerTreeOnly', from: false, to: true },
    { check, path: 'noSession', from: false, to: true },
    { check, path: 'enabled', from: true, to: false },
  ]),
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureLockoutMode',
    from: false,
    to: true,
  },
  // the other properties that level 1 of `authn.lockout-disabled` opportunistically raises
  // when the realm is still at the documented AM/Cloud out-of-the-box default:
  // `loginFailureCount` 5 (to 10) and `storeInvalidAttemptsInDataStore` false (to true), both
  // seen in a recorded classic realm export, and `loginFailureDuration` 300 (to 1440, the
  // failure-counting window); the live testing behind this check used other window values to
  // prove the caveats below, not a write from 300 to 1440 itself. Each `set` step below is
  // guarded by a `when` that matches only the one evidenced `from` value its row gives: a
  // realm that already has a different value for one of these three is left exactly as it is
  // for that one, never overwritten with a value this check has no evidence for (see
  // `authn.lockout-count-high`, `authn.lockout-window-short` and `authn.lockout-ineffective`,
  // which check and fix a custom count or window on their own). A plan that is told `ready` and
  // an `apply` that is then asked to write must agree (decision 0050): a `set` step that is not
  // guarded this way would resolve to whatever the realm's real `from` is, which this allow-list
  // could not list in advance for every realm, and the strategy shown at plan time does not see
  // the real tenant to catch the mismatch first. The script makes no claim at all about
  // `lockoutDuration`: it was seen at 0 on that tenant, already its own target, but other values
  // are realistic on other realms, so the script neither sets nor asserts it, rather than assume
  // every realm starts there. Levels 2 to 4 of this check only lower the count further and are
  // `manual`: a mitigation script may not repeat an identical write across two levels
  // (decision 0030), and `loginFailureLockoutMode` is the one value every level needs alike, so
  // only level 1 carries it as a script.
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureCount',
    from: 5,
    to: 10,
  },
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.storeInvalidAttemptsInDataStore',
    from: false,
    to: true,
  },
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureDuration',
    from: 300,
    to: 1440,
  },
  {
    check: 'oauth2.pkce-not-enforced',
    path: 'advancedOAuth2Config.codeVerifierEnforced',
    from: 'false',
    to: 'true',
  },
  // the algorithms that the bundled policy calls quantum-vulnerable for a signature, each to HS256
  ...[
    'RS256',
    'RS384',
    'RS512',
    'PS256',
    'PS384',
    'PS512',
    'ES256',
    'ES384',
    'ES512',
    'EdDSA',
    'EDDSA',
  ].map((from) => ({
    check: 'oauth2.access-token-signing-quantum-vulnerable',
    path: 'advancedOAuth2Config.tokenSigningAlgorithm',
    from,
    to: 'HS256',
  })),
]);

/**
 * The list of writes that a call is made against: the list that the options
 * have themselves, or the list of the library. Read as an own member only, so
 * that a polluted `Object.prototype` cannot put a list there.
 */
const listOf = (options: {
  allowed?: readonly SecurityAllowedWrite[];
}): readonly SecurityAllowedWrite[] =>
  (Object.hasOwn(options, 'allowed') ? options.allowed : undefined) ??
  ALLOWED_SECURITY_WRITES;

/** Whether two values are the same, with no conversion of one into the other: `0` is not `false`, and `[]` is not `''`. */
const sameValue = (left: unknown, right: unknown): boolean =>
  securityReadBackDifferences(left, right).total === 0;

/** Whether a change is a row of the list: its path and both values are the row's. */
const isRow = (
  rows: readonly SecurityAllowedWrite[],
  change: { path?: unknown; from?: unknown; to?: unknown }
): boolean =>
  rows.some(
    (row) =>
      row.path === change.path &&
      sameValue(row.from, change.from) &&
      sameValue(row.to, change.to)
  );

const LEVEL_NOT_SHOWN = 'This level has not been shown to work yet';

/**
 * Why a level of a check that is on the list cannot be written, or null when it
 * can: the level writes a property that no row of the check names, so no live
 * test of that write has put it on the list. It needs no plan and no request.
 *
 * @internal
 * @param options - The id of the check and the properties that the level writes; `allowed` is a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityLevelProblem(options: {
  check: string;
  paths: readonly (string | undefined)[];
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  const rows = listOf(options).filter((row) => row.check === options.check);
  return options.paths.every((path) => rows.some((row) => row.path === path))
    ? null
    : LEVEL_NOT_SHOWN;
}

/**
 * Why a check can have no write made for it, whatever its plan says, or null
 * when it can: it is not a check of the library (its origin, as the loaded
 * catalogue says it, is not `frodo`), it has no row on the list, or, for a call
 * that names the type of the deployment, none of its rows names that type. It
 * needs no plan and no request, so a caller asks it first. The answer is a
 * fixed text that names no check.
 *
 * @internal
 * @param options - The id of the check, its origin as the loaded catalogue says it, the type of the deployment when the call is about one, and `allowed`, a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityCheckProblem(options: {
  check: string;
  origin: SecurityOrigin | undefined;
  deployment?: SecurityDeployment;
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  const { check, origin } = options;
  const allowed = listOf(options);
  if (origin !== 'frodo')
    return 'A check of a customer layer is never written by the library';
  if (!allowed.some((row) => row.check === check))
    return 'The check is not on the list of checks that the library may write';
  return rowsFor(allowed, options).some((row) => row.check === check)
    ? null
    : NOT_SHOWN;
}

/**
 * What the library says of one level of a check: `assisted` only when the
 * library can make the change of that level, `manual` otherwise. A check file
 * says `assisted` for a level that has a script; whether the library writes what
 * the script says is for the list of writes, so it is read from there: the check
 * is one of the library with a row on the list (for the type of the deployment,
 * when it is known), its source has a writer, every write of the script is a
 * `set` of a path that a row of the check names, with the value of that row when
 * the script holds the value itself, and every condition of the level is a
 * confirmation. These are what `apply` refuses without.
 *
 * @internal
 * @param options - The check as the loaded catalogue has it, the level, the type of the deployment when it is known (every row counts when it is left out or `undefined`), and `allowed`, a list other than the list of the library, for a test that needs a second row.
 * @returns The strategy to tell.
 */
export function securityStrategyOf(options: {
  check: {
    id: string;
    origin?: SecurityOrigin;
    read: SecuritySourceName;
  };
  mitigation: SecurityMitigation;
  deployment?: SecurityDeployment;
  allowed?: readonly SecurityAllowedWrite[];
}): SecurityMitigationStrategy {
  const { check, mitigation, deployment } = options;
  const allowed = listOf(options);
  if (mitigation.strategy !== 'assisted' || !hasWriter(check.read))
    return 'manual';
  const known = deployment ? { deployment } : {};
  if (
    securityCheckProblem({
      check: check.id,
      origin: check.origin,
      allowed,
      ...known,
    })
  )
    return 'manual';
  const rows = rowsFor(
    allowed.filter((row) => row.check === check.id),
    known
  );
  const steps = securityWritingSteps(mitigation.script);
  const listed = (step: SecurityScriptStep): boolean =>
    step.op === 'set' &&
    rows.some(
      (row) =>
        row.path === step.path &&
        // a value that is a template is known only on the data of a finding
        ((typeof step.to === 'string' && step.to.includes('${')) ||
          sameValue(row.to, step.to))
    );
  return steps.length > 0 &&
    // a `foreach` writes a list, which `apply` does not write
    !mitigation.script.some((step) => step.op === 'foreach') &&
    steps.every(listed) &&
    (mitigation.preconditions ?? []).every(({ kind }) => kind === 'confirm')
    ? 'assisted'
    : 'manual';
}

/**
 * Why the writes of a plan are not on the list of writes the library may make,
 * or null when they are. Every step that changes something must be a `set` of
 * a row of the list for this check, with the value the property has now and the
 * value it is given; assertions are not writes and are left to the check. The
 * list is read by the id of a bundled check, the path and the two values, never
 * by the source, and a check of a customer layer (any `origin` but `frodo`) is
 * never written. For a call that names the type of the deployment, the rows are
 * those that name it too. The answer is a fixed text that names no check, path
 * or value.
 *
 * @internal
 * @param options - The id and origin of the check of the finding, the raw writes of its plan and the type of the deployment when the call is about one; `allowed` is a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityWritesProblem(options: {
  check: string;
  origin: SecurityOrigin | undefined;
  writes: SecurityResolvedWrite[];
  deployment?: SecurityDeployment;
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  const { check, origin, writes } = options;
  const allowed = listOf(options);
  const checkProblem = securityCheckProblem({ ...options, check, origin });
  if (checkProblem) return checkProblem;
  const rows = allowed.filter((row) => row.check === check);
  const changing = writes.filter((write) => write.writes);
  if (!changing.length) return 'There is no write to make';
  const listed = (write: SecurityResolvedWrite): boolean =>
    write.op === 'set' &&
    write.list === undefined &&
    write.index === undefined &&
    isRow(rows, write);
  if (!changing.every(listed))
    return 'A write is not on the list of writes that the library may make';
  const shown = rowsFor(rows, options);
  return changing.every((write) => isRow(shown, write)) ? null : NOT_SHOWN;
}

/**
 * Why the changes of a journal entry are not a revert that the library may
 * make, or null when they are. A journal is data that the caller hands back,
 * so that an entry is never taken for what it says: a revert writes the old
 * value back only for a change that is a row of the list of writes the library
 * may make (the check, the path, the value that the property had and the value
 * it was given), made for a check of the library and not of a customer layer.
 * An entry that a person edited, or that another program made, does not make
 * the library write what it names. For a call that names the type of the
 * deployment, a change must be a row that names it too: a change made on a
 * deployment of one type is not put back on a deployment of a type that the row
 * does not name. The answer is a fixed text that names no check, path or value.
 *
 * @internal
 * @param options - The id of the check of the entry, its origin as the loaded catalogue says it, the changes of the entry and the type of the deployment when the call is about one; `allowed` is a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityRevertProblem(options: {
  check: string;
  origin: SecurityOrigin | undefined;
  changes: { path: string; from: unknown; to: unknown }[];
  deployment?: SecurityDeployment;
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  const { check, origin, changes } = options;
  const allowed = listOf(options);
  if (origin !== 'frodo')
    return 'A check of a customer layer is never reverted by the library';
  const rows = allowed.filter((row) => row.check === check);
  if (!rows.length)
    return 'The check of this entry is not on the list of checks that the library may write';
  if (!changes.length) return 'There is no change to revert';
  if (!changes.every((change) => isRow(rows, change)))
    return 'A change of this entry is not a write that is on the list of writes that the library may make';
  const shown = rowsFor(rows, options);
  return changes.every((change) => isRow(shown, change)) ? null : NOT_SHOWN;
}
