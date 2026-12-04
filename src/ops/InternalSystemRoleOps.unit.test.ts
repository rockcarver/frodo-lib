import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import { FrodoError } from './FrodoError';

/**
 * InternalSystemRoleOps: the three functions that read and delete the internal system roles.
 *
 * The tests run the api layer as it is and replace the HTTP client of BaseApi, so every request that a function sends is
 * seen, with its method and URL: the guards of the api layer are part of what is tested, and a function that is refused
 * sends nothing. The fake client asks the request path guard (`assertRequestPath`, the function that every instance of the
 * library calls) before it records a request. The system functions send the listed spelling of a member and refuse any other
 * id as a type that is not a member, so no id that leaves its route reaches the client: the refusal of the list is what
 * the tests below show. A list that follows the paged results cookie, a page that holds no system role and a delete that the
 * server refuses cannot be recorded without a tenant that holds that many roles, so every answer is scripted.
 * Mocked unit test: there are no recordings and no network.
 */

type Call = { method: string; url: string };

const MAX_REQUESTS = 5;

const calls: Call[] = [];
/** the answers of the GETs, one for each request; the last one is repeated */
let gets: Array<unknown | Error> = [];
/** what a DELETE answers with, or the error that it fails with */
let deleted: unknown | Error = { _id: 'deleted' };

function generate() {
  return {
    get: async (url: string): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'GET', url });
      const requests = calls.filter((call) => call.method === 'GET').length;
      // a read that does not stop at the repeated cookie ends here, with an empty page, so that it fails a request count
      // instead of hanging the run
      if (requests > MAX_REQUESTS) return { data: page([]) };
      const next = gets[Math.min(requests, gets.length) - 1];
      if (next instanceof Error) throw next;
      return { data: next };
    },
    delete: async (url: string): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'DELETE', url });
      if (deleted instanceof Error) throw deleted;
      return { data: deleted };
    },
  };
}

const refusal = await import('../api/RequestPathRefusal');
const actualBaseApi = await import('../api/BaseApi');
jest.unstable_mockModule('../api/BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
}));

const ops = await import('./InternalSystemRoleOps');
const regular = await import('./InternalRoleOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');
state.setRealm('alpha');

const BASE = 'https://openam-matrix.example.com/openidm';

const SEVEN = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

type Page = { result: any[]; pagedResultsCookie: string | null };

/** A page of roles named after the ids, with the cookie that asks for the next page. */
function page(ids: string[], cookie: string | null = null): Page {
  return {
    result: ids.map((id) => ({ _id: id, name: id, description: `role ${id}` })),
    pagedResultsCookie: cookie,
  };
}

/** The error that a promise rejects with. */
async function failureOf(promise: Promise<unknown>): Promise<FrodoError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FrodoError);
  return error as FrodoError;
}

beforeEach(() => {
  calls.length = 0;
  gets = [page([])];
  deleted = { _id: 'deleted' };
});

describe('InternalSystemRoleOps: the module', () => {
  test('has three methods, and none that writes', () => {
    expect(Object.keys(ops.default(state)).sort()).toEqual([
      'deleteInternalSystemRole',
      'readInternalSystemRole',
      'readInternalSystemRoles',
    ]);
  });
});

describe('readInternalSystemRole', () => {
  test.each(SEVEN)(
    '%s: one GET of the role, with the default fields',
    async (id) => {
      gets = [{ _id: id, name: id }];
      const role = await ops.readInternalSystemRole({ roleId: id, state });
      expect(role).toEqual({ _id: id, name: id });
      expect(calls).toEqual([
        {
          method: 'GET',
          url: `${BASE}/internal/role/${id}?_fields=condition,description,name,privileges,temporalConstraints`,
        },
      ]);
    }
  );

  test('an id that is not an internal system role id: one error that says what it is and why, and no request', async () => {
    const error = await failureOf(
      ops.readInternalSystemRole({ roleId: 'a-custom-role', state })
    );
    expect(error.message).toBe(
      'Error reading internal system role a-custom-role'
    );
    expect(error.getCombinedMessage()).toContain(
      `Unsupported internal system role: a-custom-role. The internal system roles are: ${SEVEN.join(', ')}`
    );
    expect(calls).toEqual([]);
  });

  test('a failed request ends as an error of the read with the cause', async () => {
    gets = [new Error('connection reset')];
    const error = await failureOf(
      ops.readInternalSystemRole({ roleId: 'openidm-admin', state })
    );
    expect(error.message).toBe(
      'Error reading internal system role openidm-admin'
    );
    expect(error.getCombinedMessage()).toContain('connection reset');
  });
});

describe('readInternalSystemRoles', () => {
  test('one GET, which is the GET of the regular list, and only the system roles of the answer', async () => {
    gets = [page(['openidm-admin', 'a-custom-role', 'platform-provisioning'])];
    const roles = await ops.readInternalSystemRoles({ state });
    expect(roles.map((role) => role._id)).toEqual([
      'openidm-admin',
      'platform-provisioning',
    ]);
    expect(calls).toHaveLength(1);

    calls.length = 0;
    await regular.readInternalRoles({ state });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${BASE}/internal/role?_queryFilter=true&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints`
    );
  });

  test('the request of the system list is the request of the regular list', async () => {
    await ops.readInternalSystemRoles({ state });
    const system = [...calls];
    calls.length = 0;
    await regular.readInternalRoles({ state });
    expect(system).toEqual(calls);
  });

  test('no system role in the tenant: an empty list', async () => {
    gets = [page(['a-custom-role'])];
    expect(await ops.readInternalSystemRoles({ state })).toEqual([]);
  });

  test('a page that holds no system role does not end the read: the system roles of the next page are found', async () => {
    gets = [
      page(['a-custom-role', 'another-role'], 'c1'),
      page(['openidm-reg', 'a-third-role']),
    ];
    const roles = await ops.readInternalSystemRoles({ state });
    expect(roles.map((role) => role._id)).toEqual(['openidm-reg']);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).not.toContain('_pagedResultsCookie');
    expect(calls[1].url).toContain('_pagedResultsCookie=c1');
  });

  test('a cookie that comes back ends the read with an error that does not hold the cookie', async () => {
    gets = [page(['openidm-admin'], 'c1'), page(['openidm-cert'], 'c1')];
    const error = await failureOf(ops.readInternalSystemRoles({ state }));
    expect(error.message).toBe('Error reading internal system roles');
    expect(error.getCombinedMessage()).toContain('same paged results cookie');
    expect(error.getCombinedMessage()).not.toContain('c1');
    expect(calls).toHaveLength(2);
  });

  test('a failed request ends as an error of the read with the cause', async () => {
    gets = [new Error('503 service unavailable')];
    const error = await failureOf(ops.readInternalSystemRoles({ state }));
    expect(error.message).toBe('Error reading internal system roles');
    expect(error.getCombinedMessage()).toContain('503 service unavailable');
  });
});

describe('deleteInternalSystemRole', () => {
  test.each(SEVEN)(
    '%s: one DELETE of the role, and nothing else',
    async (id) => {
      deleted = { _id: id, name: id };
      const role = await ops.deleteInternalSystemRole({ roleId: id, state });
      expect(role).toEqual({ _id: id, name: id });
      expect(calls).toEqual([
        { method: 'DELETE', url: `${BASE}/internal/role/${id}` },
      ]);
    }
  );

  test('an id in another case is sent with the listed spelling', async () => {
    await ops.deleteInternalSystemRole({ roleId: 'OPENIDM-ADMIN', state });
    expect(calls).toEqual([
      { method: 'DELETE', url: `${BASE}/internal/role/openidm-admin` },
    ]);
  });

  test.each([
    'a-custom-role',
    '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
    'openidm-adminx',
    // what is not a member is refused as a type that is not a member, whatever else is wrong with it: a dot segment, a path, a
    // query, a blank at an end, an escape, an empty id never reach the client
    '',
    '.',
    '..',
    'openidm-admin/..',
    'a?b',
    'openidm-admin ',
    '%2e',
  ])(
    '%j is not an internal system role: refused with the reason, nothing is sent',
    async (id) => {
      const error = await failureOf(
        ops.deleteInternalSystemRole({ roleId: id, state })
      );
      expect(error.message).toBe(`Error deleting internal system role ${id}`);
      expect(error.getCombinedMessage()).toContain(
        `Unsupported internal system role: ${id}`
      );
      expect(calls).toEqual([]);
    }
  );

  test('a delete that the server refuses ends as an error of the delete with the cause', async () => {
    deleted = new Error('409 conflict');
    const error = await failureOf(
      ops.deleteInternalSystemRole({ roleId: 'openidm-cert', state })
    );
    expect(error.message).toBe(
      'Error deleting internal system role openidm-cert'
    );
    expect(error.getCombinedMessage()).toContain('409 conflict');
    expect(calls).toHaveLength(1);
  });
});
