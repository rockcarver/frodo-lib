import {
  createProvider as _createProvider,
  deleteProvider as _deleteProvider,
  getProvider as _getProviderByLocationAndId,
  getProviderMetadata as _getProviderMetadata,
  getProviderMetadataUrl as _getProviderMetadataUrl,
  getProviderStubs as _getProviderStubs,
  queryProviderStubs as _queryProviderStubs,
  updateProvider as _updateProvider,
  type Saml2ProiderLocation,
  type Saml2ProviderSkeleton,
  type Saml2ProviderStub,
} from '../api/Saml2Api';
import { getScript, type ScriptSkeleton } from '../api/ScriptApi';
import { State } from '../shared/State';
import { decodeBase64Url, encode, encodeBase64Url } from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  convertBase64UrlTextToArray,
  convertTextArrayToBase64,
  convertTextArrayToBase64Url,
  findFailedRequest,
  getMetadata,
} from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { get } from '../utils/JsonUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { FrodoError, getFailedResponse } from './FrodoError';
import { keepExactMatches } from './internal/ExactMatch';
import { ownMemberOf } from './internal/FileSetEngine';
import {
  itemsOfPage,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { isObject } from './internal/SecretReferences';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';
import { updateScript } from './ScriptOps';

export type Saml2 = {
  /**
   * Read all SAML2 entity provider stubs. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE: it does not answer an empty list. An answer that is not a list of providers, and a list that says it is cut, fail as well.
   * @returns {Promise<Saml2ProviderStub[]>} a promise that resolves to an array of saml2 entity stubs
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers (the answer of the platform is the cause), and without a code if the request fails, the answer is not a list of providers, or the list was cut.
   */
  readSaml2ProviderStubs(): Promise<Saml2ProviderStub[]>;
  /**
   * Read the stub of an entity provider. Only a provider whose entity id is the given entity id is returned.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderStub>} Promise resolving to a Saml2ExportInterface object.
   * @throws {FrodoError} If no provider has the entity id, or more than one has.
   */
  readSaml2ProviderStub(entityId: string): Promise<Saml2ProviderStub>;
  /**
   * Export a single entity provider. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
   */
  readSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton>;
  /**
   * Create a SAML2 entity provider
   * @param {Saml2ProiderLocation} location 'hosted' or 'remote'
   * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
   * @param {string} metaData Base64-encoded metadata XML. Only required for remote providers
   * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
   */
  createSaml2Provider(
    location: Saml2ProiderLocation,
    providerData: Saml2ProviderSkeleton,
    metaData: string
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Update SAML2 entity provider
   * @param {Saml2ProiderLocation} location Entity provider location (hosted or remote)
   * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
   * @param {string} entityId SAML2 entity id
   * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
   */
  updateSaml2Provider(
    location: Saml2ProiderLocation,
    providerData: Saml2ProviderSkeleton,
    entityId?: string
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Delete an entity provider. Only a provider whose entity id is the given entity id is deleted. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
   * @throws {FrodoError} If no provider has the entity id, or more than one has: nothing is deleted then. The entity id is a URL and is not checked. A provider that the tenant lists with an id that leaves the route of the request is not deleted: no delete request is sent for it.
   */
  deleteSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton>;
  /**
   * Delete all entity providers. Every provider is tried: a provider that cannot be deleted does not stop the others. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @returns {Promise<Saml2ProviderSkeleton[]>} Promise resolving to an array of Saml2ProviderSkeleton objects.
   * @throws {FrodoError} If the providers cannot be read (with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers), or if any provider cannot be deleted. The error carries one nested error per failed provider, naming it. A provider that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteSaml2Providers(): Promise<Saml2ProviderSkeleton[]>;
  /**
   * Get a SAML2 entity provider's metadata URL by entity id
   * @param {string} entityId SAML2 entity id
   * @returns {string} the URL to get the metadata from
   */
  getSaml2ProviderMetadataUrl(entityId: string): string;
  /**
   * Get a SAML2 entity provider's metadata by entity id
   * @param {string} entityId SAML2 entity id
   * @returns {Promise<object>} a promise that resolves to an object containing a SAML2 metadata
   */
  getSaml2ProviderMetadata(entityId: string): Promise<any>;
  /**
   * Export a single entity provider. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @param {Saml2EntitiesExportOptions} options export options
   * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
   */
  exportSaml2Provider(
    entityId: string,
    options?: Saml2EntitiesExportOptions
  ): Promise<Saml2ExportInterface>;
  /**
   * Export all entity providers. The response can be saved to file as is. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the result holds none, and nothing is reported.
   * @param {Saml2EntitiesExportOptions} options export options
   * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to list the providers always throws.
   * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
   */
  exportSaml2Providers(
    options?: Saml2EntitiesExportOptions,
    resultCallback?: ResultCallback<Saml2ProviderSkeleton>
  ): Promise<Saml2ExportInterface>;
  /**
   * Import a SAML entity provider
   * @param {string} entityId Provider entity id
   * @param {Saml2ExportInterface} importData Import data
   * @param {Saml2EntitiesImportOptions} options import options
   * @returns {Promise<Saml2ProviderSkeleton>} a promise resolving to a provider object
   */
  importSaml2Provider(
    entityId: string,
    importData: Saml2ExportInterface,
    options?: Saml2EntitiesImportOptions
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Import SAML entity providers
   * @param {Saml2ExportInterface} importData Import data
   * @param {Saml2EntitiesImportOptions} options import options
   * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be imported are returned. Without it, the failures are collected and thrown as one error after every provider was tried.
   * @returns {Promise<Saml2ProviderSkeleton[]>} a promise resolving to an array of provider objects
   */
  importSaml2Providers(
    importData: Saml2ExportInterface,
    options?: Saml2EntitiesImportOptions,
    resultCallback?: ResultCallback<Saml2ProviderSkeleton>
  ): Promise<Saml2ProviderSkeleton[]>;
};

export default (state: State): Saml2 => {
  return {
    async readSaml2ProviderStubs(): Promise<Saml2ProviderStub[]> {
      return readSaml2ProviderStubs({ state });
    },
    async readSaml2ProviderStub(entityId: string): Promise<Saml2ProviderStub> {
      return readSaml2ProviderStub({ entityId, state });
    },
    async readSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton> {
      return readSaml2Provider({ entityId, state });
    },
    async createSaml2Provider(
      location: Saml2ProiderLocation,
      providerData: Saml2ProviderSkeleton,
      metaData: string
    ): Promise<Saml2ProviderSkeleton> {
      return createSaml2Provider({ location, providerData, metaData, state });
    },
    async updateSaml2Provider(
      location: Saml2ProiderLocation,
      providerData: Saml2ProviderSkeleton,
      entityId?: string
    ): Promise<Saml2ProviderSkeleton> {
      return updateSaml2Provider({ location, providerData, entityId, state });
    },
    async deleteSaml2Provider(
      entityId: string
    ): Promise<Saml2ProviderSkeleton> {
      return deleteSaml2Provider({ entityId, state });
    },
    async deleteSaml2Providers(): Promise<Saml2ProviderSkeleton[]> {
      return deleteSaml2Providers({ state });
    },
    getSaml2ProviderMetadataUrl(entityId: string): string {
      return getSaml2ProviderMetadataUrl({ entityId, state });
    },
    async getSaml2ProviderMetadata(entityId: string) {
      return getSaml2ProviderMetadata({ entityId, state });
    },
    async exportSaml2Provider(
      entityId: string,
      options: Saml2EntitiesExportOptions = { deps: true }
    ): Promise<Saml2ExportInterface> {
      return exportSaml2Provider({ entityId, options, state });
    },
    async exportSaml2Providers(
      options: Saml2EntitiesExportOptions = { deps: true },
      resultCallback?: ResultCallback<Saml2ProviderSkeleton>
    ): Promise<Saml2ExportInterface> {
      return exportSaml2Providers({ options, resultCallback, state });
    },
    async importSaml2Provider(
      entityId: string,
      importData: Saml2ExportInterface,
      options: Saml2EntitiesImportOptions = { deps: true }
    ): Promise<Saml2ProviderSkeleton> {
      return importSaml2Provider({ entityId, importData, options, state });
    },
    async importSaml2Providers(
      importData: Saml2ExportInterface,
      options: Saml2EntitiesImportOptions = { deps: true },
      resultCallback?: ResultCallback<Saml2ProviderSkeleton>
    ): Promise<Saml2ProviderSkeleton[]> {
      return importSaml2Providers({
        importData,
        options,
        resultCallback,
        state,
      });
    },
  };
};

export interface Saml2EntitiesImportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface Saml2EntitiesExportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface Saml2ExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  saml: {
    hosted: Record<string, Saml2ProviderSkeleton>;
    remote: Record<string, Saml2ProviderSkeleton>;
    metadata: Record<string, string[]>;
  };
}

// use a function vs a template variable to avoid problems in loops
export function createSaml2ExportTemplate({
  state,
}: {
  state: State;
}): Saml2ExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    saml: {
      hosted: {},
      remote: {},
      metadata: {},
    },
  } as Saml2ExportInterface;
}

/**
 * Get SAML2 entity provider stubs. A realm that the deployment does not offer SAML2 providers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list: a caller that wants to go on without the providers (an export) says so. An empty page is believed: the realm holds none.
 * @returns {Promise<Saml2ProviderStub[]>} a promise that resolves to an array of saml2 entity stubs
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers; without a code if the request fails, if the answer is not a page of providers, or if the page says that it is cut
 */
export async function readSaml2ProviderStubs({
  state,
}: {
  state: State;
}): Promise<Saml2ProviderStub[]> {
  try {
    return itemsOfPage<Saml2ProviderStub>(
      await _getProviderStubs({ state }),
      'saml2 entity providers'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider stubs`,
      error
    );
  }
}

/**
 * The entity id that an entry of the list of providers holds itself. One that only the prototype chain holds is none: the ids of
 * the providers of a realm decide which members a circle of trust may have.
 * @param {unknown} stub one entry of the list
 * @returns {string} the entity id
 * @throws {FrodoError} if the entry holds no entity id of its own that is a text
 */
function entityIdOfStub(stub: unknown): string {
  const entityId = isObject(stub) ? ownMemberOf(stub, 'entityId') : undefined;
  if (typeof entityId !== 'string') {
    throw new FrodoError(
      'The list of providers holds an entry without an entity id of its own'
    );
  }
  return entityId;
}

/**
 * Get all SAML2 entity ids. A realm that the deployment does not offer SAML2 providers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list: a list of entity ids that is empty because the realm refuses is not the list of the realm.
 * @returns {Promise<string[]>} a promise that resolves to an array of saml2 entity ids
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers; without a code if the request fails, if the answer is not a page of providers, if the page says that it is cut, or if an entry of the list holds no entity id of its own
 */
export async function readSaml2EntityIds({
  state,
}: {
  state: State;
}): Promise<string[]> {
  try {
    return itemsOfPage<Saml2ProviderStub>(
      await _getProviderStubs({ state }),
      'saml2 entity providers'
    ).map(entityIdOfStub);
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 entity ids`,
      error
    );
  }
}

/**
 * Get a SAML2 entity provider's metadata URL by entity id
 * @param {string} entityId SAML2 entity id
 * @returns {string} the URL to get the metadata from
 */
export function getSaml2ProviderMetadataUrl({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): string {
  try {
    return _getProviderMetadataUrl({ entityId, state });
  } catch (error) {
    throw new FrodoError(
      `Error getting metadata URL for ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Get a SAML2 entity provider's metadata by entity id
 * @param {string} entityId SAML2 entity id
 * @returns {Promise<object>} a promise that resolves to an object containing a SAML2 metadata
 */
export async function getSaml2ProviderMetadata({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}) {
  try {
    return await _getProviderMetadata({ entityId, state });
  } catch (error) {
    throw new FrodoError(
      `Error getting metadata for saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Get the scripts a SAML entity provider refers to: the attribute mapper
 * script and the IdP adapter script of an identity provider, and the SP
 * adapter script of a service provider. `[Empty]` is not a reference.
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @returns {{ field: string; label: string; scriptId: string }[]} the script id, the dotted path of the field that refers to it and a label for messages
 */
export function getSaml2ProviderScriptReferences(
  providerData: Saml2ProviderSkeleton
): { field: string; label: string; scriptId: string }[] {
  const fields: { path: string[]; label: string }[] = [
    {
      path: [
        'identityProvider',
        'assertionProcessing',
        'attributeMapper',
        'attributeMapperScript',
      ],
      label: 'attribute mapper script',
    },
    {
      path: ['identityProvider', 'advanced', 'idpAdapter', 'idpAdapterScript'],
      label: 'idp adapter script',
    },
    {
      path: [
        'serviceProvider',
        'assertionProcessing',
        'adapter',
        'spAdapterScript',
      ],
      label: 'sp adapter script',
    },
  ];
  const references: { field: string; label: string; scriptId: string }[] = [];
  for (const { path, label } of fields) {
    const scriptId = get(providerData, path);
    if (scriptId && scriptId !== '[Empty]') {
      references.push({ field: path.join('.'), label, scriptId });
    }
  }
  return references;
}

/**
 * Include dependencies in the export file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to add dependencies to
 */
async function exportDependencies({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  const errors: Error[] = [];
  for (const { label, scriptId } of getSaml2ProviderScriptReferences(
    providerData
  )) {
    try {
      const scriptData = await getScript({
        scriptId,
        state,
      });
      scriptData.script = convertBase64TextToArray(scriptData.script as string);
      fileData.script[scriptId] = scriptData;
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} ${label}`,
          error
        )
      );
    }
  }

  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 dependencies`,
      errors
    );
  }

  // const metaDataResponse = await getSaml2ProviderMetadata({
  //   entityId: providerData.entityId,
  //   state,
  // });
  // if (!metaDataResponse) {
  //   throw new Error(
  //     `Unable to obtain metadata from ${getSaml2ProviderMetadataUrl({
  //       entityId: providerData.entityId,
  //       state,
  //     })}`
  //   );
  // }
  // fileData.saml.metadata[providerData._id] = convertBase64UrlTextToArray(
  //   encodeBase64Url(metaDataResponse)
  // );
}

/**
 * A start tag or an empty-element tag of a `Signature` element, with any
 * namespace prefix or none. White space is space, tab, carriage return and
 * line feed; a prefix is every character up to the colon except white space
 * and `<`, `>`, `:`, `/`, `=`, `"` and `'` (so `é:Signature` counts too).
 */
const SIGNATURE_ELEMENT = /<(?:[^ \t\r\n<>:/="']+:)?Signature[ \t\r\n>/]/;

/** where a line starts or ends: in markup or text, in a CDATA section, in a comment */
const OUTSIDE = 0;
const IN_CDATA = 1;
const IN_COMMENT = 2;

const CDATA_START = '<![CDATA[';
const CDATA_END = ']]>';
const COMMENT_START = '<!--';
const COMMENT_END = '-->';

/**
 * White space for the rule: space, tab and carriage return. This is the only
 * definition of white space in the rule: a no-break space, a form feed, a byte
 * order mark or any other Unicode space is a character like any other.
 * @param {number} c a character code
 * @returns {boolean} true for a space, a tab or a carriage return
 */
function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0d;
}

/**
 * A line that holds nothing but spaces and tabs (and the carriage return of a
 * `\r\n` line ending), or nothing at all.
 * @param {string} line one line of text, without its `\n`
 * @returns {boolean} true if the line is blank
 */
function isBlankLine(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (!isSpace(line.charCodeAt(i))) return false;
  }
  return true;
}

/**
 * Does a line that is not blank end with `>`, not counting the spaces, tabs
 * and carriage return at its end?
 * @param {string} line one line of text that is not blank
 * @returns {boolean} true if the last character that is not a space is `>`
 */
function endsWithTagClose(line: string): boolean {
  let i = line.length - 1;
  while (i >= 0 && isSpace(line.charCodeAt(i))) i--;
  return i >= 0 && line.charCodeAt(i) === 0x3e;
}

/**
 * Does a line start with `<`, not counting the spaces and tabs at its start?
 * @param {string} line one line of text
 * @returns {boolean} true if the first character that is not a space is `<`
 */
function startsWithTagOpen(line: string): boolean {
  let i = 0;
  while (i < line.length && isSpace(line.charCodeAt(i))) i++;
  return i < line.length && line.charCodeAt(i) === 0x3c;
}

/**
 * Follow the CDATA sections and comments through one line.
 * @param {string} line one line of text
 * @param {number} start where the line starts: OUTSIDE, IN_CDATA or IN_COMMENT
 * @returns {number} where the line ends: OUTSIDE, IN_CDATA or IN_COMMENT
 */
function regionAfterLine(line: string, start: number): number {
  let region = start;
  let pos = 0;
  // the next start of a CDATA section and of a comment at or after pos:
  // -2 not looked up yet, -1 there is none in the rest of the line
  let cdata = -2;
  let comment = -2;
  for (;;) {
    if (region === OUTSIDE) {
      if (cdata !== -1 && cdata < pos) cdata = line.indexOf(CDATA_START, pos);
      if (comment !== -1 && comment < pos) {
        comment = line.indexOf(COMMENT_START, pos);
      }
      if (cdata === -1 && comment === -1) return region;
      if (comment === -1 || (cdata !== -1 && cdata < comment)) {
        region = IN_CDATA;
        pos = cdata + CDATA_START.length;
      } else {
        region = IN_COMMENT;
        pos = comment + COMMENT_START.length;
      }
    } else {
      const end = line.indexOf(
        region === IN_CDATA ? CDATA_END : COMMENT_END,
        pos
      );
      if (end === -1) return region;
      pos = end + (region === IN_CDATA ? CDATA_END : COMMENT_END).length;
      region = OUTSIDE;
    }
  }
}

/**
 * Remove the whitespace-only lines that sit between two lines of markup.
 *
 * The server puts such lines into the metadata of a remote provider (inside
 * `ds:KeyInfo` and `EncryptionMethod`) and adds one more every time the
 * provider is saved. A blank line (empty, or only spaces, tabs and a carriage
 * return) is removed when the nearest line before it that is not blank ends
 * with `>` and the nearest line after it that is not blank starts with `<`;
 * spaces, tabs and a carriage return at the end of the first and at the start
 * of the second line do not count. A run of blank lines between two such
 * lines is removed as a whole. Any other character, a no-break space or a form
 * feed for example, makes a line not blank and is not skipped at the ends of
 * the lines either.
 *
 * Everything else stays as it is: blank lines at the start or the end of the
 * document, the line endings, every line that is not blank and the text of
 * every element that has text (certificates included). A blank line inside a
 * CDATA section or a comment is text and stays; both are followed from line to
 * line.
 * A document that contains a `Signature` element (with any prefix) is returned
 * unchanged, because white space inside signed XML is part of what the
 * signature covers, and so is a document that contains `xml:space`, which asks
 * for white space to be kept.
 *
 * The rule treats a blank line as indentation between markup lines everywhere,
 * except inside CDATA sections and comments and in documents with `xml:space`
 * or a `Signature` element. It reads lines, not a parsed document, so it can
 * take a blank line that is not indentation for one: wherever a line ends with
 * `>` and a later line starts with `<` without either being markup. Examples:
 * a line of text that ends with `>` (such as `a > b >`); a processing
 * instruction, or the entity value of a DOCTYPE, that goes over several lines;
 * an element whose only content is blank lines (`<a>`, a blank line, `</a>`),
 * which keeps one line break. Metadata from the server has none of them.
 * @param {string} xml the metadata XML as the server returned it
 * @returns {string} the metadata XML without the blank lines between markup lines
 */
export function removeBlankMarkupLines(xml: string): string {
  if (typeof xml !== 'string' || xml.indexOf('>') === -1) return xml;
  if (xml.indexOf('xml:space') !== -1 || SIGNATURE_ELEMENT.test(xml)) {
    return xml;
  }
  const lines = xml.split('\n');
  const kept: string[] = [];
  // does the nearest line before that is not blank end with '>'? (false
  // while there is none)
  let previousEndsMarkup = false;
  // where the last line that is not blank ends: a blank line does not change it
  let region = OUTSIDE;
  let i = 0;
  while (i < lines.length) {
    if (!isBlankLine(lines[i])) {
      previousEndsMarkup = endsWithTagClose(lines[i]);
      region = regionAfterLine(lines[i], region);
      kept.push(lines[i]);
      i++;
      continue;
    }
    // the whole run of blank lines [i, end)
    let end = i + 1;
    while (end < lines.length && isBlankLine(lines[end])) end++;
    const nextStartsMarkup =
      end < lines.length && startsWithTagOpen(lines[end]);
    if (!(region === OUTSIDE && previousEndsMarkup && nextStartsMarkup)) {
      for (let k = i; k < end; k++) kept.push(lines[k]);
    }
    i = end;
  }
  return kept.join('\n');
}

/**
 * Include metadata in the export file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to add metadata to
 */
async function exportMetadata({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  const metaDataResponse = await getSaml2ProviderMetadata({
    entityId: providerData.entityId,
    state,
  });
  if (!metaDataResponse) {
    throw new FrodoError(
      `Unable to obtain metadata from ${getSaml2ProviderMetadataUrl({
        entityId: providerData.entityId,
        state,
      })}`
    );
  }
  // the server puts whitespace-only lines between markup lines of a remote
  // provider and adds one with every save; the export does not carry them
  fileData.saml.metadata[providerData._id] = convertBase64UrlTextToArray(
    encodeBase64Url(removeBlankMarkupLines(metaDataResponse))
  );
}

/**
 *
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderStub>} Promise resolving to a Saml2ExportInterface object.
 */
export async function readSaml2ProviderStub({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderStub> {
  try {
    debugMessage({
      message: `Saml2Ops.getSaml2ProviderStub: start [entityId=${entityId}]`,
      state,
    });
    const found = await _queryProviderStubs({
      filter: `entityId eq '${escapeFilterValue(entityId, "'")}'`,
      state,
    });
    // the entity id goes into the filter of the lookup, which can answer more than the provider that was named
    const stubs = keepExactMatches(
      found.result ?? [],
      entityId,
      (stub) => stub.entityId
    );
    switch (stubs.length) {
      case 0:
        throw new FrodoError(
          `No ${getCurrentRealmName(state) + ' realm'} provider with entity id '${entityId}' found`
        );
      case 1: {
        debugMessage({
          message: `Saml2Ops.getSaml2ProviderStub: end [entityId=${entityId}]`,
          state,
        });
        return stubs[0];
      }
      default:
        throw new FrodoError(
          `Multiple ${getCurrentRealmName(state) + ' realm'} providers with entity id '${entityId}' found`
        );
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider stub ${entityId}`,
      error
    );
  }
}

/**
 * Export a single entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
 */
export async function readSaml2Provider({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    debugMessage({
      message: `Saml2Ops.getSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const entityId64 = stub._id;
    const providerData = await _getProviderByLocationAndId({
      location,
      entityId64,
      state,
    });
    debugMessage({
      message: `Saml2Ops.getSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return providerData;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Create a SAML2 entity provider
 * @param {Saml2ProiderLocation} location 'hosted' or 'remote'
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @param {string} metaData Base64-encoded metadata XML. Only required for remote providers
 * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
 */
export async function createSaml2Provider({
  location,
  providerData,
  metaData,
  state,
}: {
  location: Saml2ProiderLocation;
  providerData: Saml2ProviderSkeleton;
  metaData?: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    return await _createProvider({ location, providerData, metaData, state });
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
      error
    );
  }
}

/**
 * Update SAML2 entity provider
 * @param {Saml2ProiderLocation} location Entity provider location (hosted or remote)
 * @param {string} entityId SAML2 entity id
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
 */
export async function updateSaml2Provider({
  location,
  entityId = undefined,
  providerData,
  state,
}: {
  location: Saml2ProiderLocation;
  entityId?: string;
  providerData: Saml2ProviderSkeleton;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    return await _updateProvider({ location, entityId, providerData, state });
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
      error
    );
  }
}

/**
 * Delete an entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
 */
export async function deleteSaml2Provider({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    debugMessage({
      message: `Saml2Ops.deleteSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const id = stub._id;
    const providerData = await _deleteProvider({
      location,
      entityId64: id,
      state,
    });
    debugMessage({
      message: `Saml2Ops.deleteSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return providerData;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Delete all entity providers. Every provider is tried: a provider that cannot be deleted does not stop the others. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @returns {Promise<Saml2ProviderSkeleton[]>} Promise resolving to an array of Saml2ProviderSkeleton objects.
 * @throws {FrodoError} If the providers cannot be read (with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers), or if any provider cannot be deleted. The error carries one nested error per failed provider, naming it.
 */
export async function deleteSaml2Providers({
  state,
}: {
  state: State;
}): Promise<Saml2ProviderSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({ message: `Saml2Ops.deleteSaml2Providers: start`, state });
    const providers: Saml2ProviderSkeleton[] = [];
    const stubs = await readSaml2ProviderStubs({ state });
    for (const stub of stubs) {
      try {
        const provider = await _deleteProvider({
          location: stub.location,
          entityId64: stub._id,
          state,
        });
        providers.push(provider);
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${stub.entityId}`,
            error
          )
        );
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
    debugMessage({
      message: `Saml2Ops.deleteSaml2Providers: end [deleted ${providers.length} providers]`,
      state,
    });
    return providers;
  } catch (error) {
    // just re-throw the failures collected above
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
}

/**
 * Export a single entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
 */
export async function exportSaml2Provider({
  entityId,
  options = { deps: true },
  state,
}: {
  entityId: string;
  options?: Saml2EntitiesExportOptions;
  state: State;
}): Promise<Saml2ExportInterface> {
  try {
    debugMessage({
      message: `Saml2Ops.exportSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const exportData = createSaml2ExportTemplate({ state });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const id = stub._id;
    const providerData = await _getProviderByLocationAndId({
      location,
      entityId64: id,
      state,
    });
    exportData.saml[stub.location][providerData._id] = providerData;
    await exportMetadata({ providerData, fileData: exportData, state });
    if (options.deps) {
      await exportDependencies({ providerData, fileData: exportData, state });
    }
    debugMessage({
      message: `Saml2Ops.exportSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Export all entity providers. The response can be saved to file as is.
 * Every provider is tried: a provider that cannot be exported does not stop the others. Providers that are not available in PingOne Advanced Identity Cloud are skipped, and so is the list of providers of a realm that does not offer them: the export holds none.
 * @param {Saml2EntitiesExportOptions} options export options
 * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to list the providers always throws.
 * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
 */
export async function exportSaml2Providers({
  options = { deps: true },
  resultCallback = void 0,
  state,
}: {
  options?: Saml2EntitiesExportOptions;
  resultCallback?: ResultCallback<Saml2ProviderSkeleton>;
  state: State;
}): Promise<Saml2ExportInterface> {
  let indicatorId: string;
  const errors: Error[] = [];
  try {
    const fileData = createSaml2ExportTemplate({ state });
    // a realm that does not offer SAML2 providers has none to export
    const stubs = await skipWhenNotAvailable({
      run: () => readSaml2ProviderStubs({ state }),
      fallback: [] as Saml2ProviderStub[],
      caller: 'Saml2Ops.exportSaml2Providers',
      what: 'reading the saml2 providers',
      state,
    });
    indicatorId = createProgressIndicator({
      total: stubs.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} SAML2 providers...`,
      state,
    });
    for (const stub of stubs) {
      let exported: Saml2ProviderSkeleton;
      let failure: FrodoError;
      try {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting ${getCurrentRealmName(state) + ' realm'} SAML2 provider ${stub._id}`,
          state,
        });
        const providerData = await _getProviderByLocationAndId({
          location: stub.location,
          entityId64: stub._id,
          state,
        });
        // the metadata and the dependencies of a provider are collected apart
        // and added to the export only when the provider is complete
        const providerExport = {
          script: {},
          saml: { hosted: {}, remote: {}, metadata: {} },
        } as Saml2ExportInterface;
        await exportMetadata({ providerData, fileData: providerExport, state });
        let dependencyError: Error;
        if (options.deps) {
          try {
            await exportDependencies({
              providerData,
              fileData: providerExport,
              state,
            });
          } catch (error) {
            dependencyError = error;
          }
        }
        if (dependencyError) {
          if (resultCallback) {
            // the provider fails, the error below names it
            throw dependencyError;
          }
          errors.push(dependencyError);
        } else {
          Object.assign(fileData.script, providerExport.script);
          Object.assign(fileData.saml.metadata, providerExport.saml.metadata);
          fileData.saml[stub.location][providerData._id] = providerData;
          exported = providerData;
        }
      } catch (error) {
        const failed = getFailedResponse(error);
        if (
          // operation is not available in PingOne Advanced Identity Cloud
          failed?.status === 403 &&
          failed?.data?.message ===
            'This operation is not available in PingOne Advanced Identity Cloud.'
        ) {
          const request = findFailedRequest(error);
          debugMessage({
            message: `Saml2Ops.exportSaml2Providers: skipped provider ${stub._id}, this operation is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
            state,
          });
        } else {
          failure = new FrodoError(
            `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${stub._id}`,
            error
          );
        }
      }
      if (failure) {
        if (resultCallback) {
          resultCallback(failure, undefined);
        } else {
          errors.push(failure);
        }
      } else if (exported && resultCallback) {
        resultCallback(undefined, exported);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${stubs.length} ${getCurrentRealmName(state) + ' realm'} SAML2 providers.`,
      state,
    });
    return fileData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      status: 'fail',
      state,
    });
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
}

/**
 * Include dependencies from the import file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to read dependencies from
 */
export async function importDependencies({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  debugMessage({ message: `Saml2Ops.importDependencies: start`, state });
  const errors: Error[] = [];
  const attrMapperScriptId = get(providerData, [
    'identityProvider',
    'assertionProcessing',
    'attributeMapper',
    'attributeMapperScript',
  ]);
  if (attrMapperScriptId && attrMapperScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: attributeMapperScript=${attrMapperScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', attrMapperScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: attrMapperScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  const idpAdapterScriptId = get(providerData, [
    'identityProvider',
    'advanced',
    'idpAdapter',
    'idpAdapterScript',
  ]);
  if (idpAdapterScriptId && idpAdapterScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: idpAdapterScript=${idpAdapterScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', idpAdapterScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: idpAdapterScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  const spAdapterScriptId = get(providerData, [
    'serviceProvider',
    'assertionProcessing',
    'adapter',
    'spAdapterScript',
  ]);
  if (spAdapterScriptId && spAdapterScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: spAdapterScriptId=${spAdapterScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', spAdapterScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: spAdapterScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 dependencies`,
      errors
    );
  }
  debugMessage({ message: `Saml2Ops.importDependencies: end`, state });
}

/**
 * Find provider in import file and return its location
 * @param {string} entityId64 Base64-encoded provider entity id
 * @param {Saml2ExportInterface} data Import file json data
 * @returns {string} 'hosted' or 'remote' if found, undefined otherwise
 */
function getLocation(
  entityId64: string,
  data: Saml2ExportInterface
): Saml2ProiderLocation {
  if (data.saml.hosted[entityId64]) {
    return 'hosted';
  }
  if (data.saml.remote[entityId64]) {
    return 'remote';
  }
  return undefined;
}

/**
 * Import a SAML entity provider
 * @param {string} entityId Provider entity id
 * @param {Saml2ExportInterface} importData Import data
 * @param {Saml2ProviderImportOptions} options import options
 * @returns {Promise<Saml2ProviderSkeleton>} a promise resolving to a provider object
 */
export async function importSaml2Provider({
  entityId,
  importData,
  options = { deps: true },
  state,
}: {
  entityId: string;
  importData: Saml2ExportInterface;
  options?: Saml2EntitiesImportOptions;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  debugMessage({ message: `Saml2Ops.importSaml2Provider: start`, state });
  let response;
  try {
    const entityId64 = encode(entityId, false);
    const location = getLocation(entityId64, importData);
    debugMessage({
      message: `Saml2Ops.importSaml2Provider: entityId=${entityId}, entityId64=${entityId64}, location=${location}`,
      state,
    });
    if (location) {
      const providerData = importData.saml[location][entityId64];
      if (options.deps) {
        await importDependencies({ providerData, fileData: importData, state });
      }
      let metaData = null;
      if (location === 'remote') {
        metaData = convertTextArrayToBase64Url(
          importData.saml.metadata[entityId64]
        );
      }
      try {
        response = await _createProvider({
          location,
          providerData,
          metaData,
          state,
        });
        // remote entity providers are created from standard metadata only, so
        // the remainder of their configuration must be applied with a
        // subsequent update
        if (location === 'remote') {
          const updateResponse = await _updateProvider({
            location,
            providerData,
            state,
          });
          response = { ...response, ...updateResponse };
        }
      } catch (createProviderErr) {
        try {
          response = await _updateProvider({ location, providerData, state });
        } catch (updateProviderErr) {
          throw new FrodoError(
            `Error creating or updating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
            [createProviderErr, updateProviderErr]
          );
        }
      }
    } else {
      throw new FrodoError(
        `Saml2 provider ${entityId} not found in import data!`
      );
    }
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
  debugMessage({ message: `Saml2Ops.importSaml2Provider: end`, state });
  return response;
}

/**
 * Import SAML entity providers
 * Every provider is tried: a provider that cannot be imported does not stop the others.
 * @param {Saml2ExportInterface} importData Import data
 * @param {Saml2ProviderImportOptions} options import options
 * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it, with the reasons nested) and a failed provider does not throw: the providers that could be imported are returned. A provider whose dependencies could not be imported is a failed provider, although the provider itself may have been written. Without a callback, the failures are collected and thrown as one error after every provider was tried.
 * @returns {Promise<Saml2ProviderSkeleton[]>} a promise resolving to an array of provider objects
 */
export async function importSaml2Providers({
  importData,
  options = { deps: true },
  resultCallback = void 0,
  state,
}: {
  importData: Saml2ExportInterface;
  options?: Saml2EntitiesImportOptions;
  resultCallback?: ResultCallback<Saml2ProviderSkeleton>;
  state: State;
}): Promise<Saml2ProviderSkeleton[]> {
  debugMessage({ message: `Saml2Ops.importSaml2Providers: start`, state });
  const response: Saml2ProviderSkeleton[] = [];
  const errors = [];
  try {
    // find providers in hosted and in remote and map locations
    const hostedIds = Object.keys(importData.saml.hosted);
    const remoteIds = Object.keys(importData.saml.remote);
    const providerIds = hostedIds.concat(remoteIds);
    for (const entityId64 of providerIds) {
      const entityId = decodeBase64Url(entityId64);
      debugMessage({
        message: `Saml2Ops.importSaml2Providers: entityId=${entityId}`,
        state,
      });
      const location: Saml2ProiderLocation = hostedIds.includes(entityId64)
        ? 'hosted'
        : 'remote';
      const providerData = importData.saml[location][entityId64];
      // what went wrong with this provider
      const failures: Error[] = [];
      // report the outcome of this provider: to the result callback, or
      // collect the failures as one error each
      const report = (imported?: Saml2ProviderSkeleton) => {
        if (failures.length === 0) {
          response.push(imported);
          if (resultCallback) resultCallback(undefined, imported);
        } else if (resultCallback) {
          resultCallback(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
              failures
            ),
            undefined
          );
        } else {
          errors.push(...failures);
        }
      };
      if (options.deps) {
        try {
          await importDependencies({
            providerData,
            fileData: importData,
            state,
          });
        } catch (error) {
          failures.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId} dependencies`,
              error
            )
          );
        }
      }
      let metaData = null;
      if (location === 'remote') {
        try {
          metaData = convertTextArrayToBase64Url(
            importData.saml.metadata[entityId64]
          );
        } catch (error) {
          if (!resultCallback) throw error;
          failures.push(
            new FrodoError(
              `Error reading the metadata of ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId} from the import data`,
              error
            )
          );
          report();
          continue;
        }
      }
      let imported: Saml2ProviderSkeleton;
      try {
        const createResponse = await _createProvider({
          location,
          providerData,
          metaData,
          state,
        });
        // remote entity providers are created from standard metadata only, so
        // the remainder of their configuration must be applied with a
        // subsequent update
        if (location === 'remote') {
          const updateResponse = await _updateProvider({
            location,
            providerData,
            state,
          });
          imported = { ...createResponse, ...updateResponse };
        } else {
          imported = createResponse;
        }
      } catch (createProviderErr) {
        try {
          imported = await _updateProvider({ location, providerData, state });
        } catch (updateProviderErr) {
          failures.push(
            new FrodoError(
              `Error creating or updating ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
              [createProviderErr, updateProviderErr]
            )
          );
        }
      }
      report(imported);
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
  debugMessage({ message: `Saml2Ops.importSaml2Providers: end`, state });
  return response;
}
