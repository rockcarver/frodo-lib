/**
 * Run tests
 *
 *        npm run test:only src/ops/JourneyOps.deleteJourney.nodeVersions
 *
 * `deleteJourney` with `deep` deletes the nodes of the journey, and a node is addressed by its version with AM 8.1.0 or later:
 * a node of version 2.0 is at `.../<type>/2.0/<id>`, and a request for `.../<type>/1.0/<id>` does not find it. The function
 * asks for the version that the node has, in each of the three places that it deletes a node:
 *
 * - a node of the journey (the version of its reference in the tree, `1.0` for a reference that has none),
 * - a container node (a Page Node), by the version it answered with when it was read, else the one of its reference,
 * - an inner node of a container node (the `nodeVersion` of its reference, `1.0` for a reference that has none).
 *
 * Each place has a test of its own, so that a change of one of them fails one test. Below AM 8.1.0 no version is sent.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request, so the real api and ops layers run through the
 * `frodo` facade. Nothing here needs a tenant or a recording.
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string; body?: unknown };
type Answer = { data: unknown } | undefined;

const calls: Call[] = [];
let script: ((call: Call) => Answer) | undefined;

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      assertRequestPath(url);
      const call = { method, url, body };
      calls.push(call);
      const scripted = script?.(call);
      if (scripted) return scripted;
      if (method === 'DELETE') return { data: { _id: 'deleted' } };
      if (method === 'POST') return { data: { result: [] } };
      return { data: {} };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

// the one function that every instance of the library calls before a request: the fake calls it too
const { assertRequestPath } = await import('../api/RequestPathRefusal');

jest.unstable_mockModule('../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { default: FrodoLib } = await import('../lib/FrodoLib');

const HOST = 'https://example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees`;
const TREE = `${AM}/trees/a-journey`;
const NODES = `${AM}/nodes`;

function instance(amVersion?: string) {
  const frodo = FrodoLib({
    host: HOST,
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  if (amVersion) frodo.state.setAmVersion(amVersion);
  frodo.state.setPrintHandler(() => undefined);
  return frodo;
}

const notFound = () =>
  Object.assign(new Error('Request failed with status code 404'), {
    isAxiosError: true,
    response: { status: 404, data: { code: 404 } },
  });

/**
 * What the tenant answers: the delete of the tree answers with the tree (and its node references), a read of the tree
 * afterwards is a 404, and a read of a container node answers with the container.
 */
function tenant(
  nodes: Record<string, unknown>,
  containers: Record<string, unknown> = {}
) {
  script = (call) => {
    if (call.method === 'DELETE' && call.url === TREE) {
      return { data: { _id: 'a-journey', nodes } };
    }
    if (call.method === 'GET' && call.url === TREE) throw notFound();
    if (call.method === 'GET') {
      const answer = containers[call.url];
      if (answer) return { data: answer };
    }
    return undefined;
  };
}

const deleted = (): string[] =>
  calls
    .filter(({ method, url }) => method === 'DELETE' && url !== TREE)
    .map(({ url }) => url)
    .sort();

async function deleteDeep(frodo: ReturnType<typeof instance>) {
  return (await frodo.authn.journey.deleteJourney('a-journey', {
    deep: true,
    verbose: false,
    progress: false,
  })) as { status: string; nodes: Record<string, { status: string }> };
}

beforeEach(() => {
  calls.length = 0;
  script = undefined;
});

describe('deleteJourney with deep, a node of the journey', () => {
  test('1: AM 8.1.0 or later: a node of version 2.0 is deleted at 2.0, a node of a reference without a version at 1.0', async () => {
    tenant({
      'new-node': { nodeType: 'ScriptedDecisionNode', version: '2.0' },
      'old-node': { nodeType: 'InnerTreeEvaluatorNode', version: '1.0' },
      'bare-node': { nodeType: 'AccountLockoutNode' },
    });
    const status = await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual(
      [
        `${NODES}/ScriptedDecisionNode/2.0/new-node`,
        `${NODES}/InnerTreeEvaluatorNode/1.0/old-node`,
        `${NODES}/AccountLockoutNode/1.0/bare-node`,
      ].sort()
    );
    expect(Object.values(status.nodes).map(({ status }) => status)).toEqual([
      'success',
      'success',
      'success',
    ]);
  });

  test('2: below AM 8.1.0 and on a deployment of unknown version: no version in the path', async () => {
    for (const amVersion of ['7.5.0', undefined]) {
      calls.length = 0;
      tenant({
        'new-node': { nodeType: 'ScriptedDecisionNode', version: '2.0' },
        'bare-node': { nodeType: 'AccountLockoutNode' },
      });
      await deleteDeep(instance(amVersion));
      expect(deleted()).toEqual(
        [
          `${NODES}/ScriptedDecisionNode/new-node`,
          `${NODES}/AccountLockoutNode/bare-node`,
        ].sort()
      );
    }
  });

  test('3: a reference whose version is not a version is one node that failed, and the others are deleted', async () => {
    tenant({
      'bad-node': { nodeType: 'ScriptedDecisionNode', version: '2.0/../x' },
      'good-node': { nodeType: 'AccountLockoutNode', version: '1.0' },
    });
    const status = await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual([`${NODES}/AccountLockoutNode/1.0/good-node`]);
    expect(status.nodes['bad-node'].status).toBe('error');
    expect(status.nodes['good-node'].status).toBe('success');
  });
});

describe('deleteJourney with deep, a container node', () => {
  const read = `${NODES}/PageNode/2.0/page-node`;
  const container = (type: Record<string, unknown>) => ({
    _id: 'page-node',
    _type: type,
    nodes: [],
  });

  test('1: AM 8.1.0 or later: the container node is deleted at the version it answered with', async () => {
    tenant(
      { 'page-node': { nodeType: 'PageNode', version: '2.0' } },
      { [read]: container({ _id: 'PageNode', version: '2.0' }) }
    );
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual([`${NODES}/PageNode/2.0/page-node`]);
  });

  test('2: the version that the container node answered with wins over the one of its reference', async () => {
    tenant(
      { 'page-node': { nodeType: 'PageNode', version: '1.0' } },
      {
        [`${NODES}/PageNode/1.0/page-node`]: container({
          _id: 'PageNode',
          version: '2.0',
        }),
      }
    );
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual([`${NODES}/PageNode/2.0/page-node`]);
  });

  test('3: an answer without a version: the version of the reference is the one', async () => {
    tenant(
      { 'page-node': { nodeType: 'PageNode', version: '2.0' } },
      { [read]: container({ _id: 'PageNode' }) }
    );
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual([`${NODES}/PageNode/2.0/page-node`]);
  });

  test('4: an answer and a reference without a version: 1.0', async () => {
    tenant(
      { 'page-node': { nodeType: 'PageNode' } },
      {
        [`${NODES}/PageNode/1.0/page-node`]: container({ _id: 'PageNode' }),
      }
    );
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual([`${NODES}/PageNode/1.0/page-node`]);
  });

  test('5: below AM 8.1.0 no version is in the path of the read or of the delete', async () => {
    tenant(
      { 'page-node': { nodeType: 'PageNode', version: '2.0' } },
      {
        [`${NODES}/PageNode/page-node`]: container({
          _id: 'PageNode',
          version: '2.0',
        }),
      }
    );
    await deleteDeep(instance('7.5.0'));
    expect(deleted()).toEqual([`${NODES}/PageNode/page-node`]);
  });
});

describe('deleteJourney with deep, an inner node of a container node', () => {
  const inner = (nodeVersion?: string) => ({
    _id: 'inner-node',
    displayName: 'Inner',
    nodeType: 'ValidatedUsernameNode',
    ...(nodeVersion ? { nodeVersion } : {}),
  });
  const tree = { 'page-node': { nodeType: 'PageNode', version: '2.0' } };
  const page = (nodes: unknown[]) => ({
    [`${NODES}/PageNode/2.0/page-node`]: {
      _id: 'page-node',
      _type: { _id: 'PageNode', version: '2.0' },
      nodes,
    },
  });

  test('1: AM 8.1.0 or later: an inner node of version 2.0 is deleted at 2.0, the container node at its own version', async () => {
    tenant(tree, page([inner('2.0')]));
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual(
      [
        `${NODES}/ValidatedUsernameNode/2.0/inner-node`,
        `${NODES}/PageNode/2.0/page-node`,
      ].sort()
    );
  });

  test('2: an inner node whose reference has no version is deleted at 1.0', async () => {
    tenant(tree, page([inner()]));
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual(
      [
        `${NODES}/ValidatedUsernameNode/1.0/inner-node`,
        `${NODES}/PageNode/2.0/page-node`,
      ].sort()
    );
  });

  test('3: inner nodes of two versions in one container node, as a Page Node can hold them', async () => {
    tenant(
      tree,
      page([
        inner('2.0'),
        {
          _id: 'other-node',
          displayName: 'Other',
          nodeType: 'ValidatedPasswordNode',
          nodeVersion: '1.0',
        },
      ])
    );
    await deleteDeep(instance('9.0.0'));
    expect(deleted()).toEqual(
      [
        `${NODES}/ValidatedUsernameNode/2.0/inner-node`,
        `${NODES}/ValidatedPasswordNode/1.0/other-node`,
        `${NODES}/PageNode/2.0/page-node`,
      ].sort()
    );
  });

  test('4: below AM 8.1.0 no version is in the path', async () => {
    tenant(tree, {
      [`${NODES}/PageNode/page-node`]: {
        _id: 'page-node',
        _type: { _id: 'PageNode', version: '2.0' },
        nodes: [inner('2.0')],
      },
    });
    await deleteDeep(instance('7.5.0'));
    expect(deleted()).toEqual(
      [
        `${NODES}/ValidatedUsernameNode/inner-node`,
        `${NODES}/PageNode/page-node`,
      ].sort()
    );
  });
});
