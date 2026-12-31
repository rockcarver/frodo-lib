/**
 * A write answered 200 with a body that is not an answer of the API is a failed
 * write (frodo-lib#1321). No sockets: the answers come from an axios adapter.
 *
 * Run with:
 *
 *        npm run test:only -- src/api/WriteAnswerGuard.unit.test.ts
 */
import util from 'util';
import { AxiosRequestConfig } from 'axios';
import { frodo } from '../index';
import {
  generateAmApi,
  generateEnvApi,
  generateIdmApi,
  generateOauth2Api,
} from './BaseApi';

const PAGE = '<html>login page MARKER-OF-THE-BODY</html>';

const state = frodo.createInstance({
  host: 'https://frodo.example.com/am',
  bearerToken: 'made-up',
  cookieName: 'iPlanetDirectoryPro',
  cookieValue: 'made-up',
}).state;

/** Every request is answered with this body and status. */
function answering(data: unknown, status = 200): AxiosRequestConfig {
  return {
    adapter: async (config) => ({
      data,
      status,
      statusText: 'OK',
      headers: {},
      config,
    }),
  };
}

const am = (requestOverride: AxiosRequestConfig) =>
  generateAmApi({
    resource: {},
    requestOverride,
    requiredScopes: [],
    anonymous: true,
    state,
  });
const idm = (requestOverride: AxiosRequestConfig) =>
  generateIdmApi({ requestOverride, requiredScopes: [], state });
const env = (requestOverride: AxiosRequestConfig) =>
  generateEnvApi({
    resource: {},
    requestOverride,
    requiredScopes: [],
    state,
  });

const URL = 'https://frodo.example.com/openidm/config/x';

describe('the answer to a write', () => {
  test.each(['put', 'post', 'patch', 'delete'])(
    '%s answered 200 with a page is an error that does not repeat the page',
    async (method) => {
      for (const api of [am, idm, env]) {
        const failure = await api(answering(PAGE))
          .request({ method, url: URL })
          .then(
            () => undefined,
            (error: Error) => error
          );
        expect(failure.message).toContain('status 200 and a body that is not');
        expect(util.inspect(failure, { depth: null })).not.toContain('MARKER');
        expect(JSON.stringify(failure)).not.toContain('MARKER');
      }
    }
  );

  test.each(['{"_id": "x"', '  '])(
    'a body %j is not JSON',
    async (body: string) => {
      await expect(idm(answering(body, 201)).put(URL, {})).rejects.toThrow(
        'a body that is not JSON'
      );
    }
  );

  test('an empty body is no answer to a PUT of AM or IDM', async () => {
    for (const api of [am, idm]) {
      await expect(api(answering('')).put(URL, {})).rejects.toThrow(
        'an empty body'
      );
    }
  });

  test('an empty body answers what the API answers that way', async () => {
    await expect(env(answering('')).put(URL, {})).resolves.toBeDefined();
    await expect(env(answering('')).post(URL, {})).resolves.toBeDefined();
    await expect(env(answering('')).delete(URL)).resolves.toBeDefined();
    await expect(am(answering('')).post(URL, {})).resolves.toBeDefined();
    await expect(idm(answering('')).delete(URL)).resolves.toBeDefined();
    await expect(idm(answering('', 204)).put(URL, {})).resolves.toBeDefined();
  });

  test.each([
    ['{"a":1}', { a: 1 }],
    ['[1]', [1]],
    ['"text"', 'text'],
    ['null', null],
  ])('JSON %s is the answer', async (body, expected) => {
    expect((await idm(answering(body)).put(URL, {})).data).toEqual(expected);
  });

  test('a read and an OAuth 2.0 request may be answered with a page', async () => {
    expect((await idm(answering(PAGE)).get(URL)).data).toBe(PAGE);
    const oauth2 = generateOauth2Api({
      resource: {},
      requestOverride: answering(PAGE),
      authenticate: false,
      state,
    });
    expect((await oauth2.post(URL, '')).data).toBe(PAGE);
  });
});
