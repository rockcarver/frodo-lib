/**
 * The export of a journey with its dependencies, in a realm that does not offer SAML2 providers, circles of trust or
 * social identity providers (PingOne Advanced Identity Cloud answers 403 "This operation is not available in PingOne
 * Advanced Identity Cloud."): the reads of the providers and of the circles throw the refusal, with the code
 * OPERATION_NOT_AVAILABLE, and the export goes on without them. Any other failure of those reads fails the export.
 *
 * Mocked unit test: the reads of the providers and the circles, the nodes and the tree are replaced. No recordings.
 *
 * Run with:
 *
 *        npm run test:only src/ops/JourneyOps.notAvailable.unit
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import State from '../shared/State';

const getTree: any = jest.fn();
const readNode: any = jest.fn();
const readSaml2ProviderStubs: any = jest.fn();
const readCirclesOfTrust: any = jest.fn();
const readSocialIdentityProviders: any = jest.fn();

jest.unstable_mockModule('../api/TreeApi', () => ({
  deleteTree: jest.fn(),
  getTree,
  getTrees: jest.fn(),
  getTreesCount: jest.fn(),
  putTree: jest.fn(),
}));
jest.unstable_mockModule('./NodeOps', () => ({
  importCustomNodes: jest.fn(),
  readCustomNode: jest.fn(),
  readNode,
  readNodes: jest.fn(),
  updateNode: jest.fn(),
  deleteNode: jest.fn(),
}));
jest.unstable_mockModule('./ScriptOps', () => ({
  getLibraryScriptNames: jest.fn(() => []),
  mergeScriptsConfig: jest.fn(),
  readScript: jest.fn(async () => undefined),
  readScriptByName: jest.fn(),
  splitScriptsConfig: jest.fn(),
  updateScript: jest.fn(),
}));
const actualIdpOps = await import('./IdpOps');
jest.unstable_mockModule('./IdpOps', () => ({
  ...actualIdpOps,
  readSocialIdentityProviders,
}));
const actualSaml2Ops = await import('./Saml2Ops');
jest.unstable_mockModule('./Saml2Ops', () => ({
  ...actualSaml2Ops,
  readSaml2ProviderStubs,
}));
const actualCirclesOfTrustOps = await import('./CirclesOfTrustOps');
jest.unstable_mockModule('./CirclesOfTrustOps', () => ({
  ...actualCirclesOfTrustOps,
  readCirclesOfTrust,
}));

const { exportJourney } = await import('./JourneyOps');
const { FrodoError } = await import('./FrodoError');
const { InsufficientScopeError } = await import('./RequiredScopesOps');

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/things';

function answer(status: number, message: string): AxiosError {
  const error = new AxiosError(`status ${status}`, 'ERR_BAD_REQUEST');
  error.config = { url: URL, method: 'get' } as AxiosError['config'];
  error.response = {
    status,
    data: { code: status, message },
  } as AxiosError['response'];
  return error;
}

/** What a read of the library throws for the refusal. */
const refusal = () =>
  new FrodoError(
    'Error reading things',
    answer(403, TEXT),
    'OPERATION_NOT_AVAILABLE'
  );

const lines: string[] = [];
const state = State({});
state.setDeploymentType('classic');
state.setHost('https://am.example.com/am');
state.setRealm('alpha');

const skipLines = () => lines.filter((line) => line.includes('skipped'));

/** A journey with one node (or a page node with one inner node) of the given type. */
function serveJourney(nodeType: string, inner: boolean, properties = {}) {
  const node = {
    _id: 'node-1',
    _type: { _id: nodeType },
    _outcomes: [],
    ...properties,
  };
  const tree = inner
    ? {
        _id: 'Journey',
        entryNodeId: 'page-1',
        nodes: { 'page-1': { nodeType: 'PageNode', version: '1.0' } },
        staticNodes: {},
      }
    : {
        _id: 'Journey',
        entryNodeId: 'node-1',
        nodes: { 'node-1': { nodeType, version: '1.0' } },
        staticNodes: {},
      };
  getTree.mockImplementation(async () => JSON.parse(JSON.stringify(tree)));
  readNode.mockImplementation(async ({ nodeId }: { nodeId: string }) =>
    nodeId === 'page-1'
      ? {
          _id: 'page-1',
          _type: { _id: 'PageNode' },
          _outcomes: [],
          nodes: [{ _id: 'node-1', nodeType, displayName: 'inner' }],
        }
      : { ...node }
  );
}

/** The export of the journey (the export of a journey with its dependencies holds the journeys under `trees`). */
const run = async (): Promise<any> => {
  const exported: any = await exportJourney({
    journeyId: 'Journey',
    options: { deps: true, useStringArrays: true, coords: false },
    state,
  });
  return exported.trees.Journey;
};

beforeEach(() => {
  [
    getTree,
    readNode,
    readSaml2ProviderStubs,
    readCirclesOfTrust,
    readSocialIdentityProviders,
  ].forEach((fn) => fn.mockReset());
  readSaml2ProviderStubs.mockResolvedValue([]);
  readCirclesOfTrust.mockResolvedValue([]);
  readSocialIdentityProviders.mockResolvedValue([]);
  lines.length = 0;
  state.setDebugHandler((message) => lines.push(String(message)));
});
afterEach(() => state.setDebugHandler(undefined));

const OTHER_FAILURES: [string, () => Error][] = [
  ['a 500 with the text of the platform', () => answer(500, TEXT)],
  ['a 403 with another text', () => answer(403, 'Forbidden')],
  ['a network error', () => new AxiosError('connect ECONNRESET', 'ECONNRESET')],
  [
    'a credential that lacks a scope',
    () => new InsufficientScopeError('no scope', null, 'INSUFFICIENT_SCOPE'),
  ],
];

describe.each([
  ['a node of the journey', false],
  ['a node inside a page node', true],
])('a SAML2 node (%s)', (_name, inner) => {
  const saml = {
    metaAlias: '/alpha/sp',
    idpEntityId: 'https://idp.example.com',
  };

  test('1: a realm that does not offer SAML2 providers exports the journey without them, and a debug line says so', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readSaml2ProviderStubs.mockRejectedValue(refusal());

    const exported = await run();

    expect(exported.tree._id).toBe('Journey');
    expect(exported.saml2Entities).toEqual({});
    expect(readSaml2ProviderStubs).toHaveBeenCalledTimes(1);
    expect(
      skipLines().some((line) =>
        line.includes(
          'JourneyOps.exportJourney: skipped reading the saml2 providers'
        )
      )
    ).toBe(true);
    expect(skipLines()[0]).toContain(`[GET ${URL}]`);
  });

  test('2: the raw refusal of the api layer is skipped too', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readSaml2ProviderStubs.mockRejectedValue(answer(403, TEXT));

    const exported = await run();

    expect(exported.saml2Entities).toEqual({});
  });

  test.each(OTHER_FAILURES)(
    '3: %s fails the export, and nothing is skipped',
    async (_n, make) => {
      serveJourney('product-Saml2Node', inner, saml);
      readSaml2ProviderStubs.mockRejectedValue(make());

      await expect(run()).rejects.toBeInstanceOf(FrodoError);
      expect(skipLines()).toEqual([]);
    }
  );

  test('4: a realm that offers them exports what the read answers', async () => {
    serveJourney('product-Saml2Node', inner, saml);

    const exported = await run();

    expect(readSaml2ProviderStubs).toHaveBeenCalledTimes(1);
    expect(readCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(exported.saml2Entities).toEqual({});
    expect(skipLines()).toEqual([]);
  });

  test('4a: a realm that does not offer circles of trust exports the journey without them, and a debug line says so', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readCirclesOfTrust.mockRejectedValue(refusal());

    const exported = await run();

    expect(exported.tree._id).toBe('Journey');
    expect(exported.saml2Entities).toEqual({});
    expect(exported.circlesOfTrust).toEqual({});
    expect(readCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(
      skipLines().some((line) =>
        line.includes(
          'JourneyOps.exportJourney: skipped reading the circles of trust'
        )
      )
    ).toBe(true);
  });

  test('4b: a realm that offers neither the SAML2 providers nor the circles of trust (the SAML federation) exports the journey without both, each read once', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readSaml2ProviderStubs.mockRejectedValue(refusal());
    readCirclesOfTrust.mockRejectedValue(refusal());

    const exported = await run();

    expect(exported.saml2Entities).toEqual({});
    expect(exported.circlesOfTrust).toEqual({});
    expect(readSaml2ProviderStubs).toHaveBeenCalledTimes(1);
    expect(readCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(skipLines()).toHaveLength(2);
  });

  test('4c: the raw refusal of the api layer is skipped for the circles of trust too', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readCirclesOfTrust.mockRejectedValue(answer(403, TEXT));

    const exported = await run();

    expect(exported.circlesOfTrust).toEqual({});
  });

  test.each(OTHER_FAILURES)(
    '4d: %s of the circles of trust fails the export, and nothing is skipped',
    async (_n, make) => {
      serveJourney('product-Saml2Node', inner, saml);
      readCirclesOfTrust.mockRejectedValue(make());

      await expect(run()).rejects.toBeInstanceOf(FrodoError);
      expect(skipLines()).toEqual([]);
    }
  );

  test('4e: a failure of the circles of trust is not hidden by a refusal of the SAML2 providers', async () => {
    serveJourney('product-Saml2Node', inner, saml);
    readSaml2ProviderStubs.mockRejectedValue(refusal());
    readCirclesOfTrust.mockRejectedValue(answer(500, 'Server Error'));

    await expect(run()).rejects.toBeInstanceOf(FrodoError);
  });
});

describe.each([
  ['a node of the journey', false],
  ['a node inside a page node', true],
])('a social provider node (%s)', (_name, inner) => {
  test('5: a realm that does not offer social identity providers exports the journey without them, and a debug line says so', async () => {
    serveJourney('SocialProviderHandlerNode', inner);
    readSocialIdentityProviders.mockRejectedValue(refusal());

    const exported = await run();

    expect(exported.socialIdentityProviders).toEqual({});
    expect(readSocialIdentityProviders).toHaveBeenCalledTimes(1);
    expect(
      skipLines().some((line) =>
        line.includes(
          'JourneyOps.exportJourney: skipped reading the social identity providers'
        )
      )
    ).toBe(true);
  });

  test.each(OTHER_FAILURES)(
    '6: %s fails the export, and nothing is skipped',
    async (_n, make) => {
      serveJourney('SocialProviderHandlerNode', inner);
      readSocialIdentityProviders.mockRejectedValue(make());

      await expect(run()).rejects.toBeInstanceOf(FrodoError);
      expect(skipLines()).toEqual([]);
    }
  );

  test('7: a realm that offers them exports the providers that the read answers', async () => {
    serveJourney('SocialProviderHandlerNode', inner);
    readSocialIdentityProviders.mockResolvedValue([
      { _id: 'google', _type: { _id: 'googleConfig' } },
    ]);

    const exported = await run();

    expect(Object.keys(exported.socialIdentityProviders)).toEqual(['google']);
  });
});
