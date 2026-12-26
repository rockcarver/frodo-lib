import { type NoIdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteOAuth2TrustedJwtIssuer as _deleteOAuth2TrustedJwtIssuer,
  getOAuth2TrustedJwtIssuer as _getOAuth2TrustedJwtIssuer,
  getOAuth2TrustedJwtIssuers as _getOAuth2TrustedJwtIssuers,
  putOAuth2TrustedJwtIssuer as _putOAuth2TrustedJwtIssuer,
  type OAuth2TrustedJwtIssuerSkeleton,
} from '../api/OAuth2TrustedJwtIssuerApi';
import { State } from '../shared/State';
import { debugMessage, printMessage } from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { encodedName } from '../utils/FileSetPathUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import {
  readValidAttributesToRepair,
  repairKeepsAMember,
} from '../utils/InvalidAttributeUtils';
import { cloneDeep } from '../utils/JsonUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { type AgentExportInterface } from './AgentOps';
import { FrodoError, isNotFoundError } from './FrodoError';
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
import { routeAgentSection } from './internal/AgentSectionRouting';
import {
  listedRealm,
  mergeAndWriteRealmList,
  mergeRealmList,
  readAndSplitRealmList,
  refusalOfListId,
  splitRealmList,
  statusWords,
  type ListRead,
  type RealmObjectFailure,
  type RealmOverrides,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import {
  itemsOfPage,
  noteSkipped,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type LeftOutAttributesCallback,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';

/**
 * Callback that tells the caller which attributes of a trusted jwt issuer were left out. The server refuses an attribute
 * that it does not know ("Invalid attribute specified."); the library then leaves the unknown top-level attributes out of
 * a copy of the body and sends it once more (and prints one warning). When the issuer was stored without such attributes,
 * the callback is called once for that issuer, after the second request has succeeded. It is not called when nothing was
 * left out, and not when the issuer could not be stored. The callback should not throw: an error it throws ends that call
 * with that error (an import of several issuers reports it as the failure of that one issuer).
 * @param {string} issuerId the id of the trusted jwt issuer that was stored without the attributes
 * @param {string[]} attributes the names of the top-level attributes that were left out (the names the warning prints); a new array that the callback may keep
 */
export type OAuth2TrustedJwtIssuerLeftOutAttributesCallback =
  LeftOutAttributesCallback;

export type OAuth2TrustedJwtIssuer = {
  /**
   * Create an empty OAuth2 trusted jwt issuer export template
   * @returns {OAuth2TrustedJwtIssuerExportInterface} an empty OAuth2 trusted jwt issuer export template
   */
  createOAuth2TrustedJwtIssuerExportTemplate(): OAuth2TrustedJwtIssuerExportInterface;
  /**
   * Read all OAuth2 trusted jwt issuers. A realm that the deployment does not offer trusted jwt issuers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without issuers: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of issuers, and a list that says it is cut, fail as well.
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of trusted jwt issuer objects
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer trusted jwt issuers; without a code if the request fails, the answer is not a list of issuers, or the list was cut
   */
  readOAuth2TrustedJwtIssuers(): Promise<OAuth2TrustedJwtIssuerSkeleton[]>;
  /**
   * Read OAuth2 trusted jwt issuer
   * @param {string} issuerId trusted jwt issuer id
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
   */
  readOAuth2TrustedJwtIssuer(
    issuerId: string
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Create OAuth2 trusted jwt issuer. The server refuses an attribute that it does not know: see `updateOAuth2TrustedJwtIssuer`
   * for what happens then.
   * @param {string} issuerId trusted jwt issuer id
   * @param {any} issuerData trusted jwt issuer object
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is told which attributes were left out of the stored issuer
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
   */
  createOAuth2TrustedJwtIssuer(
    issuerId: string,
    issuerData: OAuth2TrustedJwtIssuerSkeleton,
    leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Update or create OAuth2 trusted jwt issuer. When the server refuses the body with "Invalid attribute specified." and
   * the body has top-level attributes that the server does not list as valid, only those attributes are left out of a
   * copy of the body, which is sent once more, and a warning names them; the object that was passed in is not changed.
   * When no top-level attribute is unknown, nothing is sent a second time and the error says what the server accepts.
   * A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is sent a second time and the error says that the server did not say which attributes it accepts. A list that names none of the top-level attributes of the body except `_id`, `_type` and `_rev` is not used either, because the copy would hold nothing of the body: nothing is sent a second time and the error says that the server accepts none of the attributes of the issuer.
   * A caller that must not store less than it was given passes a `leftOutCallback`: it is told which attributes were left out.
   * @param {string} issuerId trusted jwt issuer id
   * @param {any} issuerData trusted jwt issuer object
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is called once, with the id of the issuer and the names of the attributes, when the issuer was stored without attributes of the body
   * @returns {Promise<any>} a promise that resolves to an trusted jwt issuer object
   */
  updateOAuth2TrustedJwtIssuer(
    issuerId: string,
    issuerData: OAuth2TrustedJwtIssuerSkeleton,
    leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Delete all OAuth2 trusted jwt issuers. Every issuer is tried: an issuer that cannot be deleted does not stop the others. A realm that the deployment does not offer trusted jwt issuers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every issuer is passed to it as it happens (a failed issuer as an error that names it) and a failed issuer does not throw. Without it, the failures are collected and thrown as one error after every issuer was tried. Failing to read the issuers always throws.
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of the deleted trusted jwt issuers
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer trusted jwt issuers. An issuer that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteOAuth2TrustedJwtIssuers(
    resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>
  ): Promise<OAuth2TrustedJwtIssuerSkeleton[]>;
  /**
   * Delete OAuth2 trusted jwt issuer
   * @param {string} issuerId trusted jwt issuer id
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
   * @throws {FrodoError} If the issuer id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteOAuth2TrustedJwtIssuer(
    issuerId: string
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Export all OAuth2 trusted jwt issuers. A realm that the deployment does not offer trusted jwt issuers in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the result holds none, and nothing is reported.
   * @param {OAuth2TrustedJwtIssuerExportOptions} options deprecated, has no effect: a trusted jwt issuer has no scripts
   * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} resultCallback Optional callback to process individual results. When given, every issuer that is part of the export is passed to it as it happens. Failing to read the issuers always throws.
   * @returns {Promise<OAuth2TrustedJwtIssuerExportInterface>} a promise that resolves to the export data
   */
  exportOAuth2TrustedJwtIssuers(
    options?: OAuth2TrustedJwtIssuerExportOptions,
    resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>
  ): Promise<OAuth2TrustedJwtIssuerExportInterface>;
  /**
   * Export OAuth2 trusted jwt issuer by ID
   * @param {string} issuerId oauth2 trusted jwt issuer id
   * @param {OAuth2TrustedJwtIssuerExportOptions} options deprecated, has no effect: a trusted jwt issuer has no scripts
   * @returns {Promise<OAuth2TrustedJwtIssuerExportInterface>} a promise that resolves to the export data
   */
  exportOAuth2TrustedJwtIssuer(
    issuerId: string,
    options?: OAuth2TrustedJwtIssuerExportOptions
  ): Promise<OAuth2TrustedJwtIssuerExportInterface>;
  /**
   * Import OAuth2 trusted jwt issuer by ID. The import data is not modified.
   * @param {string} issuerId trusted jwt issuer id
   * @param {OAuth2TrustedJwtIssuerImportData} importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
   * @param {OAuth2TrustedJwtIssuerImportOptions} options deprecated, has no effect: a trusted jwt issuer has no scripts
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is called once per issuer, with its id and the names of the attributes, when the issuer was stored without attributes of its body (see `updateOAuth2TrustedJwtIssuer`)
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to the imported trusted jwt issuer
   */
  importOAuth2TrustedJwtIssuer(
    issuerId: string,
    importData: OAuth2TrustedJwtIssuerImportData,
    options?: OAuth2TrustedJwtIssuerImportOptions,
    leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Import first OAuth2 trusted jwt issuer. The import data is not modified.
   * @param {OAuth2TrustedJwtIssuerImportData} importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
   * @param {OAuth2TrustedJwtIssuerImportOptions} options deprecated, has no effect: a trusted jwt issuer has no scripts
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is called once per issuer, with its id and the names of the attributes, when the issuer was stored without attributes of its body (see `updateOAuth2TrustedJwtIssuer`)
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is told which attributes were left out of the stored issuer (see {@link updateOAuth2TrustedJwtIssuer})
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to the imported trusted jwt issuer
   */
  importFirstOAuth2TrustedJwtIssuer(
    importData: OAuth2TrustedJwtIssuerImportData,
    options?: OAuth2TrustedJwtIssuerImportOptions,
    leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
  ): Promise<OAuth2TrustedJwtIssuerSkeleton>;
  /**
   * Import OAuth2 trusted jwt issuers. The import data is not modified. Every issuer is tried: an issuer that cannot be imported does not stop the others. Import data without issuers is an empty import.
   * @param {OAuth2TrustedJwtIssuerImportData} importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
   * @param {OAuth2TrustedJwtIssuerImportOptions} options deprecated, has no effect: a trusted jwt issuer has no scripts
   * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every issuer is passed to it as it happens (a failed issuer as an error that names it) and a failed issuer does not throw. Without it, the failures are collected and thrown as one error after every issuer was tried.
   * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is called once per issuer, with its id and the names of the attributes, when the issuer was stored without attributes of its body (see `updateOAuth2TrustedJwtIssuer`)
   * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of the imported trusted jwt issuers
   */
  importOAuth2TrustedJwtIssuers(
    importData: OAuth2TrustedJwtIssuerImportData,
    options?: OAuth2TrustedJwtIssuerImportOptions,
    resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>,
    leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
  ): Promise<OAuth2TrustedJwtIssuerSkeleton[]>;
  /**
   * Pull the trusted JWT issuers of every realm (or of one realm, or the ones that are named) as a file set. An issuer is a trust anchor: a JWT that it signs is accepted as a grant, so what the files hold decides who may obtain tokens after the next push. The file set holds one file for each issuer, `realms/<realm folder>/realm-config/agents/TrustedJwtIssuer/<name>.json`, where the folder of the root realm is `root`, and owns the folder of every realm that was read, also when the realm has no issuer. When the read was narrowed to the objects that were named, the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. The pull lists the issuers of a realm with `readOAuth2TrustedJwtIssuers` and reads each of them with `readOAuth2TrustedJwtIssuer`, one request for the list and one for each issuer, in the realm, and splits what it read. The file is the issuer in the plain shape (a property that is set on the object as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The overrides, if there are any, are merged into the issuer after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill; an entry names an issuer by its id, ignoring case. A key set (`jwkSet`) that holds private or secret key material is never written, the overrides included: the file has `${<ID>_JWKSET}` in its place and a finding of the kind `notice` says so. A `jwkSet` that is a text that is not strict JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), is a text more than three levels deep, or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts could hold a private key and cannot be looked into: it is not written either, the file has the same placeholder, and the notice says that it could not be read. The raw text of a key set that looks public is looked at as well: a private or symmetric member name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, in any case or spelling) or a PEM block anywhere in it, also in a member that is not a key or in a text inside a text, makes it secret. The name of a file is the id of the issuer, made into a name that a file can have. A secret that the key set rule does not cover, such as a `password` in the clear, is not written either: the rule of the pull for secrets (`frodo.utils.secrets`, core record 0032) writes a variable `${OAUTH_ISSUERS_<REALM>_<ID>_<PLACE>}` in its place, which ends with a checksum when a name is not lower-case letters and digits, with a `notice` finding that names the place and the variable and never the value, and a push fills it from the value of that name. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: an issuer whose id is not one name or holds `${` (no request is sent for it), one that cannot be read, one that leaves no file name, and one whose file name another issuer has (the id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read is a finding that names its folder, and the other realms are still pulled; it owns no folder, so that a caller that cleans owned folders removes nothing for it. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`), with the status. The root realm of a Cloud deployment (it has none) and an entry of the overrides that matched no issuer are findings of the kind `notice`. Two issuers whose ids differ only in case and leave one file name have one file (the id that sorts first, in ordinal order, keeps it), and the other is a finding of the kind `collision`. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the issuers to read, for each realm; the list is not read, each issuer is read by its id, and a realm that it does not name is not read. An id that no issuer of the realm has, or that is not an id of the type, is a finding for it
   * @param {RealmOverrides} overrides Optional. The overrides of the issuers, for each realm: a list of entries, each with the id of an issuer and the values to merge into it
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullTrustedJwtIssuersConfig(
    realm?: string,
    select?: Record<string, string[]>,
    overrides?: RealmOverrides
  ): Promise<PullResult>;
  /**
   * Push the trusted JWT issuers from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/agents/TrustedJwtIssuer` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process; a placeholder that stands for a whole key set is filled with the key set as it is), and write each issuer with `updateOAuth2TrustedJwtIssuer`, with the state set to its realm: an issuer that does not exist is created and one that does is replaced by the file. An issuer is a trust anchor (a JWT signed by it is accepted as a grant), so a push changes who may obtain tokens: read the files before pushing them. The server completes an issuer that it creates with its defaults, so an issuer that did not exist is written a second time, to make the tenant equal to the file; the realm is asked for its issuers once, before the first write. An issuer is never deleted. The id of an issuer is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. A file of another `_type` is refused and nothing is sent for it; a file without a `_type` is accepted. A `_type` that is not an object (a text, `null`, a list) is refused like a `_type` of another type. Two files of one folder whose ids differ only in case are not both pushed: the server holds one object for them, so the later file (in the order of the paths) fails with an error that names the path of the earlier one. The server refuses an attribute that it does not know and the library then leaves it out and stores the issuer without it: that is the error of the outcome, which names the attributes (the issuer stays stored without them). The issuers are written in the order of their ids, realm by realm. The root realm of a Cloud deployment is not visited. Whatever fails for an issuer (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a file of another `_type`, a refusal of the tenant, the second write) is the error of its outcome, and the push does not throw for it: the other issuers are pushed. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request can hold a key set. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushTrustedJwtIssuersConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
};

export default (state: State): OAuth2TrustedJwtIssuer => {
  return {
    createOAuth2TrustedJwtIssuerExportTemplate(): OAuth2TrustedJwtIssuerExportInterface {
      return createOAuth2TrustedJwtIssuerExportTemplate({ state });
    },
    async readOAuth2TrustedJwtIssuers(): Promise<
      OAuth2TrustedJwtIssuerSkeleton[]
    > {
      return readOAuth2TrustedJwtIssuers({ state });
    },
    async readOAuth2TrustedJwtIssuer(
      issuerId: string
    ): Promise<OAuth2TrustedJwtIssuerSkeleton> {
      return readOAuth2TrustedJwtIssuer({ issuerId, state });
    },
    async createOAuth2TrustedJwtIssuer(
      issuerId: string,
      issuerData: OAuth2TrustedJwtIssuerSkeleton,
      leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
    ): Promise<OAuth2TrustedJwtIssuerSkeleton> {
      return createOAuth2TrustedJwtIssuer({
        issuerId,
        issuerData,
        leftOutCallback,
        state,
      });
    },
    async updateOAuth2TrustedJwtIssuer(
      issuerId: string,
      issuerData: OAuth2TrustedJwtIssuerSkeleton,
      leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
    ): Promise<OAuth2TrustedJwtIssuerSkeleton> {
      return updateOAuth2TrustedJwtIssuer({
        issuerId,
        issuerData,
        leftOutCallback,
        state,
      });
    },
    async deleteOAuth2TrustedJwtIssuers(
      resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>
    ): Promise<OAuth2TrustedJwtIssuerSkeleton[]> {
      return deleteOAuth2TrustedJwtIssuers({ resultCallback, state });
    },
    async deleteOAuth2TrustedJwtIssuer(
      issuerId: string
    ): Promise<OAuth2TrustedJwtIssuerSkeleton> {
      return deleteOAuth2TrustedJwtIssuer({ issuerId, state });
    },
    async exportOAuth2TrustedJwtIssuers(
      options?: OAuth2TrustedJwtIssuerExportOptions,
      resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>
    ): Promise<OAuth2TrustedJwtIssuerExportInterface> {
      return exportOAuth2TrustedJwtIssuers({ options, resultCallback, state });
    },
    async exportOAuth2TrustedJwtIssuer(
      issuerId: string
    ): Promise<OAuth2TrustedJwtIssuerExportInterface> {
      return exportOAuth2TrustedJwtIssuer({ issuerId, state });
    },
    async importOAuth2TrustedJwtIssuer(
      issuerId: string,
      importData: OAuth2TrustedJwtIssuerImportData,
      _options?: OAuth2TrustedJwtIssuerImportOptions,
      leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
    ) {
      return importOAuth2TrustedJwtIssuer({
        issuerId,
        importData,
        leftOutCallback,
        state,
      });
    },
    async importFirstOAuth2TrustedJwtIssuer(
      importData: OAuth2TrustedJwtIssuerImportData,
      _options?: OAuth2TrustedJwtIssuerImportOptions,
      leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
    ) {
      return importFirstOAuth2TrustedJwtIssuer({
        importData,
        leftOutCallback,
        state,
      });
    },
    async importOAuth2TrustedJwtIssuers(
      importData: OAuth2TrustedJwtIssuerImportData,
      _options?: OAuth2TrustedJwtIssuerImportOptions,
      resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>,
      leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback
    ): Promise<OAuth2TrustedJwtIssuerSkeleton[]> {
      return importOAuth2TrustedJwtIssuers({
        importData,
        resultCallback,
        leftOutCallback,
        state,
      });
    },
    async pullTrustedJwtIssuersConfig(realm, select, overrides) {
      return pullTrustedJwtIssuersConfig({ realm, select, overrides, state });
    },
    async pushTrustedJwtIssuersConfig(reader, realm) {
      return pushTrustedJwtIssuersConfig({ reader, realm, state });
    },
  };
};

/**
 * OAuth2 trusted jwt issuer export options
 * @deprecated The options have no effect: a trusted jwt issuer has no scripts. The parameter is kept so that no caller breaks; it will be removed in the next major version.
 */
export interface OAuth2TrustedJwtIssuerExportOptions {
  /**
   * @deprecated Has no effect.
   */
  useStringArrays?: boolean;
  /**
   * @deprecated Has no effect.
   */
  deps?: boolean;
}

/**
 * OAuth2 trusted jwt issuer import options
 * @deprecated The options have no effect: a trusted jwt issuer has no scripts. The parameter is kept so that no caller breaks; it will be removed in the next major version.
 */
export interface OAuth2TrustedJwtIssuerImportOptions {
  /**
   * @deprecated Has no effect.
   */
  deps?: boolean;
}

export interface OAuth2TrustedJwtIssuerExportInterface {
  meta?: ExportMetaData;
  trustedJwtIssuer: Record<string, OAuth2TrustedJwtIssuerSkeleton>;
}

/**
 * The data of a trusted jwt issuer import: an export of trusted jwt issuers, or
 * an agent export (the `agent export` file of the 4.x line) that holds trusted
 * jwt issuers in its `agent` section.
 */
export type OAuth2TrustedJwtIssuerImportData =
  OAuth2TrustedJwtIssuerExportInterface | AgentExportInterface;

/**
 * The trusted jwt issuers an import reads: those of the `trustedJwtIssuer`
 * section, extended with those of the `agent` section that the first section
 * does not have (a copy in the `trustedJwtIssuer` section wins). The import data
 * is not modified.
 * @param {OAuth2TrustedJwtIssuerImportData} importData the import data
 * @returns {Record<string, OAuth2TrustedJwtIssuerSkeleton>} the issuers by id
 */
function getIssuersToImport(
  importData: OAuth2TrustedJwtIssuerImportData
): Record<string, OAuth2TrustedJwtIssuerSkeleton> {
  return routeAgentSection(importData).routed.trustedJwtIssuer ?? {};
}

/**
 * Create an empty OAuth2 trusted jwt issuer export template
 * @returns {OAuth2TrustedJwtIssuerExportInterface} an empty OAuth2 trusted jwt issuer export template
 */
export function createOAuth2TrustedJwtIssuerExportTemplate({
  state,
}: {
  state: State;
}): OAuth2TrustedJwtIssuerExportInterface {
  return {
    meta: getMetadata({ state }),
    trustedJwtIssuer: {},
  } as OAuth2TrustedJwtIssuerExportInterface;
}

/**
 * Report the outcome of one issuer: to the result callback if there is one, otherwise a failure is collected.
 * @param {object} params structured and named parameters
 * @param {OAuth2TrustedJwtIssuerSkeleton} params.issuer the issuer that was processed (undefined if it failed)
 * @param {FrodoError} params.failure the error that names the issuer (undefined if it succeeded)
 * @param {FrodoError[]} params.errors where the failures are collected when there is no result callback
 * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} params.resultCallback Optional callback to process individual results
 */
function _reportIssuerResult({
  issuer,
  failure,
  errors,
  resultCallback,
}: {
  issuer?: OAuth2TrustedJwtIssuerSkeleton;
  failure?: FrodoError;
  errors: FrodoError[];
  resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>;
}) {
  if (failure) {
    if (resultCallback) {
      resultCallback(failure, undefined);
    } else {
      errors.push(failure);
    }
  } else if (resultCallback) {
    resultCallback(undefined, issuer);
  }
}

/**
 * Get all OAuth2 trusted jwt issuers. A realm that the deployment does not offer trusted jwt issuers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list.
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of trusted jwt issuer objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer trusted jwt issuers; without a code if the request fails, the answer is not a page of issuers, or the page says that it is cut
 */
export async function readOAuth2TrustedJwtIssuers({
  state,
}: {
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton[]> {
  try {
    return itemsOfPage<OAuth2TrustedJwtIssuerSkeleton>(
      await _getOAuth2TrustedJwtIssuers({ state }),
      'trusted issuers'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} trusted issuers`,
      error
    );
  }
}

/**
 * Get OAuth2 trusted jwt issuer
 * @param {string} issuerId trusted jwt issuer id
 * @returns {Promise<any>} a promise that resolves to an trusted jwt issuer object
 */
export async function readOAuth2TrustedJwtIssuer({
  issuerId,
  state,
}: {
  issuerId: string;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  try {
    return await _getOAuth2TrustedJwtIssuer({ id: issuerId, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
      error
    );
  }
}

/**
 * Create OAuth2 trusted jwt issuer
 * @param {object} params structured and named parameters
 * @param {string} params.issuerId trusted jwt issuer id
 * @param {OAuth2TrustedJwtIssuerSkeleton | NoIdObjectSkeletonInterface} params.issuerData trusted jwt issuer object
 * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} params.leftOutCallback Optional callback that is told which attributes were left out of the stored issuer (see {@link updateOAuth2TrustedJwtIssuer})
 * @param {State} params.state state object
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
 */
export async function createOAuth2TrustedJwtIssuer({
  issuerId,
  issuerData,
  leftOutCallback,
  state,
}: {
  issuerId: string;
  issuerData: OAuth2TrustedJwtIssuerSkeleton | NoIdObjectSkeletonInterface;
  leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  debugMessage({
    message: `OAuth2TrustedJwtIssuerOps.createOAuth2TrustedJwtIssuer: start`,
    state,
  });
  try {
    await readOAuth2TrustedJwtIssuer({ issuerId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId} already exists`,
        error
      );
    }
    try {
      const result = await updateOAuth2TrustedJwtIssuer({
        issuerId,
        issuerData,
        leftOutCallback,
        state,
      });
      debugMessage({
        message: `OAuth2TrustedJwtIssuerOps.createOAuth2TrustedJwtIssuer: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId} already exists!`
  );
}

/**
 * Update or create OAuth2 trusted jwt issuer. When the server refuses the body with "Invalid attribute specified." and
 * the body has top-level attributes that the server does not list as valid, only those attributes are left out of a
 * copy of the body, which is sent once more, and a warning names them; the object that was passed in is not changed.
 * When no top-level attribute is unknown, nothing is sent a second time and the error says what the server accepts.
 * A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is sent a second time and the error says that the server did not say which attributes it accepts. A list that names none of the top-level attributes of the body except `_id`, `_type` and `_rev` is not used either, because the copy would hold nothing of the body: nothing is sent a second time and the error says that the server accepts none of the attributes of the issuer.
 * A caller that must not store less than it was given passes a `leftOutCallback`: it is told which attributes were left out.
 * @param {object} params structured and named parameters
 * @param {string} params.issuerId trusted jwt issuer id
 * @param {any} params.issuerData trusted jwt issuer object
 * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} params.leftOutCallback Optional callback that is called once, with the id of the issuer and the names of the attributes, when the issuer was stored without attributes of the body. It is called after the second request has succeeded, not when nothing was left out and not when the issuer could not be stored
 * @param {State} params.state state object
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
 */
export async function updateOAuth2TrustedJwtIssuer({
  issuerId,
  issuerData,
  leftOutCallback,
  state,
}: {
  issuerId: string;
  issuerData: OAuth2TrustedJwtIssuerSkeleton | NoIdObjectSkeletonInterface;
  leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  debugMessage({
    message: `OAuth2TrustedJwtIssuerOps.putOAuth2TrustedJwtIssuer: start`,
    state,
  });
  try {
    const response = await _putOAuth2TrustedJwtIssuer({
      id: issuerId,
      issuerData,
      state,
    });
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.putOAuth2TrustedJwtIssuer: end`,
      state,
    });
    return response;
  } catch (error) {
    if (
      error.response?.status === 400 &&
      error.response?.data?.message === 'Invalid attribute specified.'
    ) {
      // Only a non-empty list of names is used: an empty list would name
      // every attribute of the body as unknown, and the retry would send the
      // issuer with nothing of what the caller gave.
      const validAttributes = readValidAttributesToRepair(error.response);
      // A list that names none of the attributes of the body except the system
      // attributes would leave a copy that holds nothing of the body: it is
      // not used either.
      const keepsAnAttribute = validAttributes
        ? repairKeepsAMember(issuerData, validAttributes)
        : false;
      // The server lists the attributes it accepts (the top-level ones of the
      // issuer; a wrapped value `{ value, inherited }` is one attribute), so
      // the invalid ones are the top-level attributes of the body that are
      // not in that list. The system attributes (`_id`, `_type`) are never
      // judged: the server ignores `_type` and `_id` is the object's own.
      const invalidAttributes = keepsAnAttribute
        ? Object.keys(issuerData).filter(
            (attribute) =>
              attribute !== '_id' &&
              attribute !== '_type' &&
              !validAttributes.includes(attribute)
          )
        : [];
      if (invalidAttributes.length === 0) {
        // Nothing in the body can be named as unknown (the list is missing, or
        // the invalid attribute is inside a valid one): a second request would
        // be refused the same way, so there is no retry.
        throw new FrodoError(
          `Error updating ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}: the server refused an attribute${
            !validAttributes
              ? ' and did not say which ones it accepts'
              : keepsAnAttribute
                ? ` and none of the attributes of the issuer is unknown to it (it accepts: ${validAttributes.join(', ')})`
                : ` and accepts none of the attributes of the issuer (it accepts: ${validAttributes.join(', ')})`
          }`,
          error
        );
      }
      let response: OAuth2TrustedJwtIssuerSkeleton;
      try {
        // Work on a copy: the object of the caller keeps what the server
        // rejected. Only the attributes that the server does not know are
        // left out, once; a valid attribute is never touched.
        const retryData = cloneDeep(issuerData);
        for (const attribute of invalidAttributes) {
          delete retryData[attribute];
        }
        printMessage({
          message: `\n- Removing invalid attribute${invalidAttributes.length === 1 ? '' : 's'} from trusted issuer ${issuerId}: ${invalidAttributes.join(', ')}`,
          type: 'warn',
          state,
        });
        response = await _putOAuth2TrustedJwtIssuer({
          id: issuerId,
          issuerData: retryData,
          state,
        });
      } catch (error) {
        throw new FrodoError(
          `Error updating ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
          error
        );
      }
      debugMessage({
        message: `OAuth2TrustedJwtIssuerOps.putOAuth2TrustedJwtIssuer: end`,
        state,
      });
      // The issuer is stored: tell the caller what is missing from it. This
      // is outside the try block on purpose, so that a callback that throws
      // is not reported as a failed update of an issuer that was stored.
      leftOutCallback?.(issuerId, [...invalidAttributes]);
      return response;
    } else {
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
        error
      );
    }
  }
}

/**
 * Delete all OAuth2 trusted jwt issuers
 * Every issuer is tried: an issuer that cannot be deleted does not stop the others. A realm that the deployment does not offer trusted jwt issuers in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @param {object} params structured and named parameters
 * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every issuer is passed to it as it happens (a failed issuer as an error that names it) and a failed issuer does not throw. Without it, the failures are collected and thrown as one error after every issuer was tried. Failing to read the issuers always throws.
 * @param {State} params.state state object
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of the deleted trusted jwt issuers
 * @throws {FrodoError} If the issuers cannot be read (always, with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer trusted jwt issuers), or if one or more issuers cannot be deleted and there is no result callback.
 */
export async function deleteOAuth2TrustedJwtIssuers({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton[]> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.deleteOAuth2TrustedJwtIssuers: start`,
      state,
    });
    const result: OAuth2TrustedJwtIssuerSkeleton[] = [];
    const issuers = await readOAuth2TrustedJwtIssuers({ state });
    for (const issuer of issuers) {
      let failure: FrodoError | undefined;
      try {
        debugMessage({
          message: `OAuth2TrustedJwtIssuerOps.deleteOAuth2TrustedJwtIssuers: '${issuer._id}'`,
          state,
        });
        await _deleteOAuth2TrustedJwtIssuer({ id: issuer._id, state });
      } catch (error) {
        failure = new FrodoError(
          `Error deleting ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuer._id}`,
          error
        );
      }
      if (!failure) result.push(issuer);
      _reportIssuerResult({ issuer, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} trusted issuers`,
        errors
      );
    }
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.deleteOAuth2TrustedJwtIssuers: end`,
      state,
    });
    return result;
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} trusted issuers`,
      error
    );
  }
}

/**
 * Delete OAuth2 trusted jwt issuer
 * @param {string} issuerId trusted jwt issuer id
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to an trusted jwt issuer object
 */
export async function deleteOAuth2TrustedJwtIssuer({
  issuerId,
  state,
}: {
  issuerId: string;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  try {
    return await _deleteOAuth2TrustedJwtIssuer({ id: issuerId, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
      error
    );
  }
}

/**
 * Export all OAuth2 trusted jwt issuers. A realm that the deployment does not offer trusted jwt issuers in has none to export: the result holds none.
 * @param {object} params structured and named parameters
 * @param {OAuth2TrustedJwtIssuerExportOptions} params.options deprecated, has no effect: a trusted jwt issuer has no scripts
 * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} params.resultCallback Optional callback to process individual results. When given, every issuer that is part of the export is passed to it as it happens. Failing to read the issuers always throws.
 * @param {State} params.state state object
 * @returns {Promise<OAuth2TrustedJwtIssuerExportInterface>} a promise that resolves to the export data
 */
export async function exportOAuth2TrustedJwtIssuers({
  resultCallback,
  state,
}: {
  options?: OAuth2TrustedJwtIssuerExportOptions;
  resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerExportInterface> {
  try {
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuers: start`,
      state,
    });
    const exportData = createOAuth2TrustedJwtIssuerExportTemplate({ state });
    // a realm that does not offer trusted jwt issuers has none to export
    const issuers = await skipWhenNotAvailable({
      run: () => readOAuth2TrustedJwtIssuers({ state }),
      fallback: [] as OAuth2TrustedJwtIssuerSkeleton[],
      caller: 'OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuers',
      what: 'reading the trusted jwt issuers',
      state,
    });
    // The list carries the whole objects, so there is no per-issuer failure
    // here: every issuer is part of the export and is reported as such.
    for (const issuer of issuers) {
      exportData.trustedJwtIssuer[issuer._id] = issuer;
      if (resultCallback) resultCallback(undefined, issuer);
    }
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuers: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} trusted issuers`,
      error
    );
  }
}

/**
 * Export OAuth2 trusted jwt issuer by ID
 * @param {string} issuerId oauth2 trusted jwt issuer id
 * @returns {Promise<OAuth2TrustedJwtIssuerExportInterface>} a promise that resolves to the export data
 */
export async function exportOAuth2TrustedJwtIssuer({
  issuerId,
  state,
}: {
  issuerId: string;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerExportInterface> {
  try {
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuer: start`,
      state,
    });
    const exportData = createOAuth2TrustedJwtIssuerExportTemplate({ state });
    const issuerData = await readOAuth2TrustedJwtIssuer({ issuerId, state });
    exportData.trustedJwtIssuer[issuerData._id] = issuerData;
    debugMessage({
      message: `OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuer: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
      error
    );
  }
}

/**
 * Import OAuth2 trusted jwt issuer by ID. The import data is not modified.
 * @param {string} issuerId trusted jwt issuer id
 * @param {OAuth2TrustedJwtIssuerImportData} importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
 * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} leftOutCallback Optional callback that is told which attributes were left out of the stored issuer (see {@link updateOAuth2TrustedJwtIssuer})
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to the imported trusted jwt issuer
 */
export async function importOAuth2TrustedJwtIssuer({
  issuerId,
  importData,
  leftOutCallback,
  state,
}: {
  issuerId: string;
  importData: OAuth2TrustedJwtIssuerImportData;
  leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  const issuers = getIssuersToImport(importData);
  for (const id of Object.keys(issuers)) {
    if (id === issuerId) {
      try {
        const issuerData = cloneDeep(issuers[id]);
        delete issuerData._provider;
        delete issuerData._rev;
        response = await updateOAuth2TrustedJwtIssuer({
          issuerId: id,
          issuerData,
          leftOutCallback,
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} trusted issuer ${issuerId}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `Trusted issuer ${issuerId} not found in import data!`
    );
  }
  return response;
}

/**
 * Import first OAuth2 trusted jwt issuer. The import data is not modified.
 * @param {OAuth2TrustedJwtIssuerImportData} importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton>} a promise that resolves to the imported trusted jwt issuer
 */
export async function importFirstOAuth2TrustedJwtIssuer({
  importData,
  leftOutCallback,
  state,
}: {
  importData: OAuth2TrustedJwtIssuerImportData;
  leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  const issuers = getIssuersToImport(importData);
  for (const id of Object.keys(issuers)) {
    try {
      const issuerData = cloneDeep(issuers[id]);
      delete issuerData._provider;
      delete issuerData._rev;
      response = await updateOAuth2TrustedJwtIssuer({
        issuerId: id,
        issuerData,
        leftOutCallback,
        state,
      });
      imported.push(id);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} trusted issuer`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No trusted issuers found in import data!`);
  }
  return response;
}

/**
 * Import OAuth2 trusted jwt issuers. The import data is not modified.
 * Every issuer is tried: an issuer that cannot be imported does not stop the others. Import data without issuers is an empty import.
 * @param {object} params structured and named parameters
 * @param {OAuth2TrustedJwtIssuerImportData} params.importData import data: an export of trusted jwt issuers, or an agent export (4.x) that holds trusted jwt issuers in its agent section
 * @param {ResultCallback<OAuth2TrustedJwtIssuerSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every issuer is passed to it as it happens (a failed issuer as an error that names it) and a failed issuer does not throw. Without it, the failures are collected and thrown as one error after every issuer was tried.
 * @param {OAuth2TrustedJwtIssuerLeftOutAttributesCallback} params.leftOutCallback Optional callback that is called once per issuer that was stored without attributes of its body, with the id of the issuer and the names of the attributes (see {@link updateOAuth2TrustedJwtIssuer})
 * @param {State} params.state state object
 * @returns {Promise<OAuth2TrustedJwtIssuerSkeleton[]>} a promise that resolves to an array of the imported trusted jwt issuers
 * @throws {FrodoError} If one or more issuers cannot be imported and there is no result callback.
 */
export async function importOAuth2TrustedJwtIssuers({
  importData,
  resultCallback,
  leftOutCallback,
  state,
}: {
  importData: OAuth2TrustedJwtIssuerImportData;
  resultCallback?: ResultCallback<OAuth2TrustedJwtIssuerSkeleton>;
  leftOutCallback?: OAuth2TrustedJwtIssuerLeftOutAttributesCallback;
  state: State;
}): Promise<OAuth2TrustedJwtIssuerSkeleton[]> {
  const response: OAuth2TrustedJwtIssuerSkeleton[] = [];
  const errors: FrodoError[] = [];
  debugMessage({
    message: `OAuth2TrustedJwtIssuerOps.importOAuth2TrustedJwtIssuers: start`,
    state,
  });
  const issuers = getIssuersToImport(importData);
  for (const id of Object.keys(issuers)) {
    let issuer: OAuth2TrustedJwtIssuerSkeleton | undefined;
    let failure: FrodoError | undefined;
    try {
      const issuerData = cloneDeep(issuers[id]);
      delete issuerData._provider;
      delete issuerData._rev;
      issuer = await updateOAuth2TrustedJwtIssuer({
        issuerId: id,
        issuerData,
        leftOutCallback,
        state,
      });
    } catch (error) {
      failure = new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} trusted issuer ${id}`,
        error
      );
    }
    if (!failure) response.push(issuer);
    _reportIssuerResult({ issuer, failure, errors, resultCallback });
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} trusted issuers`,
      errors
    );
  }
  debugMessage({
    message: `OAuth2TrustedJwtIssuerOps.importOAuth2TrustedJwtIssuers: end`,
    state,
  });
  return response;
}

// ── The trusted JWT issuers as a file set ───────────────────────────────────────────────────────────────────────────
//
// A type that is visited by realm: one folder of files for each realm, `realms/<realm folder>/realm-config/agents/
// TrustedJwtIssuer`, one file for each issuer. The functions for a realm are the engine's. What this type tells them: where the
// files are, that an id is one name, what the files keep (not `_rev`, the modified properties), that an issuer is read by its id
// after the list (the list item is not the single read that the files were always made from), that a key set with private
// material is replaced last and filled again by a push, and what a write is: the update of the issuer, twice for one that did
// not exist.

/** The agent type of a trusted JWT issuer, which names the folder of its files. */
const TRUSTED_JWT_ISSUER_AGENT_TYPE = 'TrustedJwtIssuer';

/**
 * The trusted JWT issuers in the registry of the configuration types. The type is dynamic and is visited by realm. Its
 * `exportOrder` is the place in the Cloud list of the full pull (the 33rd), in tens (330); its `importOrder` is 1000 plus its
 * `exportOrder`, as for every type that is not static. The type exists on every deployment, so a realm is never "without" it.
 */
export const trustedJwtIssuersConfigType: ConfigTypeDescriptor = {
  key: 'oauth-issuers',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 330,
  importOrder: 1330,
  pull: pullTrustedJwtIssuersConfig,
  push: pushTrustedJwtIssuersConfig,
  secrets: 'replace',
};

/**
 * What the engine needs to know about the folder of the issuers of a realm: where it is, that an id is one name, and that a file
 * is called after its id with every character of a path written as `%XX`, the colon too (the way that these files were always named).
 */
const trustedJwtIssuersSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: agentFolderOf(realmFolder, TRUSTED_JWT_ISSUER_AGENT_TYPE),
  idPrefix: '',
  type: trustedJwtIssuersConfigType,
  nameOf: encodedName,
});

/**
 * Split the trusted JWT issuers that a tenant answered into a file set: one file for each issuer in the folder of its realm, the
 * plain shape of the issuer (see `pullTrustedJwtIssuersConfig`). Pure: it reads no tenant and no file, and prints nothing.
 * @param {Record<string, unknown[]>} issuers what the tenant answered for each realm, as `readOAuth2TrustedJwtIssuer` gives each issuer; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the issuers, for each realm
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitTrustedJwtIssuersConfig({
  issuers,
  overrides,
}: {
  issuers: Record<string, unknown[]>;
  overrides?: RealmOverrides;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(issuers).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects: plainObjects(objects) }] },
    })),
    specOf: trustedJwtIssuersSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
  });
}

/**
 * Merge a file set back into the trusted JWT issuers of every realm that it has a folder for: the `.json` files of the folder of
 * each realm are read, in the order of their paths, and nothing else is listed or read. The id of an issuer is the `_id` that its
 * file holds, never the name of the file. A file that cannot be used is a result of its own with its path and the error, which
 * never holds the id that the file holds. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the issuer of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeTrustedJwtIssuersConfig({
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
    specOf: trustedJwtIssuersSpecOf,
    fillValuesOf: keySetFillValues,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * What a read of the trusted JWT issuers of one realm gives the engine: the ids come from the list, or from the selection, and
 * each issuer is read by its id. An id that leaves the route of the request is refused before any request; an issuer that cannot be read is one
 * that is reported, and the others are read. A realm that the deployment does not offer trusted jwt issuers in (its list fails with the code
 * `OPERATION_NOT_AVAILABLE`) answers that it does not offer the type: a finding of the kind `notice`, and no folder.
 * @param {string} realm the realm, which the state is set to
 * @param {Record<string, string[]>} select Optional. The ids to read, for each realm
 * @param {State} state the state
 * @returns {Promise<RealmRead>} the issuers in the plain shape, and the ones that were not read
 */
async function readTrustedJwtIssuersOfRealm({
  realm,
  select,
  state,
}: {
  realm: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<RealmRead> {
  // a realm that a selection does not name has no id, so nothing is requested for it
  const named = selectedIds(select, realm);
  let ids: string[];
  if (named !== undefined) {
    ids = named;
  } else {
    try {
      ids = (await readOAuth2TrustedJwtIssuers({ state })).map((i) => i._id);
    } catch (error) {
      if (!isOperationNotAvailable(error)) throw error;
      // the deployment does not offer trusted jwt issuers in this realm: a notice, not an empty folder
      noteSkipped({
        error,
        caller: 'OAuth2TrustedJwtIssuerOps.pullTrustedJwtIssuersConfig',
        what: 'the trusted jwt issuers of the realm',
        state,
      });
      return { offered: false };
    }
  }
  const objects: unknown[] = [];
  const failed: RealmObjectFailure[] = [];
  for (const id of ids) {
    // a request is never sent for an id that is not one name: it is the finding that the split would give for it
    const refusal = refusalOfListId(id, '');
    if (refusal) {
      failed.push({ kind: 'refused', id, message: refusal.message });
      continue;
    }
    try {
      objects.push(await readOAuth2TrustedJwtIssuer({ issuerId: id, state }));
    } catch (error) {
      failed.push({
        id,
        message: `it could not be read from the tenant${statusWords(error)}`,
      });
    }
  }
  return { lists: [{ objects: plainObjects(objects), failed }] };
}

/**
 * Pull the trusted JWT issuers: for every realm that is visited, list the issuers and read each one (in the realm), and split
 * them. A read of the list that fails is the finding of its realm and gives no file set for it: an empty file set would own the
 * folder, and a caller that cleans an owned folder would remove every issuer that it holds.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the issuers to read, for each realm
 * @param {RealmOverrides} overrides Optional. The overrides of the issuers, for each realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullTrustedJwtIssuersConfig({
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
      readTrustedJwtIssuersOfRealm({ realm: visit, select, state }),
    specOf: trustedJwtIssuersSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
    partial: select !== undefined,
    state,
  });
}

/**
 * Push the trusted JWT issuers: merge the files of the folder of every realm and write each issuer with the update of the issuer,
 * one after the other, in the order of the ids. The realm is asked for its issuers once, before the first write (the answer is
 * kept for the realm, and so is a failure of the question). An issuer that did not exist is written a second time, because the
 * server completes what it creates; the attributes that the server refused, which the library leaves out, are the error of the
 * outcome. A file of another `_type` is refused before a request. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushTrustedJwtIssuersConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  // the ids that a realm has, asked once for the realm, the first time that a file of it is written
  const existingOf = new Map<string, Promise<Set<string>>>();
  const existing = (visit: string): Promise<Set<string>> => {
    if (!existingOf.has(visit)) {
      existingOf.set(
        visit,
        readOAuth2TrustedJwtIssuers({ state }).then(
          (issuers) => new Set(issuers.map((i) => i._id.toLowerCase()))
        )
      );
    }
    return existingOf.get(visit) as Promise<Set<string>>;
  };
  return mergeAndWriteRealmList({
    reader,
    realm,
    specOf: trustedJwtIssuersSpecOf,
    fillValuesOf: keySetFillValues,
    // a realm that the deployment does not offer trusted jwt issuers in receives none: one outcome for the realm says so, and it is no
    // failure. Any other failure of the question is left to the write of each file, which reports it as it always did
    isOffered: async () => {
      try {
        await existing(state.getRealm());
      } catch (error) {
        if (isOperationNotAvailable(error)) {
          noteSkipped({
            error,
            caller: 'OAuth2TrustedJwtIssuerOps.pushTrustedJwtIssuersConfig',
            what: 'the trusted jwt issuers of the realm',
            state,
          });
          return false;
        }
      }
      return true;
    },
    state,
    write: async ({ realm: visit, id, object }) => {
      const body = withoutOperationalAttributes(object);
      const type = declaredAgentType(body);
      if (type !== undefined && type !== TRUSTED_JWT_ISSUER_AGENT_TYPE) {
        throw new FrodoError(
          `The _type of the file is not the agent type ${TRUSTED_JWT_ISSUER_AGENT_TYPE}.`
        );
      }
      const known = await existing(visit);
      const left = new Set<string>();
      const leftOutCallback = (_id: string, attributes: string[]): void => {
        for (const attribute of attributes) left.add(attribute);
      };
      await updateOAuth2TrustedJwtIssuer({
        issuerId: id,
        issuerData: body as unknown as OAuth2TrustedJwtIssuerSkeleton,
        leftOutCallback,
        state,
      });
      // the server completes what it creates: an issuer that did not exist is written again, so that it equals the file
      if (!known.has(id.toLowerCase())) {
        try {
          await updateOAuth2TrustedJwtIssuer({
            issuerId: id,
            issuerData: body as unknown as OAuth2TrustedJwtIssuerSkeleton,
            leftOutCallback,
            state,
          });
        } catch (error) {
          throw new FrodoError(
            'The issuer was created, but the second write that makes it equal to its file failed',
            error
          );
        }
      }
      // an issuer that is stored with less than its file says is a failure: the push may not succeed and store less
      if (left.size > 0) {
        throw new FrodoError(
          `The server refused the attributes ${[...left].join(', ')}: the issuer is stored without them`
        );
      }
    },
  });
}
