import { inspect, type InspectOptions } from 'util';
import { AxiosError, type AxiosResponse } from 'axios';
import {
  chargeCombinedMessageBudget,
  combinedMessageBudgetSpent,
  describeDetailOfCombinedMessage,
  describeError,
  inspectErrorView,
} from '../utils/ErrorSerializationUtils';
import type { LogApiRateLimit } from '../utils/LogApiRateLimitUtils';
import { PROXY_FAILURE_CODES } from '../utils/ProxyFailureUtils';
import {
  maskRequestUrl,
  printableAnswerOf,
  readAnswerPrintably,
} from '../utils/RequestOutputUtils';
import { removeUserInfo } from '../utils/SensitiveDataUtils';
import type { CredentialStoragePolicy } from './internal/CredentialStorage';

/**
 * The error conditions that carry a stable identity (see `FrodoError.code`).
 *
 * A message of the library states facts. How to fix the condition is advice
 * in the words of one interface (an option of a command line, a field of a
 * form, a tool argument), and the library does not know its caller. A caller
 * that wants to give that advice recognises the condition by its code instead
 * of parsing the message.
 *
 * Codes are never renamed or reused. Add a code here when a caller needs to
 * recognise a condition; a message without a code is not a promise.
 */
export const FRODO_ERROR_CODES = [
  /** Browser login found no valid cached session for the host. */
  'BROWSER_LOGIN_NO_SESSION',
  /** A username was given, but the connection profile stores no password for it. */
  'LOGIN_NO_STORED_PASSWORD',
  /** Browser login could not establish the deployment type of the host. */
  'BROWSER_LOGIN_DEPLOYMENT_TYPE_UNKNOWN',
  /** A redirect URI other than the registered one was given with the built-in Cloud client. */
  'BROWSER_LOGIN_REDIRECT_URI_NOT_SUPPORTED',
  /** ForgeOps browser login needs an OAuth2 client id, and none is set. */
  'BROWSER_LOGIN_FORGEOPS_CLIENT_ID_REQUIRED',
  /** Classic browser login needs an OAuth2 client id, and none is set. */
  'BROWSER_LOGIN_CLASSIC_CLIENT_ID_REQUIRED',
  /** Classic browser login needs a session-capture script on the OAuth2 client, and the token carries no session. */
  'BROWSER_LOGIN_CLASSIC_SESSION_CAPTURE_REQUIRED',
  /** A capability needs the Log API key and secret, and the connection has none. */
  'LOG_API_CREDENTIAL_MISSING',
  /**
   * A request through a proxy failed because of the proxy: it refused the
   * tunnel or the credentials, could not be reached, refused the connection or
   * closed it. The codes and what each one means are in ProxyFailureUtils.
   */
  ...PROXY_FAILURE_CODES,
  /**
   * The credential of the connection does not carry a scope that a request needs.
   * It is on the error that is raised before the request is sent, and on the error of an item of a bulk
   * operation that failed for this reason; in a nested error it is found through `originalErrors`.
   */
  'INSUFFICIENT_SCOPE',
  /**
   * A cloud session that reaches Access Management through the token exchange cannot do it: it was
   * obtained by a device authorization login, and its access token carries no Access Management session.
   * Raised before the request is sent.
   */
  'NO_AM_SESSION',
  /**
   * A device authorization login was approved, and the token endpoint then answered with a server error
   * instead of a token. The error names the client, the requested scope and the transaction id.
   */
  'DEVICE_LOGIN_TOKEN_NOT_ISSUED',
  /** CIMD profiles were asked for in a realm of a deployment that does not offer the agent type `CIMDProfile`. */
  'CIMD_PROFILES_NOT_AVAILABLE',
  /**
   * The Log API rejected a request with 429 because the rate limit of the environment is exceeded. The limit is
   * shared by every reader of the logs of the environment. If the answer carried the `X-RateLimit-*` headers, the
   * error holds them as `rateLimit`, and `rateLimit.resetAt` is when the window resets.
   */
  'LOG_API_RATE_LIMITED',
  /**
   * A request to a host that the caller did not name (for example the default download source of the application
   * template catalog) was refused because air-gapped mode is on (`state.setAirGapped(true)`). Nothing was sent.
   */
  'AIR_GAPPED',
  /**
   * A request was refused before it was sent, because its path leaves what the library meant: a segment that is `.` or `..`
   * (also escaped), a backslash, an escaped slash, a control character, a fragment, or a path that a route of the library
   * does not have (see `RequestPathGuard.ts`). The message says which rule, never the value; nothing was sent.
   */
  'REQUEST_PATH_REFUSED',
  /**
   * PingOne Advanced Identity Cloud answered a request with HTTP 403 and the text "This operation is not available in
   * PingOne Advanced Identity Cloud.": the deployment does not offer what was asked for (for example the SAML2 providers,
   * the agents or the OAuth2 clients of the root realm of a Cloud tenant), which is not the same as having none. A read
   * throws it instead of answering an empty list. The error keeps the answer: `httpStatus` is 403, `httpMessage` is the
   * text and `originalErrors[0]` is the error of the request. An error that wraps it does not copy the code: look through
   * `originalErrors`. An export skips what is not available and goes on; a caller that decides on the answer lets the
   * error through.
   */
  'OPERATION_NOT_AVAILABLE',
  /**
   * The text of an AM script or of a custom node script, or a string or a member name of an object that a push of a
   * file set writes, names an ESV placeholder, `&{esv.<name>}` with no default, and the tenant does not hold an ESV
   * with that id (a variable or a secret): the placeholder cannot resolve. In script text a placeholder that does not
   * resolve can stop AM from starting. Raised before the write; nothing was written. The message names the
   * placeholder and the id that was looked for, never a value. The write is allowed when the state allows unresolved
   * ESV placeholders (`state.setAllowUnresolvedEsvPlaceholders(true)`).
   */
  'ESV_PLACEHOLDER_UNRESOLVED',
  /**
   * The text of an AM script or of a custom node script, or a string or a member name of an object that a push of a
   * file set writes, names an ESV placeholder, `&{esv.<name>}` with no default,
   * and the ESVs of a Cloud tenant could not be read to check it (the credential lacks the scope `fr:idc:esv:read`,
   * the tenant refused the list, or the read failed), so the placeholder is neither found nor missing. A failed read
   * is not an empty list. Raised before the write; nothing was written; the cause, if the read failed, is in
   * `originalErrors`. The write is allowed when the state allows unresolved ESV placeholders.
   */
  'ESV_PLACEHOLDER_UNVERIFIED',
  /**
   * The node type version that a caller gave is not one that the library sends: it is not text (a number, an object, a
   * `null`), or it is text that is not two or three numbers joined by dots (`'2'`, `''`, blanks, `'LATEST'`, a path), or it
   * has more than 12 characters. Also raised when AM 8.1.0 or later needs a version in the path of the request and none was
   * given (a call of the api layer; the ops layer has a default for now). Raised before any request is sent, on every
   * deployment (also below AM 8.1.0, which has no versions). The message tells how to give the version (as text, for example
   * `'2.0'`, or left out) and never holds the value that was given.
   */
  'NODE_VERSION_INVALID',
  /**
   * The connector server that was to be deleted is not in the configuration of the connector servers
   * (`provisioner.openicf.connectorinfoprovider`). Nothing was written.
   */
  'CONNECTOR_SERVER_NOT_FOUND',
  /**
   * The configuration of the connector servers is not as the caller saw it: other server clusters list the connector
   * server than the ones that the delete was told about. Nothing was written.
   */
  'CONNECTOR_SERVER_CONFIG_CHANGED',
  /**
   * The configuration of the connector servers did not read back as a delete of a connector server wrote it, and it was
   * written back as it was before: nothing is deleted.
   */
  'CONNECTOR_SERVER_CONFIG_RESTORED',
  /**
   * The configuration of the connector servers was written by a delete of a connector server, and what it holds now is
   * not known to be either what was written or what was there before: it could not be read again, or it did not read
   * back as written and could not be written back. The connector server may be deleted and other members may differ. The
   * message says what may differ.
   */
  'CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN',
  /**
   * A write carried `<frodo:masked>`, the mask that stands in a result of an MCP tool for a secret, and the stored value
   * that it stands for could not be kept: the request creates an object, the stored object has no value at that place or
   * could not be read, an entry of a list cannot be matched to one stored entry, the mask stands inside a longer text, or
   * the write changes where the object sends the value (a stored value is kept only for the same object at the same
   * destination). Raised before the write; nothing was sent. The message names the place and never a value. A
   * `FrodoError` that wraps this one carries the code too.
   */
  'MASKED_VALUE_NOT_KEPT',
  /**
   * A write carried a secret of an export that could not be opened (an encrypted `$frodoSecret` entry), and the value of the
   * tenant could not be kept in its place: the object to be created cannot be created without it, the stored object could not
   * be read, the tenant itself holds an encrypted entry there, or the request cannot be read. Raised before the write; nothing
   * was sent. The message names the place and never a value. A `FrodoError` that wraps this one carries the code too.
   */
  'ENCRYPTED_SECRET_NOT_KEPT',
  /**
   * Post-quantum TLS is required (`state.setRequirePqc(true)` or `FRODO_REQUIRE_PQC`) and this runtime has no
   * X25519MLKEM768: it takes OpenSSL 3.5 (Node.js 22.20, 24.5 or 26). Nothing was sent.
   */
  'PQC_RUNTIME_UNSUPPORTED',
  /**
   * Post-quantum TLS is required and the connection checks no certificate: it allows an insecure connection, or
   * `NODE_TLS_REJECT_UNAUTHORIZED` is `0`. Nothing was sent.
   */
  'PQC_INSECURE_REFUSED',
  /**
   * Post-quantum TLS is required and the request goes over plain HTTP to another computer, or over plain HTTP
   * through a proxy. Nothing was sent.
   */
  'PQC_PLAIN_HTTP_REFUSED',
  /**
   * Post-quantum TLS is required and the TLS handshake of a request failed because the two sides have no version or
   * key exchange group in common: the server, or a proxy that ends TLS on the way, may not support TLS 1.3 with
   * X25519MLKEM768. It is the error that the request ends with; the failure of the request is in its `originalErrors`.
   * An error that wraps it does not copy the code.
   */
  'PQC_HANDSHAKE_FAILED',
  /**
   * The server answered a service account login with `Unknown Signing Algorithm`: it does not accept the algorithm
   * that the key of the service account signs with (the algorithm follows from the key). PingOne Advanced Identity
   * Cloud accepts RS256 and ES256, and did not accept ML-DSA in December 2026.
   */
  'SIGNING_ALGORITHM_NOT_ACCEPTED',
  /**
   * A password, a service account key, a log API key or an Amster private key of an upper environment of PingOne
   * Advanced Identity Cloud (any but `development` and `other`, or one that cannot be read) was to be saved on this
   * computer while the master key that encrypts it is a file on the local disk. Raised before anything is written, and
   * before a service account is made. The error keeps what the rule answered as `credentialStorage`. It is not raised
   * when the connection records that its user accepted the local master key, or `state.setAllowLocalMasterKey(true)`.
   */
  'CREDENTIAL_STORAGE_REFUSED',
] as const;

/** The identity of an error condition, see {@link FRODO_ERROR_CODES}. */
export type FrodoErrorCode = (typeof FRODO_ERROR_CODES)[number];

export class FrodoError extends Error {
  /**
   * Every code that a `FrodoError` can carry, for a caller that keeps a table
   * keyed by code and wants to be told when the library adds one.
   */
  static readonly codes: readonly FrodoErrorCode[] = FRODO_ERROR_CODES;

  /**
   * The stable identity of the condition this error reports, if it has one.
   * It is stable across releases, unlike the message. An error that wraps
   * another `FrodoError` does not copy its code: look through `originalErrors`
   * for the condition underneath. There are two exceptions. A request that
   * failed because of its proxy carries `proxyFailure`, and the `FrodoError`
   * that wraps it is given that failure's code. A write that was not sent
   * because it carried the mask of a secret (`MASKED_VALUE_NOT_KEPT`), or a secret
   * of an export that could not be opened (`ENCRYPTED_SECRET_NOT_KEPT`), keeps its
   * code through every `FrodoError` that wraps it, so that whoever gets the
   * error can tell that nothing was written.
   */
  code?: FrodoErrorCode;
  /**
   * The state of the rate limit of the Log API, on the error that reports a request the API rejected with 429 (code
   * `LOG_API_RATE_LIMITED`), if the answer carried the `X-RateLimit-*` headers. Like `code`, it is not copied by an
   * error that wraps this one.
   */
  rateLimit?: LogApiRateLimit;
  /**
   * What the rule about saving credentials answered, on the error that refuses a save (code
   * `CREDENTIAL_STORAGE_REFUSED`). Declared, not initialised: an error that does not set it has no such property. Like
   * `code`, it is not copied by an error that wraps this one.
   */
  declare credentialStorage?: CredentialStoragePolicy;
  /**
   * The `x-forgerock-transactionid` header of the response of the request that failed, on the errors of operations
   * that set it explicitly (for example enabling the AI agent feature), where the platform's own log is the only way to
   * find the cause of a generic 500. Support asks for it. Declared, not initialised: an error that does not set it
   * has no such property. Like `code`, it is not copied by an error that wraps this one.
   */
  declare httpTransactionId?: string;
  originalErrors: Error[] = [];
  isHttpError: boolean = false;
  httpCode: string;
  httpStatus: number;
  httpMessage: string;
  httpDetail: string;
  httpErrorText: string;
  httpErrorReason: string;
  httpDescription: string;

  constructor(
    message: string,
    originalErrors: Error | Error[] = null,
    code?: FrodoErrorCode
  ) {
    super(message);
    this.name = this.constructor.name;
    if (code) this.code = code;

    if (typeof Error.captureStackTrace === 'function') {
      Error.captureStackTrace(this, this.constructor);
    } else {
      this.stack = new Error(message).stack;
    }

    if (originalErrors && Array.isArray(originalErrors)) {
      this.originalErrors = originalErrors;
    } else if (originalErrors) {
      this.originalErrors = [originalErrors as Error];
    }

    // determine if http error and set http error fields
    if (originalErrors) {
      // every view of this error says an answer the same way, also one of an error the request layer did not make
      this.originalErrors.forEach(readAnswerPrintably);
      const originalError = this.originalErrors[0];
      this.isHttpError = originalError.name === 'AxiosError';
      // the code of a FrodoError names a condition of the library, not a
      // transport error, so it never becomes the http code of the wrapper
      this.httpCode =
        originalError.name === 'FrodoError' ? undefined : originalError['code'];
      this.httpStatus = originalError['response']
        ? originalError['response'].status
        : null;
      // the answer as a message may say it: without the values of the request that it repeats and without secrets
      const answer = originalError['response']
        ? (printableAnswerOf(originalError) as Record<string, any>)
        : undefined;
      this.httpMessage = answer ? answer.message : null;
      this.httpDetail = answer ? answer.detail : null;
      this.httpErrorText = answer ? answer.error : null;
      this.httpErrorReason = answer ? answer.reason : null;
      this.httpDescription = answer ? answer.error_description : null;
    }

    // a request that failed because of its proxy: the condition is the one the
    // request reports (only the error of a request carries `proxyFailure`, so a
    // FrodoError that wraps a FrodoError copies nothing), see ProxyFailureUtils
    if (!this.code) {
      const failure = this.originalErrors
        .map((original) => original?.['proxyFailure'])
        .find((found) => FRODO_ERROR_CODES.includes(found?.code));
      if (failure) this.code = failure.code;
    }

    for (const code of [
      'MASKED_VALUE_NOT_KEPT',
      'ENCRYPTED_SECRET_NOT_KEPT',
    ] as const) {
      if (
        !this.code &&
        this.originalErrors.some(
          (original) => (original as FrodoError)?.code === code
        )
      ) {
        this.code = code;
      }
    }

    // message = `${message}${this.originalErrors.length ? ` [${this.originalErrors.length} nested error(s)]` : ''}`;

    // super.message = message;
  }

  getOriginalErrors(): Error[] {
    return this.originalErrors;
  }

  getCombinedMessage(level: number = 1): string {
    const indent = '  '.repeat(level);
    let combinedMessage = this.message || '';
    // only while the view of an error is written, which needs the head of the text: what is
    // built is counted as it is built, and the rest is left out once the budget is used up
    chargeCombinedMessageBudget(combinedMessage.length);
    this.originalErrors.forEach((originalError) => {
      if (combinedMessageBudgetSpent()) return;
      const builtBefore = combinedMessage.length;
      switch (originalError.name) {
        case 'FrodoError':
          combinedMessage +=
            `\n${indent}` +
            (originalError as FrodoError).getCombinedMessage(level + 1);
          break;

        case 'AxiosError':
          {
            const answer = (originalError as AxiosError).response
              ? (printableAnswerOf(originalError) as Record<string, any>)
              : undefined;
            combinedMessage += `\n${indent}Network error:`;
            combinedMessage += (originalError as AxiosError).config?.url
              ? `\n${indent}  URL: ${maskRequestUrl(removeUserInfo(String((originalError as AxiosError).config.url))).url}`
              : '';
            combinedMessage += (originalError as AxiosError).response?.status
              ? `\n${indent}  Status: ${(originalError as AxiosError).response.status}`
              : '';
            combinedMessage += (originalError as AxiosError).code
              ? `\n${indent}  Code: ${(originalError as AxiosError).code}`
              : '';
            combinedMessage += answer?.['error']
              ? `\n${indent}  Error: ${answer['error']}`
              : '';
            combinedMessage += answer?.['reason']
              ? `\n${indent}  Reason: ${answer['reason']}`
              : '';
            combinedMessage += answer?.['message']
              ? `\n${indent}  Message: ${answer['message']}`
              : '';
            combinedMessage += answer?.['detail']
              ? `\n${indent}  Detail: ${describeDetailOfCombinedMessage(answer['detail']) ?? (typeof answer['detail'] === 'object' ? JSON.stringify(answer['detail']) : answer['detail'])}`
              : '';
            combinedMessage += answer?.['error_description']
              ? `\n${indent}  Description: ${answer['error_description']}`
              : '';
          }
          break;

        default:
          combinedMessage += `\n${indent}` + originalError.message;
          break;
      }
      // a request that failed because of its proxy carries which proxy and what it did, see ProxyFailureUtils
      const proxyFailure = originalError['proxyFailure'];
      if (proxyFailure?.message)
        combinedMessage += `\n${indent}${proxyFailure.message}`;
      // a failed host name lookup carries what is wrong, see NetworkDiagnosisUtils
      const diagnosis = originalError['nameResolutionDiagnosis'];
      if (diagnosis?.message)
        combinedMessage += `\n${indent}${diagnosis.message}`;
      chargeCombinedMessageBudget(combinedMessage.length - builtBefore);
    });
    if (this.httpTransactionId)
      combinedMessage += `\n${indent}Transaction id: ${this.httpTransactionId}`;
    // if (this.originalErrors.slice(-1))
    //   combinedMessage += '\n  ' + this.originalErrors.slice(-1)[0].stack;
    return combinedMessage;
  }

  toString() {
    return this.getCombinedMessage();
  }

  /**
   * What `JSON.stringify` writes for this error: name, message, combined
   * message, code, the http fields, the transaction id and the original errors,
   * each written without the request configuration it holds (see
   * `describeError`). Not the enumerable properties of the object, which would
   * write the config of a request that failed.
   * @returns {Record<string, unknown>} a plain object
   */
  toJSON(): Record<string, unknown> {
    return describeError(this) as Record<string, unknown>;
  }

  /**
   * What `util.inspect` and `console.log` print for this error: the same view
   * as {@link FrodoError.toJSON}, after the stack.
   * @param {number} depth the depth that `util.inspect` has left
   * @param {InspectOptions} options the options of `util.inspect`
   * @param {typeof inspect} inspectFn `util.inspect`
   * @returns {string} the text to print
   */
  [inspect.custom](
    depth: number,
    options: InspectOptions,
    inspectFn: typeof inspect
  ): string {
    return inspectErrorView(this, depth, options, inspectFn);
  }
}

/**
 * The HTTP response of the request that failed, whether `error` is the raw `AxiosError` that a function of the api
 * layer throws or a `FrodoError` that wraps it. A `FrodoError` is followed through its first original error, at any
 * depth: that is the error it takes its own `httpStatus` from. Use this (not `error.response`) to read the answer of
 * the server in a `catch` block of code that calls an ops function: the ops function wraps a failed request in a
 * `FrodoError`, which has no `response` of its own.
 * @param {unknown} error the error that was caught
 * @returns {AxiosResponse | undefined} the response, or undefined if no error in the chain carries one
 */
export function getFailedResponse(error: unknown): AxiosResponse | undefined {
  const seen = new Set<unknown>();
  let link: unknown = error;
  while (link && typeof link === 'object' && !seen.has(link)) {
    seen.add(link);
    const { response, originalErrors } = link as {
      response?: AxiosResponse;
      originalErrors?: unknown;
    };
    if (response && typeof response === 'object') return response;
    link = Array.isArray(originalErrors) ? originalErrors[0] : undefined;
  }
  return undefined;
}

/**
 * The transaction id of the request that failed: the `x-forgerock-transactionid` header of the response, whether `error`
 * is the raw `AxiosError` of the api layer or a `FrodoError` that wraps it (see {@link getFailedResponse}). The
 * platform logs every request under this id, so it is what finds the cause behind a response that says nothing
 * ("500 Internal Server Error").
 * @param {unknown} error the error that was caught
 * @returns {string | undefined} the transaction id, or undefined if the response carries none
 */
export function getTransactionId(error: unknown): string | undefined {
  const headers = getFailedResponse(error)?.headers as
    { get?: (name: string) => unknown; [name: string]: unknown } | undefined;
  if (!headers) return undefined;
  const value =
    typeof headers.get === 'function'
      ? headers.get('x-forgerock-transactionid')
      : headers['x-forgerock-transactionid'];
  return typeof value === 'string' && value ? value : undefined;
}

/** True if `error` itself (not any wrapped cause) directly carries a 404 status. */
function hasDirect404Status(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const withStatus = error as { httpStatus?: unknown; response?: unknown };
  if (withStatus.httpStatus === 404) {
    return true;
  }
  const response = withStatus.response as { status?: unknown } | undefined;
  return !!response && response.status === 404;
}

/**
 * True only for a confirmed HTTP 404 — never for permission (403), server
 * (5xx), network/timeout, or malformed-response failures. Use this (not a
 * bare `catch` block) to decide whether a failed existence-check read means
 * "confirmed absent, safe to create" versus "the check itself failed, don't
 * guess."
 *
 * @remarks
 * Checks the error itself first (a `FrodoError.httpStatus`, or a raw
 * axios-shaped `error.response.status` — `originalErrors` can hold either,
 * see {@link FrodoError.getCombinedMessage}'s own `FrodoError`-vs-
 * `AxiosError` branching), then recurses through
 * {@link FrodoError.originalErrors} if this is a `FrodoError`. Two things
 * make the direct check alone insufficient: a `FrodoError` thrown from
 * inside another `FrodoError`'s own `catch` block (a double-wrap, e.g. a
 * read function that itself calls another read function) has no
 * `.response` of its own for the outer wrap's constructor to read a status
 * off of, so its own `httpStatus` is `null` even when the underlying
 * failure genuinely was a 404; and `FrodoError.httpStatus` itself only ever
 * reflects `originalErrors[0]` (see the constructor), so a 404 at another
 * index of a wrapped *array* of causes would otherwise be missed too.
 * Recursing checks every node in the chain, at any depth, individually.
 */
export function isNotFoundError(error: unknown): boolean {
  if (hasDirect404Status(error)) {
    return true;
  }
  if (error instanceof FrodoError) {
    return error.originalErrors.some((original) => isNotFoundError(original));
  }
  return false;
}
