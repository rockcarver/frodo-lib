/**
 * Unit tests for the secret mappings of a full configuration import.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.secretStoreOrder
 *
 * A tenant refuses the mapping of a secret label of an OAuth2 client until a client names the label, so a full import writes the
 * secret mappings after every object that can name a label. A mapping that the tenant refuses all the same is reported, and the
 * others are written.
 *
 * The tests replace the HTTP layer (`BaseApi`) with a fake Cloud tenant that refuses the mapping of a client label while it has no
 * client that names it. No recording, no tenant.
 */
import { jest } from '@jest/globals';

const CLIENT_LABEL = 'am.applications.oauth2.client.zion.secret';
const OTHER_LABEL = 'am.services.oauth2.stateless.signing.HMAC';
const UNKNOWN_LABEL = 'am.applications.oauth2.client.matrix.secret';

const writes: string[] = [];
const clients: string[] = [];

function answer(method: string, url: string, body?: any) {
  if (method === 'PUT' && url.includes('/mappings/')) {
    const label = url.split('/mappings/')[1];
    writes.push(`mapping ${label}`);
    const named = /^am\.applications\.oauth2\.client\.([^.]+)\.secret$/.exec(
      label
    )?.[1];
    if (named && !clients.includes(named)) {
      throw Object.assign(new Error('Request failed with status code 400'), {
        name: 'AxiosError',
        isAxiosError: true,
        config: { url },
        response: { status: 400, data: { message: `no client ${named}` } },
      });
    }
    return { data: body };
  }
  if (method === 'PUT' && url.includes('/agents/OAuth2Client/')) {
    const id = url.split('/agents/OAuth2Client/')[1].split('?')[0];
    clients.push(id);
    writes.push(`client ${id}`);
    return { data: body };
  }
  return {
    data: {
      result: [],
      resultCount: 0,
      pagedResultsCookie: null,
      totalPagedResults: 0,
      remainingPagedResults: 0,
    },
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
const { importFullConfiguration } = await import('./ConfigOps');

function newState() {
  const state = State({});
  state.setHost('https://tenant.example.com/am');
  state.setDeploymentType('cloud');
  state.setRealm('/alpha');
  state.setPrintHandler(() => undefined);
  return state;
}

const mapping = (secretId: string) => ({
  _id: secretId,
  secretId,
  aliases: ['esv-zion'],
});

const importData = () =>
  ({
    global: {},
    realm: {
      'root-alpha': {
        secretstore: {
          ESV: {
            _id: 'ESV',
            _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
            mappings: [
              mapping(UNKNOWN_LABEL),
              mapping(CLIENT_LABEL),
              mapping(OTHER_LABEL),
            ],
          },
        },
        application: {
          zion: {
            _id: 'zion',
            _type: { _id: 'OAuth2Client' },
            coreOAuth2ClientConfig: { secretLabelIdentifier: 'zion' },
          },
        },
      },
    },
  }) as any;

const options = {
  reUuidJourneys: false,
  reUuidScripts: false,
  reUuidCustomNodes: false,
  cleanServices: false,
  includeDefault: false,
  includeActiveValues: true,
  source: '',
  includeStatic: true,
  includeDynamic: true,
};

/** Every message of an error and of everything that it holds. */
const messagesOf = (error: any): string =>
  [error?.message, ...(error?.originalErrors ?? []).map(messagesOf)].join(
    ' | '
  );

beforeEach(() => {
  writes.length = 0;
  clients.length = 0;
});

describe('importFullConfiguration with secret mappings', () => {
  test('writes the mappings after the client that names a label, and reports a refused one', async () => {
    const errors: any[] = [];
    const state = newState();

    await importFullConfiguration({
      importData: importData(),
      options,
      resultCallback: (error) => {
        if (error) errors.push(error);
      },
      state,
    });

    expect(writes).toEqual([
      'client zion',
      `mapping ${UNKNOWN_LABEL}`,
      `mapping ${CLIENT_LABEL}`,
      `mapping ${OTHER_LABEL}`,
    ]);
    expect(errors).toHaveLength(1);
    expect(messagesOf(errors[0])).toContain('secret store ESV');
    expect(messagesOf(errors[0])).toContain(`secret mapping ${UNKNOWN_LABEL}`);
    expect(messagesOf(errors[0])).not.toContain(CLIENT_LABEL);
    expect(state.getRealm()).toBe('/alpha');
  });

  test('throws after every mapping was tried when there is no result callback', async () => {
    const error = await importFullConfiguration({
      importData: importData(),
      options,
      resultCallback: undefined,
      state: newState(),
    }).then(
      () => undefined,
      (e) => e
    );

    expect(writes).toHaveLength(4);
    expect(messagesOf(error)).toContain(`secret mapping ${UNKNOWN_LABEL}`);
  });
});
