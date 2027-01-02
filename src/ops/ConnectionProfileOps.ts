import fs from 'fs';
import path from 'path';
import { isDeepStrictEqual } from 'util';
import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import Constants from '../shared/Constants';
import { CredentialType, HostSetting, State } from '../shared/State';
import { debugMessage, printMessage } from '../utils/Console';
import DataProtection, { secureMasterKeyFile } from '../utils/DataProtection';
import {
  createSecureFileExclusiveSync,
  isValidUrl,
  secureExistingFileSync,
  writeSecureFileAtomicSync,
} from '../utils/ExportImportUtils';
import { withFileLockSync } from '../utils/FileLockUtils';
import { getFrodoHome } from '../utils/FrodoUtils';
import {
  headerOverridesSetOn,
  type HeaderOverridesKind,
} from '../utils/HeaderOverridesUtils';
import { stringify } from '../utils/JsonUtils';
import {
  CONNECTION_PROFILE_CREDENTIALS,
  CONNECTION_PROFILE_SECRET_MEMBERS,
} from '../utils/secrets/SecretPlaces';
import { removeUserInfo } from '../utils/SensitiveDataUtils';
import { settingOfHost } from '../utils/StateValuesUtils';
import { readServiceAccountScopes } from './cloud/EnvServiceAccountScopesOps';
import {
  createServiceAccount,
  getServiceAccount,
  SERVICE_ACCOUNT_DEFAULT_SCOPES,
} from './cloud/ServiceAccountOps';
import { FrodoError } from './FrodoError';
import {
  askEnvironment,
  evaluateCredentialStorage,
  isUpperEnvironment,
  ownMember,
  readMasterKeyLocation,
  type CredentialStoragePolicy,
  type StoredCredential,
  type StoredCredentialExposure,
} from './internal/CredentialStorage';
import {
  createJwkRsa,
  createJwks,
  getJwkRsaPublic,
  JwkPrivate,
} from './JoseOps';

export type {
  CredentialStoragePolicy,
  MasterKeyLocation,
  StoredCredential,
  StoredCredentialExposure,
} from './internal/CredentialStorage';

/** What a caller of `readCredentialStoragePolicy` is about to do. */
export type ReadCredentialStoragePolicyOptions = {
  /** Credentials that the caller is about to create and save, such as the key of a new service account. */
  adding?: StoredCredential[];
  /** The caller would record an acceptance of a local master key: answer `restricted` even with nothing to save. */
  accepting?: boolean;
};

export type ConnectionProfile = {
  /**
   * Get connection profiles file name
   * @returns {string} connection profiles file name
   */
  getConnectionProfilesPath(): string;
  /**
   * Find connection profiles
   * @param {ConnectionsFileInterface} connectionProfiles connection profile object
   * @param {string} host host url, unique substring, or alias
   * @returns {SecureConnectionProfileInterface[]} Array of connection profiles
   */
  findConnectionProfiles(
    connectionProfiles: ConnectionsFileInterface,
    host: string
  ): SecureConnectionProfileInterface[];
  /**
   * Initialize connection profiles
   *
   * This method is called from app.ts and runs before any of the message handlers are registered.
   * Therefore none of the Console message functions will produce any output.
   */
  initConnectionProfiles(): Promise<void>;
  /**
   * Get connection profile by host
   *
   * The secrets of the profile come back decrypted: the password, the log API
   * secret, the service account key, the Amster private key and the values of
   * the authentication and configuration header overrides. A profile that an
   * older version saved with plain header overrides is read as well, and is
   * not changed by reading it.
   * @param {String} host host tenant, host url, unique substring, or alias
   * @returns {Object} connection profile or null
   */
  getConnectionProfileByHost(host: string): Promise<ConnectionProfileInterface>;
  /**
   * Get connection profile
   * @returns {Object} connection profile or null
   */
  getConnectionProfile(): Promise<ConnectionProfileInterface>;
  /**
   * Load a connection profile into library state
   * @param {string} host AM host URL, unique substring, or alias
   * @returns {Promise<boolean>} A promise resolving to true if successful
   */
  loadConnectionProfileByHost(host: string): Promise<boolean>;
  /**
   * Load a connection profile into library state
   * @returns {Promise<boolean>} A promise resolving to true if successful
   */
  loadConnectionProfile(): Promise<boolean>;
  /**
   * Save connection profile
   *
   * The password, the log API secret, the service account key, the Amster
   * private key and the values of the authentication and configuration header
   * overrides are stored encrypted with the master key. The names of the
   * headers are encrypted with their values. Saving a profile that holds the
   * plain header overrides an older version wrote replaces them with the
   * encrypted ones. Header overrides are saved from what was set on the state,
   * by a caller or from the saved profile, and never from what an environment
   * variable gives. A map that is empty keeps what the profile holds;
   * `removeHeaderOverrides` removes it. Whether a Cloud
   * environment has Identity Governance is saved only when it was found out;
   * else the profile keeps what it holds. The scope list of a service account
   * that is saved is the one of the token that signed in, and that sign-in asks
   * for the list the profile holds: for the save to pick up scopes that were
   * granted to the account later, turn on
   * `state.setRenewServiceAccountScopes(true)` before the sign-in.
   *
   * A save that would add a credential of an upper environment while the master
   * key is on the local disk is refused with `CREDENTIAL_STORAGE_REFUSED` and
   * writes nothing (see `readCredentialStoragePolicy`); an automatic save
   * leaves such a credential out and writes the rest.
   * @param {string} host host url for new profiles, unique substring or alias for existing profiles
   * @param {SaveConnectionProfileOptions} options Optional. The maps of header overrides to remove from the profile.
   * @returns {Promise<boolean>} true if the operation succeeded, false otherwise
   */
  saveConnectionProfile(
    host: string,
    options?: SaveConnectionProfileOptions
  ): Promise<boolean>;
  /**
   * What the rule about saving credentials says for a connection, before anything is created or saved.
   *
   * An upper environment of PingOne Advanced Identity Cloud, any but
   * `development` and `other` by the tier display name (else the tier) of the
   * environment info endpoint, and one whose environment cannot be read, does
   * not store a password, a service account key, a log API key or an Amster
   * private key while the master key that encrypts them is a file on the local
   * disk. The key is held elsewhere when the environment of the process gives
   * its value, or when the key file in use lies on a Linux file system in memory
   * (tmpfs, ramfs), and in both cases no copy of it is on the disk. ForgeOps and
   * self-managed deployments are not affected. A declared deployment type does
   * not lift the rule: a saved connection that is a Cloud one stays one, and
   * after a sign-in only a host whose environment info endpoint answers 404 is
   * taken as declared; a refusal or any other failure leaves the environment
   * unknown. A connection that records
   * an acceptance, or a state with `setAllowLocalMasterKey(true)`, is not
   * refused.
   * It compares what the state holds with what the saved connection holds, reads
   * the environment info only when the answer needs it, and writes nothing.
   * @param {string} host host url, unique substring, or alias
   * @param {ReadCredentialStoragePolicyOptions} options Optional. What the caller is about to do.
   * @returns {Promise<CredentialStoragePolicy>} what the rule says
   */
  readCredentialStoragePolicy(
    host: string,
    options?: ReadCredentialStoragePolicyOptions
  ): Promise<CredentialStoragePolicy>;
  /**
   * The credentials that a saved connection holds although the rule about saving
   * credentials would not let them be saved now: an upper environment with the
   * master key on the local disk. A caller can tell the user after a sign-in.
   * Nothing is written.
   * @param {string} host host url, unique substring, or alias
   * @returns {Promise<StoredCredentialExposure | undefined>} the connection and what it holds; undefined when there is nothing to tell
   */
  readStoredCredentialExposure(
    host: string
  ): Promise<StoredCredentialExposure | undefined>;
  /**
   * Set an alias for an existing connection profile
   * @param {string} host host url, unique substring, or alias of existing connection profile
   * @param {string} alias alias to be assigned to connection profile
   */
  setConnectionProfileAlias(host: string, alias: string): void;
  /**
   * Set an alias for an existing connection profile
   * @param {string} host host url, unique substring, or alias of existing connection profile
   */
  deleteConnectionProfileAlias(host: string): void;
  /**
   * Delete connection profile
   * @param {string} host host tenant, host url, unique substring, or alias
   */
  deleteConnectionProfile(host: string): void;
  /**
   * Create a new service account using auto-generated parameters. Refused with
   * `CREDENTIAL_STORAGE_REFUSED` before anything is made in the tenant when its
   * key could not be saved in the connection profile (see
   * `readCredentialStoragePolicy`).
   * @returns {Promise<IdObjectSkeletonInterface>} A promise resolving to a service account object
   */
  addNewServiceAccount(): Promise<IdObjectSkeletonInterface>;
  /**
   * Add a named, independently-addressable service account to a connection
   * profile, alongside its own single primary service account. Refused with
   * `CREDENTIAL_STORAGE_REFUSED` for an upper environment while the master key
   * is on the local disk (see `readCredentialStoragePolicy`).
   * @param {string} host host tenant, host url, unique substring, or alias
   * @param {string} name unique name for this additional service account, within this profile
   * @param {string} svcacctId service account uuid
   * @param {JwkPrivate} svcacctJwk service account JWK
   * @param {string} svcacctScope (optional) granted OAuth2 scope
   */
  addAdditionalServiceAccount(
    host: string,
    name: string,
    svcacctId: string,
    svcacctJwk: JwkPrivate,
    svcacctScope?: string
  ): Promise<void>;
  /**
   * Remove a named additional service account from a connection profile.
   * @param {string} host host tenant, host url, unique substring, or alias
   * @param {string} name name of the additional service account to remove
   */
  removeAdditionalServiceAccount(host: string, name: string): void;
  /**
   * List the additional service accounts on a connection profile (no secrets).
   * @param {string} host host tenant, host url, unique substring, or alias
   */
  listAdditionalServiceAccounts(
    host: string
  ): Pick<
    AdditionalServiceAccountInterface,
    'name' | 'svcacctId' | 'svcacctScope'
  >[];
  /**
   * Get one named additional service account from a connection profile, with its JWK decrypted.
   * @param {string} host host tenant, host url, unique substring, or alias
   * @param {string} name name of the additional service account to get
   */
  getAdditionalServiceAccount(
    host: string,
    name: string
  ): Promise<AdditionalServiceAccountInterface>;
};

export default (state: State): ConnectionProfile => {
  return {
    getConnectionProfilesPath(): string {
      return getConnectionProfilesPath({ state });
    },
    findConnectionProfiles(
      connectionProfiles: ConnectionsFileInterface,
      host: string
    ): SecureConnectionProfileInterface[] {
      return findConnectionProfiles({
        connectionProfiles,
        host,
        state,
      });
    },
    async initConnectionProfiles() {
      initConnectionProfiles({ state });
    },
    async getConnectionProfileByHost(
      host: string
    ): Promise<ConnectionProfileInterface> {
      return getConnectionProfileByHost({ host, state });
    },
    async getConnectionProfile(): Promise<ConnectionProfileInterface> {
      return getConnectionProfile({ state });
    },
    async loadConnectionProfileByHost(host: string): Promise<boolean> {
      return loadConnectionProfileByHost({ host, state });
    },
    async loadConnectionProfile(): Promise<boolean> {
      return loadConnectionProfile({ state });
    },
    async saveConnectionProfile(
      host: string,
      options?: SaveConnectionProfileOptions
    ): Promise<boolean> {
      return saveConnectionProfile({ host, ...options, state });
    },
    async readCredentialStoragePolicy(
      host: string,
      options?: ReadCredentialStoragePolicyOptions
    ): Promise<CredentialStoragePolicy> {
      return readCredentialStoragePolicy({ ...options, host, state });
    },
    async readStoredCredentialExposure(
      host: string
    ): Promise<StoredCredentialExposure | undefined> {
      return readStoredCredentialExposure({ host, state });
    },
    setConnectionProfileAlias(host: string, alias: string): void {
      setConnectionProfileAlias({ host, alias, state });
    },
    deleteConnectionProfileAlias(host: string): void {
      deleteConnectionProfileAlias({ host, state });
    },
    deleteConnectionProfile(host: string): void {
      deleteConnectionProfile({ host, state });
    },
    async addNewServiceAccount(): Promise<IdObjectSkeletonInterface> {
      return addNewServiceAccount({ state });
    },
    async addAdditionalServiceAccount(
      host: string,
      name: string,
      svcacctId: string,
      svcacctJwk: JwkPrivate,
      svcacctScope?: string
    ): Promise<void> {
      return addAdditionalServiceAccount({
        host,
        name,
        svcacctId,
        svcacctJwk,
        svcacctScope,
        state,
      });
    },
    removeAdditionalServiceAccount(host: string, name: string): void {
      removeAdditionalServiceAccount({ host, name, state });
    },
    listAdditionalServiceAccounts(
      host: string
    ): Pick<
      AdditionalServiceAccountInterface,
      'name' | 'svcacctId' | 'svcacctScope'
    >[] {
      return listAdditionalServiceAccounts({ host, state });
    },
    async getAdditionalServiceAccount(
      host: string,
      name: string
    ): Promise<AdditionalServiceAccountInterface> {
      return getAdditionalServiceAccount({ host, name, state });
    },
  };
};

const fileOptions = {
  indentation: 4,
};

export interface SecureConnectionProfileInterface {
  tenant: string;
  idmHost?: string;
  alias?: string;
  allowInsecureConnection?: boolean;
  deploymentType?: string;
  isIGA?: boolean;
  username?: string | null;
  encodedPassword?: string | null;
  logApiKey?: string | null;
  encodedLogApiSecret?: string | null;
  authenticationService?: string | null;
  // The values of the header overrides are secrets, so a profile written by
  // this version keeps each map encrypted as a whole, like the other secrets
  // (names included: they say how the deployment is protected). The plain
  // maps are what older versions wrote; they are still read, and replaced by
  // the encoded ones the next time the profile is saved.
  encodedAuthenticationHeaderOverrides?: string | null;
  encodedConfigurationHeaderOverrides?: string | null;
  authenticationHeaderOverrides?: Record<string, string>;
  configurationHeaderOverrides?: Record<string, string>;
  adminClientId?: string | null;
  adminClientRedirectUri?: string | null;
  svcacctId?: string | null;
  encodedSvcacctJwk?: string | null;
  svcacctName?: string | null;
  svcacctScope?: string | null;
  encodedAmsterPrivateKey?: string | null;
  // a PingOne platform connection: the Protect, Verify and Authorize services reached through a PingOne worker
  // application, not the Cloud-hosted AM tenant that the fields above are about. The environment ID, the region and
  // the client ID are not secrets, like adminClientId above; the client secret is encrypted like the other
  // credentials of this profile. Not wired into the upper-environment credential storage rule above (core 0039,
  // proposed) — see ConnectionProfileOps.ts's saveConnectionProfile() for why.
  /** @experimental See [core 0019](../../decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md). */
  pingOneEnvironmentId?: string | null;
  /** @experimental */
  pingOneRegion?: string | null;
  /** @experimental */
  pingOneClientId?: string | null;
  /** @experimental */
  encodedPingOneClientSecret?: string | null;
  // browser-login settings — none of these are secrets (unlike
  // username/password above), so no encoded variant is needed.
  // authMode is frozen legacy-read-only (see saveConnectionProfile()) --
  // never freshly written going forward, kept only so an already-saved
  // profile from before this field existed still falls back correctly.
  authMode?: 'noninteractive' | 'interactive';
  browserLoginClientId?: string | null;
  browserLoginScope?: string | null;
  // Only meaningful when defaultCredential === 'browser': prefer the
  // device-authorization-grant flow over the default loopback redirect for
  // this profile's interactive logins, without needing --device repeated
  // on every invocation. Not a secret, so no encoded variant.
  preferredDeviceFlow?: boolean;
  // Explicit, persisted preference for which credential type later implicit
  // commands against this profile should use ('browser' included) — see
  // State.ts's setPreferredCredential()/getPreferredCredential() for the
  // full contract. Not a secret, so no encoded variant.
  defaultCredential?: CredentialType;
  // Named service accounts beyond the profile's own single primary one
  // (svcacctId/encodedSvcacctJwk above), independently addressable by
  // name — see addAdditionalServiceAccount()'s own remarks for why these
  // are managed directly rather than mirroring the primary service
  // account's state-derived save/load path.
  additionalServiceAccounts?: SecureAdditionalServiceAccountInterface[];
  // the name of a Cloud environment (its tier display name, else its tier) as it
  // was last read: not a secret
  tierDisplayName?: string;
  // the user accepted that the credentials of an upper environment are saved
  // while the master key that encrypts them is on the local disk
  allowLocalMasterKey?: boolean;
}

/**
 * One named, independently-addressable service account on a connection
 * profile, on-disk (encrypted JWK) shape.
 */
export interface SecureAdditionalServiceAccountInterface {
  name: string;
  svcacctId: string;
  encodedSvcacctJwk: string;
  svcacctScope?: string | null;
}

/**
 * One named, independently-addressable service account on a connection
 * profile, decrypted (in-memory) shape.
 */
export interface AdditionalServiceAccountInterface {
  name: string;
  svcacctId: string;
  svcacctJwk: JwkPrivate;
  svcacctScope?: string | null;
}

export interface ConnectionProfileInterface {
  tenant: string;
  idmHost?: string;
  alias?: string;
  allowInsecureConnection?: boolean;
  deploymentType?: string;
  isIGA?: boolean;
  username?: string | null;
  password?: string | null;
  logApiKey?: string | null;
  logApiSecret?: string | null;
  authenticationService?: string | null;
  authenticationHeaderOverrides?: Record<string, string>;
  configurationHeaderOverrides?: Record<string, string>;
  adminClientId?: string | null;
  adminClientRedirectUri?: string | null;
  svcacctId?: string | null;
  svcacctJwk?: JwkPrivate;
  svcacctName?: string | null;
  svcacctScope?: string | null;
  amsterPrivateKey?: string | null;
  // a PingOne platform connection — see the matching comment on SecureConnectionProfileInterface
  /** @experimental See [core 0019](../../decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md). */
  pingOneEnvironmentId?: string | null;
  /** @experimental */
  pingOneRegion?: string | null;
  /** @experimental */
  pingOneClientId?: string | null;
  /** @experimental */
  pingOneClientSecret?: string | null;
  authMode?: 'noninteractive' | 'interactive';
  browserLoginClientId?: string | null;
  browserLoginScope?: string | null;
  preferredDeviceFlow?: boolean;
  defaultCredential?: CredentialType;
  additionalServiceAccounts?: AdditionalServiceAccountInterface[];
}

export interface ConnectionsFileInterface {
  [key: string]: SecureConnectionProfileInterface;
}

const newProfileFilename = 'Connections.json';

/**
 * Get connection profiles file name
 * @param {State} state library state
 * @returns {String} connection profiles file name
 */
export function getConnectionProfilesPath({ state }: { state: State }): string {
  debugMessage({
    message: `ConnectionProfileOps.getConnectionProfilesPath: start`,
    state,
  });
  const profilesPath =
    state.getConnectionProfilesPath() ||
    process.env[Constants.FRODO_CONNECTION_PROFILES_PATH_KEY] ||
    path.join(getFrodoHome(), newProfileFilename);
  debugMessage({
    message: `ConnectionProfileOps.getConnectionProfilesPath: end [profilesPath=${profilesPath}]`,
    state,
  });
  return profilesPath;
}

/**
 * Change the connection profiles file without losing what other processes
 * change at the same time. The file holds every saved connection, and with it
 * the saved credentials, and several processes (command line runs, MCP
 * servers, scripts) may save to it at once. The file is locked, read again
 * inside the lock, changed by `update`, and written atomically, so no reader
 * ever sees a partial file and no other process's change is overwritten.
 *
 * Nothing is written when `update` leaves the profiles as they were. A file
 * that cannot be parsed is never overwritten: the error says so.
 * @param {string} filename path of the connection profiles file
 * @param {(profiles: ConnectionsFileInterface) => ConnectionsFileInterface | void} update changes the profiles that are in the file at this moment, in place or by returning the new profiles
 * @param {(profiles: ConnectionsFileInterface) => string} serialize how the profiles are written (default: JSON, two spaces)
 * @returns {boolean} true if the file was written, false if nothing changed
 */
function updateConnectionProfilesFile({
  filename,
  update,
  serialize = (profiles) => JSON.stringify(profiles, null, 2),
}: {
  filename: string;
  update: (
    profiles: ConnectionsFileInterface
  ) => ConnectionsFileInterface | void;
  serialize?: (profiles: ConnectionsFileInterface) => string;
}): boolean {
  return withFileLockSync(filename, () => {
    let current: ConnectionsFileInterface = {};
    if (fs.existsSync(filename)) {
      const data = fs.readFileSync(filename, 'utf8');
      try {
        current = data.trim() ? JSON.parse(data) : {};
      } catch (error) {
        throw new FrodoError(
          `The connection profiles file ${filename} cannot be parsed. It has not been changed; fix or remove it.`,
          error
        );
      }
    }
    // compare what would be on disk: the JSON forms, so that a value that JSON
    // leaves out (undefined) does not count as a change
    const before = JSON.parse(JSON.stringify(current));
    const updated = (update(current) ?? current) as ConnectionsFileInterface;
    if (isDeepStrictEqual(before, JSON.parse(JSON.stringify(updated)))) {
      return false;
    }
    writeSecureFileAtomicSync(filename, serialize(updated));
    return true;
  });
}

/**
 * Decrypt-compare before encrypting: encrypting is not deterministic, so a
 * profile that is saved again with the same secret would otherwise change on
 * every save.
 */
async function encryptUnlessUnchanged(
  dataProtection: DataProtection,
  existing: string | undefined,
  value: unknown
): Promise<string> {
  if (existing) {
    try {
      if (isDeepStrictEqual(await dataProtection.decrypt(existing), value)) {
        return existing;
      }
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      // not readable with this key: encrypt it again
    }
  }
  return dataProtection.encrypt(value);
}

/** What to do besides saving what the state holds, see `saveConnectionProfile`. */
export type SaveConnectionProfileOptions = {
  /**
   * The maps of header overrides to remove from the profile: it then holds none of them, whatever the state holds.
   */
  removeHeaderOverrides?: HeaderOverridesKind[];
  /**
   * Nobody asked for this save, as with the one after a sign-in: it writes only what the state holds itself, never a
   * value that only an environment variable gives. The profile keeps what it has in those places.
   */
  automatic?: boolean;
};

const headerOverridesFields = {
  authentication: {
    encoded: 'encodedAuthenticationHeaderOverrides',
    plain: 'authenticationHeaderOverrides',
  },
  configuration: {
    encoded: 'encodedConfigurationHeaderOverrides',
    plain: 'configurationHeaderOverrides',
  },
} as const;

/**
 * The header overrides a saved profile holds: the encrypted map, if any, and
 * the plain map that older versions wrote. Where both name the same header the
 * plain value wins: this version never writes both, so a plain map next to an
 * encrypted one was written later by an older version.
 * @param {SecureConnectionProfileInterface} profile the profile as it is in the file
 * @param {HeaderOverridesKind} kind which of the two maps
 * @param {DataProtection} dataProtection used to decrypt the encrypted map
 * @returns {Promise<Record<string, string>>} the header names and their values
 */
async function decodeHeaderOverrides(
  profile: SecureConnectionProfileInterface,
  kind: HeaderOverridesKind,
  dataProtection: DataProtection
): Promise<Record<string, string>> {
  const fields = headerOverridesFields[kind];
  const encoded = profile[fields.encoded];
  return {
    ...(encoded ? await dataProtection.decrypt(encoded) : {}),
    ...(profile[fields.plain] ?? {}),
  };
}

/**
 * Put the header overrides of one kind into a profile that is about to be
 * saved, encrypted, and remove the plain map an older version wrote.
 *
 * - Overrides in the state replace the profile's: the state was loaded from
 *   the profile when the profile was used.
 * - No overrides in the state: a profile that still holds a plain map is
 *   upgraded (its maps are encrypted now); a profile that holds an encrypted
 *   map is left as it is, whether the key can read it or not.
 * @param {SecureConnectionProfileInterface} profile the profile to save
 * @param {HeaderOverridesKind} kind which of the two maps
 * @param {Record<string, string>} overrides the overrides in the state
 * @param {DataProtection} dataProtection used to encrypt
 */
async function encodeHeaderOverrides(
  profile: SecureConnectionProfileInterface,
  kind: HeaderOverridesKind,
  overrides: Record<string, string> | undefined,
  dataProtection: DataProtection
): Promise<void> {
  const fields = headerOverridesFields[kind];
  let toStore: Record<string, string> | undefined;
  if (overrides && Object.keys(overrides).length) {
    toStore = overrides;
  } else if (profile[fields.plain]) {
    try {
      toStore = await decodeHeaderOverrides(profile, kind, dataProtection);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      // the encrypted map cannot be read with this key: leave the profile as it is
      return;
    }
  }
  if (!toStore || !Object.keys(toStore).length) return;
  profile[fields.encoded] = await encryptUnlessUnchanged(
    dataProtection,
    profile[fields.encoded],
    toStore
  );
  delete profile[fields.plain];
}

/**
 * Find connection profiles
 * @param {ConnectionsFileInterface} connectionProfiles connection profile object
 * @param {string} host host url, unique substring, or alias
 * @param {State} state library state
 * @returns {SecureConnectionProfileInterface[]} Array of connection profiles
 */
export function findConnectionProfiles({
  connectionProfiles,
  host,
  state,
}: {
  connectionProfiles: ConnectionsFileInterface;
  host: string;
  state: State;
}): SecureConnectionProfileInterface[] {
  // A falsy host (no host given at all, e.g. a command invoked with no
  // host argument, no active connection, and no FRODO_HOST) must never
  // match anything here -- without this guard, `profile.alias === host`
  // below would be true for `undefined === undefined` against the first
  // profile with no alias set, and `tenant.includes(host)` would be true
  // for every tenant if `host` were `''`, silently resolving to an
  // arbitrary (usually just the oldest-saved) profile instead of reporting
  // that no host was specified.
  if (!host) return [];
  const profiles: SecureConnectionProfileInterface[] = [];
  // First check for aliases
  for (const tenant in connectionProfiles) {
    const profile = connectionProfiles[tenant];
    if (profile.alias === host) {
      debugMessage({
        message: `ConnectionProfileOps.findConnectionProfiles: '${removeUserInfo(host)}' matched alias for '${removeUserInfo(tenant)}', including in result set`,
        state,
      });
      const foundProfile = { ...profile, tenant };
      return [foundProfile];
    }
  }
  // Then check substring
  for (const tenant in connectionProfiles) {
    if (tenant.includes(host)) {
      debugMessage({
        message: `ConnectionProfileOps.findConnectionProfiles: '${removeUserInfo(host)}' matched as substring in '${removeUserInfo(tenant)}', including in result set`,
        state,
      });
      const foundProfile = { ...connectionProfiles[tenant] };
      foundProfile.tenant = tenant;
      profiles.push(foundProfile);
    }
  }
  return profiles;
}

/**
 * Initialize connection profiles
 *
 * This method is called from app.ts and runs before any of the message handlers are registered.
 * Therefore none of the Console message functions will produce any output.
 * @param {State} state library state
 */
export async function initConnectionProfiles({ state }: { state: State }) {
  debugMessage({
    message: `ConnectionProfileOps.initConnectionProfiles: start`,
    state,
  });
  const dataProtection = new DataProtection({
    pathToMasterKey: state.getMasterKeyPath(),
    state,
  });
  // self-heal the master key file's permissions on every invocation, not
  // just when this run happens to encrypt/decrypt something below (most
  // runs against an already-migrated profiles file don't)
  secureMasterKeyFile(state.getMasterKeyPath());
  try {
    // create connections.json file if it doesn't exist
    const filename = getConnectionProfilesPath({ state });
    if (!fs.existsSync(filename)) {
      debugMessage({
        message: `ConnectionProfileOps.initConnectionProfiles: file does not exist: ${filename}, creating...`,
        state,
      });
      createSecureFileExclusiveSync(
        filename,
        JSON.stringify({}, null, fileOptions.indentation)
      );
    }
    // encrypt the password and logApiSecret from clear text to aes-256-GCM
    else {
      const data = fs.readFileSync(filename, 'utf8');
      const connectionsData: ConnectionsFileInterface = JSON.parse(data);
      // The encrypting waits, and the file must not be locked while it does:
      // work out what to convert first, then apply it to the file as it is
      // inside the lock.
      const conversions: {
        conn: string;
        legacy: string;
        encodedField: string;
        encoded: string;
      }[] = [];
      for (const conn of Object.keys(connectionsData)) {
        for (const [
          legacy,
          encodedField,
        ] of CONNECTION_PROFILE_SECRET_MEMBERS) {
          const value = (
            connectionsData[conn] as unknown as Record<string, unknown>
          )[legacy];
          if (value) {
            conversions.push({
              conn,
              legacy,
              encodedField,
              encoded: await dataProtection.encrypt(value),
            });
          }
        }
      }
      if (conversions.length) {
        updateConnectionProfilesFile({
          filename,
          serialize: (profiles) =>
            JSON.stringify(profiles, null, fileOptions.indentation),
          update: (profiles) => {
            for (const { conn, legacy, encodedField, encoded } of conversions) {
              // another process may have converted it already
              const profile = profiles[conn] as unknown as Record<
                string,
                unknown
              >;
              if (profile?.[legacy]) {
                profile[encodedField] = encoded;
                delete profile[legacy];
              }
            }
          },
        });
      } else {
        // self-heal a file created by an older frodo version that didn't
        // restrict permissions, even though its content isn't changing
        secureExistingFileSync(filename);
      }
    }
    debugMessage({
      message: `ConnectionProfileOps.initConnectionProfiles: end`,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error initializing connection profiles`, error);
  }
}

/**
 * The connection-shaping fields of the one saved profile that matches a host,
 * for the login paths that must not read credentials: the full host URL, the
 * deployment type, whether to allow an insecure connection, the authentication
 * header overrides and the sign-in that the profile prefers. Reads the
 * profiles file only. It decrypts
 * nothing and needs no master key: the header overrides come back as they are
 * stored, and `decryptSavedAuthenticationHeaderOverrides` turns them into the
 * header values when a login needs them.
 * @param {string} host host url, unique substring, or alias
 * @param {State} state library state
 * @returns the fields, or undefined when there is no profiles file, no match, more than one match or the file cannot be read
 */
export function findSavedConnectionTarget({
  host,
  state,
}: {
  host: string;
  state: State;
}):
  | {
      tenant: string;
      deploymentType?: string;
      allowInsecureConnection?: boolean;
      authenticationHeaderOverrides?: Record<string, string>;
      encodedAuthenticationHeaderOverrides?: string | null;
      defaultCredential?: CredentialType;
      authMode?: 'noninteractive' | 'interactive';
    }
  | undefined {
  if (!host) return undefined;
  try {
    const filename = getConnectionProfilesPath({ state });
    if (!fs.statSync(filename, { throwIfNoEntry: false })) return undefined;
    const profiles = findConnectionProfiles({
      connectionProfiles: JSON.parse(fs.readFileSync(filename, 'utf8')),
      host,
      state,
    });
    if (profiles.length !== 1) return undefined;
    const {
      tenant,
      deploymentType,
      allowInsecureConnection,
      authenticationHeaderOverrides,
      encodedAuthenticationHeaderOverrides,
      defaultCredential,
      authMode,
    } = profiles[0];
    return {
      tenant,
      deploymentType,
      allowInsecureConnection,
      authenticationHeaderOverrides,
      encodedAuthenticationHeaderOverrides,
      defaultCredential,
      authMode,
    };
  } catch {
    return undefined;
  }
}

/**
 * The authentication header overrides of a saved profile that
 * `findSavedConnectionTarget` found: the encrypted map is decrypted (the only
 * place a login that reads no credential needs the master key, and only for a
 * profile that has overrides), merged with the plain map an older version
 * wrote. A profile without overrides never touches the key.
 * @param {object} saved what `findSavedConnectionTarget` returned
 * @param {State} state library state
 * @returns {Promise<Record<string, string>>} the header names and values, empty if the profile has none
 * @throws {FrodoError} if the encrypted map cannot be decrypted, like the encrypted password of the profile
 */
export async function decryptSavedAuthenticationHeaderOverrides({
  saved,
  state,
}: {
  saved: {
    authenticationHeaderOverrides?: Record<string, string>;
    encodedAuthenticationHeaderOverrides?: string | null;
  };
  state: State;
}): Promise<Record<string, string>> {
  if (!saved.encodedAuthenticationHeaderOverrides) {
    return saved.authenticationHeaderOverrides ?? {};
  }
  try {
    return await decodeHeaderOverrides(
      saved as SecureConnectionProfileInterface,
      'authentication',
      new DataProtection({
        pathToMasterKey: state.getMasterKeyPath(),
        state,
      })
    );
  } catch (error) {
    throw new FrodoError(`Error decrypting connection profile`, error);
  }
}

/**
 * Get connection profile by host
 * @param {string} host host tenant, host url, unique substring, or alias
 * @param {State} state library state
 * @returns {Promise<ConnectionProfileInterface>} connection profile
 */
export async function getConnectionProfileByHost({
  host,
  state,
}: {
  host: string;
  state: State;
}): Promise<ConnectionProfileInterface> {
  const dataProtection = new DataProtection({
    pathToMasterKey: state.getMasterKeyPath(),
    state,
  });
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  if (!host) {
    throw new FrodoError(
      `No host specified. Provide a host URL, or a unique substring/alias identifying a saved connection profile.`
    );
  }
  const connectionsData = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const profiles = findConnectionProfiles({
    connectionProfiles: connectionsData,
    host,
    state,
  });
  if (profiles.length == 0) {
    throw new FrodoError(
      `No connection profile found matching '${removeUserInfo(host)}'`
    );
  }
  if (profiles.length > 1) {
    throw new FrodoError(
      `Multiple matching connection profiles found matching '${removeUserInfo(host)}':\n  - ${profiles
        .map((profile) => removeUserInfo(profile.tenant))
        .join(
          '\n  - '
        )}\nSpecify a sub-string uniquely identifying a single connection profile host URL.`
    );
  }
  try {
    // a profile with no PingOne data at all (no existing AM-only profile has any) gets none of the four keys, not
    // four null ones: a caller that checks `'pingOneEnvironmentId' in profile` (or JSON.stringifies the result) sees
    // no change from before these fields existed
    const hasPingOneData = Boolean(
      profiles[0].pingOneEnvironmentId ||
      profiles[0].pingOneRegion ||
      profiles[0].pingOneClientId ||
      profiles[0].encodedPingOneClientSecret
    );
    const connectionProfile = {
      tenant: profiles[0].tenant,
      idmHost: profiles[0].idmHost ? profiles[0].idmHost : null,
      alias: profiles[0].alias ? profiles[0].alias : null,
      allowInsecureConnection: profiles[0].allowInsecureConnection,
      deploymentType: profiles[0].deploymentType,
      isIGA: profiles[0].isIGA,
      username: profiles[0].username ? profiles[0].username : null,
      password: profiles[0].encodedPassword
        ? await dataProtection.decrypt(profiles[0].encodedPassword)
        : null,
      logApiKey: profiles[0].logApiKey ? profiles[0].logApiKey : null,
      logApiSecret: profiles[0].encodedLogApiSecret
        ? await dataProtection.decrypt(profiles[0].encodedLogApiSecret)
        : null,
      authenticationService: profiles[0].authenticationService
        ? profiles[0].authenticationService
        : null,
      authenticationHeaderOverrides: await decodeHeaderOverrides(
        profiles[0],
        'authentication',
        dataProtection
      ),
      configurationHeaderOverrides: await decodeHeaderOverrides(
        profiles[0],
        'configuration',
        dataProtection
      ),
      adminClientId: profiles[0].adminClientId
        ? profiles[0].adminClientId
        : null,
      adminClientRedirectUri: profiles[0].adminClientRedirectUri
        ? profiles[0].adminClientRedirectUri
        : null,
      svcacctName: profiles[0].svcacctName ? profiles[0].svcacctName : null,
      svcacctId: profiles[0].svcacctId ? profiles[0].svcacctId : null,
      svcacctJwk: profiles[0].encodedSvcacctJwk
        ? await dataProtection.decrypt(profiles[0].encodedSvcacctJwk)
        : null,
      svcacctScope: profiles[0].svcacctScope ? profiles[0].svcacctScope : null,
      amsterPrivateKey: profiles[0].encodedAmsterPrivateKey
        ? await dataProtection.decrypt(profiles[0].encodedAmsterPrivateKey)
        : null,
      ...(hasPingOneData
        ? {
            pingOneEnvironmentId: profiles[0].pingOneEnvironmentId
              ? profiles[0].pingOneEnvironmentId
              : null,
            pingOneRegion: profiles[0].pingOneRegion
              ? profiles[0].pingOneRegion
              : null,
            pingOneClientId: profiles[0].pingOneClientId
              ? profiles[0].pingOneClientId
              : null,
            pingOneClientSecret: profiles[0].encodedPingOneClientSecret
              ? await dataProtection.decrypt(
                  profiles[0].encodedPingOneClientSecret
                )
              : null,
          }
        : {}),
      authMode: profiles[0].authMode,
      browserLoginClientId: profiles[0].browserLoginClientId
        ? profiles[0].browserLoginClientId
        : null,
      browserLoginScope: profiles[0].browserLoginScope
        ? profiles[0].browserLoginScope
        : null,
      preferredDeviceFlow: profiles[0].preferredDeviceFlow,
      defaultCredential: profiles[0].defaultCredential,
    };
    const secretKeys = new Set(
      Object.keys(profiles[0])
        .filter((key) => key.startsWith('encoded') && key.length > 7)
        .map((key) => key.charAt(7).toLowerCase() + key.slice(8))
    );
    debugMessage({
      message: `ConnectionProfileOps.getConnectionProfileByHost: retrieved connection profile for host '${removeUserInfo(host)}': ${JSON.stringify(
        {
          ...Object.fromEntries(
            Object.entries(connectionProfile).map(([key, value]) => [
              key,
              secretKeys.has(key) && value
                ? '<present>'
                : key === 'tenant' || key === 'idmHost'
                  ? removeUserInfo(value as string)
                  : value,
            ])
          ),
          authenticationHeaderOverrides: Object.fromEntries(
            Object.keys(connectionProfile.authenticationHeaderOverrides).map(
              (key) => [key, '<present>']
            )
          ),
          configurationHeaderOverrides: Object.fromEntries(
            Object.keys(connectionProfile.configurationHeaderOverrides).map(
              (key) => [key, '<present>']
            )
          ),
        },
        null,
        2
      )}`,
      state,
    });
    return connectionProfile;
  } catch (error) {
    throw new FrodoError(`Error decrypting connection profile`, error);
  }
}

/**
 * Get connection profile
 * @param {Object} params Params object
 * @param {State} params.state State object
 * @returns {Promise<ConnectionProfileInterface>} A promise resolving to a connection profile or null
 */
export async function getConnectionProfile({
  state,
}: {
  state: State;
}): Promise<ConnectionProfileInterface> {
  return getConnectionProfileByHost({ host: state.getHost(), state });
}

/**
 * Load a connection profile into library state
 * @param {Object} params Params object
 * @param {string} params.host AM host URL, unique substring, or alias
 * @param {State} params.state State object
 * @returns {Promise<boolean>} A promise resolving to true if successful
 */
export async function loadConnectionProfileByHost({
  host,
  state,
}: {
  host: string;
  state: State;
}): Promise<boolean> {
  const conn = await getConnectionProfileByHost({ host, state });
  state.setHost(conn.tenant);
  // What the profile says about how to reach its host and how to sign in to it is marked as of that host (the `true`):
  // another host does not get it, and the next profile that is loaded takes its place. What a caller set stays.
  // An environment variable goes ahead of the profile too, but its value is not copied into the state: a save would
  // take it for one that the caller set.
  const ownOrProfile = (
    name: 'idmHost' | 'adminClientId' | 'adminClientRedirectUri',
    variable: string,
    ofProfile: string
  ) =>
    settingOfHost(state.getState(), name, conn.tenant) ||
    (process.env[variable] ? undefined : ofProfile);
  state.setIdmHost(
    ownOrProfile('idmHost', 'FRODO_IDM_HOST', conn.idmHost),
    true
  );
  state.setAllowInsecureConnection(conn.allowInsecureConnection, true);
  // a type that a caller set, or that is known for this host, stays
  if (!state.getDeploymentType()) {
    state.setDeploymentType(conn.deploymentType, true);
  }
  // only Cloud has Identity Governance. Only a stored `true` is taken: a profile can hold a `false` that nobody found out, as a
  // status that was not known used to be saved as one. Every other status is left unknown, for the login to determine
  if (
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
    state.getIsIGA() === undefined &&
    conn.isIGA === true
  ) {
    state.setIsIGA(true);
  }
  state.setAdminClientId(
    ownOrProfile('adminClientId', 'FRODO_LOGIN_CLIENT_ID', conn.adminClientId),
    true
  );
  state.setAdminClientRedirectUri(
    ownOrProfile(
      'adminClientRedirectUri',
      'FRODO_LOGIN_REDIRECT_URI',
      conn.adminClientRedirectUri
    ),
    true
  );
  state.setUsername(conn.username);
  state.setPassword(conn.password);
  state.setLogApiKey(conn.logApiKey);
  state.setLogApiSecret(conn.logApiSecret);
  state.setPingOneEnvironmentId(conn.pingOneEnvironmentId);
  state.setPingOneRegion(conn.pingOneRegion);
  state.setPingOneClientId(conn.pingOneClientId);
  state.setPingOneClientSecret(conn.pingOneClientSecret);
  if (conn.authenticationService && !state.getAuthenticationService()) {
    state.setAuthenticationService(conn.authenticationService, true);
  }
  // the headers of a profile are of its host: they take the place of those of a
  // profile that was loaded before, and are not sent to any other host
  state.setAuthenticationHeaderOverrides(
    conn.authenticationHeaderOverrides ?? {},
    true
  );
  state.setConfigurationHeaderOverrides(
    conn.configurationHeaderOverrides ?? {},
    true
  );
  state.setServiceAccountId(conn.svcacctId);
  state.setServiceAccountJwk(conn.svcacctJwk);
  state.setServiceAccountScope(conn.svcacctScope);
  state.setAmsterPrivateKey(conn.amsterPrivateKey);
  if (conn.authMode) {
    state.setAuthMode(conn.authMode, true);
  }
  if (conn.browserLoginClientId) {
    state.setBrowserLoginClientId(conn.browserLoginClientId, true);
  }
  if (conn.browserLoginScope) {
    state.setBrowserLoginScope(conn.browserLoginScope, true);
  }
  if (conn.preferredDeviceFlow !== undefined) {
    state.setPreferredDeviceFlow(conn.preferredDeviceFlow, true);
  }
  if (conn.defaultCredential) {
    state.setPreferredCredential(conn.defaultCredential, true);
  }
  return true;
}

/**
 * Load a connection profile into library state
 * @param {Object} params Params object
 * @param {State} params.state State object
 * @returns {Promise<boolean>} A promise resolving to true if successful
 */
export async function loadConnectionProfile({
  state,
}: {
  state: State;
}): Promise<boolean> {
  return loadConnectionProfileByHost({ host: state.getHost(), state });
}

/** Every credential that a connection profile can store. */
const storedCredentials = Object.keys(
  CONNECTION_PROFILE_CREDENTIALS
) as StoredCredential[];

/** The credentials that the profile to be written holds and the saved one did not: new ones and changed ones. */
function addedCredentials(
  before: SecureConnectionProfileInterface,
  after: SecureConnectionProfileInterface
): StoredCredential[] {
  // a secret that did not change keeps its encrypted text, see encryptUnlessUnchanged
  return storedCredentials.filter((credential) =>
    CONNECTION_PROFILE_CREDENTIALS[credential].holds.some(
      (member) => after[member] && after[member] !== before[member]
    )
  );
}

/** Put back into the profile to be written what the saved one holds of some credentials. */
function withholdCredentials(
  profile: SecureConnectionProfileInterface,
  before: SecureConnectionProfileInterface,
  withheld: StoredCredential[]
): void {
  for (const credential of withheld) {
    for (const member of CONNECTION_PROFILE_CREDENTIALS[credential].writes) {
      if (ownMember(before, member) === undefined) delete profile[member];
      else
        (profile as unknown as Record<string, unknown>)[member] =
          before[member];
    }
  }
}

/** The refusal to save credentials, see `readCredentialStoragePolicy`. */
function credentialStorageRefusal(
  tenant: string,
  policy: CredentialStoragePolicy
): FrodoError {
  const list = policy.credentials.map(
    (credential) => CONNECTION_PROFILE_CREDENTIALS[credential].name
  );
  const what = [list.slice(0, -1).join(', the '), list.at(-1)]
    .filter(Boolean)
    .join(' and the ');
  const several = list.length > 1;
  const environment = policy.environment
    ? `the environment is '${policy.environment}', an upper environment`
    : 'the environment could not be determined, so it is treated as an upper environment';
  const error = new FrodoError(
    `The ${what} of ${removeUserInfo(tenant)} ${several ? 'are' : 'is'} not saved: ${environment}, and the master key that would encrypt ${several ? 'them' : 'it'} is a file on the local disk of this computer. Nothing was written.`,
    null,
    'CREDENTIAL_STORAGE_REFUSED'
  );
  error.credentialStorage = policy;
  return error;
}

/** The deployment type that a saved connection holds. */
function savedDeploymentType(
  profile: SecureConnectionProfileInterface | undefined
): string | undefined {
  return ownMember(profile, 'deploymentType') as string | undefined;
}

/** The one saved connection that a host names, read without decrypting anything; undefined when there is none. */
function findSavedProfile(
  host: string,
  state: State
): SecureConnectionProfileInterface | undefined {
  if (!host) return undefined;
  try {
    const filename = getConnectionProfilesPath({ state });
    if (!fs.statSync(filename, { throwIfNoEntry: false })) return undefined;
    const profiles: ConnectionsFileInterface = JSON.parse(
      fs.readFileSync(filename, 'utf8')
    );
    // the host itself wins over the others that hold it as a part
    if (ownMember(profiles, host)) return { ...profiles[host], tenant: host };
    const found = findConnectionProfiles({
      connectionProfiles: profiles,
      host,
      state,
    });
    return found.length === 1 ? found[0] : undefined;
  } catch {
    return undefined;
  }
}

/** The credentials that the state holds and the saved connection does not: what a save of the state would add. */
async function unsavedCredentials(
  saved: SecureConnectionProfileInterface | undefined,
  state: State
): Promise<StoredCredential[]> {
  const dataProtection = new DataProtection({
    pathToMasterKey: state.getMasterKeyPath(),
    state,
  });
  const differs = async (encoded: string | undefined, value: unknown) => {
    if (!value) return false;
    if (!encoded) return true;
    try {
      return !isDeepStrictEqual(await dataProtection.decrypt(encoded), value);
    } catch {
      return true;
    }
  };
  const logApiKey = state.getLogApiKey();
  const unsaved: Record<StoredCredential, boolean> = {
    user: await differs(saved?.encodedPassword, state.getPassword()),
    svcacct: await differs(
      saved?.encodedSvcacctJwk,
      state.getServiceAccountJwk()
    ),
    logApi:
      (!!logApiKey && logApiKey !== saved?.logApiKey) ||
      (await differs(saved?.encodedLogApiSecret, state.getLogApiSecret())),
    amster: await differs(
      saved?.encodedAmsterPrivateKey,
      state.getAmsterPrivateKey()
    ),
  };
  return storedCredentials.filter((credential) => unsaved[credential]);
}

/**
 * What the rule about saving credentials says for a connection, before anything
 * is created or saved. See `ConnectionProfile.readCredentialStoragePolicy`.
 * @param {object} params parameters
 * @param {string} params.host host url, unique substring, or alias
 * @param {StoredCredential[]} params.adding credentials that the caller is about to create and save
 * @param {boolean} params.accepting answer `restricted` also with nothing to save
 * @param {State} params.state library state
 * @returns {Promise<CredentialStoragePolicy>} what the rule says
 */
export async function readCredentialStoragePolicy({
  host,
  adding = [],
  accepting = false,
  state,
}: ReadCredentialStoragePolicyOptions & {
  host: string;
  state: State;
}): Promise<CredentialStoragePolicy> {
  const saved = findSavedProfile(host, state);
  return evaluateCredentialStorage({
    state,
    tenant: saved?.tenant ?? host,
    signedInHost: state.getHost(),
    profile: saved,
    deploymentType: state.getDeploymentType() || savedDeploymentType(saved),
    credentials: [
      ...new Set([...(await unsavedCredentials(saved, state)), ...adding]),
    ],
    accepting,
  });
}

/**
 * The credentials that a saved connection holds for an upper environment while
 * the master key is on the local disk. See
 * `ConnectionProfile.readStoredCredentialExposure`.
 * @param {object} params parameters
 * @param {string} params.host host url, unique substring, or alias
 * @param {State} params.state library state
 * @returns {Promise<StoredCredentialExposure | undefined>} undefined when there is nothing to tell
 */
export async function readStoredCredentialExposure({
  host,
  state,
}: {
  host: string;
  state: State;
}): Promise<StoredCredentialExposure | undefined> {
  const saved = findSavedProfile(host, state);
  if (!saved) return undefined;
  const deploymentType =
    state.getDeploymentType() || savedDeploymentType(saved);
  // a connection that an earlier save knew as a Cloud one stays one, whatever type is declared now
  if (
    deploymentType &&
    deploymentType !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
    savedDeploymentType(saved) !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
    !ownMember(saved, 'tierDisplayName')
  ) {
    return undefined;
  }
  const credentials = storedCredentials.filter((credential) => {
    const { holds, plain } = CONNECTION_PROFILE_CREDENTIALS[credential];
    return (
      [...holds, ...plain].some((member) => ownMember(saved, member)) ||
      // the accounts beside the own one of the profile have keys too
      (credential === 'svcacct' && !!saved.additionalServiceAccounts?.length)
    );
  });
  if (!credentials.length || readMasterKeyLocation(state) !== 'local-disk') {
    return undefined;
  }
  // the stored name first: a sign-in asks the tenant only for a connection that was saved before it was stored
  const environment =
    (ownMember(saved, 'tierDisplayName') as string) ||
    (
      await askEnvironment({
        state,
        signedInHost: state.getHost(),
        tenant: saved.tenant,
      })
    )?.name;
  if (!isUpperEnvironment(environment)) return undefined;
  return {
    tenant: removeUserInfo(saved.tenant),
    credentials,
    ...(environment && { environment }),
  };
}

/**
 * Save connection profile
 * @param {string} host host url for new profiles, unique substring or alias for existing profiles
 * @returns {Promise<boolean>} true if the operation succeeded, false otherwise
 */
export async function saveConnectionProfile({
  host,
  removeHeaderOverrides = [],
  automatic = false,
  state,
}: SaveConnectionProfileOptions & {
  host: string;
  state: State;
}): Promise<boolean> {
  try {
    debugMessage({
      message: `ConnectionProfileOps.saveConnectionProfile: start`,
      state,
    });
    const dataProtection = new DataProtection({
      pathToMasterKey: state.getMasterKeyPath(),
      state,
    });
    const filename = getConnectionProfilesPath({ state });
    debugMessage({
      message: `Saving connection profile in ${filename}`,
      state,
    });
    let profiles: ConnectionsFileInterface = {};
    let profile: SecureConnectionProfileInterface = { tenant: '' };
    // the host of the session, before it is replaced by the tenant of the profile
    const signedInHost = state.getHost();
    if (fs.statSync(filename, { throwIfNoEntry: false })) {
      const data = fs.readFileSync(filename, 'utf8');
      profiles = JSON.parse(data);

      // find tenant
      const found = findConnectionProfiles({
        connectionProfiles: profiles,
        host,
        state,
      });

      // replace tenant in session with real tenant url if necessary
      if (found.length === 1) {
        profile = found[0];
        state.setHost(profile.tenant);
        debugMessage({
          message: `Existing profile: ${removeUserInfo(profile.tenant)}`,
          state,
        });
      }

      // connection profile not found, validate host is a real URL
      if (found.length === 0) {
        if (isValidUrl(host)) {
          state.setHost(host);
          debugMessage({
            message: `New profile: ${removeUserInfo(host)}`,
            state,
          });
        } else {
          throw new FrodoError(
            `No existing profile found matching '${removeUserInfo(host)}'. Provide a valid URL as the host argument to create a new profile.`
          );
        }
      }
    } else {
      debugMessage({
        message: `New profiles file ${filename} with new profile ${removeUserInfo(host)}`,
        state,
      });
    }

    // what the profile holds now, to tell which credentials this save adds
    const before = { ...profile };

    // A save that nobody asked for writes only what the state holds itself. The getters give what an environment
    // variable gives where the state holds nothing, and what was set for one run would then be in the profile for
    // every later one.
    const held = state.getState();
    const heldSetting = <K extends HostSetting>(name: K) =>
      settingOfHost(held, name, state.getHost());
    const idmHost = automatic ? heldSetting('idmHost') : state.getIdmHost();
    const adminClientId = automatic
      ? heldSetting('adminClientId')
      : state.getAdminClientId();
    const adminClientRedirectUri = automatic
      ? heldSetting('adminClientRedirectUri')
      : state.getAdminClientRedirectUri();
    const authenticationService = automatic
      ? heldSetting('authenticationService')
      : state.getAuthenticationService();
    const username = automatic ? held.username : state.getUsername();
    const password = automatic ? held.password : state.getPassword();
    const logApiKey = automatic ? held.logApiKey : state.getLogApiKey();
    const logApiSecret = automatic
      ? held.logApiSecret
      : state.getLogApiSecret();
    const amsterPrivateKey = automatic
      ? held.amsterPrivateKey
      : state.getAmsterPrivateKey();
    // the ID and the key of a service account belong together: if only a variable gives one of them, neither is written
    const accountOfVariable =
      automatic &&
      ((!held.serviceAccountId && !!process.env.FRODO_SA_ID) ||
        (!held.serviceAccountJwk && !!process.env.FRODO_SA_JWK));
    const serviceAccountId = accountOfVariable
      ? undefined
      : state.getServiceAccountId();
    const serviceAccountJwk = accountOfVariable
      ? undefined
      : state.getServiceAccountJwk();
    // the environment, the region, the client ID and the client secret of a PingOne platform connection belong
    // together, the same way: if only a variable gives one of them, none of them is written (experimental, see core
    // 0019). Region is part of this guard too (not just resolved like an ordinary advanced setting): an explicit
    // region next to an environment ID that only a variable gives must not be written on its own, which would pair
    // the new region with the old, unrelated environment/client-id/secret that this save left untouched.
    const pingOneOfVariable =
      automatic &&
      ((!held.pingOneEnvironmentId && !!process.env.FRODO_PINGONE_ENV_ID) ||
        (!held.pingOneRegion && !!process.env.FRODO_PINGONE_REGION) ||
        (!held.pingOneClientId && !!process.env.FRODO_PINGONE_CLIENT_ID) ||
        (!held.pingOneClientSecret &&
          !!process.env.FRODO_PINGONE_CLIENT_SECRET));
    const pingOneEnvironmentId = pingOneOfVariable
      ? undefined
      : state.getPingOneEnvironmentId();
    const pingOneRegion = pingOneOfVariable
      ? undefined
      : state.getPingOneRegion();
    const pingOneClientId = pingOneOfVariable
      ? undefined
      : state.getPingOneClientId();
    const pingOneClientSecret = pingOneOfVariable
      ? undefined
      : state.getPingOneClientSecret();

    // idm host
    if (idmHost) profile.idmHost = idmHost;

    // alias
    if (state.getAlias()) {
      const alias = state.getAlias();
      // check for unique alias: the profile being updated may keep its own
      for (const existingTenant in profiles) {
        if (
          existingTenant !== profile.tenant &&
          profiles[existingTenant].alias === alias
        ) {
          throw new FrodoError(
            `Alias '${alias}' is already in use by connection profile '${existingTenant}'. Please use a unique alias.`
          );
        }
      }
      profile.alias = state.getAlias();
    }

    // allow insecure connection
    if (state.getAllowInsecureConnection())
      profile.allowInsecureConnection = state.getAllowInsecureConnection();

    // deployment type
    if (state.getDeploymentType())
      profile.deploymentType = state.getDeploymentType();

    // is IGA: only what was found out. A status that is not known would be saved as false and never be found out again
    if (
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
      state.getIsIGA() !== undefined &&
      !(automatic && ['true', 'false'].includes(process.env.FRODO_IGA))
    )
      profile.isIGA = state.getIsIGA();

    // admin client id
    if (adminClientId) profile.adminClientId = adminClientId;

    // admin client redirect uri
    if (adminClientRedirectUri)
      profile.adminClientRedirectUri = adminClientRedirectUri;

    // browser login — none of these are secrets, so no encoding needed.
    // A browser login never sets a password, so a browser-login profile
    // carries no encodedPassword. It does carry a username: the login
    // records the resolved subject via state.setUsername() (see
    // tryBrowserLogin in AuthenticateOps.ts), and the user account check
    // below saves it.
    //
    // profile.authMode is deliberately never written here anymore (frozen
    // legacy-read-only, see its own field comment) -- it used to mirror
    // whatever *ambient* per-invocation state.authMode happened to be
    // (true even for an unrelated command's --save, since --browser sets it
    // unconditionally), which is exactly what left a profile permanently
    // stuck defaulting to interactive login with no way to undo it. Client
    // id/scope are now gated on the *explicit*, persisted preferredCredential
    // instead, matching how defaultCredential below has always behaved.
    if (state.getPreferredCredential() === 'browser') {
      // a login without a client ID of its own takes the one of the variable as the client ID of the browser login
      const clientIdOfVariable =
        automatic &&
        state.getBrowserLoginClientId() === process.env.FRODO_LOGIN_CLIENT_ID &&
        adminClientId !== process.env.FRODO_LOGIN_CLIENT_ID;
      if (state.getBrowserLoginClientId() && !clientIdOfVariable)
        profile.browserLoginClientId = state.getBrowserLoginClientId();
      if (state.getBrowserLoginScope())
        profile.browserLoginScope = state.getBrowserLoginScope();
    }
    if (state.getPreferredDeviceFlow() !== undefined)
      profile.preferredDeviceFlow = state.getPreferredDeviceFlow();

    // preferred credential: never derived from what this session happened
    // to authenticate as — only ever written when the caller explicitly set
    // it (e.g. via --preferred-credential), so an unrelated save never
    // silently overwrites a previously-saved preference with nothing/
    // whatever credential this invocation used.
    if (state.getPreferredCredential())
      profile.defaultCredential = state.getPreferredCredential();

    // user account
    if (username) profile.username = username;
    if (password)
      profile.encodedPassword = await encryptUnlessUnchanged(
        dataProtection,
        profile.encodedPassword,
        password
      );

    // log API
    if (logApiKey) profile.logApiKey = logApiKey;
    if (logApiSecret)
      profile.encodedLogApiSecret = await encryptUnlessUnchanged(
        dataProtection,
        profile.encodedLogApiSecret,
        logApiSecret
      );

    // service account
    if (serviceAccountId) {
      profile.svcacctId = serviceAccountId;
      if (state.getBearerToken()) {
        profile.svcacctName = (
          await getServiceAccount({ serviceAccountId, state })
        ).name;
      }
    }
    if (serviceAccountJwk) {
      profile.encodedSvcacctJwk = await encryptUnlessUnchanged(
        dataProtection,
        profile.encodedSvcacctJwk,
        serviceAccountJwk
      );
    }
    if (
      state.getUseBearerTokenForAmApis() &&
      state.getBearerTokenMeta() &&
      state.getBearerTokenMeta().scope !== profile.svcacctScope &&
      // the scopes of an account that is not saved say nothing about the one of the profile
      (!accountOfVariable || state.getServiceAccountId() === profile.svcacctId)
    ) {
      profile.svcacctScope = state.getBearerTokenMeta().scope;
    }
    // update existing service account profile
    if (state.getBearerToken() && profile.svcacctId && !profile.svcacctName) {
      profile.svcacctName = (
        await getServiceAccount({ serviceAccountId: profile.svcacctId, state })
      ).name;
      debugMessage({
        message: `ConnectionProfileOps.saveConnectionProfile: added missing service account name`,
        state,
      });
    }

    // Amster account
    if (amsterPrivateKey) {
      profile.encodedAmsterPrivateKey = await encryptUnlessUnchanged(
        dataProtection,
        profile.encodedAmsterPrivateKey,
        amsterPrivateKey
      );
    }

    // PingOne platform connection (experimental, see core 0019). The environment ID and the client ID are not
    // secrets, like adminClientId above; the client secret is encrypted like the other credentials. Deliberately not
    // run through the upper-environment credential storage rule above (core 0039, proposed): that rule has no
    // equivalent tier detection for a PingOne environment, only for the Cloud-hosted AM tenant deployment type — see
    // the PR description for this deferred, open question.
    if (pingOneEnvironmentId)
      profile.pingOneEnvironmentId = pingOneEnvironmentId;
    if (pingOneRegion) profile.pingOneRegion = pingOneRegion;
    if (pingOneClientId) profile.pingOneClientId = pingOneClientId;
    if (pingOneClientSecret)
      profile.encodedPingOneClientSecret = await encryptUnlessUnchanged(
        dataProtection,
        profile.encodedPingOneClientSecret,
        pingOneClientSecret
      );

    // advanced settings
    if (authenticationService) {
      profile.authenticationService = authenticationService;
      debugMessage({
        message:
          'Advanced setting: Authentication Service: ' + authenticationService,
        state,
      });
    }
    // The values of the header overrides are secrets: stored encrypted (see
    // SecureConnectionProfileInterface). Only the names are ever logged. Only
    // what was set on the state is saved, never what an environment variable
    // gives, see headerOverridesSetOn.
    for (const [kind, label] of [
      ['authentication', 'Authentication'],
      ['configuration', 'Configuration'],
    ] as const) {
      if (removeHeaderOverrides.includes(kind)) {
        delete profile[headerOverridesFields[kind].encoded];
        delete profile[headerOverridesFields[kind].plain];
        continue;
      }
      const overrides = headerOverridesSetOn(state, kind);
      if (Object.keys(overrides).length) {
        debugMessage({
          message: `Advanced setting: ${label} Header Overrides: `,
          state,
        });
        debugMessage({ message: Object.keys(overrides).join(', '), state });
      }
      await encodeHeaderOverrides(profile, kind, overrides, dataProtection);
    }

    // The rule about saving credentials, before anything is written. A save that nobody asked for leaves out what it
    // may not add and writes the rest.
    const added = addedCredentials(before, profile);
    const verdict = await evaluateCredentialStorage({
      state,
      tenant: state.getHost(),
      signedInHost,
      profile: before,
      deploymentType: state.getDeploymentType() || savedDeploymentType(profile),
      credentials: added,
      refresh: !automatic,
    });
    if (verdict.environment) profile.tierDisplayName = verdict.environment;
    if (verdict.restricted && !verdict.accepted) {
      if (state.getAllowLocalMasterKey()) {
        profile.allowLocalMasterKey = true;
      } else if (added.length) {
        if (!automatic)
          throw credentialStorageRefusal(state.getHost(), verdict);
        withholdCredentials(profile, before, added);
        debugMessage({
          message: `ConnectionProfileOps.saveConnectionProfile: not adding ${added.join(', ')} to an upper environment while the master key is on the local disk`,
          state,
        });
      }
    }

    // remove the helper key 'tenant'
    delete profile.tenant;

    // Update this one profile in the file as it is now, not in the copy read
    // at the start: other processes may have saved other profiles meanwhile.
    try {
      updateConnectionProfilesFile({
        filename,
        serialize: (profiles) => `${stringify(profiles)}\n`,
        update: (current) => {
          current[state.getHost()] = profile;
          return Object.keys(current)
            .sort()
            .reduce((obj, key) => {
              obj[key] = current[key];
              return obj;
            }, {});
        },
      });
    } catch (error) {
      // a file that cannot be parsed is reported; a failed write is not
      if (error instanceof FrodoError) throw error;
      printMessage({
        message: `ERROR - can't save ${filename}`,
        type: 'error',
        state,
      });
      debugMessage({
        message: `ConnectionProfileOps.saveConnectionProfile: end [false]`,
        state,
      });
      return false;
    }
    debugMessage({
      message: `Saved connection profile ${removeUserInfo(state.getHost())} in ${filename}`,
      state,
    });
    debugMessage({
      message: `ConnectionProfileOps.saveConnectionProfile: end [true]`,
      state,
    });
    return true;
  } catch (error) {
    // a refusal says itself what it is
    if (error.code === 'CREDENTIAL_STORAGE_REFUSED') throw error;
    throw new FrodoError(`Error saving connection profile`, error);
  }
}

/**
 * Sets alias for existing connection profile
 * @param {string} host host url for new profiles, unique substring or alias for existing profiles
 * @param {string} alias alias to be assigned to connection profile
 * @param {State} state library state
 */
export function setConnectionProfileAlias({
  host,
  alias,
  state,
}: {
  host: string;
  alias: string;
  state: State;
}) {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  let tenant: string | undefined;
  updateConnectionProfilesFile({
    filename,
    update: (connectionsData) => {
      const profiles = findConnectionProfiles({
        connectionProfiles: connectionsData,
        host,
        state,
      });
      if (profiles.length === 0) {
        throw new FrodoError(
          `No connection profile found matching '${removeUserInfo(host)}'`
        );
      }
      if (profiles.length > 1) {
        throw new FrodoError(
          `Multiple matching connection profiles found matching '${removeUserInfo(host)}':\n  - ${profiles
            .map((profile) => removeUserInfo(profile.tenant))
            .join(
              '\n  - '
            )}\nSpecify a sub-string uniquely identifying a single connection profile host URL.`
        );
      }
      tenant = profiles[0].tenant;
      for (const existingTenant in connectionsData) {
        if (
          existingTenant !== tenant &&
          connectionsData[existingTenant].alias === alias
        ) {
          throw new FrodoError(
            `Alias '${alias}' is already in use by connection profile '${existingTenant}'. Please use a unique alias.`
          );
        }
      }
      connectionsData[tenant].alias = alias;
    },
  });
  debugMessage({
    message: `Alias '${alias}' has been set for connection profile '${removeUserInfo(tenant)}'`,
    state,
  });
}

/**
 * Deletes the alias of an existing connection profile
 * @param {string} host unique substring or alias of an existing profile
 * @param {State} state library state
 */
export function deleteConnectionProfileAlias({
  host,
  state,
}: {
  host: string;
  state: State;
}) {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  let tenant: string | undefined;
  let alias: string | undefined;
  updateConnectionProfilesFile({
    filename,
    update: (connectionsData) => {
      const profiles = findConnectionProfiles({
        connectionProfiles: connectionsData,
        host,
        state,
      });
      if (profiles.length === 0) {
        throw new FrodoError(
          `No connection profile found matching '${removeUserInfo(host)}'`
        );
      }
      if (profiles.length > 1) {
        throw new FrodoError(
          `Multiple matching connection profiles found matching '${removeUserInfo(host)}':\n - ${profiles
            .map((profile) => removeUserInfo(profile.tenant))
            .join('\n - ')}\nUse a more specific identifier or alias.`
        );
      }
      tenant = profiles[0].tenant;
      if (!connectionsData[tenant].alias) {
        throw new FrodoError(
          `No alias is set for connection profile '${removeUserInfo(tenant)}'`
        );
      }
      alias = connectionsData[tenant].alias;
      delete connectionsData[tenant].alias;
    },
  });
  debugMessage({
    message: `Alias '${alias}' has been deleted for connection profile '${removeUserInfo(tenant)}'.`,
    state,
  });
}

/**
 * Delete connection profile
 * @param {String} host host tenant, host url, unique substring, or alias
 */
export function deleteConnectionProfile({
  host,
  state,
}: {
  host: string;
  state: State;
}) {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  updateConnectionProfilesFile({
    filename,
    update: (connectionsData) => {
      const profiles = findConnectionProfiles({
        connectionProfiles: connectionsData,
        host,
        state,
      });
      if (profiles.length == 0) {
        throw new FrodoError(
          `No connection profile found matching '${removeUserInfo(host)}'`
        );
      }
      if (profiles.length > 1) {
        throw new FrodoError(
          `Multiple matching connection profiles found matching '${removeUserInfo(host)}':\n  - ${profiles
            .map((profile) => removeUserInfo(profile.tenant))
            .join(
              '\n  - '
            )}\nSpecify a sub-string uniquely identifying a single connection profile host URL.`
        );
      }
      delete connectionsData[profiles[0].tenant];
    },
  });
}

/**
 * Create a new service account using auto-generated parameters
 * @returns {Promise<IdObjectSkeletonInterface>} A promise resolving to a service account object
 */
export async function addNewServiceAccount({
  state,
}: {
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    debugMessage({
      message: `ConnectionProfileOps.addNewServiceAccount: start`,
      state,
    });
    // refused before anything is made in the tenant: the key of the account could not be saved
    const verdict = await readCredentialStoragePolicy({
      host: state.getHost(),
      adding: ['svcacct'],
      state,
    });
    if (verdict.refused) {
      throw credentialStorageRefusal(state.getHost(), verdict);
    }
    const name = `frodo-${state.getUsername()}-${new Date().toISOString()}`;
    debugMessage({
      message: `ConnectionProfileOps.addNewServiceAccount: name=${name}...`,
      state,
    });
    const description = null;
    const availableScopes = (await readServiceAccountScopes({
      flatten: true,
      state,
    })) as string[];
    const scope = SERVICE_ACCOUNT_DEFAULT_SCOPES.filter((scope) =>
      availableScopes.includes(scope)
    );
    const jwkPrivate = await createJwkRsa();
    const jwkPublic = await getJwkRsaPublic(jwkPrivate);
    const jwks = createJwks(jwkPublic);
    const sa = await createServiceAccount({
      name,
      description,
      accountStatus: 'active',
      scopes: scope,
      jwks,
      state,
    });
    debugMessage({
      message: `ConnectionProfileOps.addNewServiceAccount: id=${sa._id}`,
      state,
    });
    state.setServiceAccountId(sa._id);
    state.setServiceAccountJwk(jwkPrivate);
    debugMessage({
      message: `ConnectionProfileOps.addNewServiceAccount: end`,
      state,
    });
    return sa;
  } catch (error) {
    if (error.code === 'CREDENTIAL_STORAGE_REFUSED') throw error;
    throw new FrodoError(`Error creating new service account`, error);
  }
}

/**
 * Resolves `host` to exactly one connection profile's raw (on-disk,
 * still-encrypted) record and tenant key, reading the connection profiles
 * file directly. Shared by the additional-service-account functions below —
 * unlike the primary service account (whose fields ride along with
 * whatever this session authenticated as, via `state`), these are managed
 * directly by explicit parameters, independent of any active session.
 */
function resolveSingleTenant({
  connectionsData,
  host,
  state,
}: {
  connectionsData: ConnectionsFileInterface;
  host: string;
  state: State;
}): string {
  const profiles = findConnectionProfiles({
    connectionProfiles: connectionsData,
    host,
    state,
  });
  if (profiles.length === 0) {
    throw new FrodoError(
      `No connection profile found matching '${removeUserInfo(host)}'`
    );
  }
  if (profiles.length > 1) {
    throw new FrodoError(
      `Multiple matching connection profiles found matching '${removeUserInfo(host)}':\n  - ${profiles
        .map((profile) => removeUserInfo(profile.tenant))
        .join(
          '\n  - '
        )}\nSpecify a sub-string uniquely identifying a single connection profile host URL.`
    );
  }
  return profiles[0].tenant;
}

function loadSingleProfileForHost({
  host,
  state,
}: {
  host: string;
  state: State;
}): { connectionsData: ConnectionsFileInterface; tenant: string } {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  const connectionsData: ConnectionsFileInterface = JSON.parse(
    fs.readFileSync(filename, 'utf8')
  );
  return {
    connectionsData,
    tenant: resolveSingleTenant({ connectionsData, host, state }),
  };
}

/**
 * Adds a named, independently-addressable service account to a connection
 * profile, alongside (not instead of) the profile's own single primary
 * service account. Built for the MCP HTTP transport's claim-to-credential
 * mapping ("shared mode"): an operator pre-provisions one or more named
 * service accounts with different privilege levels, and a claim in an
 * external caller's token selects which one a session should use, by name.
 *
 * @throws {FrodoError} when `name` is already used by another additional
 * service account on this profile — names must be unique within a profile
 * so they're a reliable, unambiguous addressing key.
 */
export async function addAdditionalServiceAccount({
  host,
  name,
  svcacctId,
  svcacctJwk,
  svcacctScope,
  state,
}: {
  host: string;
  name: string;
  svcacctId: string;
  svcacctJwk: JwkPrivate;
  svcacctScope?: string;
  state: State;
}): Promise<void> {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  const dataProtection = new DataProtection({
    pathToMasterKey: state.getMasterKeyPath(),
    state,
  });
  const before = loadSingleProfileForHost({ host, state });
  const profile = before.connectionsData[before.tenant];
  const verdict = await evaluateCredentialStorage({
    state,
    tenant: before.tenant,
    signedInHost: state.getHost(),
    profile,
    deploymentType: state.getDeploymentType() || savedDeploymentType(profile),
    credentials: ['svcacct'],
  });
  if (verdict.refused) {
    throw credentialStorageRefusal(before.tenant, verdict);
  }
  // encrypt before the file is locked: the lock is never held while waiting
  const encodedSvcacctJwk = await dataProtection.encrypt(svcacctJwk);
  let tenant: string | undefined;
  updateConnectionProfilesFile({
    filename,
    update: (connectionsData) => {
      tenant = resolveSingleTenant({ connectionsData, host, state });
      const existing = connectionsData[tenant].additionalServiceAccounts ?? [];
      if (existing.some((sa) => sa.name === name)) {
        throw new FrodoError(
          `An additional service account named '${name}' already exists on connection profile '${removeUserInfo(tenant)}'. Remove it first, or choose a different name.`
        );
      }
      existing.push({
        name,
        svcacctId,
        encodedSvcacctJwk,
        svcacctScope: svcacctScope ?? null,
      });
      connectionsData[tenant].additionalServiceAccounts = existing;
      if (verdict.environment) {
        connectionsData[tenant].tierDisplayName = verdict.environment;
      }
      if (verdict.restricted && state.getAllowLocalMasterKey()) {
        connectionsData[tenant].allowLocalMasterKey = true;
      }
    },
  });
  debugMessage({
    message: `ConnectionProfileOps.addAdditionalServiceAccount: added '${name}' to connection profile '${removeUserInfo(tenant)}'`,
    state,
  });
}

/**
 * Removes a named additional service account from a connection profile.
 * @throws {FrodoError} when no additional service account with that name exists.
 */
export function removeAdditionalServiceAccount({
  host,
  name,
  state,
}: {
  host: string;
  name: string;
  state: State;
}): void {
  const filename = getConnectionProfilesPath({ state });
  if (!fs.statSync(filename, { throwIfNoEntry: false })) {
    throw new FrodoError(`Connection profiles file ${filename} not found`);
  }
  let tenant: string | undefined;
  updateConnectionProfilesFile({
    filename,
    update: (connectionsData) => {
      tenant = resolveSingleTenant({ connectionsData, host, state });
      const existing = connectionsData[tenant].additionalServiceAccounts ?? [];
      const index = existing.findIndex((sa) => sa.name === name);
      if (index === -1) {
        throw new FrodoError(
          `No additional service account named '${name}' found on connection profile '${removeUserInfo(tenant)}'.`
        );
      }
      existing.splice(index, 1);
      connectionsData[tenant].additionalServiceAccounts = existing;
    },
  });
  debugMessage({
    message: `ConnectionProfileOps.removeAdditionalServiceAccount: removed '${name}' from connection profile '${removeUserInfo(tenant)}'`,
    state,
  });
}

/**
 * Lists the additional service accounts on a connection profile, without
 * decrypting their JWKs (matching `conn list`'s no-secrets-by-default
 * convention — see {@link getAdditionalServiceAccount} for the decrypted
 * single-entry form).
 */
export function listAdditionalServiceAccounts({
  host,
  state,
}: {
  host: string;
  state: State;
}): Pick<
  AdditionalServiceAccountInterface,
  'name' | 'svcacctId' | 'svcacctScope'
>[] {
  const { connectionsData, tenant } = loadSingleProfileForHost({
    host,
    state,
  });
  return (connectionsData[tenant].additionalServiceAccounts ?? []).map(
    (sa) => ({
      name: sa.name,
      svcacctId: sa.svcacctId,
      svcacctScope: sa.svcacctScope ?? null,
    })
  );
}

/**
 * Gets one named additional service account from a connection profile,
 * with its JWK decrypted — used both by `conn service-account describe
 * --show-secrets` and by the MCP HTTP transport's claim-to-credential
 * resolution ("shared mode").
 * @throws {FrodoError} when no additional service account with that name exists.
 */
export async function getAdditionalServiceAccount({
  host,
  name,
  state,
}: {
  host: string;
  name: string;
  state: State;
}): Promise<AdditionalServiceAccountInterface> {
  const { connectionsData, tenant } = loadSingleProfileForHost({
    host,
    state,
  });
  const found = (connectionsData[tenant].additionalServiceAccounts ?? []).find(
    (sa) => sa.name === name
  );
  if (!found) {
    throw new FrodoError(
      `No additional service account named '${name}' found on connection profile '${removeUserInfo(tenant)}'.`
    );
  }
  const dataProtection = new DataProtection({
    pathToMasterKey: state.getMasterKeyPath(),
    state,
  });
  return {
    name: found.name,
    svcacctId: found.svcacctId,
    svcacctJwk: await dataProtection.decrypt(found.encodedSvcacctJwk),
    svcacctScope: found.svcacctScope ?? null,
  };
}
