/**
 * Unit tests for the order in which a full configuration import writes the SAML
 * providers and the circles of trust.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.samlImportOrder
 *
 * A circle of trust takes only members that are providers of the realm, so a full
 * import writes the providers first: into a realm that does not have them yet, the
 * circles would otherwise be written without their members
 * (https://github.com/rockcarver/frodo-lib/issues/1410).
 *
 * The tests replace the HTTP layer (`BaseApi`) with a fake classic tenant whose
 * realm holds the providers that were created in it, and no provider at the start.
 * No recording, no tenant.
 */
import { jest } from '@jest/globals';

const ENTITY_ID = 'https://sp.example.com/saml';
const ENTITY_ID64 = Buffer.from(ENTITY_ID).toString('base64url');
const writes: { url: string; body: any }[] = [];
const providers: { _id: string; entityId: string; location: string }[] = [];
const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

function answer(method: string, url: string, body?: any) {
  if (method === 'GET' && url.includes('/realm-config/saml2?_queryFilter')) {
    return {
      data: { ...empty, result: providers, resultCount: providers.length },
    };
  }
  if (method === 'POST' && url.includes('/realm-config/saml2/hosted/')) {
    providers.push({
      _id: body._id,
      entityId: body.entityId,
      location: 'hosted',
    });
    writes.push({ url, body });
    return { data: body };
  }
  if (method !== 'GET' && url.includes('/circlesoftrust')) {
    writes.push({ url, body });
    return { data: body };
  }
  return { data: { ...empty } };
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
const { importFullConfiguration } = await import('./ConfigOps');

function newState() {
  const state = State({});
  state.setHost('https://tenant.example.com/am');
  state.setDeploymentType('classic');
  state.setRealm('/alpha');
  return state;
}

beforeEach(() => {
  writes.length = 0;
  providers.length = 0;
});

describe('importFullConfiguration with a circle of trust and its provider', () => {
  test('writes the provider first, and the circle holds it as a member', async () => {
    const errors: string[] = [];

    await importFullConfiguration({
      importData: {
        global: {},
        realm: {
          'root-alpha': {
            saml: {
              hosted: {
                [ENTITY_ID64]: { _id: ENTITY_ID64, entityId: ENTITY_ID },
              },
              remote: {},
              metadata: {},
              cot: {
                partners: {
                  _id: 'partners',
                  trustedProviders: [`${ENTITY_ID}|saml2`],
                },
              },
            },
          },
        },
      } as any,
      options: {
        reUuidJourneys: false,
        reUuidScripts: false,
        reUuidCustomNodes: false,
        cleanServices: false,
        includeDefault: false,
        includeActiveValues: true,
        source: '',
        includeStatic: true,
        includeDynamic: true,
      },
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
      state: newState(),
    });

    expect(errors).toEqual([]);
    expect(writes.map(({ url }) => url.split('/realm-config/')[1])).toEqual([
      'saml2/hosted/?_action=create',
      expect.stringContaining('circlesoftrust'),
    ]);
    expect(writes[1].body.trustedProviders).toEqual([`${ENTITY_ID}|saml2`]);
  });
});
