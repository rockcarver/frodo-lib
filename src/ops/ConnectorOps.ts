import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteConfigEntity,
  getConfigEntitiesByType,
  getConfigEntity,
  getConfigEntityUrl,
  patchConfigEntity,
  putConfigEntity,
} from '../api/IdmConfigApi';
import { readSystemStatus } from '../api/IdmSystemApi';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { encodeTargetPath } from '../utils/RequestPathUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import { readConfigEntitiesByType } from './IdmConfigOps';
import {
  readApplicationsOfAllRealms,
  type ApplicationRecords,
} from './internal/ApplicationRecords';
import {
  clustersListing,
  describeFields,
  differingFields,
  holdsConnectorServer,
  removeConnectorServerFromEntity,
} from './internal/ConnectorServerEntity';
import {
  mergeAndWriteList,
  mergeList,
  nameAfterPrefix,
  narrowedToSelection,
  selectionOfPull,
  selectionOfPush,
  splitList,
  withoutRequest,
  type AfterOverrides,
  type ListRead,
  type ListSpec,
  type SelectionRules,
} from './internal/FileSetEngine';
import {
  defineReferenceSource,
  findReferencesForIds,
  type ReferenceLookupResult,
  type ReferenceSource,
} from './internal/ReferenceLookup';
import { assertPathBeforeWrites } from './internal/RequestPathPrecondition';
import { replaceSecretsAfterOverrides } from './internal/SecretReferences';
import {
  deleteMapping,
  MappingSkeleton,
  readMappings,
  updateMapping,
} from './MappingOps';
import {
  ExportMetaData,
  type ConfigTypeDescriptor,
  type ObjectReference,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';

export type Connector = {
  /**
   * Connector type key used to build the IDM id: '<type>/<id>'
   */
  CONNECTOR_TYPE: string;
  /**
   * Create an empty connector export template
   * @returns {ConnectorExportInterface} an empty connector export template
   */
  createConnectorExportTemplate(): ConnectorExportInterface;
  /**
   * Get all connectors with ids starting with `provisioner.openicf/`,
   * excluding non-connector configurations such as the connector info provider.
   * @returns {Promise<ConnectorSkeleton[]>} a promise that resolves to an array of connector objects
   */
  readConnectors(): Promise<ConnectorSkeleton[]>;
  /**
   * Get connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @returns {Promise<ConnectorSkeleton>} a promise that resolves an connector object
   */
  readConnector(connectorId: string): Promise<ConnectorSkeleton>;
  /**
   * Create connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {ConnectorSkeleton} connectorData connector object
   * @returns {Promise<ConnectorSkeleton>} a promise that resolves to an connector object
   */
  createConnector(
    connectorId: string,
    connectorData: ConnectorSkeleton
  ): Promise<ConnectorSkeleton>;
  /**
   * Update or create connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {ConnectorSkeleton} connectorData connector object
   * @returns {Promise<ConnectorSkeleton>} a promise that resolves to an connector object
   */
  updateConnector(
    connectorId: string,
    connectorData: ConnectorSkeleton
  ): Promise<ConnectorSkeleton>;
  /**
   * Delete all connectors. With a deep delete, the mappings of each connector (the ones whose source or target is a resource of it) are deleted before the connector.
   * @param {boolean} deep deep delete (remove dependencies)
   * @returns {Promise<ConnectorSkeleton[]>} a promise that resolves to an array of connector objects
   * @throws {FrodoError} After every connector was tried, naming each one that could not be deleted.
   */
  deleteConnectors(deep?: boolean): Promise<ConnectorSkeleton[]>;
  /**
   * Delete connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {boolean} deep deep delete (remove dependencies)
   * @returns {Promise<ConnectorSkeleton>} a promise that resolves an connector object
   * @throws {FrodoError} If the connector id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteConnector(
    connectorId: string,
    deep?: boolean
  ): Promise<ConnectorSkeleton>;
  /**
   * Export connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {ConnectorExportOptions} options export options
   * @returns {Promise<ConnectorExportInterface>} a promise that resolves to a ConnectorExportInterface object
   */
  exportConnector(
    connectorId: string,
    options?: ConnectorExportOptions
  ): Promise<ConnectorExportInterface>;
  /**
   * Export all connectors
   * @returns {Promise<ConnectorExportInterface>} a promise that resolves to a ConnectorExportInterface object
   */
  exportConnectors(): Promise<ConnectorExportInterface>;
  /**
   * Import connector
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {ConnectorExportInterface} importData import data
   * @param {ConnectorImportOptions} options import options
   * @returns {Promise<ConnectorSkeleton>} a promise resolving to a ConnectorSkeleton object
   */
  importConnector(
    connectorId: string,
    importData: ConnectorExportInterface,
    options?: ConnectorImportOptions
  ): Promise<ConnectorSkeleton>;
  /**
   * Import first connector
   * @param {ConnectorExportInterface} importData import data
   * @param {ConnectorImportOptions} options import options
   * @returns {Promise<ConnectorSkeleton>} a promise resolving to a ConnectorSkeleton object
   */
  importFirstConnector(
    importData: ConnectorExportInterface,
    options?: ConnectorImportOptions
  ): Promise<ConnectorSkeleton>;
  /**
   * Import all connectors. Every connector is tried: a connector that cannot be imported does not stop the others.
   * @param {ConnectorExportInterface} importData import data
   * @param {ConnectorImportOptions} options import options
   * @param {ResultCallback<ConnectorSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every connector is passed to it as it happens (a failed connector as an error that names it, with the cause nested) and a failed connector does not throw: the connectors that could be imported are returned. Without it, the failures are collected and thrown as one error after every connector was tried.
   * @returns {Promise<ConnectorSkeleton[]>} a promise resolving to an array of ConnectorSkeleton objects
   */
  importConnectors(
    importData: ConnectorExportInterface,
    options?: ConnectorImportOptions,
    resultCallback?: ResultCallback<ConnectorSkeleton>
  ): Promise<ConnectorSkeleton[]>;
  /**
   * Pull the connector definitions as a file set. The pull reads the configuration entities whose id starts with `provisioner.openicf` with `readConnectors`, one request, and splits what it read; it does not read the connectors one by one. The file set holds one file for each connector definition, `sync/connectors/<name>.json`, with `_rev` kept, the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text, and owns the folder `sync/connectors` (unless a connector could not be written, see below). The entity that holds the connector servers (`provisioner.openicf.connectorinfoprovider`) is not a connector definition and is not read here. A secret is never written to a file in the clear, and the pull does not refuse the connector for it: a value of the properties of the connector (`configurationProperties`) that is called `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, `token`, `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`, `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem`, `toolsInventoryUrl` or `updateAccessToken` (in any case, with or without an underscore or a hyphen) and is a text that is not empty and is not a reference, a reference with a default (`&{name|value}`), and a value that the tenant has encrypted (an object that has `$crypto` as a member, in the closed shape that IDM writes or not, whatever else it holds) at any depth of the connector and under any name, are replaced by a reference to an ESV, `&{esv.connector.<name of the connector>.<place of the value>}`, with the words of the name and of the place in lower case. A member that is called like that and holds a list or an object is a secret as a whole: every text in it, at any depth, is replaced (the member or the number of the entry goes on in the place), and an object in it that has `$crypto` as a member, whatever else it holds, is replaced as a whole. A reference without a default, `null`, an empty text, a number, a boolean and a member that is absent stay as they are. Each reference that the pull made is a `notice` finding of the connector: it names the place of the value and the reference, never the value (a hidden character in a name of a member, such as an override of the direction, a zero width space or a line separator, is written as an escape), and says that an ESV with that name must hold the value before the connector is pushed. After the references, the rule of the pull for secrets (`frodo.utils.secrets`) looks at the whole connector: a secret that no reference stands for, such as a member `dbPassword`, a private key or an address with a password, gets a variable `${CONNECTOR_DEFINITIONS_<NAME>_<PLACE>}` in its place, which a push fills from the value of that name, with a `notice` finding; a secret that no variable can stand for, such as a number or a private key inside a text, gives the connector no file and a `refused` finding. An entry whose id does not start with `provisioner.openicf/` is not a connector definition. What cannot be written is a finding and not an error, so one bad entry does not stop the others: an id that is not that prefix and one name or holds `${`, an entry that has no id, a name that leaves no name of a file, and a name whose file another connector has (the id that sorts first keeps it, also on a file system that ignores case; the other is a `collision`). A pull in which a connector could not be written owns no folder, so that a caller that cleans owned folders cannot remove the file of a connector that the pull lacks. A name that does not fit in a file name is shortened and ends with a checksum of the whole name. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected connector definitions only: the connector definition whose `_id` is an id (`{ id }`), the connector definition with a name (`{ name }`) or the connector definitions whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; the name of a connector definition is the part of its id after `provisioner.openicf/`. It sends the same one request and splits the whole list, so that the names, the collisions and the references of the secrets are decided as they are for every connector definition, and keeps the files and the findings of the selected connector definitions (a `collision` that names a selected connector definition as the one that has the name among them); a finding has the `name` of the connector definition when it has one. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no connector definition with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The connector definitions to pull: `{ id }`, `{ name }` or `{ prefixes }`; every connector definition when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the connectors cannot be read, or the answer of the tenant holds no list
   */
  pullConnectorDefinitionsConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the connector definitions from a file set: read the `.json` files of the folder `sync/connectors` through the reader, in the order of their paths, fill their placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each connector definition with one update request, `PUT config/provisioner.openicf/<name>`, one after the other in the order of their ids; no connector is read first and none is deleted. The id of a connector is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file: it has to be `provisioner.openicf/` and one name and hold no `${`, and the later of two files that hold one id fails. A text is written as it is, and so is an encrypted value. Before a connector definition is written, every string and every member name of it, with its placeholders filled, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default, which the references of a pull are): a connector that names an ESV that the tenant does not hold is the error of the outcome of its file, with the code `ESV_PLACEHOLDER_UNRESOLVED` (`ESV_PLACEHOLDER_UNVERIFIED` when the ESVs of the tenant cannot be read, or the token lacks the scope that reads them), and no request writes it, so the file that a pull wrote is refused until the ESV for each of its references exists; a name that the filling of a placeholder builds is checked and never named in the error. A push whose files name no ESV sends no request for the ESVs, and the state option that allows unresolved ESV placeholders lifts the refusal. A file that cannot be read, is not JSON once its placeholders are filled, has a placeholder without a value, or holds an id that is not one of a connector, is the error of the outcome of that file and sends no request, and the other connectors are pushed. A failed write is kept as a copy of its error without the request: the headers (the bearer token) and the body (the connector, with its secrets) of the request are not in it. A folder that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected connector definitions only (by `_id`, by name, the part of the id after `provisioner.openicf/`, or by prefixes of the name). The files are read as they are for every connector definition, with the placeholders filled, and the object that a file holds is matched before anything of it is checked: the file of another connector definition is not used, whatever else is wrong with it (it has no outcome, its ESVs are not checked and nothing is sent for it). A file that cannot be read as an object (the reader cannot read it, it is not JSON once its placeholders are filled, a placeholder has no value, or it holds no object) is left alone (`skipped`) when a selected connector definition was found in another file, and is the error of its outcome when none was. Every selected file that holds an id that another selected file holds fails. When no file holds the connector definition that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other files failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The connector definitions to push: `{ id }`, `{ name }` or `{ prefixes }`; every file when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, in the order of the ids: the id of the connector (the path of the file when the file could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `sync/connectors`, or the selection is refused
   */
  pushConnectorDefinitionsConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
  /**
   * Enable a connector, the way the Admin UI does it, and wait until the connector answers its connection test. A connector that is enabled already is left alone (`changed` is false) but is still waited for. A connector that is enabled but does not answer in time is not an error: `ready` is false and `error` holds the last answer of the test.
   * @param {string} connectorId id/name of the connector without the type prefix
   * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
   * @returns {Promise<ConnectorStateResult>} a promise that resolves to the connector configuration after the change and whether the connector answers
   */
  enableConnector(
    connectorId: string,
    options?: ConnectorEnableOptions
  ): Promise<ConnectorStateResult>;
  /**
   * Disable a connector, the way the Admin UI does it. A connector that is disabled already is left alone (`changed` is false). A disabled connector is not a registered system any more, so there is nothing to wait for.
   * @param {string} connectorId id/name of the connector without the type prefix
   * @returns {Promise<ConnectorStateResult>} a promise that resolves to the connector configuration after the change
   */
  disableConnector(connectorId: string): Promise<ConnectorStateResult>;
  /**
   * Check if a connector is enabled. A configuration without an `enabled` flag counts as enabled, as it does in IDM.
   * @param {string} connectorId id/name of the connector without the type prefix
   * @returns {Promise<boolean>} a promise that resolves to true if the connector is enabled, false if it is disabled
   */
  isConnectorEnabled(connectorId: string): Promise<boolean>;
  /**
   * Read whether each connector is enabled, in one request
   * @returns {Promise<Record<string, boolean>>} a promise that resolves to an object that maps the id/name of each connector (without the type prefix) to whether it is enabled
   */
  readConnectorEnabledStates(): Promise<Record<string, boolean>>;
  /**
   * Find what still names a connector definition, in the whole tenant, before it is deleted. Every source is read once, together, and the answer is joined in memory: the mappings (a `source` or `target` that starts with `system/<id>/`, in the `sync` configuration and in the `mapping/` configurations; a mapping that is stored in both is one reference per field, not two), the applications of every realm (`connectorId`), the schedules (`invokeContext.source`) and the login configuration (a `queryOnResource` or `passthroughAuth` value, the key compared ignoring case). That is about seven requests on Cloud with two realms (one more for each further realm) however many ids are looked up. The connector does not have to exist, so the same call after a delete lists what now points at nothing. Each reference has a source (`mapping`, `application`, `schedule` or `authentication-module`; one reference per module name and field), a dependency flag (all four are `hard`: the holder breaks at run time without the connector), the id of the holder and `from`, the field that holds the name; an application also has its realm. The answer is ordered by source, then by id and field. Not read, and so not seen: connector names inside script text, route patterns of the access configuration, link tables, running reconciliations, governance applications, other tenants and environments, and clients that call `system/<id>/` over REST; also an entry of the `sync` configuration that has no `name` (it cannot be addressed, so it is left out even when its `source` or `target` names the connector). An empty list is never proof that a connector is unused: it means only that none of those sources names it. Fails closed: if any source cannot be read in full, every source is still attempted and one error is thrown that names each source that failed; there is no partial list. A source that is not there (no `sync` configuration, no `authentication` configuration, a realm without applications) is none, not a failure. Read-only; it does not say what the platform does when the connector is deleted. A caller that holds a value that is either one id or a list calls the form that fits it (`Array.isArray` tells which): the two forms answer differently, so the facade has no single signature for the union.
   * @param {string} connectorId id/name of the connector without the type prefix
   * @returns {Promise<ConnectorReference[]>} a promise that resolves to every reference found
   */
  findConnectorReferences(connectorId: string): Promise<ConnectorReference[]>;
  /**
   * The same lookup for a list of connectors, with one set of reads whatever the number of ids. This form does not fail when a source cannot be read: it answers with what it found and names the sources it could not read in `unreadable`, so that a caller can list the holders it found and say what it could not check (an empty `unreadable` means every source was read). `references` is an object with one entry per distinct id, and an id that nothing names has an empty list; read it by key, because an object does not promise the order of its keys (JavaScript lists keys that look like integers first). It has no prototype, so an id such as `__proto__` is a plain key. An empty list is answered with an empty result and no request. A blank or non-string id in the list throws before anything is read. Everything the single form says about what is read and not seen holds here too, and an empty list for an id is never proof that the connector is unused.
   * @param {string[]} connectorIds ids/names of the connectors without the type prefix
   * @returns {Promise<object>} a promise that resolves to an object with `references` (the references to each id, as the single form returns them) and `unreadable` (the sources that could not be read)
   */
  findConnectorReferences(
    connectorIds: string[]
  ): Promise<
    ReferenceLookupResult<ConnectorReference['source'], ConnectorReference>
  >;
  /**
   * Find what still names a connector server, that is an entry of `remoteConnectorClients` of the `provisioner.openicf.connectorinfoprovider` configuration, by its name. Both sources are read once, together, and the answer is joined in memory: the server clusters (`remoteConnectorClientsGroups`: a cluster whose `serversList` has an entry with the name) and the connector definitions (`connectorRef.connectorHostRef` equal to the name). That is two requests however many names are looked up. The server does not have to exist, so the same call after a delete lists what now points at nothing. Each reference has a source and a dependency flag: `server-cluster` is `soft` (the cluster works with its other servers) and `connector` is `hard` (the connector cannot reach its system without the server), the id of the holder (the cluster name, or the connector name without the type prefix) and `from`, the field that holds the name (`serversList`, `connectorRef.connectorHostRef`). One reference per cluster, however often it lists the name. The answer is ordered by source, then by id. A connector that names a server cluster is not reported as a holder of the servers in that cluster, and the entries of `remoteConnectorServers` and `remoteConnectorServersGroups` (the platform as the client) are not read. Not read, and so not seen: the connector server process itself, any OAuth2 client that a platform keeps for a connector server, script text, other tenants and environments. An empty list is never proof that a server is unused: it means only that none of those sources names it. Fails closed: if any source cannot be read in full, every source is still attempted and one error is thrown that names each source that failed; there is no partial list. A source that is not there (no cluster list, no `provisioner.openicf.connectorinfoprovider` configuration) is none, not a failure. Read-only; it does not say what the platform does when the server is deleted. A caller that holds a value that is either one name or a list calls the form that fits it (`Array.isArray` tells which): the two forms answer differently, so the facade has no single signature for the union.
   * @param {string} serverName name of the connector server
   * @returns {Promise<ConnectorServerReference[]>} a promise that resolves to every reference found
   */
  findConnectorServerReferences(
    serverName: string
  ): Promise<ConnectorServerReference[]>;
  /**
   * The same lookup for a list of connector servers, with one set of reads whatever the number of names. This form does not fail when a source cannot be read: it answers with what it found and names the sources it could not read in `unreadable`, so that a caller can list the holders it found and say what it could not check (an empty `unreadable` means every source was read). `references` is an object with one entry per distinct name, and a name that nothing names has an empty list; read it by key, because an object does not promise the order of its keys (JavaScript lists keys that look like integers first). It has no prototype, so a name such as `__proto__` is a plain key. An empty list is answered with an empty result and no request. A blank or non-string name in the list throws before anything is read. Everything the single form says about what is read and not seen holds here too, and an empty list for a name is never proof that the server is unused.
   * @param {string[]} serverNames names of the connector servers
   * @returns {Promise<object>} a promise that resolves to an object with `references` (the references to each name, as the single form returns them) and `unreadable` (the sources that could not be read)
   */
  findConnectorServerReferences(
    serverNames: string[]
  ): Promise<
    ReferenceLookupResult<
      ConnectorServerReference['source'],
      ConnectorServerReference
    >
  >;
  /**
   * Delete a connector server: its entry in `remoteConnectorClients` of the configuration `provisioner.openicf.connectorinfoprovider`, matched by its exact name (every entry of the name), and its name in the lists of the server clusters (`remoteConnectorClientsGroups`) of that same document, in one write. The configuration is read, written once and read again to see that IDM kept what was sent: three requests. If anything else differs after the write, the configuration is written back as it was and read once more, and the error says whether that worked. The document has no revision, so a change that someone else makes between the read and the write is lost. Connectors that name the connector server are not changed: they name one that does not exist afterwards (see `findConnectorServerReferences`, which also gives the server clusters for `seenClusters`). Entries of other lists, `remoteConnectorServers` included, are not touched.
   * @param {string} serverName the exact name of the connector server
   * @param {ConnectorServerDeleteOptions} options Optional. `removeFromClusters`: the server clusters whose list loses the name (every cluster that lists it when left out, none for an empty list). `seenClusters`: every server cluster that listed the name when the caller looked; when other clusters list it by now, nothing is written (not compared when left out)
   * @returns {Promise<ConnectorServerDeletion>} a promise that resolves to the server clusters whose list lost the name (`removedFrom`) and those that list no connector server any more because of it (`emptied`)
   * @throws {FrodoError} With the code `CONNECTOR_SERVER_NOT_FOUND` if no connector server has the name, `CONNECTOR_SERVER_CONFIG_CHANGED` if the server clusters that list it are not the ones in `seenClusters` (nothing is written for both), `CONNECTOR_SERVER_CONFIG_RESTORED` if the configuration did not read back as it was sent and was written back as it was before (nothing is deleted), and `CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN` if it was written and cannot be read again, or could not be written back (the connector server may be deleted). Without a code if the name or the options are not usable (nothing is requested) or a request fails.
   */
  deleteConnectorServer(
    serverName: string,
    options?: ConnectorServerDeleteOptions
  ): Promise<ConnectorServerDeletion>;
};

export default (state: State): Connector => {
  return {
    CONNECTOR_TYPE,
    createConnectorExportTemplate(): ConnectorExportInterface {
      return createConnectorExportTemplate({ state });
    },
    async readConnectors(): Promise<ConnectorSkeleton[]> {
      return readConnectors({ state });
    },
    async readConnector(connectorId: string): Promise<ConnectorSkeleton> {
      return readConnector({ connectorId, state });
    },
    async createConnector(
      connectorId: string,
      connectorData: ConnectorSkeleton
    ): Promise<ConnectorSkeleton> {
      return createConnector({
        connectorId,
        connectorData,
        state,
      });
    },
    async updateConnector(
      connectorId: string,
      connectorData: ConnectorSkeleton
    ): Promise<ConnectorSkeleton> {
      return updateConnector({
        connectorId,
        connectorData,
        state,
      });
    },
    async deleteConnectors(deep = false): Promise<ConnectorSkeleton[]> {
      return deleteConnectors({ deep, state });
    },
    async deleteConnector(
      connectorId: string,
      deep = false
    ): Promise<ConnectorSkeleton> {
      return deleteConnector({ connectorId, deep, state });
    },
    async exportConnector(
      connectorId: string,
      options: ConnectorExportOptions = { deps: true, useStringArrays: true }
    ): Promise<ConnectorExportInterface> {
      return exportConnector({ connectorId, options, state });
    },
    async exportConnectors(): Promise<ConnectorExportInterface> {
      return exportConnectors({ state });
    },
    async importConnector(
      connectorId: string,
      importData: ConnectorExportInterface,
      options?: ConnectorImportOptions
    ): Promise<ConnectorSkeleton> {
      return importConnector({ connectorId, importData, options, state });
    },
    async importFirstConnector(
      importData: ConnectorExportInterface,
      options?: ConnectorImportOptions
    ): Promise<ConnectorSkeleton> {
      return importFirstConnector({ importData, options, state });
    },
    async importConnectors(
      importData: ConnectorExportInterface,
      options?: ConnectorImportOptions,
      resultCallback?: ResultCallback<ConnectorSkeleton>
    ): Promise<ConnectorSkeleton[]> {
      return importConnectors({ importData, options, resultCallback, state });
    },
    async pullConnectorDefinitionsConfig(
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullConnectorDefinitionsConfig({ select, state });
    },
    async pushConnectorDefinitionsConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushConnectorDefinitionsConfig({ reader, select, state });
    },
    async enableConnector(
      connectorId: string,
      options?: ConnectorEnableOptions
    ): Promise<ConnectorStateResult> {
      return enableConnector({ connectorId, options, state });
    },
    async disableConnector(connectorId: string): Promise<ConnectorStateResult> {
      return disableConnector({ connectorId, state });
    },
    async isConnectorEnabled(connectorId: string): Promise<boolean> {
      return isConnectorEnabled({ connectorId, state });
    },
    async readConnectorEnabledStates(): Promise<Record<string, boolean>> {
      return readConnectorEnabledStates({ state });
    },
    // one id answers a list, a list of ids answers an object: the overloads of
    // the type say which, this delegates both to the one function
    findConnectorReferences: (async (connectorIds: string | string[]) =>
      findConnectorReferences({
        connectorIds,
        state,
      })) as Connector['findConnectorReferences'],
    findConnectorServerReferences: (async (serverNames: string | string[]) =>
      findConnectorServerReferences({
        serverNames,
        state,
      })) as Connector['findConnectorServerReferences'],
    async deleteConnectorServer(
      serverName: string,
      options?: ConnectorServerDeleteOptions
    ): Promise<ConnectorServerDeletion> {
      return deleteConnectorServer({ serverName, options, state });
    },
  };
};

/**
 * Connector type key used to build the IDM id: '\<type>/\<id>'
 */
export const CONNECTOR_TYPE = 'provisioner.openicf';

export type ObjectPropertyFlag =
  | 'NOT_CREATABLE'
  | 'NOT_READABLE'
  | 'NOT_RETURNED_BY_DEFAULT'
  | 'NOT_UPDATEABLE';

export type ObjectPropertyType = 'array' | 'boolean' | 'string';

export type ObjectPropertyNativeType =
  | 'array'
  | 'boolean'
  | 'string'
  | 'JAVA_TYPE_BIGDECIMAL'
  | 'JAVA_TYPE_BIGINTEGER'
  | 'JAVA_TYPE_BYTE'
  | 'JAVA_TYPE_BYTE_ARRAY'
  | 'JAVA_TYPE_CHAR'
  | 'JAVA_TYPE_CHARACTER'
  | 'JAVA_TYPE_DATE'
  | 'JAVA_TYPE_DOUBLE'
  | 'JAVA_TYPE_FILE'
  | 'JAVA_TYPE_FLOAT'
  | 'JAVA_TYPE_GUARDEDBYTEARRAY'
  | 'JAVA_TYPE_GUARDEDSTRING'
  | 'JAVA_TYPE_INT'
  | 'JAVA_TYPE_INTEGER'
  | 'JAVA_TYPE_LONG'
  | 'JAVA_TYPE_OBJECT'
  | 'JAVA_TYPE_PRIMITIVE_BOOLEAN'
  | 'JAVA_TYPE_PRIMITIVE_BYTE'
  | 'JAVA_TYPE_PRIMITIVE_DOUBLE'
  | 'JAVA_TYPE_PRIMITIVE_FLOAT'
  | 'JAVA_TYPE_PRIMITIVE_LONG'
  | 'JAVA_TYPE_STRING';

export type ObjectPropertySkeleton = {
  flags?: ObjectPropertyFlag[];
  nativeName: string;
  nativeType: ObjectPropertyNativeType;
  type: ObjectPropertyType;
  runAsUser?: boolean;
  required?: boolean;
  items?: {
    nativeType: ObjectPropertyNativeType;
    type: ObjectPropertyType;
  };
};

export type ObjectTypeSkeleton = {
  $schema: string;
  id: string;
  nativeType: string;
  properties: Record<string, ObjectPropertySkeleton>;
  type: 'object';
};

export type ConnectorSkeleton = IdObjectSkeletonInterface & {
  configurationProperties: any;
  connectorRef: {
    bundleName: string;
    bundleVersion: string;
    connectorHostRef: string;
    connectorName: string;
    displayName: string;
    systemType: 'provisioner.openicf';
  };
  enabled: boolean;
  objectTypes: Record<string, ObjectTypeSkeleton>;
};

/**
 * Connector export options
 */
export interface ConnectorExportOptions {
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
  /**
   * Include any dependencies (mappings).
   */
  deps: boolean;
}

/**
 * Connector import options
 */
export interface ConnectorImportOptions {
  /**
   * Include any dependencies (mappings).
   */
  deps: boolean;
}

/**
 * Options of enabling a connector
 */
export interface ConnectorEnableOptions {
  /**
   * How long to wait, in milliseconds, for the connector to answer its connection test after it was enabled. 0 tests once. Default: 30000
   */
  timeout?: number;
  /**
   * How long to wait, in milliseconds, between two connection tests. Default: 500
   */
  interval?: number;
}

/**
 * The result of enabling or disabling a connector
 */
export interface ConnectorStateResult {
  /**
   * id/name of the connector without the type prefix
   */
  connectorId: string;
  /**
   * The connector configuration after the call
   */
  connector: ConnectorSkeleton;
  /**
   * Whether the connector is enabled after the call
   */
  enabled: boolean;
  /**
   * False if the connector was in the requested state already and nothing was written
   */
  changed: boolean;
  /**
   * Enabling only: whether the connector answered its connection test within the timeout
   */
  ready?: boolean;
  /**
   * Enabling only: the last answer of the connection test, if the connector did not answer within the timeout
   */
  error?: string;
}

export interface ConnectorExportInterface {
  meta?: ExportMetaData;
  connector: Record<string, ConnectorSkeleton>;
  mapping?: Record<string, MappingSkeleton>;
}

export function createConnectorExportTemplate({
  state,
}: {
  state: State;
}): ConnectorExportInterface {
  return {
    meta: getMetadata({ state }),
    connector: {},
    mapping: {},
  } as ConnectorExportInterface;
}

/**
 * Get all connectors with ids starting with `provisioner.openicf/`,
 * excluding non-connector configurations such as the connector info provider.
 * @returns {Promise<ConnectorSkeleton[]>} a promise that resolves to an array of connector objects
 */
export async function readConnectors({
  state,
}: {
  state: State;
}): Promise<ConnectorSkeleton[]> {
  try {
    const connectors = await readConfigEntitiesByType({
      type: CONNECTOR_TYPE,
      state,
    });
    return connectors.filter(
      (connector) =>
        typeof connector._id === 'string' &&
        connector._id.startsWith(`${CONNECTOR_TYPE}/`)
    ) as ConnectorSkeleton[];
  } catch (error) {
    throw new FrodoError(`Error reading connectors`, error);
  }
}

/**
 * Get connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @returns {Promise<ConnectorSkeleton>} a promise that resolves an connector object
 */
export async function readConnector({
  connectorId,
  state,
}: {
  connectorId: string;
  state: State;
}): Promise<ConnectorSkeleton> {
  try {
    debugMessage({
      message: `ConnectorOps.readConnector: start [connector=${connectorId}]`,
      state,
    });
    const entityId = `${CONNECTOR_TYPE}/${connectorId}`;
    debugMessage({
      message: `ConnectorOps.readConnector: use entity id: ${entityId}`,
      state,
    });
    const connectorData = await getConfigEntity({
      entityId,
      state,
    });
    debugMessage({
      message: `ConnectorOps.readConnector: end [connector=${connectorId}]`,
      state,
    });
    return connectorData;
  } catch (error) {
    throw new FrodoError(`Error reading connector ${connectorId}`, error);
  }
}

/**
 * Create connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {ConnectorSkeleton} connectorData connector object
 * @returns {Promise<ConnectorSkeleton>} a promise that resolves to an connector object
 */
export async function createConnector({
  connectorId,
  connectorData,
  state,
}: {
  connectorId: string;
  connectorData: ConnectorSkeleton;
  state: State;
}): Promise<ConnectorSkeleton> {
  debugMessage({
    message: `ConnectorOps.createConnector: start`,
    state,
  });
  try {
    await readConnector({
      connectorId: connectorId,
      state,
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if connector ${connectorId} already exists`,
        error
      );
    }
    try {
      const result = await putConfigEntity({
        entityId: `${CONNECTOR_TYPE}/${connectorId}`,
        entityData: connectorData,
        state,
      });
      debugMessage({
        message: `ConnectorOps.createConnector: end`,
        state,
      });
      return result as ConnectorSkeleton;
    } catch (error) {
      throw new FrodoError(`Error creating connector ${connectorId}`, error);
    }
  }
  throw new FrodoError(`Connector ${connectorId} already exists!`);
}

/**
 * Update or create connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {ConnectorSkeleton} connectorData connector object
 * @returns {Promise<ConnectorSkeleton>} a promise that resolves to an connector object
 */
export async function updateConnector({
  connectorId,
  connectorData,
  state,
}: {
  connectorId: string;
  connectorData: ConnectorSkeleton;
  state: State;
}): Promise<ConnectorSkeleton> {
  try {
    const connector = await putConfigEntity({
      entityId: `${CONNECTOR_TYPE}/${connectorId}`,
      entityData: connectorData,
      state,
    });
    return connector as ConnectorSkeleton;
  } catch (error) {
    throw new FrodoError(`Error updating connector ${connectorId}`, error);
  }
}

/**
 * Delete all connectors. With a deep delete, the mappings of each connector (the ones whose source or target is a resource of it) are deleted before the connector: they are looked up by the name of the connector, without the prefix `provisioner.openicf/`. A connector whose mappings cannot be deleted is not deleted.
 * @param {boolean} deep deep delete (remove dependencies)
 * @returns {Promise<ConnectorSkeleton[]>} a promise that resolves to an array of connector objects
 * @throws {FrodoError} After every connector was tried, naming each one that could not be deleted.
 */
export async function deleteConnectors({
  deep = false,
  state,
}: {
  deep?: boolean;
  state: State;
}): Promise<ConnectorSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `ConnectorOps.deleteConnectors: start`,
      state,
    });
    const result: ConnectorSkeleton[] = [];
    const connectors = await readConnectors({ state });
    for (const connector of connectors) {
      try {
        const connectorId = connector._id;
        // the mappings name the connector without the prefix (`system/<name>/...`)
        const connectorName = connectorId.slice(`${CONNECTOR_TYPE}/`.length);
        debugMessage({
          message: `ConnectorOps.deleteConnectors: '${connectorId}'`,
          state,
        });
        if (deep) {
          // the mappings are deleted before the request that deletes the connector, which is the first one that carries its id in
          // a path: write that path and ask the guard about it now, so that an id that is refused deletes no mapping
          assertPathBeforeWrites(
            getConfigEntityUrl({
              entityId: encodeTargetPath(connectorId),
              state,
            })
          );
          const mappings = await readMappings({
            connectorId: connectorName,
            state,
          });
          for (const mapping of mappings) {
            await deleteMapping({
              mappingId: mapping._id,
              state,
            });
          }
        }
        result.push(
          (await deleteConfigEntity({
            entityId: connectorId,
            state,
          })) as ConnectorSkeleton
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error deleting connectors`, errors);
    }
    debugMessage({
      message: `ConnectorOps.deleteConnectors: end`,
      state,
    });
    return result;
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error deleting connectors`, error);
  }
}

/**
 * Delete connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {boolean} deep deep delete (remove dependencies)
 * @returns {Promise<ConnectorSkeleton>} a promise that resolves an connector object
 * @throws {FrodoError} If the connector id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
 */
export async function deleteConnector({
  connectorId,
  deep = false,
  state,
}: {
  connectorId: string;
  deep?: boolean;
  state: State;
}): Promise<ConnectorSkeleton> {
  try {
    if (deep) {
      // the mappings are deleted before the request that deletes the connector, which is the first one that carries its id in a
      // path: write that path and ask the guard about it now, so that an id that is refused deletes no mapping
      assertPathBeforeWrites(
        getConfigEntityUrl({
          entityId: encodeTargetPath(`${CONNECTOR_TYPE}/${connectorId}`),
          state,
        })
      );
      const mappings = await readMappings({ connectorId, state });
      for (const mapping of mappings) {
        await deleteMapping({
          mappingId: mapping._id,
          state,
        });
      }
    }
    const connector = await deleteConfigEntity({
      entityId: `${CONNECTOR_TYPE}/${connectorId}`,
      state,
    });
    return connector as ConnectorSkeleton;
  } catch (error) {
    throw new FrodoError(`Error deleting connector ${connectorId}`, error);
  }
}

/**
 * Export connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @returns {Promise<ConnectorExportInterface>} a promise that resolves to a ConnectorExportInterface object
 */
export async function exportConnector({
  connectorId,
  options = { deps: true, useStringArrays: true },
  state,
}: {
  connectorId: string;
  options?: ConnectorExportOptions;
  state: State;
}): Promise<ConnectorExportInterface> {
  try {
    debugMessage({
      message: `ConnectorOps.exportConnector: start [connector=${connectorId}]`,
      state,
    });
    const connectorData = await readConnector({ connectorId, state });
    const exportData = createConnectorExportTemplate({ state });
    exportData.connector[connectorId] = connectorData;
    if (options.deps) {
      const mappings = await readMappings({ connectorId, state });
      for (const mapping of mappings) {
        exportData.mapping[mapping.name] = mapping;
      }
    }
    debugMessage({ message: `ConnectorOps.exportConnector: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting connector ${connectorId}`, error);
  }
}

/**
 * Export all connectors
 * @returns {Promise<ConnectorExportInterface>} a promise that resolves to a ConnectorExportInterface object
 */
export async function exportConnectors({
  state,
}: {
  state: State;
}): Promise<ConnectorExportInterface> {
  try {
    const exportData = createConnectorExportTemplate({ state });
    const allConnectorsData = await readConnectors({ state });
    const indicatorId = createProgressIndicator({
      total: allConnectorsData.length,
      message: 'Exporting connectors',
      state,
    });
    for (const connectorData of allConnectorsData) {
      const connectorId = connectorData._id.split('/')[1];
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting connector ${connectorId}`,
        state,
      });
      exportData.connector[connectorId] = connectorData;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `${allConnectorsData.length} connectors exported.`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting connectors`, error);
  }
}

/**
 * Import connector
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {ConnectorExportInterface} importData import data
 * @param {ConnectorImportOptions} options import options
 * @returns {Promise<ConnectorSkeleton>} a promise resolving to a ConnectorSkeleton object
 */
export async function importConnector({
  connectorId,
  importData,
  options = { deps: true },
  state,
}: {
  connectorId: string;
  importData: ConnectorExportInterface;
  options?: ConnectorImportOptions;
  state: State;
}): Promise<ConnectorSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const key of Object.keys(importData.connector)) {
    if (key === connectorId) {
      try {
        response = await updateConnector({
          connectorId,
          connectorData: importData.connector[connectorId],
          state,
        });
        if (options.deps) {
          for (const connKey of Object.keys(importData.mapping)) {
            response = await updateMapping({
              mappingId: importData.mapping[connKey]._id,
              mappingData: importData.mapping[connKey],
              state,
            });
          }
        }
        imported.push(key);
      } catch (error) {
        errors.push(error);
      }
      break;
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing connector ${connectorId}`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`Connector ${connectorId} not found in import data!`);
  }
  return response;
}

/**
 * Import first connector
 * @param {ConnectorExportInterface} importData import data
 * @param {ConnectorImportOptions} options import options
 * @returns {Promise<ConnectorSkeleton>} a promise resolving to a ConnectorSkeleton object
 */
export async function importFirstConnector({
  importData,
  options = { deps: true },
  state,
}: {
  importData: ConnectorExportInterface;
  options?: ConnectorImportOptions;
  state: State;
}): Promise<ConnectorSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const key of Object.keys(importData.connector)) {
    try {
      if (options.deps) {
        //
      }
      response = await updateConnector({
        connectorId: key,
        connectorData: importData.connector[key],
        state,
      });
      imported.push(key);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing first connector`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`No connectors not found in import data!`);
  }
  return response;
}

/**
 * Import all connectors. Every connector is tried: a connector that cannot be imported does not stop the others.
 * @param {ConnectorExportInterface} importData import data
 * @param {ConnectorImportOptions} options import options
 * @param {ResultCallback<ConnectorSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every connector is passed to it as it happens (a failed connector as an error that names it, with the cause nested) and a failed connector does not throw: the connectors that could be imported are returned. Without it, the failures are collected and thrown as one error after every connector was tried.
 * @returns {Promise<ConnectorSkeleton[]>} a promise resolving to an array of ConnectorSkeleton objects
 * @throws {FrodoError} If one or more connectors cannot be imported and there is no result callback. The error carries one nested error per failed connector.
 */
export async function importConnectors({
  importData,
  options = { deps: true },
  resultCallback = undefined,
  state,
}: {
  importData: ConnectorExportInterface;
  options?: ConnectorImportOptions;
  resultCallback?: ResultCallback<ConnectorSkeleton>;
  state: State;
}): Promise<ConnectorSkeleton[]> {
  const response = [];
  const errors = [];
  for (const key of Object.keys(importData.connector)) {
    let imported: ConnectorSkeleton;
    let failed = false;
    let failure: unknown;
    try {
      if (options.deps) {
        //
      }
      imported = await updateConnector({
        connectorId: key,
        connectorData: importData.connector[key],
        state,
      });
    } catch (error) {
      failed = true;
      failure = error;
    }
    // the callback is called outside the try: an exception of the callback
    // must not be taken for a failed import and reported a second time
    if (!failed) {
      response.push(imported);
      if (resultCallback) resultCallback(undefined, imported);
    } else if (resultCallback) {
      resultCallback(
        new FrodoError(`Error importing connector ${key}`, failure as Error),
        undefined
      );
    } else {
      errors.push(failure);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing connectors`, errors);
  }
  return response;
}

/**
 * How long to wait for an enabled connector to answer its connection test: milliseconds
 */
const DEFAULT_READY_TIMEOUT = 30000;

/**
 * How long to wait between two connection tests of an enabled connector: milliseconds
 */
const DEFAULT_READY_INTERVAL = 500;

/**
 * Whether a connector configuration is enabled. IDM treats a configuration without the flag as enabled.
 * @param {ConnectorSkeleton} connector connector configuration
 * @returns {boolean} true if the connector is enabled
 */
function isEnabledConfiguration(connector: ConnectorSkeleton): boolean {
  return connector.enabled !== false;
}

/**
 * Switch the `enabled` flag of a connector the way the Admin UI does: one patch of `/enabled` that waits for IDM to have consumed it. A connector that is in the requested state already is not written.
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {boolean} enabled the requested state
 * @returns {Promise<{ connector: ConnectorSkeleton; changed: boolean }>} the connector configuration after the call, and whether anything was written
 */
async function setConnectorEnabled({
  connectorId,
  enabled,
  state,
}: {
  connectorId: string;
  enabled: boolean;
  state: State;
}): Promise<{ connector: ConnectorSkeleton; changed: boolean }> {
  const current = await readConnector({ connectorId, state });
  if (isEnabledConfiguration(current) === enabled) {
    debugMessage({
      message: `ConnectorOps.setConnectorEnabled: connector ${connectorId} is ${enabled ? 'enabled' : 'disabled'} already`,
      state,
    });
    return { connector: current, changed: false };
  }
  const connector = await patchConfigEntity({
    entityId: `${CONNECTOR_TYPE}/${connectorId}`,
    operations: [{ operation: 'replace', field: '/enabled', value: enabled }],
    wait: true,
    state,
  });
  return { connector: connector as ConnectorSkeleton, changed: true };
}

/**
 * Repeat the connection test of a connector until it answers ok. Right after a connector was enabled the first answers are `connector not available` (or the system is not registered yet), so a failed test is not an error until the timeout has passed.
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {number} timeout how long to wait in milliseconds
 * @param {number} interval how long to wait between two tests in milliseconds
 * @returns {Promise<{ ready: boolean; error?: string }>} whether the connector answered ok and, if not, the last answer
 */
async function waitForConnector({
  connectorId,
  timeout,
  interval,
  state,
}: {
  connectorId: string;
  timeout: number;
  interval: number;
  state: State;
}): Promise<{ ready: boolean; error?: string }> {
  const pause = Math.max(1, interval);
  const deadline = Date.now() + Math.max(0, timeout);
  let error: string | undefined;
  for (;;) {
    try {
      const status = await readSystemStatus({ systemName: connectorId, state });
      if (status?.ok) {
        return { ready: true };
      }
      error = status?.error ?? 'the connection test did not succeed';
    } catch (testError) {
      error = testError instanceof Error ? testError.message : `${testError}`;
    }
    if (Date.now() + pause > deadline) {
      return { ready: false, error };
    }
    debugMessage({
      message: `ConnectorOps.waitForConnector: connector ${connectorId} does not answer yet: ${error}`,
      state,
    });
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

/**
 * Enable a connector, the way the Admin UI does it, and wait until the connector answers its connection test. A connector that is enabled already is left alone (`changed` is false) but is still waited for. A connector that is enabled but does not answer in time is not an error: `ready` is false and `error` holds the last answer of the test.
 * @param {string} connectorId id/name of the connector without the type prefix
 * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
 * @returns {Promise<ConnectorStateResult>} a promise that resolves to the connector configuration after the change and whether the connector answers
 */
export async function enableConnector({
  connectorId,
  options = {},
  state,
}: {
  connectorId: string;
  options?: ConnectorEnableOptions;
  state: State;
}): Promise<ConnectorStateResult> {
  const { timeout = DEFAULT_READY_TIMEOUT, interval = DEFAULT_READY_INTERVAL } =
    options;
  try {
    debugMessage({
      message: `ConnectorOps.enableConnector: start [connector=${connectorId}]`,
      state,
    });
    const { connector, changed } = await setConnectorEnabled({
      connectorId,
      enabled: true,
      state,
    });
    const { ready, error } = await waitForConnector({
      connectorId,
      timeout,
      interval,
      state,
    });
    debugMessage({
      message: `ConnectorOps.enableConnector: end [connector=${connectorId}, changed=${changed}, ready=${ready}]`,
      state,
    });
    return {
      connectorId,
      connector,
      enabled: true,
      changed,
      ready,
      ...(error !== undefined && { error }),
    };
  } catch (error) {
    throw new FrodoError(`Error enabling connector ${connectorId}`, error);
  }
}

/**
 * Disable a connector, the way the Admin UI does it. A connector that is disabled already is left alone (`changed` is false). A disabled connector is not a registered system any more, so there is nothing to wait for.
 * @param {string} connectorId id/name of the connector without the type prefix
 * @returns {Promise<ConnectorStateResult>} a promise that resolves to the connector configuration after the change
 */
export async function disableConnector({
  connectorId,
  state,
}: {
  connectorId: string;
  state: State;
}): Promise<ConnectorStateResult> {
  try {
    debugMessage({
      message: `ConnectorOps.disableConnector: start [connector=${connectorId}]`,
      state,
    });
    const { connector, changed } = await setConnectorEnabled({
      connectorId,
      enabled: false,
      state,
    });
    debugMessage({
      message: `ConnectorOps.disableConnector: end [connector=${connectorId}, changed=${changed}]`,
      state,
    });
    return { connectorId, connector, enabled: false, changed };
  } catch (error) {
    throw new FrodoError(`Error disabling connector ${connectorId}`, error);
  }
}

/**
 * Check if a connector is enabled. A configuration without an `enabled` flag counts as enabled, as it does in IDM.
 * @param {string} connectorId id/name of the connector without the type prefix
 * @returns {Promise<boolean>} a promise that resolves to true if the connector is enabled, false if it is disabled
 */
export async function isConnectorEnabled({
  connectorId,
  state,
}: {
  connectorId: string;
  state: State;
}): Promise<boolean> {
  return isEnabledConfiguration(await readConnector({ connectorId, state }));
}

/**
 * Read whether each connector is enabled, in one request. Configurations that are not connectors or have no `enabled` flag (for example `provisioner.openicf.connectorinfoprovider`) are left out.
 * @returns {Promise<Record<string, boolean>>} a promise that resolves to an object that maps the id/name of each connector (without the type prefix) to whether it is enabled
 */
export async function readConnectorEnabledStates({
  state,
}: {
  state: State;
}): Promise<Record<string, boolean>> {
  try {
    const { result } = await getConfigEntitiesByType({
      type: CONNECTOR_TYPE,
      fields: ['enabled'],
      state,
    });
    const prefix = `${CONNECTOR_TYPE}/`;
    const states: Record<string, boolean> = {};
    for (const entity of result as unknown as {
      _id?: string;
      enabled?: unknown;
    }[]) {
      if (
        entity._id?.startsWith(prefix) &&
        typeof entity.enabled === 'boolean'
      ) {
        states[entity._id.substring(prefix.length)] = entity.enabled;
      }
    }
    return states;
  } catch (error) {
    throw new FrodoError(
      `Error reading the enabled state of connectors`,
      error
    );
  }
}

/**
 * One place that names a connector definition, found by
 * {@link findConnectorReferences}: a mapping, an application, a schedule or an
 * authentication module (the login configuration). All four are `hard`: the
 * holder breaks at run time without the connector. `id` is the id of the
 * holder (`mapping/<name>`, or `sync/<name>` where the mapping is only in the
 * `sync` configuration; the id of the application, with its `realm`;
 * `schedule/<name>`; the name of the module, or `authentication`), `from` is
 * the field that holds the connector id. An empty answer is never proof that a
 * connector is unused, see {@link findConnectorReferences}.
 */
export type ConnectorReference = ObjectReference<
  'mapping' | 'application' | 'schedule' | 'authentication-module'
>;

/**
 * One place that names a connector server, found by
 * {@link findConnectorServerReferences}: a server cluster that lists it (`soft`:
 * the cluster works with its other servers) or a connector definition that
 * names it as its host (`hard`). `id` is the cluster name, or the connector
 * name without the type prefix; `from` is `serversList` or
 * `connectorRef.connectorHostRef`. An empty answer is never proof that a server
 * is unused, see {@link findConnectorServerReferences}.
 */
export type ConnectorServerReference = ObjectReference<
  'server-cluster' | 'connector'
>;

/** What a delete of a connector server does besides removing its entry, see `deleteConnectorServer`. */
export interface ConnectorServerDeleteOptions {
  /**
   * The server clusters whose list of connector servers loses the name, in the write that removes the connector server.
   * Every cluster that lists the name when it is left out; an empty list leaves every cluster as it is.
   */
  removeFromClusters?: string[];
  /**
   * Every server cluster that listed the name when the caller looked (`findConnectorServerReferences`). When other
   * clusters list it by now, nothing is written. Not compared when it is left out.
   */
  seenClusters?: string[];
}

/** What a delete of a connector server changed besides the connector server itself. */
export type ConnectorServerDeletion = {
  /** The server clusters whose list lost the name. */
  removedFrom: string[];
  /** The server clusters that list no connector server any more because of it. */
  emptied: string[];
};

const MAPPING_PREFIX = 'mapping/';
const SCHEDULE_PREFIX = 'schedule/';
const CONNECTOR_INFO_PROVIDER = 'provisioner.openicf.connectorinfoprovider';
/**
 * The fields of the login configuration that name a resource of the system, in
 * lower case: a key is compared ignoring its case, because the spelling of
 * `passthroughAuth` is not fixed by anything this library has read (a holder
 * that is missed is a false negative, a key that is read too widely only a
 * reference more).
 */
const AUTHENTICATION_RESOURCE_FIELDS = ['queryonresource', 'passthroughauth'];
/** The id of an authentication holder that has no module name. */
const AUTHENTICATION_CONFIG_ID = 'authentication';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a configuration entity; one that is not there is none (null). */
async function readConfigEntityOrNone(
  entityId: string,
  state: State
): Promise<unknown> {
  try {
    return await getConfigEntity({ entityId, state });
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

const byIdThenFrom = (a: ObjectReference<string>, b: ObjectReference<string>) =>
  a.id.localeCompare(b.id) || a.from.localeCompare(b.from);

/** What the mapping source reads: the `sync` configuration and the `mapping/` configurations. */
type MappingStores = { sync: unknown; mappings: unknown };

/**
 * The mappings that name a connector. A mapping that is stored in both the
 * `sync` configuration and as `mapping/<name>` is one reference per field: the
 * id is `mapping/<name>` when that store holds a match for the field, else
 * `sync/<name>`. A `sync` entry without a name cannot be addressed and is left
 * out.
 */
function findMappingsOfConnector(
  stores: MappingStores,
  connectorId: string
): ConnectorReference[] {
  const prefix = `system/${connectorId}/`;
  const folded = new Map<
    string,
    { name: string; from: 'source' | 'target'; id: string }
  >();
  const note = (
    name: string,
    from: 'source' | 'target',
    id: string | undefined
  ) => {
    // the sync store is noted first, so a note with an id (the mapping
    // configuration) replaces the legacy id of the same mapping and field
    folded.set(JSON.stringify([name, from]), {
      name,
      from,
      id: id ?? `sync/${name}`,
    });
  };
  const syncMappings =
    isRecord(stores.sync) && Array.isArray(stores.sync.mappings)
      ? stores.sync.mappings
      : [];
  for (const entry of syncMappings) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    for (const from of ['source', 'target'] as const) {
      const value = entry[from];
      if (typeof value === 'string' && value.startsWith(prefix)) {
        note(entry.name, from, undefined);
      }
    }
  }
  for (const entry of Array.isArray(stores.mappings) ? stores.mappings : []) {
    if (
      !isRecord(entry) ||
      typeof entry._id !== 'string' ||
      !entry._id.startsWith(MAPPING_PREFIX)
    )
      continue;
    const name =
      typeof entry.name === 'string'
        ? entry.name
        : entry._id.substring(MAPPING_PREFIX.length);
    for (const from of ['source', 'target'] as const) {
      const value = entry[from];
      if (typeof value === 'string' && value.startsWith(prefix)) {
        note(name, from, entry._id);
      }
    }
  }
  return [...folded.values()]
    .map(({ name, from, id }) => ({
      source: 'mapping' as const,
      dependency: 'hard' as const,
      id,
      name,
      from,
    }))
    .sort(byIdThenFrom);
}

function findApplicationReferences(
  records: ApplicationRecords,
  connectorId: string
): ConnectorReference[] {
  return records
    .flatMap(({ realm, application }) => {
      if (
        !isRecord(application) ||
        typeof application._id !== 'string' ||
        application.connectorId !== connectorId
      ) {
        return [];
      }
      return [
        {
          source: 'application' as const,
          dependency: 'hard' as const,
          id: application._id,
          ...(typeof application.name === 'string' && {
            name: application.name,
          }),
          ...(realm !== undefined && { realm }),
          from: 'connectorId',
        },
      ];
    })
    .sort(byIdThenFrom);
}

function findScheduleReferences(
  schedules: unknown,
  connectorId: string
): ConnectorReference[] {
  const prefix = `system/${connectorId}/`;
  return (Array.isArray(schedules) ? schedules : [])
    .flatMap((schedule) => {
      if (
        !isRecord(schedule) ||
        typeof schedule._id !== 'string' ||
        !schedule._id.startsWith(SCHEDULE_PREFIX) ||
        !isRecord(schedule.invokeContext) ||
        typeof schedule.invokeContext.source !== 'string' ||
        !schedule.invokeContext.source.startsWith(prefix)
      ) {
        return [];
      }
      return [
        {
          source: 'schedule' as const,
          dependency: 'hard' as const,
          id: schedule._id,
          from: 'invokeContext.source',
        },
      ];
    })
    .sort(byIdThenFrom);
}

/**
 * The authentication modules that name a connector: the login configuration is
 * walked whole, and every `queryOnResource` or `passthroughAuth` property
 * (the key is compared ignoring case) whose value starts with `system/<id>/`
 * is one reference. The id is the `name` of the nearest enclosing object that
 * has one (the module), else `authentication`; `from` is the dotted path
 * without list indexes. Entries that repeat both the id and the path are one
 * reference.
 */
function findAuthenticationReferences(
  authentication: unknown,
  connectorId: string
): ConnectorReference[] {
  const prefix = `system/${connectorId}/`;
  // one reference per module name and field: entries that repeat both are one
  const found = new Map<string, ConnectorReference>();
  const walk = (value: unknown, path: string[], holder: string) => {
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, path, holder));
      return;
    }
    if (!isRecord(value)) return;
    const name =
      typeof value.name === 'string' && value.name !== '' ? value.name : holder;
    for (const [key, child] of Object.entries(value)) {
      if (
        AUTHENTICATION_RESOURCE_FIELDS.includes(key.toLowerCase()) &&
        typeof child === 'string' &&
        child.startsWith(prefix)
      ) {
        const from = [...path, key].join('.');
        found.set(JSON.stringify([name, from]), {
          source: 'authentication-module',
          dependency: 'hard',
          id: name,
          from,
        });
      } else {
        walk(child, [...path, key], name);
      }
    }
  };
  walk(authentication, [], AUTHENTICATION_CONFIG_ID);
  return [...found.values()].sort(byIdThenFrom);
}

/**
 * Every source that findConnectorReferences reads, in the order of the result.
 * Adding a holder is a row here.
 */
const connectorReferenceSources: readonly ReferenceSource<
  ConnectorReference['source'],
  ConnectorReference
>[] = [
  defineReferenceSource<
    ConnectorReference['source'],
    ConnectorReference,
    MappingStores
  >({
    source: 'mapping',
    label: 'mappings',
    read: async (state) => {
      const [sync, mappings] = await Promise.all([
        readConfigEntityOrNone('sync', state),
        readConfigEntitiesByType({ type: 'mapping', state }),
      ]);
      return { sync, mappings };
    },
    find: findMappingsOfConnector,
  }),
  defineReferenceSource<
    ConnectorReference['source'],
    ConnectorReference,
    ApplicationRecords
  >({
    source: 'application',
    label: 'applications',
    read: async (state) =>
      readApplicationsOfAllRealms({ fields: ['name', 'connectorId'], state }),
    find: findApplicationReferences,
  }),
  defineReferenceSource<
    ConnectorReference['source'],
    ConnectorReference,
    unknown
  >({
    source: 'schedule',
    label: 'schedules',
    read: async (state) =>
      readConfigEntitiesByType({ type: 'schedule', state }),
    find: findScheduleReferences,
  }),
  defineReferenceSource<
    ConnectorReference['source'],
    ConnectorReference,
    unknown
  >({
    source: 'authentication-module',
    label: 'authentication modules',
    read: async (state) => readConfigEntityOrNone('authentication', state),
    find: findAuthenticationReferences,
  }),
];

/**
 * Find what still names a connector definition, in the whole tenant. See the
 * facade method for the sources, for what is not seen and for what an empty
 * answer does and does not mean.
 *
 * For one id the lookup fails closed: if any source cannot be read, every source
 * is still attempted, then one error is thrown that nests one error per source
 * that failed. For a list of ids the same reads answer every id, and a source
 * that cannot be read is named in `unreadable` instead of failing the call.
 * @param {string | string[]} connectorIds id/name of the connector without the type prefix, or a list of them
 * @returns {Promise<ConnectorReference[] | object>} a promise that resolves to every reference found for one id, or to `{ references, unreadable }` for a list
 */
export function findConnectorReferences(params: {
  connectorIds: string;
  state: State;
}): Promise<ConnectorReference[]>;
export function findConnectorReferences(params: {
  connectorIds: string[];
  state: State;
}): Promise<
  ReferenceLookupResult<ConnectorReference['source'], ConnectorReference>
>;
export function findConnectorReferences(params: {
  connectorIds: string | string[];
  state: State;
}): Promise<
  | ConnectorReference[]
  | ReferenceLookupResult<ConnectorReference['source'], ConnectorReference>
>;
export async function findConnectorReferences({
  connectorIds,
  state,
}: {
  connectorIds: string | string[];
  state: State;
}) {
  return findReferencesForIds({
    sources: connectorReferenceSources,
    state,
    ids: connectorIds,
    subject: 'connector',
  });
}

function findServerClusterReferences(
  connectorInfo: unknown,
  serverName: string
): ConnectorServerReference[] {
  if (
    !isRecord(connectorInfo) ||
    !Array.isArray(connectorInfo.remoteConnectorClientsGroups)
  ) {
    return [];
  }
  return connectorInfo.remoteConnectorClientsGroups
    .flatMap((cluster) => {
      if (
        !isRecord(cluster) ||
        typeof cluster.name !== 'string' ||
        !Array.isArray(cluster.serversList) ||
        !cluster.serversList.some(
          (server) => isRecord(server) && server.name === serverName
        )
      ) {
        return [];
      }
      return [
        {
          source: 'server-cluster' as const,
          dependency: 'soft' as const,
          id: cluster.name,
          from: 'serversList',
        },
      ];
    })
    .sort(byIdThenFrom);
}

/** The connectors come from readConnectors: every id starts with the type prefix. */
function findConnectorHostReferences(
  connectors: unknown[],
  serverName: string
): ConnectorServerReference[] {
  const prefix = `${CONNECTOR_TYPE}/`;
  return connectors
    .flatMap((connector) => {
      if (
        !isRecord(connector) ||
        typeof connector._id !== 'string' ||
        !isRecord(connector.connectorRef) ||
        connector.connectorRef.connectorHostRef !== serverName
      ) {
        return [];
      }
      return [
        {
          source: 'connector' as const,
          dependency: 'hard' as const,
          id: connector._id.substring(prefix.length),
          from: 'connectorRef.connectorHostRef',
        },
      ];
    })
    .sort(byIdThenFrom);
}

/**
 * Every source that findConnectorServerReferences reads, in the order of the
 * result.
 */
const connectorServerReferenceSources: readonly ReferenceSource<
  ConnectorServerReference['source'],
  ConnectorServerReference
>[] = [
  defineReferenceSource<
    ConnectorServerReference['source'],
    ConnectorServerReference,
    unknown
  >({
    source: 'server-cluster',
    label: 'server clusters',
    read: async (state) =>
      readConfigEntityOrNone(CONNECTOR_INFO_PROVIDER, state),
    find: findServerClusterReferences,
  }),
  defineReferenceSource<
    ConnectorServerReference['source'],
    ConnectorServerReference,
    unknown[]
  >({
    source: 'connector',
    label: 'connectors',
    read: async (state) => readConnectors({ state }),
    find: findConnectorHostReferences,
  }),
];

/**
 * Find what still names a connector server. See the facade method for the
 * sources, for what is not seen and for what an empty answer does and does not
 * mean.
 *
 * For one name the lookup fails closed: if any source cannot be read, every
 * source is still attempted, then one error is thrown that nests one error per
 * source that failed. For a list of names the same reads answer every name, and
 * a source that cannot be read is named in `unreadable` instead of failing the
 * call.
 * @param {string | string[]} serverNames name of the connector server, or a list of them
 * @returns {Promise<ConnectorServerReference[] | object>} a promise that resolves to every reference found for one name, or to `{ references, unreadable }` for a list
 */
export function findConnectorServerReferences(params: {
  serverNames: string;
  state: State;
}): Promise<ConnectorServerReference[]>;
export function findConnectorServerReferences(params: {
  serverNames: string[];
  state: State;
}): Promise<
  ReferenceLookupResult<
    ConnectorServerReference['source'],
    ConnectorServerReference
  >
>;
export function findConnectorServerReferences(params: {
  serverNames: string | string[];
  state: State;
}): Promise<
  | ConnectorServerReference[]
  | ReferenceLookupResult<
      ConnectorServerReference['source'],
      ConnectorServerReference
    >
>;
export async function findConnectorServerReferences({
  serverNames,
  state,
}: {
  serverNames: string | string[];
  state: State;
}) {
  return findReferencesForIds({
    sources: connectorServerReferenceSources,
    state,
    ids: serverNames,
    subject: 'connector server',
  });
}

/**
 * The options of a delete of a connector server, checked and copied: the two lists of names, each undefined if the options do
 * not hold the member themselves. No options, and `null` (how a JSON payload leaves an argument out), are no lists.
 */
function connectorServerDeleteOptions(
  options: unknown
): ConnectorServerDeleteOptions {
  const read = (key: keyof ConnectorServerDeleteOptions) => {
    const value = Object.hasOwn(options as object, key)
      ? (options as Record<string, unknown>)[key]
      : undefined;
    if (value === undefined) return undefined;
    // `Array.from` reads a hole as `undefined`, which is not a text
    const names = Array.isArray(value)
      ? Array.from(value as unknown[])
      : [null];
    if (!names.every((name) => typeof name === 'string')) {
      throw new Error(`The option ${key} is not a list of texts.`);
    }
    return names as string[];
  };
  if (options === undefined || options === null) return {};
  try {
    // a list in the place of the options would be read as no options
    if (typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('The options are not an object.');
    }
    return {
      removeFromClusters: read('removeFromClusters'),
      seenClusters: read('seenClusters'),
    };
  } catch (error) {
    throw new FrodoError(
      'The options of the delete of the connector server cannot be used: nothing was requested.',
      error
    );
  }
}

/**
 * Delete a connector server, see the facade method. The connector servers and the server clusters are one configuration
 * document that holds no revision, so the delete is one write (they change together or not at all), after a check that the
 * document is as the caller saw it, and it is read again to see that IDM kept all of it. If anything else changed (a write that
 * replaces what it is not sent, or normalises it), the document is written back as it was before.
 * @param {string} serverName the exact name of the connector server
 * @param {ConnectorServerDeleteOptions} options Optional. The server clusters that lose the name, and those that were seen
 * @returns {Promise<ConnectorServerDeletion>} the server clusters that lost the name, and those that it left empty
 * @throws {FrodoError} see the facade method
 */
export async function deleteConnectorServer({
  serverName,
  options,
  state,
}: {
  serverName: string;
  options?: ConnectorServerDeleteOptions;
  state: State;
}): Promise<ConnectorServerDeletion> {
  debugMessage({ message: `ConnectorOps.deleteConnectorServer: start`, state });
  // the input is checked first: nothing is requested for input that is refused
  if (typeof serverName !== 'string' || serverName === '') {
    throw new FrodoError(
      'The name of the connector server is not a text or is empty: nothing was requested.'
    );
  }
  const { removeFromClusters, seenClusters } =
    connectorServerDeleteOptions(options);
  const failure = `Error deleting connector server ${serverName}`;
  const entityId = CONNECTOR_INFO_PROVIDER;
  const read = () => getConfigEntity({ entityId, state });
  const write = (entityData: IdObjectSkeletonInterface) =>
    putConfigEntity({ entityId, entityData, state });

  let before: IdObjectSkeletonInterface;
  let found: boolean;
  try {
    before = await read();
    found = holdsConnectorServer(before, serverName);
  } catch (error) {
    throw new FrodoError(failure, error);
  }
  if (!found) {
    throw new FrodoError(
      `Connector server '${serverName}' is not in the configuration ${entityId}: nothing was written.`,
      null,
      'CONNECTOR_SERVER_NOT_FOUND'
    );
  }
  const listing = clustersListing(before, serverName);
  if (seenClusters) {
    // two clusters that have one name are one name, to this check and to the write
    const seen = new Set(seenClusters);
    if (
      seen.size !== listing.length ||
      !listing.every((name) => seen.has(name))
    ) {
      throw new FrodoError(
        `The server clusters that list connector server '${serverName}' are not the ones that were seen (seen: ${[...seen].join(', ') || 'none'}; now: ${listing.join(', ') || 'none'}): nothing was written.`,
        null,
        'CONNECTOR_SERVER_CONFIG_CHANGED'
      );
    }
  }
  const {
    entity: expected,
    removedFrom,
    emptied,
  } = removeConnectorServerFromEntity(
    before,
    serverName,
    removeFromClusters ?? listing
  );
  try {
    await write(expected);
  } catch (error) {
    throw new FrodoError(failure, error);
  }

  let after: IdObjectSkeletonInterface;
  try {
    after = await read();
  } catch (error) {
    // the configuration was written and cannot be looked at: it stays as it is
    throw new FrodoError(
      `The configuration '${entityId}' was written, but it could not be read again to check it. Connector server '${serverName}' is probably deleted and the server clusters may be changed: check them.`,
      error,
      'CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN'
    );
  }
  const wrong = differingFields(expected, after);
  if (wrong.length === 0) {
    debugMessage({ message: `ConnectorOps.deleteConnectorServer: end`, state });
    return {
      // in the order that the caller gave, when it gave the clusters
      removedFrom: removeFromClusters
        ? [...new Set(removeFromClusters)].filter((name) =>
            removedFrom.includes(name)
          )
        : removedFrom,
      emptied,
    };
  }

  // the write did not leave the configuration as it was sent: put it back
  const changed = `The configuration '${entityId}' changed in more than the connector server and the server clusters that were named: ${describeFields(wrong)}.`;
  let remaining = wrong;
  let problem: string;
  let cause: Error = null;
  try {
    await write(before);
    try {
      remaining = differingFields(before, await read());
      if (remaining.length > 0) {
        problem =
          'the write was accepted, but the configuration still differs from the original';
      }
    } catch (error) {
      problem = 'the write was accepted, but the check read after it failed';
      cause = error;
    }
  } catch (error) {
    problem = 'the write failed';
    cause = error;
  }
  if (problem) {
    throw new FrodoError(
      `${changed} It could NOT be written back as it was before: ${problem}; it differs from the original in ${describeFields(remaining)}. Check the connector servers and the server clusters: connector server '${serverName}' may be gone, and the server clusters may differ.`,
      cause,
      'CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN'
    );
  }
  throw new FrodoError(
    `${changed} It was written back as it was before, and connector server '${serverName}' is not deleted.`,
    null,
    'CONNECTOR_SERVER_CONFIG_RESTORED'
  );
}

// ── The connector definitions as a file set ─────────────────────────────────────────────────────────────────────────
//
// One file for each connector definition, `sync/connectors/<name>.json`. A connector definition is a config entity whose id is
// `provisioner.openicf/<name>`; the entity `provisioner.openicf.connectorinfoprovider` (the connector servers) is not one, and has
// a type of its own. The secrets of a connector are replaced by references to ESVs on a pull (see `SecretReferences.ts`); a push
// writes what the file holds.

/** The folder of the connector definitions in a file set. */
const CONNECTOR_DEFINITIONS_FOLDER = 'sync/connectors';

/** What the id of a connector definition starts with, and one name follows it: `provisioner.openicf/zion`. */
const CONNECTOR_ID_PREFIX = `${CONNECTOR_TYPE}/`;

/**
 * The connector definitions in the registry of the configuration types. The type is a list of config entities, one file for
 * each. The order numbers are the place of the type in the full pull (after the software publishers, before the agents) and in
 * the list of static types that the full static pull and push share (early: a mapping names a connector, so the connectors are
 * pushed before the mappings), in tens. The deployments are the ones that have an IDM. The type is bounded: a tenant has a few
 * connectors.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const connectorDefinitionsConfigType: ConfigTypeDescriptor = {
  key: 'connector-definitions',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 350,
  importOrder: 40,
  volume: 'bounded',
  pull: pullConnectorDefinitionsConfig,
  push: pushConnectorDefinitionsConfig,
  secrets: 'replace',
};

/**
 * What the list functions of the engine need to know about the connector definitions, in one constant for the split, the merge
 * and the push: the folder, what an id looks like, and the type. The names of the files are the engine's default, which keeps a
 * name as it is when it is one name of a file and writes any other with `%XX` for the characters of a path, and shortens one
 * that does not fit.
 */
const CONNECTOR_DEFINITIONS_SELECTION: SelectionRules = {
  noun: 'connector definition',
  nameOf: nameAfterPrefix(CONNECTOR_ID_PREFIX),
  leavesUnreadable: true,
  refusesEveryDuplicate: true,
};

const CONNECTOR_DEFINITIONS_SPEC: ListSpec = {
  folder: CONNECTOR_DEFINITIONS_FOLDER,
  idPrefix: CONNECTOR_ID_PREFIX,
  type: connectorDefinitionsConfigType,
  selection: CONNECTOR_DEFINITIONS_SELECTION,
};

/**
 * The types of finding of a split that mean a connector definition of the tenant is not in the file set: the folder is then not
 * owned, because a consumer that cleans an owned folder would remove the file of that connector.
 */
const MISSING_CONNECTOR_FINDINGS: PullFinding['kind'][] = [
  'refused',
  'collision',
  'unreadable',
];

/**
 * The step of a pull and of a split that replaces the secrets of each connector by references to ESVs, with one namer for all the
 * connectors of the step, so that two of them never share a reference.
 * @returns {AfterOverrides} the step
 */
function replaceConnectorSecrets(): AfterOverrides {
  return replaceSecretsAfterOverrides({
    typeWord: 'connector',
    nameOf: (id) => id.slice(CONNECTOR_ID_PREFIX.length),
    namedMembersBelow: 'configurationProperties',
  });
}

/**
 * The text of the file of each connector definition of a list, as `splitConnectorDefinitionsConfig` writes it, for a type that
 * keeps a connector in a folder of its own (an application, see `pullApplicationsConfig`). The secrets are references to ESVs
 * with the names that the pull of the connector definitions gives (one namer for the list, in the order of the ids), and each
 * reference is a notice. Two connectors whose names differ only in case both get a text: a folder of its own holds each of them.
 * What could not be written is a finding, as for `splitConnectorDefinitionsConfig`. Pure: it reads no tenant and no file. It is
 * not on the facade.
 * @param {unknown[]} connectors what the tenant answered, one entry for each connector definition; they are not changed
 * @returns {{ texts: Map<string, string>; findings: PullFinding[] }} the text of the file of each connector by its `_id`, and the findings
 */
export function splitConnectorFileTexts(connectors: unknown[]): {
  texts: Map<string, string>;
  findings: PullFinding[];
} {
  // the file of a connector is called after its place, so that two names that one file system takes for one do not collide
  const names: string[] = [];
  const { fileSet, findings } = splitList({
    ...CONNECTOR_DEFINITIONS_SPEC,
    nameOf: (name) => String(names.push(name) - 1),
    objects: connectors,
    keepRev: true,
    keepModifiedProperties: false,
    afterOverrides: replaceConnectorSecrets(),
  });
  const texts = new Map(
    fileSet.files.map(({ path, content }) => {
      const place = Number(path.slice(path.lastIndexOf('/') + 1, -5));
      return [`${CONNECTOR_ID_PREFIX}${names[place]}`, content];
    })
  );
  return { texts, findings };
}

/**
 * Split the connector definitions into a file set: one file for each connector, `sync/connectors/<name>.json`. A file keeps
 * `_rev` and leaves out the modified properties. The secrets of each connector are replaced by references to ESVs, and each
 * reference is a `notice` finding of the connector (see `pullConnectorDefinitionsConfig`). Pure: it reads no tenant and no file.
 * What could not be written is a finding and not thrown: an entry that is not an object that holds an id that is a text, an entry
 * whose id does not start with `provisioner.openicf/` (a notice), an id that is not the prefix and one name or holds `${`, and a
 * connector whose file name another one has (the id that sorts first keeps it). The set owns the folder `sync/connectors`, also
 * when there is no connector, unless one of those could not be written: a consumer that cleans an owned folder would remove the
 * file of that connector.
 * @param {unknown[]} connectors what the tenant answered, one entry for each connector definition; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every connector definition
 * @returns {PullResult} the file set, and the findings
 */
export function splitConnectorDefinitionsConfig(
  connectors: unknown[],
  select?: ObjectSelector
): PullResult {
  const { fileSet, findings } = splitList({
    ...CONNECTOR_DEFINITIONS_SPEC,
    objects: connectors,
    keepRev: true,
    keepModifiedProperties: false,
    afterOverrides: replaceConnectorSecrets(),
    select,
  });
  const complete = !findings.some(({ kind }) =>
    MISSING_CONNECTOR_FINDINGS.includes(kind)
  );
  const result = {
    fileSet: complete ? fileSet : { ...fileSet, ownedFolders: [] },
    findings,
  };
  return select === undefined
    ? result
    : narrowedToSelection(
        result,
        select,
        CONNECTOR_DEFINITIONS_SELECTION,
        connectors
      );
}

/**
 * Merge a file set back into the connector definitions. Pure but for what the reader reads: the `.json` files of the folder
 * `sync/connectors` are read, in the order of their paths, and nothing else is listed or read. The id of a connector is the `_id`
 * that its file holds, never the name of the file, and it has to be `provisioner.openicf/` and one name. A file that cannot be
 * used is a result of its own with its path for an id and the error, which never holds the id that the file holds.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths
 * @throws {FrodoError} if the reader cannot list the folder
 */
export async function mergeConnectorDefinitionsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ListRead[]> {
  return mergeList({ ...CONNECTOR_DEFINITIONS_SPEC, reader, state });
}

/**
 * Pull the connector definitions: read them with `readConnectors`, one request, as the tenant has them (no value of the state
 * is put back as a placeholder), and split them. An answer that holds no list is an error and gives no file set: an empty file
 * set would own the folder `sync/connectors`, and a consumer that cleans an owned folder would remove every connector that it
 * holds.
 * @param {ObjectSelector} options.select Optional. The connector definitions to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings: what the tenant answered with that is not in it, and a notice for each reference that was made for a secret
 * @throws {FrodoError} if the connectors cannot be read, or the answer of the tenant holds no list
 */
export async function pullConnectorDefinitionsConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  // `readConnectors` rejects for an answer that holds no list, so a file set that owns the folder and holds nothing is never made
  // from one
  const connectors = await readConnectors({ state });
  return splitConnectorDefinitionsConfig(connectors, selector);
}

/**
 * Push the connector definitions: merge the files of the folder `sync/connectors` and write each connector with
 * `updateConnector`, one update request for each, in the order of the ids; nothing is read first and nothing is deleted. A file
 * that cannot be used, and a connector that the tenant refuses, are the error of their outcome, and the other connectors are
 * pushed. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The connector definitions to push (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file, in the order of the ids: the id of the connector, or the path of the file when it could not be used, and the error
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function pushConnectorDefinitionsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteList({
    ...CONNECTOR_DEFINITIONS_SPEC,
    reader,
    select: selectionOfPush(options),
    state,
    write: async (connector, id) => {
      try {
        return await updateConnector({
          connectorId: id.slice(CONNECTOR_ID_PREFIX.length),
          connectorData: connector as ConnectorSkeleton,
          state,
        });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the connector with
        // its secrets: the outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
  });
}
