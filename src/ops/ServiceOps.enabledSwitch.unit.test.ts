/**
 * Unit tests for the body of the requests that write a service entry
 * (frodo-lib#1152: the `enabled` switch of the entry is sent when the entry has
 * one).
 *
 * Run with:
 *
 *        npm run test:only src/ops/ServiceOps.enabledSwitch
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request
 * (method, URL, API version, headers and the body as it would be serialized),
 * so the real ops layer and the real api layer run, and the tests see the body
 * that leaves the api layer. Nothing here needs a tenant or a recording. The
 * tests of `ServiceOps.unit.test.ts` replace the api function `putService` and
 * see only the argument that the ops layer hands to it. The fake asks the
 * request path guard (`assertRequestPath`) before it records a request, as the
 * real request layer does.
 *
 * The services step of `importFullConfiguration` (global and realm) is reached
 * through the same fake: the export data holds only services, so no other step
 * runs.
 *
 * What these tests do not show: how any deployment answers a PUT of a service
 * entry that carries `enabled`. The fake answers with the body it was given.
 */
import { jest } from '@jest/globals';

type Call = {
  method: string;
  url: string;
  apiVersion?: string;
  headers?: Record<string, string>;
  body?: any;
};

const calls: Call[] = [];
/** the descendents that the fake lists for any service */
let listed: any[] = [];
const emptyPage = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

function generate(args: any) {
  const apiVersion: string = args?.resource?.apiVersion;
  const record =
    (method: string) => async (url: string, body?: any, config?: any) => {
      // the guard that every instance of the library has refuses before anything is recorded
      refusal.assertRequestPath(url);
      calls.push({
        method,
        url,
        apiVersion,
        headers: config?.headers,
        // what an HTTP client would serialize: a key whose value is undefined is not sent
        body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)),
      });
      if (method === 'POST') return { data: { result: listed } };
      if (method === 'PUT') return { data: body };
      if (method === 'DELETE') return { data: { _id: 'deleted' } };
      // a read: none of these tests makes one, an empty page is the answer if one did
      return { data: { ...emptyPage } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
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

const refusal = await import('../api/RequestPathRefusal');
const ServiceOps = await import('./ServiceOps');
const { importFullConfiguration } = await import('./ConfigOps');
const { default: State } = await import('../shared/State');

const HOST = 'https://openam-matrix.example.com/am';
const GLOBAL = `${HOST}/json/global-config/services`;
const REALM = `${HOST}/json/realms/root/realms/alpha/realm-config/services`;

function newState() {
  const state = State({});
  state.setHost(HOST);
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  return state;
}

/** an entry as an export holds it, with the keys that the write must not send */
const entry = (id: string, overrides: Record<string, unknown> = {}): any => ({
  _id: id === 'CorsService' ? '' : id,
  _rev: '-1234',
  _type: { _id: id, name: id, collection: false },
  location: 'global',
  nextDescendents: [],
  ...overrides,
});

/** the body of the entry as it is sent: no _rev, location or nextDescendents */
const sentEntry = (
  id: string,
  overrides: Record<string, unknown> = {}
): any => ({
  _id: id === 'CorsService' ? '' : id,
  _type: { _id: id, name: id, collection: false },
  ...overrides,
});

const puts = () => calls.filter((call) => call.method === 'PUT');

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

const globalOptions = { clean: false, global: true, realm: false };
const realmOptions = { clean: false, global: false, realm: true };

beforeEach(() => {
  calls.length = 0;
  listed = [];
});

describe('the PUT of a service entry that leaves the api layer (frodo-lib#1152)', () => {
  test.each([false, true])(
    'importService sends the global CorsService entry with enabled=%s as one PUT and nothing else',
    async (enabled) => {
      await ServiceOps.importService({
        serviceId: 'CorsService',
        importData: {
          service: { CorsService: entry('CorsService', { enabled }) },
        },
        options: globalOptions,
        state: newState(),
      });

      expect(calls).toEqual([
        {
          method: 'PUT',
          url: `${GLOBAL}/CorsService`,
          apiVersion: 'protocol=2.0,resource=1.0',
          headers: {},
          body: sentEntry('CorsService', { enabled }),
        },
      ]);
    }
  );

  test('importService sends a global entry that has no enabled without one', async () => {
    await ServiceOps.importService({
      serviceId: 'CorsService',
      importData: { service: { CorsService: entry('CorsService') } },
      options: globalOptions,
      state: newState(),
    });

    expect(puts()).toHaveLength(1);
    expect(puts()[0].body).toEqual(sentEntry('CorsService'));
    expect(Object.keys(puts()[0].body).sort()).toEqual(['_id', '_type']);
  });

  test.each([false, true])(
    'importService sends a realm entry with enabled=%s below the realm of the state',
    async (enabled) => {
      await ServiceOps.importService({
        serviceId: 'selfServiceTrees',
        importData: {
          service: {
            selfServiceTrees: entry('selfServiceTrees', {
              enabled,
              location: 'alpha',
            }),
          },
        },
        options: realmOptions,
        state: newState(),
      });

      expect(calls).toEqual([
        {
          method: 'PUT',
          url: `${REALM}/selfServiceTrees`,
          apiVersion: 'protocol=2.0,resource=1.0',
          headers: {},
          body: sentEntry('selfServiceTrees', { enabled }),
        },
      ]);
    }
  );

  test('the entry is sent before its descendents, and a descendent keeps its own enabled and gets none of the entry', async () => {
    await ServiceOps.importService({
      serviceId: 'CorsService',
      importData: {
        service: {
          CorsService: entry('CorsService', {
            enabled: false,
            nextDescendents: [
              {
                _id: 'cors',
                _type: { _id: 'CorsConfiguration', name: 'CORS' },
                enabled: true,
              },
              {
                _id: 'other',
                _type: { _id: 'CorsConfiguration', name: 'CORS' },
              },
            ],
          }),
        },
      },
      options: globalOptions,
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${GLOBAL}/CorsService`,
      `${GLOBAL}/CorsService/CorsConfiguration/cors`,
      `${GLOBAL}/CorsService/CorsConfiguration/other`,
    ]);
    expect(puts()[0].body).toEqual(
      sentEntry('CorsService', { enabled: false })
    );
    expect(puts()[1].body).toEqual({
      _id: 'cors',
      _type: { _id: 'CorsConfiguration', name: 'CORS' },
      enabled: true,
    });
    expect(Object.keys(puts()[2].body)).not.toContain('enabled');
  });

  test('with clean the entry is deleted first and the PUT that follows still carries enabled=false', async () => {
    await ServiceOps.importService({
      serviceId: 'CorsService',
      importData: {
        service: { CorsService: entry('CorsService', { enabled: false }) },
      },
      options: { ...globalOptions, clean: true },
      state: newState(),
    });

    expect(calls.map((call) => call.method)).toEqual([
      'POST', // lists the descendents to delete
      'DELETE',
      'PUT',
    ]);
    expect(calls[1].url).toBe(`${GLOBAL}/CorsService`);
    expect(calls[2].url).toBe(`${GLOBAL}/CorsService`);
    expect(calls[2].body).toEqual(sentEntry('CorsService', { enabled: false }));
  });

  test('importServices with a result callback sends enabled=false of a global and of a realm entry, and reports both', async () => {
    const outcomes: { error?: any; result?: any }[] = [];

    const results = await ServiceOps.importServices({
      importData: {
        service: {
          CorsService: entry('CorsService', { enabled: false }),
          selfServiceTrees: entry('selfServiceTrees', {
            enabled: false,
            location: 'alpha',
          }),
        },
      },
      options: { clean: false, global: false, realm: false },
      resultCallback: (error, result) => outcomes.push({ error, result }),
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${GLOBAL}/CorsService`,
      `${REALM}/selfServiceTrees`,
    ]);
    expect(puts()[0].body).toEqual(
      sentEntry('CorsService', { enabled: false })
    );
    expect(puts()[1].body).toEqual(
      sentEntry('selfServiceTrees', { enabled: false })
    );
    expect(results).toHaveLength(2);
    expect(outcomes.filter((outcome) => outcome.error)).toEqual([]);
    expect(outcomes).toHaveLength(2);
  });

  test('importServices without a callback sends enabled=true and no invented enabled', async () => {
    await ServiceOps.importServices({
      importData: {
        service: {
          CorsService: entry('CorsService', { enabled: true }),
          pingOneWorkerService: entry('pingOneWorkerService', {
            location: 'alpha',
          }),
        },
      },
      options: { clean: false, global: false, realm: false },
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${GLOBAL}/CorsService`,
      `${REALM}/pingOneWorkerService`,
    ]);
    expect(puts()[0].body).toEqual(sentEntry('CorsService', { enabled: true }));
    expect(Object.keys(puts()[1].body).sort()).toEqual(['_id', '_type']);
  });

  test('the realm SocialIdentityProviders entry is sent with enabled=false, and its descendent after it with the redirect value that the library adds', async () => {
    await ServiceOps.importServices({
      importData: {
        service: {
          SocialIdentityProviders: entry('SocialIdentityProviders', {
            enabled: false,
            location: 'alpha',
            nextDescendents: [
              {
                _id: 'google',
                _type: { _id: 'google', name: 'Google' },
                enabled: true,
              },
            ],
          }),
        },
      },
      options: realmOptions,
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${REALM}/SocialIdentityProviders`,
      `${REALM}/SocialIdentityProviders/google/google`,
    ]);
    expect(puts()[0].body).toEqual(
      sentEntry('SocialIdentityProviders', { enabled: false })
    );
    expect(puts()[1].body).toEqual({
      _id: 'google',
      _type: { _id: 'google', name: 'Google' },
      enabled: true,
      redirectAfterFormPostURI: '',
    });
  });

  test('the email service is sent twice, first without its transport type, and both bodies carry enabled=false', async () => {
    await ServiceOps.importService({
      serviceId: 'email',
      importData: {
        service: {
          email: entry('email', {
            enabled: false,
            location: 'alpha',
            transportType: 'smtp',
            nextDescendents: [
              { _id: 'smtp', _type: { _id: 'smtp', name: 'SMTP' } },
            ],
          }),
        },
      },
      options: realmOptions,
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${REALM}/email`,
      `${REALM}/email/smtp/smtp`,
      `${REALM}/email`,
    ]);
    expect(puts()[0].body).toEqual(sentEntry('email', { enabled: false }));
    expect(puts()[2].body).toEqual(
      sentEntry('email', { enabled: false, transportType: 'smtp' })
    );
  });

  test('importServices with clean deletes each entry first and the PUT that follows carries enabled=false', async () => {
    await ServiceOps.importServices({
      importData: {
        service: {
          CorsService: entry('CorsService', { enabled: false }),
          selfServiceTrees: entry('selfServiceTrees', {
            enabled: false,
            location: 'alpha',
          }),
        },
      },
      options: { clean: true, global: false, realm: false },
      state: newState(),
    });

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${GLOBAL}/CorsService?_action=nextdescendents`,
      `DELETE ${GLOBAL}/CorsService`,
      `PUT ${GLOBAL}/CorsService`,
      `POST ${REALM}/selfServiceTrees?_action=nextdescendents`,
      `DELETE ${REALM}/selfServiceTrees`,
      `PUT ${REALM}/selfServiceTrees`,
    ]);
    expect(puts()[0].body).toEqual(
      sentEntry('CorsService', { enabled: false })
    );
    expect(puts()[1].body).toEqual(
      sentEntry('selfServiceTrees', { enabled: false })
    );
  });

  test('the email service without enabled is sent twice and neither body has one', async () => {
    await ServiceOps.importService({
      serviceId: 'email',
      importData: {
        service: {
          email: entry('email', {
            location: 'alpha',
            transportType: 'smtp',
            nextDescendents: [
              { _id: 'smtp', _type: { _id: 'smtp', name: 'SMTP' } },
            ],
          }),
        },
      },
      options: realmOptions,
      state: newState(),
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${REALM}/email`,
      `${REALM}/email/smtp/smtp`,
      `${REALM}/email`,
    ]);
    expect(puts()[0].body).toEqual(sentEntry('email'));
    expect(Object.keys(puts()[0].body).sort()).toEqual(['_id', '_type']);
    expect(puts()[2].body).toEqual(
      sentEntry('email', { transportType: 'smtp' })
    );
    expect(Object.keys(puts()[2].body).sort()).toEqual([
      '_id',
      '_type',
      'transportType',
    ]);
  });

  test('the facade sends enabled=false of a global entry in the body of its PUT', async () => {
    const facade = ServiceOps.default(newState());

    await facade.importService(
      'CorsService',
      { service: { CorsService: entry('CorsService', { enabled: false }) } },
      globalOptions
    );

    expect(puts()).toHaveLength(1);
    expect(puts()[0].body).toEqual(
      sentEntry('CorsService', { enabled: false })
    );
  });
});

describe('the services step of importFullConfiguration sends the enabled switch of an entry (frodo-lib#1152)', () => {
  async function runImport(importData: any, flags: object = {}) {
    const errors: string[] = [];
    await importFullConfiguration({
      importData,
      options: { ...importOptions, ...flags } as never,
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
      state: newState(),
    });
    expect(errors).toEqual([]);
  }

  test('a global entry with enabled=false', async () => {
    await runImport({
      meta: {},
      global: {
        service: { CorsService: entry('CorsService', { enabled: false }) },
      },
      realm: {},
    });

    expect(puts().map((call) => call.url)).toEqual([`${GLOBAL}/CorsService`]);
    expect(puts()[0].body).toEqual(
      sentEntry('CorsService', { enabled: false })
    );
  });

  test('a realm entry with enabled=false', async () => {
    await runImport({
      meta: {},
      global: {},
      realm: {
        'root-alpha': {
          service: {
            selfServiceTrees: entry('selfServiceTrees', {
              enabled: false,
              location: 'alpha',
            }),
          },
        },
      },
    });

    expect(puts().map((call) => call.url)).toEqual([
      `${REALM}/selfServiceTrees`,
    ]);
    expect(puts()[0].body).toEqual(
      sentEntry('selfServiceTrees', { enabled: false })
    );
  });

  test.each([false, true])(
    'a global and a realm entry with enabled=%s, with cleanServices on or off',
    async (enabled) => {
      for (const cleanServices of [false, true]) {
        calls.length = 0;
        await runImport(
          {
            meta: {},
            global: {
              service: { CorsService: entry('CorsService', { enabled }) },
            },
            realm: {
              'root-alpha': {
                service: {
                  selfServiceTrees: entry('selfServiceTrees', {
                    enabled,
                    location: 'alpha',
                  }),
                },
              },
            },
          },
          { cleanServices }
        );

        // the requests of the two steps, in order: with cleanServices each step lists the
        // descendents of its entry and deletes the entry before the PUT, without it there is
        // nothing but the two PUTs
        expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(
          cleanServices
            ? [
                `POST ${GLOBAL}/CorsService?_action=nextdescendents`,
                `DELETE ${GLOBAL}/CorsService`,
                `PUT ${GLOBAL}/CorsService`,
                `POST ${REALM}/selfServiceTrees?_action=nextdescendents`,
                `DELETE ${REALM}/selfServiceTrees`,
                `PUT ${REALM}/selfServiceTrees`,
              ]
            : [`PUT ${GLOBAL}/CorsService`, `PUT ${REALM}/selfServiceTrees`]
        );
        expect(puts()[0].body).toEqual(sentEntry('CorsService', { enabled }));
        expect(puts()[1].body).toEqual(
          sentEntry('selfServiceTrees', { enabled })
        );
      }
    }
  );
});
