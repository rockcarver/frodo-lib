/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.nodeTypeVersion
 *
 * The node functions are also reached by name through the MCP runtime, with arguments that a model writes. A node type version
 * that is not text (a number, which a model sends for `2`) is refused by the runtime for its type, and one that is text but not
 * two or three numbers joined by dots (an empty text, a path, the word in upper case) is a failed invocation with the code
 * `NODE_VERSION_INVALID`; the server sees no request. A version that is one (and the word `latest`, and none at all) is one
 * request. Each case runs through the runtime against a loopback server that counts the requests. Unit test: no recordings,
 * no tenant.
 */
import '../index';
import { FrodoError } from '../ops/FrodoError';
import Constants from '../shared/Constants';
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';

let loopback: Loopback;

beforeAll(async () => {
  loopback = await startLoopback('cloud', {
    // every scope that the library knows, so that a call is not stopped by the check of the scopes before its request
    scope: Object.values(Constants.AVAILABLE_SCOPES).join(' '),
  });
});

afterAll(async () => {
  await loopback.close();
});

beforeEach(() => {
  loopback.seen.length = 0;
});

/** the codes of an error and of the errors that it wraps */
function codesOf(error: FrodoError, seen = new Set<unknown>()): string[] {
  if (!error || seen.has(error)) return [];
  seen.add(error);
  return [
    ...(error.code ? [error.code] : []),
    ...(error.originalErrors ?? []).flatMap((cause) =>
      codesOf(cause as FrodoError, seen)
    ),
  ];
}

const NODE_DATA = { _id: 'n1', _type: { _id: 'PageNode' } };

/** the capabilities that take a node type version, and the arguments of a call that gives everything but the version */
const CAPABILITIES: [string, Record<string, unknown>][] = [
  ['authn.node.readNodeType', { nodeType: 'PageNode' }],
  ['authn.node.readNodeSchema', { nodeType: 'PageNode' }],
  ['authn.node.readNodesByType', { nodeType: 'PageNode' }],
  ['authn.node.readNode', { nodeId: 'n1', nodeType: 'PageNode' }],
  ['authn.node.createNode', { nodeType: 'PageNode', nodeData: NODE_DATA }],
  [
    'authn.node.updateNode',
    { nodeId: 'n1', nodeType: 'PageNode', nodeData: NODE_DATA },
  ],
  ['authn.node.deleteNode', { nodeId: 'n1', nodeType: 'PageNode' }],
];

/** a value that is not text: the runtime refuses it for its type, before the library is reached */
const NOT_TEXT: [string, unknown][] = [
  ['a number', 2],
  ['a number with a fraction', 2.0],
  ['null', null],
  ['an object', { version: '2.0' }],
  ['an array', ['2.0']],
];

/** a text that is not a node type version: the library refuses it, with its code */
const NOT_A_VERSION: [string, unknown][] = [
  ['an empty text', ''],
  ['an upper case LATEST', 'LATEST'],
  ['a path', '1.0/../x'],
  ['an escaped dot dot', '%2e%2e'],
  ['a newline', '2.0\n'],
  ['a text of a million characters', '1.'.repeat(500000)],
];

describe.each(CAPABILITIES)('%s', (capabilityId, args) => {
  test.each(NOT_TEXT)(
    '0: %s is a failed invocation that names the parameter and sends no request',
    async (_label, value) => {
      const outcome = await loopback.invoke(capabilityId, {
        ...args,
        nodeTypeVersion: value,
      });
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error.message).toContain('nodeTypeVersion');
      expect(outcome.error.message).toContain('must be string');
      expect(loopback.seen).toEqual([]);
    }
  );

  test.each(NOT_A_VERSION)(
    '1: %s is a failed invocation with NODE_VERSION_INVALID and no request',
    async (_label, value) => {
      const outcome = await loopback.invoke(capabilityId, {
        ...args,
        nodeTypeVersion: value,
      });
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(codesOf(outcome.error)).toContain('NODE_VERSION_INVALID');
      expect(loopback.seen).toEqual([]);
    }
  );

  test.each([
    ['a version', '2.0'],
    ['the word latest', 'latest'],
    ['no version', undefined],
  ])('2: %s is one request', async (_label, value) => {
    const outcome = await loopback.invoke(capabilityId, {
      ...args,
      ...(value === undefined ? {} : { nodeTypeVersion: value }),
    });
    // a failure says what failed, and not only that something did
    expect(outcome.ok ? 'ok' : outcome.error.getCombinedMessage()).toBe('ok');
    expect(loopback.seen).toHaveLength(1);
  });
});
