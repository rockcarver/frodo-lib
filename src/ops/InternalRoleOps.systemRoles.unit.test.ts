import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import { readerOf } from '../test/utils/FileSetTestKit';
import { FOLDINGS } from '../test/utils/InternalSystemRoleSpellings';
import { FrodoError } from './FrodoError';

/**
 * InternalRoleOps: the internal system roles are out of reach of the regular functions.
 *
 * The internal system roles are the seven roles that the platform defines itself (`openidm-admin`, `openidm-authorized`,
 * `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`), known by id and
 * never by what they grant. No function of `InternalRoleOps` reads, lists, exports, writes, imports or deletes one: a function
 * that is given the id of one refuses it before any request, a list and an export leave the roles out, and a delete of all roles
 * never requests them. The tests run the api layer as it is and replace the HTTP client of BaseApi with a small tenant that holds
 * made-up roles, so every request that a function sends is seen, and a guard of the api layer is part of what is tested.
 *
 * - Section 1: every function that takes a role id or a role name refuses each of the seven ids, in any case, with no request.
 * - Section 2: the functions that list or export all roles, and the delete of all roles: the seven are left out, with one
 *   request for the list (the request that the list always sent), and every other role is dealt with, with or without
 *   privileges. A role that is given privileges is still a system role; a custom role that has none is not one.
 * - Section 3: the imports, the pull and the push of the file set.
 * - Section 4: the one thing that the guard over-protects (a custom role that is named like a built-in), and what stays reachable.
 * Mocked unit test: there are no recordings and no network.
 */

type Call = { method: string; url: string; body?: any };
type Role = Record<string, any> & { _id: string; name: string };

const calls: Call[] = [];
/** the roles that the tenant holds */
let store: Role[] = [];
/** when set, the list answers with these pages, one for each cookie (`p1` asks for the second), instead of the store */
let pages: Role[][] | undefined;

const IDM_URL = 'https://openam-matrix.example.com/openidm';
const LIST_URL = `${IDM_URL}/internal/role?_queryFilter=true&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints`;

function pageOf(result: Role[], cookie: string | null = null) {
  return {
    result,
    resultCount: result.length,
    pagedResultsCookie: cookie,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
}

/** a tenant that holds `store`: lists, queries by name, reads by id, and writes and deletes */
function generate() {
  return {
    get: async (url: string): Promise<{ data: unknown }> => {
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      calls.push({ method: 'GET', url });
      const parsed = new URL(url);
      const [, id] = /\/internal\/role\/(.+)$/.exec(parsed.pathname) ?? [];
      if (id) {
        const role = store.find((r) => r._id === decodeURIComponent(id));
        if (!role) throw new Error('404 not found');
        return { data: role };
      }
      const filter = decodeURIComponent(
        parsed.searchParams.get('_queryFilter') ?? 'true'
      );
      if (pages) {
        const cookie = parsed.searchParams.get('_pagedResultsCookie');
        const index = cookie ? Number(cookie.slice(1)) : 0;
        return {
          data: pageOf(
            pages[index],
            index + 1 < pages.length ? `p${index + 1}` : null
          ),
        };
      }
      const byName = /^name eq '(.*)'$/.exec(filter);
      return {
        data: pageOf(
          byName ? store.filter((r) => r.name === byName[1]) : [...store]
        ),
      };
    },
    put: async (url: string, body: any): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'PUT', url, body });
      return { data: body };
    },
    post: async (url: string, body: any): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'POST', url, body });
      return { data: { ...body, _id: body._id ?? 'generated-id' } };
    },
    patch: async (url: string, body: any): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'PATCH', url, body });
      return { data: {} };
    },
    delete: async (url: string): Promise<{ data: unknown }> => {
      refusal.assertRequestPath(url);
      calls.push({ method: 'DELETE', url });
      const id = decodeURIComponent(
        url.slice(`${IDM_URL}/internal/role/`.length)
      );
      const role = store.find((r) => r._id === id);
      if (!role) throw new Error('404 not found');
      store = store.filter((r) => r !== role);
      return { data: role };
    },
  };
}

const refusal = await import('../api/RequestPathRefusal');
const actualBaseApi = await import('../api/BaseApi');
jest.unstable_mockModule('../api/BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
}));

const ops = await import('./InternalRoleOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');
state.setRealm('alpha');

const SEVEN = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

const PRIVILEGE = {
  name: 'Sample privilege',
  path: 'managed/alpha_user',
  permissions: ['VIEW'],
  actions: [],
  accessFlags: [],
  filter: null,
};

/** a built-in role, as the platform defines it: no privileges */
const builtIn = (id: string): Role => ({
  _id: id,
  name: id,
  description: `The built-in role ${id}`,
  privileges: [],
  temporalConstraints: [],
  condition: null,
});

/** a built-in role that a tenant has given a privilege: it is still an internal system role */
const BUILT_IN_WITH_PRIVILEGES: Role = {
  ...builtIn('openidm-reg'),
  privileges: [PRIVILEGE],
};
const CUSTOM_WITH: Role = {
  _id: '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
  name: 'sample-with-privileges',
  description: 'A custom role that grants a privilege',
  privileges: [PRIVILEGE],
  temporalConstraints: [],
  condition: null,
};
const CUSTOM_WITHOUT: Role = {
  _id: '7b1d1f0e-86a4-4f65-a1d3-95a35a33d8a0',
  name: 'sample-without-privileges',
  description: 'A custom role that grants nothing',
  privileges: [],
  temporalConstraints: [],
  condition: null,
};
/** a custom role that is named like a built-in, with an id of its own */
const CUSTOM_NAMED_LIKE_BUILT_IN: Role = {
  _id: 'c2ab5d0e-3dc5-4f8d-8c4f-0f0d7d1a7d11',
  name: 'platform-provisioning',
  description: 'A custom role that is named like a built-in role',
  privileges: [PRIVILEGE],
  temporalConstraints: [],
  condition: null,
};

const CUSTOM_ROLES = [CUSTOM_WITH, CUSTOM_WITHOUT, CUSTOM_NAMED_LIKE_BUILT_IN];

function everyRole(): Role[] {
  return [
    ...SEVEN.map((id) =>
      id === 'openidm-reg' ? BUILT_IN_WITH_PRIVILEGES : builtIn(id)
    ),
    ...CUSTOM_ROLES,
  ].map((role) => structuredClone(role));
}

const REFUSAL = (id: string) =>
  `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`;

/** The error that a promise rejects with. */
async function failureOf(promise: Promise<unknown>): Promise<FrodoError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FrodoError);
  return error as FrodoError;
}

/** the spellings of an id that a caller may use: as listed, in upper case and with a capital letter at the start */
const spellings = (id: string) => [
  id,
  id.toUpperCase(),
  `${id[0].toUpperCase()}${id.slice(1)}`,
];

const ids = (roles: { _id?: string }[]) => roles.map((role) => role._id);
const methods = (method: string) =>
  calls.filter((call) => call.method === method);

beforeEach(() => {
  calls.length = 0;
  store = everyRole();
  pages = undefined;
});

describe('every function that takes a role id or a role name refuses each internal system role id, in any case, and sends nothing', () => {
  type Row = {
    name: string;
    message: (id: string) => string;
    call: (id: string) => Promise<unknown>;
  };

  const importData = (id: string) => ({
    internalRole: { [id]: { ...builtIn(id), _id: id } as any },
  });

  const rows: Row[] = [
    {
      name: 'createInternalRole (the _id of the data)',
      message: (id) => `Error creating internal role ${id}`,
      call: (id) =>
        ops.createInternalRole({
          roleData: { ...builtIn(id), _id: id } as any,
          state,
        }),
    },
    {
      name: 'readInternalRole',
      message: (id) => `Error reading internal role ${id}`,
      call: (id) => ops.readInternalRole({ roleId: id, state }),
    },
    {
      name: 'readInternalRoleByName',
      message: (id) => `Error reading internal role ${id}`,
      call: (id) => ops.readInternalRoleByName({ roleName: id, state }),
    },
    {
      name: 'updateInternalRole',
      message: (id) => `Error updating internal role ${id}`,
      call: (id) =>
        ops.updateInternalRole({
          roleId: id,
          roleData: builtIn(id) as any,
          state,
        }),
    },
    {
      name: 'deleteInternalRole',
      message: (id) => `Error deleting internal role ${id}`,
      call: (id) => ops.deleteInternalRole({ roleId: id, state }),
    },
    {
      name: 'deleteInternalRoleByName',
      message: (id) => `Error deleting internal role ${id}`,
      call: (id) => ops.deleteInternalRoleByName({ roleName: id, state }),
    },
    {
      name: 'exportInternalRole',
      message: (id) => `Error exporting internal role ${id}`,
      call: (id) => ops.exportInternalRole({ roleId: id, state }),
    },
    {
      name: 'exportInternalRoleByName',
      message: (id) => `Error exporting internal role ${id}`,
      call: (id) => ops.exportInternalRoleByName({ roleName: id, state }),
    },
    {
      name: 'importInternalRole',
      message: (id) => `Error importing internal role ${id}`,
      call: (id) =>
        ops.importInternalRole({
          roleId: id,
          importData: importData(id),
          state,
        }),
    },
    {
      name: 'importInternalRoleByName',
      message: (id) => `Error importing internal role ${id}`,
      call: (id) =>
        ops.importInternalRoleByName({
          roleName: id,
          importData: importData(id),
          state,
        }),
    },
    {
      name: 'importFirstInternalRole (the first role of the data)',
      message: () => 'Error importing first internal role',
      call: (id) =>
        ops.importFirstInternalRole({ importData: importData(id), state }),
    },
  ];

  test('the table names every function of the module that takes a role id or a role name, except the lists', () => {
    const exported = Object.keys(ops)
      .filter(
        (key) => typeof (ops as Record<string, unknown>)[key] === 'function'
      )
      .filter(
        (key) =>
          /^(create|read|update|delete|export|import)(First)?InternalRole/.test(
            key
          ) && !/(Template|Roles)$/.test(key)
      )
      .sort();
    const named = rows.map((row) => row.name.split(' ')[0]).sort();
    expect(named).toEqual(exported);
  });

  test.each(rows)('$name', async ({ call, message }) => {
    for (const id of SEVEN) {
      for (const spelled of spellings(id)) {
        // the by name and by id functions of the import find the entry by the id that the data holds
        const run = call(spelled);
        const error = await failureOf(run);
        const combined = error.getCombinedMessage();
        expect(error.message).toBe(message(spelled));
        // the refusal names the role, in the spelling of the list, and never the spelling that was given
        expect(combined).toContain(REFUSAL(id));
        expect(calls).toEqual([]);
      }
    }
  });
});

describe('a name that folds onto one of the seven ids is refused before any request, as a name that is one of them', () => {
  const byName = [
    {
      name: 'readInternalRoleByName',
      call: (roleName: string) =>
        ops.readInternalRoleByName({ roleName, state }),
    },
    {
      name: 'deleteInternalRoleByName',
      call: (roleName: string) =>
        ops.deleteInternalRoleByName({ roleName, state }),
    },
    {
      name: 'exportInternalRoleByName',
      call: (roleName: string) =>
        ops.exportInternalRoleByName({ roleName, state }),
    },
  ];

  test.each(byName)(
    '$name refuses every folding of each of the seven ids with the refusal of the role that it names, and sends nothing',
    async ({ call }) => {
      let tried = 0;
      for (const id of SEVEN) {
        for (const { name, make } of FOLDINGS) {
          const text = make(id);
          if (text === undefined) continue;
          tried++;
          const error = await failureOf(call(text));
          expect([name, error.getCombinedMessage()]).toEqual([
            name,
            expect.stringContaining(REFUSAL(id)),
          ]);
          expect(calls).toEqual([]);
        }
      }
      expect(tried).toBeGreaterThanOrEqual(55 * 4);
    }
  );

  test('a name with a character that is no folding is looked up as before: one request', async () => {
    await ops
      .readInternalRoleByName({ roleName: 'openidm-admin2', state })
      .catch(() => undefined);
    await ops
      .readInternalRoleByName({ roleName: 'r\u00F4le-admin', state })
      .catch(() => undefined);
    expect(calls).toHaveLength(2);
  });
});

describe('the lists, the exports and the delete of all roles leave the seven out', () => {
  test('readInternalRoles: one request, the request that the list always sent, and every role that is not one of the seven, with or without privileges', async () => {
    const roles = await ops.readInternalRoles({ state });
    expect(ids(roles)).toEqual(ids(CUSTOM_ROLES));
    expect(calls).toEqual([{ method: 'GET', url: LIST_URL }]);
  });

  test('a built-in role that has privileges is left out, a custom role that has none is not', async () => {
    const roles = await ops.readInternalRoles({ state });
    expect(ids(roles)).not.toContain('openidm-reg');
    expect(ids(roles)).toContain(CUSTOM_WITHOUT._id);
  });

  test('a tenant that holds nothing but the seven: an empty list, one request', async () => {
    store = SEVEN.map(builtIn);
    expect(await ops.readInternalRoles({ state })).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  test('a page that holds nothing but the seven does not end the read: the roles of the next page are read, one request for each page', async () => {
    pages = [SEVEN.map(builtIn), [CUSTOM_WITH, CUSTOM_WITHOUT]];
    const roles = await ops.readInternalRoles({ state });
    expect(ids(roles)).toEqual([CUSTOM_WITH._id, CUSTOM_WITHOUT._id]);
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain('_pagedResultsCookie=p1');
  });

  test('queryInternalRoles: the seven are left out of the result also when the filter matches them', async () => {
    const roles = await ops.queryInternalRoles({
      filter: 'true',
      state,
    });
    expect(ids(roles)).toEqual(ids(CUSTOM_ROLES));
    expect(calls).toHaveLength(1);
  });

  test('readInternalRoleByName: the role is found by its name, with one request, as before', async () => {
    const role = await ops.readInternalRoleByName({
      roleName: CUSTOM_WITH.name,
      state,
    });
    expect(role._id).toBe(CUSTOM_WITH._id);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain(
      `_queryFilter=${encodeURIComponent(`name eq '${CUSTOM_WITH.name}'`)}`
    );
  });

  test('exportInternalRoles: the export holds no one of the seven, and every other role', async () => {
    const exported = await ops.exportInternalRoles({ state });
    expect(Object.keys(exported.internalRole)).toEqual(ids(CUSTOM_ROLES));
    for (const id of SEVEN)
      expect(exported.internalRole).not.toHaveProperty(id);
    expect(calls).toEqual([{ method: 'GET', url: LIST_URL }]);
  });

  test('deleteInternalRoles: exactly the roles that are not one of the seven are deleted, with and without privileges, and none of the seven is requested', async () => {
    const deleted = await ops.deleteInternalRoles({ state });
    expect(ids(deleted)).toEqual(ids(CUSTOM_ROLES));
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${LIST_URL}`,
      ...CUSTOM_ROLES.map(
        (role) => `DELETE ${IDM_URL}/internal/role/${role._id}`
      ),
    ]);
    expect(ids(store)).toEqual(SEVEN);
  });

  test('deleteInternalRoles: a tenant that holds nothing but the seven loses nothing, and the call does not fail', async () => {
    store = SEVEN.map(builtIn);
    expect(await ops.deleteInternalRoles({ state })).toEqual([]);
    expect(methods('DELETE')).toEqual([]);
    expect(store).toHaveLength(7);
  });

  test('deleteInternalRoles: a role that cannot be deleted does not stop the others, and the seven are still not requested', async () => {
    // the list still holds a role that is gone from the tenant, so that its delete fails
    pages = [everyRole()];
    store = everyRole().filter((role) => role._id !== CUSTOM_WITH._id);
    const error = await failureOf(ops.deleteInternalRoles({ state }));
    expect(error.message).toBe('Error deleting internal roles');
    expect(error.originalErrors).toHaveLength(1);
    expect(methods('DELETE').map((call) => call.url)).toEqual(
      CUSTOM_ROLES.map((role) => `${IDM_URL}/internal/role/${role._id}`)
    );
    expect(ids(store)).toEqual(SEVEN);
  });
});

describe('the imports, the pull and the push', () => {
  const fileOf = (roles: Role[]) => ({
    internalRole: Object.fromEntries(
      roles.map((role) => [role._id, structuredClone(role)])
    ),
  });

  test('importInternalRoles: every role that is not one of the seven is imported, and each of the seven is one that failed, named in the error', async () => {
    const importData = fileOf([...SEVEN.map(builtIn), CUSTOM_WITH]) as any;
    const error = await failureOf(
      ops.importInternalRoles({ importData, state })
    );
    expect(error.message).toBe('Error importing internal roles');
    expect(error.originalErrors).toHaveLength(7);
    expect(
      error.originalErrors.map((e) => (e as Error).message).sort()
    ).toEqual(SEVEN.map((id) => `Error updating internal role ${id}`).sort());
    for (const id of SEVEN)
      expect(error.getCombinedMessage()).toContain(REFUSAL(id));
    expect(methods('PUT').map((call) => call.url)).toEqual([
      `${IDM_URL}/internal/role/${CUSTOM_WITH._id}`,
    ]);
    expect(calls).toHaveLength(1);
  });

  test('importInternalRoles with a result callback: each of the seven is reported as an error that names it, the other role is imported and returned, and nothing is thrown', async () => {
    const importData = fileOf([...SEVEN.map(builtIn), CUSTOM_WITH]) as any;
    const outcomes: { error?: Error; id?: string }[] = [];
    const imported = await ops.importInternalRoles({
      importData,
      resultCallback: (error, role) => outcomes.push({ error, id: role?._id }),
      state,
    });
    expect(ids(imported)).toEqual([CUSTOM_WITH._id]);
    expect(
      outcomes
        .filter((outcome) => outcome.error)
        .map((outcome) => outcome.error!.message)
        .sort()
    ).toEqual(SEVEN.map((id) => `Error importing internal role ${id}`).sort());
    expect(outcomes.filter((outcome) => outcome.id)).toEqual([
      { error: undefined, id: CUSTOM_WITH._id },
    ]);
    expect(methods('PUT')).toHaveLength(1);
  });

  test('the section of a full import: an import file that holds a system role is one error, "Error Importing Internal Roles", with one nested error for each system role, and the other roles are imported first', async () => {
    const { importWithErrorHandling } =
      await import('../utils/ExportImportUtils');
    const importData = fileOf([...SEVEN.map(builtIn), CUSTOM_WITH]) as any;

    // as the full import calls it: without a callback for the roles, so that the failures are one error
    const reported: Error[] = [];
    const result = await importWithErrorHandling(
      ops.importInternalRoles,
      { importData, state },
      'sample-indicator',
      'Internal Roles',
      (error: Error | undefined) => {
        if (error) reported.push(error);
      }
    );
    expect(result).toBeNull();
    expect(reported).toHaveLength(1);
    expect(reported[0].message).toBe('Error Importing Internal Roles');
    const roles = (reported[0] as FrodoError).originalErrors[0] as FrodoError;
    expect(roles.message).toBe('Error importing internal roles');
    expect(roles.originalErrors).toHaveLength(7);
    expect(methods('PUT').map((call) => call.url)).toEqual([
      `${IDM_URL}/internal/role/${CUSTOM_WITH._id}`,
    ]);

    // without a callback for the sections, the error is thrown, as for any section that fails
    calls.length = 0;
    const thrown = await failureOf(
      importWithErrorHandling(
        ops.importInternalRoles,
        { importData, state },
        'sample-indicator',
        'Internal Roles'
      )
    );
    expect(thrown.message).toBe('Error Importing Internal Roles');
  });

  test('pullInternalRolesConfig: a built-in role that has privileges is not pulled, no finding says so, and the request is the one of the list', async () => {
    const pulled = await ops.pullInternalRolesConfig({ state });
    expect(pulled.findings).toEqual([]);
    const paths = pulled.fileSet.files.map((file) => file.path).sort();
    expect(paths).toEqual(
      [CUSTOM_WITH, CUSTOM_NAMED_LIKE_BUILT_IN]
        .map((role) => `internal-roles/${role.name}.json`)
        .sort()
    );
    expect(calls).toEqual([{ method: 'GET', url: LIST_URL }]);
  });

  test('pushInternalRolesConfig: a file whose id is one of the seven is an outcome with the error and nothing is sent for it, the other files are pushed', async () => {
    const outcomes = await ops.pushInternalRolesConfig({
      reader: readerOf({
        'internal-roles/a-built-in.json': JSON.stringify({
          ...BUILT_IN_WITH_PRIVILEGES,
        }),
        'internal-roles/b-custom.json': JSON.stringify(CUSTOM_WITH),
        'internal-roles/c-upper-case.json': JSON.stringify({
          ...builtIn('OpenIDM-Cert'),
          privileges: [PRIVILEGE],
        }),
      }),
      state,
    });
    expect(outcomes.map((outcome) => outcome.id).sort()).toEqual(
      ['OpenIDM-Cert', CUSTOM_WITH._id, 'openidm-reg'].sort()
    );
    const failed = outcomes.filter((outcome) => outcome.error);
    expect(failed.map((outcome) => outcome.id).sort()).toEqual([
      'OpenIDM-Cert',
      'openidm-reg',
    ]);
    for (const outcome of failed) {
      expect((outcome.error as FrodoError).getCombinedMessage()).toContain(
        // the id of the outcome is the spelling of the file; the refusal names the role in the spelling of the list
        REFUSAL((outcome.id as string).toLowerCase())
      );
    }
    expect(methods('PUT').map((call) => call.url)).toEqual([
      `${IDM_URL}/internal/role/${CUSTOM_WITH._id}`,
    ]);
    expect(calls).toHaveLength(1);
  });
});

describe('what stays reachable, and the one thing that the refusal over-protects', () => {
  test('a custom role that is named like a built-in role, and has an id of its own, is read and deleted by its id', async () => {
    const role = await ops.readInternalRole({
      roleId: CUSTOM_NAMED_LIKE_BUILT_IN._id,
      state,
    });
    expect(role.name).toBe('platform-provisioning');
    await ops.deleteInternalRole({
      roleId: CUSTOM_NAMED_LIKE_BUILT_IN._id,
      state,
    });
    expect(methods('DELETE')).toHaveLength(1);
    expect(ids(store)).not.toContain(CUSTOM_NAMED_LIKE_BUILT_IN._id);
  });

  test('it is reached by its name too, apart from the names that are the ids of the seven: those are refused before any request, so such a role is dealt with by its id only', async () => {
    const error = await failureOf(
      ops.deleteInternalRoleByName({ roleName: 'platform-provisioning', state })
    );
    expect(error.getCombinedMessage()).toContain(
      REFUSAL('platform-provisioning')
    );
    expect(calls).toEqual([]);
    expect(ids(store)).toContain(CUSTOM_NAMED_LIKE_BUILT_IN._id);
  });

  test('a role is looked up by name among the roles that are not one of the seven: a role whose id is a system id is not found by another name', async () => {
    store = [
      { ...builtIn('openidm-admin'), name: 'sample-renamed-built-in' },
      CUSTOM_WITH,
    ];
    const error = await failureOf(
      ops.readInternalRoleByName({ roleName: 'sample-renamed-built-in', state })
    );
    expect(error.getCombinedMessage()).toContain(
      "InternalRole 'sample-renamed-built-in' not found"
    );
    expect(calls).toHaveLength(1);
  });

  test('deleteInternalRole still checks that the id is one name before the comparison with the list: an id with a slash is refused by that precondition (kept in the api, not a guard of the path) and sends nothing', async () => {
    const error = await failureOf(
      ops.deleteInternalRole({ roleId: 'openidm-admin/../x', state })
    );
    expect(error.message).toBe(
      'Error deleting internal role openidm-admin/../x'
    );
    expect(error.getCombinedMessage()).toContain(
      'internal role id is not one name'
    );
    expect(calls).toEqual([]);
  });

  test('the functions that need no role are not affected: the export template is made without a request', () => {
    expect(
      ops.createInternalRoleExportTemplate({ state }).internalRole
    ).toEqual({});
    expect(calls).toEqual([]);
  });
});
