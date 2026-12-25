import {
  getFeatures as _getFeatures,
  FeatureInterface,
} from '../../api/cloud/FeatureApi';
import { IdmFeatureActionResult } from '../../api/cloud/IdmFeatureApi';
import { State } from '../../shared/State';
import { debugMessage } from '../../utils/Console';
import { featureIdProblem } from '../../utils/FeatureIdUtils';
import { printableAnswerOf } from '../../utils/RequestOutputUtils';
import { FrodoError } from '../FrodoError';
import { InsufficientScopeError } from '../RequiredScopesOps';
import {
  assertEnvFeatureOptions,
  EnvFeatureActionOptions,
  EnvFeatureActionResult,
  FeatureFields,
  installEnvFeature,
  readEnvFeature,
  readEnvFeatures,
  readFeatureFields,
  uninstallEnvFeature,
  wrapFailure,
} from './EnvFeatureOps';
import {
  installIdmFeature,
  readIdmFeature,
  readIdmFeatures,
} from './IdmFeatureOps';

/**
 * The two frameworks that have features. `idm`: the tenant-configuration features of IDM (managed object types,
 * properties and repository indexes; an install cannot be undone). `cloud`: the features of the environment, the
 * platform side of an Advanced Identity Cloud tenant (for example `remote-mcp`; an install can be undone).
 */
export type FeatureSource = 'idm' | 'cloud';

/** The sources in the order the library lists them. */
const SOURCES: readonly FeatureSource[] = ['idm', 'cloud'];

/** One feature of one source. */
export type FeatureRow = {
  /** The id of the feature. An IDM id can hold slashes (`am/2fa/profiles`). */
  id: string;
  /** Which framework the feature belongs to. */
  source: FeatureSource;
  /**
   * The status in the platform's own words, for a cloud feature (`installed`, `uninstalled`; other words are passed
   * on as they come). `undefined` for an IDM feature: the IDM list has no status, and a caller reads `installedVersion`.
   * The library never writes a status that the platform did not send. The key is always there, so that a caller
   * who reads it never meets a value from a prototype.
   */
  status?: string;
  /** The installed version. `undefined` while the feature is not installed. */
  installedVersion?: string;
  /** The versions that can be installed. */
  availableVersions: string[];
};

/** What came of reading one source of the combined list. */
export type FeatureSourceOutcome = {
  /** The source. */
  source: FeatureSource;
  /**
   * `ok`: the source was read and its rows are in the list (an empty list is a source without features).
   * `not-applicable`: the credential of the session cannot read this source, which was found out before a request was
   * sent (it lacks the scope), so the source is neither empty nor broken. `reason` says what is missing.
   * `failed`: the request was sent and failed, or its answer was not a list of features. `error` holds the failure.
   */
  outcome: 'ok' | 'not-applicable' | 'failed';
  /** Why the source was not read: the message of the failure. Absent when `outcome` is `ok`. */
  reason?: string;
  /** The error of a source that was not read, with its causes. Absent when `outcome` is `ok`. */
  error?: FrodoError;
};

/** The combined list of the features of both sources, and what came of reading each source. */
export type FeatureList = {
  /** The rows of every source that was read: the IDM rows first, then the cloud rows, each in the order of its answer. */
  rows: FeatureRow[];
  /** One entry per source, in the order `idm`, `cloud`. */
  outcomes: FeatureSourceOutcome[];
};

/**
 * What `installFeature` and `uninstallFeature` answer: which source did it, and the result of that source. For a cloud
 * feature the `outcome` of the result is `accepted` for any HTTP 2xx answer that does not say `success` false, also when
 * its body is not an object; only the `wait` option (the `status` of the result) proves that the feature has the new
 * status. For a cloud feature `in-progress` can mean that the other action is running (the platform uses one text for
 * both); the `status` of the result shows it.
 */
export type FeatureActionResult =
  | { id: string; source: 'idm'; result: IdmFeatureActionResult }
  | { id: string; source: 'cloud'; result: EnvFeatureActionResult };

export type Feature = {
  /**
   * Read the features of both frameworks: one row per feature, `{ id, source, status, installedVersion,
   * availableVersions }`, and one outcome per source. `source` is `idm` or `cloud`. A cloud row has the platform's
   * `status`; an IDM row has none (`status` is `undefined`, and the library never fills it in). The outcome of a source is
   * `ok`, `not-applicable` (the credential cannot read it: a login that lacks the scope `fr:idc:feature:read` fails
   * before a request is sent, and the source is reported with the reason, not read and not hidden) or `failed` (with the
   * error). The other source is read in every case, so a login that cannot read the cloud features gets the IDM rows.
   * A source that was not read adds no rows: it is never an empty list, and when no source could be read at all the call
   * throws a `FrodoError` that holds each cause. Every call reads both lists again (two requests): the list is not kept
   * in the state, only `hasFeature` keeps one.
   * @experimental
   * @returns {Promise<FeatureList>} a promise that resolves to the rows and the outcome of each source
   */
  readFeatures(): Promise<FeatureList>;
  /**
   * Read one feature. With `source` the call reads that source only. Without it the feature is looked up in both
   * sources: an id that is in no readable source is an error that says which source could not be read, an id that is in
   * both sources (none is today) is an error that asks for the source, and an id that one source lists twice is an
   * error that says so.
   * @experimental
   * @param {string} featureId feature id; an IDM id can hold slashes, a cloud id is one name. An id that holds a `?`, a `#`, a `;`, a `%`, a backslash, a blank or an empty name is refused before a request is sent
   * @param {FeatureSource} source `idm` or `cloud`; needed only when the id is in both sources
   * @returns {Promise<FeatureRow>} a promise that resolves to the row
   */
  readFeature(featureId: string, source?: FeatureSource): Promise<FeatureRow>;
  /**
   * Install a feature. The call goes to the source that holds the id (`source` names it when the id is in both). An
   * IDM install cannot be undone: it is the one-way install of the IDM tenant-configuration features, and its result is
   * the result of `installIdmFeature`. A cloud install can be undone with `uninstallFeature`; its result is the one of
   * `installEnvFeature` (a 409 of the platform is the outcome `in-progress` or `already-installed`, not an error; any
   * HTTP 2xx answer that does not say `success` false is `accepted`, and only `wait` proves the new status; the
   * platform uses one 409 text while an install and while an uninstall runs, so `in-progress` can mean the other
   * action, and the `status` of the result shows it). `options` (`wait`, `timeout` and `interval` in milliseconds,
   * `signal`) are checked for every id, before any request: an option that is not valid is refused, and so is a `signal`
   * that is aborted already, for an IDM feature too (its install cannot be undone, so a caller who has given up must
   * not start it); the signal is checked again after the id was looked up and before the install is sent. Only a cloud
   * feature waits; an IDM install makes one request and returns, and once that request is sent nothing stops it. With
   * `source` the call sends no request to find the source.
   * @experimental
   * @param {string} featureId feature id; an IDM id can hold slashes, a cloud id is one name. An id that holds a `?`, a `#`, a `;`, a `%`, a backslash, a blank or an empty name is refused before a request is sent
   * @param {FeatureSource} source `idm` or `cloud`; needed only when the id is in both sources
   * @param {EnvFeatureActionOptions} options `wait`, `timeout` and `interval` (milliseconds) and `signal`, for a cloud feature
   * @returns {Promise<FeatureActionResult>} a promise that resolves to the source that did it and its result
   */
  installFeature(
    featureId: string,
    source?: FeatureSource,
    options?: EnvFeatureActionOptions
  ): Promise<FeatureActionResult>;
  /**
   * Uninstall a feature. Only a cloud feature can be uninstalled: the install of an IDM feature cannot be undone, and an
   * IDM id is refused with an error that says so, before any request that changes something. The result is the one of
   * `uninstallEnvFeature` (a 409 of the platform is the outcome `in-progress` or `already-uninstalled`, not an error;
   * any HTTP 2xx answer that does not say `success` false is `accepted`, and only `wait` proves the new status; the
   * platform uses one 409 text while an install and while an uninstall runs, so `in-progress` can mean the other
   * action, and the `status` of the result shows it).
   * @experimental
   * @param {string} featureId feature id. An id that holds a `?`, a `#`, a `;`, a `%`, a backslash, a blank or an empty name is refused before a request is sent
   * @param {FeatureSource} source `idm` or `cloud`; needed only when the id is in both sources (`idm` is always refused)
   * @param {EnvFeatureActionOptions} options `wait`, `timeout` and `interval` (milliseconds) and `signal`
   * @returns {Promise<FeatureActionResult>} a promise that resolves to the source that did it and its result
   */
  uninstallFeature(
    featureId: string,
    source?: FeatureSource,
    options?: EnvFeatureActionOptions
  ): Promise<FeatureActionResult>;
  /**
   * Check if feature is available. Unlike readFeatures, it does not fail when the list cannot be read: it answers false, because it is used to decide whether to offer a function, and a credential that may not read the list must not lose functions that it may use. The failure is written to the debug output and the list is not requested again for the same host.
   * @param {string} featureId feature id (e.g. 'service-accounts')
   * @returns {Promise<boolean>} a promise that resolves to true if the feature is available and to false otherwise (also when the list cannot be read)
   */
  hasFeature(featureId: string): Promise<boolean>;
};

export default (state: State): Feature => {
  return {
    async readFeatures(): Promise<FeatureList> {
      return readFeatures({ state });
    },

    async readFeature(
      featureId: string,
      source?: FeatureSource
    ): Promise<FeatureRow> {
      return readFeature({ featureId, source, state });
    },

    async installFeature(
      featureId: string,
      source?: FeatureSource,
      options?: EnvFeatureActionOptions
    ): Promise<FeatureActionResult> {
      return installFeature({ featureId, source, options, state });
    },

    async uninstallFeature(
      featureId: string,
      source?: FeatureSource,
      options?: EnvFeatureActionOptions
    ): Promise<FeatureActionResult> {
      return uninstallFeature({ featureId, source, options, state });
    },

    async hasFeature(featureId: string): Promise<boolean> {
      return hasFeature({ featureId, state });
    },
  };
};

/**
 * Whether an error was caused by the local check of the scopes (`InsufficientScopeError`), which is raised before a
 * request is sent. Looks through `originalErrors`, bounded in depth and in the number of errors it visits.
 * @param {unknown} error the error to inspect
 * @returns {InsufficientScopeError | undefined} the error of the check, or undefined when it is not in the chain
 */
function insufficientScopeIn(
  error: unknown
): InsufficientScopeError | undefined {
  const seen = new Set<unknown>();
  const walk = (
    current: unknown,
    depth: number
  ): InsufficientScopeError | undefined => {
    if (depth > 8 || seen.has(current) || seen.size > 64) return undefined;
    seen.add(current);
    try {
      if (current instanceof InsufficientScopeError) return current;
      if (typeof current !== 'object' || current === null) return undefined;
      const causes = Object.getOwnPropertyDescriptor(current, 'originalErrors')
        ?.value as unknown;
      if (!Array.isArray(causes)) return undefined;
      for (const cause of causes) {
        const found = walk(cause, depth + 1);
        if (found) return found;
      }
    } catch {
      return undefined;
    }
    return undefined;
  };
  return walk(error, 0);
}

function reasonOf(error: FrodoError): string {
  return error.httpStatus
    ? `${error.message} (HTTP ${error.httpStatus})`
    : error.message;
}

/**
 * The row of an IDM entry: no status, ever. Every key of a row is an own key (an absent field has the value undefined), so
 * that reading `row.status` never reaches a prototype.
 */
function idmRowOf(fields: FeatureFields): FeatureRow {
  return {
    id: fields.id,
    source: 'idm',
    status: undefined,
    installedVersion: fields.installedVersion,
    availableVersions: fields.availableVersions,
  };
}

/** The row of a cloud entry. Every key is an own key, see `idmRowOf`. */
function cloudRowOf(fields: FeatureFields): FeatureRow {
  return {
    id: fields.id,
    source: 'cloud',
    status: fields.status,
    installedVersion: fields.installedVersion,
    availableVersions: fields.availableVersions,
  };
}

/**
 * The rows of the list that the IDM source answered. A value that is not a list of entries (an answer without a
 * `result`) is a failure of the source, never an empty list.
 * @param {unknown} list what `readIdmFeatures` returned
 * @returns {FeatureRow[]} the rows
 */
function idmRowsOf(list: unknown): FeatureRow[] {
  if (!Array.isArray(list)) {
    throw new Error('the answer of the IDM source is not a list of features');
  }
  const rows: FeatureRow[] = [];
  for (let index = 0; index < list.length; index++) {
    const entry = Object.getOwnPropertyDescriptor(list, String(index));
    if (!entry || !('value' in entry)) {
      throw new Error('the list of the IDM source has a hole');
    }
    rows.push(idmRowOf(readFeatureFields(entry.value)));
  }
  return rows;
}

async function readSource(
  source: FeatureSource,
  state: State
): Promise<{ rows: FeatureRow[]; outcome: FeatureSourceOutcome }> {
  try {
    const rows =
      source === 'idm'
        ? idmRowsOf(await readIdmFeatures({ state }))
        : (await readEnvFeatures({ state })).map((feature) =>
            cloudRowOf(readFeatureFields(feature))
          );
    return { rows, outcome: { source, outcome: 'ok' } };
  } catch (error) {
    const wrapped =
      error instanceof FrodoError
        ? error
        : wrapFailure(`Error reading ${source} features`, error);
    const scope = insufficientScopeIn(wrapped);
    return {
      rows: [],
      outcome: scope
        ? {
            source,
            outcome: 'not-applicable',
            reason: scope.message,
            error: wrapped,
          }
        : {
            source,
            outcome: 'failed',
            reason: reasonOf(wrapped),
            error: wrapped,
          },
    };
  }
}

/**
 * Read both sources. A source that cannot be read is an outcome of the list; when none could be read the call throws.
 * @param {State} state library state
 * @returns {Promise<FeatureList>} the rows and the outcomes
 */
async function readBothSources(state: State): Promise<FeatureList> {
  const rows: FeatureRow[] = [];
  const outcomes: FeatureSourceOutcome[] = [];
  for (const source of SOURCES) {
    const read = await readSource(source, state);
    // a loop, never `push(...rows)`: a list of a hundred thousand entries would exceed the arguments of one call
    for (const row of read.rows) rows.push(row);
    outcomes.push(read.outcome);
  }
  if (outcomes.every((outcome) => outcome.outcome !== 'ok')) {
    const errors = outcomes.map((outcome) => outcome.error as FrodoError);
    throw new FrodoError(
      'Error reading the features: no source could be read',
      errors,
      errors.every((error) => insufficientScopeIn(error))
        ? 'INSUFFICIENT_SCOPE'
        : undefined
    );
  }
  return { rows, outcomes };
}

/**
 * Read the features of both frameworks. See {@link Feature.readFeatures}.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {Promise<FeatureList>} a promise that resolves to the rows and the outcome of each source
 */
export async function readFeatures({
  state,
}: {
  state: State;
}): Promise<FeatureList> {
  return readBothSources(state);
}

/**
 * Check a source that a caller gave. Only the two words are accepted, compared as texts: `undefined` is "not given",
 * everything else is refused (a name that an object inherits is not a source).
 * @param {unknown} source what the caller gave
 * @returns {FeatureSource | undefined} the source, or undefined when none was given
 */
function sourceOf(source: unknown): FeatureSource | undefined {
  if (source === undefined) return undefined;
  if (source === 'idm' || source === 'cloud') return source;
  throw new FrodoError('The source of a feature is idm or cloud');
}

/** Refuse an id that the source cannot take, before anything is sent. */
function assertId(
  source: FeatureSource,
  doing: string,
  featureId: unknown
): void {
  const problem = featureIdProblem(
    featureId,
    source === 'cloud' ? 1 : Number.POSITIVE_INFINITY
  );
  if (problem) {
    throw new FrodoError(`Error ${doing} a feature: ${problem}`);
  }
}

/**
 * Find the source of an id by reading both lists: the one source that holds it. An id that no readable source holds, or
 * that both hold, is an error that says so.
 * @param {object} params parameters object
 * @param {string} params.doing what the call does, for the message
 * @param {string} params.featureId the id
 * @param {State} params.state library state
 * @returns {Promise<FeatureRow>} the row of the feature
 */
async function findRow({
  doing,
  featureId,
  state,
}: {
  doing: string;
  featureId: string;
  state: State;
}): Promise<FeatureRow> {
  assertId('idm', doing, featureId);
  const { rows, outcomes } = await readBothSources(state);
  const matches = rows.filter((row) => row.id === featureId);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const holders = SOURCES.filter((source) =>
      matches.some((row) => row.source === source)
    );
    if (holders.length === 1) {
      throw new FrodoError(
        `Error ${doing} feature ${featureId}: the ${holders[0]} source lists the id more than once`
      );
    }
    throw new FrodoError(
      `Error ${doing} feature ${featureId}: the id is in both sources, name the source`
    );
  }
  const unread = outcomes
    .filter((outcome) => outcome.outcome !== 'ok')
    .map((outcome) => `${outcome.source}: ${outcome.outcome}`);
  throw new FrodoError(
    `Error ${doing} feature ${featureId}: no source lists it${
      unread.length ? ` (not read: ${unread.join(', ')})` : ''
    }`
  );
}

/**
 * Read one feature. See {@link Feature.readFeature}.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id
 * @param {FeatureSource} params.source `idm` or `cloud`
 * @param {State} params.state library state
 * @returns {Promise<FeatureRow>} a promise that resolves to the row
 */
export async function readFeature({
  featureId,
  source,
  state,
}: {
  featureId: string;
  source?: FeatureSource;
  state: State;
}): Promise<FeatureRow> {
  const chosen = sourceOf(source);
  if (!chosen) return findRow({ doing: 'reading', featureId, state });
  assertId(chosen, 'reading', featureId);
  if (chosen === 'idm') {
    const entry = await readIdmFeature({ featureId, state });
    try {
      return idmRowOf(readFeatureFields(entry));
    } catch (error) {
      throw wrapFailure(
        `Error reading IDM feature ${featureId}: the answer is not a feature`,
        error
      );
    }
  }
  return cloudRowOf(
    readFeatureFields(await readEnvFeature({ featureId, state }))
  );
}

/**
 * Install a feature. See {@link Feature.installFeature}.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id
 * @param {FeatureSource} params.source `idm` or `cloud`
 * @param {EnvFeatureActionOptions} params.options `wait`, `timeout` and `interval`, for a cloud feature
 * @param {State} params.state library state
 * @returns {Promise<FeatureActionResult>} a promise that resolves to the source that did it and its result
 */
export async function installFeature({
  featureId,
  source,
  options,
  state,
}: {
  featureId: string;
  source?: FeatureSource;
  options?: EnvFeatureActionOptions;
  state: State;
}): Promise<FeatureActionResult> {
  const named = sourceOf(source);
  // the id is checked before it is written into a message: by the rules of its source, or, when it is not named, by the
  // widest rules (an IDM id)
  const checked = named ?? 'idm';
  assertId(checked, 'installing', featureId);
  // the options are checked before any request, for an IDM feature too: its install cannot be undone
  assertEnvFeatureOptions('install', `feature ${featureId}`, options);
  const chosen =
    named ?? (await findRow({ doing: 'installing', featureId, state })).source;
  // an id that was routed to the cloud source follows the rules of that source (one name)
  if (chosen !== checked) assertId(chosen, 'installing', featureId);
  // the caller may have given up while the id was looked up (the reads are not a change)
  assertEnvFeatureOptions('install', `feature ${featureId}`, options);
  if (chosen === 'idm') {
    return {
      id: featureId,
      source: 'idm',
      result: await installIdmFeature({ featureId, state }),
    };
  }
  return {
    id: featureId,
    source: 'cloud',
    result: await installEnvFeature({ featureId, options, state }),
  };
}

/**
 * Uninstall a feature. See {@link Feature.uninstallFeature}.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id
 * @param {FeatureSource} params.source `idm` or `cloud`
 * @param {EnvFeatureActionOptions} params.options `wait`, `timeout` and `interval`
 * @param {State} params.state library state
 * @returns {Promise<FeatureActionResult>} a promise that resolves to the source that did it and its result
 */
export async function uninstallFeature({
  featureId,
  source,
  options,
  state,
}: {
  featureId: string;
  source?: FeatureSource;
  options?: EnvFeatureActionOptions;
  state: State;
}): Promise<FeatureActionResult> {
  const named = sourceOf(source);
  const checked = named ?? 'idm';
  assertId(checked, 'uninstalling', featureId);
  assertEnvFeatureOptions('uninstall', `feature ${featureId}`, options);
  const chosen =
    named ??
    (await findRow({ doing: 'uninstalling', featureId, state })).source;
  if (chosen !== checked) assertId(chosen, 'uninstalling', featureId);
  assertEnvFeatureOptions('uninstall', `feature ${featureId}`, options);
  if (chosen === 'idm') {
    throw new FrodoError(
      `Error uninstalling feature ${featureId}: it is an IDM feature, and the install of an IDM feature cannot be undone (removing one means contacting support and rolling back the tenant)`
    );
  }
  return {
    id: featureId,
    source: 'cloud',
    result: await uninstallEnvFeature({ featureId, options, state }),
  };
}

/**
 * The hosts for which the feature list could not be read, per state: `hasFeature` asks once and then answers false
 * without asking again.
 */
const unreadable = new WeakMap<State, string>();

/**
 * Read the list that `hasFeature` decides on, from the route that the library has always used for it, and keep it in
 * the state. Throws a FrodoError when the list cannot be read (for example HTTP 403 for a credential without the scope
 * fr:idc:feature:*); a failed read is not remembered as an empty list.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {Promise<FeatureInterface[]>} a promise that resolves to an array of feature objects
 */
async function readFeatureList({
  state,
}: {
  state: State;
}): Promise<FeatureInterface[]> {
  if (typeof state.getFeatures() !== 'undefined') return state.getFeatures();
  try {
    const { result } = await _getFeatures({ state });
    state.setFeatures(JSON.parse(JSON.stringify(result)));
  } catch (error) {
    throw new FrodoError(`Error reading the features`, error);
  }
  return state.getFeatures();
}

/**
 * Check if feature is available. Never throws for an unreadable list: it answers false (the list is optional
 * information for deciding whether to offer a function), says why in the debug output and does not ask again for the
 * same host.
 * @param {string} featureId feature id (e.g. 'service-accounts')
 * @returns {Promise<boolean>} a promise that resolves to true if the feature is available and to false otherwise
 */
export async function hasFeature({
  featureId,
  state,
}: {
  featureId: string;
  state: State;
}): Promise<boolean> {
  if (
    typeof state.getFeatures() === 'undefined' &&
    unreadable.get(state) !== state.getHost()
  ) {
    try {
      await readFeatureList({ state });
    } catch (error) {
      const cause = (error as FrodoError).originalErrors?.[0] as
        | {
            message?: string;
            response?: { status?: number; data?: unknown };
          }
        | undefined;
      debugMessage({
        message: `FeatureOps.hasFeature: could not read the feature list, assuming none: ${cause?.message ?? (error as Error).message}${
          cause?.response?.status ? ` (HTTP ${cause.response.status})` : ''
        }${cause?.response?.data ? ` ${JSON.stringify(printableAnswerOf(cause))}` : ''}`,
        state,
      });
      unreadable.set(state, state.getHost());
    }
  }
  const features = state.getFeatures() ?? [];
  return features.map((feature) => feature._id).includes(featureId);
}
