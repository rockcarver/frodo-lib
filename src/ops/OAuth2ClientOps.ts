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
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import {
  readValidAttributesToRepair,
  repairKeepsAMemberOfASection,
} from '../utils/InvalidAttributeUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  itemsOfPage,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { readOAuth2Provider } from './OAuth2ProviderOps';
import { ExportMetaData, type ResultCallback } from './OpsTypes';
import { readScript, updateScript } from './ScriptOps';

export type OAuth2Client = {
  /**
   * Create an empty OAuth2 client export template
   * @returns {OAuth2ClientExportInterface} an empty OAuth2 client export template
   */
  createOAuth2ClientExportTemplate(): OAuth2ClientExportInterface;
  /**
   * Read all OAuth2 clients. A realm that the deployment does not offer OAuth2 clients in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without clients: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of clients, and a list that says it is cut, fail as well.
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
   * Update or create OAuth2 client. When the server refuses the client with "Invalid attribute specified." and names the attributes it accepts, the other attributes are left out of the sections of the client object that was passed in, and it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is left out, nothing is sent a second time, and the error of the first request is the cause of the error that is thrown. The same holds for a list that names none of the attributes of the sections of the client (except `_id`, `_type` and `_rev`): the client would be sent with empty sections. A client is never sent again without a `userpassword` that it holds: when the server does not list that attribute, the write fails.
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
};

export default (state: State): OAuth2Client => {
  return {
    createOAuth2ClientExportTemplate(): OAuth2ClientExportInterface {
      return createOAuth2ClientExportTemplate({ state });
    },
    async readOAuth2Clients(): Promise<OAuth2ClientSkeleton[]> {
      return readOAuth2Clients({ state });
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
