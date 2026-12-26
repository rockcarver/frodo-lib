import { type NoIdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteCIMDProfile as _deleteCIMDProfile,
  getCIMDProfiles as _getCIMDProfiles,
  getCIMDProfileSchema as _getCIMDProfileSchema,
  getCIMDProfileTemplate as _getCIMDProfileTemplate,
  putCIMDProfile as _putCIMDProfile,
  type CIMDProfileSchema,
  type CIMDProfileSkeleton,
} from '../api/OAuth2CIMDProfileApi';
import { State } from '../shared/State';
import {
  validateCIMDProfile as _validateCIMDProfile,
  type CIMDProfileFinding,
} from '../utils/CIMDProfileValidationUtils';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { encodedName } from '../utils/FileSetPathUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import {
  agentFolderOf,
  declaredAgentType,
  plainObjects,
  plainRealmOverrides,
  selectedIds,
  withoutOperationalAttributes,
} from './internal/AgentFileShape';
import {
  keySetFillValues,
  redactKeySetsAfterOverrides,
} from './internal/AgentKeySets';
import { isAgentTypeOffered } from './internal/AgentTypeHelpers';
import {
  listedRealm,
  mergeAndWriteRealmList,
  mergeRealmList,
  readAndSplitRealmList,
  refusalOfListId,
  splitRealmList,
  type ListRead,
  type RealmObjectFailure,
  type RealmOverrides,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import { getRealms } from './RealmOps';

/**
 * Manage CIMD profiles (agent type `CIMDProfile`).
 *
 * A CIMD profile is an allow-list of `https://` client id URL patterns: a client whose client id matches a pattern of
 * a profile may act as an OAuth 2.0 client without being registered (Client ID Metadata Documents). A deployment
 * advertises whether it offers the type in its agent type list. Where it does not (the root realm of an Identity
 * Cloud tenant, a tenant or a self-hosted server from before the feature), reading all profiles gives an empty list and
 * every function that names a profile, the template or the schema fails with the error code
 * `CIMD_PROFILES_NOT_AVAILABLE`; {@link OAuth2CIMDProfile.isCIMDProfileAvailable} answers the question without an error.
 *
 * Reads return the plain shape (values without the `{ inherited, value }` wrapper) as the profile is stored: a profile
 * that was stored with few attributes has few attributes. Writes accept plain and wrapped values.
 */
export type OAuth2CIMDProfile = {
  /**
   * Find out whether the realm offers CIMD profiles. The answer comes from the agent type list of the deployment,
   * which is kept per realm; a deployment without the type is a normal answer (`false`), not an error.
   * @param {boolean} refreshCache true to ask the server again before answering, false to use the list read earlier. Default: false.
   * @returns {Promise<boolean>} a promise that resolves to true if the realm offers the agent type CIMDProfile and false otherwise
   */
  isCIMDProfileAvailable(refreshCache?: boolean): Promise<boolean>;
  /**
   * Read the CIMD profile template. The template is plain and not valid as it stands: the list of client id URL patterns is empty and the server requires at least one when it creates a profile. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to a CIMD profile template object
   */
  readCIMDProfileTemplate(): Promise<CIMDProfileSkeleton>;
  /**
   * Read the CIMD profile schema. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @returns {Promise<CIMDProfileSchema>} a promise that resolves to the JSON schema of a CIMD profile
   */
  readCIMDProfileSchema(): Promise<CIMDProfileSchema>;
  /**
   * Validate a CIMD profile offline: say what the server refuses with a specific reason (`error`) and what it accepts but should not accept unnoticed (`warning`). Nothing is read from or written to the tenant, the profile is not modified and the answer never blocks a write: the server stays authoritative. The profile may be in the plain shape (as readCIMDProfiles returns it) or the wrapped shape ({ inherited, value }, as readCIMDProfile returns it); both give the same findings, and an inherited value counts as absent. Each finding has a stable code, a severity, a message that names the attribute and the value, and a JSON pointer to the attribute. The checks: the client id URL patterns (required, https:// in lower case, host, white space, wildcard port; wildcards in the host, no path, query, fragment, user info, dot segments, local addresses, duplicates), the metadata deny list, the SSRF switch, status, subject type, token endpoint authentication method, grant types, token lifetimes, redirect URIs and the attribute names. The rules are what a probe of an Identity Cloud tenant (AM 9.0.0) showed; a later build may refuse more or less.
   * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} profileData the profile to validate
   * @param {CIMDProfileSkeleton[]} otherProfiles the other profiles of the realm (as readCIMDProfiles returns them): when given, each pattern is also compared with theirs, and a pattern that is identical to, inside or around a pattern of another profile is reported (a client id that matches two profiles is refused with invalid_client at run time). A profile with the same _id as profileData is skipped.
   * @param {CIMDProfileSchema} schema the schema of the profile (as readCIMDProfileSchema returns it): when given, the allowed values and the attribute names come from it, otherwise from the values the library knows
   * @returns {CIMDProfileFinding[]} the findings, empty for a profile without any
   */
  validateCIMDProfile(
    profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface,
    otherProfiles?: CIMDProfileSkeleton[],
    schema?: CIMDProfileSchema
  ): CIMDProfileFinding[];
  /**
   * Read all CIMD profiles of the realm, sorted by id, in the plain shape. If the realm does not offer CIMD profiles the result is empty and no request for profiles is made.
   * @returns {Promise<CIMDProfileSkeleton[]>} a promise that resolves to an array of CIMD profile objects
   */
  readCIMDProfiles(): Promise<CIMDProfileSkeleton[]>;
  /**
   * Read a CIMD profile in the plain shape, the same object that readCIMDProfiles returns for it. The id is matched ignoring case, as the server does. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to a CIMD profile object
   */
  readCIMDProfile(profileId: string): Promise<CIMDProfileSkeleton>;
  /**
   * Create a CIMD profile. Fails if a profile with that id exists (ids are unique ignoring case). The server completes the profile with its defaults, so a body with a client id URL pattern in cimdConfig is enough; values may be plain or wrapped as inherited/value. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} profileData CIMD profile object
   * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the created CIMD profile object as the server answers it (wrapped shape)
   */
  createCIMDProfile(
    profileId: string,
    profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface
  ): Promise<CIMDProfileSkeleton>;
  /**
   * Update or create a CIMD profile. The server stores exactly what is sent when the profile exists: a body with only cimdConfig leaves a profile with only those attributes, a body without cimdConfig leaves a profile without client id URL patterns. Read the profile first and send every group that should be kept. When the id does not exist the profile is created and completed with the server's defaults. The server does not check revisions, so a concurrent update is lost without notice. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} profileData CIMD profile object
   * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the stored CIMD profile object as the server answers it (wrapped shape)
   */
  updateCIMDProfile(
    profileId: string,
    profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface
  ): Promise<CIMDProfileSkeleton>;
  /**
   * Delete a CIMD profile. Fails if the profile does not exist, and with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the deleted CIMD profile object (wrapped shape)
   */
  deleteCIMDProfile(profileId: string): Promise<CIMDProfileSkeleton>;
  /**
   * Delete all CIMD profiles of the realm. Every profile is tried: a profile that cannot be deleted does not stop the others. If the realm does not offer CIMD profiles there is nothing to delete: the result is empty, no request for profiles is made and the callback is not called.
   * @param {ResultCallback<CIMDProfileSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried. Failing to read the profiles always throws.
   * @returns {Promise<CIMDProfileSkeleton[]>} a promise that resolves to the CIMD profiles that were deleted
   */
  deleteCIMDProfiles(
    resultCallback?: ResultCallback<CIMDProfileSkeleton>
  ): Promise<CIMDProfileSkeleton[]>;
  /**
   * Export all CIMD profiles of the realm. The response can be saved to file as is. The profiles are written as readCIMDProfiles returns them (plain shape, as stored, including _id, _rev and _type). If the realm does not offer CIMD profiles the export holds none, and no request for profiles is made.
   * @param {ResultCallback<CIMDProfileSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried. Failing to read the profiles always throws.
   * @returns {Promise<CIMDProfileExportInterface>} a promise that resolves to the export data
   */
  exportCIMDProfiles(
    resultCallback?: ResultCallback<CIMDProfileSkeleton>
  ): Promise<CIMDProfileExportInterface>;
  /**
   * Export a CIMD profile. The response can be saved to file as is. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @returns {Promise<CIMDProfileExportInterface>} a promise that resolves to the export data
   */
  exportCIMDProfile(profileId: string): Promise<CIMDProfileExportInterface>;
  /**
   * Import CIMD profiles. The import data is usually read from a CIMD profile export file. Existing profiles are replaced by exactly what the file holds. A profile that the server completes with its defaults because it did not exist (an export of a profile that was stored with few attributes) is written a second time so that it equals the exported one. If the realm does not offer CIMD profiles nothing is imported, one warning is printed and the result is empty. The scripts and journeys that a profile names must exist before it is imported.
   * @param {CIMDProfileExportInterface} importData CIMD profile import data.
   * @param {ResultCallback<CIMDProfileImportResult>} resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried.
   * @returns {Promise<CIMDProfileImportResult[]>} a promise that resolves to the result of each profile that was imported: the stored profile, whether it was created and whether it was restored to the exported state by the second write
   */
  importCIMDProfiles(
    importData: CIMDProfileExportInterface,
    resultCallback?: ResultCallback<CIMDProfileImportResult>
  ): Promise<CIMDProfileImportResult[]>;
  /**
   * Import a CIMD profile from CIMD profile import data. Fails with the error code CIMD_PROFILES_NOT_AVAILABLE if the realm does not offer CIMD profiles.
   * @param {string} profileId CIMD profile id
   * @param {CIMDProfileExportInterface} importData CIMD profile import data.
   * @returns {Promise<CIMDProfileImportResult>} a promise that resolves to the stored profile, whether it was created and whether it was restored to the exported state by the second write
   */
  importCIMDProfile(
    profileId: string,
    importData: CIMDProfileExportInterface
  ): Promise<CIMDProfileImportResult>;
  /**
   * Create an empty CIMD profile export template
   * @returns {CIMDProfileExportInterface} an empty CIMD profile export template
   */
  createCIMDProfileExportTemplate(): CIMDProfileExportInterface;
  /**
   * Pull the CIMD profiles of every realm (or of one realm, or the ones that are named) as a file set. The file set holds one file for each profile, `realms/<realm folder>/realm-config/agents/CIMDProfile/<name>.json`, where the folder of the root realm is `root`, and owns the folder of every realm that was read, also when the realm has no profile. When the read was narrowed to the objects that were named, the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. The pull reads the profiles of a realm with `readCIMDProfiles`, which is one request for the list after the one that asks the realm whether it offers the type, and splits the list item as it is: a profile is never read a second time. The file is the profile in the plain shape (a property that is set on the object as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The overrides, if there are any, are merged into the profile after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill; an entry names a profile by its id, ignoring case. A key set (`jwkSet`) that holds private or secret key material is never written, the overrides included: the file has `${<ID>_JWKSET}` in its place and a finding of the kind `notice` says so. A `jwkSet` that is a text that is not strict JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), is a text more than three levels deep, or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts could hold a private key and cannot be looked into: it is not written either, the file has the same placeholder, and the notice says that it could not be read. The raw text of a key set that looks public is looked at as well: a private or symmetric member name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, in any case or spelling) or a PEM block anywhere in it, also in a member that is not a key or in a text inside a text, makes it secret. The name of a file is the id of the profile, made into a name that a file can have. What cannot be written is a finding and not an error, so one bad entry does not stop the others: a profile whose id is not one name, or holds `${`, or leaves no file name, or has the file name of another profile (the id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read is a finding that names its folder, and the other realms are still pulled; it owns no folder, so that a caller that cleans owned folders removes nothing for it. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`), with the status. A realm that does not offer CIMD profiles, the root realm of a Cloud deployment (it has none) and an entry of the overrides that matched no profile are findings of the kind `notice`. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. A secret that the key set rule does not cover, such as a `userpassword` in the clear, is not written either: the rule of the pull for secrets (`frodo.utils.secrets`, core record 0032) writes a variable `${OAUTH_CIMD_PROFILES_<REALM>_<ID>_<PLACE>}` in its place, which ends with a checksum when a name is not lower-case letters and digits, with a `notice` finding that names the place and the variable and never the value, and a push fills it from the value of that name. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the profiles to read, for each realm; nothing else is read, and a realm that it does not name is not read. An id that no profile of the realm has, or that is not an id of the type, is a finding for it. The profile is found ignoring case, and its stored id names its file
   * @param {RealmOverrides} overrides Optional. The overrides of the profiles, for each realm: a list of entries, each with the id of a profile and the values to merge into it
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullCimdProfilesConfig(
    realm?: string,
    select?: Record<string, string[]>,
    overrides?: RealmOverrides
  ): Promise<PullResult>;
  /**
   * Push the CIMD profiles from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/agents/CIMDProfile` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process; a placeholder that stands for a whole key set is filled with the key set as it is), and write each profile with the write of `importCIMDProfiles` (the profile is checked and written by `putCIMDProfileExact`, which is also what `importCIMDProfile` does), with the state set to its realm: a profile that does not exist is created and one that does is replaced by exactly what the file holds, and a profile that the server completes with its defaults when it creates it is written a second time, so that it equals the file. A profile is never deleted. The id of a profile is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name, must not hold `${` and must be an id that a deployment accepts. The files are written in the order of their ids, realm by realm. A realm that does not offer CIMD profiles receives none of its files: one outcome for the realm, with `skipped` and no error, says so, and the run does not fail for it. The root realm of a Cloud deployment is not visited. Two files of one folder whose ids differ only in case are not both pushed: the server holds one object for them, so the later file (in the order of the paths) fails with an error that names the path of the earlier one. The scripts and journeys that a profile names must exist before it is pushed. Whatever fails for a profile (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a file of another `_type`, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other profiles are pushed; a file without a `_type` is accepted. A `_type` that is not an object (a text, `null`, a list) is refused like a `_type` of another type. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request can hold a key set. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushCimdProfilesConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
};

export default (state: State): OAuth2CIMDProfile => {
  return {
    async isCIMDProfileAvailable(refreshCache: boolean = false) {
      return isCIMDProfileAvailable({ refreshCache, state });
    },
    async readCIMDProfileTemplate() {
      return readCIMDProfileTemplate({ state });
    },
    async readCIMDProfileSchema() {
      return readCIMDProfileSchema({ state });
    },
    validateCIMDProfile(
      profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface,
      otherProfiles?: CIMDProfileSkeleton[],
      schema?: CIMDProfileSchema
    ) {
      return _validateCIMDProfile({ profileData, otherProfiles, schema });
    },
    async readCIMDProfiles() {
      return readCIMDProfiles({ state });
    },
    async readCIMDProfile(profileId: string) {
      return readCIMDProfile({ profileId, state });
    },
    async createCIMDProfile(
      profileId: string,
      profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface
    ) {
      return createCIMDProfile({ profileId, profileData, state });
    },
    async updateCIMDProfile(
      profileId: string,
      profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface
    ) {
      return updateCIMDProfile({ profileId, profileData, state });
    },
    async deleteCIMDProfile(profileId: string) {
      return deleteCIMDProfile({ profileId, state });
    },
    async deleteCIMDProfiles(
      resultCallback?: ResultCallback<CIMDProfileSkeleton>
    ) {
      return deleteCIMDProfiles({ resultCallback, state });
    },
    async exportCIMDProfiles(
      resultCallback?: ResultCallback<CIMDProfileSkeleton>
    ) {
      return exportCIMDProfiles({ resultCallback, state });
    },
    async exportCIMDProfile(profileId: string) {
      return exportCIMDProfile({ profileId, state });
    },
    async importCIMDProfiles(
      importData: CIMDProfileExportInterface,
      resultCallback?: ResultCallback<CIMDProfileImportResult>
    ) {
      return importCIMDProfiles({ importData, resultCallback, state });
    },
    async importCIMDProfile(
      profileId: string,
      importData: CIMDProfileExportInterface
    ) {
      return importCIMDProfile({ profileId, importData, state });
    },
    createCIMDProfileExportTemplate() {
      return createCIMDProfileExportTemplate({ state });
    },
    async pullCimdProfilesConfig(realm, select, overrides) {
      return pullCimdProfilesConfig({ realm, select, overrides, state });
    },
    async pushCimdProfilesConfig(reader, realm) {
      return pushCimdProfilesConfig({ reader, realm, state });
    },
  };
};

/**
 * The export file of CIMD profiles: the profiles keyed by `_id`, each as `readCIMDProfiles` returns it (plain shape,
 * as stored).
 */
export interface CIMDProfileExportInterface {
  meta?: ExportMetaData;
  cimdProfile: Record<string, CIMDProfileSkeleton>;
}

/**
 * The outcome of importing one CIMD profile.
 */
export interface CIMDProfileImportResult {
  /** the profile as the server answered the last write (wrapped shape) */
  profile: CIMDProfileSkeleton;
  /** true if the profile did not exist and was created, false if an existing profile was replaced */
  created: boolean;
  /** true if the server completed a profile it created with its defaults and the profile was written a second time to equal the exported one */
  repaired: boolean;
}

/**
 * The characters that a CIMD profile id must not contain. On Identity Cloud the edge refuses `! # % ' ( ) * / ? \`
 * before the server sees the request (an empty 400 or an HTML page) and the server or the edge answers 500 for
 * `+ , ;`. Self-hosted deployments may accept some of them: this is the one place to relax the check.
 */
export const CIMD_PROFILE_ID_REFUSED_CHARACTERS = [
  '!',
  '#',
  '%',
  "'",
  '(',
  ')',
  '*',
  '/',
  '?',
  '\\',
  '+',
  ',',
  ';',
];

/**
 * The groups of a CIMD profile (the top-level members that hold attributes).
 */
const CIMD_PROFILE_GROUPS = [
  'cimdConfig',
  'coreOAuth2ClientConfig',
  'advancedOAuth2ClientConfig',
  'coreOpenIDClientConfig',
  'signEncOAuth2ClientConfig',
  'overrideOAuth2ClientConfig',
];

/**
 * Check a CIMD profile id before any request is made. A courtesy that replaces an empty 400 or 500 of the server by a
 * message: it throws a plain error (no cause, no code) if the id is not a non-empty string, is `.` or `..`, contains a
 * control character, begins or ends with a space, or contains one of the characters in
 * {@link CIMD_PROFILE_ID_REFUSED_CHARACTERS}. Everything else the server accepts is allowed, including `[ ] |`, a space
 * inside, non-ASCII characters and very long ids.
 * @param {string} profileId CIMD profile id
 * @throws {FrodoError} if the id would be refused by the server or its edge
 */
export function checkCIMDProfileId(profileId: string): void {
  if (typeof profileId !== 'string' || profileId.length === 0) {
    throw new FrodoError('A CIMD profile id must be a non-empty string.');
  }
  if (profileId === '.' || profileId === '..') {
    throw new FrodoError(`'${profileId}' is not a valid CIMD profile id.`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(profileId)) {
    throw new FrodoError(
      `The CIMD profile id '${profileId}' contains a control character.`
    );
  }
  if (profileId.startsWith(' ') || profileId.endsWith(' ')) {
    throw new FrodoError(
      `The CIMD profile id '${profileId}' begins or ends with a space.`
    );
  }
  const refused = CIMD_PROFILE_ID_REFUSED_CHARACTERS.find((char) =>
    profileId.includes(char)
  );
  if (refused) {
    throw new FrodoError(
      `The CIMD profile id '${profileId}' contains the character '${refused}', which a deployment refuses in an id.`
    );
  }
}

/**
 * Tell which attributes of a profile the server did not accept. The server answers `400 "Invalid attribute specified."`
 * and lists only the attributes it knows (`detail.validAttributes`); this compares them with the members of the body:
 * the top-level members other than `_id`, `_rev`, `_type` and the six groups, and the members of each group.
 * @param {unknown} error the error of the request
 * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} profileData the profile that was sent
 * @returns {string} the text to append to the message of the error, `: the server does not accept the attribute(s) x, y`, or an empty string if the cause is not that answer or no attribute could be named
 */
export function describeInvalidAttributes(
  error: unknown,
  profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface
): string {
  const response = (error as { response?: { status?: number; data?: any } })
    ?.response;
  const valid: unknown = response?.data?.detail?.validAttributes;
  if (
    response?.status !== 400 ||
    response?.data?.message !== 'Invalid attribute specified.' ||
    !Array.isArray(valid)
  ) {
    return '';
  }
  const known = new Set<string>(valid.map(String));
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(profileData ?? {})) {
    if (['_id', '_rev', '_type'].includes(key)) continue;
    if (CIMD_PROFILE_GROUPS.includes(key)) {
      if (value && typeof value === 'object') {
        for (const attribute of Object.keys(value)) {
          if (!known.has(attribute)) unknown.push(attribute);
        }
      }
    } else if (!known.has(key)) {
      unknown.push(key);
    }
  }
  return unknown.length > 0
    ? `: the server does not accept the attribute(s) ${unknown.join(', ')}`
    : '';
}

function hasHttpStatus(error: unknown, status: number): boolean {
  const withStatus = error as {
    httpStatus?: number;
    response?: { status?: number };
  };
  return (
    withStatus?.httpStatus === status || withStatus?.response?.status === status
  );
}

/**
 * Find out whether the realm offers CIMD profiles, from the agent type list of the deployment.
 * @param {object} params structured and named parameters
 * @param {boolean} params.refreshCache true to ask the server again before answering. Default: false.
 * @param {State} params.state the state object
 * @returns {Promise<boolean>} a promise that resolves to true if the realm offers the agent type CIMDProfile and false otherwise
 */
export async function isCIMDProfileAvailable({
  refreshCache = false,
  state,
}: {
  refreshCache?: boolean;
  state: State;
}): Promise<boolean> {
  return isAgentTypeOffered({ agentType: 'CIMDProfile', refreshCache, state });
}

/**
 * Make sure the realm offers CIMD profiles before a request names one. If the cached type list does not offer the type
 * the list is read once more, so that a stale negative does not block a tenant that was upgraded after the first
 * read. The error is thrown as it is, not wrapped, so that a caller reads `error.code` without walking `originalErrors`.
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer the agent type CIMDProfile
 */
export async function assertCIMDProfileAvailable({
  state,
}: {
  state: State;
}): Promise<void> {
  if (await isCIMDProfileAvailable({ state })) return;
  if (await isCIMDProfileAvailable({ refreshCache: true, state })) return;
  throw new FrodoError(
    `CIMD profiles are not available in the ${getCurrentRealmName(state) + ' realm'} of this deployment: the server does not offer the agent type 'CIMDProfile'.`,
    null,
    'CIMD_PROFILES_NOT_AVAILABLE'
  );
}

/**
 * Read the CIMD profile template. The template is plain and not valid as it stands: the list of client id URL patterns is empty and the server requires at least one when it creates a profile.
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to a CIMD profile template object
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function readCIMDProfileTemplate({
  state,
}: {
  state: State;
}): Promise<CIMDProfileSkeleton> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.readCIMDProfileTemplate: start`,
    state,
  });
  await assertCIMDProfileAvailable({ state });
  try {
    const template = await _getCIMDProfileTemplate({ state });
    debugMessage({
      message: `OAuth2CIMDProfileOps.readCIMDProfileTemplate: end`,
      state,
    });
    return template;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} CIMD profile template`,
      error
    );
  }
}

/**
 * Read the CIMD profile schema
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSchema>} a promise that resolves to the JSON schema of a CIMD profile
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function readCIMDProfileSchema({
  state,
}: {
  state: State;
}): Promise<CIMDProfileSchema> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.readCIMDProfileSchema: start`,
    state,
  });
  await assertCIMDProfileAvailable({ state });
  try {
    const schema = await _getCIMDProfileSchema({ state });
    debugMessage({
      message: `OAuth2CIMDProfileOps.readCIMDProfileSchema: end`,
      state,
    });
    return schema;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} CIMD profile schema`,
      error
    );
  }
}

/**
 * Read all CIMD profiles of the realm, sorted by id, in the plain shape. A realm that does not offer CIMD profiles has none: the result is empty and no request for profiles is made.
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton[]>} a promise that resolves to an array of CIMD profile objects
 */
export async function readCIMDProfiles({
  state,
}: {
  state: State;
}): Promise<CIMDProfileSkeleton[]> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.readCIMDProfiles: start`,
    state,
  });
  if (!(await isCIMDProfileAvailable({ state }))) {
    debugMessage({
      message: `OAuth2CIMDProfileOps.readCIMDProfiles: the ${getCurrentRealmName(state) + ' realm'} does not offer CIMD profiles`,
      state,
    });
    return [];
  }
  try {
    const { result } = await _getCIMDProfiles({ state });
    const profiles = [...result];
    profiles.sort((a, b) => a._id.localeCompare(b._id));
    debugMessage({
      message: `OAuth2CIMDProfileOps.readCIMDProfiles: end`,
      state,
    });
    return profiles;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} CIMD profiles`,
      error
    );
  }
}

/**
 * Read a CIMD profile in the plain shape. The profile is picked from the list of the realm, ignoring case, because ids are unique ignoring case and a query by id misses ids with characters outside the basic multilingual plane. The `_id` of the result is the stored one.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to a CIMD profile object
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function readCIMDProfile({
  profileId,
  state,
}: {
  profileId: string;
  state: State;
}): Promise<CIMDProfileSkeleton> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.readCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  let profiles: CIMDProfileSkeleton[];
  try {
    ({ result: profiles } = await _getCIMDProfiles({ state }));
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}`,
      error
    );
  }
  const lowerCaseId = profileId.toLowerCase();
  const profile =
    profiles.find((item) => item._id === profileId) ??
    profiles.find((item) => item._id?.toLowerCase() === lowerCaseId);
  if (!profile) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId} not found`
    );
  }
  debugMessage({
    message: `OAuth2CIMDProfileOps.readCIMDProfile: end [${profileId}]`,
    state,
  });
  return profile;
}

/**
 * Create a CIMD profile. Fails if a profile with that id exists (the server answers 412 to the create-only request). The server completes the profile with its defaults, so `{ cimdConfig: { cimdClientIdUrlPatterns: [...] } }` is enough.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} params.profileData CIMD profile object, plain or wrapped values
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the created CIMD profile object as the server answers it (wrapped shape)
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function createCIMDProfile({
  profileId,
  profileData,
  state,
}: {
  profileId: string;
  profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}): Promise<CIMDProfileSkeleton> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.createCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  try {
    const { data } = await _putCIMDProfile({
      profileId,
      profileData,
      failIfExists: true,
      state,
    });
    debugMessage({
      message: `OAuth2CIMDProfileOps.createCIMDProfile: end [${profileId}]`,
      state,
    });
    return data;
  } catch (error) {
    if (hasHttpStatus(error, 412)) {
      throw new FrodoError(
        `${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId} already exists!`,
        error
      );
    }
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}${describeInvalidAttributes(error, profileData)}`,
      error
    );
  }
}

/**
 * Update or create a CIMD profile. On an existing profile the server stores exactly what is sent; on a missing id it creates the profile and completes it with its defaults. Nothing is retried and no attribute is removed: a security setting is never dropped silently.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {CIMDProfileSkeleton | NoIdObjectSkeletonInterface} params.profileData CIMD profile object, plain or wrapped values
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the stored CIMD profile object as the server answers it (wrapped shape)
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function updateCIMDProfile({
  profileId,
  profileData,
  state,
}: {
  profileId: string;
  profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}): Promise<CIMDProfileSkeleton> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.updateCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  try {
    const { data } = await _putCIMDProfile({
      profileId,
      profileData,
      failIfExists: false,
      state,
    });
    debugMessage({
      message: `OAuth2CIMDProfileOps.updateCIMDProfile: end [${profileId}]`,
      state,
    });
    return data;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}${describeInvalidAttributes(error, profileData)}`,
      error
    );
  }
}

/**
 * Delete a CIMD profile
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton>} a promise that resolves to the deleted CIMD profile object (wrapped shape)
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function deleteCIMDProfile({
  profileId,
  state,
}: {
  profileId: string;
  state: State;
}): Promise<CIMDProfileSkeleton> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.deleteCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  try {
    const deleted = await _deleteCIMDProfile({ profileId, state });
    debugMessage({
      message: `OAuth2CIMDProfileOps.deleteCIMDProfile: end [${profileId}]`,
      state,
    });
    return deleted;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}`,
      error
    );
  }
}

/**
 * Create an empty CIMD profile export template
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {CIMDProfileExportInterface} an empty CIMD profile export template
 */
export function createCIMDProfileExportTemplate({
  state,
}: {
  state: State;
}): CIMDProfileExportInterface {
  return {
    meta: getMetadata({ state }),
    cimdProfile: {},
  };
}

/**
 * Report the outcome of one profile: to the result callback if there is one, otherwise a failure is collected.
 * @param {object} params structured and named parameters
 * @param {R} params.result the result of the profile (undefined if it failed)
 * @param {FrodoError} params.failure the error that names the profile (undefined if it succeeded)
 * @param {FrodoError[]} params.errors where the failures are collected when there is no result callback
 * @param {ResultCallback<R>} params.resultCallback Optional callback to process individual results
 */
function _reportOutcome<R>({
  result,
  failure,
  errors,
  resultCallback,
}: {
  result?: R;
  failure?: FrodoError;
  errors: FrodoError[];
  resultCallback?: ResultCallback<R>;
}) {
  if (failure) {
    if (resultCallback) {
      resultCallback(failure, undefined);
    } else {
      errors.push(failure);
    }
  } else if (resultCallback) {
    resultCallback(undefined, result);
  }
}

/**
 * Delete all CIMD profiles of the realm. Every profile is tried: a profile that cannot be deleted does not stop the others. A realm that does not offer CIMD profiles has none to delete: the result is empty, no request for profiles is made and the callback is not called.
 * @param {object} params structured and named parameters
 * @param {ResultCallback<CIMDProfileSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried. Failing to read the profiles always throws.
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileSkeleton[]>} a promise that resolves to the CIMD profiles that were deleted
 * @throws {FrodoError} If the profiles cannot be read (always), or if one or more profiles cannot be deleted and there is no result callback.
 */
export async function deleteCIMDProfiles({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<CIMDProfileSkeleton>;
  state: State;
}): Promise<CIMDProfileSkeleton[]> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.deleteCIMDProfiles: start`,
    state,
  });
  const realm = getCurrentRealmName(state) + ' realm';
  const deleted: CIMDProfileSkeleton[] = [];
  const errors: FrodoError[] = [];
  let profiles: CIMDProfileSkeleton[];
  try {
    // a realm that does not offer the type has no profiles: readCIMDProfiles gives none and asks for none
    profiles = await readCIMDProfiles({ state });
  } catch (error) {
    throw new FrodoError(`Error deleting ${realm} CIMD profiles`, error);
  }
  for (const profile of profiles) {
    let failure: FrodoError | undefined;
    try {
      debugMessage({
        message: `OAuth2CIMDProfileOps.deleteCIMDProfiles: '${profile._id}'`,
        state,
      });
      await _deleteCIMDProfile({ profileId: profile._id, state });
    } catch (error) {
      failure = new FrodoError(
        `Error deleting ${realm} CIMD profile ${profile._id}`,
        error
      );
    }
    if (!failure) deleted.push(profile);
    _reportOutcome({ result: profile, failure, errors, resultCallback });
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error deleting ${realm} CIMD profiles`, errors);
  }
  debugMessage({
    message: `OAuth2CIMDProfileOps.deleteCIMDProfiles: end`,
    state,
  });
  return deleted;
}

/**
 * Export all CIMD profiles of the realm. The response can be saved to file as is. The profiles are written as `readCIMDProfiles` returns them. A realm that does not offer CIMD profiles has none: the export holds none, no request for profiles is made and nothing is printed. A realm that offers the type but holds no profile prints nothing either.
 * @param {object} params structured and named parameters
 * @param {ResultCallback<CIMDProfileSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried. Failing to read the profiles always throws. There is no per-profile failure in this version (the list carries whole profiles), so the callback receives successes only; it is part of the contract so that bulk functions are alike.
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileExportInterface>} a promise that resolves to the export data
 */
export async function exportCIMDProfiles({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<CIMDProfileSkeleton>;
  state: State;
}): Promise<CIMDProfileExportInterface> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.exportCIMDProfiles: start`,
    state,
  });
  const realm = getCurrentRealmName(state) + ' realm';
  const exportData = createCIMDProfileExportTemplate({ state });
  let indicatorId: string;
  try {
    // a realm that does not offer the type has no profiles: readCIMDProfiles gives none and asks for none
    const profiles = await readCIMDProfiles({ state });
    // a realm without profiles prints nothing, so that a full export stays quiet
    if (profiles.length > 0) {
      indicatorId = createProgressIndicator({
        total: profiles.length,
        message: `Exporting ${realm} CIMD profiles...`,
        state,
      });
      for (const profile of profiles) {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting ${realm} CIMD profile ${profile._id}`,
          state,
        });
        exportData.cimdProfile[profile._id] = profile;
        if (resultCallback) resultCallback(undefined, profile);
      }
      stopProgressIndicator({
        id: indicatorId,
        message: `Exported ${profiles.length} ${realm} CIMD profiles.`,
        state,
      });
    }
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${realm} CIMD profiles`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting ${realm} CIMD profiles`, error);
  }
  debugMessage({
    message: `OAuth2CIMDProfileOps.exportCIMDProfiles: end`,
    state,
  });
  return exportData;
}

/**
 * Export a CIMD profile. The response can be saved to file as is.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileExportInterface>} a promise that resolves to the export data
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function exportCIMDProfile({
  profileId,
  state,
}: {
  profileId: string;
  state: State;
}): Promise<CIMDProfileExportInterface> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.exportCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  try {
    const exportData = createCIMDProfileExportTemplate({ state });
    const profile = await readCIMDProfile({ profileId, state });
    exportData.cimdProfile[profile._id] = profile;
    debugMessage({
      message: `OAuth2CIMDProfileOps.exportCIMDProfile: end [${profileId}]`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}`,
      error
    );
  }
}

/**
 * The names of the attributes of a profile, group by group, and of its members outside the groups: what the profile
 * has, not what the attributes are set to (plain and wrapped values look alike).
 */
function _attributeNames(profile: CIMDProfileSkeleton): Set<string> {
  const names = new Set<string>();
  for (const [key, value] of Object.entries(profile ?? {})) {
    if (['_id', '_rev', '_type'].includes(key)) continue;
    if (
      CIMD_PROFILE_GROUPS.includes(key) &&
      value &&
      typeof value === 'object'
    ) {
      for (const attribute of Object.keys(value)) {
        names.add(`${key}.${attribute}`);
      }
    } else {
      names.add(key);
    }
  }
  return names;
}

/**
 * The second write of an import failed after the profile was created: it exists with the server's defaults.
 */
class CIMDProfileNotRestoredError extends FrodoError {
  constructor(message: string, cause: Error) {
    super(message, cause);
    // it is an ordinary FrodoError to every reader of the error
    this.name = 'FrodoError';
  }
}

/**
 * Write a CIMD profile so that it is stored exactly as given, whether or not it exists.
 *
 * The server stores what a PUT to an existing id sends, but completes the body with its defaults when it creates the
 * profile (HTTP 201), so a profile that was stored with few attributes would come back expanded. When the answer to a
 * create holds attributes that the body lacked, the same body is written once more (now an update, which stores exactly
 * what is sent). A complete profile needs one write. `_rev` is removed by the api layer; the object passed in is not
 * changed.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {CIMDProfileSkeleton} params.profileData CIMD profile object, plain or wrapped values
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileImportResult>} a promise that resolves to the stored profile, whether it was created and whether the second write ran
 * @throws {FrodoError} if a write fails; if the second write fails the profile exists with the server's defaults and the message says so
 */
export async function putCIMDProfileExact({
  profileId,
  profileData,
  state,
}: {
  profileId: string;
  profileData: CIMDProfileSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}): Promise<CIMDProfileImportResult> {
  const first = await _putCIMDProfile({
    profileId,
    profileData,
    failIfExists: false,
    state,
  });
  if (first.status !== 201) {
    // the profile existed and is stored exactly as sent
    return { profile: first.data, created: false, repaired: false };
  }
  const sent = _attributeNames(profileData);
  const completed = [..._attributeNames(first.data)].filter(
    (name) => !sent.has(name)
  );
  if (completed.length === 0) {
    return { profile: first.data, created: true, repaired: false };
  }
  debugMessage({
    message: `OAuth2CIMDProfileOps.putCIMDProfileExact: the server completed ${profileId} with its defaults (${completed.join(', ')}), writing it again`,
    state,
  });
  try {
    const second = await _putCIMDProfile({
      profileId,
      profileData,
      failIfExists: false,
      state,
    });
    return { profile: second.data, created: true, repaired: true };
  } catch (error) {
    throw new CIMDProfileNotRestoredError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}: created, but not restored to the exported state`,
      error
    );
  }
}

/**
 * Import one profile of the import data: id check, type guard, exact write. Its failure names the profile.
 */
async function _importOneCIMDProfile({
  profileId,
  profileData,
  state,
}: {
  profileId: string;
  profileData: CIMDProfileSkeleton;
  state: State;
}): Promise<CIMDProfileImportResult> {
  try {
    checkCIMDProfileId(profileId);
    const typeId = profileData?._type?._id;
    // a missing _type is accepted (hand-written files)
    if (typeId !== undefined && typeId !== 'CIMDProfile') {
      throw new FrodoError(
        `Wrong agent type! Expected 'CIMDProfile' but got '${typeId}'.`
      );
    }
    return await putCIMDProfileExact({ profileId, profileData, state });
  } catch (error) {
    if (error instanceof CIMDProfileNotRestoredError) throw error;
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId}${describeInvalidAttributes(error, profileData)}`,
      error
    );
  }
}

/**
 * Import CIMD profiles. The import data is usually read from a CIMD profile export file. Every profile is tried: a profile that cannot be imported does not stop the others. A profile whose `_type` names another type fails; a missing `_type` is accepted. No attribute is removed to make a write succeed: an attribute that the server does not accept fails the profile, because a deny list or the SSRF switch must never be dropped silently. The import data is not changed. A realm that does not offer CIMD profiles cannot receive any: one warning names the number of profiles that were skipped, nothing fails and the callback is not called. The scripts and journeys that a profile names must exist before it is imported.
 * @param {object} params structured and named parameters
 * @param {CIMDProfileExportInterface} params.importData CIMD profile import data.
 * @param {ResultCallback<CIMDProfileImportResult>} params.resultCallback Optional callback to process individual results. When given, the outcome of every profile is passed to it as it happens (a failed profile as an error that names the profile) and a failed profile does not throw. Without it, the failures are collected and thrown as one error after every profile was tried.
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileImportResult[]>} a promise that resolves to the result of each profile that was imported
 * @throws {FrodoError} if one or more profiles cannot be imported and there is no result callback.
 */
export async function importCIMDProfiles({
  importData,
  resultCallback,
  state,
}: {
  importData: CIMDProfileExportInterface;
  resultCallback?: ResultCallback<CIMDProfileImportResult>;
  state: State;
}): Promise<CIMDProfileImportResult[]> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.importCIMDProfiles: start`,
    state,
  });
  const realm = getCurrentRealmName(state) + ' realm';
  const profileIds = Object.keys(importData?.cimdProfile ?? {});
  // nothing to import: not even the type list is asked, so a full import without CIMD data is unchanged
  if (profileIds.length === 0) return [];
  if (!(await isCIMDProfileAvailable({ state }))) {
    printMessage({
      message: `Skipped ${profileIds.length} CIMD profile${profileIds.length === 1 ? '' : 's'}: the ${realm} of this deployment does not offer CIMD profiles.`,
      type: 'warn',
      state,
    });
    return [];
  }
  const results: CIMDProfileImportResult[] = [];
  const errors: FrodoError[] = [];
  for (const profileId of profileIds) {
    let result: CIMDProfileImportResult | undefined;
    let failure: FrodoError | undefined;
    try {
      debugMessage({
        message: `OAuth2CIMDProfileOps.importCIMDProfiles: ${profileId}`,
        state,
      });
      result = await _importOneCIMDProfile({
        profileId,
        profileData: importData.cimdProfile[profileId],
        state,
      });
    } catch (error) {
      failure = error;
    }
    if (!failure) results.push(result);
    _reportOutcome({ result, failure, errors, resultCallback });
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing ${realm} CIMD profiles`, errors);
  }
  debugMessage({
    message: `OAuth2CIMDProfileOps.importCIMDProfiles: end`,
    state,
  });
  return results;
}

/**
 * Import a CIMD profile from CIMD profile import data. The import data is not changed.
 * @param {object} params structured and named parameters
 * @param {string} params.profileId CIMD profile id
 * @param {CIMDProfileExportInterface} params.importData CIMD profile import data.
 * @param {State} params.state the state object
 * @returns {Promise<CIMDProfileImportResult>} a promise that resolves to the stored profile, whether it was created and whether the second write ran
 * @throws {FrodoError} with the code `CIMD_PROFILES_NOT_AVAILABLE` if the realm does not offer CIMD profiles
 */
export async function importCIMDProfile({
  profileId,
  importData,
  state,
}: {
  profileId: string;
  importData: CIMDProfileExportInterface;
  state: State;
}): Promise<CIMDProfileImportResult> {
  debugMessage({
    message: `OAuth2CIMDProfileOps.importCIMDProfile: start [${profileId}]`,
    state,
  });
  checkCIMDProfileId(profileId);
  await assertCIMDProfileAvailable({ state });
  const profileData = importData?.cimdProfile?.[profileId];
  if (!profileData) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} CIMD profile ${profileId} not found in import data!`
    );
  }
  const result = await _importOneCIMDProfile({ profileId, profileData, state });
  debugMessage({
    message: `OAuth2CIMDProfileOps.importCIMDProfile: end [${profileId}]`,
    state,
  });
  return result;
}

// ── The CIMD profiles as a file set ─────────────────────────────────────────────────────────────────────────────────
//
// The first type that is visited by realm: one folder of files for each realm, `realms/<realm folder>/realm-config/agents/
// CIMDProfile`, one file for each profile. The functions for a realm are the engine's (`splitRealmList`, `readAndSplitRealmList`,
// `mergeRealmList` and `mergeAndWriteRealmList`). What this type tells them: where the files are, that an id is one name, what
// the files keep (not `_rev`, the modified properties), that a profile is read from the list of the realm (a profile has no read
// of its own that is not the list), and that a key set with private material is replaced last.

/** The agent type of a CIMD profile, which names the folder of its files. */
const CIMD_PROFILE_AGENT_TYPE = 'CIMDProfile';

/**
 * The CIMD profiles in the registry of the configuration types. The type is dynamic and is visited by realm. Its `exportOrder` is
 * the place in the Cloud list of the full pull (the 32nd), in tens (320); its `importOrder` is 1000 plus its `exportOrder`, as for
 * every type that is not static. A deployment that does not list the agent type has no profile in the realm, which is a notice
 * and not a failure, so the type is offered on every deployment.
 */
export const cimdProfilesConfigType: ConfigTypeDescriptor = {
  key: 'oauth-cimd-profiles',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 320,
  importOrder: 1320,
  pull: pullCimdProfilesConfig,
  push: pushCimdProfilesConfig,
  secrets: 'replace',
};

/**
 * What the engine needs to know about the folder of the profiles of a realm: where it is, that an id is one name, and that a file
 * is called after its id with every character of a path written as `%XX`, the colon too (the way that these files were always named).
 */
const cimdProfilesSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: agentFolderOf(realmFolder, CIMD_PROFILE_AGENT_TYPE),
  idPrefix: '',
  type: cimdProfilesConfigType,
  nameOf: encodedName,
});

/**
 * Split the CIMD profiles that a tenant answered into a file set: one file for each profile in the folder of its realm, the
 * plain shape of the profile (see `pullCimdProfilesConfig`). Pure: it reads no tenant and no file, and prints nothing.
 * @param {Record<string, unknown[]>} profiles the list that the tenant answered for each realm, as `readCIMDProfiles` gives it; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the profiles, for each realm
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitCimdProfilesConfig({
  profiles,
  overrides,
}: {
  profiles: Record<string, unknown[]>;
  overrides?: RealmOverrides;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(profiles).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects: plainObjects(objects) }] },
    })),
    specOf: cimdProfilesSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
  });
}

/**
 * Merge a file set back into the CIMD profiles of every realm that it has a folder for: the `.json` files of the folder of each
 * realm are read, in the order of their paths, and nothing else is listed or read. The id of a profile is the `_id` that its file
 * holds, never the name of the file. A file that cannot be used is a result of its own with its path and the error, which never
 * holds the id that the file holds. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the profile of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeCimdProfilesConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const merged: [string, ListRead[]][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: cimdProfilesSpecOf,
    fillValuesOf: keySetFillValues,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * What a read of the CIMD profiles of one realm gives the engine.
 * @param {string} realm the realm, which the state is set to
 * @param {Record<string, string[]>} select Optional. The ids to read, for each realm
 * @param {State} state the state
 * @returns {Promise<RealmRead>} that the realm does not offer the type, or its profiles in the plain shape
 */
async function readCimdProfilesOfRealm({
  realm,
  select,
  state,
}: {
  realm: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<RealmRead> {
  const ids = selectedIds(select, realm);
  // nothing is asked for in this realm: nothing is requested
  if (ids?.length === 0) return { lists: [{ objects: [] }] };
  const failed: RealmObjectFailure[] = [];
  const asked = (ids ?? []).filter((id) => {
    const refusal = refusalOfListId(id, '');
    if (refusal) failed.push({ kind: 'refused', id, message: refusal.message });
    return !refusal;
  });
  if (ids !== undefined && asked.length === 0) {
    return { lists: [{ objects: [], failed }] };
  }
  if (!(await isCIMDProfileAvailable({ state }))) {
    return ids === undefined
      ? { offered: false }
      : {
          offered: false,
          failed: [
            ...failed,
            ...asked.map((id) => ({
              id,
              message: 'its realm does not offer this type of object',
            })),
          ],
        };
  }
  const profiles = await readCIMDProfiles({ state });
  if (ids === undefined) {
    return { lists: [{ objects: plainObjects(profiles) }] };
  }
  const objects: unknown[] = [];
  for (const id of asked) {
    // a profile is found by its id, and then ignoring case, as `readCIMDProfile` finds it: the stored id names the file
    const found =
      profiles.find((profile) => profile._id === id) ??
      profiles.find(
        (profile) => profile._id?.toLowerCase() === id.toLowerCase()
      );
    if (found) objects.push(found);
    else failed.push({ id, message: 'it does not exist in the realm' });
  }
  return { lists: [{ objects: plainObjects(objects), failed }] };
}

/**
 * Pull the CIMD profiles: for every realm that is visited, ask whether it offers the type and read the list of its profiles (one
 * request each, in the realm), and split them. A profile is the list item, so no request is made for one profile. A read that
 * fails is the finding of its realm and gives no file set for it: an empty file set would own the folder, and a caller that cleans
 * an owned folder would remove every profile that it holds.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the profiles to read, for each realm
 * @param {RealmOverrides} overrides Optional. The overrides of the profiles, for each realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullCimdProfilesConfig({
  realm,
  select,
  overrides,
  state,
}: {
  realm?: string;
  select?: Record<string, string[]>;
  overrides?: RealmOverrides;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmList({
    realm,
    selectedRealms: select === undefined ? undefined : Object.keys(select),
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: (visit) =>
      readCimdProfilesOfRealm({ realm: visit, select, state }),
    specOf: cimdProfilesSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
    partial: select !== undefined,
    state,
  });
}

/**
 * Push the CIMD profiles: merge the files of the folder of every realm and write each profile with the id check, the guard for the
 * `_type` and the exact write of `importCIMDProfiles`, one profile after the other, in the order of the ids. A realm that does not
 * offer the type receives nothing. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushCimdProfilesConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteRealmList({
    reader,
    realm,
    specOf: cimdProfilesSpecOf,
    fillValuesOf: keySetFillValues,
    isOffered: () => isCIMDProfileAvailable({ state }),
    state,
    write: async ({ id, object }) => {
      const profile = withoutOperationalAttributes(object);
      // refuses a `_type` that is not an object (the import of one profile reads an object only); a `_type` that names another
      // type is refused by the import of one profile, with its own sentence
      declaredAgentType(profile);
      return _importOneCIMDProfile({
        profileId: id,
        profileData: profile as unknown as CIMDProfileSkeleton,
        state,
      });
    },
  });
}
