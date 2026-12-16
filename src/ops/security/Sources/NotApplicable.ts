import type { State } from '../../../shared/State';
import { isOperationNotAvailable } from '../../../utils/OperationNotAvailableUtils';
import { canonicalSecurityRealm } from '../Baseline';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { securityOwnMember } from '../Safety';

/**
 * True when the failure, or every failure it wraps, is HTTP 403 or the code
 * OPERATION_NOT_AVAILABLE. A `FrodoError` copies the status of the first error
 * it wraps only, so the copy says nothing about the others: a failure that
 * wraps a refusal and another failure is not a refusal.
 */
function isRefusal(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 6) return false;
  if (isOperationNotAvailable(error)) return true;
  // The first line asks the shared `isOperationNotAvailable`, which reads the failure through the prototype and
  // runs getters; the members read below are own members, and one that a prototype holds is not a refusal that
  // was made. A polluted `Object.prototype` can therefore change only whether a read counts as refused or as
  // unreadable, never a write.
  const response = securityOwnMember(error, 'response');
  const httpStatus = securityOwnMember(error, 'httpStatus');
  const originalErrors = securityOwnMember(error, 'originalErrors');
  const wrapsSeveral =
    Array.isArray(originalErrors) && originalErrors.length > 1;
  if (
    !wrapsSeveral &&
    (securityOwnMember(response, 'status') === 403 || httpStatus === 403)
  )
    return true;
  return (
    Array.isArray(originalErrors) &&
    originalErrors.length > 0 &&
    originalErrors.every((original) => isRefusal(original, depth + 1))
  );
}

/**
 * True when the scan reads the root realm of a Cloud deployment (a deployment that does not say what it is counts as
 * Cloud). A state that cannot name its deployment or its realm is no such realm, so that a failure is never hidden
 * because of it.
 *
 * It is the question of the rules of the scan; the file-set engine asks a stricter one under another name (it does not
 * count a deployment that does not say what it is as Cloud, and it does not canonicalise the realm).
 *
 * @param state - The state view of the scan, which names the deployment and the realm.
 * @returns True for the root realm of a Cloud deployment.
 */
export function isSecurityCloudRoot(state: State): boolean {
  try {
    return (
      (state.getDeploymentType() || 'cloud') === 'cloud' &&
      canonicalSecurityRealm(state.getRealm()) === '/'
    );
  } catch {
    return false;
  }
}

/**
 * Decide whether a refused read means that the deployment does not offer the
 * source here: the root realm of a Cloud deployment is restricted, and a read
 * that it refuses (HTTP 403 or the code OPERATION_NOT_AVAILABLE) is a source
 * that it does not offer. Every source reads through this one rule. The same
 * answer in any other realm, or on another deployment type, is an unreadable
 * source, and so is every other failure in the root realm (a server error, a
 * network failure, a 404 of the authentication settings, the OAuth2 clients or
 * the journeys). Three sources do not take a 404 for a failure: the password
 * policy of the root realm of Cloud has none (see `PasswordPolicy`), a realm
 * without a session service reads the global one (see `SessionService`), and
 * the read of the OAuth2 provider answers a realm without a provider with
 * no value.
 *
 * @param error - What the read threw.
 * @param state - The state view of the scan, which names the realm.
 * @returns The not-applicable error to throw instead, or null when the failure is an ordinary one.
 */
export function securityNotApplicable(
  error: unknown,
  state: State
): SecuritySourceNotApplicableError | null {
  try {
    if (!isSecurityCloudRoot(state)) return null;
    if (!isRefusal(error)) return null;
  } catch {
    // a state that cannot name its realm is never a reason to hide the failure
    return null;
  }
  return new SecuritySourceNotApplicableError(
    'Not offered in the root realm of a Cloud deployment: the deployment refused the read'
  );
}
