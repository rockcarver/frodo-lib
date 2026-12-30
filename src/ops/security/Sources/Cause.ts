import { FrodoError } from '../../FrodoError';
import { boundedSecurityText } from '../Safety';

/** How many layers of wrapped errors are searched for the answer that failed. */
const MAX_DEPTH = 6;
/** How many errors are looked at in all, so that a wide or a cyclic chain ends. */
const MAX_NODES = 32;
/**
 * The codes of the transport that a text may name: the well-known ones of the network and of the certificate check. Any
 * other code is not printed, because a code is free text for whoever sets it and a text may hold a secret that is shaped
 * like a code. The codes of the library itself (`FrodoError.codes`) are printed too.
 */
const TRANSPORT_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ERR_NETWORK',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/**
 * A member that the object has itself and holds as a value: one that it only inherits is no answer, and an accessor is
 * never run (code that the failure carries does not run here), so its member is no answer either.
 */
function own(holder: unknown, name: string): unknown {
  if (holder === null || typeof holder !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
    ? descriptor.value
    : undefined;
}

/** True when the member is an accessor that the object has itself: reading it would run the code of the failure. */
function isOwnAccessor(holder: unknown, name: string): boolean {
  if (holder === null || typeof holder !== 'object') return false;
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  return (
    descriptor !== undefined &&
    (Object.hasOwn(descriptor, 'get') || Object.hasOwn(descriptor, 'set'))
  );
}

/**
 * True when the `FrodoError` constructor would run an accessor of the cause. It reads the name, the code and the response
 * of the first error that it wraps, the status and the data of that response and the text members of the data, and, of
 * every error that it wraps, the proxy failure and the code of it. A list that is longer than the search goes is not
 * looked at and counts as one that would.
 */
function wouldRunAccessor(cause: unknown): boolean {
  const wrapped: unknown[] = [];
  if (Array.isArray(cause)) {
    const length = own(cause, 'length');
    if (typeof length !== 'number' || length > MAX_NODES) return true;
    for (let index = 0; index < length; index++) {
      if (isOwnAccessor(cause, String(index))) return true;
      wrapped.push(own(cause, String(index)));
    }
  } else wrapped.push(cause);
  for (const error of wrapped)
    if (
      isOwnAccessor(error, 'proxyFailure') ||
      isOwnAccessor(own(error, 'proxyFailure'), 'code')
    )
      return true;
  const first = wrapped[0];
  if (['name', 'code', 'response'].some((name) => isOwnAccessor(first, name)))
    return true;
  const response = own(first, 'response');
  if (['status', 'data'].some((name) => isOwnAccessor(response, name)))
    return true;
  const data = own(response, 'data');
  return ['message', 'detail', 'error', 'reason', 'error_description'].some(
    (name) => isOwnAccessor(data, name)
  );
}

function isHttpStatus(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 599
  );
}

/** What a failure carries of the answer to the request that failed. */
interface Answer {
  status?: number;
  libraryCode?: string;
  transportCode?: string;
}

/**
 * The answer that a failure carries: the HTTP status of the first request that failed, the code that the library gave
 * the condition, and a code of the transport (for example `ECONNREFUSED`). The failure is searched through the errors it
 * wraps, a few layers deep, and only the members that each error has itself, as values, are read: an accessor is never run. A failure that says nothing of
 * these, or that cannot be read safely, carries nothing.
 */
function answerOf(failure: unknown): Answer {
  let status: number | undefined;
  let libraryCode: string | undefined;
  let transportCode: string | undefined;
  const seen = new Set<unknown>();
  const queue: { node: unknown; depth: number }[] = [
    { node: failure, depth: 0 },
  ];
  for (let at = 0; at < queue.length; at++) {
    const { node, depth } = queue[at];
    if (node === null || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    try {
      if (status === undefined) {
        const fromResponse = own(own(node, 'response'), 'status');
        const found = isHttpStatus(fromResponse)
          ? fromResponse
          : own(node, 'httpStatus');
        if (isHttpStatus(found)) status = found;
      }
      const code = own(node, 'code');
      if (typeof code === 'string') {
        if ((FrodoError.codes as readonly string[]).includes(code))
          libraryCode ??= code;
        else if (TRANSPORT_CODES.has(code)) transportCode ??= code;
      }
      const causes = own(node, 'originalErrors');
      if (depth < MAX_DEPTH && Array.isArray(causes)) {
        const length = own(causes, 'length');
        for (
          let index = 0;
          typeof length === 'number' && index < length;
          index++
        ) {
          if (queue.length >= MAX_NODES) break;
          queue.push({ node: own(causes, String(index)), depth: depth + 1 });
        }
      }
    } catch {
      // an error that cannot be read is no answer; the others are still looked at
    }
  }
  return { status, libraryCode, transportCode };
}

/**
 * True when the failure is an HTTP 404 and nothing else: it, or every failure that it wraps, answered 404. A failure that
 * wraps a 404 and another failure is not one, because the other failure would be hidden by it. A source asks it before
 * it takes a failure for a thing that the deployment does not have. Only the members that each error has itself, as
 * values, are read, a few layers deep and a few errors wide; anything that cannot be read says no.
 *
 * @param failure - What a read threw.
 * @returns True for a confirmed not-found.
 */
export function securityIsNotFound(failure: unknown): boolean {
  const budget = { left: MAX_NODES };
  const check = (node: unknown, depth: number): boolean => {
    if (node === null || typeof node !== 'object' || depth > MAX_DEPTH)
      return false;
    if (budget.left-- <= 0) return false;
    const causes = own(node, 'originalErrors');
    const length = Array.isArray(causes) ? own(causes, 'length') : 0;
    if (typeof length !== 'number') return false;
    if (
      length <= 1 &&
      (own(own(node, 'response'), 'status') === 404 ||
        own(node, 'httpStatus') === 404)
    )
      return true;
    if (length < 1 || length > MAX_NODES) return false;
    for (let index = 0; index < length; index++)
      if (!check(own(causes, String(index)), depth + 1)) return false;
    return true;
  };
  try {
    return check(failure, 0);
  } catch {
    return false;
  }
}

/**
 * The answer that a failed read carries, as a short fixed text such as ` (HTTP 404)`: the status and, when the library
 * names the condition, its code. Without a status, a code of the transport stands in. Nothing else of the failure enters
 * the text: not its message, not the body of the answer, not the URL, the host or the credential of the request. A caller
 * that has the message of the platform, ready to be shown, gives it as `said`: it follows a colon.
 */
function causeOf(failure: unknown, said?: string): string {
  const { status, libraryCode, transportCode } = answerOf(failure);
  const parts: string[] = [];
  if (status !== undefined) parts.push(`HTTP ${status}`);
  const code =
    libraryCode ?? (status === undefined ? transportCode : undefined);
  if (code) parts.push(code);
  const text = [parts.join(', '), said].filter(Boolean).join(': ');
  return text ? ` (${text})` : '';
}

/**
 * The answer that a failed read carries, as the text that {@link securityReadFailure} ends with, or an empty text.
 *
 * @internal
 */
export const securityReadCause = (failure: unknown): string => causeOf(failure);

/**
 * The message of the answer of the platform to the request that failed, as one
 * line that is cut and masked as every text of a tenant in a report is, or
 * `undefined` when there is none that can be read safely. The request is the
 * first one of the failure, followed through the errors that wrap it, and its
 * answer is read as `FrodoError` prints an answer: without the values of the
 * request that it repeats and without secrets.
 */
function platformMessageOf(failure: unknown): string | undefined {
  try {
    let request = failure;
    for (let depth = 0; depth < MAX_DEPTH && request; depth++) {
      if (own(request, 'response') !== undefined) break;
      const causes = own(request, 'originalErrors');
      request = Array.isArray(causes) ? own(causes, '0') : undefined;
    }
    if (own(request, 'response') === undefined || wouldRunAccessor(request))
      return undefined;
    const said: unknown = new FrodoError('', request as Error).httpMessage;
    if (typeof said !== 'string') return undefined;
    const line = said
      .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ')
      .trim()
      .replace(/\.+$/, '');
    return line ? boundedSecurityText(line) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The answer to a write that the platform did not take, as the end of the reason
 * of a result, such as ` (HTTP 400: Invalid attribute specified)`: the status,
 * the code of the library when it names the condition (without a status, a code
 * of the transport), and the message of the platform, on one line, cut and
 * masked. Nothing when the failure says none of these.
 *
 * @internal
 * @param failure - What the write threw.
 * @returns The text to put after the fixed reason, or an empty text.
 */
export function securityWriteFailureCause(failure: unknown): string {
  return causeOf(failure, platformMessageOf(failure));
}

/**
 * The error of a security source that could not be read. It names the read, keeps the failure as its cause (except a
 * failure with an accessor on a member that the error reads, which is left out), and ends with the answer that the failure
 * carries when it carries one (` (HTTP 404)`), so that a scan that lists the source as unreadable says why without a
 * verbose log. The text holds a number and a code and nothing else of the failure.
 *
 * @param message - What failed, as in `Error reading security session service`.
 * @param cause - What the read threw.
 * @returns The error to throw.
 */
export function securityReadFailure(
  message: string,
  cause: unknown
): FrodoError {
  const text = `${message}${causeOf(cause)}`;
  try {
    // a cause with an accessor is not kept: the constructor would run it
    return wouldRunAccessor(cause)
      ? new FrodoError(text)
      : new FrodoError(text, cause as Error);
  } catch {
    // a cause that the error cannot take (a revoked Proxy, an empty list) must not replace the fixed text
    return new FrodoError(text);
  }
}
