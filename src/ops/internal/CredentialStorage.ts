/**
 * The rule about saving the credentials of a connection: an upper environment of
 * PingOne Advanced Identity Cloud does not store them on a computer whose master
 * key, which encrypts them, is a file on its own disk, unless the person said
 * so. The writers of the connection profiles (ConnectionProfileOps) apply it.
 */
import fs from 'fs';
import path from 'path';
import { getEnvInfo } from '../../api/cloud/EnvInfoApi';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { debugMessage } from '../../utils/Console';
import { masterKeyFile } from '../../utils/DataProtection';
import { getHostOnlyUrl } from '../../utils/ForgeRockUtils';
import { getFrodoHome } from '../../utils/FrodoUtils';
import { type StoredCredential } from '../../utils/secrets/SecretPlaces';
import { removeUserInfo } from '../../utils/SensitiveDataUtils';
import { getFailedResponse } from '../FrodoError';

/**
 * Where the master key that encrypts saved credentials is: in the environment
 * variable `FRODO_MASTER_KEY`, in a key file on a file system that lives in
 * memory, or on the local disk, which also holds it when the key that comes from
 * one of the other two has a copy there. Only the last one is not held elsewhere.
 */
export type MasterKeyLocation =
  'environment' | 'memory-file-system' | 'local-disk';

export type { StoredCredential };

/** What the rule about saving credentials says for one connection. */
export interface CredentialStoragePolicy {
  /** The host of the connection that was judged, without its user info: the saved one that the given host names. */
  tenant: string;
  /** True when saving `credentials` is refused: nothing of them may be written. */
  refused: boolean;
  /**
   * True when the rule restricts the connection: an upper (or unknown)
   * environment of PingOne Advanced Identity Cloud, with the master key on the
   * local disk. It is answered only where it matters: when there is something
   * to save or `accepting` was asked for, and the connection has not accepted.
   */
  restricted: boolean;
  /** True when the saved connection records that its user accepted the local master key. */
  accepted: boolean;
  /** The credentials that the save would add to the connection. */
  credentials: StoredCredential[];
  /** Where the master key is. */
  masterKey: MasterKeyLocation;
  /** The name of the environment (its tier display name, else its tier), when it is known. */
  environment?: string;
}

/** The credentials that a saved connection holds for an upper environment while the master key is on the local disk. */
export interface StoredCredentialExposure {
  /** The host of the saved connection, without its user info. */
  tenant: string;
  /** The name of the environment, when it is known. */
  environment?: string;
  /** The credentials that the connection holds. */
  credentials: StoredCredential[];
}

/** The environments that may store credentials freely (development, sandbox and demo tenants); any other is an upper one. */
const LOWER_ENVIRONMENTS = ['development', 'other'];

// statfs magic numbers of the Linux file systems that live in memory (linux/magic.h)
const TMPFS_MAGIC = 0x01021994;
const RAMFS_MAGIC = 0x858458f6;

/**
 * The names of the environments that were read, by state and origin: the tier of
 * a tenant does not change, and a save that follows a check asks once.
 */
const readNames = new WeakMap<State, Map<string, string>>();

/**
 * The value of an own member of an object; undefined for anything else.
 * @param {unknown} object the object
 * @param {string} name the member
 * @returns {unknown} the value
 */
export function ownMember(object: unknown, name: string): unknown {
  return object && typeof object === 'object' && Object.hasOwn(object, name)
    ? (object as Record<string, unknown>)[name]
    : undefined;
}

/**
 * The name of an environment in the answer of the environment info endpoint: the
 * tier display name of its promotion tier, else the tier. The tier alone is
 * wrong for a UAT environment, which reports `staging`.
 * @param {unknown} info the answer of the endpoint
 * @returns {string | undefined} the name, undefined when the answer holds neither
 */
export function environmentNameOf(info: unknown): string | undefined {
  for (const value of [
    ownMember(ownMember(info, 'promotionTierInfo'), 'tierDisplayName'),
    ownMember(info, 'tier'),
  ]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * Whether an environment is an upper one: any but `development` and `other`, and
 * one whose name is not known.
 * @param {string | undefined} environment the name of the environment
 * @returns {boolean} true for an upper environment
 */
export function isUpperEnvironment(environment: string | undefined): boolean {
  return (
    !environment || !LOWER_ENVIRONMENTS.includes(environment.toLowerCase())
  );
}

/**
 * Whether a file, or the folder it would be made in, lies on a Linux file system
 * that lives in memory (tmpfs or ramfs), such as a secret that is mounted into a
 * container.
 */
function isOnMemoryFileSystem(file: string): boolean {
  if (process.platform !== 'linux') return false;
  let target = path.resolve(file);
  try {
    while (!fs.existsSync(target) && path.dirname(target) !== target) {
      target = path.dirname(target);
    }
    // exact, and the low 32 bits: a 32-bit system reads the number of ramfs as a negative one
    const type = Number(
      BigInt.asUintN(32, BigInt(fs.statfsSync(target, { bigint: true }).type))
    );
    return type === TMPFS_MAGIC || type === RAMFS_MAGIC;
  } catch {
    return false;
  }
}

/** The key that a file holds, without the blanks around it: undefined when there is no file, null when it cannot be read. */
function keyOfFile(file: string): string | null | undefined {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? undefined
      : null;
  }
}

/** Whether two paths lead to one file, also through links. */
function isSameFile(one: string, other: string): boolean {
  try {
    return fs.realpathSync(one) === fs.realpathSync(other);
  } catch {
    return path.resolve(one) === path.resolve(other);
  }
}

/**
 * Whether the disk of this computer holds a copy of a key that is taken from
 * elsewhere. The `masterkey.key` of the frodo home counts wherever it lies, a
 * file that `FRODO_MASTER_KEY_PATH` or the state names when it is not in memory.
 * A file that cannot be read may hold the key.
 * @param {State} state library state
 * @param {string} key the key
 * @param {string} inUse the file that the key is read from, which is no copy
 * @returns {boolean} true when there is a copy
 */
function isCopiedToDisk(state: State, key: string, inUse?: string): boolean {
  const named = [
    process.env[Constants.FRODO_MASTER_KEY_PATH_KEY],
    state.getMasterKeyPath(),
  ].filter((file) => file && !isOnMemoryFileSystem(file));
  return [path.join(getFrodoHome(), 'masterkey.key'), ...named].some((file) => {
    if (inUse && isSameFile(file, inUse)) return false;
    const held = keyOfFile(file);
    return held === null || held === key.trim();
  });
}

/**
 * Where the master key that encrypts saved credentials is. It is held elsewhere
 * only when `FRODO_MASTER_KEY` gives its value or the key file in use lies on a
 * file system that lives in memory, and in both cases no copy of the key is on
 * the disk: not in the `masterkey.key` of the frodo home, and not in a file that
 * `FRODO_MASTER_KEY_PATH` or the state names. Every other key is on the local
 * disk.
 * @param {State} state library state
 * @returns {MasterKeyLocation} where the key is
 */
export function readMasterKeyLocation(state: State): MasterKeyLocation {
  const value = process.env[Constants.FRODO_MASTER_KEY_KEY];
  if (value) {
    return isCopiedToDisk(state, value) ? 'local-disk' : 'environment';
  }
  const inUse = masterKeyFile(state.getMasterKeyPath());
  if (!isOnMemoryFileSystem(inUse)) return 'local-disk';
  const key = keyOfFile(inUse);
  // a file that is not there yet is made in memory, with a key that no file holds
  if (key === undefined) return 'memory-file-system';
  return key === null || isCopiedToDisk(state, key, inUse)
    ? 'local-disk'
    : 'memory-file-system';
}

/** The origin of a URL, undefined for anything that is not one (an alias). */
function originOf(host: string): string | undefined {
  try {
    return getHostOnlyUrl(host);
  } catch {
    return undefined;
  }
}

/** Whether the state holds what a request to Access Management is sent with. */
function hasSession(state: State): boolean {
  if (state.getAmCredentialProvider()) return true;
  return state.getUseBearerTokenForAmApis()
    ? !!state.getBearerToken()
    : !!state.getCookieValue();
}

/** What the environment info endpoint of a host answered. */
export interface EnvironmentAnswer {
  /** The name of the environment, when the answer holds one. */
  name?: string;
  /** True when the host has no such endpoint (404), which shows that it is not a Cloud environment. */
  absent?: boolean;
}

/**
 * Ask the environment info endpoint of a host, with the session of the state.
 * Nothing is sent without a session for the host: the session of one host never
 * goes to another. A read that fails is not an error; only a 404 says that there
 * is no such endpoint, any other failure says nothing. It also never leads to a
 * login with another credential.
 * @param {object} params parameters
 * @param {State} params.state library state
 * @param {string} params.signedInHost the host that the state signed in to, as it was before the caller changed it
 * @param {string} params.tenant the host to ask
 * @returns {Promise<EnvironmentAnswer | undefined>} the answer, undefined when the host was not asked
 */
export async function askEnvironment({
  state,
  signedInHost,
  tenant,
}: {
  state: State;
  signedInHost: string;
  tenant: string;
}): Promise<EnvironmentAnswer | undefined> {
  const origin = originOf(tenant);
  if (!origin) return undefined;
  const known = readNames.get(state)?.get(origin);
  if (known) return { name: known };
  if (originOf(signedInHost) !== origin || !hasSession(state)) return undefined;
  try {
    const name = environmentNameOf(
      await getEnvInfo({
        state: { ...state, getPrivilegeEscalationHandler: () => undefined },
      })
    );
    if (name) {
      const names = readNames.get(state) ?? new Map<string, string>();
      readNames.set(state, names.set(origin, name));
    }
    return { name };
  } catch (error) {
    debugMessage({
      message: `CredentialStorage.askEnvironment: the environment could not be read: ${error.message}`,
      state,
    });
    return { absent: getFailedResponse(error)?.status === 404 };
  }
}

/**
 * Apply the rule about saving credentials to one connection.
 * @param {object} params parameters
 * @param {State} params.state library state
 * @param {string} params.tenant the host of the connection
 * @param {string} params.signedInHost the host that the state signed in to
 * @param {object} params.profile the saved connection as it is before the save
 * @param {string} params.deploymentType the deployment type, when it is known
 * @param {StoredCredential[]} params.credentials the credentials that the save would add
 * @param {boolean} params.accepting answer for a caller that would record an acceptance, also with nothing to add
 * @param {boolean} params.refresh read the name of the environment even when the answer does not need it, to store it
 * @returns {Promise<CredentialStoragePolicy>} what the rule says
 */
export async function evaluateCredentialStorage({
  state,
  tenant,
  signedInHost,
  profile,
  deploymentType,
  credentials,
  accepting = false,
  refresh = false,
}: {
  state: State;
  tenant: string;
  signedInHost: string;
  profile: unknown;
  deploymentType: string | undefined;
  credentials: StoredCredential[];
  accepting?: boolean;
  refresh?: boolean;
}): Promise<CredentialStoragePolicy> {
  const masterKey = readMasterKeyLocation(state);
  const local = masterKey === 'local-disk';
  const accepted = ownMember(profile, 'allowLocalMasterKey') === true;
  const override = state.getAllowLocalMasterKey();
  const matters =
    local && !accepted && (credentials.length > 0 || accepting || override);
  const stored = ownMember(profile, 'tierDisplayName');
  const storedName = typeof stored === 'string' && stored ? stored : undefined;
  // only Cloud has these environments; a type that is not known may be Cloud, and so is a connection that an earlier
  // save knew as one
  const taken =
    !deploymentType ||
    deploymentType === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
    ownMember(profile, 'deploymentType') ===
      Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
    !!storedName;
  // a type that a caller declares does not lift the rule for a host that was signed in to: ask also one that is said
  // to be of another type, when the answer matters. Only a host without the endpoint is taken as declared; a refusal
  // or any other failure leaves the environment unknown, so an upper one
  const answer =
    matters || (refresh && taken)
      ? await askEnvironment({ state, signedInHost, tenant })
      : undefined;
  const cloud = taken || (!!answer && !answer.absent);
  const environment = cloud ? (answer?.name ?? storedName) : undefined;
  const restricted = cloud && local && isUpperEnvironment(environment);
  return {
    tenant: removeUserInfo(tenant),
    refused: restricted && !accepted && !override && credentials.length > 0,
    restricted,
    accepted,
    credentials,
    masterKey,
    ...(environment && { environment }),
  };
}
