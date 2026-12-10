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
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityDescriptor } from './CapabilityTypes';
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
    arguments: { skillId: id, namedArgs },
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
