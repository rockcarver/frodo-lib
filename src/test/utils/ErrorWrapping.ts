import { expect } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import { FrodoError } from '../../ops/FrodoError';

/**
 * A failed request the way the API layer lets it escape: an `AxiosError` with a response.
 * @param {number} status HTTP status of the response
 * @param {Record<string, string>} headers headers of the response
 * @returns {AxiosError} the error an API function rejects with
 */
export function failedRequest(
  status = 500,
  headers: Record<string, string> = {}
): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
    config,
    undefined,
    {
      status,
      statusText: 'sample status',
      headers,
      config,
      data: { message: 'sample failure' },
    }
  );
}

/**
 * A failed request whose answer carries the body you give, whatever it is: an object that lacks the field a handler
 * reads, text, `null`, a field that is not text. The answer exists, so the error has a `response`.
 * @param {number} status HTTP status of the response
 * @param {unknown} data body of the response
 * @returns {AxiosError} the error an API function rejects with
 */
export function failedRequestWithBody(
  status: number,
  data: unknown
): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
    config,
    undefined,
    { status, statusText: 'sample status', headers: {}, config, data }
  );
}

/**
 * The answers that say "Invalid attribute specified." and do not carry the list of the valid attributes that the repair
 * of an import reads (`detail.validAttributes`): no detail, a detail that is `null` or text, a detail without the list,
 * a list that is not an array. Each row is a name for the test title and the body of the answer.
 */
export const INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST: [string, unknown][] = [
  ['no detail', { message: 'Invalid attribute specified.' }],
  ['a null detail', { message: 'Invalid attribute specified.', detail: null }],
  [
    'a detail that is text',
    { message: 'Invalid attribute specified.', detail: 'see the log' },
  ],
  [
    'a detail without the list',
    { message: 'Invalid attribute specified.', detail: {} },
  ],
  [
    'a list that is not an array',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: '_type,script' },
    },
  ],
];

/** A list with a hole at its end: `['_type', <empty>]`. */
function listWithAHole(): string[] {
  const list = ['_type'];
  list.length = 2;
  return list;
}

/** A detail whose list is behind a getter. Nothing may run the getter: the list of an answer is data. */
function detailWithGetter(get: () => unknown): object {
  const detail = {};
  Object.defineProperty(detail, 'validAttributes', { enumerable: true, get });
  return detail;
}

/** A proxy that was revoked: every read of it throws a `TypeError`. */
function revokedProxy(): object {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
}

/**
 * The answers that say "Invalid attribute specified." and carry a list that a repair must NOT use, although the list is
 * there: a repair removes every attribute that is not in the list and sends the object again, so a list that names no
 * attribute (empty), a list with a member that is not a name, a list with a hole, and a list that the answer does not
 * own as data (inherited, behind a getter, behind a revoked proxy) would write the object with nothing of what the
 * caller sent (frodo-lib#1275). Each row is a name for the test title and the body of the answer.
 */
export const INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST: [
  string,
  unknown,
][] = [
  [
    'an empty list',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: [] },
    },
  ],
  [
    'a list with a number',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: ['_type', 5] },
    },
  ],
  [
    'a list with null',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: ['_type', null] },
    },
  ],
  [
    'a list with an object',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: ['_type', { name: 'script' }] },
    },
  ],
  [
    'a list with a hole',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: listWithAHole() },
    },
  ],
  [
    'a list of holes only',
    {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: new Array(3) },
    },
  ],
  [
    'a list that the detail inherits from its prototype',
    {
      message: 'Invalid attribute specified.',
      detail: Object.create({ validAttributes: ['_type', 'script'] }),
    },
  ],
  [
    'a list behind a getter',
    {
      message: 'Invalid attribute specified.',
      detail: detailWithGetter(() => ['_type', 'script']),
    },
  ],
  [
    'a list behind a getter that throws',
    {
      message: 'Invalid attribute specified.',
      detail: detailWithGetter(() => {
        throw new Error('getter of the detail');
      }),
    },
  ],
  [
    'a detail that is a revoked proxy',
    { message: 'Invalid attribute specified.', detail: revokedProxy() },
  ],
];

/**
 * The body of the answer "Invalid attribute specified." with the list of valid attributes you give.
 * @param {unknown} validAttributes the list of the answer, whatever it is
 * @returns {{ message: string; detail: { validAttributes: unknown } }} the body of the answer
 */
export function invalidAttributeBody(validAttributes: unknown): {
  message: string;
  detail: { validAttributes: unknown };
} {
  return {
    message: 'Invalid attribute specified.',
    detail: { validAttributes },
  };
}

/**
 * Lists of valid attributes that name attributes, but none that the objects of the module tests have (an `_id`, a
 * `_type`, a `unknownAttribute` and the attributes `clientId`, `script`, `entryNodeId`, `clientName` and the like): a
 * repair that cuts the object down to these lists would send it with nothing but its `_id` and `_type`, or with
 * nothing at all (frodo-lib#1275). Each row is a name for the test title and the list. The names `__proto__`,
 * `constructor` and `toString` are names that an object has through its prototype, never as members of its own.
 */
export const VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT: [
  string,
  string[],
][] = [
  ['a list of other names', ['other']],
  ['the id only', ['_id']],
  ['the id and the type', ['_id', '_type']],
  ['the id, the type and the revision', ['_id', '_type', '_rev']],
  ['an empty name', ['']],
  ['__proto__', ['__proto__']],
  ['constructor', ['constructor']],
  ['toString, a name that only the prototype has', ['toString']],
  [
    'a very long list of other names',
    Array.from({ length: 20000 }, (_, i) => `attribute${i}`),
  ],
];

/**
 * Assert that a promise rejects with the `FrodoError` of the `catch` of an ops function: the message names the
 * operation, the cause is attached in `originalErrors`, and the HTTP details of the cause are readable on it.
 * A function that returns the promise of the API layer from a `try` block without `await` fails this check, because
 * its `catch` never runs and the raw `AxiosError` reaches the caller.
 * @param {Promise<unknown>} promise the promise returned by the ops function
 * @param {string} message the message of the `FrodoError` thrown by the `catch`
 * @param {Error} cause the error the mocked function rejected with, or the error that was raised inside the function
 * @param {number} wrappers number of `FrodoError`s between the caller and the cause: 1 when the function calls the
 * API layer itself, 2 when it calls another ops function that wraps the failure in its own `FrodoError` first
 */
export async function expectWrappedFailure(
  promise: Promise<unknown>,
  message: string,
  cause: Error,
  wrappers = 1
): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FrodoError);
  expect(error).not.toBe(cause);
  const wrapped = error as FrodoError;
  expect(wrapped.message).toBe(message);
  let inner: Error = wrapped;
  let innermost: FrodoError = wrapped;
  for (let level = 1; level <= wrappers; level++) {
    expect(inner).toBeInstanceOf(FrodoError);
    innermost = inner as FrodoError;
    expect(innermost.originalErrors).toHaveLength(1);
    inner = innermost.originalErrors[0];
  }
  expect(inner).toBe(cause);
  if (cause instanceof AxiosError) {
    // the FrodoError that wraps the request failure carries its HTTP details
    expect(innermost.isHttpError).toBe(true);
    expect(innermost.httpStatus).toBe(cause.response.status);
  }
}
