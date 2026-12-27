/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.warnings
 *
 * What a result of the MCP runtime says about the request itself, apart from what the data says
 * (https://github.com/rockcarver/frodo-lib/issues/1291): a top-level `warnings` array of strings, placed before `data`, that is
 * absent when there is nothing to say. Its first producer is a filter of `queryManagedObjects` or `countManagedObjects` with a
 * path into a relationship array, which can match nothing without an error on some tenants and whose negation then matches
 * every object. It is not the top-level `warning`: that field belongs to a result that was cut
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0025-a-result-that-was-cut-says-so-in-the-first-fields-of-the-result.md).
 * Unit test: a loopback server answers, no recordings, no tenant.
 */
import '../index';
import { frodo } from '../lib/FrodoLib';
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';
import { RELATIONSHIP_PATH_FILTER_WARNING } from './CapabilityMetadata';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { detectRelationshipPathFilter } from './ToolRuntime';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const notesOf = (id: string) =>
  inventory.find((descriptor) => descriptor.id === id)?.notes ?? '';

let loopback: Loopback;

beforeAll(async () => {
  loopback = await startLoopback('cloud');
});

afterAll(async () => {
  await loopback.close();
});

beforeEach(() => {
  loopback.seen.length = 0;
});

/** the value of a call that has to end well */
async function valueOf(
  capabilityId: string,
  namedArgs: Record<string, unknown>
) {
  const outcome = await loopback.invoke(capabilityId, namedArgs);
  if (!outcome.ok) throw outcome.error;
  return outcome.value as Record<string, unknown>;
}

describe('a call without a filter', () => {
  test('the result of queryManagedObjects is exactly what it was before the warnings entry: no warnings key, same fields in the same order', async () => {
    const value = await valueOf('idm.managed.queryManagedObjects', {
      type: 'alpha_user',
    });

    expect(Object.keys(value)).toEqual([
      'toolName',
      'descriptorId',
      'truncated',
      'returned',
      'total',
      'data',
      'metadata',
    ]);
    // captured on main before the warnings entry existed
    expect(JSON.stringify(value)).toBe(
      '{"toolName":"frodo_dispatch_read_only","descriptorId":"idm.managed.queryManagedObjects","truncated":false,"returned":1,"total":1,"data":{"_id":"id-1","result":[{"_id":"id-1"}],"resultCount":1,"pagedResultsCookie":null,"totalPagedResults":1},"metadata":{"pagination":{"isPartial":false,"returnedCount":1,"totalCount":1},"result":{"topLevelType":"object","payloadSizeBytes":104,"payloadSizeHuman":"104 B","isLarge":false,"objectKeys":["_id","result","resultCount","pagedResultsCookie","totalPagedResults"],"fieldCounts":{"result":1}}}}'
    );
  });

  test('the result of countManagedObjects has no warnings key either', async () => {
    const value = await valueOf('idm.managed.countManagedObjects', {
      type: 'alpha_user',
    });

    expect(Object.keys(value)).not.toContain('warnings');
  });
});

describe('detectRelationshipPathFilter', () => {
  test.each([
    'roles/_refResourceId eq "x"',
    '!(roles/_refResourceId eq "x")',
    '! ( roles/_refResourceId eq "x" )',
    '!\n(\troles/_refResourceId eq "x")',
    'userName eq "a" and !(roles/_refResourceId eq "x")',
    'userName eq "a" and roles/_refResourceId eq "x"',
    '!(userName eq "x") and roles/_ref pr',
    'roles/_ref eq "managed/alpha_role/x"',
    'roles/_refResourceCollection eq "managed/alpha_role"',
    'roles/_refProperties/_id eq "x"',
    '/roles/_refResourceId eq "x"',
    '/roles[/_refResourceId eq "x"]',
    '/roles[_refResourceId eq "x"]',
    // blanks after the bracket: the expression of a bracket starts at its first token
    'roles[ _refResourceId eq "x"]',
    'roles[\t_ref eq "x"]',
    '/roles[\n  /_refResourceId eq "x" ]',
    // the name ends at a parenthesis, a bracket or a blank
    '(roles/_ref pr)',
    '(roles/_ref)',
    'roles[_ref pr]',
    'roles[_ref]',
    // a single-valued relationship is flagged too: the check is syntactic
    'manager/_ref eq "managed/alpha_user/x"',
    // a value in single quotes is not hidden: it is not a form that the filters have, and it only costs one more sentence
    "userName eq 'a/_ref'",
    // not valid, and flagged: a value that is not quoted can hold a path
    'userName eq x/_ref',
  ])('%j holds a path into a relationship', (filter) => {
    expect(detectRelationshipPathFilter(filter)).toEqual({ path: true });
  });

  test.each([
    'roles pr',
    '_id eq "x"',
    'true',
    '',
    '   ',
    // a path whose segment is not the reference of a relationship
    'address/city eq "Paris"',
    '!(address/city eq "Paris")',
    // a name that merely starts like one
    'roles/_reference eq "x"',
    'roles/_refs eq "x"',
    'roles/_refResourceIdentifier eq "x"',
    'roles/_ref_ eq "x"',
    'roles/_Ref eq "x"',
    // the name of another property, whatever characters it holds
    'roles/_ref-foo eq "x"',
    'roles/_ref.foo eq "x"',
    'roles/_refé eq "x"',
    // the name without a path, and a path that ends before the name
    '_ref eq "x"',
    'roles/ _ref pr',
    // a negation that does not go into a relationship
    '!(userName eq "x")',
    'userName ne "x"',
    // blanks after a bracket do not make the next token a name that is not there
    'roles[ ] and userName pr',
  ])('%j holds no path into a relationship', (filter) => {
    expect(detectRelationshipPathFilter(filter)).toEqual({ path: false });
  });

  test.each([
    // a quoted value that holds what a path looks like
    'userName eq "roles/_refResourceId"',
    'userName eq "/_ref"',
    'userName eq "a[_ref"',
    'userName eq "a[ _ref"',
    // a quote inside a quoted value does not end it
    'userName eq "a\\"b/_ref"',
    // a quoted negation is a value
    'userName eq "!(roles/_ref pr)"',
    // a quote that is not closed hides the rest
    'userName eq "abc/_ref',
  ])('%j: a quoted value is not looked at', (filter) => {
    expect(detectRelationshipPathFilter(filter)).toEqual({ path: false });
  });

  test.each([
    // a quote that is closed ends the value: what follows counts again
    'userName eq "a/_ref" and roles/_refResourceId eq "x"',
    // what stands before a quote that is not closed counts
    'roles/_refResourceId eq "x" and userName eq "abc',
  ])('%j: what is outside the quotes counts', (filter) => {
    expect(detectRelationshipPathFilter(filter)).toEqual({ path: true });
  });

  test.each([undefined, null, 7, true, {}, ['roles/_ref']])(
    'a filter that is not a string (%j) holds nothing',
    (filter) => {
      expect(detectRelationshipPathFilter(filter)).toEqual({ path: false });
    }
  );

  describe('hostile input takes time in proportion to its length', () => {
    const million = 1_000_000;
    test.each([
      ['a million paths that are not references', 'a/'.repeat(million)],
      ['a million quotes, the last one not closed', '"'.repeat(million + 1)],
      ['a million blanks after a bracket', `[${' '.repeat(million)}`],
      [
        'half a million brackets, each followed by a blank',
        '[ '.repeat(500_000),
      ],
      ['one name of two million characters', `/${'a'.repeat(2 * million)}`],
      ['a million backslashes', '\\'.repeat(million)],
      [
        'a string that is not closed and full of escapes',
        `"${'\\"'.repeat(million)}`,
      ],
      ['a million brackets', '['.repeat(million)],
      [
        'names just too long to be references',
        '/_refResourceCollectionX'.repeat(100_000),
      ],
    ])('%s', (_title, filter) => {
      const started = Date.now();
      const found = detectRelationshipPathFilter(filter);
      expect(Date.now() - started).toBeLessThan(3000);
      expect(found.path).toBe(false);
    });
  });
});

describe('a call whose filter goes into a relationship array', () => {
  const NEGATED = '!(roles/_refResourceId eq "x")';
  const PLAIN_PATH = 'roles/_refResourceId eq "x"';
  const ids = [
    'idm.managed.queryManagedObjects',
    'idm.managed.countManagedObjects',
  ];

  test.each(ids)(
    '%s: the result has a warnings entry with the sentence of the notes, before data',
    async (id) => {
      const value = await valueOf(id, { type: 'alpha_user', filter: NEGATED });

      expect(value.warnings).toEqual([RELATIONSHIP_PATH_FILTER_WARNING]);
      expect(notesOf(id)).toContain(RELATIONSHIP_PATH_FILTER_WARNING);
      const keys = Object.keys(value);
      expect(keys.indexOf('warnings')).toBeGreaterThan(-1);
      expect(keys.indexOf('warnings')).toBeLessThan(keys.indexOf('data'));
    }
  );

  test.each(ids)(
    '%s: a path that is not negated has the entry too',
    async (id) => {
      const value = await valueOf(id, {
        type: 'alpha_user',
        filter: PLAIN_PATH,
      });

      expect(value.warnings).toEqual([RELATIONSHIP_PATH_FILTER_WARNING]);
    }
  );

  test.each(ids)(
    '%s: the filter is sent as it was given, and the top-level warning is not used',
    async (id) => {
      const value = await valueOf(id, { type: 'alpha_user', filter: NEGATED });

      expect(
        loopback.seen.some((request) =>
          request.includes(encodeURIComponent(NEGATED))
        )
      ).toBe(true);
      expect(value.warning).toBeUndefined();
      expect(value.truncated).not.toBe(true);
    }
  );
});

describe('the order of the fields of a result that has a warnings entry', () => {
  // https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0025-a-result-that-was-cut-says-so-in-the-first-fields-of-the-result.md
  // asks for the fields that say a result was cut (truncated, returned, total, the continuation, warning) in the first
  // fields, before the data; the warnings entry comes after them and before the data
  const NEGATED = '!(roles/_refResourceId eq "x")';

  test('a query whose result is complete: the completeness fields, then warnings, then data', async () => {
    const value = await valueOf('idm.managed.queryManagedObjects', {
      type: 'alpha_user',
      filter: NEGATED,
    });

    expect(Object.keys(value)).toEqual([
      'toolName',
      'descriptorId',
      'truncated',
      'returned',
      'total',
      'warnings',
      'data',
      'metadata',
    ]);
  });

  test('a count: warnings before data, and no completeness fields, which a count has none of', async () => {
    const value = await valueOf('idm.managed.countManagedObjects', {
      type: 'alpha_user',
      filter: NEGATED,
    });

    expect(Object.keys(value)).toEqual([
      'toolName',
      'descriptorId',
      'warnings',
      'data',
      'metadata',
    ]);
  });

  test('a query whose result the platform pages: the warning of the cut stands before warnings, and both before data', async () => {
    const paged = await startLoopback('cloud', {
      answer: {
        result: [{ _id: 'id-1' }, { _id: 'id-2' }],
        resultCount: 2,
        pagedResultsCookie: 'next-cookie',
        totalPagedResults: 10,
      },
    });
    try {
      const outcome = await paged.invoke('idm.managed.queryManagedObjects', {
        type: 'alpha_user',
        filter: NEGATED,
      });
      if (!outcome.ok) throw outcome.error;
      const value = outcome.value as Record<string, unknown>;

      expect(value.truncated).toBe(true);
      expect(typeof value.warning).toBe('string');
      expect(value.warnings).toEqual([RELATIONSHIP_PATH_FILTER_WARNING]);
      expect(Object.keys(value)).toEqual([
        'toolName',
        'descriptorId',
        'truncated',
        'returned',
        'total',
        'nextPageToken',
        'warning',
        'warnings',
        'data',
        'metadata',
      ]);
    } finally {
      await paged.close();
    }
  });
});

describe('a call whose filter does not go into a relationship array', () => {
  const ids = [
    'idm.managed.queryManagedObjects',
    'idm.managed.countManagedObjects',
  ];

  test.each(ids)('%s: a plain eq filter has no warnings entry', async (id) => {
    const value = await valueOf(id, {
      type: 'alpha_user',
      filter: 'userName eq "x"',
    });

    expect(Object.keys(value)).not.toContain('warnings');
  });

  test.each(ids)(
    '%s: a negated filter that stays on the object has no warnings entry',
    async (id) => {
      const value = await valueOf(id, {
        type: 'alpha_user',
        filter: '!(userName eq "x")',
      });

      expect(Object.keys(value)).not.toContain('warnings');
    }
  );

  test.each(ids)(
    '%s: a quoted value that looks like a path has no warnings entry',
    async (id) => {
      const value = await valueOf(id, {
        type: 'alpha_user',
        filter: 'userName eq "roles/_refResourceId"',
      });

      expect(Object.keys(value)).not.toContain('warnings');
    }
  );

  test('another capability with a filter is not given the entry: the sentence is about managed objects', async () => {
    const value = await valueOf('idm.system.querySystemObjects', {
      systemName: 'ldap',
      systemObjectType: '__ACCOUNT__',
      filter: '!(roles/_refResourceId eq "x")',
    });

    expect(Object.keys(value)).not.toContain('warnings');
  });
});
