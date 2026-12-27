import type { SecurityDeployment } from './SecurityTypes';

/**
 * Whether the environment takes a direct change: `writable` is true, or it is
 * false and `reason` says why (a fixed text that names no value).
 *
 * @internal
 */
export type SecurityEnvironmentAnswer =
  { writable: true } | { writable: false; reason: string };

/**
 * What the plan of a change to a ForgeOps or Classic deployment says among its
 * confirmations: neither answers anything about whether it takes a direct
 * change, so a person accepts what it cannot say, once for each approval. The
 * library puts the sentence in the plan itself, from the type of the connection
 * alone, so that no check file can leave it out or reword it, and the digest
 * that an approval is bound to covers it with every other confirmation.
 *
 * @internal
 */
export const SECURITY_UNREPORTED_WRITABILITY_SENTENCE =
  'This deployment does not report whether it accepts direct changes. The change can be lost if its configuration is deployed again from another source.';

const NOT_SUPPORTED =
  'The library makes direct changes to a Cloud, ForgeOps or Classic deployment only';
const CLOUD_ANSWER =
  'The deployment answers as a Cloud tenant but is connected as another type: connect again';
const NO_ANSWER =
  'The environment did not say whether it accepts direct changes';
const NO_IMMUTABLE = 'The environment did not say whether it is immutable';
const IMMUTABLE =
  'The environment is immutable and does not accept direct changes: make the change in a development environment and promote it';
const NO_LOCKED = 'The environment did not say whether it is locked';
const LOCKED = 'The environment is locked and does not accept direct changes';

/** A member that the object has itself: one that it only inherits is no answer. */
const hasOwnMember = (info: object, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(info, name);

/** The value of a member that the object has itself. */
const ownMember = (info: object, name: string): unknown =>
  hasOwnMember(info, name)
    ? (info as Record<string, unknown>)[name]
    : undefined;

/**
 * Whether a deployment is one that the library makes direct changes to: a
 * Cloud tenant, a ForgeOps deployment or a Classic deployment. It needs no
 * request, so a caller asks it before it asks the environment anything.
 * Anything else, a value that is not a deployment included, is refused.
 *
 * Being one of the three is not enough to make a change: the write has to be on
 * the list of writes for that type of deployment, and the environment is asked.
 *
 * @internal
 * @param deployment - The deployment type of the connection.
 * @returns Whether the library makes direct changes to this type.
 */
export function checkSecurityDeployment(
  deployment: SecurityDeployment | undefined
): SecurityEnvironmentAnswer {
  return deployment === 'cloud' ||
    deployment === 'forgeops' ||
    deployment === 'classic'
    ? { writable: true }
    : { writable: false, reason: NOT_SUPPORTED };
}

/**
 * Whether the plan of a change for this type of connection carries
 * {@link SECURITY_UNREPORTED_WRITABILITY_SENTENCE}: a ForgeOps or Classic
 * connection, which has no environment information that says whether it takes a
 * direct change. A plan makes no request to find out, so this is decided from
 * the type of the connection alone.
 *
 * @internal
 * @param deployment - The deployment type of the connection.
 * @returns Whether the sentence is carried.
 */
export function securityDeploymentIsUnreported(
  deployment: SecurityDeployment | undefined
): boolean {
  return deployment === 'forgeops' || deployment === 'classic';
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
 * Whether what a ForgeOps or Classic deployment answered to the request for the
 * environment information stands against a change. Neither is expected to
 * answer it, so no answer, a failed request (passed as `undefined`) and an
 * answer that is not about the environment do not stand against one. An answer
 * that has a member `immutable` or `locked` of its own is the answer of a Cloud
 * tenant, whatever its value: the connection says another type than the tenant
 * is, so it is refused and the person connects again. An answer that cannot be
 * asked about its members is refused.
 *
 * @internal
 * @param info - What the environment information answered, or `undefined` when it could not be read.
 * @returns Whether the change may go on.
 */
export function checkSecurityUnreportedEnvInfo(
  info: unknown
): SecurityEnvironmentAnswer {
  try {
    if (
      info !== null &&
      typeof info === 'object' &&
      (hasOwnMember(info, 'immutable') || hasOwnMember(info, 'locked'))
    )
      return { writable: false, reason: CLOUD_ANSWER };
  } catch {
    return { writable: false, reason: NO_ANSWER };
  }
  return { writable: true };
}

/**
 * Whether a direct change may be made to a deployment: it is a type that the
 * library changes, and its environment information allows it, by the rule of
 * the type (a Cloud tenant says that it is neither immutable nor locked; a
 * ForgeOps or Classic deployment gives no answer of a Cloud tenant). The
 * deployment is looked at first, so the answer for another type does not depend
 * on the information at all. No request is made here.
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
  if (!deployed.writable) return deployed;
  return securityDeploymentIsUnreported(deployment)
    ? checkSecurityUnreportedEnvInfo(info)
    : checkSecurityEnvInfo(info);
}
