/**
 * Unit tests for the scope functions as the `frodo` facade hands them out.
 *
 * Run with:
 *
 *        npm run test:only src/ops/cloud/iga/IgaScopeOps.facade
 *
 * `IgaScopeOps.test.ts` replays recordings through the functions of the module, so it stays green when a method of
 * `frodo.cloud.iga.scope` is registered wrongly or passes its arguments to the wrong parameters. This test calls each of the
 * twelve methods through the facade and checks what it sends and what it returns.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake IGA tenant that behaves like the scope endpoint of the recordings (a list
 * with `_queryFilter`, a read, a write and a delete by id, a create by POST, and a 404 with the message of the recordings for
 * an id that does not exist), so the real api layer and the real ops layer run. No recording, no tenant.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

/** `resource` is what the api layer handed to `generateGovernanceApi` for the request: the api version that it asks for */
type Call = { method: string; url: string; body?: any; resource?: unknown };

const calls: Call[] = [];
/** what the fake tenant holds, by id */
let store: Record<string, any> = {};
let nextId = 1;
/** a status that a request fails with, for the requests that a test cares about */
let failOn: ((call: Call) => number | undefined) | undefined;

const HOST = 'https://openam-matrix.example.com/am';
const SCOPES = 'https://openam-matrix.example.com/iga/governance/scope';

function failure(status: number, message: string, call: Call) {
  return new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_RESPONSE',
    { url: call.url, method: call.method.toLowerCase() } as never,
    undefined,
    {
      status,
      statusText: 'x',
      data: { message },
      headers: {},
      config: {} as never,
    }
  );
}

function page(list: any[]) {
  return { result: list, resultCount: list.length, totalCount: list.length };
}

function handle(call: Call): { data: unknown } {
  const status = failOn?.(call);
  if (status) throw failure(status, 'Injected failure', call);
  const rest = call.url.slice(SCOPES.length);
  const [path, query = ''] = rest.split('?');
  const id = path.slice(1);
  switch (call.method) {
    case 'GET': {
      if (id) {
        if (!store[id]) {
          throw failure(404, `Cannot find scope with id: ${id}`, call);
        }
        return { data: store[id] };
      }
      const byName = /_queryFilter=name%20eq%20%22(.*)%22&_pageSize/.exec(
        query
      );
      const list = Object.values(store).filter(
        (scope: any) => !byName || scope.name === byName[1]
      );
      return { data: page(list) };
    }
    case 'POST': {
      const created = {
        ...call.body,
        id: call.body.id ?? `new-${nextId++}`,
        _rev: 1,
      };
      store[created.id] = created;
      return { data: created };
    }
    case 'PUT': {
      if (!store[id]) {
        throw failure(404, `Cannot find scope with id: ${id}`, call);
      }
      store[id] = { ...call.body, id, _rev: (store[id]._rev ?? 0) + 1 };
      return { data: store[id] };
    }
    case 'DELETE': {
      if (!store[id]) {
        throw failure(404, `Cannot find scope with id: ${id}`, call);
      }
      const deleted = store[id];
      delete store[id];
      return { data: deleted };
    }
    default:
      return { data: page([]) };
  }
}

function generate(args?: { resource?: unknown }) {
  /** a request with a body (PUT and POST) records it; the second argument of the others is the configuration of the request */
  const record =
    (method: string, hasBody: boolean) =>
    async (url: string, second?: any): Promise<{ data: unknown }> => {
      const call: Call = {
        method,
        url,
        body: hasBody ? second : undefined,
        resource: args?.resource,
      };
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      calls.push(call);
      return handle(call);
    };
  return {
    get: record('GET', false),
    put: record('PUT', true),
    post: record('POST', true),
    patch: record('PATCH', true),
    delete: record('DELETE', false),
  };
}

jest.unstable_mockModule('../../../api/BaseApi', () => ({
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

const refusal = await import('../../../api/RequestPathRefusal');
const { default: FrodoLib } = await import('../../../lib/FrodoLib');

const frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});
const scope = () => frodo.cloud.iga.scope;

function scopeOf(id: string, name: string, description = `the ${name} scope`) {
  return {
    id,
    name,
    description,
    status: 'active' as const,
    sourceCondition: { user: { version: 'v2', filter: {} } },
    targetCondition: {},
  };
}

/** the requests that were sent, as `METHOD /path` below the scope endpoint */
const sent = () =>
  calls.map((call) => `${call.method} ${call.url.slice(SCOPES.length)}`);
const LIST = '?_queryFilter=true&_pageSize=10000&_pagedResultsOffset=0';
// the filter is URL encoded in the request that the api layer builds
const BY_NAME = (name: string) =>
  `?_queryFilter=name%20eq%20%22${name}%22&_pageSize=10000&_pagedResultsOffset=0`;

/** the debug messages, the progress bars that were created and the messages of the update calls of the facade state */
let debugMessages: string[] = [];
let progressTotals: number[] = [];

beforeEach(() => {
  calls.length = 0;
  store = {
    a1: scopeOf('a1', 'alpha'),
    b2: scopeOf('b2', 'beta'),
    c3: scopeOf('c3', 'gamma'),
  };
  nextId = 1;
  failOn = undefined;
  debugMessages = [];
  progressTotals = [];
  frodo.state.setForceUpdate(false);
  frodo.state.setDebugHandler((message) => {
    debugMessages.push(String(message));
  });
  frodo.state.setCreateProgressHandler((_type, total) => {
    progressTotals.push(total);
    return `indicator-${progressTotals.length}`;
  });
  frodo.state.setUpdateProgressHandler(() => undefined);
  frodo.state.setStopProgressHandler(() => undefined);
});

describe('the facade of scopes', () => {
  test('has the twelve methods of the module, and no other', () => {
    expect(Object.keys(scope()).sort()).toEqual([
      'createScope',
      'deleteScope',
      'deleteScopeByName',
      'deleteScopes',
      'exportScope',
      'exportScopeByName',
      'exportScopes',
      'importScopes',
      'readScope',
      'readScopeByName',
      'readScopes',
      'updateScope',
    ]);
  });
});

describe('create and read', () => {
  test('createScope posts the scope that it is given and returns the created scope', async () => {
    const created = await scope().createScope(scopeOf('n9', 'nine'));

    expect(sent()).toEqual(['POST ?_action=create']);
    expect(calls[0].body).toEqual(scopeOf('n9', 'nine'));
    expect(created).toMatchObject({ id: 'n9', name: 'nine' });
    expect(store.n9).toBeDefined();
  });

  test('readScope reads the scope of the id that it is given', async () => {
    const read = await scope().readScope('b2');

    expect(sent()).toEqual(['GET /b2']);
    expect(read).toEqual(store.b2);
  });

  test('readScope of an id that does not exist is an error that names the id', async () => {
    await expect(scope().readScope('nope')).rejects.toThrow(
      'Error reading scope nope'
    );
    expect(sent()).toEqual(['GET /nope']);
  });

  test('readScopeByName asks for the name and returns that scope', async () => {
    const read = await scope().readScopeByName('beta');

    expect(sent()).toEqual([`GET ${BY_NAME('beta')}`]);
    expect(read.id).toBe('b2');
  });

  test('readScopeByName of a name that no scope has is an error', async () => {
    await expect(scope().readScopeByName('zzz')).rejects.toThrow(
      'Error reading scope zzz'
    );
  });

  test('readScopes reads the list', async () => {
    const read = await scope().readScopes();

    expect(sent()).toEqual([`GET ${LIST}`]);
    expect(read.map((s) => s.id)).toEqual(['a1', 'b2', 'c3']);
  });

  test('readScopes that fails is an error that says so', async () => {
    failOn = () => 500;

    await expect(scope().readScopes()).rejects.toThrow('Error reading scopes');
  });
});

describe('export', () => {
  test('exportScope reads the scope of the id and exports it under its id', async () => {
    const exported = await scope().exportScope('c3');

    expect(sent()).toEqual(['GET /c3']);
    expect(Object.keys(exported.scope)).toEqual(['c3']);
    expect(exported.scope.c3).toEqual(store.c3);
    expect(exported.meta).toBeDefined();
  });

  test('exportScopeByName looks the scope up by its name and exports it under its id', async () => {
    const exported = await scope().exportScopeByName('gamma');

    expect(sent()).toEqual([`GET ${BY_NAME('gamma')}`]);
    expect(Object.keys(exported.scope)).toEqual(['c3']);
  });

  test('exportScopes exports every scope under its id, with a progress bar of that size', async () => {
    const exported = await scope().exportScopes();

    expect(sent()).toEqual([`GET ${LIST}`]);
    expect(Object.keys(exported.scope)).toEqual(['a1', 'b2', 'c3']);
    expect(progressTotals).toEqual([3]);
  });

  test('exportScopes of a tenant without scopes holds an empty map', async () => {
    store = {};

    const exported = await scope().exportScopes();

    expect(exported.scope).toEqual({});
    expect(progressTotals).toEqual([0]);
  });

  test('the debug messages name the function that sends them', async () => {
    await scope().exportScopes();
    await scope().importScopes({ scope: { a1: store.a1 } });

    expect(debugMessages).toEqual(
      expect.arrayContaining([
        'IgaScopeOps.exportScopes: start',
        'IgaScopeOps.exportScopes: end',
        'IgaScopeOps.importScopes: start',
        'IgaScopeOps.importScopes: end',
      ])
    );
    expect(debugMessages).not.toContain('IgaScopeOps.exportScope: start');
    expect(debugMessages).not.toContain('IgaScopeOps.importScope: start');
  });
});

describe('the api version that the requests ask for', () => {
  // A record of what the module sends, not a check against the service: the value is the one of the events module and
  // the author of the scope module has not said where it comes from.
  test('is protocol=2.1,resource=1.0 on the read, the create, the update and the delete of one scope', async () => {
    frodo.state.setForceUpdate(true);

    await scope().readScope('a1');
    await scope().createScope(scopeOf('n9', 'nine'));
    await scope().updateScope('a1', { ...store.a1, description: 'changed' });
    await scope().deleteScope('c3');

    expect(calls.map((call) => call.method)).toEqual([
      'GET',
      'POST',
      'PUT',
      'DELETE',
    ]);
    for (const call of calls) {
      expect(call.resource).toEqual({
        apiVersion: 'protocol=2.1,resource=1.0',
      });
    }
  });
});

describe('update', () => {
  test('updateScope of a scope that changed reads it, then writes it under the id that it is given', async () => {
    // the id of the call decides which scope is written, whatever id the data holds
    const changed = { ...store.a1, id: 'other', description: 'changed' };

    const updated = await scope().updateScope('a1', changed);

    expect(sent()).toEqual(['GET /a1', 'PUT /a1']);
    expect(updated.description).toBe('changed');
    expect(store.a1.description).toBe('changed');
    expect(store.other).toBeUndefined();
  });

  test('updateScope of a scope that did not change writes nothing and returns null', async () => {
    const updated = await scope().updateScope('a1', { ...store.a1 });

    expect(sent()).toEqual(['GET /a1']);
    expect(updated).toBeNull();
  });

  test('updateScope with force update writes without reading', async () => {
    frodo.state.setForceUpdate(true);

    const updated = await scope().updateScope('a1', { ...store.a1 });

    expect(sent()).toEqual(['PUT /a1']);
    expect(updated.id).toBe('a1');
  });

  test('updateScope of an id that does not exist fails and creates nothing (importScopes creates)', async () => {
    await expect(
      scope().updateScope('nope', scopeOf('nope', 'nope'))
    ).rejects.toThrow('Error updating scope nope');
    // the write that finds no scope is the failure: no create follows
    expect(sent()).toEqual(['GET /nope', 'PUT /nope']);
    expect(store.nope).toBeUndefined();
  });
});

describe('import', () => {
  const file = (...scopes: ReturnType<typeof scopeOf>[]) => ({
    scope: Object.fromEntries(scopes.map((s) => [s.id, s])),
  });

  test('importScopes creates a scope that does not exist and updates one that changed', async () => {
    const imported = await scope().importScopes(
      file(
        scopeOf('z1', 'zed'),
        { ...store.a1, description: 'changed by the file' },
        { ...store.b2 }
      )
    );

    expect(sent()).toEqual([
      'GET /z1',
      'PUT /z1',
      'POST ?_action=create',
      'GET /a1',
      'PUT /a1',
      'GET /b2',
    ]);
    // the unchanged scope is skipped and is not in the result
    expect(imported.map((s) => s.id)).toEqual(['z1', 'a1']);
    expect(store.z1).toBeDefined();
    expect(store.a1.description).toBe('changed by the file');
  });

  test('importScopes with an id imports only the scope of that id', async () => {
    const imported = await scope().importScopes(
      file(scopeOf('z2', 'two'), scopeOf('z3', 'three')),
      'z3'
    );

    expect(imported.map((s) => s.id)).toEqual(['z3']);
    // nothing is requested for the scope that the id leaves out
    expect(sent()).toEqual(['GET /z3', 'PUT /z3', 'POST ?_action=create']);
    expect(store.z3).toBeDefined();
    expect(store.z2).toBeUndefined();
  });

  test('importScopes with a name imports only the scope of that name', async () => {
    const imported = await scope().importScopes(
      file(scopeOf('z2', 'two'), scopeOf('z3', 'three')),
      undefined,
      'two'
    );

    expect(imported.map((s) => s.id)).toEqual(['z2']);
    expect(store.z2).toBeDefined();
    expect(store.z3).toBeUndefined();
  });

  test('importScopes with an id and a name imports only a scope that has both', async () => {
    const data = file(scopeOf('z2', 'two'), scopeOf('z3', 'three'));

    // the id of one scope and the name of another: no scope has both
    expect(await scope().importScopes(data, 'z3', 'two')).toEqual([]);
    expect(sent()).toEqual([]);
    expect(store.z2).toBeUndefined();
    expect(store.z3).toBeUndefined();

    const imported = await scope().importScopes(data, 'z3', 'three');

    expect(imported.map((s) => s.id)).toEqual(['z3']);
    expect(store.z3).toBeDefined();
    expect(store.z2).toBeUndefined();
  });

  test('importScopes hands each result and each failure to the callback, and goes on after a failure', async () => {
    failOn = (call) =>
      call.method === 'PUT' && call.url.endsWith('/z5') ? 500 : undefined;
    const errors: string[] = [];
    const results: string[] = [];

    const imported = await scope().importScopes(
      file(scopeOf('z5', 'five'), scopeOf('z6', 'six')),
      undefined,
      undefined,
      (error, result) => {
        if (error) errors.push(error.message);
        else results.push(result.id);
      }
    );

    expect(errors).toEqual(['Error importing scope five']);
    expect(results).toEqual(['z6']);
    expect(imported.map((s) => s.id)).toEqual(['z6']);
  });

  test('importScopes without a callback stops at the first failure', async () => {
    failOn = (call) =>
      call.method === 'PUT' && call.url.endsWith('/z5') ? 500 : undefined;

    await expect(
      scope().importScopes(file(scopeOf('z5', 'five'), scopeOf('z6', 'six')))
    ).rejects.toThrow('Error importing scope five');
    expect(store.z6).toBeUndefined();
  });
});

describe('delete', () => {
  test('deleteScope deletes the scope of the id and returns it', async () => {
    const deleted = await scope().deleteScope('a1');

    expect(sent()).toEqual(['DELETE /a1']);
    expect(deleted.id).toBe('a1');
    expect(store.a1).toBeUndefined();
  });

  test('deleteScope of an id that does not exist is an error that names the id', async () => {
    await expect(scope().deleteScope('nope')).rejects.toThrow(
      'Error deleting scope nope'
    );
  });

  test('deleteScopeByName finds the scope by its name and deletes it by its id', async () => {
    const deleted = await scope().deleteScopeByName('beta');

    expect(sent()).toEqual([`GET ${BY_NAME('beta')}`, 'DELETE /b2']);
    expect(deleted.id).toBe('b2');
  });

  test('deleteScopes deletes every scope and returns them', async () => {
    const deleted = await scope().deleteScopes();

    expect(sent()).toEqual([
      `GET ${LIST}`,
      'DELETE /a1',
      'DELETE /b2',
      'DELETE /c3',
    ]);
    expect(deleted.map((s) => s.id)).toEqual(['a1', 'b2', 'c3']);
    expect(store).toEqual({});
  });

  test('deleteScopes of a tenant without scopes deletes nothing and returns an empty list', async () => {
    store = {};

    expect(await scope().deleteScopes()).toEqual([]);
    expect(sent()).toEqual([`GET ${LIST}`]);
  });

  test('deleteScopes hands each failure to the callback, tries every scope, and returns only the deleted ones', async () => {
    failOn = (call) =>
      call.method === 'DELETE' && call.url.endsWith('/b2') ? 500 : undefined;
    const errors: string[] = [];
    const results: string[] = [];

    const deleted = await scope().deleteScopes((error, result) => {
      if (error) errors.push(error.message);
      else results.push(result.id);
    });

    expect(sent()).toEqual([
      `GET ${LIST}`,
      'DELETE /a1',
      'DELETE /b2',
      'DELETE /c3',
    ]);
    expect(errors).toEqual(['Error deleting scope beta']);
    expect(results).toEqual(['a1', 'c3']);
    // the scope that failed is not a null entry of the result
    expect(deleted.map((s) => s.id)).toEqual(['a1', 'c3']);
  });

  test('deleteScopes without a callback stops at the first failure', async () => {
    failOn = (call) =>
      call.method === 'DELETE' && call.url.endsWith('/b2') ? 500 : undefined;

    await expect(scope().deleteScopes()).rejects.toThrow(
      'Error deleting scope beta'
    );
    expect(sent()).toEqual([`GET ${LIST}`, 'DELETE /a1', 'DELETE /b2']);
  });
});
