import {
  getEnvFeatures as _getEnvFeatures,
  installEnvFeature as _installEnvFeature,
  uninstallEnvFeature as _uninstallEnvFeature,
  EnvFeatureActionResponse,
  EnvFeatureInterface,
} from '../../api/cloud/EnvFeatureApi';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { debugMessage } from '../../utils/Console';
import { featureIdProblem } from '../../utils/FeatureIdUtils';
import { scopeSatisfies } from '../AccessProfileOps';
import { getSaBearerTokenForScope } from '../AuthenticateOps';
import { FrodoError } from '../FrodoError';

/** The words that the platform uses for a feature that is installed and for one that is not. */
export const ENV_FEATURE_STATUS_INSTALLED = 'installed';
export const ENV_FEATURE_STATUS_UNINSTALLED = 'uninstalled';

/** How long `wait` polls by default, in milliseconds: 20 minutes, as the wait of the repair of an IDM feature. */
export const DEFAULT_WAIT_TIMEOUT = 1_200_000;
/** How often `wait` reads the status by default, in milliseconds. */
export const DEFAULT_WAIT_INTERVAL = 5_000;
/**
 * The largest `timeout` or `interval` that a call takes, in milliseconds: the largest time that a timer of the runtime
 * holds (a longer time makes the runtime fire the timer after one millisecond, so a wait would poll the tenant in a
 * tight loop).
 */
export const MAX_WAIT_MILLISECONDS = 2_147_483_647;

/**
 * The clock of a wait; a test replaces it. `sleep` resolves after the given time, or at once when the signal is aborted
 * (it then clears its timer and leaves no listener on the signal).
 */
export type EnvFeatureClock = {
  now(): number;
  sleep(milliseconds: number, signal?: AbortSignal): Promise<void>;
};

/** The clock that a call uses unless a test gives another one. */
export const realEnvFeatureClock: EnvFeatureClock = {
  now: () => Date.now(),
  sleep: (milliseconds, signal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, milliseconds);
      signal?.addEventListener('abort', done, { once: true });
    }),
};

/** What `installEnvFeature` and `uninstallEnvFeature` take besides the id. */
export type EnvFeatureActionOptions = {
  /**
   * Poll the status of the feature until it has the status that the action leads to (`installed` after an install,
   * `uninstalled` after an uninstall), or until `timeout` is over, or until `signal` is aborted. Default false: the
   * call returns after the platform answered.
   */
  wait?: boolean;
  /**
   * With `wait`, the longest time to poll, in milliseconds (default 1,200,000, 20 minutes). 0 reads the status once.
   * A finite number from 0 to 2,147,483,647: anything else is refused before a request is sent.
   */
  timeout?: number;
  /**
   * With `wait`, the time between two reads of the status, in milliseconds (default 5,000). A finite number above 0
   * and up to 2,147,483,647. The last sleep is cut to the time that is left, so a wait never overshoots its timeout by
   * a whole interval.
   */
  interval?: number;
  /**
   * With `wait`, an `AbortSignal` that ends the wait: the call returns at once with `aborted` true in the result
   * (`timedOut` false), and the status that was read last. A signal that is aborted before the call starts is refused
   * before a request is sent, so no install is started that the caller has already given up on. The signal does not
   * stop the request of the action itself; it is read before the action and between the reads of the status. A value
   * that is not an `AbortSignal` of this runtime (a plain object, an object that only borrows its prototype) is refused.
   */
  signal?: AbortSignal;
};

/**
 * What came of an install or an uninstall of a feature of the environment.
 * - `accepted`: the platform answered with a success status (HTTP 2xx) and did not say `success` false. The library
 *   does not look for more: an answer whose body is not an object (an HTML page, a list, an empty body) is `accepted`
 *   too, because the status says that the platform took the request. Only `wait` (the status of the feature) proves
 *   that the feature has the new status.
 * - `in-progress`: the platform answered 409 because an install or an uninstall of the feature is running; nothing was changed by this call. The platform uses the same text while an install and while an uninstall runs, so the action that is running may not be the one that was asked for: with `wait` the status polled is the one that this call leads to, and a different action that is running ends the wait with `timedOut`. The `status` of the result shows what the feature is doing.
 * - `already-installed`: the platform answered 409 to an install because the feature is installed already.
 * - `already-uninstalled`: the platform answered 409 to an uninstall because the feature is not installed.
 */
export type EnvFeatureActionOutcome =
  'accepted' | 'in-progress' | 'already-installed' | 'already-uninstalled';

/** The result of an install or an uninstall of a feature of the environment. */
export type EnvFeatureActionResult = {
  /** The id of the feature. */
  featureId: string;
  /** The action that was asked for. */
  action: 'install' | 'uninstall';
  /** What came of it. */
  outcome: EnvFeatureActionOutcome;
  /** The message of the platform, unchanged (for example `feature installed`, or the text of the 409 answer); empty when the body held none. */
  message: string;
  /** With `wait`: the last status that was read (the platform's word, absent when the feature was not listed or was not read). */
  status?: string;
  /** With `wait`: true when the status that the action leads to was not reached before the timeout. */
  timedOut?: boolean;
  /** With `wait` and `signal`: true when the signal was aborted before the status was reached; `timedOut` is then false. */
  aborted?: boolean;
};

/**
 * Features of the environment (`GET /environment/feature`, `POST /environment/feature/{id}?_action=install|uninstall`),
 * the platform side of an Advanced Identity Cloud tenant, for example the remote MCP server (`remote-mcp`).
 *
 * @remarks
 * This is a different resource from the IDM tenant-configuration features (`frodo.cloud.idmFeature`): the two lists have
 * no id in common, and an IDM install cannot be undone while an environment feature can be uninstalled. Reading needs the
 * scope `fr:idc:feature:read` and installing and uninstalling need `fr:idc:feature:*`; only a service account can carry
 * them. `frodo.cloud.feature` lists and installs the features of both frameworks through one facade.
 *
 * Experimental: the shape of the results may change before the first stable release.
 */
export type EnvFeature = {
  /**
   * Read all features of the environment and their status. A refused or failed read throws a `FrodoError` (a credential
   * without the scope `fr:idc:feature:read` fails before a request is sent, with the code `INSUFFICIENT_SCOPE`; a
   * session of a service account whose token lacks it first asks once for a token with that scope alone, for an account
   * that was granted the read scope only): an
   * empty list means that the environment has no features. Each entry holds only what the platform sent as its own
   * fields: `_id`, `availableVersions`, `status` and, when installed, `installedVersion`.
   * @experimental
   * @returns {Promise<EnvFeatureInterface[]>} a promise that resolves to an array of feature objects
   */
  readEnvFeatures(): Promise<EnvFeatureInterface[]>;
  /**
   * Read one feature of the environment and its status. The platform has no read of a single feature, so this reads the
   * list and picks the entry: a feature that is not listed is an error, not an empty answer.
   * @experimental
   * @param {string} featureId feature id, one name, for example `remote-mcp`
   * @returns {Promise<EnvFeatureInterface>} a promise that resolves to the feature object
   */
  readEnvFeature(featureId: string): Promise<EnvFeatureInterface>;
  /**
   * Install a feature of the environment (for example `remote-mcp`), which can start workloads in the tenant. The
   * platform answers 409 when an install or an uninstall of the feature is running or when the feature is installed
   * already; this is a result (`in-progress`, `already-installed`), not an error. A 409 whose text is not one of the
   * documented ones, and every other failure, throws a `FrodoError`. Any HTTP 2xx answer that does not say `success`
   * false is `accepted`, also when its body is not an object: only `wait` proves that the feature is `installed`. The
   * platform uses the same 409 text while an install and while an uninstall runs, so `in-progress` can mean the other
   * action: the `status` of the result shows it. The id is one name: an id that holds a slash, a `?`, a `#`, a `;`, a
   * `%` or a blank is refused before a request is sent. With `wait` the status is polled until the feature is
   * `installed`, the timeout is over (`timedOut`) or the signal is aborted (`aborted`); none of the three is an error.
   * @experimental
   * @param {string} featureId feature id, one name, for example `remote-mcp`
   * @param {EnvFeatureActionOptions} options `wait`, `timeout` and `interval` (milliseconds), `signal`
   * @returns {Promise<EnvFeatureActionResult>} a promise that resolves to what came of the install
   */
  installEnvFeature(
    featureId: string,
    options?: EnvFeatureActionOptions
  ): Promise<EnvFeatureActionResult>;
  /**
   * Uninstall a feature of the environment (for example `remote-mcp`). The platform answers 409 when an install or an
   * uninstall of the feature is running or when the feature is not installed; this is a result (`in-progress`,
   * `already-uninstalled`), not an error. A 409 whose text is not one of the documented ones, and every other failure,
   * throws a `FrodoError`. Any HTTP 2xx answer that does not say `success` false is `accepted`, also when its body is
   * not an object: only `wait` proves that the feature is `uninstalled`. The platform uses the same 409 text while an
   * install and while an uninstall runs, so `in-progress` can mean the other action: the `status` of the result shows
   * it. The id is one name: an id that holds a slash, a `?`, a `#`, a `;`, a `%` or a blank is refused before a request
   * is sent. With `wait` the status is polled until the feature is `uninstalled`, the timeout is over (`timedOut`) or
   * the signal is aborted (`aborted`); none of the three is an error.
   * @experimental
   * @param {string} featureId feature id, one name, for example `remote-mcp`
   * @param {EnvFeatureActionOptions} options `wait`, `timeout` and `interval` (milliseconds), `signal`
   * @returns {Promise<EnvFeatureActionResult>} a promise that resolves to what came of the uninstall
   */
  uninstallEnvFeature(
    featureId: string,
    options?: EnvFeatureActionOptions
  ): Promise<EnvFeatureActionResult>;
};

export default (state: State): EnvFeature => {
  return {
    async readEnvFeatures(): Promise<EnvFeatureInterface[]> {
      return readEnvFeatures({ state });
    },
    async readEnvFeature(featureId: string): Promise<EnvFeatureInterface> {
      return readEnvFeature({ featureId, state });
    },
    async installEnvFeature(
      featureId: string,
      options?: EnvFeatureActionOptions
    ): Promise<EnvFeatureActionResult> {
      return installEnvFeature({ featureId, options, state });
    },
    async uninstallEnvFeature(
      featureId: string,
      options?: EnvFeatureActionOptions
    ): Promise<EnvFeatureActionResult> {
      return uninstallEnvFeature({ featureId, options, state });
    },
  };
};

/** The value of an own data field, or undefined: a field that only a prototype holds or that is a getter is not read. */
const ownValue = (object: object, key: string): unknown => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
};

/**
 * Wrap a failure without trusting it: a thrown value that cannot be read (a revoked Proxy) is left out of the chain
 * instead of failing the wrapping itself.
 * @param {string} message the message of the new error
 * @param {unknown} cause what was thrown
 * @returns {FrodoError} the error
 */
export function wrapFailure(message: string, cause: unknown): FrodoError {
  try {
    return new FrodoError(message, cause as Error);
  } catch {
    return new FrodoError(message);
  }
}

/** The fields of one entry of a feature list, read as the entry's own fields. */
export type FeatureFields = {
  id: string;
  availableVersions: string[];
  status?: string;
  installedVersion?: string;
};

/**
 * Read the fields of one entry of a feature list: only what the entry holds itself, with the right types, and nothing
 * from a prototype (a polluted `Object.prototype` does not give an entry a status), a getter is not run, a hole of
 * `availableVersions` is not a version. An entry that has no text as its own `_id`, or whose own `availableVersions` is
 * not a list, is a list that cannot be read, not an entry to skip. `installedVersion` is present only when it is a text:
 * `null` (the IDM list's word for "not installed") and an absent field both leave it out.
 * @param {unknown} entry an entry of the list that a platform answered
 * @returns {FeatureFields} the fields
 */
export function readFeatureFields(entry: unknown): FeatureFields {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    throw new Error('an entry is not an object');
  }
  const own = (name: string): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(entry, name);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  };
  const id = own('_id');
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('an entry has no text as its own _id');
  }
  const versions = Object.getOwnPropertyDescriptor(entry, 'availableVersions')
    ? own('availableVersions')
    : [];
  if (!Array.isArray(versions)) {
    throw new Error('the availableVersions of an entry is not a list');
  }
  const available: string[] = [];
  for (let index = 0; index < versions.length; index++) {
    // a hole or a getter is not a version, and neither is a value that is not text
    const descriptor = Object.getOwnPropertyDescriptor(versions, String(index));
    if (descriptor && typeof descriptor.value === 'string') {
      available.push(descriptor.value);
    }
  }
  // every key is an own key, so that reading a field that the entry lacks never reaches a prototype
  const fields: FeatureFields = {
    id,
    availableVersions: available,
    status: undefined,
    installedVersion: undefined,
  };
  const status = own('status');
  if (typeof status === 'string') fields.status = status;
  const installed = own('installedVersion');
  if (typeof installed === 'string') fields.installedVersion = installed;
  return fields;
}

/**
 * Turn one entry of the list of the environment into the object that the library returns.
 * @param {unknown} entry an entry of the `result` of the answer
 * @returns {EnvFeatureInterface} the feature
 */
function featureOf(entry: unknown): EnvFeatureInterface {
  const fields = readFeatureFields(entry);
  const feature: EnvFeatureInterface = {
    _id: fields.id,
    availableVersions: fields.availableVersions,
  };
  if (fields.status !== undefined) feature.status = fields.status;
  if (fields.installedVersion !== undefined) {
    feature.installedVersion = fields.installedVersion;
  }
  return feature;
}

/**
 * Read the list of an answer: the own `result` of the body, a list. An answer that is not that (an empty text, a login
 * page, an object where a list is meant) is not turned into an empty list.
 * @param {unknown} body the body of the answer
 * @returns {EnvFeatureInterface[]} the features
 */
function featuresOf(body: unknown): EnvFeatureInterface[] {
  if (typeof body !== 'object' || body === null) {
    throw new Error('the answer is not an object');
  }
  const descriptor = Object.getOwnPropertyDescriptor(body, 'result');
  if (!descriptor || !('value' in descriptor)) {
    throw new Error('the answer has no result');
  }
  const result = descriptor.value;
  if (!Array.isArray(result)) {
    throw new Error('the result of the answer is not a list');
  }
  const features: EnvFeatureInterface[] = [];
  for (let index = 0; index < result.length; index++) {
    const entry = Object.getOwnPropertyDescriptor(result, String(index));
    if (!entry || !('value' in entry)) {
      throw new Error('the result of the answer has a hole');
    }
    features.push(featureOf(entry.value));
  }
  return features;
}

/**
 * The token that reads the features of the environment when the token of the session cannot: a session of a service
 * account whose token has neither the read scope nor the full scope of the features API asks for a token with the read
 * scope alone, because the account may have been granted that one only. Every other session, and every session whose
 * token can read, gets `undefined`, and no request is made.
 * @param {State} state library state
 * @returns {Promise<string | undefined>} the token, or undefined when the token of the session is the one to use
 */
async function featureReadToken(state: State): Promise<string | undefined> {
  const scope = Constants.AVAILABLE_SCOPES.FeatureReadScope;
  try {
    const granted = state.getBearerTokenMeta()?.scope;
    if (
      state.getActiveCredentialSource() !== 'svcacct' ||
      !granted ||
      granted.split(' ').some((one) => scopeSatisfies(one, scope))
    ) {
      return undefined;
    }
    return await getSaBearerTokenForScope({ scope, state });
  } catch {
    // a session that cannot be told apart reads with its own token, and the
    // pre-flight check of the read says what that token lacks
    return undefined;
  }
}

/**
 * Read all features of the environment and their status.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {Promise<EnvFeatureInterface[]>} a promise that resolves to an array of feature objects
 */
export async function readEnvFeatures({
  state,
}: {
  state: State;
}): Promise<EnvFeatureInterface[]> {
  let answer: unknown;
  try {
    answer = await _getEnvFeatures({
      accessToken: await featureReadToken(state),
      state,
    });
  } catch (error) {
    throw wrapFailure('Error reading environment features', error);
  }
  try {
    return featuresOf(answer);
  } catch (error) {
    throw wrapFailure(
      'Error reading environment features: the answer of the platform is not a list of features',
      error
    );
  }
}

/**
 * Read one feature of the environment and its status.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id, one name
 * @param {State} params.state library state
 * @returns {Promise<EnvFeatureInterface>} a promise that resolves to the feature object
 */
export async function readEnvFeature({
  featureId,
  state,
}: {
  featureId: string;
  state: State;
}): Promise<EnvFeatureInterface> {
  assertEnvFeatureId('reading', featureId);
  const features = await readEnvFeatures({ state });
  const found = features.find((feature) => feature._id === featureId);
  if (!found) {
    throw new FrodoError(
      `Error reading environment feature ${featureId}: the environment does not list it`
    );
  }
  return found;
}

/**
 * Refuse an id that is not one name before anything is sent.
 * @param {string} doing what the call does, for the message
 * @param {unknown} featureId what the caller gave as the id
 */
function assertEnvFeatureId(doing: string, featureId: unknown): void {
  const problem = featureIdProblem(featureId, 1);
  if (problem) {
    throw new FrodoError(`Error ${doing} an environment feature: ${problem}`);
  }
}

type WaitSettings = {
  wait: boolean;
  timeout: number;
  interval: number;
  signal: AbortSignal | undefined;
};

const OPTIONS_MESSAGE =
  'Error with the options of the call: wait must be true or false, timeout a number of milliseconds from 0 to 2147483647, interval a number of milliseconds above 0 and up to 2147483647, and signal an AbortSignal';

/**
 * Read the options of a call: own fields only, never a getter and never a prototype (a field that only a prototype
 * holds is not an option), and a value of the wrong type is refused. A `timeout` or an `interval` that is not a finite
 * number, or that is above what a timer holds, is refused: a wait has an end.
 * @param {unknown} options what the caller gave
 * @returns {WaitSettings} the settings with their defaults
 */
function waitSettingsOf(options: unknown): WaitSettings {
  // every key is an own property, so that a polluted Object.prototype is never read through an absent key
  const settings: WaitSettings = {
    wait: false,
    timeout: DEFAULT_WAIT_TIMEOUT,
    interval: DEFAULT_WAIT_INTERVAL,
    signal: undefined,
  };
  if (options === undefined) return settings;
  try {
    if (
      typeof options !== 'object' ||
      options === null ||
      Array.isArray(options)
    ) {
      throw new Error('not an object');
    }
    const own = (name: string): unknown => {
      const descriptor = Object.getOwnPropertyDescriptor(options, name);
      return descriptor && 'value' in descriptor ? descriptor.value : undefined;
    };
    const wait = own('wait');
    const timeout = own('timeout');
    const interval = own('interval');
    const signal = own('signal');
    if (wait !== undefined) {
      if (typeof wait !== 'boolean') throw new Error('wait');
      settings.wait = wait;
    }
    if (timeout !== undefined) {
      if (
        typeof timeout !== 'number' ||
        !Number.isFinite(timeout) ||
        timeout < 0 ||
        timeout > MAX_WAIT_MILLISECONDS
      ) {
        throw new Error('timeout');
      }
      settings.timeout = timeout;
    }
    if (interval !== undefined) {
      if (
        typeof interval !== 'number' ||
        !Number.isFinite(interval) ||
        interval <= 0 ||
        interval > MAX_WAIT_MILLISECONDS
      ) {
        throw new Error('interval');
      }
      settings.interval = interval;
    }
    if (signal !== undefined) {
      // `instanceof` alone lets `Object.create(AbortSignal.prototype)` through, which throws when it is read: a value that
      // is not a signal of this runtime is an option that is refused, never an error of the language
      if (
        !(signal instanceof AbortSignal) ||
        typeof signal.aborted !== 'boolean'
      ) {
        throw new Error('signal');
      }
      settings.signal = signal;
    }
  } catch {
    throw new FrodoError(OPTIONS_MESSAGE);
  }
  return settings;
}

/**
 * Whether an error is the answer 409 of the platform, and what its body says.
 * @param {unknown} error what the api layer threw
 * @returns {{ message: string } | undefined} the message of the body when the answer is a 409, else undefined
 */
function conflictOf(error: unknown): { message: string } | undefined {
  try {
    if (typeof error !== 'object' || error === null) return undefined;
    const response = ownValue(error, 'response');
    if (typeof response !== 'object' || response === null) return undefined;
    if (ownValue(response, 'status') !== 409) return undefined;
    const data = ownValue(response, 'data');
    const message =
      typeof data === 'object' && data !== null
        ? ownValue(data, 'message')
        : undefined;
    return { message: typeof message === 'string' ? message : '' };
  } catch {
    return undefined;
  }
}

/** The texts of the answer 409 that the platform documents, compared whole. */
const CONFLICT_TEXT_IN_PROGRESS = 'operation not allowed at this time';
const CONFLICT_TEXT_ALREADY_INSTALLED = 'feature is already installed';
const CONFLICT_TEXT_ALREADY_UNINSTALLED = 'feature is already uninstalled';

/**
 * The outcome that a 409 of the platform stands for, from the documented texts of the answer: "operation not allowed at
 * this time" while an install or an uninstall runs, "feature is already installed" for an install of an installed
 * feature and "feature is already uninstalled" for an uninstall of a feature that is not installed. The whole text is
 * compared (without case, blanks around it and one full stop at its end): a text that holds more or other words, or that
 * negates the documented one ("feature is not already installed"), is none of these and is not guessed at, and neither
 * is a text that does not fit the action.
 * @param {'install' | 'uninstall'} action the action that was asked for
 * @param {string} message the message of the body of the answer
 * @returns {EnvFeatureActionOutcome | undefined} the outcome, or undefined when the text is not a documented one
 */
function outcomeOfConflict(
  action: 'install' | 'uninstall',
  message: string
): EnvFeatureActionOutcome | undefined {
  const text = message.trim().toLowerCase().replace(/\.$/, '');
  if (text === CONFLICT_TEXT_IN_PROGRESS) return 'in-progress';
  if (action === 'install' && text === CONFLICT_TEXT_ALREADY_INSTALLED) {
    return 'already-installed';
  }
  if (action === 'uninstall' && text === CONFLICT_TEXT_ALREADY_UNINSTALLED) {
    return 'already-uninstalled';
  }
  return undefined;
}

/**
 * Refuse a call whose signal is aborted already: the change that the caller gave up on is not begun.
 * @param {'install' | 'uninstall'} action the action that was asked for
 * @param {string} subject what the action is for, as the message names it (for example `environment feature remote-mcp`)
 * @param {WaitSettings} settings the settings of the call
 */
function assertNotAborted(
  action: 'install' | 'uninstall',
  subject: string,
  settings: WaitSettings
): void {
  if (settings.signal?.aborted) {
    const doing = action === 'install' ? 'installing' : 'uninstalling';
    throw new FrodoError(
      `Error ${doing} ${subject}: the signal was aborted before the ${action} was sent, so nothing was changed`
    );
  }
}

/**
 * Check the options of an install or an uninstall without sending anything: an option that is not valid, and a signal that
 * is aborted already, are refused as the actions of this module refuse them. The facade calls it for an IDM feature too,
 * whose install makes one request that cannot be undone and that no option changes, so that a caller who gave up (the
 * signal) or who passed what is no option is told before anything is changed.
 * @param {'install' | 'uninstall'} action the action that is asked for
 * @param {string} subject what the action is for, as the message names it (for example `feature groups`)
 * @param {unknown} options what the caller gave
 */
export function assertEnvFeatureOptions(
  action: 'install' | 'uninstall',
  subject: string,
  options: unknown
): void {
  assertNotAborted(action, subject, waitSettingsOf(options));
}

/**
 * Read the status of a feature until it is the one the action leads to, for at most `timeout` milliseconds, or until the
 * signal is aborted. The last sleep is cut to the time that is left.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id
 * @param {string} params.target the status to wait for
 * @param {WaitSettings} params.settings the time limit, the time between two reads and the signal
 * @param {EnvFeatureClock} params.clock the clock
 * @param {State} params.state library state
 * @returns {Promise<{ status?: string; timedOut: boolean; aborted: boolean }>} the last status that was read, whether the time was over and whether the signal ended the wait
 */
async function waitForStatus({
  featureId,
  target,
  settings,
  clock,
  state,
}: {
  featureId: string;
  target: string;
  settings: WaitSettings;
  clock: EnvFeatureClock;
  state: State;
}): Promise<{ status?: string; timedOut: boolean; aborted: boolean }> {
  const started = clock.now();
  let status: string | undefined;
  for (;;) {
    if (settings.signal?.aborted) {
      return { status, timedOut: false, aborted: true };
    }
    const features = await readEnvFeatures({ state });
    const listed = features.find((feature) => feature._id === featureId);
    // an own field only: an entry without a status is not given one by a prototype
    const said = listed && ownValue(listed, 'status');
    status = typeof said === 'string' ? said : undefined;
    if (status === target) return { status, timedOut: false, aborted: false };
    const left = settings.timeout - (clock.now() - started);
    if (left <= 0) {
      debugMessage({
        message: `EnvFeatureOps.waitForStatus: ${featureId} did not reach ${target} within ${settings.timeout} ms`,
        state,
      });
      return { status, timedOut: true, aborted: false };
    }
    await clock.sleep(Math.min(settings.interval, left), settings.signal);
  }
}

async function actOnEnvFeature(
  {
    action,
    featureId,
    options,
    state,
  }: {
    action: 'install' | 'uninstall';
    featureId: string;
    options?: EnvFeatureActionOptions;
    state: State;
  },
  clock: EnvFeatureClock
): Promise<EnvFeatureActionResult> {
  const doing = action === 'install' ? 'installing' : 'uninstalling';
  assertEnvFeatureId(doing, featureId);
  const settings = waitSettingsOf(options);
  assertNotAborted(action, `environment feature ${featureId}`, settings);
  const target =
    action === 'install'
      ? ENV_FEATURE_STATUS_INSTALLED
      : ENV_FEATURE_STATUS_UNINSTALLED;
  let outcome: EnvFeatureActionOutcome | undefined;
  let message = '';
  let response: EnvFeatureActionResponse | undefined;
  try {
    response =
      action === 'install'
        ? await _installEnvFeature({ featureId, state })
        : await _uninstallEnvFeature({ featureId, state });
  } catch (error) {
    const conflict = conflictOf(error);
    const found = conflict && outcomeOfConflict(action, conflict.message);
    if (!conflict || !found) {
      throw wrapFailure(
        `Error ${doing} environment feature ${featureId}`,
        error
      );
    }
    outcome = found;
    message = conflict.message;
  }
  if (outcome === undefined) {
    const body = typeof response === 'object' && response !== null;
    const said = body ? ownValue(response, 'message') : undefined;
    const text = typeof said === 'string' ? said : '';
    if (body && ownValue(response, 'success') === false) {
      throw new FrodoError(
        `Error ${doing} environment feature ${featureId}: the platform reported a failure${
          text ? ` (${text})` : ''
        }`
      );
    }
    outcome = 'accepted';
    message = text;
  }
  const result: EnvFeatureActionResult = {
    featureId,
    action,
    outcome,
    message,
  };
  if (settings.wait) {
    const waited = await waitForStatus({
      featureId,
      target,
      settings,
      clock,
      state,
    });
    if (waited.status !== undefined) result.status = waited.status;
    result.timedOut = waited.timedOut;
    if (waited.aborted) result.aborted = true;
  }
  return result;
}

/**
 * Install a feature of the environment. See {@link EnvFeature.installEnvFeature}.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id, one name
 * @param {EnvFeatureActionOptions} params.options `wait`, `timeout` and `interval` (milliseconds), `signal`
 * @param {State} params.state library state
 * @param {EnvFeatureClock} clock the clock of the wait; a test replaces it
 * @returns {Promise<EnvFeatureActionResult>} a promise that resolves to what came of the install
 */
export async function installEnvFeature(
  {
    featureId,
    options,
    state,
  }: {
    featureId: string;
    options?: EnvFeatureActionOptions;
    state: State;
  },
  clock: EnvFeatureClock = realEnvFeatureClock
): Promise<EnvFeatureActionResult> {
  return actOnEnvFeature(
    { action: 'install', featureId, options, state },
    clock
  );
}

/**
 * Uninstall a feature of the environment. See {@link EnvFeature.uninstallEnvFeature}.
 * @param {object} params parameters object
 * @param {string} params.featureId feature id, one name
 * @param {EnvFeatureActionOptions} params.options `wait`, `timeout` and `interval` (milliseconds), `signal`
 * @param {State} params.state library state
 * @param {EnvFeatureClock} clock the clock of the wait; a test replaces it
 * @returns {Promise<EnvFeatureActionResult>} a promise that resolves to what came of the uninstall
 */
export async function uninstallEnvFeature(
  {
    featureId,
    options,
    state,
  }: {
    featureId: string;
    options?: EnvFeatureActionOptions;
    state: State;
  },
  clock: EnvFeatureClock = realEnvFeatureClock
): Promise<EnvFeatureActionResult> {
  return actOnEnvFeature(
    { action: 'uninstall', featureId, options, state },
    clock
  );
}
