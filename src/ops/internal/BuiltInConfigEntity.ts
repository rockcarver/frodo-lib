/**
 * The one rule of the library for built-in configuration of IDM: the entities that the product, or Identity Governance, provides.
 * A delete of a type or of all configuration leaves them, the pull of the custom endpoints skips the built-in endpoints, and
 * `frodo.idm.config.isBuiltInConfigEntity` answers with it.
 */
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { listedIdOf, ownValueOf } from '../../utils/RequestPathUtils';

const ENDPOINT_ID_PREFIX = 'endpoint/';

/** The endpoints that Identity Governance adds to an environment that has it. */
const IGA_ENDPOINTS = ['iga-api', 'igaapi', 'igaScheduleHandler'];

/** The schedules that Identity Governance adds. */
const IGA_SCHEDULES = [
  'CheckCampaignCreateJob',
  'CheckDecisionExpirationDates',
  'CheckDecisionRemediationDates',
  'CheckEscalationNotificationDates',
  'CheckExpirationNotificationDates',
  'CheckReminderNotificationDates',
  'CheckRequestEscalation',
  'CheckRequestExpiration',
  'CheckRequestReminder',
  'RefreshAllItems',
];

/** The email templates that Identity Governance adds. */
const IGA_EMAIL_TEMPLATES = [
  'certificationAssigned',
  'certificationEscalated',
  'certificationExpired',
  'certificationReassigned',
  'certificationReminder',
  'delegationAssigned',
  'delegationRemoved',
  'requestAssigned',
  'requestEscalated',
  'requestExpired',
  'requestReassigned',
  'requestReminder',
  'violationAssigned',
  'violationEscalated',
  'violationExpired',
  'violationReassigned',
  'violationReminder',
];

const IGA_IDS = new Set([
  ...IGA_ENDPOINTS.map((name) => `${ENDPOINT_ID_PREFIX}${name}`),
  ...IGA_SCHEDULES.map((name) => `schedule/${name}`),
  ...IGA_EMAIL_TEMPLATES.map((name) => `emailTemplate/${name}`),
]);

/**
 * Why a config entity is built in.
 * @param {unknown} id the id of the entity
 * @param {unknown} entity the entity: only its own data properties `file` and `context` are read, and only for an endpoint
 * @param {boolean} isIGA true to take the entities of Identity Governance for built in
 * @returns {string | undefined} the reason, a sentence that holds no value of the entity, or undefined for an entity that is not
 * built in
 */
export function builtInConfigEntityReason({
  id,
  entity,
  isIGA,
}: {
  id: unknown;
  entity: unknown;
  isIGA: boolean;
}): string | undefined {
  if (typeof id !== 'string') return undefined;
  if (id.startsWith(ENDPOINT_ID_PREFIX)) {
    if (ownValueOf(entity, 'file')) return 'its script is a file on the server';
    const context = ownValueOf(entity, 'context');
    if (typeof context === 'string' && context.startsWith('util')) {
      return 'its context is one of the utility endpoints';
    }
    if (id === `${ENDPOINT_ID_PREFIX}linkedView`) {
      return 'it is an endpoint that the product provides';
    }
  }
  if (isIGA && IGA_IDS.has(id)) {
    return id.startsWith(ENDPOINT_ID_PREFIX)
      ? 'it is an endpoint that Identity Governance provides'
      : 'Identity Governance provides it';
  }
  return undefined;
}

/**
 * Whether the environment may have Identity Governance, which is what a delete asks, so that what it cannot know is left. Only
 * PingOne Advanced Identity Cloud has it, and the login finds out whether an environment does: until then, and while the
 * deployment type is not known, it may.
 * @param {State} state the state
 * @returns {boolean} false for a ForgeOps or classic deployment and for a Cloud environment that is known not to have it
 */
function mayHaveIdentityGovernance(state: State): boolean {
  const deploymentType = state.getDeploymentType();
  if (!deploymentType) return true;
  return (
    deploymentType === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
    state.getIsIGA() !== false
  );
}

/**
 * Whether a config entity is built in: one that the product, or Identity Governance, provides, which a delete of a type or of
 * all configuration leaves (see `isBuiltInConfigEntity` of the facade `frodo.idm.config`). Where it is not known whether the
 * environment has Identity Governance, its entities are taken for built in.
 * @param {unknown} entity the config entity; only its own data properties are read, and a value that is not an object is not
 * built in
 * @param {unknown} id Optional. The id of the entity, from a caller that read it already and sends what it checked. Default: the
 * `_id` of the entity
 * @param {State} state the state, which says whether the environment has Identity Governance
 * @returns {boolean} true if the entity is built in
 */
export function isBuiltInConfigEntity({
  entity,
  id = listedIdOf(entity),
  state,
}: {
  entity: unknown;
  id?: unknown;
  state: State;
}): boolean {
  return (
    builtInConfigEntityReason({
      id,
      entity,
      isIGA: mayHaveIdentityGovernance(state),
    }) !== undefined
  );
}
