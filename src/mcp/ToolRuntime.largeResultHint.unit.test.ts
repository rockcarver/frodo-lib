/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.largeResultHint
 *
 * A result that is large for inline agent use says so in `metadata.result.warning`, and says how to narrow the request. The
 * generic text names things that most capabilities do not have, so a capability can carry its own hint in its descriptor, and
 * the runtime writes that hint where the generic text was. A capability without a hint keeps the generic text. Unit test: fake
 * methods, no recordings, no tenant.
 */
import '../index';
import { frodo } from '../lib/FrodoLib';
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type {
  McpCapabilityDescriptor,
  McpCapabilityParameter,
} from './CapabilityTypes';
import { buildToolManifest } from './ToolManifest';
import {
  createToolRuntime,
  McpToolExecutionResult,
  McpToolRuntimeOptions,
} from './ToolRuntime';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);

/** The two texts that the runtime wrote before a descriptor could carry a hint. */
const GENERIC_EXPORT_TEXT =
  'Result is large for inline agent use; narrow the request using scope, deps=false, or a more specific export.';
const GENERIC_OTHER_TEXT =
  'Result is large for inline agent use; narrow the request using scope, deps=false, or paging controls.';

/** A root with the login the runtime asks for and one method at the path of the capability id. */
function rootWith(id: string, method: (...args: any[]) => unknown) {
  const root: any = { login: { getTokens: async () => undefined } };
  const path = id.split('.');
  let node = root;
  for (const segment of path.slice(0, -1)) {
    node = node[segment] = node[segment] ?? {};
  }
  node[path[path.length - 1]] = method;
  return root;
}

const context = { auth: { mode: 'state-config', config: {} } } as any;

/** One call through the runtime that the given capabilities back, with a size threshold of 100 bytes unless said otherwise. */
async function call(
  id: string,
  data: unknown,
  namedArgs: Record<string, unknown> = {},
  options: McpToolRuntimeOptions = { resultWarningThresholdBytes: 100 },
  capabilities: McpCapabilityDescriptor[] = inventory
): Promise<McpToolExecutionResult> {
  const descriptor = inventory.find((candidate) => candidate.id === id);
  const runtime = createToolRuntime(manifest, capabilities, {} as any, {
    resolveFrodoForRequest: () => rootWith(id, async () => data) as any,
    ...options,
  });
  const read = ['read', 'list', 'search', 'count'].includes(
    descriptor?.operationType ?? ''
  );
  return runtime.executeTool({
    toolName: read ? 'frodo_dispatch_read_only' : 'frodo_dispatch',
    arguments: { capabilityId: id, namedArgs },
    context,
  });
}

/** An object whose compact JSON is at least `bytes` long. */
function objectOfSize(bytes: number) {
  return { _id: 'big', pad: 'x'.repeat(bytes) };
}

describe('a large result of a capability that has no hint', () => {
  test('a read says to narrow the request using scope, deps=false, or paging controls (the text that it always had)', async () => {
    const result = await call('authn.journey.readJourney', objectOfSize(500), {
      journeyId: 'Login',
    });

    expect(result.metadata?.result?.isLarge).toBe(true);
    expect(result.metadata?.result?.warning).toBe(GENERIC_OTHER_TEXT);
  });

  test('an export says to narrow the request using scope, deps=false, or a more specific export (the text that it always had)', async () => {
    const result = await call('theme.exportThemes', objectOfSize(500));

    expect(result.metadata?.result?.isLarge).toBe(true);
    expect(result.metadata?.result?.warning).toBe(GENERIC_EXPORT_TEXT);
  });

  test('a result below the threshold has no warning', async () => {
    const result = await call('authn.journey.readJourney', objectOfSize(10), {
      journeyId: 'Login',
    });

    expect(result.metadata?.result?.isLarge).toBe(false);
    expect(result.metadata?.result?.warning).toBeUndefined();
  });
});

/** The capabilities of the inventory, with a hint on the one named. */
function withHint(id: string, hint: string): McpCapabilityDescriptor[] {
  return inventory.map((descriptor) =>
    descriptor.id === id ? { ...descriptor, largeResultHint: hint } : descriptor
  );
}

const HINT =
  'Read one part with `idm.config.readSubConfigEntity`, giving `entityId` "managed" and `name` the type.';

describe('a large result of a capability that has a hint', () => {
  test('a read: metadata.result.warning is the hint, in place of the generic text', async () => {
    const result = await call(
      'authn.journey.readJourney',
      objectOfSize(500),
      { journeyId: 'Login' },
      { resultWarningThresholdBytes: 100 },
      withHint('authn.journey.readJourney', HINT)
    );

    expect(result.metadata?.result?.isLarge).toBe(true);
    expect(result.metadata?.result?.warning).toBe(HINT);
  });

  test('an export: metadata.result.warning is the hint, in place of the generic text for exports', async () => {
    const result = await call(
      'theme.exportThemes',
      objectOfSize(500),
      {},
      { resultWarningThresholdBytes: 100 },
      withHint('theme.exportThemes', HINT)
    );

    expect(result.metadata?.result?.isLarge).toBe(true);
    expect(result.metadata?.result?.warning).toBe(HINT);
  });

  test('the hint is written only when the result is large: a small result has no warning', async () => {
    const result = await call(
      'authn.journey.readJourney',
      objectOfSize(10),
      { journeyId: 'Login' },
      { resultWarningThresholdBytes: 100 },
      withHint('authn.journey.readJourney', HINT)
    );

    expect(result.metadata?.result?.isLarge).toBe(false);
    expect(result.metadata?.result?.warning).toBeUndefined();
  });

  test('the hint of one capability is not written for another: a capability without a hint keeps the generic text', async () => {
    const result = await call(
      'authn.journey.readJourney',
      objectOfSize(500),
      { journeyId: 'Login' },
      { resultWarningThresholdBytes: 100 },
      withHint('authn.node.readNode', HINT)
    );

    expect(result.metadata?.result?.warning).toBe(GENERIC_OTHER_TEXT);
  });

  test('the hint changes the warning and nothing else: data and the other metadata are what they were without it', async () => {
    const without = await call('authn.journey.readJourney', objectOfSize(500), {
      journeyId: 'Login',
    });
    const withIt = await call(
      'authn.journey.readJourney',
      objectOfSize(500),
      { journeyId: 'Login' },
      { resultWarningThresholdBytes: 100 },
      withHint('authn.journey.readJourney', HINT)
    );

    expect(withIt.data).toEqual(without.data);
    expect(withIt.metadata?.result).toEqual({
      ...without.metadata?.result,
      warning: HINT,
    });
    expect(Object.keys(withIt)).toEqual(Object.keys(without));
  });

  test('the descriptor that the capability is described with carries the hint, so that a caller can read it before the call', async () => {
    const runtime = createToolRuntime(
      manifest,
      withHint('authn.journey.readJourney', HINT),
      {} as any
    );
    const described = await runtime.executeTool({
      toolName: 'frodo_describe_capability',
      arguments: { capabilityId: 'authn.journey.readJourney' },
      context,
    });

    expect((described.data as any).descriptor.largeResultHint).toBe(HINT);
  });
});

/** A value for a required parameter that the runtime accepts: the fake method does not read it. */
function dummy(parameter: McpCapabilityParameter): unknown {
  const type = parameter.type ?? 'string';
  if (type.includes('boolean')) return false;
  if (type.includes('number')) return 1;
  if (/\[\]$/.test(type)) return [];
  if (/^string$/.test(type) || type.includes("'")) return 'x1';
  return {};
}

const withHints = inventory.filter((descriptor) => descriptor.largeResultHint);
/** `idm.managed.queryManagedObjects` asks the platform through the API and not through a method of the facade, so a fake method does not answer it: its test is below with a loopback server. */
const answeredByAFakeMethod = withHints.filter(
  (descriptor) => descriptor.id !== 'idm.managed.queryManagedObjects'
);

describe('the capabilities of the inventory that have a hint', () => {
  test('a config entity that is too large to read whole names the capability that reads a smaller part', async () => {
    const descriptor = inventory.find(
      (candidate) => candidate.id === 'idm.config.readConfigEntity'
    )!;
    const result = await call(
      'idm.config.readConfigEntity',
      objectOfSize(500),
      {
        entityId: 'managed',
      }
    );

    expect(result.metadata?.result?.warning).toBe(descriptor.largeResultHint);
    expect(result.metadata?.result?.warning).toContain(
      '`idm.config.readSubConfigEntity`'
    );
    expect(result.metadata?.result?.warning).not.toMatch(
      /deps=false|\bscope\b|paging/
    );
  });

  test.each(
    answeredByAFakeMethod.map((descriptor) => [descriptor.id, descriptor])
  )(
    '%s: a large result carries the hint of the capability, and a small result carries none',
    async (_id, descriptor) => {
      const given = Object.fromEntries(
        (descriptor.parameters ?? [])
          .filter((parameter) => parameter.required)
          .map((parameter) => [parameter.name, dummy(parameter)])
      );

      const large = await call(descriptor.id, objectOfSize(500), given);
      expect(large.metadata?.result?.isLarge).toBe(true);
      expect(large.metadata?.result?.warning).toBe(descriptor.largeResultHint);

      const small = await call(descriptor.id, objectOfSize(10), given);
      expect(small.metadata?.result?.isLarge).toBe(false);
      expect(small.metadata?.result?.warning).toBeUndefined();
    }
  );
});

describe('a page that the platform pages and that is large', () => {
  // the runtime cuts the array that a list or search capability returns, but not a result that the platform pages (an object with
  // a `result` array), so such a page can be large and complete at once
  let loopback: Loopback;
  const items = 1000;

  beforeAll(async () => {
    loopback = await startLoopback('cloud', {
      answer: {
        result: Array.from({ length: items }, (_, index) => ({
          _id: `id-${index}`,
          userName: `user-${index}`,
          pad: 'y'.repeat(100),
        })),
        resultCount: items,
        pagedResultsCookie: null,
        totalPagedResults: items,
      },
    });
  });

  afterAll(async () => {
    await loopback.close();
  });

  test('queryManagedObjects: the page is not cut, and metadata.result.warning is the hint, which names parameters that the capability has', async () => {
    const descriptor = inventory.find(
      (candidate) => candidate.id === 'idm.managed.queryManagedObjects'
    )!;
    const outcome = await loopback.invoke('idm.managed.queryManagedObjects', {
      type: 'alpha_user',
    });
    if (!outcome.ok) throw outcome.error;
    const value = outcome.value as McpToolExecutionResult;

    expect(value.truncated).toBe(false);
    expect(value.returned).toBe(items);
    expect(value.metadata?.result?.isLarge).toBe(true);
    expect(value.metadata?.result?.warning).toBe(descriptor.largeResultHint);
    expect(value.metadata?.result?.warning).not.toMatch(
      /deps=false|\bscope\b|paging controls/
    );
    for (const [, name] of descriptor.largeResultHint!.matchAll(/`([^`]*)`/g)) {
      expect((descriptor.parameters ?? []).map((p) => p.name)).toContain(name);
    }
  });
});
