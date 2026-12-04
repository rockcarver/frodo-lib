/**
 * Unit tests for the deep delete of connectors (`deleteConnectors` with `deep`, and `deleteConnector` with `deep`): the mappings
 * of a connector are deleted before the connector.
 *
 * https://github.com/rockcarver/frodo-lib/issues/1188: `deleteConnectors` looked the mappings up by the id of the connector, which
 * is `provisioner.openicf/<name>`, and the mappings name a connector without the prefix (`system/<name>/account`), so it found none
 * and a deep delete left every mapping behind. It looks them up by the name now, as `deleteConnector` does.
 *
 * Run with:
 *
 *        npm run test:only src/ops/ConnectorOps.deleteDeep
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake IDM that keeps the configuration in memory and records every request, so the
 * real api layer and the real ops layers run, and nothing here needs a tenant or a recording. The legacy mappings live in the one
 * `sync` document, as they do on a tenant: each removal reads the document that the removal before it wrote. The fake asks the
 * request path guard (`assertRequestPath`, the function that every instance of the library calls) before it records a request,
 * so a request that the guard refuses never reaches the fake IDM. The mappings of a connector are deleted BEFORE the request that
 * deletes the connector, which is the first one that carries its id in a path: the deep delete asks the guard about that path
 * first (`assertPathBeforeWrites`), and the tests show that a connector id that leaves its route deletes no mapping.
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** the configuration of the fake IDM, by id */
let store: Map<string, Record<string, any>>;
/** the delete of this id answers with a server error */
let failingDeletes: Set<string>;

const IDM = 'https://openam-matrix.example.com/openidm';

function newStore() {
  const entries: Record<string, any>[] = [
    // two connectors and the info provider, which is not a connector
    { _id: 'provisioner.openicf/A', name: 'A' },
    { _id: 'provisioner.openicf/B', name: 'B' },
    { _id: 'provisioner.openicf.connectorinfoprovider', connectorRef: [] },
    // the legacy mappings: two of connector A, one of connector B, and one of no connector
    {
      _id: 'sync',
      mappings: [
        {
          name: 'sysA_managedUser',
          source: 'system/A/account',
          target: 'managed/user',
        },
        {
          name: 'managedUser_sysA',
          source: 'managed/user',
          target: 'system/A/account',
        },
        {
          name: 'sysB_managedUser',
          source: 'system/B/account',
          target: 'managed/user',
        },
        {
          name: 'managedUser_managedRole',
          source: 'managed/user',
          target: 'managed/role',
        },
      ],
    },
    // the new-style mappings: one of connector A, one of connector B
    {
      _id: 'mapping/sysA_group',
      name: 'sysA_group',
      source: 'system/A/group',
      target: 'managed/group',
    },
    {
      _id: 'mapping/sysB_group',
      name: 'sysB_group',
      source: 'system/B/group',
      target: 'managed/group',
    },
  ];
  return new Map(entries.map((entry) => [entry._id, entry]));
}

function serverError(status: number) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { code: status, message: 'failed' } },
  });
}

function generate() {
  const configId = (url: string) =>
    decodeURIComponent(new URL(url).pathname.slice('/openidm/config/'.length));
  return {
    get: async (url: string) => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'GET', url });
      const parsed = new URL(url);
      const filter = parsed.searchParams.get('_queryFilter');
      if (filter) {
        const prefix = /^_id sw '(.*)'$/.exec(filter)[1];
        return {
          data: {
            result: [...store.values()].filter((entry) =>
              entry._id.startsWith(prefix)
            ),
          },
        };
      }
      const entry = store.get(configId(url));
      if (!entry) throw serverError(404);
      return { data: entry };
    },
    put: async (url: string, body: Record<string, any>) => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'PUT', url });
      store.set(configId(url), { ...body, _id: configId(url) });
      return { data: store.get(configId(url)) };
    },
    post: async (url: string) => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'POST', url });
      return { data: {} };
    },
    patch: async (url: string) => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'PATCH', url });
      return { data: {} };
    },
    delete: async (url: string) => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'DELETE', url });
      const id = configId(url);
      if (failingDeletes.has(id)) throw serverError(500);
      const entry = store.get(id);
      if (!entry) throw serverError(404);
      store.delete(id);
      return { data: { _id: id } };
    },
  };
}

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

const refusal = await import('../api/RequestPathRefusal');
const { default: ConnectorOps } = await import('./ConnectorOps');
const { FrodoError } = await import('./FrodoError');
const { default: State } = await import('../shared/State');

const state = State({});
state.setHost('https://openam-matrix.example.com/am');
state.setDeploymentType('cloud');
state.setRealm('alpha');
const connectors = ConnectorOps(state);

const deletes = () =>
  calls.filter((call) => call.method === 'DELETE').map((call) => call.url);
const syncNames = () =>
  (store.get('sync').mappings as { name: string }[]).map(({ name }) => name);
const indexOf = (method: string, url: string) =>
  calls.findIndex((call) => call.method === method && call.url === url);

beforeEach(() => {
  calls.length = 0;
  store = newStore();
  failingDeletes = new Set();
});

describe('deleteConnectors with deep', () => {
  test('deletes the legacy and the new-style mappings of every connector, then the connector', async () => {
    const result = await connectors.deleteConnectors(true);

    expect(result.map(({ _id }) => _id)).toEqual([
      'provisioner.openicf/A',
      'provisioner.openicf/B',
    ]);
    // what is left: the info provider, and the mapping that no connector owns
    expect([...store.keys()].sort()).toEqual([
      'provisioner.openicf.connectorinfoprovider',
      'sync',
    ]);
    expect(syncNames()).toEqual(['managedUser_managedRole']);
    expect(deletes()).toEqual([
      `${IDM}/config/mapping/sysA_group`,
      `${IDM}/config/provisioner.openicf/A`,
      `${IDM}/config/mapping/sysB_group`,
      `${IDM}/config/provisioner.openicf/B`,
    ]);
  });

  test('looks the mappings up by the name of the connector: both mappings of the first connector go, the second removal reads what the first wrote', async () => {
    await connectors.deleteConnectors(true);

    // the document of the legacy mappings is written once for each legacy mapping that goes (A has two, B has one), and each
    // write holds what the read before it returned minus one entry
    const writes = calls.filter(
      (call) => call.method === 'PUT' && call.url === `${IDM}/config/sync`
    );
    expect(writes).toHaveLength(3);
    // every removal of a legacy mapping reads the document first: the second one reads the document that the first one wrote
    const syncReads = calls
      .map((call, index) => ({ call, index }))
      .filter(
        ({ call }) => call.method === 'GET' && call.url === `${IDM}/config/sync`
      );
    const syncWrites = calls
      .map((call, index) => ({ call, index }))
      .filter(
        ({ call }) => call.method === 'PUT' && call.url === `${IDM}/config/sync`
      );
    // the reads that belong to the removals are the ones right before a write
    for (const { index } of syncWrites) {
      expect(calls[index - 1]).toEqual({
        method: 'GET',
        url: `${IDM}/config/sync`,
      });
    }
    expect(syncReads.length).toBeGreaterThanOrEqual(syncWrites.length);
  });

  test('deletes the connector after its mappings, not before', async () => {
    await connectors.deleteConnectors(true);

    const connectorA = indexOf('DELETE', `${IDM}/config/provisioner.openicf/A`);
    const connectorB = indexOf('DELETE', `${IDM}/config/provisioner.openicf/B`);
    expect(connectorA).toBeGreaterThan(
      indexOf('DELETE', `${IDM}/config/mapping/sysA_group`)
    );
    expect(connectorA).toBeGreaterThan(
      calls.findIndex((call) => call.method === 'PUT')
    );
    expect(connectorB).toBeGreaterThan(
      indexOf('DELETE', `${IDM}/config/mapping/sysB_group`)
    );
    expect(connectorA).toBeLessThan(connectorB);
  });

  test('without deep it reads no mapping and deletes no mapping', async () => {
    await connectors.deleteConnectors(false);

    expect(deletes()).toEqual([
      `${IDM}/config/provisioner.openicf/A`,
      `${IDM}/config/provisioner.openicf/B`,
    ]);
    expect(
      calls.filter((call) =>
        /\/config\/sync|sw%20'mapping|mapping/.test(call.url)
      )
    ).toEqual([]);
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    expect(syncNames()).toHaveLength(4);
    expect(store.has('mapping/sysA_group')).toBe(true);
  });

  test('a connector whose mappings cannot be deleted is not deleted, and the others are still tried', async () => {
    failingDeletes.add('mapping/sysA_group');

    const error = await connectors.deleteConnectors(true).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error deleting connectors');
    expect(error.originalErrors).toHaveLength(1);
    expect(store.has('provisioner.openicf/A')).toBe(true);
    expect(store.has('provisioner.openicf/B')).toBe(false);
    expect(store.has('mapping/sysB_group')).toBe(false);
  });
});

describe('deleteConnector with deep, which looked the mappings up by the name all along', () => {
  test('deletes the mappings of that connector and leaves the mappings of the other connector', async () => {
    const result = await connectors.deleteConnector('A', true);

    expect(result).toEqual({ _id: 'provisioner.openicf/A' });
    expect(store.has('provisioner.openicf/A')).toBe(false);
    expect(store.has('mapping/sysA_group')).toBe(false);
    expect(syncNames()).toEqual([
      'sysB_managedUser',
      'managedUser_managedRole',
    ]);
    // the other connector and its mapping stay
    expect(store.has('provisioner.openicf/B')).toBe(true);
    expect(store.has('mapping/sysB_group')).toBe(true);
  });

  test('without deep it deletes the connector alone', async () => {
    await connectors.deleteConnector('A');

    expect(deletes()).toEqual([`${IDM}/config/provisioner.openicf/A`]);
    expect(calls.map((call) => call.method)).toEqual(['DELETE']);
  });
});

describe('a connector id that leaves its route deletes nothing, not even a mapping', () => {
  /** a connector whose id is a dot segment, and a mapping that names it (`system/../account`) */
  const addDotConnector = () => {
    store.set('provisioner.openicf/..', {
      _id: 'provisioner.openicf/..',
      name: '..',
    });
    store.set('mapping/sysDot', {
      _id: 'mapping/sysDot',
      name: 'sysDot',
      source: 'system/../account',
      target: 'managed/group',
    });
  };

  test.each([
    ['a dot segment', '..'],
    ['a path to another entity', '../managed'],
    ['an escaped dot segment', '%2e%2e'],
    ['a backslash', 'a\\b'],
    ['an escaped slash', 'a%2fb'],
    [
      'three names under the type (the row of the config route: at most two names)',
      'a/b/c',
    ],
  ])(
    'deleteConnector(%s, deep) is refused before any request: no mapping is read or deleted, the connector stays',
    async (_label, id) => {
      const error = await connectors.deleteConnector(id, true).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(`Error deleting connector ${id}`);
      expect(
        error.originalErrors[0] instanceof refusal.RequestPathRefusedError
      ).toBe(true);
      expect(error.originalErrors[0].code).toBe('REQUEST_PATH_REFUSED');
      expect(calls).toEqual([]);
      expect([...store.keys()].length).toBe(newStore().size);
    }
  );

  test('deleteConnector(.., deep) leaves the mapping that names the connector', async () => {
    addDotConnector();

    await expect(connectors.deleteConnector('..', true)).rejects.toBeInstanceOf(
      FrodoError
    );

    expect(calls).toEqual([]);
    expect(store.has('mapping/sysDot')).toBe(true);
    expect(store.has('provisioner.openicf/..')).toBe(true);
  });

  test('without deep the delete itself is refused', async () => {
    const error = await connectors.deleteConnector('..').catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.originalErrors[0].code).toBe('REQUEST_PATH_REFUSED');
    expect(calls).toEqual([]);
  });

  test('deleteConnectors(deep): a listed connector whose id is a dot segment is one failed connector, its mapping stays and the others go', async () => {
    addDotConnector();

    const error = await connectors.deleteConnectors(true).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error deleting connectors');
    expect(error.originalErrors).toHaveLength(1);
    expect(
      error.originalErrors[0] instanceof refusal.RequestPathRefusedError
    ).toBe(true);
    // the connectors of the other names and their mappings are deleted, as in the test of the deep delete above
    expect(store.has('provisioner.openicf/A')).toBe(false);
    expect(store.has('provisioner.openicf/B')).toBe(false);
    expect(store.has('mapping/sysA_group')).toBe(false);
    expect(store.has('mapping/sysB_group')).toBe(false);
    // the dot connector and the mapping that names it are still there, and no request went to a path with a dot segment
    expect(store.has('provisioner.openicf/..')).toBe(true);
    expect(store.has('mapping/sysDot')).toBe(true);
    expect(calls.some((call) => call.url.includes('..'))).toBe(false);
    expect(deletes()).not.toContain(`${IDM}/config/mapping/sysDot`);
  });

  test('the connector that is deleted was asked about with the URL that its delete sends', async () => {
    await connectors.deleteConnector('a b', true).catch(() => undefined);

    // a blank inside a name is a name: the precondition and the delete agree, so the delete of the connector is the one request
    // that names it (the others read and delete the mappings)
    expect(
      calls.filter(
        (call) =>
          call.url.includes('provisioner.openicf/a%20b') ||
          call.url.includes('provisioner.openicf/a b')
      )
    ).toHaveLength(1);
  });
});
