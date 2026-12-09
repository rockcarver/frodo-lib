/**
 * Run tests
 *
 *        npm run test:only BaseApi.curlirizeAnswerWithoutBody
 *
 * With curlirize on, every failed request is printed: the status of the answer and, when the body has them, its
 * `reason`, `message`, `error` and `error_description`. The print runs inside the response interceptor, before the
 * request rejects. It read those fields of `response.data` without asking whether the answer has a body. An answer
 * whose body is `null` (the server sent the JSON text `null`) made the print itself throw a `TypeError`, and that
 * `TypeError` replaced the error of the request: the caller never saw the status of the answer (frodo-lib#1266).
 *
 * Now the print reads the fields only when there is a body, and the request rejects with its own error.
 *
 * No network and no recordings: a stub adapter rejects the way axios does for an answer outside 2xx.
 */
import { jest } from '@jest/globals';
import type { AxiosInstance } from 'axios';
import { AxiosError } from 'axios';
import StateImpl, { State } from '../shared/State';
import { failedRequestWithBody } from '../test/utils/ErrorWrapping';
import { generateAmApi } from './BaseApi';

const BASE_URL = 'http://curlirize.example.test';
const FUTURE = () => Date.now() + 60 * 60 * 1000;

type Printed = { message: any; type: string };

/** A state that prints curl commands and everything else into arrays, and holds a bearer token so that no login starts. */
function newState(): { state: State; printed: Printed[] } {
  const state = StateImpl({});
  const printed: Printed[] = [];
  state.setCurlirize(true);
  state.setCurlirizeHandler(() => undefined);
  state.setPrintHandler((message, type) => printed.push({ message, type }));
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: 'eyJ.made-up-access-token',
    token_type: 'Bearer',
    expires: FUTURE(),
    scope: 'fr:am:* fr:idm:*',
  } as any);
  return { state, printed };
}

/** An instance whose requests are all answered with the given error. */
function answering(state: State, error: AxiosError): AxiosInstance {
  return generateAmApi({
    resource: {},
    requiredScopes: [],
    state,
    requestOverride: {
      baseURL: BASE_URL,
      adapter: (async () => {
        throw error;
      }) as any,
    },
  });
}

/** Send a request and return what it rejects with. */
async function rejection(instance: AxiosInstance): Promise<any> {
  try {
    await instance.get('/sample');
  } catch (error) {
    return error;
  }
  throw new Error('the request was expected to reject');
}

/** The lines the curlirize print wrote as errors. */
const errorLines = (printed: Printed[]) =>
  printed.filter((entry) => entry.type === 'error').map((e) => e.message);

describe('curlirize: an answer without a body', () => {
  test.each([
    ['null', null],
    ['undefined', undefined],
  ])(
    '1: a body that is %s: the request rejects with its own error, not a TypeError',
    async (_name, body) => {
      const { state, printed } = newState();
      const original = failedRequestWithBody(502, body);

      const failure = await rejection(answering(state, original));

      expect(failure).not.toBeInstanceOf(TypeError);
      expect(failure).toBe(original);
      expect(failure.response.status).toBe(502);
      // the status is still printed, without the fields that a body would add
      expect(errorLines(printed)[0]).toBe('502');
    }
  );

  test('2: a request that got no answer at all rejects with its own error', async () => {
    const { state } = newState();
    const original = new AxiosError('socket hang up', 'ECONNRESET');

    const failure = await rejection(answering(state, original));

    expect(failure).toBe(original);
  });
});

describe('curlirize: an answer with a body is printed as before', () => {
  test.each([
    ['text and no fields', '<html>Bad Gateway</html>', '502'],
    ['an empty body', '', '502'],
    ['an object without the fields', {}, '502'],
    [
      'the reason and the message',
      { reason: 'Bad Gateway', message: 'upstream refused' },
      '502 Bad Gateway - upstream refused',
    ],
    [
      'the error and its description',
      { error: 'invalid_request', error_description: 'missing parameter' },
      '502 - invalid_request - missing parameter',
    ],
  ])('3: %s', async (_name, body, line) => {
    const { state, printed } = newState();
    const original = failedRequestWithBody(502, body);

    const failure = await rejection(answering(state, original));

    expect(failure).toBe(original);
    expect(errorLines(printed)[0]).toBe(line);
  });
});
