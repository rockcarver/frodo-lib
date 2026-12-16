import { FrodoError } from '../../FrodoError';

/** How many layers of wrapped errors are searched for the answer that failed. */
const MAX_DEPTH = 6;
/** How many errors are looked at in all, so that a wide or a cyclic chain ends. */
const MAX_NODES = 32;
/** The shape of a code (a library error code, or a transport code such as `ECONNREFUSED`), never a sentence. */
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{2,39}$/;

/** A member that the object has itself: one that it only inherits is no answer. */
function own(holder: unknown, name: string): unknown {
  return holder !== null &&
    typeof holder === 'object' &&
    Object.hasOwn(holder, name)
    ? (holder as Record<string, unknown>)[name]
    : undefined;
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
 * wraps, a few layers deep, and only the members that each error has itself are read. A failure that says nothing of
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
      if (typeof code === 'string' && CODE_SHAPE.test(code)) {
        if ((FrodoError.codes as readonly string[]).includes(code))
          libraryCode ??= code;
        else transportCode ??= code;
      }
      const causes = own(node, 'originalErrors');
      if (depth < MAX_DEPTH && Array.isArray(causes)) {
        for (let index = 0; index < causes.length; index++) {
          if (queue.length >= MAX_NODES) break;
          queue.push({ node: causes[index], depth: depth + 1 });
        }
      }
    } catch {
      // an error that cannot be read is no answer; the others are still looked at
    }
  }
  return { status, libraryCode, transportCode };
}

/**
 * The HTTP status of the first request that failed, as a failure carries it, or undefined when it carries none. A source
 * asks it to tell a confirmed 404 from every other failure.
 *
 * @param failure - What a read threw.
 * @returns The status, a whole number from 100 to 599.
 */
export function securityFailureStatus(failure: unknown): number | undefined {
  return answerOf(failure).status;
}

/**
 * The answer that a failed read carries, as a short fixed text such as ` (HTTP 404)`: the status and, when the library
 * names the condition, its code. Without a status, a code of the transport stands in. Nothing else of the failure enters
 * the text: not its message, not the body of the answer, not the URL, the host or the credential of the request.
 */
function causeOf(failure: unknown): string {
  const { status, libraryCode, transportCode } = answerOf(failure);
  const parts: string[] = [];
  if (status !== undefined) parts.push(`HTTP ${status}`);
  const code =
    libraryCode ?? (status === undefined ? transportCode : undefined);
  if (code) parts.push(code);
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/**
 * The error of a security source that could not be read. It names the read, keeps the failure as its cause, and ends
 * with the answer that the failure carries when it carries one (` (HTTP 404)`), so that a scan that lists the source as
 * unreadable says why without a verbose log. The text holds a number and a code and nothing else of the failure.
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
    return new FrodoError(text, cause as Error);
  } catch {
    // a cause that the error cannot take (a revoked Proxy, an empty list) must not replace the fixed text
    return new FrodoError(text);
  }
}
