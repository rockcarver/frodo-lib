import type { State } from '../../shared/State';
import { debugMessage } from '../../utils/Console';
import {
  findFailedRequest,
  isOperationNotAvailable,
} from '../../utils/OperationNotAvailableUtils';
import { FrodoError } from '../FrodoError';

/**
 * The answer "This operation is not available in PingOne Advanced Identity Cloud." (HTTP 403), seen from the ops layer
 * (see decision record 0024).
 *
 * A read does not hide a refusal: it throws the answer as a `FrodoError` with the code `OPERATION_NOT_AVAILABLE`, which
 * keeps the error of the request in `originalErrors`, instead of answering an empty list. The caller that wants to go
 * on without the thing (an export, a collector of references or of dependencies, a question) says so, and skips through
 * `skipWhenNotAvailable` or `noteSkipped`. Both go through `isOperationNotAvailable`, the one recogniser, so what is skipped
 * is exactly this answer and nothing else. A caller that decides on the answer lets the error through.
 */

/**
 * Wrap the failure of an operation in a `FrodoError` that names it. The error carries the code
 * `OPERATION_NOT_AVAILABLE` when the failure is that answer (see `isOperationNotAvailable`), or when it is a list of
 * failures that all are, so that a caller can test the error that it gets and does not have to walk `originalErrors`.
 * It reads like the error of the request: `httpStatus` and `httpMessage` are those of the answer, also when the failure
 * is a wrapper that already had them.
 * @param {string} message what failed, as in `Error reading alpha realm saml2 provider stubs`
 * @param {unknown} caught the failure that was caught, or the failures that were collected
 * @returns {FrodoError} the error to throw
 */
export function wrapFailure(message: string, caught: unknown): FrodoError {
  const error = caught as Error | Error[];
  const failures = Array.isArray(error) ? error : [error];
  if (failures.length === 0 || !failures.every(isOperationNotAvailable)) {
    return new FrodoError(message, error);
  }
  const wrapper = new FrodoError(message, error, 'OPERATION_NOT_AVAILABLE');
  // a `FrodoError` copies the answer of the request only from the error of the request itself: when the failure is
  // already a wrapper (the read of a list that a function wraps again), its answer is copied here, so that the error
  // at the top has `httpStatus` 403 and `httpMessage` like the error of a read that wraps the request
  const first = failures[0] as FrodoError;
  if (first?.name === 'FrodoError' && first.isHttpError) {
    wrapper.isHttpError = first.isHttpError;
    wrapper.httpCode = first.httpCode;
    wrapper.httpStatus = first.httpStatus;
    wrapper.httpMessage = first.httpMessage;
    wrapper.httpDetail = first.httpDetail;
    wrapper.httpErrorText = first.httpErrorText;
    wrapper.httpErrorReason = first.httpErrorReason;
    wrapper.httpDescription = first.httpDescription;
  }
  return wrapper;
}

/**
 * Write the debug line of a skip: which caller skipped what, and the request that was answered so.
 * @param {object} params structured and named parameters
 * @param {unknown} params.error the error that is the answer
 * @param {string} params.caller the function that skips, as in `Saml2Ops.exportSaml2Providers`
 * @param {string} params.what what is skipped, as in `reading the saml2 providers`
 * @param {State} params.state the state object
 */
export function noteSkipped({
  error,
  caller,
  what,
  state,
}: {
  error: unknown;
  caller: string;
  what: string;
  state: State;
}): void {
  const request = findFailedRequest(error);
  debugMessage({
    message: `${caller}: skipped ${what}, it is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
    state,
  });
}

/**
 * Run an operation and, if it fails with the answer that the operation is not available, answer the fallback and write
 * the debug line of the skip. Every other failure is thrown as it is.
 * @param {object} params structured and named parameters
 * @param {Function} params.run the operation, usually a read
 * @param {T} params.fallback what the caller goes on with when the operation is not available, for example `[]`
 * @param {string} params.caller the function that skips, as in `Saml2Ops.exportSaml2Providers`
 * @param {string} params.what what is skipped, as in `reading the saml2 providers`
 * @param {State} params.state the state object
 * @returns {Promise<T>} what the operation answered, or the fallback
 */
export async function skipWhenNotAvailable<T>({
  run,
  fallback,
  caller,
  what,
  state,
}: {
  run: () => Promise<T>;
  fallback: T;
  caller: string;
  what: string;
  state: State;
}): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isOperationNotAvailable(error)) throw error;
    noteSkipped({ error, caller, what, state });
    return fallback;
  }
}

/**
 * The items of the answer of a list read: `result` must be an array, and the answer must not say that it is cut.
 * An empty array is believed (the realm holds none), whatever `resultCount` says. Anything else is an error that
 * the read wraps: a body that is not a page (`{}`, an empty text, a login page, no `result`, a `result` that is not an
 * array) and a page that says that more remain (a paged results cookie is set, or `remainingPagedResults` is above
 * zero), because a list that was cut cannot say that a thing does not exist. The errors are plain `FrodoError`s with
 * no code and no cause, as the error of a paged policy list is.
 * @param {unknown} answer the data that the api layer returned
 * @param {string} things what the list holds, as in `saml2 entity providers`
 * @returns {T[]} the items of the page
 * @throws {FrodoError} if the answer is not a page, or is a page that says that it is cut
 */
export function itemsOfPage<T>(answer: unknown, things: string): T[] {
  const page = answer as
    | {
        result?: unknown;
        pagedResultsCookie?: unknown;
        remainingPagedResults?: unknown;
      }
    | null
    | undefined;
  if (!page || typeof page !== 'object' || !Array.isArray(page.result)) {
    throw new FrodoError(`The answer is not a page of ${things}`);
  }
  if (page.pagedResultsCookie || Number(page.remainingPagedResults) > 0) {
    throw new FrodoError(
      `The answer is a page of ${things} that was cut: only the first page was read, and more remain`
    );
  }
  return page.result as T[];
}

/**
 * The object of the answer of a read of one object (the settings of a realm, the provider of a realm): it must be a
 * JSON object, not a text, a number, a list or nothing.
 * @param {unknown} answer the data that the api layer returned
 * @param {string} what what the object is, as in `authentication settings`
 * @returns {T} the object
 * @throws {FrodoError} if the answer is not an object
 */
export function objectOfAnswer<T extends object>(
  answer: unknown,
  what: string
): T {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new FrodoError(`The answer is not an object of ${what}`);
  }
  return answer as T;
}
