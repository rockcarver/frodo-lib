/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.samlMetadata
 *
 * A journey import creates a remote SAML2 provider that the realm does not have from the metadata that the export holds. A
 * metadata that names another entity id than the provider would create that other provider: it is refused
 * (https://github.com/rockcarver/frodo-lib/issues/1418).
 *
 * The request layer (`BaseApi`) is replaced by a fake tenant that holds nothing. Unit test: no network, no recordings, no
 * tenant. The names and the values are made up.
 */
import { jest } from '@jest/globals';
import { chainOf } from '../test/utils/FileSetTestKit';

let requests: { method: string; path: string }[] = [];

const answer = (method: string, url: string, body?: any) => {
  requests.push({ method, path: new URL(url).pathname });
  return {
    data: method === 'GET' ? { result: [], resultCount: 0 } : (body ?? {}),
  };
};

const generate = () => ({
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

const { default: FrodoLib } = await import('../lib/FrodoLib');

const ENTITY_ID = 'https://sp.example.com/saml';

const journeyWith = (metadataEntityId: string) =>
  ({
    meta: {},
    tree: {
      _id: 'zion-journey',
      entryNodeId: 'x',
      nodes: {},
      innerTreeOnly: false,
    },
    nodes: {},
    innerNodes: {},
    saml2Entities: {
      sp: {
        _id: Buffer.from(ENTITY_ID).toString('base64url'),
        entityId: ENTITY_ID,
        entityLocation: 'remote',
        base64EntityXML: [`<EntityDescriptor entityID="${metadataEntityId}"/>`],
      },
    },
  }) as any;

async function importWith(metadataEntityId: string): Promise<unknown> {
  const frodo = FrodoLib({
    host: 'https://tenant.example.com/am',
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  frodo.state.setForceUpdate(true);
  return frodo.authn.journey
    .importJourney(journeyWith(metadataEntityId), {
      reUuid: false,
      deps: true,
      validate: false,
    } as any)
    .then(
      () => undefined,
      (error) => error
    );
}

const creates = () =>
  requests.filter(({ path }) => path.includes('/realm-config/saml2/'));

beforeEach(() => {
  requests = [];
});

describe('a journey import with a remote SAML2 provider that the realm does not have', () => {
  it('creates nothing from a metadata that names another entity id, and says so', async () => {
    const error = await importWith('https://other.example.com/saml');

    expect(
      chainOf(error).map((each) => (each as Error).message)
    ).toContainEqual(expect.stringContaining('names another entity id'));
    expect(creates()).toEqual([]);
  });

  it('creates the provider from a metadata that names it', async () => {
    await importWith(ENTITY_ID);

    expect(creates().map(({ method }) => method)).toContain('POST');
  });
});
