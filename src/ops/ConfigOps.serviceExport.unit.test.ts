/**
 * Unit tests for the services of a full configuration export.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.serviceExport
 *
 * A service whose id is not a plain name is never put into a request path, so it
 * cannot be read. With a result callback the full export leaves only that one
 * service out, names it in one error and keeps every other service of the realm
 * (https://github.com/rockcarver/frodo-lib/issues/1407). Without one the services
 * section fails, as the other sections do.
 *
 * The tests replace the HTTP layer (`BaseApi`) with a fake classic tenant that has
 * one realm and lists the same three services in the realm and globally, one of
 * them with a `;` in its id, and answers 200 with an empty result to everything
 * else. No recording, no tenant.
 */
import { jest } from '@jest/globals';

const requests: string[] = [];
const ODD = 'a;b';
const SERVICES = ['first', ODD, 'third'];
const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

function page(result: unknown[]) {
  return { data: { ...empty, result, resultCount: result.length } };
}

function answer(method: string, url: string) {
  requests.push(`${method} ${url}`);
  if (url.includes('/global-config/realms')) {
    return page([
      { _id: 'L2FscGhh', name: 'alpha', parentPath: '/', active: true },
    ]);
  }
  if (url.includes('/services?_action=nextdescendents')) {
    return page(
      SERVICES.map((_id) => ({ _id, _type: { _id, name: `Service ${_id}` } }))
    );
  }
  const read = /\/services\/([^/?]+)$/.exec(url);
  if (method === 'GET' && read) {
    return { data: { _id: read[1], _type: { _id: read[1] } } };
  }
  return { data: { ...empty } };
}

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string) => answer('POST', url),
  put: async (url: string) => answer('PUT', url),
  patch: async (url: string) => answer('PATCH', url),
  delete: async (url: string) => answer('DELETE', url),
  request: async (config: { method?: string; url: string }) =>
    answer((config.method ?? 'GET').toUpperCase(), config.url),
  defaults: { headers: { common: {} } },
  interceptors: {
    request: { use: jest.fn() },
    response: { use: jest.fn() },
  },
});
jest.unstable_mockModule('../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { default: State } = await import('../shared/State');
const { exportFullConfiguration } = await import('./ConfigOps');

function newState() {
  const state = State({});
  state.setHost('https://tenant.example.com/am');
  state.setDeploymentType('classic');
  state.setRealm('/alpha');
  return state;
}

const exportOptions = {
  useStringArrays: true,
  noDecode: false,
  coords: true,
  includeDefault: false,
  includeActiveValues: true,
  target: '',
  includeReadOnly: false,
  onlyRealm: false,
  onlyGlobal: false,
  onlyCustom: false,
  includeStatic: true,
  includeDynamic: false,
};

/** Every message of an error and of the errors below it. */
function messagesOf(error: any): string[] {
  return [
    error?.message,
    ...(error?.originalErrors ?? []).flatMap(messagesOf),
  ].filter(Boolean);
}

beforeEach(() => {
  requests.length = 0;
});

describe('exportFullConfiguration with a service id that is not a plain id', () => {
  test('with a result callback only that service is left out, of the realm and globally, and each is named', async () => {
    const errors: string[] = [];

    const result = await exportFullConfiguration({
      options: exportOptions,
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
      state: newState(),
    });

    expect(Object.keys(result.global.service)).toEqual(['first', 'third']);
    expect(Object.keys(result.realm['root-alpha'].service)).toEqual([
      'first',
      'third',
    ]);
    expect(errors.filter((message) => message.includes(ODD))).toEqual([
      `Unable to retrieve data for service '${ODD}'`,
      `Unable to retrieve data for service '${ODD}'`,
    ]);
    expect(errors.filter((message) => message.includes('Services'))).toEqual(
      []
    );
    // the refused id is in no request
    expect(requests.filter((request) => request.includes(ODD))).toEqual([]);
  });

  test('without a result callback the section fails and names the service', async () => {
    const error = await exportFullConfiguration({
      options: exportOptions,
      resultCallback: undefined,
      state: newState(),
    }).then(
      () => undefined,
      (e) => e
    );

    expect(error.message).toBe('Error Exporting Services');
    expect(messagesOf(error)).toContain(
      `Unable to retrieve data for service '${ODD}'`
    );
  });
});
