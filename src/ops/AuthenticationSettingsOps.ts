import {
  getAuthenticationSettings as _getAuthenticationSettings,
  putAuthenticationSettings as _putAuthenticationSettings,
  type AuthenticationSettingsSkeleton,
} from '../api/AuthenticationSettingsApi';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { isEncryptedValue } from '../utils/secrets/ReplaceSecrets';
import {
  SHARED_SECRET_PLACES,
  STOCK_REFERENCES,
} from '../utils/secrets/SecretPlaces';
import {
  SECRET_REFERENCE,
  WHOLE_REFERENCE,
} from '../utils/secrets/SecretShapes';
import { FrodoError } from './FrodoError';
import { listedRealm } from './internal/FileSetEngine';
import {
  objectOfAnswer,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import {
  mergeAndWriteRealmSingletons,
  mergeRealmSingletons,
  readAndSplitRealmSingletons,
  splitRealmSingletons,
  type RealmSingletonFile,
  type RealmSingletonRead,
  type RealmSingletonSpec,
} from './internal/RealmSingletonEngine';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import { getRealms } from './RealmOps';

export type AuthenticationSettings = {
  /**
   * Read authentication settings. A realm that the deployment does not offer authentication settings in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE: it does not answer null. An answer that is not an object fails as well.
   * @param {boolean} globalConfig true if global authentication settings is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsSkeleton>} a promise that resolves an authentication settings object
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer authentication settings; without a code if the request fails or the answer is not an object
   */
  readAuthenticationSettings(
    globalConfig?: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
  /**
   * Update authentication settings
   * @param {AuthenticationSettingsSkeleton} settings authentication settings data
   * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsSkeleton>} a promise that resolves an authentication settings object
   */
  updateAuthenticationSettings(
    settings: AuthenticationSettingsSkeleton,
    globalConfig?: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
  /**
   * Export authentication settings. A realm that the deployment does not offer authentication settings in has none to export: the export holds none (`authentication` is null), and nothing is reported.
   * @param {boolean} globalConfig true if global authentication settings is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsExportInterface>} a promise that resolves to an AuthenticationSettingsExportInterface object
   */
  exportAuthenticationSettings(
    globalConfig?: boolean
  ): Promise<AuthenticationSettingsExportInterface>;
  /**
   * Import authentication settings
   * @param {AuthenticationSettingsExportInterface} importData import data
   * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
   */
  importAuthenticationSettings(
    importData: AuthenticationSettingsExportInterface,
    globalConfig?: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
  /**
   * Pull the authentication settings of the realms (the settings of the realm, which the registry of the configuration types calls `authn`: the post-authentication processing, the security settings, the trees, the account lockout and the rest of the core settings of a realm) as a file set. The file set holds one file for each realm, `realms/<realm folder>/realm-config/authentication.json`, the folder of the root realm being `root`. The set owns no folder: the folder `realm-config` of a realm holds the files of other types too. The pull reads the list of realms first (unless one realm was asked for), then the settings of each realm in the order of the list, one request for each, as the tenant has them; it never reads the global settings. The file keeps `_rev`, leaves out the modified properties, keeps the keys in order and has every `${` escaped, so that a push reads it as text. What cannot be read or written is a finding and not an error, so one realm that cannot be read does not stop the others: it is a finding of the kind `unreadable` that names the realm folder and holds the cause (the error, the request that failed and what the tenant said, on one line, with every control character escaped and the text cut), the realm leaves no file, and the other realms are pulled. A realm that does not offer authentication settings (the tenant answers that the operation is not available in PingOne Advanced Identity Cloud) is a finding of the kind `notice`, and not a failure: the realm leaves no file and the pull goes on. A realm that is not a name (`refused`, and no request is sent for it), an answer that is not an object (`unreadable`) and a file name that another realm has on a file system that ignores case (`collision`) are findings too. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), with the status, and nothing else is read. The root realm of a Cloud deployment has no authentication settings of its own to pull: it is left out of the list of realms, and when it was asked for the answer is one `notice` finding and no request. The id of a finding is the folder of the realm. A secret is never written in the clear, as secrets are never exported in the clear: where the shared secret of the realm (`security.sharedSecret`), the shared secret of the defaults (`defaults.security.sharedSecret`) or a member that is named like a secret holds a text that is not empty and not a reference (`&{name}`, a name of letters, digits, dots, hyphens and underscores), the file has the placeholder of a variable (`${AUTHN_<REALM>_...}`) in its place and the pull says so with a finding of the kind `notice`, which names the place and never shows the value. A value that a variable cannot stand for (a number) makes the pull write no file for that realm and give one finding of the kind `refused`. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullAuthenticationSettingsConfig(realm?: string): Promise<PullResult>;
  /**
   * Push the authentication settings of the realms from a file set: for each realm, read its file (`realms/<realm folder>/realm-config/authentication.json`, and no other file of the folder), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), leave out `_rev` and put the settings with one request for each realm, in the order of the realm folders. The realms are the realm that was asked for, or every realm folder of the file set: no request asks the tenant for its realms, so a folder for a realm that the tenant does not have is pushed too. The global settings are never written. A realm folder that has no file is skipped with a note, and no request; a realm that was asked for and has no file fails. A file that cannot be used, and settings that the tenant refuses, are the error of their outcome, and the push does not throw for it: the other realms are pushed. The root realm of a Cloud deployment is never pushed. The id of an outcome is the folder of the realm, or the path of the file when it could not be used. A secret is never taken from a file in the clear: the shared secret of the realm, `security.sharedSecret`, and the shared secret of the defaults, `defaults.security.sharedSecret`, as the file holds them before its placeholders are filled, have to be absent, `null`, a reference to a secret (`&{name}`), the placeholder of a variable (`${NAME}`, which a pull writes in the place of a secret) or an object of those, such as `{ "$string": "&{name}" }`. A file that holds anything else fails with no request, and the error names the place and never shows the value.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm folder of the file set when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each realm that was visited, in the order of the realm folders: the folder of the realm (the path of the file when it could not be used), the error if there was one, and the note when the realm was skipped
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushAuthenticationSettingsConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
};

export default (state: State): AuthenticationSettings => {
  return {
    async readAuthenticationSettings(globalConfig = false) {
      return readAuthenticationSettings({ state, globalConfig });
    },
    async updateAuthenticationSettings(
      settings: AuthenticationSettingsSkeleton,
      globalConfig = false
    ) {
      return updateAuthenticationSettings({
        settings,
        globalConfig,
        state,
      });
    },
    async exportAuthenticationSettings(
      globalConfig = false
    ): Promise<AuthenticationSettingsExportInterface> {
      return exportAuthenticationSettings({ state, globalConfig });
    },
    async importAuthenticationSettings(
      importData: AuthenticationSettingsExportInterface,
      globalConfig = false
    ): Promise<AuthenticationSettingsSkeleton> {
      return importAuthenticationSettings({ importData, globalConfig, state });
    },
    async pullAuthenticationSettingsConfig(
      realm?: string
    ): Promise<PullResult> {
      return pullAuthenticationSettingsConfig({ realm, state });
    },
    async pushAuthenticationSettingsConfig(
      reader: FileSetReader,
      realm?: string
    ): Promise<PushOutcome[]> {
      return pushAuthenticationSettingsConfig({ reader, realm, state });
    },
  };
};

export interface AuthenticationSettingsExportInterface {
  meta?: ExportMetaData;
  authentication: AuthenticationSettingsSkeleton;
}

/**
 * Create an empty authentication settings export template
 * @returns {AuthenticationSettingsExportInterface} an empty authentication settings export template
 */
export function createAuthenticationSettingsExportTemplate({
  state,
}: {
  state: State;
}): AuthenticationSettingsExportInterface {
  return {
    meta: getMetadata({ state }),
    authentication: {},
  } as AuthenticationSettingsExportInterface;
}

/**
 * Read authentication settings. A realm that the deployment does not offer authentication settings in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with null.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise} a promise that resolves to an object containing an array of authentication settingss
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer authentication settings; without a code if the request fails or the answer is not an object
 */
export async function readAuthenticationSettings({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AuthenticationSettingsSkeleton> {
  try {
    return objectOfAnswer<AuthenticationSettingsSkeleton>(
      await _getAuthenticationSettings({ state, globalConfig }),
      'authentication settings'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

export async function updateAuthenticationSettings({
  settings,
  globalConfig = false,
  state,
}: {
  settings: AuthenticationSettingsSkeleton;
  globalConfig: boolean;
  state: State;
}): Promise<AuthenticationSettingsSkeleton> {
  try {
    debugMessage({
      message: `AuthenticationSettingsOps.updateAuthenticationSettings: start`,
      state,
    });
    const response = await _putAuthenticationSettings({
      settings,
      globalConfig,
      state,
    });
    debugMessage({
      message: `AuthenticationSettingsOps.updateAuthenticationSettings: end`,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

/**
 * Export authentication settings. A realm that the deployment does not offer authentication settings in has none to export: the export holds none (`authentication` is null), and a debug message says that the read was skipped.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AuthenticationSettingsExportInterface>} a promise that resolves to a AuthenticationSettingsExportInterface object
 */
export async function exportAuthenticationSettings({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AuthenticationSettingsExportInterface> {
  try {
    debugMessage({
      message: `AuthenticationSettingsOps.exportAuthenticationSettings: start`,
      state,
    });
    // a realm that does not offer authentication settings has none to export
    const settingsData = await skipWhenNotAvailable({
      run: () => readAuthenticationSettings({ state, globalConfig }),
      fallback: null as AuthenticationSettingsSkeleton | null,
      caller: 'AuthenticationSettingsOps.exportAuthenticationSettings',
      what: 'reading the authentication settings',
      state,
    });
    const exportData = createAuthenticationSettingsExportTemplate({ state });
    exportData.authentication = settingsData;
    debugMessage({
      message: `AuthenticationSettingsOps.exportAuthenticationSettings: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

/**
 * Import authentication settings
 * @param {AuthenticationSettingsExportInterface} importData import data
 * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AuthenticationSettingsSkeleton>} a promise resolving to a authentication settings object
 */
export async function importAuthenticationSettings({
  importData,
  globalConfig,
  state,
}: {
  importData: AuthenticationSettingsExportInterface;
  globalConfig: boolean;
  state: State;
}): Promise<AuthenticationSettingsSkeleton> {
  let response;
  try {
    response = await updateAuthenticationSettings({
      settings: importData.authentication,
      globalConfig,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

// ── The authentication settings as a file set ───────────────────────────────────────────────────────────────────────
//
// The settings of a realm, which the registry of the configuration types calls `authn`: one object in every realm, at
// `realms/<realm folder>/realm-config/authentication.json`, so it is split, merged, pulled and pushed by the functions of the
// engine for such types (`internal/RealmSingletonEngine.ts`). This module says what is its own: the path of the file, that the
// object holds no id that a file name or a realm could change, that the set owns no folder (the folder `realm-config` holds the
// files of other types), and the rule about the shared secrets, which a push holds a file to. The files keep `_rev`; a
// push leaves it out.

/**
 * The authentication settings in the registry of the configuration types. It is the 3rd type of the full pull and the 26th of the
 * list of static types that the full static pull and push share (the 3rd and the 26th in tens). Static, and one object in every
 * realm. It is offered by every deployment, but the root realm of a Cloud deployment, which has none of its own.
 */
export const authenticationSettingsConfigType: ConfigTypeDescriptor = {
  key: 'authn',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 30,
  importOrder: 260,
  pull: pullAuthenticationSettingsConfig,
  push: pushAuthenticationSettingsConfig,
  secrets: 'replace',
};

/** Whether a value is a JSON object: not `null`, not a list. */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether a shared secret is fit to be written: `null`, a reference to a secret as a text, or an object that has the reference
 * as the text of its only member, `$string`.
 * @param {unknown} value what the place holds
 * @returns {boolean} true if the value is `null` or a reference, false for anything else
 */
function isReferenceOrNothing(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value === 'string') return SECRET_REFERENCE.test(value);
  if (!isObject(value)) return false;
  // `$string` as the only member: with one member that is a text, the member is `$string`
  return (
    Object.keys(value).length === 1 &&
    typeof value.$string === 'string' &&
    SECRET_REFERENCE.test(value.$string)
  );
}

/**
 * The rule about the shared secrets of the settings of a realm that are written to the tenant as a whole object (by a mitigation
 * of the security checks): one in the clear is never sent (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md,
 * secrets are never exported in the clear). A pull of a file set writes a variable for a secret, and a push of one fills it: see
 * the rule for secrets of `utils/secrets/PullRule.ts`. The two places are looked at, `security.sharedSecret` and
 * `defaults.security.sharedSecret`, and nothing else is: a place whose parent is not there (or is not an object) has no secret. A
 * secret has to be absent, `null`, `&{name}` or `{ "$string": "&{name}" }`; anything else (a text, a number, a list, an object
 * of another shape, a reference with a default, a reference with text around it) is refused.
 * @param {Record<string, unknown>} settings the settings of a realm, as they are written to the tenant
 * @returns {string | undefined} the sentence that names every place that is refused and never shows a value, or undefined when none is
 * @internal
 */
export function refuseSharedSecretInTheClear(
  settings: Record<string, unknown>
): string | undefined {
  const refused: string[] = [];
  for (const names of SHARED_SECRET_PLACES) {
    let holder: unknown = settings;
    for (const name of names.slice(0, -1)) {
      holder = isObject(holder) ? holder[name] : undefined;
    }
    const last = names[names.length - 1];
    if (
      isObject(holder) &&
      Object.hasOwn(holder, last) &&
      !isReferenceOrNothing(holder[last])
    ) {
      refused.push(`\`${names.join('.')}\``);
    }
  }
  if (refused.length === 0) return undefined;
  const places =
    refused.length === 1
      ? `The member ${refused[0]} holds a value that is`
      : `The members ${refused.join(' and ')} hold values that are`;
  return `${places} neither null nor a reference to a secret (&{name} or { "$string": "&{name}" }): a secret is never written in the clear.`;
}

/**
 * Whether what a file holds at the place of a shared secret holds no secret in the clear: what a pull writes there, a reference,
 * a placeholder that a push fills (a placeholder for a whole value is read as `null`), nothing, or an encrypted value, and
 * nothing but those in an object or a list.
 */
function holdsNoClearSecret(value: unknown): boolean {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') {
    return (
      value === '' ||
      // a reference, a variable, or a `${NAME}` that the tenant holds, which a pull writes escaped (`\\${NAME}`)
      WHOLE_REFERENCE.test(value.startsWith('\\$') ? value.slice(1) : value) ||
      STOCK_REFERENCES.includes(value)
    );
  }
  if (typeof value !== 'object') return false;
  return (
    isEncryptedValue(value) || Object.values(value).every(holdsNoClearSecret)
  );
}

/**
 * The rule of a push about the shared secrets of a file of the settings of a realm, as the file holds it: a shared secret is
 * never taken from a file in the clear, and a variable that a pull wrote in its place (`${NAME}`) is filled.
 * @param {Record<string, unknown>} settings the settings of the file, before its placeholders are filled
 * @returns {string | undefined} the sentence that names every place that is refused and never shows a value, or undefined when none is
 */
function refuseSharedSecretWrittenInTheClear(
  settings: Record<string, unknown>
): string | undefined {
  const refused = SHARED_SECRET_PLACES.filter((names) => {
    let holder: unknown = settings;
    for (const name of names.slice(0, -1)) {
      holder = isObject(holder) ? holder[name] : undefined;
    }
    const last = names[names.length - 1];
    return (
      isObject(holder) &&
      Object.hasOwn(holder, last) &&
      !holdsNoClearSecret(holder[last])
    );
  }).map((names) => `\`${names.join('.')}\``);
  if (refused.length === 0) return undefined;
  const places =
    refused.length === 1
      ? `The member ${refused[0]} of the file holds a value that is`
      : `The members ${refused.join(' and ')} of the file hold values that are`;
  return `${places} neither null, a reference to a secret (&{name}) nor the placeholder of a variable (\${NAME}): a secret is never taken from a file in the clear.`;
}

/**
 * What the functions of the engine for a type with one object in every realm need to know about the authentication settings: where
 * the file of a realm is (`realms/<realm folder>/realm-config/authentication.json`), that the settings hold no id to check (their
 * `_id` is an empty text, and it is not the way to find them), that the files keep `_rev`, that the set owns no folder, and the
 * rule about the shared secrets of a file that is pushed.
 */
const AUTHENTICATION_SETTINGS_SPEC: RealmSingletonSpec = {
  type: authenticationSettingsConfigType,
  pathOf: (realmFolder) =>
    `realms/${realmFolder}/realm-config/authentication.json`,
  idOf: null,
  keepRev: true,
  ownsFolder: false,
  refuseAsWritten: refuseSharedSecretWrittenInTheClear,
};

/**
 * Split the authentication settings of each realm into a file set: one file for each realm,
 * `realms/<realm folder>/realm-config/authentication.json`, and no folder owned by the set. A file keeps `_rev` and leaves out the
 * modified properties. Pure: it reads no tenant and no file. What could not be written is a finding and not thrown: a realm that is
 * not a name (`refused`), settings that are not an object (`unreadable`), settings that hold a secret that no variable can stand
 * for (`refused`, the finding names the place and never shows the value), and a realm whose file name another realm has on a file
 * system that ignores case (`collision`). The root realm of a Cloud deployment is not looked at specially here: the pull never asks
 * for it.
 * @param {Record<string, unknown>} settings what the tenant answered, by realm (`/` for the root realm); they are not changed
 * @returns {PullResult} the file set, and the findings
 */
export function splitAuthenticationSettingsConfig({
  settings,
}: {
  settings: Record<string, unknown>;
}): PullResult {
  return splitRealmSingletons({
    answers: Object.entries(settings).map(([realm, object]) => ({
      realm,
      read: { object },
    })),
    spec: AUTHENTICATION_SETTINGS_SPEC,
  });
}

/**
 * Merge a file set back into the authentication settings of each realm. Pure but for what the reader reads: the file of each realm
 * is read (only that file), and its placeholders are filled. A realm whose file cannot be used has its path and an error that never
 * holds a value (a file that holds a shared secret in the clear, written by hand, is such a file); a realm without a file is `missing`.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; none, or the default key, means every realm folder of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<RealmSingletonFile[]>} one result for each realm that was visited, in the order of the realm folders
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeAuthenticationSettingsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<RealmSingletonFile[]> {
  return mergeRealmSingletons({
    reader,
    realm,
    spec: AUTHENTICATION_SETTINGS_SPEC,
    state,
  });
}

/**
 * Pull the authentication settings: read the list of realms (unless one realm was asked for), then the settings of each realm
 * with `readAuthenticationSettings`, one request for each, with the state set to the realm, and split them. The root realm of a
 * Cloud deployment is left out. A realm whose settings cannot be read is the finding of that realm, and the other realms are still
 * read; a realm that does not offer them (the answer that the operation is not available in PingOne Advanced Identity Cloud) is a
 * notice, and not a failure; a list of realms that cannot be read gives one finding and nothing is read.
 * @param {string} realm Optional. The one realm to pull; none, or the default key, means every realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullAuthenticationSettingsConfig({
  realm,
  state,
}: {
  realm?: string;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmSingletons({
    realm,
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: () =>
      skipWhenNotAvailable<RealmSingletonRead>({
        run: async () => ({
          object: await readAuthenticationSettings({
            state,
            globalConfig: false,
          }),
        }),
        fallback: { offered: false },
        caller: 'AuthenticationSettingsOps.pullAuthenticationSettingsConfig',
        what: 'reading the authentication settings',
        state,
      }),
    spec: AUTHENTICATION_SETTINGS_SPEC,
    state,
  });
}

/**
 * Push the authentication settings: merge the file of each realm and put its settings with `importAuthenticationSettings`, one
 * request for each realm, in the order of the realm folders, with the state set to the realm and `_rev` left out of what is
 * sent. The tenant is not asked for its realms. A realm folder without a file is skipped; a realm that was asked for and has no
 * file fails. A file that cannot be used (a shared secret written into it in the clear is such a file), and settings that the tenant refuses, are
 * the error of their outcome, and the other realms are pushed. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; none, or the default key, means every realm folder of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each realm that was visited, in the order of the realm folders
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushAuthenticationSettingsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteRealmSingletons({
    reader,
    realm,
    spec: AUTHENTICATION_SETTINGS_SPEC,
    write: ({ object }) => {
      const settings = { ...object };
      delete settings._rev;
      return importAuthenticationSettings({
        importData: {
          authentication: settings as AuthenticationSettingsSkeleton,
        },
        globalConfig: false,
        state,
      });
    },
    state,
  });
}
