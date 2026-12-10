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
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';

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
async function valueOf(skillId: string, namedArgs: Record<string, unknown>) {
  const outcome = await loopback.invoke(skillId, namedArgs);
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
