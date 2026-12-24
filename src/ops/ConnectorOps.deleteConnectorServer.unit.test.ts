/**
 * Unit tests for `deleteConnectorServer`: the one write that removes a connector server from the configuration
 * `provisioner.openicf.connectorinfoprovider`, with its name in the server clusters, after a check that the configuration is as
 * the caller saw it, and with a read that checks that IDM kept what was written.
 *
 * Run with:
 *
 *        npm run test:only src/ops/ConnectorOps.deleteConnectorServer
 *
 * Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that keeps the configuration
 * document, and the real api and ops layers run through the facade.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

type Entity = Record<string, any>;
type Call = { method: string; url: string; body?: Entity };

const CONFIG = 'provisioner.openicf.connectorinfoprovider';

const calls: Call[] = [];
/** the configuration that the fake tenant holds */
let held: Entity;
/** what the tenant does with a write; the default keeps what it is sent */
let keep: (body: Entity, write: number) => Entity;
/** the number of the request (of its method) that fails */
let failing: { GET?: number; PUT?: number };

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: Entity): Promise<{ data: unknown }> => {
      calls.push({
        method,
        url,
        ...(body !== undefined && { body: structuredClone(body) }),
      });
      const number = calls.filter((call) => call.method === method).length;
      if (failing[method as 'GET' | 'PUT'] === number) {
        throw new AxiosError('Request failed with status code 500');
      }
      if (method === 'PUT') {
        const writes = calls.filter((call) => call.method === 'PUT').length;
        held = keep(structuredClone(body as Entity), writes);
        return { data: held };
      }
      if (url.endsWith(`/config/${CONFIG}`)) {
        return { data: structuredClone(held) };
      }
      return { data: { result: [] } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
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

const { default: FrodoLib, frodo } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');
const { buildCapabilityInventory } = await import('../mcp/CapabilityRegistry');

const HOST = 'https://openam-matrix.example.com/am';
const ENTITY_URL = `https://openam-matrix.example.com/openidm/config/${CONFIG}`;
const f = FrodoLib({ host: HOST, deploymentType: 'cloud', realm: 'alpha' });

/** four connector servers, one server cluster that lists two of them and one that lists one */
const original = (): Entity => ({
  _id: CONFIG,
  connectorsLocation: 'connectors',
  remoteConnectorClients: [
    { enabled: true, name: 'asdf', useSSL: true },
    { enabled: true, name: 'rcs', useSSL: true },
    { enabled: false, name: 'third', useSSL: false },
    { enabled: true, name: 'free', useSSL: true },
  ],
  remoteConnectorClientsGroups: [
    {
      algorithm: 'failover',
      name: 'cluster',
      serversList: [{ name: 'asdf' }, { name: 'rcs' }],
    },
    { algorithm: 'roundrobin', name: 'solo', serversList: [{ name: 'rcs' }] },
  ],
  remoteConnectorServers: [{ name: 'rcs' }],
  remoteConnectorServersGroups: [],
});

const names = (entity: Entity) =>
  entity.remoteConnectorClients.map((server: Entity) => server.name);
const listed = (entity: Entity) =>
  entity.remoteConnectorClientsGroups.map((cluster: Entity) =>
    cluster.serversList.map((server: Entity) => server.name)
  );
const methods = () => calls.map(({ method }) => method);
const writes = () => calls.filter(({ method }) => method === 'PUT');

const remove = (name: string, options?: unknown) =>
  f.idm.connector.deleteConnectorServer(name, options as never);

async function failureOf(
  promise: Promise<unknown>
): Promise<InstanceType<typeof FrodoError>> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(FrodoError);
    return error as InstanceType<typeof FrodoError>;
  }
  throw new Error('the call did not fail');
}

beforeEach(() => {
  calls.length = 0;
  held = original();
  keep = (body) => body;
  failing = {};
});

describe('deleteConnectorServer', () => {
  test('reads, writes once without the connector server and its name in every cluster that lists it, and reads again', async () => {
    const result = await remove('rcs');

    expect(result).toEqual({
      removedFrom: ['cluster', 'solo'],
      emptied: ['solo'],
    });
    expect(calls.map(({ method, url }) => [method, url])).toEqual([
      ['GET', ENTITY_URL],
      ['PUT', ENTITY_URL],
      ['GET', ENTITY_URL],
    ]);
    const written = writes()[0].body as Entity;
    expect(names(written)).toEqual(['asdf', 'third', 'free']);
    expect(listed(written)).toEqual([['asdf'], []]);
    // the entries of the platform as the client are not touched
    expect(written.remoteConnectorServers).toEqual([{ name: 'rcs' }]);
    expect(Object.keys(written)).toEqual(Object.keys(original()));
  });

  test('a connector server that no cluster lists leaves the clusters as they are', async () => {
    const result = await remove('free');

    expect(result).toEqual({ removedFrom: [], emptied: [] });
    const written = writes()[0].body as Entity;
    expect(names(written)).toEqual(['asdf', 'rcs', 'third']);
    expect(written.remoteConnectorClientsGroups).toEqual(
      original().remoteConnectorClientsGroups
    );
  });

  test('with removeFromClusters empty every cluster keeps the name', async () => {
    const result = await remove('rcs', { removeFromClusters: [] });

    expect(result).toEqual({ removedFrom: [], emptied: [] });
    expect(listed(writes()[0].body as Entity)).toEqual([
      ['asdf', 'rcs'],
      ['rcs'],
    ]);
  });

  test('only the clusters that are given lose the name, and only those that had it are answered, in the order given', async () => {
    const result = await remove('rcs', {
      removeFromClusters: ['solo', 'none-of-them', 'solo'],
    });

    expect(result).toEqual({ removedFrom: ['solo'], emptied: ['solo'] });
    expect(listed(writes()[0].body as Entity)).toEqual([['asdf', 'rcs'], []]);

    held = original();
    expect(
      (await remove('rcs', { removeFromClusters: ['solo', 'cluster'] }))
        .removedFrom
    ).toEqual(['solo', 'cluster']);
  });

  test('the revision, which changes with every write, and the order of the keys are not differences', async () => {
    held._rev = '1';
    keep = (body) =>
      Object.fromEntries(Object.entries({ ...body, _rev: '2' }).reverse());

    await expect(remove('rcs')).resolves.toBeDefined();
    expect(writes()).toHaveLength(1);
  });

  describe('the name is matched exactly, case included', () => {
    test('another case of a name is not the connector server', async () => {
      held.remoteConnectorClients = [{ name: 'Zion' }];

      const error = await failureOf(remove('zion'));

      expect(error.code).toBe('CONNECTOR_SERVER_NOT_FOUND');
      expect(methods()).toEqual(['GET']);
    });

    test('of two names that differ in case only the one that is named goes, from the list and from the clusters', async () => {
      held.remoteConnectorClients = [{ name: 'zion' }, { name: 'Zion' }];
      held.remoteConnectorClientsGroups = [
        { name: 'cluster', serversList: [{ name: 'zion' }, { name: 'Zion' }] },
        { name: 'other', serversList: [{ name: 'ZION' }] },
      ];

      const result = await remove('zion', { seenClusters: ['cluster'] });

      expect(result).toEqual({ removedFrom: ['cluster'], emptied: [] });
      const written = writes()[0].body as Entity;
      expect(names(written)).toEqual(['Zion']);
      expect(listed(written)).toEqual([['Zion'], ['ZION']]);
    });
  });

  describe('the configuration is not as the caller saw it: nothing is written', () => {
    test('the connector server is not there', async () => {
      const error = await failureOf(remove('gone'));

      expect(error.code).toBe('CONNECTOR_SERVER_NOT_FOUND');
      expect(error.message).toContain("'gone'");
      expect(methods()).toEqual(['GET']);
    });

    test.each([
      ['a cluster was added', ['cluster']],
      ['a cluster dropped the name', ['cluster', 'solo', 'other']],
      ['a cluster was swapped for another one', ['cluster', 'other']],
      ['none was seen and two list it now', []],
    ])('%s', async (_what, seenClusters) => {
      const error = await failureOf(remove('rcs', { seenClusters }));

      expect(error.code).toBe('CONNECTOR_SERVER_CONFIG_CHANGED');
      expect(methods()).toEqual(['GET']);
    });

    test('the same clusters in another order, and another connector server that came, are no change', async () => {
      held.remoteConnectorClients.push({ name: 'new' });

      await expect(
        remove('rcs', { seenClusters: ['solo', 'cluster', 'solo'] })
      ).resolves.toBeDefined();
    });

    test('two server clusters that have one name are one cluster to the check', async () => {
      held.remoteConnectorClientsGroups[1].name = 'cluster';

      const result = await remove('rcs', {
        seenClusters: ['cluster', 'cluster'],
      });

      expect(result).toEqual({
        removedFrom: ['cluster'],
        emptied: ['cluster'],
      });
    });

    test('without seenClusters the clusters are not compared', async () => {
      held.remoteConnectorClientsGroups.push({
        name: 'other',
        serversList: [{ name: 'rcs' }],
      });

      expect((await remove('rcs')).removedFrom).toEqual([
        'cluster',
        'solo',
        'other',
      ]);
    });

    test('the list of connector servers is not a list', async () => {
      held.remoteConnectorClients = { rcs: {} };

      await failureOf(remove('rcs'));

      expect(methods()).toEqual(['GET']);
    });

    test('entries that have no name are not the connector server, and they stay as they are', async () => {
      held.remoteConnectorClients.push(null, { name: '' }, { name: 7 }, 'rcs');
      held.remoteConnectorClientsGroups.push(null, { serversList: ['rcs'] });

      await remove('rcs');

      const written = writes()[0].body as Entity;
      expect(written.remoteConnectorClients.slice(3)).toEqual([
        null,
        { name: '' },
        { name: 7 },
        'rcs',
      ]);
      expect(written.remoteConnectorClientsGroups.slice(2)).toEqual([
        null,
        { serversList: ['rcs'] },
      ]);
    });
  });

  describe('IDM does not keep what was written', () => {
    /** the first write loses a member that was not meant to change */
    const loses = (body: Entity, write: number) => {
      if (write === 1) delete body.connectorsLocation;
      return body;
    };

    test('the original is written back, and the error says that the connector server is not deleted', async () => {
      keep = loses;

      const error = await failureOf(remove('rcs'));

      expect(error.code).toBe('CONNECTOR_SERVER_CONFIG_RESTORED');
      expect(error.message).toContain('connectorsLocation');
      expect(error.message).toContain('written back as it was before');
      expect(error.message).toContain("'rcs' is not deleted");
      expect(methods()).toEqual(['GET', 'PUT', 'GET', 'PUT', 'GET']);
      expect(writes()[1].body).toEqual(original());
      expect(held).toEqual(original());
    });

    test('the error names the fields that differ and never their values', async () => {
      keep = (body, write) => {
        if (write === 1) body.secretSetting = 'do-not-print-me';
        return body;
      };

      const error = await failureOf(remove('rcs'));

      expect(error.message).toContain('secretSetting');
      expect(error.getCombinedMessage()).not.toContain('do-not-print-me');
    });

    test.each([
      ['the write back fails', { PUT: 2 }, 'the write failed'],
      ['the read after the write back fails', { GET: 3 }, 'the check read'],
    ])('%s: the error says what may differ', async (_what, fail, problem) => {
      keep = loses;
      failing = fail;

      const error = await failureOf(remove('rcs'));

      expect(error.code).toBe('CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN');
      expect(error.message).toContain('could NOT be written back');
      expect(error.message).toContain(problem);
      expect(error.originalErrors).toHaveLength(1);
    });

    test('a write back that is accepted and not kept either says so', async () => {
      keep = (body) => {
        delete body.connectorsLocation;
        return body;
      };

      const error = await failureOf(remove('rcs'));

      expect(error.code).toBe('CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN');
      expect(error.message).toContain('could NOT be written back');
      expect(error.message).toContain('still differs from the original');
    });

    test('the configuration cannot be read again: it stays as it was written', async () => {
      failing = { GET: 2 };

      const error = await failureOf(remove('rcs'));

      expect(error.code).toBe('CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN');
      expect(error.message).toContain('could not be read again');
      expect(methods()).toEqual(['GET', 'PUT', 'GET']);
    });
  });

  describe('a failed request has no code of its own', () => {
    test.each([
      ['the read', { GET: 1 }, ['GET']],
      ['the write', { PUT: 1 }, ['GET', 'PUT']],
    ])('%s fails', async (_what, fail, sent) => {
      failing = fail;

      const error = await failureOf(remove('rcs'));

      expect(error.code).toBeUndefined();
      expect(error.message).toBe('Error deleting connector server rcs');
      expect(methods()).toEqual(sent);
    });
  });

  describe('input that is refused before any request', () => {
    test.each(['', undefined, null, 7, {}, ['rcs']])(
      'the name %p',
      async (name) => {
        await failureOf(remove(name as never));

        expect(calls).toEqual([]);
      }
    );

    const revoked = Proxy.revocable([], {});
    revoked.revoke();

    test.each([
      ['a text', 'cluster'],
      ['a number', 7],
      ['null', null],
      ['a list with a number', ['cluster', 7]],
      // eslint-disable-next-line no-sparse-arrays
      ['a list with a hole', ['cluster', , 'solo']],
      ['a revoked proxy', revoked.proxy],
    ])('a list of clusters that is %s', async (_what, value) => {
      for (const option of ['removeFromClusters', 'seenClusters']) {
        await failureOf(remove('rcs', { [option]: value }));
      }

      expect(calls).toEqual([]);
    });

    test.each(['cluster', 7, true, [], ['cluster']])(
      'the options %p',
      async (options) => {
        await failureOf(remove('rcs', options));

        expect(calls).toEqual([]);
      }
    );

    test('options that cannot be read', async () => {
      const gone = Proxy.revocable({}, {});
      gone.revoke();

      await failureOf(remove('rcs', gone.proxy));

      expect(calls).toEqual([]);
    });

    test.each([undefined, null])('%p is no options', async (options) => {
      await remove('rcs', options);

      expect(listed(writes()[0].body as Entity)).toEqual([['asdf'], []]);
    });

    test('options that are inherited are not options', async () => {
      await remove(
        'rcs',
        Object.create({ removeFromClusters: [], seenClusters: [] })
      );

      expect(listed(writes()[0].body as Entity)).toEqual([['asdf'], []]);
    });
  });
});

describe('the capability of deleteConnectorServer', () => {
  const capability = buildCapabilityInventory(frodo, {
    includeUtils: false,
  }).find(({ id }) => id === 'idm.connector.deleteConnectorServer');

  test('is a delete of high risk that takes the name and the options', () => {
    expect(capability).toMatchObject({
      operationType: 'delete',
      objectType: 'ConnectorServer',
      mutating: true,
      destructive: true,
      riskClass: 'high',
      supportsRealm: false,
    });
    expect(capability?.parameters?.map(({ name }) => name)).toEqual([
      'serverName',
      'options',
    ]);
  });
});
