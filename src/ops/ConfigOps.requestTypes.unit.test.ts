/**
 * Unit tests for request types and request forms in a full configuration export and import.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.requestTypes
 *
 * A full export holds every request type and every request form of its own, so it asks for no form of a type, and a full import
 * writes each form once: not as a dependency of its type as well. The HTTP layer (`BaseApi`) is replaced by a fake IGA tenant
 * that serves one request type and records every request. No recording, no tenant.
 */
import { jest } from '@jest/globals';

const requests: string[] = [];
const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};
const type = { id: 'zion-type', displayName: 'Zion type', custom: true };
const form = {
  id: 'zion-form',
  name: 'Zion form',
  type: 'request',
  categories: { operation: 'create', requestType: type.id },
  form: {},
  assignments: [{ formId: 'zion-form', objectId: `requestType/${type.id}` }],
};

function answer(method: string, url: string, body?: unknown) {
  const path = url.replace(/^https:\/\/[^/]+/, '');
  requests.push(`${method} ${decodeURIComponent(path)}`);
  if (
    method === 'GET' &&
    path.startsWith('/iga/governance/requestTypes?_queryFilter=true')
  ) {
    return { data: { ...empty, result: [type], resultCount: 1 } };
  }
  return {
    data: method === 'PUT' || method === 'POST' ? (body ?? {}) : { ...empty },
  };
}

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string, body?: unknown) => answer('POST', url, body),
  put: async (url: string, body?: unknown) => answer('PUT', url, body),
  patch: async (url: string, body?: unknown) => answer('PATCH', url, body),
  delete: async (url: string) => answer('DELETE', url),
  request: async (config: { method?: string; url: string; data?: unknown }) =>
    answer((config.method ?? 'GET').toUpperCase(), config.url, config.data),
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
const { exportFullConfiguration, importFullConfiguration } =
  await import('./ConfigOps');

function newState() {
  const state = State({});
  state.setHost('https://openam-matrix.example.com/am');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setIsIGA(true);
  state.setPrintHandler(() => undefined);
  state.setCreateProgressHandler(() => 'indicator');
  state.setUpdateProgressHandler(() => undefined);
  state.setStopProgressHandler(() => undefined);
  return state;
}

const dynamicOnly = { includeStatic: false, includeDynamic: true };

beforeEach(() => {
  requests.length = 0;
});

test('a full export asks for no request form of a request type', async () => {
  const exported = await exportFullConfiguration({
    options: {
      useStringArrays: false,
      noDecode: false,
      coords: true,
      includeDefault: false,
      includeActiveValues: false,
      includeReadOnly: false,
      onlyRealm: false,
      onlyGlobal: true,
      onlyCustom: false,
      ...dynamicOnly,
    } as never,
    resultCallback: () => undefined,
    state: newState(),
  });
  expect(Object.keys(exported.global.requestType)).toEqual([type.id]);
  expect(
    requests.filter(
      (request) =>
        request.includes(`requestType/${type.id}`) ||
        request.includes('categories/requestType')
    )
  ).toEqual([]);
});

test('a full import writes each request form once', async () => {
  await importFullConfiguration({
    importData: {
      meta: {},
      global: {
        requestType: { [type.id]: { ...type } },
        requestForm: { [form.id]: JSON.parse(JSON.stringify(form)) },
      },
      realm: {},
    } as never,
    options: {
      reUuidJourneys: false,
      reUuidScripts: false,
      reUuidCustomNodes: false,
      cleanServices: false,
      includeDefault: false,
      includeActiveValues: true,
      source: '',
      onlyCustom: false,
      ...dynamicOnly,
    } as never,
    resultCallback: () => undefined,
    state: newState(),
  });
  expect(
    requests.filter((request) =>
      request.startsWith(`PUT /iga/governance/requestForms/${form.id}`)
    )
  ).toHaveLength(1);
});
