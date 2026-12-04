/**
 * The answer of PingOne Advanced Identity Cloud that an operation is not available in it, and the one place that
 * recognises it.
 *
 * A request answered with HTTP 403 and this text means that the deployment does not offer what was asked for (for
 * example the SAML2 providers, the agents or the OAuth2 clients of the root realm of a Cloud tenant), and not that the
 * caller may not do it. A read of the library throws this answer as a `FrodoError` with the code
 * `OPERATION_NOT_AVAILABLE` instead of answering an empty list, and the caller that wants to go on without the thing
 * (an export, a collector of references) says so and goes through {@link isOperationNotAvailable}.
 *
 * This file has no imports, so that the utilities and the ops layer can both use it.
 */

/** The text of the answer, exactly as the platform writes it (with the final dot). */
export const OPERATION_NOT_AVAILABLE_MESSAGE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

/** The code that a `FrodoError` carries for this answer (see `FRODO_ERROR_CODES`). */
const OPERATION_NOT_AVAILABLE_CODE = 'OPERATION_NOT_AVAILABLE';

type MaybeAnswer = {
  name?: unknown;
  code?: unknown;
  response?: { status?: unknown; data?: { message?: unknown } };
  httpStatus?: unknown;
  httpMessage?: unknown;
  originalErrors?: unknown;
};

/**
 * Check if an error is the answer of PingOne Advanced Identity Cloud that an operation is not available in it. This
 * is the one test of that answer: no function writes the comparison of the status and the text again, and nothing
 * wider is recognised (not another 403, not a 404, not a failure of the network, not a credential that lacks a scope).
 *
 * The error is the answer when
 * - it is the raw `AxiosError` of the api layer: `response.status` is 403 and `response.data.message` is the text;
 * - it is a `FrodoError` that copied the answer of its immediate original error: `httpStatus` is 403 and `httpMessage`
 *   is the text; or
 * - it carries the code `OPERATION_NOT_AVAILABLE`, or it wraps errors and every one of them carries that code, at any
 *   depth. A `FrodoError` does not copy the code of the error it wraps, so an error that was wrapped more than once is
 *   found by walking `originalErrors`; only the code is looked for below the first level. An error that wraps one
 *   failure that has the code and another that has not (for example the failures of the items of a bulk call) is not
 *   the answer: the other failure must not be skipped with it.
 * @param {unknown} error the error to inspect
 * @returns {boolean} true if the error is that answer
 */
export function isOperationNotAvailable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { response, httpStatus, httpMessage } = error as MaybeAnswer;
  if (
    (response?.status ?? httpStatus) === 403 &&
    (response?.data?.message ?? httpMessage) === OPERATION_NOT_AVAILABLE_MESSAGE
  ) {
    return true;
  }
  return carriesCode(error, new Set());
}

/** Whether an error has the code, or wraps errors that all have it. */
function carriesCode(error: unknown, visited: Set<unknown>): boolean {
  if (!error || typeof error !== 'object' || visited.has(error)) return false;
  visited.add(error);
  const { name, code, originalErrors } = error as MaybeAnswer;
  // only a FrodoError is asked for its code: the code of a transport error is its own
  if (name === 'FrodoError' && code === OPERATION_NOT_AVAILABLE_CODE) {
    return true;
  }
  return (
    Array.isArray(originalErrors) &&
    originalErrors.length > 0 &&
    originalErrors.every((original) => carriesCode(original, visited))
  );
}

/**
 * Find the request that failed, as `METHOD url`, in an error and the errors nested in it.
 * It lives here, beside the recogniser, because the line that a skip writes names the request, and this file has no imports;
 * `ExportImportUtils` exports it as well.
 * @param {unknown} error the error to inspect
 * @returns {string | undefined} the request, or undefined if no error in the chain carries one
 */
export function findFailedRequest(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const config = (error as { config?: { url?: string; method?: string } })
    .config;
  if (config?.url)
    return `${(config.method ?? 'get').toUpperCase()} ${config.url}`;
  const { originalErrors } = error as { originalErrors?: unknown };
  if (!Array.isArray(originalErrors)) return undefined;
  for (const originalError of originalErrors) {
    const request = findFailedRequest(originalError);
    if (request) return request;
  }
  return undefined;
}
