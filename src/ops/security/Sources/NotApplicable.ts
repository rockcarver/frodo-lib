import type { State } from '../../../shared/State';
import { isOperationNotAvailable } from '../../../utils/OperationNotAvailableUtils';
import { canonicalSecurityRealm } from '../Baseline';
import { SecuritySourceNotApplicableError } from '../Evaluate';

/**
 * True when the failure, or every failure it wraps, is HTTP 403 or the code
 * OPERATION_NOT_AVAILABLE. A `FrodoError` copies the status of the first error
 * it wraps only, so the copy says nothing about the others: a failure that
 * wraps a refusal and another failure is not a refusal.
 */
function isRefusal(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 6) return false;
  if (isOperationNotAvailable(error)) return true;
  const { response, httpStatus, originalErrors } = error as {
    response?: { status?: unknown };
    httpStatus?: unknown;
    originalErrors?: unknown;
  };
  const wrapsSeveral =
    Array.isArray(originalErrors) && originalErrors.length > 1;
  if (!wrapsSeveral && (response?.status === 403 || httpStatus === 403))
    return true;
  return (
    Array.isArray(originalErrors) &&
    originalErrors.length > 0 &&
    originalErrors.every((original) => isRefusal(original, depth + 1))
  );
}

/**
 * Decide whether a refused read means that the deployment does not offer the
 * source here: the root realm of a Cloud deployment is restricted, and a read
 * that it refuses (HTTP 403 or the code OPERATION_NOT_AVAILABLE) is a source
 * that it does not offer. Every source reads through this one rule. The same
 * answer in any other realm, or on another deployment type, is an unreadable
 * source, and so is every other failure in the root realm (a 404, a server
 * error, a network failure).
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
    if ((state.getDeploymentType() || 'cloud') !== 'cloud') return null;
    if (canonicalSecurityRealm(state.getRealm()) !== '/') return null;
    if (!isRefusal(error)) return null;
  } catch {
    // a state that cannot name its realm is never a reason to hide the failure
    return null;
  }
  return new SecuritySourceNotApplicableError(
    'Not offered in the root realm of a Cloud deployment: the deployment refused the read'
  );
}
