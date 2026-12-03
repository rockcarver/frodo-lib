import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';

/**
 * The id of an IDM configuration entity goes into the path `config/<id>` of a request. The entity ids that the platform keeps
 * are one name (`sync`, `managed`) or two names joined by one slash (`ui/themerealm`, `endpoint/xyz`, `emailTemplate/welcome`):
 * the recordings of the library and of the CLI hold 4496 such paths and none with a third segment, and the two delete functions
 * have refused everything else since https://github.com/rockcarver/frodo-lib/issues/1217. The request layer resolves `..`, so an
 * id such as `../managed/svcacct/x` would read or write another object than the entity that it names
 * (https://github.com/rockcarver/frodo-lib/issues/1241; the decision record about platform-defined objects is at
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md).
 *
 * The four functions of `IdmConfigApi` that put an id into the path (get, put, patch and delete) refuse an id that is not one
 * name, or two names joined by one slash, with a plain `Error` that never holds the id, before any request. Every caller goes
 * through them: the config functions of `IdmConfigOps`, and the functions that build their own entity id (connectors, email
 * templates, remote proxies, mappings, themes, the AI agent repair). The tables below pin it for each function and each
 * parameter, for the callers, and for the legal shapes of an id, which pass as before.
 * Mocked unit test: the HTTP clients of BaseApi are replaced, there are no recordings and no network.
 */

type Call = { method: string; url: string };

const calls: Call[] = [];

/** what the fake HTTP client answers: an empty page, unless a test says otherwise */
const emptyPage = () => ({ result: [] });
let answer: (method: string, url: string) => unknown = emptyPage;

/** a fake HTTP client that records every request it is asked to send */
function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      calls.push({ method, url });
      return { data: answer(method, url) };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

const actualBaseApi = await import('./BaseApi');
jest.unstable_mockModule('./BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateAmApi: generate,
}));

const api = await import('./IdmConfigApi');
const ops = await import('../ops/IdmConfigOps');
const connectorOps = await import('../ops/ConnectorOps');
const emailTemplateOps = await import('../ops/EmailTemplateOps');
const remoteProxyOps = await import('../ops/RemoteProxyOps');
const mappingOps = await import('../ops/MappingOps');
const themeOps = await import('../ops/ThemeOps');
const aiAgentTenant =
  await import('../ops/cloud/idmFeature/AIAgentFeatureTenant');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');

beforeEach(() => {
  calls.length = 0;
  answer = emptyPage;
});

/** the error that a call is rejected with (the test fails when the call resolves) */
async function rejection(call: () => Promise<unknown>): Promise<Error> {
  try {
    await call();
  } catch (error) {
    return error as Error;
  }
  throw new Error('the call was not rejected');
}

/** The names of the properties that a function destructures from its one argument (`{ entityId, state }` gives entityId, state). */
function parameterNames(fn: unknown): string[] {
  const text = Function.prototype.toString.call(fn);
  const match = /^(?:async\s+)?function\s*[\w$]*\s*\(\s*\{([^}]*)\}/.exec(text);
  // a function that does not destructure its argument takes no named parameter
  if (!match) return [];
  return match[1]
    .split(',')
    .map((part) => part.split('=')[0].trim())
    .filter(Boolean);
}

/** Names of the functions of a module that take a parameter of this name. */
function takes(module: Record<string, unknown>, parameter: string): string[] {
  return Object.keys(module)
    .filter(
      (key) =>
        key !== 'default' && // the factory of the facade
        typeof module[key] === 'function' &&
        parameterNames(module[key]).includes(parameter)
    )
    .sort();
}

/** What a function says of an id that is not one name or two names joined by one slash; the message never holds the id. */
const NOT_AN_ENTITY_ID_MESSAGE =
  'The config entity id is not one name, or two names joined by one "/"';

/**
 * Values that are not the id of a config entity, each with the reason in words. Each is refused before any request: a request
 * layer resolves `..` and cuts a query and a fragment off, and a server may read more than one name in a value that holds a
 * slash, decode an escape and trim a blank.
 */
const NOT_AN_ENTITY_ID: [string, unknown][] = [
  ['a path to a managed system object', '../managed/svcacct/x'],
  [
    'a path to a managed system object, one folder deeper',
    'ui/../../managed/svcacct/x',
  ],
  ['three names', 'a/b/c'],
  ['an empty name inside', 'a//b'],
  ['a leading slash (the name of the root realm)', '/OrgPrivileges'],
  ['a trailing slash', 'emailTemplate/'],
  ['the parent folder', '..'],
  ['the current folder', '.'],
  ['the parent folder as the second name', 'ui/..'],
  ['an escape of the parent folder', '%2e%2e'],
  ['an escape of a slash', 'a%2fb'],
  ['a query', 'a?b'],
  ['a query on the second name', 'ui/a?b'],
  ['a fragment', 'a#b'],
  ['a backslash path', '..\\managed\\x'],
  ['the empty text', ''],
  ['a blank at the end', 'sync '],
  ['a blank at the start of the second name', 'ui/ x'],
  ['a path parameter and no name', ';x'],
  ['a control character', 'a\u0000b'],
  ['a lone surrogate', 'a\ud800'],
  ['undefined', undefined],
  ['null', null],
  ['a number', 42],
  ['an object that reads as a name', { toString: () => 'sync' }],
  ['an array that reads as a name', ['sync']],
];

/**
 * Ids of config entities as the platform and the library keep them (the recordings of the library and of the CLI, the ids that
 * the library builds): one name, or two names joined by one slash. No function refuses one of them.
 */
const LEGAL_ENTITY_IDS = [
  'sync',
  'managed',
  'repo.ds',
  'authentication',
  'selfservice.terms',
  'ui/themerealm',
  'ui.context/admin',
  'ui/configuration',
  'endpoint/validateQueryFilter',
  'emailTemplate/welcome',
  'provisioner.openicf/Azure',
  'fidc/federation-EntraID',
  'custom/config.metadata',
  'external.idm/FrodoTestRemoteProxy3',
  'servletfilter/cors',
  'fieldPolicy/alpha_user',
  'schedule/My Schedule',
  'uilocale/fr',
  'webserver.listener/http',
  'mapping/managedAlpha_user_systemAzureUser',
  'notification/passwordUpdate',
  'a.b',
  'a;b/c;d',
];

type Method = 'GET' | 'PUT' | 'PATCH' | 'DELETE';
type ApiRow = {
  name: string;
  method: Method;
  call: (entityId: unknown) => Promise<unknown>;
  /** the url ends with this after the id */
  suffix?: string;
};

/** one row for each function of IdmConfigApi that puts an id into the path, and for the variants that append a query */
const apiRows: ApiRow[] = [
  {
    name: 'getConfigEntity',
    method: 'GET',
    call: (entityId) =>
      api.getConfigEntity({ entityId: entityId as string, state }),
  },
  {
    name: 'putConfigEntity',
    method: 'PUT',
    call: (entityId) =>
      api.putConfigEntity({
        entityId: entityId as string,
        entityData: { _id: 'x' },
        state,
      }),
  },
  {
    name: 'putConfigEntity (wait for completion)',
    method: 'PUT',
    suffix: '?waitForCompletion=true',
    call: (entityId) =>
      api.putConfigEntity({
        entityId: entityId as string,
        entityData: { _id: 'x' },
        wait: true,
        state,
      }),
  },
  {
    name: 'patchConfigEntity',
    method: 'PATCH',
    call: (entityId) =>
      api.patchConfigEntity({
        entityId: entityId as string,
        operations: [{ operation: 'replace', field: '/a', value: 'b' }],
        state,
      }),
  },
  {
    name: 'patchConfigEntity (wait for completion)',
    method: 'PATCH',
    suffix: '?waitForCompletion=true',
    call: (entityId) =>
      api.patchConfigEntity({
        entityId: entityId as string,
        operations: [{ operation: 'replace', field: '/a', value: 'b' }],
        wait: true,
        state,
      }),
  },
  {
    name: 'deleteConfigEntity',
    method: 'DELETE',
    call: (entityId) =>
      api.deleteConfigEntity({ entityId: entityId as string, state }),
  },
];

describe('IdmConfigApi: every function that puts an id into the path refuses an id that is not one name, or two names joined by one slash, before any request', () => {
  test('the table has a row for every function of the module that takes an entityId', () => {
    expect(
      [...new Set(apiRows.map((row) => row.name.split(' ')[0]))].sort()
    ).toEqual(takes(api, 'entityId'));
  });

  test.each(
    apiRows.flatMap((row) =>
      NOT_AN_ENTITY_ID.map(([why, value]) => ({
        name: row.name,
        method: row.method,
        why,
        value,
        call: row.call,
      }))
    )
  )(
    '$name ($method) refuses $why with a plain error that says what an id is',
    async ({ call, value }) => {
      const error = await rejection(() => call(value));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(FrodoError);
      expect(error.message).toContain(NOT_AN_ENTITY_ID_MESSAGE);
      expect(calls).toEqual([]);
    }
  );

  test.each(apiRows)(
    '$name never holds the id in the message of the refusal',
    async ({ call }) => {
      for (const value of [
        'zz-token/../x',
        'zz-token/a/b',
        'zz-token?x',
        'zz-token%2e',
      ]) {
        const error = await rejection(() => call(value));
        expect(error.message).not.toContain('zz-token');
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(apiRows)(
    '$name lets every legal id through, with the method of the function: one request',
    async ({ call, method, suffix }) => {
      for (const id of LEGAL_ENTITY_IDS) {
        calls.length = 0;
        await call(id);
        expect(calls).toHaveLength(1);
        expect(calls[0].method).toBe(method);
        expect(calls[0].url).toBe(
          `https://openam-matrix.example.com/openidm/config/${id}${suffix ?? ''}`
        );
      }
    }
  );
});

describe('IdmConfigOps: a function that takes an entity id reaches the guard, before any request', () => {
  type OpsRow = { name: string; call: (entityId: unknown) => Promise<unknown> };
  const opsRows: OpsRow[] = [
    {
      name: 'readConfigEntity',
      call: (entityId) =>
        ops.readConfigEntity({ entityId: entityId as string, state }),
    },
    {
      name: 'exportConfigEntity',
      call: (entityId) =>
        ops.exportConfigEntity({ entityId: entityId as string, state }),
    },
    {
      name: 'createConfigEntity',
      call: (entityId) =>
        ops.createConfigEntity({
          entityId: entityId as string,
          entityData: { _id: 'x' },
          state,
        }),
    },
    {
      name: 'createConfigEntity (wait for completion)',
      call: (entityId) =>
        ops.createConfigEntity({
          entityId: entityId as string,
          entityData: { _id: 'x' },
          wait: true,
          state,
        }),
    },
    {
      name: 'updateConfigEntity',
      call: (entityId) =>
        ops.updateConfigEntity({
          entityId: entityId as string,
          entityData: { _id: 'x' },
          state,
        }),
    },
    {
      name: 'readSubConfigEntity',
      call: (entityId) =>
        ops.readSubConfigEntity({
          entityId: entityId as string,
          name: 'alpha_user',
          state,
        }),
    },
    {
      name: 'importSubConfigEntity',
      call: (entityId) =>
        ops.importSubConfigEntity({
          entityId: entityId as string,
          updatedSubConfigEntity: { _id: 'x', name: 'alpha_user' },
          options: { entitiesToImport: undefined, validate: false },
          state,
        }),
    },
    {
      name: 'removeSubConfigEntity',
      call: (entityId) =>
        ops.removeSubConfigEntity({
          entityId: entityId as string,
          name: 'alpha_user',
          state,
        }),
    },
  ];
  /** the functions of IdmConfigOps that take an entity id and that no row covers, and why */
  const noRow = [
    'deleteConfigEntity', // the check of lib#1217 (and the api now): DeleteFunctions.requestPath.unit.test.ts
    'importConfigEntities', // the ids are the keys of the file, and the filter is compared in memory: see the tests below
  ];

  test('the table has a row for every function of IdmConfigOps that takes an entity id, and no other row', () => {
    expect(
      takes(ops, 'entityId').filter((name) => !noRow.includes(name))
    ).toEqual(
      [...new Set(opsRows.map((row) => row.name.split(' ')[0]))].sort()
    );
  });

  test.each(
    opsRows.flatMap((row) =>
      NOT_AN_ENTITY_ID.map(([why, value]) => ({
        name: row.name,
        why,
        value,
        call: row.call,
      }))
    )
  )(
    '$name refuses $why: no request, and the error holds the message of the guard',
    async ({ call, value }) => {
      const error = await rejection(() => call(value));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        NOT_AN_ENTITY_ID_MESSAGE
      );
      expect(calls).toEqual([]);
    }
  );

  test('createConfigEntity does not read a refused id as an entity that is not there: nothing is created', async () => {
    const error = await rejection(() =>
      ops.createConfigEntity({
        entityId: '../managed/svcacct/x',
        entityData: { _id: 'x' },
        state,
      })
    );
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'Error checking if config entity'
    );
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
    expect(calls).toEqual([]);
  });

  test.each(['sync', 'endpoint/xyz', 'emailTemplate/welcome', 'ui/themerealm'])(
    'the legal id %s is read, exported, written and created with one request each',
    async (id) => {
      answer = (method) => (method === 'GET' ? { _id: id } : { _id: id });
      await ops.readConfigEntity({ entityId: id, state });
      expect(calls.map((call) => call.method)).toEqual(['GET']);
      calls.length = 0;
      await ops.exportConfigEntity({ entityId: id, state });
      expect(calls.map((call) => call.method)).toEqual(['GET']);
      calls.length = 0;
      await ops.updateConfigEntity({
        entityId: id,
        entityData: { _id: id },
        state,
      });
      expect(calls.map((call) => call.method)).toEqual(['PUT']);
      expect(calls[0].url).toContain(`/openidm/config/${id}`);
    }
  );
});

describe('IdmConfigOps.importConfigEntities: the ids are the keys of the file', () => {
  const importData = (...ids: string[]) =>
    ({
      meta: {},
      idm: Object.fromEntries(ids.map((id) => [id, { _id: id }])),
    }) as never;
  const noOptions = { entitiesToImport: undefined, validate: false };

  test('a key that is not an id is one failed item that does not hold the key, the others are imported', async () => {
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    const results: { error?: FrodoError; ok?: { _id: string } }[] = [];
    const imported = await ops.importConfigEntities({
      importData: importData(
        'sync',
        '../managed/svcacct/zz-token',
        'a/b/c',
        'endpoint/xyz'
      ),
      options: noOptions,
      resultCallback: (error, ok) =>
        results.push({ error: error as FrodoError, ok: ok as { _id: string } }),
      state,
    });
    expect(imported.map((entity) => entity._id)).toEqual([
      'sync',
      'endpoint/xyz',
    ]);
    expect(
      calls.map((call) => `${call.method} ${call.url.split('/config/')[1]}`)
    ).toEqual(['PUT sync', 'PUT endpoint/xyz']);
    const failures = results.filter((result) => result.error);
    expect(failures).toHaveLength(2);
    for (const { error } of failures) {
      expect(error.getCombinedMessage()).toContain(NOT_AN_ENTITY_ID_MESSAGE);
      expect(error.getCombinedMessage()).not.toContain('zz-token');
      expect(error.getCombinedMessage()).not.toContain('a/b/c');
    }
  });

  test('without a result callback the function throws after it has imported the others, and nothing is sent for a key that is not an id', async () => {
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    const error = await rejection(() =>
      ops.importConfigEntities({
        importData: importData('../managed/svcacct/x', 'sync'),
        options: noOptions,
        state,
      })
    );
    expect((error as FrodoError).getCombinedMessage()).toContain(
      NOT_AN_ENTITY_ID_MESSAGE
    );
    expect(
      calls.map((call) => `${call.method} ${call.url.split('/config/')[1]}`)
    ).toEqual(['PUT sync']);
  });

  test('the filter by entity id is compared with the keys and is never put into a path', async () => {
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    await ops.importConfigEntities({
      entityId: '../managed/svcacct/x',
      importData: importData('sync'),
      options: noOptions,
      state,
    });
    expect(calls).toEqual([]);
  });
});

describe('IdmConfigOps.exportConfigEntities: a listed id that is not an id is one failed item', () => {
  const listing = (...ids: string[]) => {
    answer = (_method, url) =>
      url.includes('_queryFilter')
        ? {
            result: ids.map((_id) => ({ _id })),
            resultCount: ids.length,
            pagedResultsCookie: null,
          }
        : { _id: url.split('/config/')[1] };
  };

  test('the item is reported without the id, nothing is sent for it, and the others are exported', async () => {
    listing('sync', '../managed/svcacct/zz-token', 'endpoint/xyz');
    const results: { error?: FrodoError; ok?: { _id: string } }[] = [];
    const exported = await ops.exportConfigEntities({
      resultCallback: (error, ok) =>
        results.push({ error: error as FrodoError, ok: ok as { _id: string } }),
      state,
    });
    expect(Object.keys(exported.idm).sort()).toEqual(['endpoint/xyz', 'sync']);
    const failures = results.filter((result) => result.error);
    expect(failures).toHaveLength(1);
    expect(failures[0].error.getCombinedMessage()).toContain(
      NOT_AN_ENTITY_ID_MESSAGE
    );
    expect(failures[0].error.getCombinedMessage()).not.toContain('zz-token');
    expect(failures[0].error.getCombinedMessage()).not.toContain('svcacct');
    expect(
      calls
        .filter((call) => !call.url.includes('_queryFilter'))
        .map((call) => call.url.split('/config/')[1])
        .sort()
    ).toEqual(['endpoint/xyz', 'sync']);
  });

  test('without a result callback the export fails with an error that does not hold the id', async () => {
    listing('../managed/svcacct/zz-token', 'sync');
    const error = await rejection(() => ops.exportConfigEntities({ state }));
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).getCombinedMessage()).toContain(
      NOT_AN_ENTITY_ID_MESSAGE
    );
    expect((error as FrodoError).getCombinedMessage()).not.toContain(
      'zz-token'
    );
    expect(calls.some((call) => call.url.includes('svcacct'))).toBe(false);
  });
});

describe('the functions that build their own entity id reach the guard through the api', () => {
  const FAMILIES: {
    family: string;
    call: (id: string) => Promise<unknown>;
    /** an id of the family that is legal, and the entity id that it gives */
    legalId: string;
    entityId: string;
    method: Method;
    /** ids that the family puts into its entity id, and that make an entity id that is not one name, or two names */
    hostileIds: string[];
  }[] = [
    {
      family: 'ConnectorOps.readConnector',
      call: (id) => connectorOps.readConnector({ connectorId: id, state }),
      legalId: 'Azure',
      entityId: 'provisioner.openicf/Azure',
      method: 'GET',
      hostileIds: ['../managed/svcacct/x', 'a/b', '..', 'a?b'],
    },
    {
      family: 'EmailTemplateOps.readEmailTemplate',
      call: (id) =>
        emailTemplateOps.readEmailTemplate({ templateId: id, state }),
      legalId: 'welcome',
      entityId: 'emailTemplate/welcome',
      method: 'GET',
      hostileIds: ['../managed/svcacct/x', 'a/b', '..', 'a?b'],
    },
    {
      family: 'EmailTemplateOps.updateEmailTemplate',
      call: (id) =>
        emailTemplateOps.updateEmailTemplate({
          templateId: id,
          templateData: { _id: `emailTemplate/${id}` } as never,
          state,
        }),
      legalId: 'welcome',
      entityId: 'emailTemplate/welcome',
      method: 'PUT',
      hostileIds: ['../managed/svcacct/x', 'a/b', '..', 'a?b'],
    },
    {
      // a mapping id is the whole entity id, and the function itself wants it to start with `sync/` or `mapping/`
      family: 'MappingOps.updateMapping',
      call: (id) =>
        mappingOps.updateMapping({
          mappingId: id,
          mappingData: { _id: id, name: 'x' } as never,
          state,
        }),
      legalId: 'mapping/managedAlpha_user_systemAzureUser',
      entityId: 'mapping/managedAlpha_user_systemAzureUser',
      method: 'PUT',
      hostileIds: [
        'mapping/../managed/svcacct/x',
        'mapping/a/b',
        'mapping/..',
        'mapping/a?b',
      ],
    },
  ];

  test.each(
    FAMILIES.flatMap((family) =>
      family.hostileIds.map((hostileId) => ({ ...family, hostileId }))
    )
  )(
    '$family refuses the id "$hostileId": no request, and the error holds the message of the guard',
    async ({ call, hostileId }) => {
      const error = await rejection(() => call(hostileId));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        NOT_AN_ENTITY_ID_MESSAGE
      );
      expect(calls).toEqual([]);
    }
  );

  test.each(FAMILIES)(
    '$family sends the legal entity id as it is: one request',
    async ({ call, legalId, entityId, method }) => {
      await call(legalId).catch(() => undefined);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0].method).toBe(method);
      expect(calls[0].url).toBe(
        `https://openam-matrix.example.com/openidm/config/${entityId}`
      );
    }
  );

  test('RemoteProxyOps.readRemoteProxy checks the name of a proxy itself, and sends the legal entity id as it is', async () => {
    await expect(
      remoteProxyOps.readRemoteProxy({
        proxyId: '../managed/svcacct/x',
        state,
      })
    ).rejects.toThrow();
    expect(calls).toEqual([]);
    await remoteProxyOps.readRemoteProxy({
      proxyId: 'FrodoTestRemoteProxy3',
      state,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://openam-matrix.example.com/openidm/config/external.idm/FrodoTestRemoteProxy3'
    );
  });

  test('ThemeOps.readThemes reads ui/themerealm', async () => {
    answer = () => ({ _id: 'ui/themerealm', realm: {} });
    await themeOps.readThemes({ realm: 'alpha', state }).catch(() => undefined);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe(
      'https://openam-matrix.example.com/openidm/config/ui/themerealm'
    );
  });

  test('the AI agent repair reads the entities managed and repo.ds', async () => {
    const tenant = aiAgentTenant.createAIAgentFeatureTenant(state);
    answer = () => ({});
    await tenant.readManagedConfig();
    await tenant.readRepoDs();
    expect(calls.map((call) => call.url.split('/openidm/')[1])).toEqual([
      'config/managed',
      'config/repo.ds',
    ]);
  });
});

describe('what a refused id shows: the progress line, the debug line and the place in the list', () => {
  const stateWithHandlers = () => {
    const withHandlers = StateImpl({});
    withHandlers.setHost('https://openam-matrix.example.com/am');
    const progress: string[] = [];
    const debug: string[] = [];
    withHandlers.setCreateProgressHandler((_type, _total, message) => {
      if (message) progress.push(`create: ${message}`);
      return 'progress-1';
    });
    withHandlers.setUpdateProgressHandler((_id, message) => {
      if (message) progress.push(`update: ${message}`);
    });
    withHandlers.setStopProgressHandler((_id, message) => {
      if (message) progress.push(`stop: ${message}`);
    });
    withHandlers.setDebugHandler((message) => {
      debug.push(
        typeof message === 'string' ? message : JSON.stringify(message)
      );
    });
    return { withHandlers, progress, debug };
  };

  test('the progress line of a listed id that is refused says that the item failed, names its place, and never holds the id', async () => {
    const { withHandlers, progress } = stateWithHandlers();
    answer = (_method, url) =>
      url.includes('_queryFilter')
        ? {
            result: [
              { _id: 'sync' },
              { _id: '../managed/svcacct/zz-token' },
              { _id: 'endpoint/xyz' },
            ],
            resultCount: 3,
            pagedResultsCookie: null,
          }
        : { _id: url.split('/config/')[1] };
    const failures: FrodoError[] = [];
    await ops.exportConfigEntities({
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state: withHandlers,
    });
    expect(progress.join('\n')).not.toContain('zz-token');
    expect(progress).toContain('update: Exporting config entity sync');
    expect(progress).toContain('update: Exporting config entity endpoint/xyz');
    expect(progress).toContain(
      'update: Failed: the config entity number 2 of 3 in the listing has an id that is not valid'
    );
    expect(progress.some((line) => line.includes('Skipping'))).toBe(false);
    // the item is named by its place in the listing, and not by its id
    expect(failures).toHaveLength(1);
    expect(failures[0].getCombinedMessage()).toContain(
      'number 2 of 3 in the listing'
    );
    expect(failures[0].getCombinedMessage()).not.toContain('zz-token');
  });

  test('the debug lines of an import that holds a key that is refused never hold the key, and the item is named by the place of the key', async () => {
    const { withHandlers, debug } = stateWithHandlers();
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    const failures: FrodoError[] = [];
    await ops.importConfigEntities({
      importData: {
        meta: {},
        idm: {
          sync: { _id: 'sync' },
          '../managed/svcacct/zz-token': { _id: 'x' },
          'endpoint/xyz': { _id: 'endpoint/xyz' },
        },
      } as never,
      options: { entitiesToImport: undefined, validate: false },
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state: withHandlers,
    });
    expect(debug.join('\n')).not.toContain('zz-token');
    // the keys that are good are still named in the debug output, as before
    expect(debug).toContain('IdmConfigOps.importConfigEntities: sync');
    expect(debug).toContain('IdmConfigOps.importConfigEntities: endpoint/xyz');
    expect(failures).toHaveLength(1);
    expect(failures[0].getCombinedMessage()).toContain(
      'key number 2 of 3 in the data'
    );
    expect(failures[0].getCombinedMessage()).not.toContain('zz-token');
  });

  test('the place of a refused listed id is its place in what the tenant listed, also on a Cloud tenant where the protected templates are left out', async () => {
    const { withHandlers, progress } = stateWithHandlers();
    withHandlers.setDeploymentType('cloud');
    answer = (_method, url) =>
      url.includes('_queryFilter')
        ? {
            result: [
              { _id: 'emailTemplate/frResetPassword' },
              { _id: '../managed/svcacct/zz-token' },
              { _id: 'sync' },
              { _id: 'a\u001b[31mb' },
              { _id: 'endpoint/xyz' },
            ],
            resultCount: 5,
            pagedResultsCookie: null,
          }
        : { _id: url.split('/config/')[1] };
    const failures: FrodoError[] = [];
    await ops.exportConfigEntities({
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state: withHandlers,
    });
    expect(
      failures.map((failure) => failure.getCombinedMessage().split('\n')[0])
    ).toEqual([
      'Error exporting an idm config entity (number 2 of 5 in the listing) whose id is not one name, or two names joined by one "/"',
      'Error exporting an idm config entity (number 4 of 5 in the listing) whose id is not one name, or two names joined by one "/"',
    ]);
    expect(progress).toContain(
      'update: Failed: the config entity number 2 of 5 in the listing has an id that is not valid'
    );
    expect(progress).toContain(
      'update: Failed: the config entity number 4 of 5 in the listing has an id that is not valid'
    );
    expect(progress.join('\n')).not.toContain('zz-token');
  });

  test('the place of a refused listed id is its place in the listing, also when only some entities are to be exported', async () => {
    answer = (_method, url) =>
      url.includes('_queryFilter')
        ? {
            result: [
              { _id: 'access' },
              { _id: '../managed/svcacct/zz-token' },
              { _id: 'sync' },
              { _id: 'managed' },
              { _id: 'endpoint/xyz' },
            ],
            resultCount: 5,
            pagedResultsCookie: null,
          }
        : { _id: url.split('/config/')[1] };
    const failures: FrodoError[] = [];
    await ops.exportConfigEntities({
      options: {
        entitiesToExport: ['sync', '../managed/svcacct/zz-token'],
      },
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state,
    });
    expect(failures).toHaveLength(1);
    expect(failures[0].getCombinedMessage()).toContain(
      '(number 2 of 5 in the listing)'
    );
    expect(failures[0].getCombinedMessage()).not.toContain('zz-token');
  });

  test('the place of a refused key of an import is its place among the keys of the data, also when only some entities are to be imported', async () => {
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    const failures: FrodoError[] = [];
    await ops.importConfigEntities({
      importData: {
        meta: {},
        idm: {
          sync: { _id: 'sync' },
          '../managed/svcacct/zz-token': { _id: 'x' },
          'a/b/c': { _id: 'y' },
          'endpoint/xyz': { _id: 'endpoint/xyz' },
        },
      } as never,
      options: {
        entitiesToImport: ['../managed/svcacct/zz-token', 'endpoint/xyz'],
        validate: false,
      },
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state,
    });
    expect(failures).toHaveLength(1);
    expect(failures[0].getCombinedMessage().split('\n')[0]).toBe(
      'Error importing an idm config entity (key number 2 of 4 in the data) whose id is not one name, or two names joined by one "/"'
    );
    expect(failures[0].getCombinedMessage()).not.toContain('zz-token');
  });

  test('the place of a refused key of an import is its place among the keys of the data, also when one entity is named', async () => {
    answer = (_method, url) => ({ _id: url.split('/config/')[1] });
    const failures: FrodoError[] = [];
    await ops.importConfigEntities({
      entityId: 'a/b/c',
      importData: {
        meta: {},
        idm: {
          sync: { _id: 'sync' },
          'endpoint/xyz': { _id: 'endpoint/xyz' },
          'a/b/c': { _id: 'y' },
          'ui/themerealm': { _id: 'ui/themerealm' },
        },
      } as never,
      options: { entitiesToImport: undefined, validate: false },
      resultCallback: (error) => {
        if (error) failures.push(error as FrodoError);
      },
      state,
    });
    expect(failures).toHaveLength(1);
    expect(failures[0].getCombinedMessage().split('\n')[0]).toBe(
      'Error importing an idm config entity (key number 3 of 4 in the data) whose id is not one name, or two names joined by one "/"'
    );
  });

  test('the api and the ops layer say what a name is with the same words', async () => {
    const apiError = await rejection(() =>
      api.getConfigEntity({ entityId: '..', state })
    );
    const opsError = await rejection(() =>
      ops.deleteConfigEntity({ entityId: '..', state })
    );
    const rulesOf = (message: string) =>
      /\(a name is: (.*)\)\.$/.exec(message.split('\n').pop() ?? '')?.[1];
    const fromApi = rulesOf(apiError.message);
    const fromOps = rulesOf(
      (opsError as FrodoError).getCombinedMessage().split('\n').pop() ?? ''
    );
    expect(fromApi).toBeDefined();
    expect(fromApi).toBe(fromOps);
    expect(fromApi).toContain('with or without blanks before the ";"');
  });
});
