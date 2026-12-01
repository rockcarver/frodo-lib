import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';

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
 * Before this file, only the three config functions had a test of their guard. All 26 guards (13, 10 and 3) are pinned
 * here, so that a guard that is removed from a function, a function that is added to a module without one, and a change
 * of the list are each a failing test. Each table has a coverage check: it compares the functions that the module exports
 * with the rows of the table, so a new function has to get a row. A row refuses before any request is sent (the fake HTTP
 * client counts them) and has a second test that shows that the guard lets through what it must.
 * Mocked unit test: the HTTP clients of BaseApi are replaced, there are no recordings and no network.
 */

type Call = { method: string; url: string };

const calls: Call[] = [];

/** a fake HTTP client that records every request it is asked to send */
function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      calls.push({ method, url });
      return { data: { result: [] } };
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
}));

const managed = await import('./ManagedObjectApi');
const system = await import('./ManagedSystemObjectApi');
const idmConfig = await import('../ops/IdmConfigOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');

/** the managed system object types, as the guards are meant to know them (a copy, so that a change of the list shows) */
const SYSTEM_TYPES = ['svcacct', 'teammember'];
/** types that are not managed system object types */
const REGULAR_TYPES = ['alpha_user', 'user'];

beforeEach(() => {
  calls.length = 0;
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

type Row = { name: string; call: (type: string) => Promise<unknown> };

const moData = { _id: 'id-1' };
const operations: { operation: 'replace'; field: string; value: string }[] = [
  { operation: 'replace', field: '/description', value: 'x' },
];

describe('the list of managed system object types', () => {
  test('is svcacct and teammember', () => {
    expect(system.MANAGED_SYSTEM_OBJECT_TYPES).toEqual(SYSTEM_TYPES);
  });
});

describe('ManagedObjectApi: every function refuses a managed system object type', () => {
  const rows: Row[] = [
    {
      name: 'getManagedObjectSchema',
      call: (type) => managed.getManagedObjectSchema({ type, state }),
    },
    {
      name: 'getManagedObjectSchemaProperty',
      call: (type) =>
        managed.getManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          state,
        }),
    },
    {
      name: 'putManagedObjectSchemaProperty',
      call: (type) =>
        managed.putManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          propertyData: { type: 'string' },
          state,
        }),
    },
    {
      name: 'deleteManagedObjectSchemaProperty',
      call: (type) =>
        managed.deleteManagedObjectSchemaProperty({
          type,
          propertyName: 'p',
          state,
        }),
    },
    {
      name: 'getManagedObject',
      call: (type) =>
        managed.getManagedObject({ type, id: 'id-1', fields: ['*'], state }),
    },
    {
      name: 'createManagedObject',
      call: (type) => managed.createManagedObject({ type, moData, state }),
    },
    {
      name: 'putManagedObject',
      call: (type) =>
        managed.putManagedObject({ type, id: 'id-1', moData, state }),
    },
    {
      name: 'patchManagedObject',
      call: (type) =>
        managed.patchManagedObject({ type, id: 'id-1', operations, state }),
    },
    {
      name: 'queryManagedObjects',
      call: (type) =>
        managed.queryManagedObjects({ type, filter: 'true', state }),
    },
    {
      name: 'queryRelatedManagedObjects',
      call: (type) =>
        managed.queryRelatedManagedObjects({
          type,
          id: 'id-1',
          relationship: 'members',
          state,
        }),
    },
    {
      name: 'countManagedObjects',
      call: (type) => managed.countManagedObjects({ type, state }),
    },
    {
      name: 'queryAllManagedObjectsByType',
      call: (type) => managed.queryAllManagedObjectsByType({ type, state }),
    },
    {
      name: 'deleteManagedObject',
      call: (type) => managed.deleteManagedObject({ type, id: 'id-1', state }),
    },
  ];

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

describe('ManagedSystemObjectApi: every function refuses a type that is not a managed system object type', () => {
  const rows: Row[] = [
    {
      name: 'getManagedSystemObjectSchema',
      call: (type) => system.getManagedSystemObjectSchema({ type, state }),
    },
    {
      name: 'getManagedSystemObject',
      call: (type) =>
        system.getManagedSystemObject({
          type,
          id: 'id-1',
          fields: ['*'],
          state,
        }),
    },
    {
      name: 'createManagedSystemObject',
      call: (type) => system.createManagedSystemObject({ type, moData, state }),
    },
    {
      name: 'putManagedSystemObject',
      call: (type) =>
        system.putManagedSystemObject({ type, id: 'id-1', moData, state }),
    },
    {
      name: 'patchManagedSystemObject',
      call: (type) =>
        system.patchManagedSystemObject({
          type,
          id: 'id-1',
          operations,
          state,
        }),
    },
    {
      name: 'queryManagedSystemObjects',
      call: (type) =>
        system.queryManagedSystemObjects({ type, filter: 'true', state }),
    },
    {
      name: 'queryRelatedManagedSystemObjects',
      call: (type) =>
        system.queryRelatedManagedSystemObjects({
          type,
          id: 'id-1',
          relationship: 'members',
          state,
        }),
    },
    {
      name: 'countManagedSystemObjects',
      call: (type) => system.countManagedSystemObjects({ type, state }),
    },
    {
      name: 'queryAllManagedSystemObjectsByType',
      call: (type) =>
        system.queryAllManagedSystemObjectsByType({ type, state }),
    },
    {
      name: 'deleteManagedSystemObject',
      call: (type) =>
        system.deleteManagedSystemObject({ type, id: 'id-1', state }),
    },
  ];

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
