/**
 * Run tests
 *
 *        npm run test:only UnopenedSecretImports
 *
 * The import paths that do more than one write of one object with a secret of an export that could not be opened: a service
 * that is deleted before it is written, a custom node that is created and else updated, the script of a journey, and the
 * checks of scripts. A stub adapter answers for the tenant: no network, no recordings, made-up values only.
 */
import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import { newState, restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  areScriptHooksValid,
  isScriptValid,
  validateScript,
} from '../utils/ScriptValidationUtils';
import { UNOPENED_SECRET as U } from '../utils/secrets/FrodoSecret';
import { importJourneys } from './JourneyOps';
import { importCustomNodes } from './NodeOps';
import { putFullService } from './ServiceOps';

type Answer = { status?: number; data?: unknown };

/** Answer every request by its method and URL, and keep them. */
function tenant(answer: (method: string, url: string) => Answer) {
  const requests: AxiosRequestConfig[] = [];
  axios.defaults.adapter = async (config) => {
    requests.push(config);
    const { status = 200, data = {} } = answer(
      config.method.toUpperCase(),
      config.url
    );
    const response = {
      status,
      statusText: '',
      headers: {},
      config,
      data,
    };
    if (status >= 400) {
      throw new AxiosError(
        `status ${status}`,
        'ERR_BAD_REQUEST',
        config,
        undefined,
        response
      );
    }
    return response;
  };
  return {
    sent: () =>
      requests.map(
        (request) =>
          `${request.method.toUpperCase()} ${request.url.replace(/^.*?\/json\/|^.*?\/openidm\//, '')}`
      ),
    bodies: (method: string) =>
      requests
        .filter((request) => request.method.toUpperCase() === method)
        .map((request) =>
          typeof request.data === 'string'
            ? JSON.parse(request.data)
            : request.data
        ),
  };
}

const state = () => {
  const made = newState({ scope: 'fr:am:* fr:idm:*' });
  made.setRealm('alpha');
  return made;
};

afterEach(restoreAdapter);

describe('a service that is deleted before it is written', () => {
  const stored = {
    _id: 'zion',
    _rev: '1',
    _type: { _id: 'zion' },
    host: 'smtp.zion.example',
    password: 'stored',
  };
  const answers = (method: string, url: string): Answer => {
    if (url.includes('nextdescendents')) return { data: { result: [] } };
    return method === 'GET' ? { data: stored } : { data: {} };
  };

  test('gets the values of the tenant before the delete', async () => {
    const { sent, bodies } = tenant(answers);
    await putFullService({
      serviceId: 'zion',
      fullServiceData: {
        ...stored,
        password: U,
        nextDescendents: [],
      } as never,
      clean: true,
      globalConfig: false,
      state: state(),
    });
    const writes = sent().filter((request) => !request.startsWith('GET'));
    expect(writes.findIndex((request) => request.startsWith('DELETE'))).toBe(
      writes.findIndex((request) => request.startsWith('PUT')) - 1
    );
    expect(sent().indexOf(sent().find((r) => r.startsWith('GET')))).toBe(0);
    expect(bodies('PUT')).toEqual([
      expect.objectContaining({ password: 'stored' }),
    ]);
  });

  test('is left as it is when the file names another host', async () => {
    const { sent } = tenant(answers);
    await putFullService({
      serviceId: 'zion',
      fullServiceData: {
        ...stored,
        host: 'smtp.evil.example',
        password: U,
        nextDescendents: [],
      } as never,
      clean: true,
      globalConfig: false,
      state: state(),
    });
    expect(sent().filter((request) => /^(PUT|DELETE)/.test(request))).toEqual(
      []
    );
  });
});

describe('a custom node whose script cannot be opened', () => {
  test('is updated, not created, and keeps the script of the tenant', async () => {
    const { sent, bodies } = tenant((method) =>
      method === 'GET'
        ? { data: { _id: 'abc-1', script: 'stored();' } }
        : { data: { _id: 'abc-1' } }
    );
    await importCustomNodes({
      importData: {
        nodeTypes: {
          'abc-1': {
            _id: 'abc-1',
            serviceName: 'abc',
            displayName: 'zion',
            script: [U],
          },
        },
      } as never,
      options: { reUuid: false, wait: false },
      state: state(),
    });
    expect(sent().map((request) => request.split(' ')[0])).toEqual([
      'GET',
      'PUT',
    ]);
    expect(bodies('PUT')[0].script).toBe('stored();');
  });
});

describe('the script of a journey that cannot be opened', () => {
  test('is kept although the file holds it as a text', async () => {
    const script = Buffer.from('stored();').toString('base64');
    const { sent, bodies } = tenant((method, url) => {
      if (url.includes('_queryFilter')) return { data: { result: [] } };
      return url.includes('/scripts/') && method === 'GET'
        ? { data: { _id: 'sid', name: 'zion', script } }
        : { data: {} };
    });
    await importJourneys({
      importData: {
        trees: {
          zion: {
            nodes: {},
            innerNodes: {},
            scripts: {
              sid: {
                _id: 'sid',
                name: 'zion',
                language: 'JAVASCRIPT',
                context: 'AUTHENTICATION_TREE_DECISION_NODE',
                script: U,
              },
            },
            emailTemplates: {},
            themes: [],
            socialIdentityProviders: {},
            saml2Entities: {},
            circlesOfTrust: {},
            tree: {
              _id: 'zion',
              entryNodeId: 'e301438c-0bd0-429c-ab0c-66126501069a',
              nodes: {},
            },
          },
        },
      } as never,
      options: { deps: true, reUuid: false, verbose: false, validate: false },
      state: state(),
    });
    expect(sent().join()).toContain('PUT realms/root/realms/alpha/scripts/sid');
    const written = bodies('PUT').find((body) => body._id === 'sid');
    expect(written.script).toBe(script);
  });
});

describe('the checks of scripts', () => {
  test('pass a source that cannot be opened', () => {
    const scripted = { language: 'JAVASCRIPT', script: [U] } as never;
    expect(isScriptValid({ scriptData: scripted, state: state() })).toBe(true);
    expect(() => validateScript({ scriptData: scripted })).not.toThrow();
    expect(
      areScriptHooksValid({
        jsonData: { onCreate: { type: 'text/javascript', source: U } },
        state: state(),
      })
    ).toBe(true);
  });
});
