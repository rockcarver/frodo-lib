/**
 * Unit tests for the software publisher module, and for a full import and export
 * of software publishers: the generic agent code does not handle them, each one
 * is written once, and every layout of an export that was ever written still
 * imports completely.
 *
 * Run with:
 *
 *        npm run test:only OAuth2SoftwarePublisherOps
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake tenant that records the
 * requests; no recording, no tenant.
 */
import { jest } from '@jest/globals';

type Request = {
  method: string;
  path: string;
  apiVersion?: string;
  body?: any;
};
const requests: Request[] = [];
const REALM_PATH = '/json/realms/root/realms/alpha';
const PUBLISHERS = `${REALM_PATH}/realm-config/agents/SoftwarePublisher`;

/** what the fake tenant holds and how it fails, set per test */
let publishers: Record<string, any>[] = [];
let offered = true;
let listStatus: number | undefined;
let failingId: string | undefined;

const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

const generate = (config: { resource?: { apiVersion?: string } } = {}) => {
  const answer = (method: string, url: string, body?: any) => {
    const path = url.replace(/^https:\/\/[^/]+\/am/, '').replace(/\?.*/, '');
    requests.push({
      method,
      path,
      apiVersion: config.resource?.apiVersion,
      body,
    });
    if (method === 'POST' && url.includes('_action=getAllTypes')) {
      const types = offered ? ['WebAgent', 'SoftwarePublisher'] : ['WebAgent'];
      return {
        data: {
          ...empty,
          result: types.map((_id) => ({ _id, name: _id })),
          resultCount: types.length,
        },
      };
    }
    if (method === 'GET' && path === PUBLISHERS) {
      if (listStatus) {
        throw { response: { status: listStatus, data: { message: 'No' } } };
      }
      return {
        data: {
          ...empty,
          result: publishers,
          resultCount: publishers.length,
        },
      };
    }
    if (failingId && path === `${PUBLISHERS}/${failingId}`) {
      throw { response: { status: 500, data: { message: 'Server Error' } } };
    }
    return { data: method === 'PUT' ? (body ?? {}) : { ...empty } };
  };
  return {
    get: async (url: string) => answer('GET', url),
    post: async (url: string, body?: any) => answer('POST', url, body),
    put: async (url: string, body?: any) => answer('PUT', url, body),
    patch: async (url: string, body?: any) => answer('PATCH', url, body),
    delete: async (url: string) => answer('DELETE', url),
    request: async (c: { method?: string; url: string; data?: any }) =>
      answer((c.method ?? 'GET').toUpperCase(), c.url, c.data),
    defaults: { headers: { common: {} } },
    interceptors: {
      request: { use: jest.fn() },
      response: { use: jest.fn() },
    },
  };
};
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
const { default: OAuth2SoftwarePublisherOps } =
  await import('./OAuth2SoftwarePublisherOps');
const { importFullConfiguration } = await import('./ConfigOps');

const publisher = (id: string, extra: object = {}) => ({
  _id: id,
  _rev: '-1',
  _type: {
    _id: 'SoftwarePublisher',
    name: 'OAuth2 Software Publisher',
    collection: true,
  },
  jwksUri: `https://${id}.example.com/jwks`,
  ...extra,
});

const webAgent = (id: string) => ({
  _id: id,
  _type: { _id: 'WebAgent', name: 'Web Agents', collection: true },
});

/** a new host for each test, so that the cached agent type list is not shared */
let tenant = 0;
let host: string;
const newState = () => {
  const state = State({});
  state.setHost(host);
  state.setDeploymentType('classic');
  state.setRealm('/alpha');
  return state;
};
const module_ = () => OAuth2SoftwarePublisherOps(newState());

const sent = (method: string) =>
  requests.filter((request) => request.method === method);

beforeEach(() => {
  requests.length = 0;
  publishers = [publisher('zion-b'), publisher('zion-a')];
  offered = true;
  listStatus = undefined;
  failingId = undefined;
  // the type list is cached by host, realm and deployment type
  host = `https://tenant-${++tenant}.example.com/am`;
});

describe('reading software publishers', () => {
  test('all publishers of the realm, sorted by id, with one request for the list', async () => {
    const result = await module_().readSoftwarePublishers();

    expect(result.map((item) => item._id)).toEqual(['zion-a', 'zion-b']);
    expect(requests.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  test('a realm that does not offer the type has none, and its list is not asked for', async () => {
    offered = false;

    await expect(module_().readSoftwarePublishers()).resolves.toEqual([]);
    await expect(module_().isSoftwarePublisherAvailable()).resolves.toBe(false);
    expect(sent('GET')).toEqual([]);
  });

  test('a list that answers HTTP 501 has no publisher, any other failure is thrown', async () => {
    listStatus = 501;
    await expect(module_().readSoftwarePublishers()).resolves.toEqual([]);

    listStatus = 500;
    await expect(module_().readSoftwarePublishers()).rejects.toThrow(
      'software publishers'
    );
  });

  test('one publisher is found by its exact id only', async () => {
    await expect(
      module_().readSoftwarePublisher('zion-a')
    ).resolves.toMatchObject({ _id: 'zion-a' });
    await expect(module_().readSoftwarePublisher('ZION-A')).rejects.toThrow(
      'software publisher ZION-A not found'
    );
  });
});

describe('deleting software publishers', () => {
  test('one publisher: the listed id is deleted', async () => {
    await module_().deleteSoftwarePublisher('zion-a');

    expect(sent('DELETE').map((r) => r.path.split('/').pop())).toEqual([
      'zion-a',
    ]);
    expect(sent('DELETE')[0].apiVersion).toBe('protocol=2.1,resource=1.0');
  });

  test('an id that no publisher has sends no delete', async () => {
    await expect(module_().deleteSoftwarePublisher('ZION-A')).rejects.toThrow(
      'software publisher ZION-A'
    );
    expect(sent('DELETE')).toEqual([]);
  });

  test('all: every one is tried, and the failed one is named', async () => {
    failingId = 'zion-a';

    await expect(module_().deleteSoftwarePublishers()).rejects.toThrow(
      'software publishers'
    );
    expect(sent('DELETE')).toHaveLength(2);

    requests.length = 0;
    const failures: string[] = [];
    const deleted = await module_().deleteSoftwarePublishers((error) => {
      if (error) failures.push(error.message);
    });
    expect(deleted.map((item) => item._id)).toEqual(['zion-b']);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('zion-a');
  });
});

describe('exporting software publishers', () => {
  test('all, under the key softwarePublisher, and each one to the callback', async () => {
    const handed: string[] = [];
    const exported = await module_().exportSoftwarePublishers(
      (_error, result) => handed.push(result._id)
    );

    expect(Object.keys(exported.softwarePublisher)).toEqual([
      'zion-a',
      'zion-b',
    ]);
    expect(handed).toEqual(['zion-a', 'zion-b']);
  });

  test('one', async () => {
    const exported = await module_().exportSoftwarePublisher('zion-b');

    expect(Object.keys(exported.softwarePublisher)).toEqual(['zion-b']);
  });
});

describe('importing software publishers', () => {
  const written = () =>
    sent('PUT').map((r) => ({
      id: r.path.split('/').pop(),
      type: r.path.split('/').at(-2),
      apiVersion: r.apiVersion,
    }));

  test.each([
    [
      'a file of the module',
      {
        softwarePublisher: {
          'zion-a': publisher('zion-a'),
        },
      },
    ],
    [
      'an agent export (of an earlier version), whose other agents are not written',
      {
        agent: {
          'zion-a': publisher('zion-a'),
          'zion-web': webAgent('zion-web'),
        },
      },
    ],
  ])('%s', async (_name, data) => {
    await module_().importSoftwarePublishers(data as never);

    expect(written()).toEqual([
      {
        id: 'zion-a',
        type: 'SoftwarePublisher',
        apiVersion: 'protocol=2.1,resource=1.0',
      },
    ]);
    expect(sent('PUT')[0].body).not.toHaveProperty('_rev');
  });

  test('one publisher of a file, and one that the file does not have', async () => {
    const data = { softwarePublisher: { 'zion-a': publisher('zion-a') } };

    await module_().importSoftwarePublisher('zion-a', data as never);
    expect(written().map((w) => w.id)).toEqual(['zion-a']);

    await expect(
      module_().importSoftwarePublisher('zion-z', data as never)
    ).rejects.toThrow('zion-z');
  });

  test('every publisher is tried, and the failed one is named', async () => {
    failingId = 'zion-a';
    const data = {
      softwarePublisher: {
        'zion-a': publisher('zion-a'),
        'zion-b': publisher('zion-b'),
      },
    };

    await expect(
      module_().importSoftwarePublishers(data as never)
    ).rejects.toThrow('software publishers');
    expect(written().map((w) => w.id)).toEqual(['zion-a', 'zion-b']);
  });
});

describe('a full import', () => {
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

  async function run(realmData: Record<string, any>) {
    const errors: string[] = [];
    await importFullConfiguration({
      importData: {
        meta: {},
        global: {},
        realm: { 'root-alpha': realmData },
      } as never,
      options: importOptions as never,
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
      state: newState(),
    });
    return errors;
  }

  const agentWrites = () =>
    sent('PUT')
      .filter((r) => r.path.includes('/realm-config/agents/'))
      .map((r) => `${r.path.split('/').at(-2)}/${r.path.split('/').pop()}`)
      .sort();

  test('of an export that holds the publishers under agent (an earlier version) writes each once, with the other agents', async () => {
    const errors = await run({
      agent: {
        'zion-a': publisher('zion-a'),
        'zion-web': webAgent('zion-web'),
      },
    });

    expect(errors).toEqual([]);
    expect(agentWrites()).toEqual([
      'SoftwarePublisher/zion-a',
      'WebAgent/zion-web',
    ]);
  });

  test('of an export that holds only publishers under agent', async () => {
    const errors = await run({ agent: { 'zion-a': publisher('zion-a') } });

    expect(errors).toEqual([]);
    expect(agentWrites()).toEqual(['SoftwarePublisher/zion-a']);
  });

  test('of this version writes the publishers of their own key', async () => {
    const errors = await run({
      softwarePublisher: { 'zion-a': publisher('zion-a') },
    });

    expect(errors).toEqual([]);
    expect(agentWrites()).toEqual(['SoftwarePublisher/zion-a']);
  });

  test('of a file that holds a publisher in both places writes it once, from softwarePublisher', async () => {
    await run({
      agent: {
        'zion-a': publisher('zion-a', { jwksUri: 'https://old.example.com' }),
      },
      softwarePublisher: {
        'zion-a': publisher('zion-a', { jwksUri: 'https://new.example.com' }),
      },
    });

    expect(agentWrites()).toEqual(['SoftwarePublisher/zion-a']);
    expect(
      sent('PUT').find((r) => r.path.includes('/SoftwarePublisher/'))?.body
        .jwksUri
    ).toBe('https://new.example.com');
  });
});
