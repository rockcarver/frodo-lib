import { type NoIdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteOAuth2Client as _deleteOAuth2Client,
  getOAuth2Client as _getOAuth2Client,
  getOAuth2Clients as _getOAuth2Clients,
  putOAuth2Client as _putOAuth2Client,
  type OAuth2ClientSkeleton,
} from '../api/OAuth2ClientApi';
import { type OAuth2ProviderSkeleton } from '../api/OAuth2ProviderApi';
import { type ScriptSkeleton } from '../api/ScriptApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  findFailedRequest,
  getMetadata,
} from '../utils/ExportImportUtils';
import { sameOnAnyFileSystem } from '../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import {
  readValidAttributesToRepair,
  repairKeepsAMemberOfASection,
} from '../utils/InvalidAttributeUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { isObject } from '../utils/secrets/ReplaceSecrets';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  agentFolderOf,
  declaredAgentType,
  plainObjects,
  plainRealmOverrides,
  selectedIds,
} from './internal/AgentFileShape';
import { redactKeySetsAfterOverrides } from './internal/AgentKeySets';
import { agentVariableName } from './internal/AgentVariableName';
import {
  httpStatusBelow,
  inRealm,
  isCloudRootRealm,
  listedRealm,
  listFolderAsSpelled,
  mergeAndWriteRealmList,
  mergeRealmList,
  overridesOf,
  ownMemberOf,
  realmFolderIfName,
  realmsOfTree,
  realmsToVisit,
  refusalOfListId,
  splitRealmList,
  statusWords,
  unmatchedOverrides,
  withoutRequest,
  type AfterOverrides,
  type ListRead,
  type RealmObjectFailure,
  type RealmOverrides,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import {
  agentGroupOfClient,
  assertClientHasItsSecret,
  clientFileChecks,
  clientToSend,
  fileNeedsNoSecret,
  isConfidentialType,
  needsGroupForSecret,
  propertyOfClient,
  readOAuth2ClientGroups,
  secretLabelCheck,
  textOf,
  withNotices,
  writeClientSecretVariable,
} from './internal/OAuth2ClientFile';
import {
  itemsOfPage,
  noteSkipped,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { readOAuth2Provider } from './OAuth2ProviderOps';
import {
  ExportMetaData,
  type ConfigTypeDescriptor,
  type PullPage,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { PaginationError } from './PaginationError';
import { getRealms } from './RealmOps';
import { readScript, updateScript } from './ScriptOps';

/** The most OAuth2 clients that a page is asked for, and the files that a push reads at a time. */
const CLIENTS_PER_PAGE = 100;

export type OAuth2Client = {
  /**
   * Create an empty OAuth2 client export template
   * @returns {OAuth2ClientExportInterface} an empty OAuth2 client export template
   */
  createOAuth2ClientExportTemplate(): OAuth2ClientExportInterface;
  /**
   * Read all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without clients: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of clients, and a list that says it is cut, fail as well. It holds the whole list: a realm that registers clients dynamically can have more than that, which `readOAuth2ClientPages` reads page by page.
   * @returns {Promise<OAuth2ClientSkeleton[]>} a promise that resolves to an array of oauth2client objects
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients; without a code if the request fails, the answer is not a list of clients, or the list was cut
   */
  readOAuth2Clients(): Promise<OAuth2ClientSkeleton[]>;
  /**
   * Read OAuth2 client
   * @param {string} clientId client id
   * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
   */
  readOAuth2Client(clientId: string): Promise<OAuth2ClientSkeleton>;
  /**
   * Create OAuth2 client
   * @param {string} clientId client id
   * @param {any} clientData oauth2client object
   * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
   */
  createOAuth2Client(
    clientId: string,
    clientData: OAuth2ClientSkeleton
  ): Promise<OAuth2ClientSkeleton>;
  /**
   * Update or create OAuth2 client. When the server refuses the client with "Invalid attribute specified." and names the attributes it accepts, the other attributes are left out of the sections of the client object that was passed in, and it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is left out, nothing is sent a second time, and the error of the first request is the cause of the error that is thrown. The same holds for a list that names none of the attributes of the sections of the client (except `_id`, `_type` and `_rev`): the client would be sent with empty sections. A client is never sent again without a `userpassword` that it holds: when the server does not list that attribute, the write fails. Nor is a client that holds no secret sent again without its Secret Label Identifier: when the server does not list `secretLabelIdentifier`, the write fails.
   * @param {string} clientId client id
   * @param {any} clientData oauth2client object
   * @returns {Promise<any>} a promise that resolves to an oauth2client object
   */
  updateOAuth2Client(
    clientId: string,
    clientData: OAuth2ClientSkeleton
  ): Promise<OAuth2ClientSkeleton>;
  /**
   * Delete all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @returns {Promise<OAuth2ClientSkeleton[]>} a promise that resolves to an array of oauth2client objects
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients. A client that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteOAuth2Clients(): Promise<OAuth2ClientSkeleton[]>;
  /**
   * Delete OAuth2 client
   * @param {string} clientId client id
   * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
   * @throws {FrodoError} If the client id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteOAuth2Client(clientId: string): Promise<OAuth2ClientSkeleton>;
  /**
   * Export all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the export holds none, and nothing is reported.
   * @param {OAuth2ClientExportOptions} options export options
   * @param {ResultCallback<OAuth2ClientSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every client is passed to it as it happens (a failed client as an error that names it) and a failed client does not throw: the clients that could be exported are returned. Without it, the failures are collected and thrown as one error after every client was tried. Failing to read the provider or the clients always throws.
   * @returns {OAuth2ClientExportInterface} export data
   */
  exportOAuth2Clients(
    options?: OAuth2ClientExportOptions,
    resultCallback?: ResultCallback<OAuth2ClientSkeleton>
  ): Promise<OAuth2ClientExportInterface>;
  /**
   * Export OAuth2 client by ID. A realm that the deployment does not offer OAuth2 clients or the OAuth2 provider in is not a realm without them: the export fails with the code `OPERATION_NOT_AVAILABLE`, and does not export the client without its provider.
   * @param {string} clientId oauth2 client id
   * @param {OAuth2ClientExportOptions} options export options
   * @returns {OAuth2ClientExportInterface} export data
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer them; without a code if a request fails
   */
  exportOAuth2Client(
    clientId: string,
    options?: OAuth2ClientExportOptions
  ): Promise<OAuth2ClientExportInterface>;
  /**
   * Import OAuth2 Client by ID
   * @param {string} clientId client id
   * @param {OAuth2ClientExportInterface} importData import data
   * @param {OAuth2ClientImportOptions} options import options
   * @returns {Promise<OAuth2ClientSkeleton>} a promise resolving to an oauth2 client
   */
  importOAuth2Client(
    clientId: string,
    importData: OAuth2ClientExportInterface,
    options?: OAuth2ClientImportOptions
  ): Promise<OAuth2ClientSkeleton>;
  /**
   * Import first OAuth2 Client
   * @param {OAuth2ClientExportInterface} importData import data
   * @param {OAuth2ClientImportOptions} options import options
   * @returns {Promise<OAuth2ClientSkeleton>} a promise resolving to an oauth2 client
   */
  importFirstOAuth2Client(
    importData: OAuth2ClientExportInterface,
    options?: OAuth2ClientImportOptions
  ): Promise<OAuth2ClientSkeleton>;
  /**
   * Import OAuth2 Clients. Every client is tried: a client that cannot be imported does not stop the others.
   * @param {OAuth2ClientExportInterface} importData import data
   * @param {OAuth2ClientImportOptions} options import options
   * @param {ResultCallback<OAuth2ClientSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every client is passed to it as it happens (a failed client as an error that names it, with the cause nested) and a failed client does not throw: the clients that could be imported are returned. Without it, the failures are collected and thrown as one error after every client was tried.
   * @returns {Promise<OAuth2ClientSkeleton[]>} a promise resolving to an array of oauth2 clients
   */
  importOAuth2Clients(
    importData: OAuth2ClientExportInterface,
    options?: OAuth2ClientImportOptions,
    resultCallback?: ResultCallback<OAuth2ClientSkeleton>
  ): Promise<OAuth2ClientSkeleton[]>;
  /**
   * Read the OAuth2 clients of the realm page by page, with `for await`: each page is what one request of the list answered, in the shape of the list, and no more than one page is held by the library. The pages follow the cookie that each answer gives until it gives none; a list that was cut and gives no cookie fails, so that no short list looks complete. The list is read with resource version 2.0, which a deployment with scalable clients needs, and with 1.0 when the first page of 2.0 is answered with 404. A page that cannot be read throws a `PaginationError` out of the iteration, whose `lastGoodCookie` is the place to resume from: give it as `pageCookie`.
   * @param {number} pageSize Optional. The most clients of a page, from 1 to 1000. Default: 100
   * @param {string} pageCookie Optional. The cookie of a page, to resume after that page
   * @returns {AsyncIterable<OAuth2ClientSkeleton[]>} the clients of each page
   * @throws {PaginationError} from the iteration, if a page cannot be read
   * @throws {FrodoError} from the iteration, with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients
   */
  readOAuth2ClientPages(
    pageSize?: number,
    pageCookie?: string
  ): AsyncIterable<OAuth2ClientSkeleton[]>;
  /**
   * Pull the OAuth2 clients of every realm (or of one realm, or the ones that are named) as a file set, page by page, with `for await`: a realm that registers clients dynamically can have more of them than can be held, so the pull gives one page at a time and the caller writes each page as it arrives. There is one file for each client, `realms/<realm folder>/realm-config/agents/OAuth2Client/<name>.json`, where the folder of the root realm is `root`. A page is `{ fileSet, findings, completedFolders }`. Its file set owns no folder, because no one page holds all the clients of a folder; `completedFolders` names the folder of a realm once every page of that realm was read, and every client of it too, on a page of its own after its last page. A caller that removes what the tenant no longer has keeps the paths of the files of every page, and removes from a completed folder the files that no page listed. No folder is completed for a selection, for a pull that resumes from a cookie, for a realm that does not offer the type, or for a realm of which a client could not be read (a finding of the kind `unreadable`, also one that was deleted between the list and its read): a client that is still there keeps its file. The pull reads the list of the clients of a realm a page of at most 100 at a time (the requests of `readOAuth2ClientPages`) and reads each client of the page with `readOAuth2Client`, in the order of the ids; what it keeps over the pages is the name of each file and the variables that it gave. The file is the client in the plain shape (a property that is set on the client as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The overrides, if there are any, are merged into the client after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill; an entry names a client by its id, ignoring case. A secret is never written. A confidential client (what it states, else what it inherits, after the overrides) that may use its secret, and a client that holds a password all the same, gets the variable `${APP_<REALM>_<CLIENT_ID>_CLIENT_SECRET}` in `userpassword`, where `<REALM>` is the folder of the realm and `<CLIENT_ID>` the id of the client, in upper case: `pullApplicationsConfig` gives the client of an application the same variable (a realm folder of letters and digits and a name of letters, digits and hyphens stay readable, each hyphen as an underscore; any other, and a variable that would be longer than 100 characters, ends with a checksum of the exact realm and id). A `userpassword` that an override gives as one whole placeholder or reference stays as it is. A confidential client uses no secret, and its file holds no `userpassword`, when it authenticates with `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` and signs and encrypts no token with its secret (no `HS256` and its like, no `dir` or `A128KW` and its like, no `HS256` for the assertion of `private_key_jwt`, and no algorithm that is a placeholder or a reference): a push of that file takes it as it is. What the file states decides, else what the agent group that it names holds, else what the client inherits. The agent groups of a realm are read once, when a client with one of these methods names one; if they cannot be read, a `notice` finding says so and such a client gets the variable. AM applies the method to the requests of OpenID Connect with the `openid` scope only, and no setting tells whether a client uses its secret elsewhere. A push keeps the stored secret of such a client (see `pushOAuth2ClientsConfig`) and creates a new one without: add the `userpassword` to the file of one that needs it there. Neither does the file of a confidential client with a Secret Label Identifier hold one when it authenticates with `client_secret_basic` or `client_secret_post` and signs and encrypts nothing with its secret: the secret mapping of the realm supplies the secret, under the label `am.applications.oauth2.client.<identifier>.secret`, which supplies no other use of it. When no secret store of the realm maps that label, or the mappings cannot be read, a `notice` finding says so; the mappings of a realm are read once, when such a client is pulled. A key set (`jwkSet`) that holds private or secret key material, or that could not be read as one, is written as `${APP_<REALM>_<CLIENT_ID>_JWKSET}`, which `pullApplicationsConfig` gives the client of an application too. Any other secret gets a variable `${OAUTH_CLIENTS_<REALM>_<ID>_<PLACE>}` of the rule of the pull for secrets (`frodo.utils.secrets`). Each variable is a `notice` finding that names the place and the variable and never the value. What cannot be read or written is a finding of its page and not an error, so one bad entry does not stop the others: a client whose id is not one name or holds `${` (no request is sent for it), one that cannot be read, one that leaves no file name, and one whose file name another client has, on this page or an earlier one (a client that the list gives twice is in the pull once). A realm that does not offer OAuth2 clients, the root realm of a Cloud deployment (it has none) and an entry of the overrides that matched no client (told after the last page of its realm) are findings of the kind `notice`. A page of a list, or the list of realms, that cannot be read is not a finding: it throws a `PaginationError` out of the iteration, with the `realm` and the `lastGoodCookie`; give the realm, and the cookie as `pageCookie`, to resume after the last page that was read. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file sets where it wants them.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the clients to read, for each realm; the list of the clients is not read, each client is read by its id, 100 to a page, and a realm that it does not name is not read. An id that no client of the realm has, or that is not an id of the type, is a finding for it
   * @param {RealmOverrides} overrides Optional. The overrides of the clients, for each realm: a list of entries, each with the id of a client and the values to merge into it
   * @param {string} pageCookie Optional. The `lastGoodCookie` of an error, to resume the pull of its realm after that page; it needs the realm, and no selection
   * @returns {AsyncIterable<PullPage>} the pages of the pull
   * @throws {PaginationError} from the iteration, if a page of a list, or the list of realms, cannot be read
   * @throws {FrodoError} from the iteration, if a page cookie is given without one realm, or with a selection
   */
  pullOAuth2ClientsConfig(
    realm?: string,
    select?: Record<string, string[]>,
    overrides?: RealmOverrides,
    pageCookie?: string
  ): AsyncIterable<PullPage>;
  /**
   * Push the OAuth2 clients from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/agents/OAuth2Client` through the reader, read every file of it whose name ends in `.json` (no other file is read), 100 files at a time in the order of their names, so that no more are held than that, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each client with `updateOAuth2Client`, with the state set to its realm: a client that does not exist is created and one that does is replaced by the file. The write is the one of the type: when the tenant refuses a client with "Invalid attribute specified." and names the attributes that it takes, the others are left out and the client is sent once more, and never without a secret that it holds. A client is never deleted. The secret of a client is the `userpassword` of its file (or of its `coreOAuth2ClientConfig`; two different ones are refused), which is sent as `coreOAuth2ClientConfig.userpassword`. A file that holds none is sent with `null` there, as an export of the client holds it: Cloud keeps the stored secret on such a write, and a new client is created without one. A push never writes a placeholder that has no value, and never an empty secret: a placeholder without a value is the error of its file, and so is a placeholder at a member that holds a secret (the secret of the client, a key set, a member named like a secret) whose value is empty. A client that needs its secret and has none in its file is refused and nothing is written for it, because the write replaces the client and the secret that the tenant holds may not survive it. A public client needs none, and neither does a client that authenticates with `none`, `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` and signs and encrypts no token with its secret (a `private_key_jwt` client whose `tokenEndpointAuthSigningAlgorithm` is `HS256` or its like can only sign its assertion with its secret, and needs it; an algorithm that is a reference counts as using the secret). Neither does a client with a Secret Label Identifier that authenticates with `client_secret_basic` or `client_secret_post` and signs and encrypts nothing with its secret, the same algorithms counting: the outcome of one that was written, and whose label no secret store of the realm maps or whose mappings cannot be read, says so in `notices`. What decides is what the client is once its file is written: what the file states, else what the agent group that the file names holds, else what the client of the tenant inherits (the group and the client are read only when a file holds no secret and does not say enough itself); what cannot be told counts as needing the secret. The id of a client is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. A file of another `_type` is refused and nothing is sent for it; a file without a `_type` is accepted. Two files of one folder whose ids are one, or differ only in case, are not both pushed. The clients are written in the order of their ids within each batch of 100 files, batch by batch, realm by realm. The root realm of a Cloud deployment is not visited. Whatever fails for a client is the error of its outcome, and the push does not throw for it: the other clients are pushed. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request holds the secret. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushOAuth2ClientsConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
};

export default (state: State): OAuth2Client => {
  return {
    createOAuth2ClientExportTemplate(): OAuth2ClientExportInterface {
      return createOAuth2ClientExportTemplate({ state });
    },
    async readOAuth2Clients(): Promise<OAuth2ClientSkeleton[]> {
      return readOAuth2Clients({ state });
    },
    readOAuth2ClientPages(pageSize, pageCookie) {
      return readOAuth2ClientPages({ pageSize, pageCookie, state });
    },
    async readOAuth2Client(clientId: string): Promise<OAuth2ClientSkeleton> {
      return readOAuth2Client({ clientId, state });
    },
    async createOAuth2Client(
      clientId: string,
      clientData: OAuth2ClientSkeleton
    ): Promise<OAuth2ClientSkeleton> {
      return createOAuth2Client({ clientId, clientData, state });
    },
    async updateOAuth2Client(
      clientId: string,
      clientData: OAuth2ClientSkeleton
    ): Promise<OAuth2ClientSkeleton> {
      return updateOAuth2Client({ clientId, clientData, state });
    },
    async deleteOAuth2Clients(): Promise<OAuth2ClientSkeleton[]> {
      return deleteOAuth2Clients({ state });
    },
    async deleteOAuth2Client(clientId: string): Promise<OAuth2ClientSkeleton> {
      return deleteOAuth2Client({ clientId, state });
    },
    async exportOAuth2Clients(
      options: OAuth2ClientExportOptions = {
        useStringArrays: true,
        deps: true,
      },
      resultCallback?: ResultCallback<OAuth2ClientSkeleton>
    ): Promise<OAuth2ClientExportInterface> {
      return exportOAuth2Clients({ options, resultCallback, state });
    },
    async exportOAuth2Client(
      clientId: string,
      options: OAuth2ClientExportOptions = { useStringArrays: true, deps: true }
    ): Promise<OAuth2ClientExportInterface> {
      return exportOAuth2Client({ clientId, options, state });
    },
    async importOAuth2Client(
      clientId: string,
      importData: OAuth2ClientExportInterface,
      options: OAuth2ClientImportOptions = { deps: true }
    ) {
      return importOAuth2Client({
        clientId,
        importData,
        options,
        state,
      });
    },
    async importFirstOAuth2Client(
      importData: OAuth2ClientExportInterface,
      options: OAuth2ClientImportOptions = { deps: true }
    ) {
      return importFirstOAuth2Client({ importData, options, state });
    },
    async importOAuth2Clients(
      importData: OAuth2ClientExportInterface,
      options: OAuth2ClientImportOptions = { deps: true },
      resultCallback: ResultCallback<OAuth2ClientSkeleton> = undefined
    ): Promise<OAuth2ClientSkeleton[]> {
      return importOAuth2Clients({
        importData,
        options,
        resultCallback,
        state,
      });
    },
    pullOAuth2ClientsConfig(realm, select, overrides, pageCookie) {
      return pullOAuth2ClientsConfig({
        realm,
        select,
        overrides,
        pageCookie,
        state,
      });
    },
    async pushOAuth2ClientsConfig(reader, realm) {
      return pushOAuth2ClientsConfig({ reader, realm, state });
    },
  };
};

/**
 * OAuth2 client export options
 */
export interface OAuth2ClientExportOptions {
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

/**
 * OAuth2 client import options
 */
export interface OAuth2ClientImportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface OAuth2ClientExportInterface {
  meta?: ExportMetaData;
  script?: Record<string, ScriptSkeleton>;
  application: Record<string, OAuth2ClientSkeleton>;
}

/**
 * Create an empty OAuth2 client export template
 * @returns {OAuth2ClientExportInterface} an empty OAuth2 client export template
 */
export function createOAuth2ClientExportTemplate({
  state,
}: {
  state: State;
}): OAuth2ClientExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    application: {},
  } as OAuth2ClientExportInterface;
}

/**
 * Get all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list.
 * @returns {Promise<OAuth2ClientSkeleton[]>} a promise that resolves to an array of oauth2client objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients; without a code if the request fails, the answer is not a page of clients, or the page says that it is cut
 */
export async function readOAuth2Clients({
  state,
}: {
  state: State;
}): Promise<OAuth2ClientSkeleton[]> {
  try {
    return itemsOfPage<OAuth2ClientSkeleton>(
      await _getOAuth2Clients({ state }),
      'oauth2 clients'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} oauth2 clients`,
      error
    );
  }
}

/**
 * The pages of the list of the OAuth2 clients of one realm, read with resource version 2.0, which a deployment with scalable
 * clients needs (https://docs.pingidentity.com/pingam/8.1/am-oauth2/oauth2-scalable-clients.html). A deployment that answers
 * the first page of 2.0 with 404 is asked again with 1.0. The state is set to the realm for each request only, so that what a
 * caller does between two pages is done in its own realm.
 */
async function* clientPagesOfRealm({
  realm,
  pageSize = CLIENTS_PER_PAGE,
  pageCookie,
  state,
}: {
  realm: string;
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): AsyncGenerator<OAuth2ClientSkeleton[], void, void> {
  let what = 'oauth2 clients';
  let resourceVersion: '2.0' | '1.0' = '2.0';
  let cookie = pageCookie;
  let lastGoodCookie = pageCookie;
  let pages = 0;
  const seen = new Set<string>(pageCookie ? [pageCookie] : []);
  const read = () =>
    inRealm({
      realm,
      state,
      work: () => {
        what = `${getCurrentRealmName(state) + ' realm'} oauth2 clients`;
        return _getOAuth2Clients({
          pageSize,
          pageCookie: cookie,
          resourceVersion,
          state,
        });
      },
    });
  try {
    do {
      let answer: Awaited<ReturnType<typeof _getOAuth2Clients>>;
      try {
        answer = await read();
      } catch (error) {
        if (
          pages > 0 ||
          resourceVersion === '1.0' ||
          httpStatusBelow(error) !== 404
        ) {
          throw error;
        }
        resourceVersion = '1.0';
        answer = await read();
      }
      if (!answer || !Array.isArray(answer.result)) {
        throw new FrodoError('The answer is not a page of oauth2 clients');
      }
      const next = answer.pagedResultsCookie || undefined;
      if (next !== undefined && (typeof next !== 'string' || seen.has(next))) {
        throw new FrodoError(
          'The pages of the oauth2 clients give no cookie that leads to the next page'
        );
      }
      // a list that was cut cannot say that a client does not exist
      if (next === undefined && Number(answer.remainingPagedResults) > 0) {
        throw new FrodoError(
          'The list of the oauth2 clients was cut: more remain, and there is no cookie for them'
        );
      }
      if (next !== undefined) seen.add(next);
      pages += 1;
      yield answer.result as OAuth2ClientSkeleton[];
      lastGoodCookie = next;
      cookie = next;
    } while (cookie !== undefined);
  } catch (error) {
    // a realm that does not offer the clients is no page that failed: the error is the one of `readOAuth2Clients`
    if (pages === 0 && isOperationNotAvailable(error)) {
      throw wrapFailure(`Error reading ${what}`, withoutRequest(error));
    }
    throw new PaginationError(
      `Error reading ${what}`,
      withoutRequest(error),
      lastGoodCookie,
      realm
    );
  }
}

/**
 * Read the OAuth2 clients of the realm that the state holds when the iteration starts, page by page
 * (see `frodo.oauth2oidc.client.readOAuth2ClientPages`).
 * @param {number} pageSize Optional. The most clients of a page, from 1 to 1000. Default: 100
 * @param {string} pageCookie Optional. The cookie of a page, to resume after that page
 * @param {State} state the state
 * @returns {AsyncGenerator<OAuth2ClientSkeleton[]>} the clients of each page, as the list answers them
 * @throws {PaginationError} from the iteration, if a page cannot be read
 * @throws {FrodoError} from the iteration, with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients
 */
export async function* readOAuth2ClientPages({
  pageSize,
  pageCookie,
  state,
}: {
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): AsyncGenerator<OAuth2ClientSkeleton[], void, void> {
  yield* clientPagesOfRealm({
    realm: state.getRealm(),
    pageSize,
    pageCookie,
    state,
  });
}

/**
 * Get OAuth2 client
 * @param {string} clientId client id
 * @returns {Promise<any>} a promise that resolves to an oauth2client object
 */
export async function readOAuth2Client({
  clientId,
  state,
}: {
  clientId: string;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  try {
    return await _getOAuth2Client({ id: clientId, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
      error
    );
  }
}

/**
 * Create OAuth2 client
 * @param {string} clientId client id
 * @param {any} clientData oauth2client object
 * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
 */
export async function createOAuth2Client({
  clientId,
  clientData,
  state,
}: {
  clientId: string;
  clientData: OAuth2ClientSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  debugMessage({ message: `OAuth2ClientOps.createOAuth2Client: start`, state });
  try {
    await readOAuth2Client({ clientId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId} already exists`,
        error
      );
    }
    try {
      const result = await updateOAuth2Client({
        clientId,
        clientData,
        state,
      });
      debugMessage({
        message: `OAuth2ClientOps.createOAuth2Client: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} oAuth2 client ${clientId} already exists!`
  );
}

/** Whether the repair of a client would leave out a secret that one of its sections holds. */
function repairDropsSecret(
  clientData: object,
  validAttributes: string[]
): boolean {
  if (validAttributes.includes('userpassword')) return false;
  return Object.values(clientData).some(
    (section) =>
      section !== null &&
      typeof section === 'object' &&
      Object.hasOwn(section, 'userpassword') &&
      Boolean((section as { userpassword?: unknown }).userpassword)
  );
}

/** Whether an attribute of a client holds a text, as it is or in the writable shape. */
function holdsText(attribute: unknown): boolean {
  const value =
    attribute !== null && typeof attribute === 'object'
      ? (attribute as { value?: unknown }).value
      : attribute;
  return typeof value === 'string' && value !== '';
}

/**
 * Whether the repair of a client would leave out the Secret Label Identifier of a client that holds no secret: the client
 * would be written with neither. A server that does not know the attribute does not take a secret from the mapping of a label.
 */
function repairDropsLabelWithoutSecret(
  clientData: object,
  validAttributes: string[]
): boolean {
  if (validAttributes.includes('secretLabelIdentifier')) return false;
  const holders = [clientData, ...Object.values(clientData)].filter(
    (holder): holder is Record<string, unknown> =>
      holder !== null && typeof holder === 'object'
  );
  const holds = (name: string) =>
    holders.some(
      (holder) => Object.hasOwn(holder, name) && holdsText(holder[name])
    );
  return holds('secretLabelIdentifier') && !holds('userpassword');
}

/**
 * Update or create OAuth2 client. When the server refuses the client with "Invalid attribute specified." and names the
 * attributes it accepts, the other attributes are left out of the sections of the client object that was passed in, and
 * it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used:
 * nothing is left out, nothing is sent a second time, and the error of the first request is the cause of the error
 * that is thrown. The same holds for a list that names none of the attributes of the sections of the client (except
 * `_id`, `_type` and `_rev`): the client would be sent with empty sections.
 * @param {string} clientId client id
 * @param {any} clientData oauth2client object
 * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
 */
export async function updateOAuth2Client({
  clientId,
  clientData,
  state,
}: {
  clientId: string;
  clientData: OAuth2ClientSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  debugMessage({ message: `OAuth2ClientOps.putOAuth2Client: start`, state });
  try {
    const response = await _putOAuth2Client({
      id: clientId,
      clientData,
      state,
    });
    debugMessage({ message: `OAuth2ClientOps.putOAuth2Client: end`, state });
    return response;
  } catch (error) {
    // the attributes that the server named as valid, only if a repair may rely on them (a non-empty list of names)
    const validAttributes = readValidAttributesToRepair(error.response);
    const repairs =
      error.response?.status === 400 &&
      error.response?.data?.message === 'Invalid attribute specified.' &&
      validAttributes &&
      // a list that names none of the attributes of the sections would send the client with empty sections
      repairKeepsAMemberOfASection(clientData, validAttributes);
    // the client is never sent again without a secret that it holds
    if (repairs && repairDropsSecret(clientData, validAttributes)) {
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}: the server does not list userpassword among the attributes that it takes, and the client is not sent again without its secret`,
        error
      );
    }
    if (repairs && repairDropsLabelWithoutSecret(clientData, validAttributes)) {
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}: the server does not list secretLabelIdentifier among the attributes that it takes, and a client that holds no secret is not sent again without its secret label`,
        error
      );
    }
    if (repairs) {
      try {
        sanitizeOAuth2ClientInvalidAttributes({
          clientData,
          validAttributes,
          state,
        });
        const response = await _putOAuth2Client({
          id: clientId,
          clientData,
          state,
        });
        debugMessage({
          message: `OAuth2ClientOps.putOAuth2Client: end`,
          state,
        });
        return response;
      } catch (error) {
        throw new FrodoError(
          `Error updating ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
          error
        );
      }
    } else {
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
        error
      );
    }
  }
}

export function sanitizeOAuth2ClientInvalidAttributes({
  clientData,
  validAttributes,
  state,
}: {
  clientData: OAuth2ClientSkeleton | NoIdObjectSkeletonInterface;
  validAttributes: string[];
  state: State;
}): void {
  validAttributes.push('_id');
  for (const key of Object.keys(clientData)) {
    const section = clientData[key];
    if (section && typeof section === 'object') {
      for (const attribute of Object.keys(section)) {
        if (!validAttributes.includes(attribute)) {
          if (state.getVerbose() || state.getDebug()) {
            printMessage({
              message: `\n- Removing invalid attribute: ${key}.${attribute}`,
              type: 'warn',
              state,
            });
          }
          delete section[attribute];
        }
      }
    }
  }
}

/**
 * Delete all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @returns {Promise<OAuth2ClientSkeleton[]>} a promise that resolves to an array of the deleted oauth2client objects
 * @throws {FrodoError} if the clients cannot be read (with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer OAuth2 clients) or a client cannot be deleted
 */
export async function deleteOAuth2Clients({
  state,
}: {
  state: State;
}): Promise<OAuth2ClientSkeleton[]> {
  debugMessage({
    message: `OAuth2ClientOps.deleteOAuth2Clients: start`,
    state,
  });
  const result: OAuth2ClientSkeleton[] = [];
  const errors = [];
  let clients: OAuth2ClientSkeleton[];
  try {
    clients = await readOAuth2Clients({ state });
  } catch (error) {
    // the clients could not be read: that error is the cause, with the code OPERATION_NOT_AVAILABLE if the realm does not offer them, and nothing was deleted
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} oauth2 clients`,
      error
    );
  }
  for (const client of clients) {
    try {
      debugMessage({
        message: `OAuth2ClientOps.deleteOAuth2Clients: '${client._id}'`,
        state,
      });
      result.push(
        await deleteOAuth2Client({
          clientId: client._id,
          state,
        })
      );
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} oauth2 clients`,
      errors
    );
  }
  debugMessage({
    message: `OAuth2ClientOps.deleteOAuth2Clients: end`,
    state,
  });
  return result;
}

/**
 * Delete OAuth2 client
 * @param {string} clientId client id
 * @returns {Promise<OAuth2ClientSkeleton>} a promise that resolves to an oauth2client object
 */
export async function deleteOAuth2Client({
  clientId,
  state,
}: {
  clientId: string;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  try {
    return await _deleteOAuth2Client({ id: clientId, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
      error
    );
  }
}

/**
 * Get the scripts an OAuth2 client refers to. They are the values of the keys
 * ending in `Script` in `overrideOAuth2ClientConfig`, except `[Empty]`.
 * @param {unknown} clientData oauth2 client data
 * @returns {{ key: string; scriptId: string }[]} the script id and the key that refers to it
 */
export function getOAuth2ClientScriptReferences(
  clientData: unknown
): { key: string; scriptId: string }[] {
  const references: { key: string; scriptId: string }[] = [];
  const config = clientData?.['overrideOAuth2ClientConfig'];
  if (config) {
    for (const key of Object.keys(config)) {
      if (key.endsWith('Script')) {
        const scriptId = config[key];
        if (scriptId !== '[Empty]') {
          references.push({ key, scriptId });
        }
      }
    }
  }
  return references;
}

/**
 * Helper function to export dependencies of an OAuth2 Client
 * @param {unknown} clientData oauth2 client data
 * @param {OAuth2ClientExportOptions} options export options
 * @param {OAuth2ClientExportInterface} exportData export data
 */
async function exportOAuth2ClientDependencies(
  clientData: unknown,
  options: OAuth2ClientExportOptions,
  exportData: OAuth2ClientExportInterface,
  state: State
) {
  debugMessage({
    message: `OAuth2ClientOps.exportOAuth2ClientDependencies: start [client=${clientData['_id']}]`,
    state,
  });
  for (const { key, scriptId } of getOAuth2ClientScriptReferences(clientData)) {
    if (!exportData.script[scriptId]) {
      try {
        debugMessage({
          message: `- ${scriptId} referenced by ${clientData['_id']}`,
          state,
        });
        const scriptData = await readScript({ scriptId, state });
        if (options.useStringArrays)
          scriptData.script = convertBase64TextToArray(
            scriptData.script as string
          );
        exportData.script[scriptId] = scriptData;
      } catch (error) {
        if (!(
          (error as FrodoError).httpStatus === 403 &&
          (error as FrodoError).httpMessage ===
            'This operation is not available in PingOne Advanced Identity Cloud.'
        )) {
          throw new FrodoError(
            `Error retrieving ${getCurrentRealmName(state) + ' realm'} script ${scriptId} referenced by ${key} key in client ${clientData['_id']}`,
            error
          );
        }
        const request = findFailedRequest(error);
        debugMessage({
          message: `OAuth2ClientOps.exportOAuth2ClientDependencies: skipped script ${scriptId} referenced by client ${clientData['_id']}, this operation is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
          state,
        });
      }
    }
  }
  debugMessage({
    message: `OAuth2ClientOps.exportOAuth2ClientDependencies: end`,
    state,
  });
}

/**
 * Export all OAuth2 clients
 * Every client is tried: a client that cannot be exported does not stop the others. A realm that the deployment does not offer OAuth2 clients in has none to export: the export holds none.
 * @param {OAuth2ClientExportOptions} options export options
 * @param {ResultCallback<OAuth2ClientSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every client is passed to it as it happens (a failed client as an error that names it) and a failed client does not throw: the clients that could be exported are returned. Without it, the failures are collected and thrown as one error after every client was tried. Failing to read the provider or the clients always throws.
 * @returns {Promise<OAuth2ClientExportInterface>} export data
 */
export async function exportOAuth2Clients({
  options = { useStringArrays: true, deps: true },
  resultCallback = void 0,
  state,
}: {
  options?: OAuth2ClientExportOptions;
  resultCallback?: ResultCallback<OAuth2ClientSkeleton>;
  state: State;
}): Promise<OAuth2ClientExportInterface> {
  debugMessage({
    message: `OAuth2ClientOps.exportOAuth2Clients: start`,
    state,
  });
  const exportData = createOAuth2ClientExportTemplate({ state });
  const errors = [];
  let indicatorId: string;
  try {
    // a realm that does not offer OAuth2 clients has none to export
    const provider = await skipWhenNotAvailable({
      run: () => readOAuth2Provider({ state }),
      fallback: null as OAuth2ProviderSkeleton | null,
      caller: 'OAuth2ClientOps.exportOAuth2Clients',
      what: 'reading the oauth2 provider',
      state,
    });
    const clients = await skipWhenNotAvailable({
      run: () => readOAuth2Clients({ state }),
      fallback: [] as OAuth2ClientSkeleton[],
      caller: 'OAuth2ClientOps.exportOAuth2Clients',
      what: 'reading the oauth2 clients',
      state,
    });
    indicatorId = createProgressIndicator({
      total: clients.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} OAuth2 clients...`,
      state,
    });
    for (const client of clients) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} OAuth2 client ${client._id}`,
        state,
      });
      let failure: Error;
      try {
        client._provider = provider;
        if (options.deps) {
          // the scripts of a client are collected apart and added to the
          // export only when all of them could be read
          const clientExport = {
            ...exportData,
            script: { ...exportData.script },
          };
          await exportOAuth2ClientDependencies(
            client,
            options,
            clientExport,
            state
          );
          Object.assign(exportData.script, clientExport.script);
        }
      } catch (error) {
        failure = error;
      }
      if (failure) {
        if (resultCallback) {
          resultCallback(
            new FrodoError(
              `Error exporting ${getCurrentRealmName(state) + ' realm'} oauth2 client ${client._id}`,
              failure
            ),
            undefined
          );
        } else {
          errors.push(failure);
        }
      } else {
        exportData.application[client._id] = client;
        if (resultCallback) resultCallback(undefined, client);
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${clients.length} ${getCurrentRealmName(state) + ' realm'} OAuth2 clients.`,
      state,
    });
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} oauth2 clients`,
      errors
    );
  }
  debugMessage({ message: `OAuth2ClientOps.exportOAuth2Clients: end`, state });
  return exportData;
}

/**
 * Export OAuth2 client by ID. A realm that the deployment does not offer OAuth2 clients or the OAuth2 provider in is not a realm without them: the export fails with the code `OPERATION_NOT_AVAILABLE`, and does not export the client without its provider.
 * @param {string} clientId oauth2 client id
 * @param {OAuth2ClientExportOptions} options export options
 * @returns {Promise<OAuth2ClientExportInterface>} export data
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer them; without a code if a request fails
 */
export async function exportOAuth2Client({
  clientId,
  options = { useStringArrays: true, deps: true },
  state,
}: {
  clientId: string;
  options?: OAuth2ClientExportOptions;
  state: State;
}): Promise<OAuth2ClientExportInterface> {
  debugMessage({ message: `OAuth2ClientOps.exportOAuth2Client: start`, state });
  const exportData = createOAuth2ClientExportTemplate({ state });
  const errors = [];
  try {
    const clientData = await readOAuth2Client({ clientId, state });
    clientData._provider = await readOAuth2Provider({ state });
    exportData.application[clientData._id] = clientData;
    if (options.deps) {
      await exportOAuth2ClientDependencies(
        clientData,
        options,
        exportData,
        state
      );
    }
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) {
    // a client of a realm that does not offer them (or the provider of such a realm) fails with the code OPERATION_NOT_AVAILABLE
    throw wrapFailure(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
      errors
    );
  }
  debugMessage({ message: `OAuth2ClientOps.exportOAuth2Client: end`, state });
  return exportData;
}

/**
 * Helper function to export dependencies of an OAuth2 Client
 * @param {unknown} clientData oauth2 client data
 * @param {OAuth2ClientExportInterface} importData import data
 */
async function importOAuth2ClientDependencies(
  clientData: unknown,
  importData: OAuth2ClientExportInterface,
  state: State
) {
  if (clientData['overrideOAuth2ClientConfig']) {
    for (const key of Object.keys(clientData['overrideOAuth2ClientConfig'])) {
      if (key.endsWith('Script')) {
        const scriptId = clientData['overrideOAuth2ClientConfig'][key];
        if (
          scriptId !== '[Empty]' &&
          importData.script &&
          importData.script[scriptId]
        ) {
          try {
            const scriptData: ScriptSkeleton = importData.script[scriptId];
            await updateScript({ scriptId, scriptData, state });
          } catch (error) {
            throw new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} script dependency ${scriptId}`,
              error
            );
          }
        }
      }
    }
  }
}

/**
 * Import OAuth2 Client by ID
 * @param {string} clientId client id
 * @param {OAuth2ClientExportInterface} importData import data
 * @param {OAuth2ClientImportOptions} options import options
 * @returns {Promise<OAuth2ClientSkeleton>} a promise resolving to an oauth2 client
 */
export async function importOAuth2Client({
  clientId,
  importData,
  options = { deps: true },
  state,
}: {
  clientId: string;
  importData: OAuth2ClientExportInterface;
  options?: OAuth2ClientImportOptions;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.application)) {
    if (id === clientId) {
      try {
        const clientData = importData.application[id];
        delete clientData._provider;
        delete clientData._rev;
        if (options.deps) {
          await importOAuth2ClientDependencies(clientData, importData, state);
        }
        response = await updateOAuth2Client({
          clientId: id,
          clientData,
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
      `Error importing ${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} oauth2 client ${clientId} not found in import data!`
    );
  }
  return response;
}

/**
 * Import first OAuth2 Client
 * @param {OAuth2ClientExportInterface} importData import data
 * @param {OAuth2ClientImportOptions} options import options
 * @returns {Promise<OAuth2ClientSkeleton>} a promise resolving to an oauth2 client
 */
export async function importFirstOAuth2Client({
  importData,
  options = { deps: true },
  state,
}: {
  importData: OAuth2ClientExportInterface;
  options?: OAuth2ClientImportOptions;
  state: State;
}): Promise<OAuth2ClientSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.application)) {
    try {
      const clientData = importData.application[id];
      delete clientData._provider;
      delete clientData._rev;
      if (options.deps) {
        await importOAuth2ClientDependencies(clientData, importData, state);
      }
      response = await updateOAuth2Client({ clientId: id, clientData, state });
      imported.push(id);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} oauth2 client`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No oauth2 clients found in import data!`);
  }
  return response;
}

/**
 * Import OAuth2 Clients. Every client is tried: a client that cannot be imported does not stop the others.
 * @param {OAuth2ClientExportInterface} importData import data
 * @param {OAuth2ClientImportOptions} options import options
 * @param {ResultCallback<OAuth2ClientSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every client is passed to it as it happens (a failed client as an error that names it, with the cause nested) and a failed client does not throw: the clients that could be imported are returned. Without it, the failures are collected and thrown as one error after every client was tried.
 * @returns {Promise<OAuth2ClientSkeleton[]>} a promise resolving to an array of oauth2 clients
 * @throws {FrodoError} If one or more clients cannot be imported and there is no result callback. The error carries one nested error per failed client.
 */
export async function importOAuth2Clients({
  importData,
  options = { deps: true },
  resultCallback = undefined,
  state,
}: {
  importData: OAuth2ClientExportInterface;
  options?: OAuth2ClientImportOptions;
  resultCallback?: ResultCallback<OAuth2ClientSkeleton>;
  state: State;
}): Promise<OAuth2ClientSkeleton[]> {
  const response = [];
  const errors = [];
  for (const id of Object.keys(importData.application)) {
    let imported: OAuth2ClientSkeleton;
    let failed = false;
    let failure: unknown;
    try {
      const clientData = importData.application[id];
      delete clientData._provider;
      delete clientData._rev;
      if (options.deps) {
        await importOAuth2ClientDependencies(clientData, importData, state);
      }
      imported = await updateOAuth2Client({ clientId: id, clientData, state });
    } catch (error) {
      failed = true;
      failure = error;
    }
    // the callback is called outside the try: an exception of the callback must
    // not be taken for a failed import and reported a second time
    if (!failed) {
      response.push(imported);
      if (resultCallback) resultCallback(undefined, imported);
    } else if (resultCallback) {
      resultCallback(
        new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} oauth2 client ${id}`,
          failure as Error
        ),
        undefined
      );
    } else {
      errors.push(failure);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} oauth2 clients`,
      errors
    );
  }
  return response;
}

// ── The OAuth2 clients as a file set ────────────────────────────────────────────────────────────────────────────────

/** The agent type of an OAuth2 client, which names the folder of its files. */
const OAUTH2_CLIENT_AGENT_TYPE = 'OAuth2Client';

/**
 * The OAuth2 clients in the registry of the configuration types. The type is dynamic and is visited by realm. It is
 * `unbounded`: a deployment that registers clients dynamically can have more of them than a file set holds, so its pull gives
 * them page by page and its push reads the files in batches. Its `exportOrder` follows the agents (360), after which the command
 * line pulls and pushes the clients; its `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static.
 */
export const oauth2ClientsConfigType: ConfigTypeDescriptor = {
  key: 'oauth-clients',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 365,
  importOrder: 1365,
  pull: pullOAuth2ClientsConfig,
  push: pushOAuth2ClientsConfig,
  volume: 'unbounded',
  secrets: 'replace',
};

/**
 * The type as the engine's functions for a whole list take it: they are given one page of the clients, or one batch of their
 * files, which is bounded (the clients of a realm as a whole are not, and those functions refuse an unbounded type).
 */
const clientsOfOnePage: Pick<
  ConfigTypeDescriptor,
  'key' | 'volume' | 'secrets'
> = { key: 'oauth-clients', secrets: 'replace' };

/**
 * What the engine needs to know about the folder of the clients of a realm: where it is, and that an id is one name. A file is
 * called after its id as one name of a file when it is one, the way that these files were always named.
 */
const clientsSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: agentFolderOf(realmFolder, OAUTH2_CLIENT_AGENT_TYPE),
  idPrefix: '',
  type: clientsOfOnePage,
});

/** The spec of the folder of a merge or a push, which checks each file as `clientFileChecks` says. */
const checkedClientsSpecOf =
  (
    onFile?: (client: Record<string, unknown>, path: string) => void
  ): RealmSpecOf =>
  (parameters) => ({
    ...clientsSpecOf(parameters),
    companions: clientFileChecks(onFile),
  });

/** The key of a client of a realm folder. */
const clientKey = (realmFolder: string | undefined, id: string): string =>
  `${realmFolder}\u0000${id}`;

/**
 * Keep each client or agent group of a realm as AM answered it (with what it inherits, which the plain shape of a file leaves
 * out), for the variable of the secret of a client.
 */
function noteAnswers(
  answers: Map<string, unknown>,
  realm: string,
  objects: unknown[]
): void {
  const realmFolder = realmFolderIfName(realm);
  for (const object of objects) {
    if (!isObject(object)) continue;
    const id = ownMemberOf(object, '_id');
    if (typeof id === 'string') {
      answers.set(clientKey(realmFolder, id), object);
    }
  }
}

/**
 * The step of a split of the clients after the overrides are merged in: the secret of each client whose file has to name one
 * (see `fileNeedsNoSecret`) gets its variable, and a key set with private material gets its own, both named after the realm and
 * the client id (see `agentVariableName` and `redactKeySetsAfterOverrides`). A client whose secret a label supplies is told to
 * `onSecretLabel`. Make one step for each pull and each split.
 */
function clientStepAfterOverrides(
  clients: Map<string, unknown>,
  groups: Map<string, unknown> = new Map(),
  onSecretLabel?: (parameters: { id: string; label: string }) => void
): AfterOverrides {
  const keySets = redactKeySetsAfterOverrides();
  return (parameters) => {
    const { id, data, realm = '' } = parameters;
    const variable = agentVariableName(realm, id, 'CLIENT_SECRET');
    const client = clients.get(clientKey(realm, id));
    const type =
      textOf(
        propertyOfClient(data, 'coreOAuth2ClientConfig', 'clientType').value
      ) ??
      textOf(
        propertyOfClient(client, 'coreOAuth2ClientConfig', 'clientType').value
      );
    const groupId = agentGroupOfClient(data);
    const confidential = isConfidentialType(type);
    const secretless = confidential
      ? fileNeedsNoSecret({
          data,
          client,
          group:
            groupId === undefined
              ? undefined
              : groups.get(clientKey(realm, groupId)),
        })
      : undefined;
    const written = writeClientSecretVariable(data, {
      needsSecret: confidential && secretless === undefined,
      variable,
    });
    if (written === undefined && secretless?.label !== undefined) {
      onSecretLabel?.({ id, label: secretless.label });
    }
    const notices =
      written === 'variable'
        ? [
            `The secret is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name`,
          ]
        : written === 'removed'
          ? [
              'A secret is not written: the client names the variable of its secret in another place',
            ]
          : [];
    return [...notices, ...keySets(parameters)];
  };
}

/** The split of the clients of realms, or of one page of them, into a file set. */
function splitClientAnswers({
  answers,
  overrides,
  afterOverrides,
  partial = false,
}: {
  answers: Parameters<typeof splitRealmList>[0]['answers'];
  overrides?: RealmOverrides;
  afterOverrides: AfterOverrides;
  partial?: boolean;
}): PullResult {
  return splitRealmList({
    answers,
    specOf: clientsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides,
    afterOverrides,
    partial,
  });
}

/**
 * Split the OAuth2 clients that a tenant answered into a file set: one file for each client in the folder of its realm, the
 * plain shape of the client with a variable for its secret (see `pullOAuth2ClientsConfig`; it is not told the agent groups,
 * so a client that names one keeps the variable). Pure: it reads no tenant and no file, and prints nothing. The clients are the ones that the caller holds; a pull gives a tenant's page by page.
 * @param {Record<string, unknown[]>} clients what the tenant answered for each realm, as `readOAuth2Client` gives each client; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the clients, for each realm; an entry names a client by its id
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitOAuth2ClientsConfig({
  clients,
  overrides,
}: {
  clients: Record<string, unknown[]>;
  overrides?: RealmOverrides;
}): PullResult {
  const answered = new Map<string, unknown>();
  return splitClientAnswers({
    answers: Object.entries(clients).map(([realm, objects]) => {
      noteAnswers(answered, realm, objects);
      return { realm, read: { lists: [{ objects: plainObjects(objects) }] } };
    }),
    overrides: plainRealmOverrides(overrides),
    afterOverrides: clientStepAfterOverrides(answered),
  });
}

/**
 * Merge a file set back into the OAuth2 clients of every realm that it has a folder for: the `.json` files of the folder of each
 * realm are read, in the order of their paths, and nothing else is listed or read. The id of a client is the `_id` that its
 * file holds, never the name of the file. A file that cannot be used, or in which a placeholder left a secret empty, is a
 * result of its own with its path and the error, which never holds the id that the file holds. Pure but for what the reader
 * reads. It holds the clients of every file that it reads; the push reads the files in batches.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the client of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeOAuth2ClientsConfig({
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
    specOf: checkedClientsSpecOf(),
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/** What the read of one page of the clients of a realm gives the engine, and the clients as AM answered them. */
type ClientsOfPage = { read: RealmRead; answered: unknown[] };

/**
 * Read clients by their ids, one request each, with the state set to their realm. An id that is not one name is refused before
 * any request.
 */
async function readClientsByIds({
  ids,
  unnamed = [],
  realm,
  state,
}: {
  ids: string[];
  unnamed?: unknown[];
  realm: string;
  state: State;
}): Promise<ClientsOfPage> {
  const answered: unknown[] = [];
  const failed: RealmObjectFailure[] = [];
  for (const id of ids) {
    // a request is never sent for an id that is not one name: it is the finding that the split would give for it
    const refusal = refusalOfListId(id, '');
    if (refusal) {
      failed.push({ kind: 'refused', id, message: refusal.message });
      continue;
    }
    try {
      answered.push(
        await inRealm({
          realm,
          state,
          work: () => readOAuth2Client({ clientId: id, state }),
        })
      );
    } catch (error) {
      failed.push({
        id,
        message: `it could not be read from the tenant${statusWords(error)}`,
      });
    }
  }
  return {
    read: {
      lists: [{ objects: plainObjects([...answered, ...unnamed]), failed }],
    },
    answered,
  };
}

/**
 * The clients of one realm, a page at a time: the ids come from the pages of the list, each sorted, or from the selection, and
 * each client is read by its id. An entry of a page that holds no id is left to the split, which says so. A realm that the
 * deployment does not offer the clients in is one page that says that it does not offer the type.
 */
async function* clientsOfRealm({
  realm,
  select,
  pageCookie,
  state,
}: {
  realm: string;
  select?: Record<string, string[]>;
  pageCookie?: string;
  state: State;
}): AsyncGenerator<ClientsOfPage, void, void> {
  const selected = selectedIds(select, realm);
  if (selected !== undefined) {
    for (let at = 0; at < selected.length; at += CLIENTS_PER_PAGE) {
      yield readClientsByIds({
        ids: selected.slice(at, at + CLIENTS_PER_PAGE),
        realm,
        state,
      });
    }
    return;
  }
  try {
    for await (const listed of clientPagesOfRealm({
      realm,
      pageCookie,
      state,
    })) {
      const ids: string[] = [];
      const unnamed: unknown[] = [];
      for (const client of listed) {
        if (typeof client?._id === 'string') ids.push(client._id);
        else unnamed.push(client);
      }
      yield await readClientsByIds({
        ids: ids.sort(compareOrdinal),
        unnamed,
        realm,
        state,
      });
    }
  } catch (error) {
    // a later page that fails is a page that cannot be read, whatever the answer says
    if (error instanceof PaginationError || !isOperationNotAvailable(error)) {
      throw error;
    }
    noteSkipped({
      error,
      caller: 'OAuth2ClientOps.pullOAuth2ClientsConfig',
      what: 'the OAuth2 clients of the realm',
      state,
    });
    yield { read: { offered: false }, answered: [] };
  }
}

/**
 * The files and the findings of a page without the files whose name an earlier page of the pull has: a split sees the names of
 * its own page only. A client that the list gave twice is in the pull once; another client with the name is a `collision`.
 */
function withoutNamesOfEarlierPages({
  page,
  names,
  realmFolder,
}: {
  page: PullResult;
  names: Map<string, string>;
  realmFolder: string;
}): PullResult {
  const dropped = new Set<string>();
  const collisions: PullResult['findings'] = [];
  const files = page.fileSet.files.filter((file) => {
    const id = (JSON.parse(file.content) as { _id: string })._id;
    const name = sameOnAnyFileSystem(file.path);
    const first = names.get(name);
    if (first === undefined) {
      names.set(name, id);
      return true;
    }
    dropped.add(`${realmFolder}/${id}`);
    if (first !== id) {
      collisions.push({
        kind: 'collision',
        id: `${realmFolder}/${id}`,
        firstId: `${realmFolder}/${first}`,
        message: 'another object has the same file name',
      });
    }
    return false;
  });
  return {
    fileSet: { files, ownedFolders: [] },
    findings: [
      ...page.findings.filter(({ id }) => !dropped.has(id as string)),
      ...collisions,
    ],
  };
}

/**
 * Pull the OAuth2 clients page by page (see `frodo.oauth2oidc.client.pullOAuth2ClientsConfig` for the files, the findings and the
 * pages): for every realm that is visited, read the list of the clients a page at a time, read each client of the page (in the
 * realm) and split the page. No more than one page of clients is held at a time; what is kept over the pages is the name of
 * each file and the variables that were given.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the clients to read, for each realm
 * @param {RealmOverrides} overrides Optional. The overrides of the clients, for each realm
 * @param {string} pageCookie Optional. The cookie of a page of the list of the one realm, to resume after that page
 * @param {State} state the state
 * @returns {AsyncGenerator<PullPage>} the pages
 * @throws {PaginationError} from the iteration, if a page of the list, or the list of realms, cannot be read
 * @throws {FrodoError} from the iteration, if a page cookie is given without one realm, or with a selection
 */
export async function* pullOAuth2ClientsConfig({
  realm,
  select,
  overrides,
  pageCookie,
  state,
}: {
  realm?: string;
  select?: Record<string, string[]>;
  overrides?: RealmOverrides;
  pageCookie?: string;
  state: State;
}): AsyncGenerator<PullPage, void, void> {
  const oneRealm = Boolean(realm) && realm !== Constants.DEFAULT_REALM_KEY;
  if (pageCookie && (!oneRealm || select !== undefined)) {
    throw new FrodoError(
      'A page cookie is a place in the list of the clients of one realm: name the realm, and no selection.'
    );
  }
  const noFiles = { files: [], ownedFolders: [] };
  if (isCloudRootRealm({ realm, state })) {
    yield {
      fileSet: noFiles,
      findings: [
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ],
      completedFolders: [],
    };
    return;
  }
  let realms: string[];
  try {
    realms = await realmsToVisit({
      realm,
      realmNames: async () =>
        select === undefined
          ? (await getRealms({ state })).map((r) => listedRealm(r) as string)
          : Object.keys(select),
      state,
    });
  } catch (error) {
    throw new PaginationError(
      'Error reading the list of realms',
      withoutRequest(error)
    );
  }
  const wanted = plainRealmOverrides(overrides);
  // the clients of one page, and the agent groups of the realms that needed them
  const answers = new Map<string, unknown>();
  const groups = new Map<string, unknown>();
  // the clients of one page whose secret a label supplies
  const labelled: { id: string; label: string }[] = [];
  const toldOfLabel = secretLabelCheck(state);
  // one step for the whole pull, so that a variable that two pages share is told
  const afterOverrides = clientStepAfterOverrides(answers, groups, (client) =>
    labelled.push(client)
  );
  const names = new Map<string, string>();
  for (const visit of realms) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      yield {
        ...splitClientAnswers({
          answers: [{ realm: visit, error: undefined }],
          afterOverrides,
          partial: true,
        }),
        completedFolders: [],
      };
      continue;
    }
    const matched = new Set<string>();
    let offered = true;
    // a client that could not be read is still there: a caller that cleans a completed folder would remove its file
    let allRead = true;
    // the agent groups of the realm are read once, and only when a client needs them
    let groupsRead = false;
    for await (const { read, answered } of clientsOfRealm({
      realm: visit,
      select,
      pageCookie,
      state,
    })) {
      offered = read.offered !== false;
      noteAnswers(answers, visit, answered);
      const notRead: PullResult['findings'] = [];
      if (!groupsRead && answered.some(needsGroupForSecret)) {
        groupsRead = true;
        try {
          noteAnswers(
            groups,
            visit,
            await inRealm({
              realm: visit,
              state,
              work: () => readOAuth2ClientGroups({ state }),
            })
          );
        } catch (error) {
          notRead.push({
            kind: 'notice',
            id: realmFolder,
            message: `the agent groups of the realm could not be read${statusWords(error)}, so each confidential client that names one has a variable for a secret`,
          });
        }
      }
      // the overrides of the clients of this page only: the other entries are for other pages
      const entries = (read.offered === false ? [] : read.lists[0].objects)
        .filter(isObject)
        .flatMap((client) => {
          const id = client._id;
          if (typeof id !== 'string') return [];
          const own = overridesOf(wanted, visit, id, matched);
          return own === undefined ? [] : [{ id, overrides: own }];
        });
      const split = splitClientAnswers({
        answers: [{ realm: visit, read }],
        overrides: entries.length > 0 ? { [visit]: entries } : undefined,
        afterOverrides,
        partial: true,
      });
      answers.clear();
      for (const { id, label } of labelled.splice(0)) {
        const message = await toldOfLabel({ realm: visit, label });
        if (message !== undefined) {
          split.findings.push({
            kind: 'notice',
            id: `${realmFolder}/${id}`,
            message,
          });
        }
      }
      allRead &&= !split.findings.some(({ kind }) => kind === 'unreadable');
      const page = withoutNamesOfEarlierPages({
        page: split,
        names,
        realmFolder,
      });
      page.findings.push(...notRead);
      if (page.fileSet.files.length > 0 || page.findings.length > 0) {
        yield { ...page, completedFolders: [] };
      }
    }
    // only a read of every page can say that an entry of the overrides matched nothing, and that the folder is complete
    if (select !== undefined || pageCookie) continue;
    const unmatched = unmatchedOverrides(wanted, matched, new Set([visit])).map(
      ({ id }) => ({ id, overrides: {} })
    );
    const { findings } = splitClientAnswers({
      answers: [{ realm: visit, read: { lists: [] } }],
      overrides: unmatched.length > 0 ? { [visit]: unmatched } : undefined,
      afterOverrides,
      partial: true,
    });
    const completedFolders =
      offered && allRead
        ? [agentFolderOf(realmFolder, OAUTH2_CLIENT_AGENT_TYPE)]
        : [];
    if (findings.length > 0 || completedFolders.length > 0) {
      yield { fileSet: noFiles, findings, completedFolders };
    }
  }
}

/**
 * The readers of the batches of the files of the clients of one realm: each is the reader of the file set, but for the folder of
 * the clients, which lists the files of one batch. A realm that is not a name, and a folder that is not there or cannot be
 * listed, are left to the engine, which says what is wrong.
 */
async function readersOfBatches(
  reader: FileSetReader,
  realm: string
): Promise<FileSetReader[]> {
  const realmFolder = realmFolderIfName(realm);
  if (realmFolder === undefined) return [reader];
  const folder = agentFolderOf(realmFolder, OAUTH2_CLIENT_AGENT_TYPE);
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(reader, folder);
  } catch {
    return [reader];
  }
  if (entries === undefined) return [reader];
  const sorted = [...entries].sort((a, b) => compareOrdinal(a.name, b.name));
  const readers: FileSetReader[] = [];
  for (let at = 0; at < sorted.length; at += CLIENTS_PER_PAGE) {
    const batch = sorted.slice(at, at + CLIENTS_PER_PAGE);
    readers.push({
      async listDirectory(path) {
        return path === folder ? batch : reader.listDirectory(path);
      },
      async readFile(path) {
        return reader.readFile(path);
      },
    });
  }
  return readers;
}

/**
 * Push the OAuth2 clients (see `frodo.oauth2oidc.client.pushOAuth2ClientsConfig` for what is sent and what is refused): for every
 * realm, merge the files of the folder a batch at a time, in the order of their names, and write each client of the batch with
 * `updateOAuth2Client`, one after the other, in the order of the ids. No more than one batch of clients is held at a time.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushOAuth2ClientsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  // the path of each object that was read, for the message about a client that is refused
  const paths = new WeakMap<object, string>();
  const specOf = checkedClientsSpecOf((client, path) =>
    paths.set(client, path)
  );
  // the file that held each id first: a merge sees the files of its own batch only
  const holders = new Map<string, string>();
  const toldOfLabel = secretLabelCheck(state);
  // what to tell of the clients that were written, by the id of their outcome
  const notices = new Map<string, string>();
  const write = async ({
    realm: visit,
    id,
    object,
  }: {
    realm: string;
    id: string;
    object: Record<string, unknown>;
  }) => {
    const path = paths.get(object) as string;
    const key = `${visit}\u0000${id.toLowerCase()}`;
    const earlier = holders.get(key);
    if (earlier !== undefined) {
      throw new FrodoError(
        `The file ${path} holds an _id that the file ${earlier} holds too, or one that differs from it only in case, which the server takes for one object: the file is not pushed.`
      );
    }
    holders.set(key, path);
    const type = declaredAgentType(object);
    if (type !== undefined && type !== OAUTH2_CLIENT_AGENT_TYPE) {
      throw new FrodoError(
        `The _type of the file is not the agent type ${OAUTH2_CLIENT_AGENT_TYPE}.`
      );
    }
    const clientData = clientToSend(object, path);
    const label = await assertClientHasItsSecret({
      client: clientData,
      path,
      clientId: id,
      variable: agentVariableName(
        realmFolderIfName(visit) as string,
        id,
        'CLIENT_SECRET'
      ),
      realm: visit,
      owner: 'client',
      readClient: readOAuth2Client,
      state,
    });
    const written = await updateOAuth2Client({
      clientId: id,
      clientData: clientData as OAuth2ClientSkeleton,
      state,
    });
    const message =
      label === undefined
        ? undefined
        : await toldOfLabel({ realm: visit, label });
    if (message !== undefined) {
      notices.set(`${realmFolderIfName(visit)}/${id}`, message);
    }
    return written;
  };
  const outcomes: PushOutcome[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, 'realm-name', state),
    state,
  })) {
    for (const batch of await readersOfBatches(reader, visit)) {
      outcomes.push(
        ...(await mergeAndWriteRealmList({
          reader: batch,
          realm: visit,
          specOf,
          state,
          write,
        }))
      );
    }
  }
  return withNotices(outcomes, notices);
}
