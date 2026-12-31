import type {
  AxiosInstance,
  AxiosRequestConfig,
  AxiosResponseHeaders,
  AxiosResponseTransformer,
} from 'axios';
import { FrodoError } from '../ops/FrodoError';

/**
 * A write answered with status 200 or 201 and a body that the API does not send
 * is not a write that was made (frodo-lib#1321): a proxy or a captive portal
 * answers a login page, or nothing, in the place of the server. Such an answer
 * ends the request with an error, which does not repeat the body.
 *
 * - A body that is not JSON (HTML, plain text, JSON that is cut off) is refused
 *   for a `PUT`, `POST`, `PATCH` and `DELETE`.
 * - An empty body is refused only for a `PUT` of the APIs that answer a `PUT`
 *   with the stored object (AM and IDM). The environment API, for one, answers
 *   some of its writes with no body at all.
 *
 * A request whose answer is judged by its status alone says so with
 * {@link ANY_ANSWER}: the install and the uninstall of an environment feature.
 *
 * It is for the resource APIs: the authentication and OAuth 2.0 endpoints have
 * answers of their own, pages included.
 */

const WRITES = ['put', 'post', 'patch', 'delete'];

/**
 * For a request whose answer is judged by its status alone, so that any body is
 * accepted: add it to the configuration of the request.
 */
export const ANY_ANSWER = { frodoAnyAnswer: true } as AxiosRequestConfig;

function guardFor(
  method: string,
  refuseEmptyPut: boolean
): AxiosResponseTransformer {
  return function (
    data: unknown,
    _headers: AxiosResponseHeaders,
    status?: number
  ) {
    if ((status !== 200 && status !== 201) || typeof data !== 'string') {
      return data;
    }
    let what: string;
    if (data === '') {
      if (refuseEmptyPut && method === 'put') what = 'an empty body';
    } else {
      // the text as it arrived: a JSON text is parsed only after this
      try {
        JSON.parse(data);
      } catch {
        what = 'a body that is not JSON';
      }
    }
    if (what) {
      throw new FrodoError(
        `The ${method.toUpperCase()} request was answered with status ${status} and ${what}: the write is not confirmed. Check that no proxy or sign-in page answers in the place of the server.`
      );
    }
    return data;
  };
}

/**
 * Refuse the answer to a write that is not an answer of the API.
 * @param {AxiosInstance} request the instance whose writes are checked
 * @param {boolean} refuseEmptyPut whether the API answers every `PUT` with a body
 */
export function attachWriteAnswerGuard(
  request: AxiosInstance,
  { refuseEmptyPut }: { refuseEmptyPut: boolean }
): void {
  const guards = new WeakSet<AxiosResponseTransformer>();
  request.interceptors.request.use((config) => {
    const method = (config.method ?? 'get').toLowerCase();
    if (
      !WRITES.includes(method) ||
      (config as { frodoAnyAnswer?: boolean }).frodoAnyAnswer
    ) {
      return config;
    }
    const transforms = [config.transformResponse ?? []].flat();
    // a request that is sent again keeps the check it has
    if (!transforms.some((transform) => guards.has(transform))) {
      const guard = guardFor(method, refuseEmptyPut);
      guards.add(guard);
      config.transformResponse = [guard, ...transforms];
    }
    return config;
  });
}
