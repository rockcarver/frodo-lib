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
 * The key is checked as it is addressed (the decision record of the platform-defined objects): a regular function first
 * refuses a type that is not one name (a slash, `..`, `?`, `#`, `%`, a blank at an end, ...), with a plain `Error`, and only
 * then compares it with the list; a system function refuses every type that is not a member, which a type that is not one
 * name never is. The tables below pin it for every function of both modules and for the facade functions that reach them.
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
const managedOps = await import('../ops/ManagedObjectOps');
const schemaOps = await import('../ops/ManagedObjectSchemaOps');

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

/** one row for each function of ManagedObjectApi (13) */
const regularRows: Row[] = [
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
    call: (type) => system.queryAllManagedSystemObjectsByType({ type, state }),
  },
  {
    name: 'deleteManagedSystemObject',
    call: (type) =>
      system.deleteManagedSystemObject({ type, id: 'id-1', state }),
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
const ONE_NAME_TYPES = ['a b', 'a;b', '${x}', 'alpha_user', 'user'];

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
