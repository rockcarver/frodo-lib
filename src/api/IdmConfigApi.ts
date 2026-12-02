import util from 'util';
import { EMAIL_TEMPLATE_TYPE } from '../ops/EmailTemplateOps';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import { isConfigEntityId } from '../utils/RequestPathUtils';
import {
  IdObjectSkeletonInterface,
  NoIdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from './ApiTypes';
import { generateIdmApi } from './BaseApi';

const idmAllConfigURLTemplate = '%s/config';
const idmConfigURLTemplate = '%s/config/%s';
const idmConfigEntityQueryTemplate = '%s/config?_queryFilter=%s';

/**
 * Refuse an id that a function of this module is about to put into the path `config/<id>` of a request, and that is not the id
 * of a config entity: one name, or two names joined by one `/` (`sync`, `ui/themerealm`, `endpoint/xyz`). The request layer
 * resolves `..`, so an id such as `../managed/svcacct/x` would read or write another object than the entity that it names.
 * The message never holds the id.
 * @param {unknown} entityId the id, as it is given
 * @throws {Error} if the id is not text that is one name, or two names joined by one slash; nothing is requested then
 */
function assertConfigEntityPath(entityId: unknown): asserts entityId is string {
  if (typeof entityId !== 'string' || !isConfigEntityId(entityId)) {
    throw new Error(
      'The config entity id is not one name, or two names joined by one "/" (a name is not empty, not "." or "..", not a ";" with no name before it, and holds no backslash, "?", "#", "%", control character or lone surrogate, and no blank at either end).'
    );
  }
}

export type IdmConfigStub = IdObjectSkeletonInterface & {
  _id: string;
  pid: string;
  factoryPid: string | null;
};

export type IdmConfigStubs = IdObjectSkeletonInterface & {
  _id: '';
  configurations: IdmConfigStub[];
};

/**
 * Get all IDM configuration stubs
 * @returns {Promise} a promise that resolves to all IDM configuration stubs
 */
export async function getConfigStubs({
  state,
}: {
  state: State;
}): Promise<IdmConfigStubs> {
  const urlString = util.format(idmAllConfigURLTemplate, getIdmBaseUrl(state));
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Get all IDM config entities
 * @returns {Promise} a promise that resolves to all IDM config entities
 */
export async function getConfigEntities({
  state,
}: {
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  const urlString = util.format(
    idmConfigEntityQueryTemplate,
    getIdmBaseUrl(state),
    'true'
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Get IDM config entities by type
 * @param {string} type the desired type of config entity
 * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
 * @param {string[]} fields only return these fields (and the id). Default: all fields
 * @returns {Promise} a promise that resolves to an object containing all IDM config entities of the desired type
 */
export async function getConfigEntitiesByType({
  type,
  includeDefault = false,
  fields = [],
  state,
}: {
  type: string;
  includeDefault?: boolean;
  fields?: string[];
  state: State;
}): Promise<PagedResult<NoIdObjectSkeletonInterface>> {
  // Due to a bug (as of Ping IDM 7.5.0) with the query filter for email templates (it happens using both sw or co), in order to get all the email templates, including default, you need to use 'emailTemplat' instead.
  if (type === EMAIL_TEMPLATE_TYPE && includeDefault) {
    type = EMAIL_TEMPLATE_TYPE.substring(0, EMAIL_TEMPLATE_TYPE.length - 1);
  }
  const fieldsParameter =
    fields.length > 0
      ? `&_fields=${fields.map((field) => encodeURIComponent(field)).join(',')}`
      : '';
  const urlString =
    util.format(
      idmConfigEntityQueryTemplate,
      getIdmBaseUrl(state),
      encodeURIComponent(`_id sw '${type}'`)
    ) + fieldsParameter;
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Get an IDM config entity
 * @param {string} entityId the desired config entity
 * @throws {Error} if the id is not one name, or two names joined by one `/` (nothing is requested then)
 * @returns {Promise<unknown>} a promise that resolves to an IDM config entity
 */
export async function getConfigEntity({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}) {
  assertConfigEntityPath(entityId);
  const urlString = util.format(
    idmConfigURLTemplate,
    getIdmBaseUrl(state),
    entityId
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Put IDM config entity
 * @param {object} params config parameters
 * @param {string} params.entityId config entity id
 * @param {string} params.entityData config entity object
 * @param {boolean} params.wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out.
 * @throws {Error} if the id is not one name, or two names joined by one `/` (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IDM config entity
 */
export async function putConfigEntity({
  entityId,
  entityData,
  wait = false,
  state,
}: {
  entityId: string;
  entityData: string | IdObjectSkeletonInterface;
  wait?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertConfigEntityPath(entityId);
  const urlString = util.format(
    idmConfigURLTemplate,
    getIdmBaseUrl(state),
    wait ? `${entityId}?waitForCompletion=true` : entityId
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).put(urlString, entityData);
  return data;
}

/**
 * Patch IDM config entity
 * @param {object} params config parameters
 * @param {string} params.entityId config entity id
 * @param {PatchOperationInterface[]} params.operations the patch operations
 * @param {boolean} params.wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out.
 * @throws {Error} if the id is not one name, or two names joined by one `/` (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to the IDM config entity after the patch
 */
export async function patchConfigEntity({
  entityId,
  operations,
  wait = false,
  state,
}: {
  entityId: string;
  operations: PatchOperationInterface[];
  wait?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertConfigEntityPath(entityId);
  const urlString = util.format(
    idmConfigURLTemplate,
    getIdmBaseUrl(state),
    wait ? `${entityId}?waitForCompletion=true` : entityId
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).patch(urlString, operations);
  return data;
}

/**
 * Delete IDM config entity
 * @param {string} entityId config entity id
 * @throws {Error} if the id is not one name, or two names joined by one `/` (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IDM config entity
 */
export async function deleteConfigEntity({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertConfigEntityPath(entityId);
  const urlString = util.format(
    idmConfigURLTemplate,
    getIdmBaseUrl(state),
    entityId
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}
