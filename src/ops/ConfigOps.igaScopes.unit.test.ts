/**
 * Unit tests for IGA scopes in a full configuration export and import.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.igaScopes
 *
 * Scopes are assumed to be dynamic configuration: nothing says that a promotion carries
 * them, and the six other IGA objects (certification templates, events, glossary schemas,
 * request forms, request types and workflows) are all handled under `includeDynamic`. A
 * configuration type is static only if a promotion carries it, and dynamic otherwise
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0015-static-configuration-is-what-a-promotion-carries-and-everything-else-is-dynamic.md),
 * so a full export and a full import handle scopes under `includeDynamic` and never under
 * `includeStatic`. Without `includeDynamic` nothing about scopes is requested, and a tenant
 * that is not an IGA tenant is never asked for them. If a promotion does carry scopes, the
 * gates and these tests change together.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake IGA tenant that serves one scope
 * and records every request. No recording, no tenant.
 */
import { jest } from '@jest/globals';

type Request = { method: string; path: string; body?: any };
const requests: Request[] = [];
const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

/** the one scope that the fake tenant holds */
const scopeA = {
  id: 'zion-scope',
  name: 'Zion scope',
  description: 'the scope that the tenant holds',
  status: 'active',
  sourceCondition: { user: { version: 'v2', filter: {} } },
  targetCondition: {},
};

const SCOPE_PATH = '/iga/governance/scope';

function answer(method: string, url: string, body?: any) {
  const path = url.replace(/^https:\/\/[^/]+/, '');
  requests.push({ method, path, body });
  if (method === 'GET' && path.startsWith(`${SCOPE_PATH}?`)) {
    return { data: { ...empty, result: [scopeA], resultCount: 1 } };
  }
  if (method === 'GET' && path === `${SCOPE_PATH}/${scopeA.id}`) {
    return { data: scopeA };
  }
  return {
    data: method === 'PUT' || method === 'POST' ? (body ?? {}) : { ...empty },
  };
}

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string, body?: any) => answer('POST', url, body),
  put: async (url: string, body?: any) => answer('PUT', url, body),
  patch: async (url: string, body?: any) => answer('PATCH', url, body),
  delete: async (url: string) => answer('DELETE', url),
  request: async (config: { method?: string; url: string; data?: any }) =>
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

// caches are kept per host for the life of the process: every state has a host of its own
let hostCounter = 0;
function newState(isIGA: boolean) {
  hostCounter += 1;
  const state = State({});
  state.setHost(`https://tenant-${hostCounter}.example.com/am`);
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setIsIGA(isIGA);
  state.setPrintHandler(() => undefined);
  state.setCreateProgressHandler(() => 'indicator');
  state.setUpdateProgressHandler(() => undefined);
  state.setStopProgressHandler(() => undefined);
  return state;
}

const exportOptions = {
  useStringArrays: false,
  noDecode: false,
  coords: true,
  includeDefault: false,
  includeActiveValues: false,
  target: undefined as string,
  includeReadOnly: false,
  onlyRealm: false,
  onlyGlobal: true,
  onlyCustom: false,
};
const importOptions = {
  reUuidJourneys: false,
  reUuidScripts: false,
  reUuidCustomNodes: false,
  cleanServices: false,
  includeDefault: false,
  includeActiveValues: true,
  source: '',
  onlyCustom: false,
};

/** the four combinations of the two options, and whether scopes are handled under each */
const COMBINATIONS: [string, object, boolean][] = [
  ['neither option given (everything)', {}, true],
  [
    'static only (includeStatic true, includeDynamic false)',
    { includeStatic: true, includeDynamic: false },
    false,
  ],
  [
    'dynamic only (includeStatic false, includeDynamic true)',
    { includeStatic: false, includeDynamic: true },
    true,
  ],
  [
    'neither static nor dynamic',
    { includeStatic: false, includeDynamic: false },
    false,
  ],
];

const scopeRequests = () =>
  requests.filter((r) => r.path.startsWith(SCOPE_PATH));

beforeEach(() => {
  requests.length = 0;
});

describe('exportFullConfiguration', () => {
  async function runExport(isIGA: boolean, flags: object = {}) {
    return exportFullConfiguration({
      options: { ...exportOptions, ...flags } as never,
      resultCallback: () => undefined,
      state: newState(isIGA),
    });
  }

  test.each(COMBINATIONS)(
    'IGA tenant, %s: scopes are asked for only when dynamic configuration is included',
    async (_label, flags, handled) => {
      const exported = await runExport(true, flags);

      if (handled) {
        expect(scopeRequests().map((r) => `${r.method} ${r.path}`)).toEqual([
          `GET ${SCOPE_PATH}?_queryFilter=true&_pageSize=10000&_pagedResultsOffset=0`,
        ]);
        expect(exported.global.scope).toEqual({ [scopeA.id]: scopeA });
      } else {
        expect(scopeRequests()).toEqual([]);
        expect(exported.global.scope).toBeUndefined();
      }
    }
  );

  test('neither static nor dynamic: nothing is asked', async () => {
    await runExport(true, { includeStatic: false, includeDynamic: false });
    expect(requests).toEqual([]);
  });

  test('a tenant that is not an IGA tenant is not asked for scopes', async () => {
    const exported = await runExport(false);

    expect(scopeRequests()).toEqual([]);
    expect(exported.global.scope).toBeUndefined();
  });
});

describe('importFullConfiguration', () => {
  /** the scope as the file holds it: another description than the tenant has, so that the import writes it */
  const edited = { ...scopeA, description: 'the scope as the file holds it' };

  async function runImport(
    isIGA: boolean,
    flags: object = {},
    global: Record<string, unknown> = { scope: { [edited.id]: edited } }
  ) {
    const errors: string[] = [];
    await importFullConfiguration({
      importData: { meta: {}, global, realm: {} } as never,
      options: { ...importOptions, ...flags } as never,
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
      state: newState(isIGA),
    });
    return errors;
  }

  test.each(COMBINATIONS)(
    'IGA tenant, %s: scopes are written only when dynamic configuration is included',
    async (_label, flags, handled) => {
      const errors = await runImport(true, flags);

      expect(errors).toEqual([]);
      if (handled) {
        expect(scopeRequests().map((r) => `${r.method} ${r.path}`)).toEqual([
          `GET ${SCOPE_PATH}/${scopeA.id}`,
          `PUT ${SCOPE_PATH}/${scopeA.id}`,
        ]);
        expect(
          scopeRequests().find((r) => r.method === 'PUT').body.description
        ).toBe(edited.description);
      } else {
        expect(scopeRequests()).toEqual([]);
      }
    }
  );

  test('neither static nor dynamic: nothing is asked and nothing is written', async () => {
    const errors = await runImport(true, {
      includeStatic: false,
      includeDynamic: false,
    });

    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
  });

  test('an IGA tenant and a file without the scope key: scopes are not asked for', async () => {
    const errors = await runImport(true, {}, {});

    expect(errors).toEqual([]);
    expect(scopeRequests()).toEqual([]);
  });

  test('a tenant that is not an IGA tenant does not write the scopes of the file', async () => {
    const errors = await runImport(false);

    expect(errors).toEqual([]);
    expect(scopeRequests()).toEqual([]);
  });
});
