import type { SecurityDeployment } from './SecurityTypes';

/**
 * Whether the environment takes a direct change: `writable` is true, or it is
 * false and `reason` says why (a fixed text that names no value).
 *
 * @internal
 */
export type SecurityEnvironmentAnswer =
  { writable: true } | { writable: false; reason: string };

const NOT_CLOUD = 'Direct changes are made to a Cloud tenant only';
const NO_ANSWER =
  'The environment did not say whether it accepts direct changes';
const NO_IMMUTABLE = 'The environment did not say whether it is immutable';
const IMMUTABLE =
  'The environment is immutable and does not accept direct changes: make the change in a development environment and promote it';
const NO_LOCKED = 'The environment did not say whether it is locked';
const LOCKED = 'The environment is locked and does not accept direct changes';

/** A member that the object has itself: one that it only inherits is no answer. */
const ownMember = (info: object, name: string): unknown =>
  Object.prototype.hasOwnProperty.call(info, name)
    ? (info as Record<string, unknown>)[name]
    : undefined;

/**
 * Whether a deployment is one that a direct change can be made to: a Cloud
 * tenant. It needs no request, so a caller asks it before it asks the
 * environment anything. Anything else, a value that is not a deployment
 * included, is refused.
 *
 * @internal
 * @param deployment - The deployment type of the connection.
 * @returns Whether the deployment takes a direct change.
 */
export function checkSecurityDeployment(
  deployment: SecurityDeployment | undefined
): SecurityEnvironmentAnswer {
  return deployment === 'cloud'
    ? { writable: true }
    : { writable: false, reason: NOT_CLOUD };
}

/**
 * Whether the answer of the environment information of a Cloud tenant says
 * that a direct change may be made: `immutable` and `locked` must both be
 * exactly `false`. Fail closed: an answer that is not an object (a request
 * that failed or was refused is passed as `undefined`), a member that is
 * missing, and a member that is not a boolean (the text `"false"`, `0`, `null`)
 * are all refused, each with its own reason. A member counts only when the
 * answer has it itself, not when it inherits it. Nothing else of the answer is
 * read.
 *
 * @internal
 * @param info - What the environment information answered, or `undefined` when it could not be read.
 * @returns Whether the environment takes a direct change.
 */
export function checkSecurityEnvInfo(info: unknown): SecurityEnvironmentAnswer {
  if (info === null || typeof info !== 'object' || Array.isArray(info))
    return { writable: false, reason: NO_ANSWER };
  const immutable = ownMember(info, 'immutable');
  const locked = ownMember(info, 'locked');
  if (typeof immutable !== 'boolean')
    return { writable: false, reason: NO_IMMUTABLE };
  if (immutable) return { writable: false, reason: IMMUTABLE };
  if (typeof locked !== 'boolean')
    return { writable: false, reason: NO_LOCKED };
  if (locked) return { writable: false, reason: LOCKED };
  return { writable: true };
}

/**
 * Whether a direct change may be made: the deployment is a Cloud tenant, and
 * its environment information says it is neither immutable nor locked. The
 * deployment is looked at first, so the answer for another deployment does not
 * depend on the information at all. No request is made here.
 *
 * @internal
 * @param options - The deployment type and the environment information, or `undefined` when it could not be read.
 * @returns Whether the environment takes a direct change.
 */
export function checkSecurityEnvironment({
  deployment,
  info,
}: {
  deployment: SecurityDeployment | undefined;
  info: unknown;
}): SecurityEnvironmentAnswer {
  const deployed = checkSecurityDeployment(deployment);
  return deployed.writable ? checkSecurityEnvInfo(info) : deployed;
}
