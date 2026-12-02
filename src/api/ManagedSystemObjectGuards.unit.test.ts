import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';
import { REQUEST_SEGMENT_REFUSED } from '../test/requestPathRows';

/**
 * The managed system object types (`svcacct`, `teammember`) are kept apart from every other managed object type, in both
 * directions, by guards that sit in the api layer:
 *
 * - every function of `ManagedObjectApi` (13) refuses a managed system object type with a plain `Error` that points at
 *   `ManagedSystemObjectApi`;
 * - every function of `ManagedSystemObjectApi` (10) refuses a type that is not one of the two with a `FrodoError` that lists
 *   the supported types;
 * - the config functions that read, import and remove one entry of a config entity (3, in `IdmConfigOps`) refuse an entry
 *   of the entity `managed` that is named like a managed system object type, because that path reaches the types around
 *   both api modules.
 *
 * The key is checked as it is addressed (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md,
 * the record of the platform-defined objects): a regular function first
 * refuses a type that is not one name (a slash, `..`, `?`, `#`, `%`, a blank at an end, ...), with a plain `Error`, and only
 * then compares it with the list; a system function refuses every type that is not a member, which a type that is not one
 * name never is. The tables below pin it for every function of both modules and for the facade functions that reach them.
 * The same holds for every other value that a regular function puts into the path of a request: the id of an object, the name of
 * a schema property and the name of a relationship: a value such as `../svcacct/x` is resolved by the request layer, so it
 * would reach a system type through a regular type.
 *
 * Before this file, only the three config functions had a test of their guard. All 26 guards (13, 10 and 3) are pinned
 * here, so that a guard that is removed from a function, a function that is added to a module without one, and a change
 * of the list are each a failing test. Each table has a coverage check: it compares the functions that the module exports
 * with the rows of the table, so a new function has to get a row. A row refuses before any request is sent (the fake HTTP
 * client counts them) and has a second test that shows that the guard lets through what it must.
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

const managed = await import('./ManagedObjectApi');
const system = await import('./ManagedSystemObjectApi');
const idmConfig = await import('../ops/IdmConfigOps');
const managedOps = await import('../ops/ManagedObjectOps');
const schemaOps = await import('../ops/ManagedObjectSchemaOps');
const systemOps = await import('../ops/ManagedSystemObjectOps');
// AuthenticateOps first: it and ServiceAccountOps import each other, and only this order evaluates them
await import('../ops/AuthenticateOps');
const serviceAccountOps = await import('../ops/cloud/ServiceAccountOps');
const organizationOps = await import('../ops/OrganizationOps');
const applicationOps = await import('../ops/ApplicationOps');
const agentOps = await import('../ops/AgentOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');

/** the managed system object types, as the guards are meant to know them (a copy, so that a change of the list shows) */
const SYSTEM_TYPES = ['svcacct', 'teammember'];
/** types that are not managed system object types */
const REGULAR_TYPES = ['alpha_user', 'user'];

beforeEach(() => {
  calls.length = 0;
  answer = emptyPage;
});

/** the names of the functions that a module exports, and the names that are missing from, or extra in, a table */
function coverage(
  exported: Record<string, unknown>,
  rows: { name: string }[],
  isCovered: (name: string) => boolean = () => true
) {
  const functions = Object.keys(exported)
    .filter((key) => typeof exported[key] === 'function' && isCovered(key))
    .sort();
  const named = rows.map((row) => row.name).sort();
  return {
    exportedWithoutRow: functions.filter((name) => !named.includes(name)),
    rowWithoutExport: named.filter((name) => !functions.includes(name)),
  };
}

/** the error that a call is rejected with (the test fails when the call resolves) */
async function rejection(call: () => Promise<unknown>): Promise<Error> {
  try {
    await call();
  } catch (error) {
    return error as Error;
  }
  throw new Error('the call was not rejected');
}

type Row = {
  name: string;
  /** the call with the type under test (and legal values for everything else) */
  call: (type: string) => Promise<unknown>;
  /** the method of the request that the function sends */
  method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
  /** the call with a legal type and the value under test as the id (a function that puts an id into the path) */
  byId?: (id: unknown) => Promise<unknown>;
  /** the same for the name of a schema property */
  byProperty?: (propertyName: unknown) => Promise<unknown>;
  /** the same for the name of a relationship */
  byRelationship?: (relationship: unknown) => Promise<unknown>;
};

const moData = { _id: 'id-1' };
const operations: { operation: 'replace'; field: string; value: string }[] = [
  { operation: 'replace', field: '/description', value: 'x' },
];

describe('the list of managed system object types', () => {
  test('is svcacct and teammember', () => {
    expect(system.MANAGED_SYSTEM_OBJECT_TYPES).toEqual(SYSTEM_TYPES);
  });
});

/** one row for each function of ManagedObjectApi (13) */
const regularRows: Row[] = [
  {
    name: 'getManagedObjectSchema',
    method: 'GET',
    call: (type) => managed.getManagedObjectSchema({ type, state }),
  },
  {
    name: 'getManagedObjectSchemaProperty',
    method: 'GET',
    call: (type) =>
      managed.getManagedObjectSchemaProperty({
        type,
        propertyName: 'p',
        state,
      }),
    byProperty: (propertyName) =>
      managed.getManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: propertyName as string,
        state,
      }),
  },
  {
    name: 'putManagedObjectSchemaProperty',
    method: 'PUT',
    call: (type) =>
      managed.putManagedObjectSchemaProperty({
        type,
        propertyName: 'p',
        propertyData: { type: 'string' },
        state,
      }),
    byProperty: (propertyName) =>
      managed.putManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: propertyName as string,
        propertyData: { type: 'string' },
        state,
      }),
  },
  {
    name: 'deleteManagedObjectSchemaProperty',
    method: 'DELETE',
    call: (type) =>
      managed.deleteManagedObjectSchemaProperty({
        type,
        propertyName: 'p',
        state,
      }),
    byProperty: (propertyName) =>
      managed.deleteManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: propertyName as string,
        state,
      }),
  },
  {
    name: 'getManagedObject',
    method: 'GET',
    call: (type) =>
      managed.getManagedObject({ type, id: 'id-1', fields: ['*'], state }),
    byId: (id) =>
      managed.getManagedObject({
        type: 'alpha_user',
        id: id as string,
        fields: ['*'],
        state,
      }),
  },
  {
    name: 'createManagedObject',
    method: 'POST',
    call: (type) => managed.createManagedObject({ type, moData, state }),
  },
  {
    name: 'putManagedObject',
    method: 'PUT',
    call: (type) =>
      managed.putManagedObject({ type, id: 'id-1', moData, state }),
    byId: (id) =>
      managed.putManagedObject({
        type: 'alpha_user',
        id: id as string,
        moData,
        state,
      }),
  },
  {
    name: 'patchManagedObject',
    method: 'PATCH',
    call: (type) =>
      managed.patchManagedObject({ type, id: 'id-1', operations, state }),
    byId: (id) =>
      managed.patchManagedObject({
        type: 'alpha_user',
        id: id as string,
        operations,
        state,
      }),
  },
  {
    name: 'queryManagedObjects',
    method: 'GET',
    call: (type) =>
      managed.queryManagedObjects({ type, filter: 'true', state }),
  },
  {
    name: 'queryRelatedManagedObjects',
    method: 'GET',
    call: (type) =>
      managed.queryRelatedManagedObjects({
        type,
        id: 'id-1',
        relationship: 'members',
        state,
      }),
    byId: (id) =>
      managed.queryRelatedManagedObjects({
        type: 'alpha_role',
        id: id as string,
        relationship: 'members',
        state,
      }),
    byRelationship: (relationship) =>
      managed.queryRelatedManagedObjects({
        type: 'alpha_role',
        id: 'id-1',
        relationship: relationship as string,
        state,
      }),
  },
  {
    name: 'countManagedObjects',
    method: 'GET',
    call: (type) => managed.countManagedObjects({ type, state }),
  },
  {
    name: 'queryAllManagedObjectsByType',
    method: 'GET',
    call: (type) => managed.queryAllManagedObjectsByType({ type, state }),
  },
  {
    name: 'deleteManagedObject',
    method: 'DELETE',
    call: (type) => managed.deleteManagedObject({ type, id: 'id-1', state }),
    byId: (id) =>
      managed.deleteManagedObject({
        type: 'alpha_user',
        id: id as string,
        state,
      }),
  },
];

describe('ManagedObjectApi: every function refuses a managed system object type', () => {
  const rows = regularRows;

  test('the table has a row for every function that the module exports, and no other row', () => {
    expect(coverage(managed, rows)).toEqual({
      exportedWithoutRow: [],
      rowWithoutExport: [],
    });
    expect(rows).toHaveLength(13);
  });

  test.each(rows)(
    '$name refuses each managed system object type with a plain error, before any request',
    async ({ call }) => {
      for (const type of SYSTEM_TYPES) {
        const error = await rejection(() => call(type));
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(FrodoError);
        expect(error.message).toBe(
          `${type} is a managed system object type. Use the ManagedSystemObjectApi for this type.`
        );
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(rows)(
    '$name lets a type that is not a managed system object type through: one request',
    async ({ call }) => {
      for (const type of REGULAR_TYPES) {
        calls.length = 0;
        await call(type);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toContain(`/${type}`);
      }
    }
  );
});

/** one row for each function of ManagedSystemObjectApi (10) */
const systemRows: Row[] = [
  {
    name: 'getManagedSystemObjectSchema',
    method: 'GET',
    call: (type) => system.getManagedSystemObjectSchema({ type, state }),
  },
  {
    name: 'getManagedSystemObject',
    method: 'GET',
    call: (type) =>
      system.getManagedSystemObject({
        type,
        id: 'id-1',
        fields: ['*'],
        state,
      }),
    byId: (id) =>
      system.getManagedSystemObject({
        type: 'svcacct',
        id: id as string,
        fields: ['*'],
        state,
      }),
  },
  {
    name: 'createManagedSystemObject',
    method: 'POST',
    call: (type) => system.createManagedSystemObject({ type, moData, state }),
  },
  {
    name: 'putManagedSystemObject',
    method: 'PUT',
    call: (type) =>
      system.putManagedSystemObject({ type, id: 'id-1', moData, state }),
    byId: (id) =>
      system.putManagedSystemObject({
        type: 'svcacct',
        id: id as string,
        moData,
        state,
      }),
  },
  {
    name: 'patchManagedSystemObject',
    method: 'PATCH',
    call: (type) =>
      system.patchManagedSystemObject({
        type,
        id: 'id-1',
        operations,
        state,
      }),
    byId: (id) =>
      system.patchManagedSystemObject({
        type: 'svcacct',
        id: id as string,
        operations,
        state,
      }),
  },
  {
    name: 'queryManagedSystemObjects',
    method: 'GET',
    call: (type) =>
      system.queryManagedSystemObjects({ type, filter: 'true', state }),
  },
  {
    name: 'queryRelatedManagedSystemObjects',
    method: 'GET',
    call: (type) =>
      system.queryRelatedManagedSystemObjects({
        type,
        id: 'id-1',
        relationship: 'members',
        state,
      }),
    byId: (id) =>
      system.queryRelatedManagedSystemObjects({
        type: 'teammember',
        id: id as string,
        relationship: 'members',
        state,
      }),
    byRelationship: (relationship) =>
      system.queryRelatedManagedSystemObjects({
        type: 'teammember',
        id: 'id-1',
        relationship: relationship as string,
        state,
      }),
  },
  {
    name: 'countManagedSystemObjects',
    method: 'GET',
    call: (type) => system.countManagedSystemObjects({ type, state }),
  },
  {
    name: 'queryAllManagedSystemObjectsByType',
    method: 'GET',
    call: (type) => system.queryAllManagedSystemObjectsByType({ type, state }),
  },
  {
    name: 'deleteManagedSystemObject',
    method: 'DELETE',
    call: (type) =>
      system.deleteManagedSystemObject({ type, id: 'id-1', state }),
    byId: (id) =>
      system.deleteManagedSystemObject({
        type: 'svcacct',
        id: id as string,
        state,
      }),
  },
];

describe('ManagedSystemObjectApi: every function refuses a type that is not a managed system object type', () => {
  const rows = systemRows;

  test('the table has a row for every function that the module exports, and no other row', () => {
    expect(coverage(system, rows)).toEqual({
      exportedWithoutRow: [],
      rowWithoutExport: [],
    });
    expect(rows).toHaveLength(10);
  });

  test.each(rows)(
    '$name refuses a type that is not a managed system object type with a FrodoError, before any request',
    async ({ call }) => {
      for (const type of REGULAR_TYPES) {
        const error = await rejection(() => call(type));
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(
          `Unsupported managed system object type: ${type}. Supported types are: svcacct, teammember`
        );
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(rows)(
    '$name lets each managed system object type through: one request',
    async ({ call }) => {
      for (const type of SYSTEM_TYPES) {
        calls.length = 0;
        await call(type);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toContain(`/${type}`);
      }
    }
  );
});

describe('IdmConfigOps: the functions of one entry of a config entity refuse a managed system object type of the entity managed', () => {
  const rows: {
    name: string;
    call: (entityId: string, name: string) => Promise<unknown>;
  }[] = [
    {
      name: 'readSubConfigEntity',
      call: (entityId, name) =>
        idmConfig.readSubConfigEntity({ entityId, name, state }),
    },
    {
      name: 'importSubConfigEntity',
      call: (entityId, name) =>
        idmConfig.importSubConfigEntity({
          entityId,
          updatedSubConfigEntity: { _id: 'id-1', name },
          options: { entitiesToImport: undefined, validate: false },
          state,
        }),
    },
    {
      name: 'removeSubConfigEntity',
      call: (entityId, name) =>
        idmConfig.removeSubConfigEntity({ entityId, name, state }),
    },
  ];

  test('the table has a row for every function of one entry that the module exports, and no other row', () => {
    expect(
      coverage(idmConfig, rows, (name) => /SubConfigEntity$/.test(name))
    ).toEqual({ exportedWithoutRow: [], rowWithoutExport: [] });
    expect(rows).toHaveLength(3);
  });

  test.each(rows)(
    '$name refuses each managed system object type of the entity managed, before any request',
    async ({ call }) => {
      for (const type of SYSTEM_TYPES) {
        await expect(call('managed', type)).rejects.toMatchObject({
          originalErrors: [
            expect.objectContaining({
              message: `${type} is a managed system object type. Use the ManagedSystemObjectApi for this type.`,
            }),
          ],
        });
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(rows)(
    '$name does not refuse a regular type of the entity managed, nor a name of another entity: the entity is read',
    async ({ call }) => {
      for (const [entityId, name] of [
        ['managed', 'alpha_user'],
        ['sync', 'svcacct'],
      ]) {
        calls.length = 0;
        const error = await rejection(() => call(entityId, name)).catch(
          () => undefined
        );
        const said =
          error instanceof FrodoError
            ? error.getCombinedMessage()
            : (error?.message ?? '');
        expect(said).not.toContain('managed system object type');
        expect(calls.length).toBeGreaterThan(0);
        expect(calls[0].url).toContain(`/config/${entityId}`);
      }
    }
  );
});

/** What the regular functions say of a type that is not one name; the message never holds the type. */
const NOT_ONE_NAME_MESSAGE = 'The managed object type is not one name';

/**
 * Types that are not one name, each with the reason in words. A regular function refuses each before any request: a server
 * may read the path that such a type makes as a path to a system type (`x/../svcacct`), or cut off a part of it.
 */
const NOT_ONE_NAME: [string, unknown][] = [
  ['a path that goes up to a system type', 'x/../svcacct'],
  ['a path that goes up to the other system type', 'alpha_user/../teammember'],
  ['a slash inside', 'a/b'],
  ['the parent folder', '..'],
  ['the current folder', '.'],
  ['an escape of the parent folder', '%2e%2e'],
  ['an escape inside a system type', 'svcacc%74'],
  ['a query', 'a?b'],
  ['a query behind a system type', 'svcacct?x'],
  ['a fragment', 'a#b'],
  ['the empty text', ''],
  ['a trailing slash', 'alpha_user/'],
  ['a leading slash before a system type', '/svcacct'],
  ['a backslash path to a system type', '..\\svcacct'],
  ['a blank at the end of a system type', 'svcacct '],
  ['a blank at the start of a system type', ' teammember'],
  ['a blank before a path parameter of a system type', 'svcacct ;x'],
  ['a path parameter and no name', ';x'],
  [
    'a system type and a path parameter that is not one name (the check runs first)',
    'svcacct;a/b',
  ],
  ['a value that is not text', undefined],
];

/** Types that are one name, and that no function refuses: the platform decides whether such a type exists. */
const ONE_NAME_TYPES = [
  'a b',
  'a;b',
  '${x}',
  'alpha_user',
  'user',
  // the comparison with the list is exact: a case variant and a longer name that starts with a member are other types
  'SVCACCT',
  'Teammember',
  'svcacct_x',
  'teammember2',
];

/** Types that read as a system type with a path parameter behind it: a server may cut the parameter off. */
const SYSTEM_TYPES_WITH_PARAMETER = ['svcacct;x', 'teammember;a=b'];

describe('ManagedObjectApi: every function refuses a type that is not one name, before any request', () => {
  const cases = regularRows.flatMap((row) =>
    NOT_ONE_NAME.map(([why, type]) => ({
      name: row.name,
      why,
      type,
      call: row.call,
    }))
  );

  test.each(cases)(
    '$name refuses $why with a plain error that says the type is not one name',
    async ({ call, type }) => {
      const error = await rejection(() => call(type as string));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(FrodoError);
      expect(error.message).toContain(NOT_ONE_NAME_MESSAGE);
      expect(error.message).not.toContain('system object type');
      expect(calls).toEqual([]);
    }
  );

  test.each(regularRows)(
    '$name refuses every value that isRequestSegment refuses, and the message never holds the type',
    async ({ call }) => {
      for (const [value, why] of REQUEST_SEGMENT_REFUSED) {
        const error = await rejection(() => call(value)).catch(() => {
          throw new Error(`not refused: ${why}`);
        });
        expect(error.message).toContain(NOT_ONE_NAME_MESSAGE);
      }
      const error = await rejection(() => call('zz-token/../x'));
      expect(error.message).not.toContain('zz-token');
      expect(calls).toEqual([]);
    }
  );

  test.each(regularRows)(
    '$name refuses a system type with a path parameter as the system type that it names',
    async ({ call }) => {
      for (const type of SYSTEM_TYPES_WITH_PARAMETER) {
        const error = await rejection(() => call(type));
        expect(error).not.toBeInstanceOf(FrodoError);
        expect(error.message).toBe(
          `${type.split(';')[0]} is a managed system object type. Use the ManagedSystemObjectApi for this type.`
        );
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(regularRows)(
    '$name lets a type that is one name through (a blank inside, a path parameter after a name, a dollar and braces): one request',
    async ({ call }) => {
      for (const type of ONE_NAME_TYPES) {
        calls.length = 0;
        await call(type);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toContain(`/${type}`);
      }
    }
  );
});

describe('ManagedSystemObjectApi: every function refuses a type that is not one name, as a type that is not a member, before any request', () => {
  const lookalikes: [string, unknown][] = [
    ...NOT_ONE_NAME,
    ['the type in capitals', 'SVCACCT'],
    ['a system type and a path parameter', 'svcacct;x'],
    ['the other system type and a path parameter', 'teammember;a=b'],
  ];
  const cases = systemRows.flatMap((row) =>
    lookalikes.map(([why, type]) => ({
      name: row.name,
      why,
      type,
      call: row.call,
    }))
  );

  test.each(cases)(
    '$name refuses $why with a FrodoError that names the members',
    async ({ call, type }) => {
      const error = await rejection(() => call(type as string));
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toContain('Unsupported managed system object type');
      expect(error.message).toContain(
        'Supported types are: svcacct, teammember'
      );
      expect(calls).toEqual([]);
    }
  );

  test.each(systemRows)(
    '$name sends the listed spelling of each member, as it is given: one request',
    async ({ call }) => {
      for (const type of SYSTEM_TYPES) {
        calls.length = 0;
        await call(type);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toContain(`/managed/${type}`);
      }
    }
  );
});

describe('ManagedObjectOps and ManagedObjectSchemaOps: a function that takes a type reaches the guard, before any request', () => {
  const idArgs = { id: 'id-1' };
  const rows: Row[] = [
    {
      name: 'createManagedObject',
      call: (type) => managedOps.createManagedObject({ type, moData, state }),
    },
    {
      name: 'findOrCreateManagedObject',
      call: (type) =>
        managedOps.findOrCreateManagedObject({
          type,
          filter: 'true',
          moData,
          state,
        }),
    },
    {
      name: 'readManagedObject',
      call: (type) =>
        managedOps.readManagedObject({ type, ...idArgs, fields: ['*'], state }),
    },
    {
      name: 'readManagedObjects',
      call: (type) =>
        managedOps.readManagedObjects({ type, fields: ['*'], state }),
    },
    {
      name: 'countManagedObjects',
      call: (type) => managedOps.countManagedObjects({ type, state }),
    },
    {
      name: 'updateManagedObject',
      call: (type) =>
        managedOps.updateManagedObject({ type, ...idArgs, moData, state }),
    },
    {
      name: 'updateManagedObjectProperties',
      call: (type) =>
        managedOps.updateManagedObjectProperties({
          type,
          ...idArgs,
          operations,
          state,
        }),
    },
    {
      name: 'updateManagedObjectsProperties',
      call: (type) =>
        managedOps.updateManagedObjectsProperties({
          type,
          filter: 'true',
          operations,
          state,
        }),
    },
    {
      name: 'queryManagedObjects',
      call: (type) => managedOps.queryManagedObjects({ type, state }),
    },
    {
      name: 'queryRelatedManagedObjects',
      call: (type) =>
        managedOps.queryRelatedManagedObjects({
          type,
          ...idArgs,
          relationship: 'members',
          state,
        }),
    },
    {
      name: 'readRelationship',
      call: (type) =>
        managedOps.readRelationship({
          type,
          ...idArgs,
          field: 'manager',
          state,
        }),
    },
    {
      name: 'addRelationship',
      call: (type) =>
        managedOps.addRelationship({
          type,
          ...idArgs,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'removeRelationship',
      call: (type) =>
        managedOps.removeRelationship({
          type,
          ...idArgs,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'replaceRelationship',
      call: (type) =>
        managedOps.replaceRelationship({
          type,
          ...idArgs,
          field: 'manager',
          target: null,
          state,
        }),
    },
  ];
  const schemaRows: Row[] = [
    {
      name: 'readManagedObjectSchema',
      call: (type) => schemaOps.readManagedObjectSchema({ type, state }),
    },
    {
      name: 'readManagedObjectSchemaProperty',
      call: (type) =>
        schemaOps.readManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          state,
        }),
    },
    {
      name: 'updateManagedObjectSchemaProperty',
      call: (type) =>
        schemaOps.updateManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          propertyData: { type: 'string' },
          state,
        }),
    },
    {
      name: 'removeManagedObjectSchemaProperty',
      call: (type) =>
        schemaOps.removeManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          state,
        }),
    },
  ];
  /** the functions of ManagedObjectOps that no row covers, and why */
  const notInThisTable = [
    'default', // the factory of the facade
    'deleteManagedObject', // the check of lib#1217 and its own test: DeleteFunctions.requestPath.unit.test.ts
    'deleteManagedObjects',
    'resolveUserName', // they never throw: see the test below
    'resolveFullName',
    'resolveIdentity', // it builds the type from a realm: see the test below
  ];

  test('the table has a row for every function of ManagedObjectOps that takes a type, and no other row', () => {
    expect(
      coverage(managedOps, rows, (name) => !notInThisTable.includes(name))
    ).toEqual({ exportedWithoutRow: [], rowWithoutExport: [] });
    expect(rows).toHaveLength(14);
  });

  test('the table of the schema functions has a row for every function that reads or writes a schema through the api', () => {
    expect(
      coverage(schemaOps, schemaRows, (name) =>
        [
          'readManagedObjectSchema',
          'readManagedObjectSchemaProperty',
          'updateManagedObjectSchemaProperty',
          'removeManagedObjectSchemaProperty',
        ].includes(name)
      )
    ).toEqual({ exportedWithoutRow: [], rowWithoutExport: [] });
  });

  test.each(
    [...rows, ...schemaRows].flatMap((row) =>
      NOT_ONE_NAME.filter(([, type]) => typeof type === 'string').map(
        ([why, type]) => ({ name: row.name, why, type, call: row.call })
      )
    )
  )(
    '$name refuses $why: no request, and the error holds the message of the guard',
    async ({ call, type }) => {
      const error = await rejection(() => call(type as string));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        NOT_ONE_NAME_MESSAGE
      );
      expect(calls).toEqual([]);
    }
  );

  test.each(['resolveUserName', 'resolveFullName'] as const)(
    '%s returns the id and sends no request for a type that is not one name',
    async (name) => {
      expect(
        await managedOps[name]({ type: 'x/../svcacct', id: 'id-1', state })
      ).toBe('id-1');
      expect(calls).toEqual([]);
    }
  );

  test('resolveIdentity builds the type from the realm: a realm that is not one name finds nothing and sends no request', async () => {
    const cloud = StateImpl({});
    cloud.setHost('https://openam-matrix.example.com/am');
    cloud.setDeploymentType('cloud');
    const result = await managedOps.resolveIdentity({
      idOrDn: 'id-1',
      realm: 'x/../svcacct',
      state: cloud,
    });
    expect(result.kind).toBe('unknown');
    expect(calls).toEqual([]);
  });
});

/** The names of the properties that a function destructures from its one argument (`{ type, id, state }` gives type, id, state). */
function parameterNames(fn: unknown): string[] {
  const text = Function.prototype.toString.call(fn);
  const match = /^(?:async\s+)?function\s*[\w$]*\s*\(\s*\{([^}]*)\}/.exec(text);
  if (!match)
    throw new Error(`cannot read the parameters of ${text.slice(0, 80)}`);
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

/**
 * Values that are not one name, as the id of an object, the name of a schema property or the name of a relationship: each is
 * refused before any request. A request layer resolves `..` and cuts a query and a fragment off, and a server may decode an
 * escape or trim a blank, so none of them is the object that it names.
 */
const VALUE_NOT_ONE_NAME: [string, unknown][] = [
  ['a path to a system type', '../svcacct/x'],
  ['a path to a system type, one folder deeper', 'a/../../svcacct/x'],
  ['a slash inside', 'a/b'],
  ['the parent folder', '..'],
  ['the current folder', '.'],
  ['an escape of the parent folder', '%2e%2e'],
  ['an escape of a slash', 'a%2fb'],
  ['a query', 'a?b'],
  ['a fragment', 'a#b'],
  ['the empty text', ''],
  ['a trailing slash', 'x/'],
  ['a backslash path to a system type', '..\\svcacct\\x'],
  ['a blank at the end', 'a '],
  ['a blank at the start', ' a'],
  ['a path parameter and no name', ';x'],
  ['the current folder and a path parameter', '.;x'],
  ['the parent folder and a path parameter', '..;x'],
  ['a blank before a path parameter', 'a ;x'],
  ['a slash behind a path parameter', 'a;b/c'],
  ['a control character', 'a\u0000b'],
  ['a lone surrogate', 'a\ud800'],
  ['undefined', undefined],
  ['null', null],
  ['a number', 42],
  ['an object that reads as a name', { toString: () => 'x' }],
  ['an array that reads as a name', ['x']],
];

/** Values that are one name, and that no function refuses as an id, a property name or a relationship name. */
const ONE_NAME_VALUES = [
  '03f4f90e-d1fa-433d-bc67-6349a8a6ca77',
  'a.b',
  'a b',
  'john.doe@matrix', // an id in the form of a user name with an at sign
  'a;b',
  '${x}',
  'a:b',
  '..foo',
  // not a type: the list compares the type and nothing else
  'svcacct',
  'SVCACCT',
];

/** The values that a function puts into a path besides the type, with the word that a message uses for each. */
const VALUE_PARAMETERS = [
  { key: 'byId' as const, parameter: 'id', label: 'id' },
  {
    key: 'byProperty' as const,
    parameter: 'propertyName',
    label: 'schema property name',
  },
  {
    key: 'byRelationship' as const,
    parameter: 'relationship',
    label: 'relationship name',
  },
];

/**
 * The tests of the values that the functions of one api module put into a request path, for the rows that have a caller for
 * them. A message names the value that is wrong (`The managed object id is not one name`) and never holds it.
 */
function valueChecks(
  module: Record<string, unknown>,
  rows: Row[],
  noun: 'managed object' | 'managed system object'
) {
  test.each(VALUE_PARAMETERS)(
    'the rows that test the $parameter are the functions of the module that take a $parameter',
    ({ key, parameter }) => {
      expect(
        rows
          .filter((row) => row[key] !== undefined)
          .map((row) => row.name)
          .sort()
      ).toEqual(takes(module, parameter));
    }
  );

  for (const { key, parameter, label } of VALUE_PARAMETERS.filter(({ key }) =>
    rows.some((row) => row[key] !== undefined)
  )) {
    const message = `The ${noun} ${label} is not one name`;
    const cases = rows
      .filter((row) => row[key] !== undefined)
      .flatMap((row) =>
        VALUE_NOT_ONE_NAME.map(([why, value]) => ({
          name: row.name,
          method: row.method,
          why,
          value,
          call: row[key] as (value: unknown) => Promise<unknown>,
        }))
      );

    test.each(cases)(
      `$name ($method) refuses $why as the ${parameter} with a plain error that says it is not one name`,
      async ({ call, value }) => {
        const error = await rejection(() => call(value));
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(FrodoError);
        expect(error.message).toContain(message);
        expect(calls).toEqual([]);
      }
    );

    test.each(rows.filter((row) => row[key] !== undefined))(
      `$name refuses every value that isRequestSegment refuses as the ${parameter}, and the message never holds it`,
      async (row) => {
        const call = row[key] as (value: unknown) => Promise<unknown>;
        for (const [value, why] of REQUEST_SEGMENT_REFUSED) {
          const error = await rejection(() => call(value)).catch(() => {
            throw new Error(`not refused: ${why}`);
          });
          expect(error.message).toContain(message);
        }
        const error = await rejection(() => call('zz-token/../x'));
        expect(error.message).not.toContain('zz-token');
        expect(calls).toEqual([]);
      }
    );

    test.each(rows.filter((row) => row[key] !== undefined))(
      `$name lets a ${parameter} that is one name through, with the method of the function: one request`,
      async (row) => {
        const call = row[key] as (value: unknown) => Promise<unknown>;
        for (const value of ONE_NAME_VALUES) {
          calls.length = 0;
          await call(value);
          expect(calls).toHaveLength(1);
          expect(calls[0].method).toBe(row.method);
          expect(calls[0].url).toContain(`/${value}`);
        }
      }
    );
  }
}

describe('ManagedObjectApi: every function refuses an id, a property name and a relationship name that is not one name, before any request', () => {
  valueChecks(managed, regularRows, 'managed object');

  test('the type is checked before the id, the property name and the relationship name', async () => {
    const hostile = 'x/../svcacct';
    for (const call of [
      () =>
        managed.getManagedObject({
          type: hostile,
          id: '../svcacct/x',
          fields: ['*'],
          state,
        }),
      () =>
        managed.getManagedObjectSchemaProperty({
          type: hostile,
          propertyName: '../svcacct/x',
          state,
        }),
      () =>
        managed.queryRelatedManagedObjects({
          type: hostile,
          id: '../svcacct/x',
          relationship: '../svcacct/x',
          state,
        }),
    ]) {
      const error = await rejection(call);
      expect(error.message).toContain(NOT_ONE_NAME_MESSAGE);
    }
    expect(calls).toEqual([]);
  });

  test('the id is checked before the relationship name, when both are not one name', async () => {
    const error = await rejection(() =>
      managed.queryRelatedManagedObjects({
        type: 'alpha_role',
        id: '../svcacct/x',
        relationship: '../svcacct/x',
        state,
      })
    );
    expect(error.message).toContain('The managed object id is not one name');
    expect(calls).toEqual([]);
  });
});

describe('ManagedSystemObjectApi: every function refuses an id and a relationship name that is not one name, before any request', () => {
  valueChecks(system, systemRows, 'managed system object');

  test('the type is checked before the id and the relationship name: a type that is not a member is the reason, as a FrodoError', async () => {
    for (const call of [
      () =>
        system.getManagedSystemObject({
          type: 'alpha_user',
          id: '../config/managed',
          fields: ['*'],
          state,
        }),
      () =>
        system.queryRelatedManagedSystemObjects({
          type: 'alpha_user',
          id: '../config/managed',
          relationship: '../config/managed',
          state,
        }),
    ]) {
      const error = await rejection(call);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toContain('Unsupported managed system object type');
    }
    expect(calls).toEqual([]);
  });

  test('the id is checked before the relationship name, when both are not one name', async () => {
    const error = await rejection(() =>
      system.queryRelatedManagedSystemObjects({
        type: 'teammember',
        id: '../config/managed',
        relationship: '../config/managed',
        state,
      })
    );
    expect(error.message).toContain(
      'The managed system object id is not one name'
    );
    expect(calls).toEqual([]);
  });

  test('an id that steers the request out of the type is refused, not sent: the managed configuration is never reached', async () => {
    for (const id of ['../../config/managed', '..', '../alpha_user/x']) {
      await rejection(() =>
        system.getManagedSystemObject({
          type: 'svcacct',
          id,
          fields: ['*'],
          state,
        })
      );
      await rejection(() =>
        system.putManagedSystemObject({ type: 'svcacct', id, moData, state })
      );
      await rejection(() =>
        system.patchManagedSystemObject({
          type: 'svcacct',
          id,
          operations,
          state,
        })
      );
    }
    expect(calls).toEqual([]);
  });
});

/**
 * A function that changes the request when it is given a revision, an exclusive create or a page cookie is tested in that
 * variant too: the check of the id and of the relationship name does not depend on it.
 */
describe('the variants of a function that takes an id: a revision, an exclusive create, a page cookie', () => {
  type Variant = {
    name: string;
    method: 'GET' | 'PUT' | 'PATCH';
    byId?: (id: unknown) => Promise<unknown>;
    byRelationship?: (relationship: unknown) => Promise<unknown>;
  };
  const variants: Variant[] = [
    {
      name: 'ManagedObjectApi.patchManagedObject with a revision',
      method: 'PATCH',
      byId: (id) =>
        managed.patchManagedObject({
          type: 'alpha_user',
          id: id as string,
          operations,
          rev: '1',
          state,
        }),
    },
    {
      name: 'ManagedObjectApi.putManagedObject that fails if the object exists',
      method: 'PUT',
      byId: (id) =>
        managed.putManagedObject({
          type: 'alpha_user',
          id: id as string,
          moData,
          failIfExists: true,
          state,
        }),
    },
    {
      name: 'ManagedObjectApi.queryRelatedManagedObjects with a page cookie',
      method: 'GET',
      byId: (id) =>
        managed.queryRelatedManagedObjects({
          type: 'alpha_role',
          id: id as string,
          relationship: 'members',
          pageCookie: 'c=1',
          state,
        }),
      byRelationship: (relationship) =>
        managed.queryRelatedManagedObjects({
          type: 'alpha_role',
          id: 'id-1',
          relationship: relationship as string,
          pageCookie: 'c=1',
          state,
        }),
    },
    {
      name: 'ManagedSystemObjectApi.patchManagedSystemObject with a revision',
      method: 'PATCH',
      byId: (id) =>
        system.patchManagedSystemObject({
          type: 'svcacct',
          id: id as string,
          operations,
          rev: '1',
          state,
        }),
    },
    {
      name: 'ManagedSystemObjectApi.putManagedSystemObject that fails if the object exists',
      method: 'PUT',
      byId: (id) =>
        system.putManagedSystemObject({
          type: 'svcacct',
          id: id as string,
          moData,
          failIfExists: true,
          state,
        }),
    },
    {
      name: 'ManagedSystemObjectApi.queryRelatedManagedSystemObjects with a page cookie',
      method: 'GET',
      byId: (id) =>
        system.queryRelatedManagedSystemObjects({
          type: 'teammember',
          id: id as string,
          relationship: 'members',
          pageCookie: 'c=1',
          state,
        }),
      byRelationship: (relationship) =>
        system.queryRelatedManagedSystemObjects({
          type: 'teammember',
          id: 'id-1',
          relationship: relationship as string,
          pageCookie: 'c=1',
          state,
        }),
    },
  ];

  for (const key of ['byId', 'byRelationship'] as const) {
    const withKey = variants.filter((variant) => variant[key] !== undefined);

    test.each(
      withKey.flatMap((variant) =>
        VALUE_NOT_ONE_NAME.map(([why, value]) => ({
          name: variant.name,
          why,
          value,
          call: variant[key] as (value: unknown) => Promise<unknown>,
        }))
      )
    )(
      `$name refuses $why as the ${key === 'byId' ? 'id' : 'relationship name'}: no request`,
      async ({ call, value }) => {
        const error = await rejection(() => call(value));
        expect(error.message).toContain('is not one name');
        expect(calls).toEqual([]);
      }
    );

    test.each(withKey)(
      `$name lets a value that is one name through as the ${key === 'byId' ? 'id' : 'relationship name'}: one request`,
      async (variant) => {
        const call = variant[key] as (value: unknown) => Promise<unknown>;
        for (const value of ONE_NAME_VALUES) {
          calls.length = 0;
          await call(value);
          expect(calls).toHaveLength(1);
          expect(calls[0].method).toBe(variant.method);
          expect(calls[0].url).toContain(`/${value}`);
        }
      }
    );
  }
});

describe('ManagedObjectOps and ManagedObjectSchemaOps: a function that takes an id, a property name or a relationship name reaches the guard, before any request', () => {
  const idRows: {
    name: string;
    call: (id: unknown) => Promise<unknown>;
    mayCreate?: boolean;
  }[] = [
    {
      name: 'createManagedObject',
      // without an id the function creates the object and the server gives the id: only an id that is text is checked
      mayCreate: true,
      call: (id) =>
        managedOps.createManagedObject({
          type: 'alpha_user',
          id: id as string,
          moData,
          state,
        }),
    },
    {
      name: 'readManagedObject',
      call: (id) =>
        managedOps.readManagedObject({
          type: 'alpha_user',
          id: id as string,
          fields: ['*'],
          state,
        }),
    },
    {
      name: 'updateManagedObject',
      call: (id) =>
        managedOps.updateManagedObject({
          type: 'alpha_user',
          id: id as string,
          moData,
          state,
        }),
    },
    {
      name: 'updateManagedObjectProperties',
      call: (id) =>
        managedOps.updateManagedObjectProperties({
          type: 'alpha_user',
          id: id as string,
          operations,
          state,
        }),
    },
    {
      name: 'queryRelatedManagedObjects',
      call: (id) =>
        managedOps.queryRelatedManagedObjects({
          type: 'alpha_role',
          id: id as string,
          relationship: 'members',
          state,
        }),
    },
    {
      name: 'readRelationship',
      call: (id) =>
        managedOps.readRelationship({
          type: 'alpha_user',
          id: id as string,
          field: 'manager',
          state,
        }),
    },
    {
      name: 'addRelationship',
      call: (id) =>
        managedOps.addRelationship({
          type: 'alpha_user',
          id: id as string,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'removeRelationship',
      call: (id) =>
        managedOps.removeRelationship({
          type: 'alpha_user',
          id: id as string,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'replaceRelationship',
      call: (id) =>
        managedOps.replaceRelationship({
          type: 'alpha_user',
          id: id as string,
          field: 'manager',
          target: null,
          state,
        }),
    },
  ];
  const propertyRows: {
    name: string;
    call: (value: unknown) => Promise<unknown>;
  }[] = [
    {
      name: 'readManagedObjectSchemaProperty',
      call: (propertyName) =>
        schemaOps.readManagedObjectSchemaProperty({
          type: 'alpha_user',
          propertyName: propertyName as string,
          state,
        }),
    },
    {
      name: 'updateManagedObjectSchemaProperty',
      call: (propertyName) =>
        schemaOps.updateManagedObjectSchemaProperty({
          type: 'alpha_user',
          propertyName: propertyName as string,
          propertyData: { type: 'string' },
          state,
        }),
    },
    {
      name: 'removeManagedObjectSchemaProperty',
      call: (propertyName) =>
        schemaOps.removeManagedObjectSchemaProperty({
          type: 'alpha_user',
          propertyName: propertyName as string,
          state,
        }),
    },
  ];
  const relationshipRows = [
    {
      name: 'queryRelatedManagedObjects',
      call: (relationship: unknown) =>
        managedOps.queryRelatedManagedObjects({
          type: 'alpha_role',
          id: 'id-1',
          relationship: relationship as string,
          state,
        }),
    },
  ];
  /** the functions of ManagedObjectOps that take an id and that no row covers, and why */
  const noIdRow = [
    'deleteManagedObject', // the check of lib#1217 and its own test: DeleteFunctions.requestPath.unit.test.ts
    'deleteManagedObjects',
    'resolveUserName', // they never throw: see the test below
    'resolveFullName',
    'updateManagedObjectsProperties', // the ids come from the tenant: see the test below
  ];

  test('the table has a row for every function of ManagedObjectOps that takes an id, and no other row', () => {
    expect(
      takes(managedOps, 'id').filter((name) => !noIdRow.includes(name))
    ).toEqual(idRows.map((row) => row.name).sort());
  });

  test('the table has a row for every function of ManagedObjectOps that takes a relationship name', () => {
    expect(takes(managedOps, 'relationship')).toEqual(
      relationshipRows.map((row) => row.name).sort()
    );
  });

  test.each(
    [
      ['id', 'The managed object id is not one name', idRows],
      [
        'propertyName',
        'The managed object schema property name is not one name',
        propertyRows,
      ],
      [
        'relationship',
        'The managed object relationship name is not one name',
        relationshipRows,
      ],
    ].flatMap(([parameter, message, rows]) =>
      (rows as typeof idRows).flatMap((row) =>
        VALUE_NOT_ONE_NAME.filter(
          ([, value]) => !(row.mayCreate && !value)
        ).map(([why, value]) => ({
          name: row.name,
          parameter: parameter as string,
          message: message as string,
          why,
          value,
          call: row.call,
        }))
      )
    )
  )(
    '$name refuses $why as the $parameter: no request, and the error holds the message of the guard',
    async ({ call, value, message }) => {
      const error = await rejection(() => call(value));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(message);
      expect(calls).toEqual([]);
    }
  );

  test.each(['resolveUserName', 'resolveFullName'] as const)(
    '%s returns the id and sends no request for an id that is not one name',
    async (name) => {
      for (const id of ['../svcacct/x', 'a/b', '..', '']) {
        expect(await managedOps[name]({ type: 'alpha_user', id, state })).toBe(
          id
        );
      }
      expect(calls).toEqual([]);
    }
  );

  test('resolveIdentity with a realm reads a user by the id that it is given: an id that is not one name finds nothing and sends no request', async () => {
    const cloud = StateImpl({});
    cloud.setHost('https://openam-matrix.example.com/am');
    cloud.setDeploymentType('cloud');
    const result = await managedOps.resolveIdentity({
      idOrDn: '../svcacct/x',
      realm: 'alpha',
      state: cloud,
    });
    expect(result.kind).toBe('unknown');
    expect(calls).toEqual([]);
  });

  const pageWithAnIdThatIsNotOneName = (method: string) =>
    method === 'GET'
      ? {
          result: [{ _id: '../svcacct/x' }, { _id: 'ok-1' }],
          resultCount: 2,
          pagedResultsCookie: null,
          totalPagedResults: 2,
        }
      : {};

  test('an id that the tenant returns is checked as well: updateManagedObjectsProperties sends nothing for it, and goes on with the others', async () => {
    answer = pageWithAnIdThatIsNotOneName;
    const error = await rejection(() =>
      managedOps.updateManagedObjectsProperties({
        type: 'alpha_user',
        filter: 'true',
        operations,
        state,
      })
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'The managed object id is not one name'
    );
    const sent = calls.filter((call) => call.method !== 'GET');
    expect(sent.map((call) => call.method)).toEqual(['PATCH']);
    expect(sent[0].url).toContain('/alpha_user/ok-1');
    expect(calls.some((call) => call.url.includes('svcacct'))).toBe(false);
  });

  test('an id that the tenant returns is checked as well: deleteManagedObjects sends nothing for it', async () => {
    answer = pageWithAnIdThatIsNotOneName;
    const error = await rejection(() =>
      managedOps.deleteManagedObjects({
        type: 'alpha_user',
        filter: 'true',
        state,
      })
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'The managed object id is not one name'
    );
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
    expect(calls.some((call) => call.url.includes('svcacct'))).toBe(false);
  });
});

describe('ManagedSystemObjectOps and ServiceAccountOps: a function that takes an id reaches the guard of the system api, before any request', () => {
  const idRows: {
    name: string;
    call: (id: unknown) => Promise<unknown>;
    mayCreate?: boolean;
  }[] = [
    {
      name: 'createManagedSystemObject',
      // without an id the function creates the object and the server gives the id
      mayCreate: true,
      call: (id) =>
        systemOps.createManagedSystemObject({
          type: 'svcacct',
          id: id as string,
          moData,
          state,
        }),
    },
    {
      name: 'readManagedSystemObject',
      call: (id) =>
        systemOps.readManagedSystemObject({
          type: 'svcacct',
          id: id as string,
          fields: ['*'],
          state,
        }),
    },
    {
      name: 'updateManagedSystemObject',
      call: (id) =>
        systemOps.updateManagedSystemObject({
          type: 'svcacct',
          id: id as string,
          moData,
          state,
        }),
    },
    {
      name: 'updateManagedSystemObjectProperties',
      call: (id) =>
        systemOps.updateManagedSystemObjectProperties({
          type: 'svcacct',
          id: id as string,
          operations,
          state,
        }),
    },
    {
      name: 'queryRelatedManagedSystemObjects',
      call: (id) =>
        systemOps.queryRelatedManagedSystemObjects({
          type: 'teammember',
          id: id as string,
          relationship: 'members',
          state,
        }),
    },
    {
      name: 'readRelationship',
      call: (id) =>
        systemOps.readRelationship({
          type: 'svcacct',
          id: id as string,
          field: 'owner',
          state,
        }),
    },
    {
      name: 'addRelationship',
      call: (id) =>
        systemOps.addRelationship({
          type: 'svcacct',
          id: id as string,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'removeRelationship',
      call: (id) =>
        systemOps.removeRelationship({
          type: 'svcacct',
          id: id as string,
          field: 'roles',
          target: { type: 'alpha_role', id: 'role-1' },
          state,
        }),
    },
    {
      name: 'replaceRelationship',
      call: (id) =>
        systemOps.replaceRelationship({
          type: 'svcacct',
          id: id as string,
          field: 'owner',
          target: null,
          state,
        }),
    },
  ];
  /** the functions of ManagedSystemObjectOps that take an id and that no row covers, and why */
  const noIdRow = [
    'deleteManagedSystemObject', // the check of lib#1218 and its own test: DeleteFunctions.requestPath.unit.test.ts
    'deleteManagedSystemObjects',
    'updateManagedSystemObjectsProperties', // the ids come from the tenant: see the test below
  ];

  test('the table has a row for every function of ManagedSystemObjectOps that takes an id, and no other row', () => {
    expect(
      takes(systemOps, 'id').filter((name) => !noIdRow.includes(name))
    ).toEqual(idRows.map((row) => row.name).sort());
  });

  test.each(
    idRows.flatMap((row) =>
      VALUE_NOT_ONE_NAME.filter(([, value]) => !(row.mayCreate && !value)).map(
        ([why, value]) => ({
          name: row.name,
          why,
          value,
          call: row.call,
        })
      )
    )
  )(
    '$name refuses $why as the id: no request, and the error holds the message of the guard',
    async ({ call, value }) => {
      const error = await rejection(() => call(value));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        'The managed system object id is not one name'
      );
      expect(calls).toEqual([]);
    }
  );

  test('queryRelatedManagedSystemObjects refuses a relationship name that is not one name: no request', async () => {
    for (const [, value] of VALUE_NOT_ONE_NAME) {
      const error = await rejection(() =>
        systemOps.queryRelatedManagedSystemObjects({
          type: 'teammember',
          id: 'id-1',
          relationship: value as string,
          state,
        })
      );
      expect((error as FrodoError).getCombinedMessage()).toContain(
        'The managed system object relationship name is not one name'
      );
    }
    expect(calls).toEqual([]);
  });

  test('an id that the tenant returns is checked as well: updateManagedSystemObjectsProperties sends nothing for it, and goes on with the others', async () => {
    answer = (method) =>
      method === 'GET'
        ? {
            result: [{ _id: '../../config/managed' }, { _id: 'ok-1' }],
            resultCount: 2,
            pagedResultsCookie: null,
            totalPagedResults: 2,
          }
        : {};
    const error = await rejection(() =>
      systemOps.updateManagedSystemObjectsProperties({
        type: 'svcacct',
        filter: 'true',
        operations,
        state,
      })
    );
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'The managed system object id is not one name'
    );
    const sent = calls.filter((call) => call.method !== 'GET');
    expect(sent.map((call) => call.method)).toEqual(['PATCH']);
    expect(sent[0].url).toContain('/svcacct/ok-1');
    expect(calls.some((call) => call.url.includes('config'))).toBe(false);
  });

  test('getServiceAccount refuses an id that is not one name: no request, and the id of a service account (a uuid) is read', async () => {
    for (const [, value] of VALUE_NOT_ONE_NAME) {
      const error = await rejection(() =>
        serviceAccountOps.getServiceAccount({
          serviceAccountId: value as string,
          state,
        })
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        'The managed system object id is not one name'
      );
    }
    expect(calls).toEqual([]);
    await serviceAccountOps.getServiceAccount({
      serviceAccountId: '03f4f90e-d1fa-433d-bc67-6349a8a6ca77',
      state,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toContain(
      '/managed/svcacct/03f4f90e-d1fa-433d-bc67-6349a8a6ca77'
    );
  });
});

describe('resolveIdentity without a realm reads a system object by the id that it is given: an id that is not one name is not sent', () => {
  const cloudWithoutRealm = () => {
    const cloud = StateImpl({});
    cloud.setHost('https://openam-matrix.example.com/am');
    cloud.setDeploymentType('cloud');
    return cloud;
  };

  test.each([
    [
      'a DN whose id steers to the managed configuration',
      'id=../../config/managed,ou=user,ou=am-config',
    ],
    [
      'a DN whose id is a path to another type',
      'id=../alpha_user/x,ou=user,ou=am-config',
    ],
    [
      'a bare id that steers to the managed configuration',
      '../../config/managed',
    ],
    ['a bare id that is a path to another type', '../svcacct/x'],
    ['the parent folder', '..'],
    ['a slash inside', 'a/b'],
    ['a query', 'a?b'],
    ['a blank at the end', 'a '],
  ])(
    'refuses %s: the identity is unknown and nothing is sent',
    async (_why, idOrDn) => {
      const result = await managedOps.resolveIdentity({
        idOrDn,
        state: cloudWithoutRealm(),
      });
      expect(result.kind).toBe('unknown');
      expect(calls).toEqual([]);
    }
  );

  test.each([
    ['a uuid', '03f4f90e-d1fa-433d-bc67-6349a8a6ca77'],
    [
      'a DN without a realm',
      'id=03f4f90e-d1fa-433d-bc67-6349a8a6ca77,ou=user,ou=am-config',
    ],
  ])(
    'reads %s as a service account: one request, to the type svcacct',
    async (_why, idOrDn) => {
      const result = await managedOps.resolveIdentity({
        idOrDn,
        state: cloudWithoutRealm(),
      });
      expect(result.kind).toBe('service');
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe('GET');
      expect(calls[0].url).toContain(
        '/managed/svcacct/03f4f90e-d1fa-433d-bc67-6349a8a6ca77?'
      );
    }
  );
});

describe('the functions that read a relationship property of a schema, and the functions that build a type from a realm', () => {
  const fields = {
    targetObject: 'alpha_role',
    many: false,
    queryFields: ['name'],
  };
  const relationshipRows: {
    name: string;
    byType: (type: string) => Promise<unknown>;
    byProperty: (propertyName: string) => Promise<unknown>;
  }[] = [
    {
      name: 'createManagedObjectSchemaRelationshipProperty',
      byType: (type) =>
        schemaOps.createManagedObjectSchemaRelationshipProperty({
          type,
          propertyName: 'agent',
          fields,
          state,
        }),
      byProperty: (propertyName) =>
        schemaOps.createManagedObjectSchemaRelationshipProperty({
          type: 'alpha_user',
          propertyName,
          fields,
          state,
        }),
    },
    {
      name: 'updateManagedObjectSchemaRelationshipProperty',
      byType: (type) =>
        schemaOps.updateManagedObjectSchemaRelationshipProperty({
          type,
          propertyName: 'agent',
          changedFields: { title: 't' },
          state,
        } as never),
      byProperty: (propertyName) =>
        schemaOps.updateManagedObjectSchemaRelationshipProperty({
          type: 'alpha_user',
          propertyName,
          changedFields: { title: 't' },
          state,
        } as never),
    },
    {
      name: 'removeManagedObjectSchemaRelationshipProperty',
      byType: (type) =>
        schemaOps.removeManagedObjectSchemaRelationshipProperty({
          type,
          propertyName: 'agent',
          state,
        } as never),
      byProperty: (propertyName) =>
        schemaOps.removeManagedObjectSchemaRelationshipProperty({
          type: 'alpha_user',
          propertyName,
          state,
        } as never),
    },
    {
      name: 'readManagedObjectSchemaRelationshipPropertyOrNull',
      byType: (type) =>
        schemaOps.readManagedObjectSchemaRelationshipPropertyOrNull({
          type,
          propertyName: 'agent',
          state,
        }),
      byProperty: (propertyName) =>
        schemaOps.readManagedObjectSchemaRelationshipPropertyOrNull({
          type: 'alpha_user',
          propertyName,
          state,
        }),
    },
  ];

  test.each(
    relationshipRows.flatMap((row) => [
      ...['x/../svcacct', 'a/b', '..', 'a?b', ''].map((value) => ({
        name: row.name,
        parameter: 'type',
        value,
        call: row.byType,
      })),
      ...['../svcacct/x', 'a/b', '..', 'a?b', ''].map((value) => ({
        name: row.name,
        parameter: 'property name',
        value,
        call: row.byProperty,
      })),
    ])
  )(
    '$name refuses the $parameter "$value" as not one name: an error and no request, never "not found"',
    async ({ call, value }) => {
      const error = await rejection(() => call(value));
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).getCombinedMessage()).toContain(
        'is not one name'
      );
      expect(calls).toEqual([]);
    }
  );

  const cloud = (realm: string) => {
    const cloudState = StateImpl({});
    cloudState.setHost('https://openam-matrix.example.com/am');
    cloudState.setDeploymentType('cloud');
    cloudState.setRealm(realm);
    return cloudState;
  };
  const managedRequests = () =>
    calls.filter((call) => /\/(schema\/)?managed\//.test(call.url));
  const readers: {
    name: string;
    call: (realm: string) => Promise<unknown>;
    type: string;
  }[] = [
    {
      name: 'OrganizationOps.readOrganizations',
      call: (realm) =>
        organizationOps.readOrganizations({ state: cloud(realm) }),
      type: 'organization',
    },
    {
      name: 'ApplicationOps.readApplications',
      call: (realm) => applicationOps.readApplications({ state: cloud(realm) }),
      type: 'application',
    },
    {
      name: 'AgentOps.readAIAgents (with the identities)',
      call: (realm) =>
        agentOps.readAIAgents({
          includeAgentIdentity: true,
          state: cloud(realm),
        }),
      type: 'aiagent',
    },
  ];

  test.each(
    readers.flatMap((reader) =>
      ['/a?b', '/a#b', '/a%2fb', '/a\\b'].map((realm) => ({
        ...reader,
        realm,
      }))
    )
  )(
    '$name builds a type that is not one name from the realm "$realm": no request for it',
    async ({ call, realm }) => {
      await call(realm).catch(() => undefined);
      expect(managedRequests()).toEqual([]);
    }
  );

  test.each(readers)(
    '$name builds a type that is one name from the realm /alpha: it reads the type alpha_$type',
    async ({ call, type }) => {
      await call('/alpha').catch(() => undefined);
      expect(managedRequests().length).toBeGreaterThan(0);
      expect(managedRequests()[0].url).toContain(`/managed/alpha_${type}`);
    }
  );

  test('OrganizationOps.readOrganizations on the root realm of a Cloud deployment builds a type that is not one name: no request', async () => {
    await organizationOps
      .readOrganizations({ state: cloud('/') })
      .catch(() => undefined);
    expect(calls).toEqual([]);
  });
});

describe('ManagedObjectOps.createManagedObject: an id that is not given creates the object, an id that is given is checked', () => {
  test.each([
    ['an empty text', ''],
    ['null', null],
    ['zero', 0],
    ['undefined', undefined],
  ])('%s means no id: one POST, and no id in the path', async (_why, id) => {
    await managedOps.createManagedObject({
      type: 'alpha_user',
      id: id as unknown as string,
      moData,
      state,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toContain('/managed/alpha_user?_action=create');
  });

  test.each([
    ['a number that is not zero', 5],
    ['an object', { toString: () => 'x' }],
    ['a path to a system type', '../svcacct/x'],
  ])('%s is an id, and it is not one name: no request', async (_why, id) => {
    const error = await rejection(() =>
      managedOps.createManagedObject({
        type: 'alpha_user',
        id: id as unknown as string,
        moData,
        state,
      })
    );
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'The managed object id is not one name'
    );
    expect(calls).toEqual([]);
  });
});

describe('ManagedSystemObjectOps.createManagedSystemObject: an id that is not given creates the object, an id that is given is checked', () => {
  test.each([
    ['an empty text', ''],
    ['null', null],
    ['zero', 0],
    ['undefined', undefined],
  ])('%s means no id: one POST, and no id in the path', async (_why, id) => {
    await systemOps.createManagedSystemObject({
      type: 'svcacct',
      id: id as unknown as string,
      moData,
      state,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toContain('/managed/svcacct?_action=create');
  });

  test.each([
    ['a number that is not zero', 5],
    ['an object', { toString: () => 'x' }],
    ['a path to the managed configuration', '../../config/managed'],
  ])('%s is an id, and it is not one name: no request', async (_why, id) => {
    const error = await rejection(() =>
      systemOps.createManagedSystemObject({
        type: 'svcacct',
        id: id as unknown as string,
        moData,
        state,
      })
    );
    expect((error as FrodoError).getCombinedMessage()).toContain(
      'The managed system object id is not one name'
    );
    expect(calls).toEqual([]);
  });

  test('an id that is one name is written with a PUT that fails if the object exists', async () => {
    await systemOps.createManagedSystemObject({
      type: 'svcacct',
      id: 'ok-1',
      moData,
      state,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('PUT');
    expect(calls[0].url).toContain('/managed/svcacct/ok-1');
  });
});
