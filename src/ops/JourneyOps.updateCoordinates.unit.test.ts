/**
 * Run tests
 *
 *        npm run test:only JourneyOps.updateCoordinates
 *
 * `updateCoordinates()` asks the server for the tree when a node of the imported tree has no `x` or `y` and the tree is
 * not known yet. A "tree not found" (404) is expected there and the import goes on with coordinates 0. Every other
 * failure of that request is rethrown as it is, so that the caller sees the real cause. A failure that has no answer at
 * all (connection reset, connection refused, timeout) is an `AxiosError` without a `response`: the check for the 404
 * must not read the status of an answer that does not exist (frodo-lib#1250).
 *
 * The api layer is replaced by a function that throws what the real one throws: the raw error that axios raised.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import { FrodoError } from './FrodoError';

const getTree = jest.fn(async (_args?: any): Promise<any> => ({}));
const putTree = jest.fn(async (_args?: any): Promise<any> => ({}));
const updateNode = jest.fn(async (_args?: any): Promise<any> => ({}));

jest.unstable_mockModule('../api/TreeApi', () => ({
  deleteTree: jest.fn(),
  getTree,
  getTrees: jest.fn(async () => ({ result: [] })),
  getTreesCount: jest.fn(),
  putTree,
}));

jest.unstable_mockModule('./NodeOps', () => ({
  importCustomNodes: jest.fn(),
  readCustomNode: jest.fn(),
  readNode: jest.fn(),
  readNodes: jest.fn(),
  updateNode,
  deleteNode: jest.fn(),
}));

const actualConsole = await import('../utils/Console');
jest.unstable_mockModule('../utils/Console', () => ({
  ...actualConsole,
  createProgressIndicator: jest.fn(() => 'progress-id'),
  debugMessage: jest.fn(),
  printMessage: jest.fn(),
  stopProgressIndicator: jest.fn(),
  updateProgressIndicator: jest.fn(),
  verboseMessage: jest.fn(),
}));

const { importJourney, updateCoordinates } = await import('./JourneyOps');

const state: any = {
  getRealm: () => 'alpha',
  getVerbose: () => false,
  getDeploymentType: () => 'onprem',
  getHost: () => 'https://example.com/am',
  getAmVersion: () => '9.0.0',
  getUsername: () => 'alpha_user',
  getFrodoVersion: () => 'v5.0.0-test',
};

const TERMINAL = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';

/** An error raised before any answer arrived: axios gives it a code and no `response`. */
function noAnswer(code: string, message: string): AxiosError {
  return new AxiosError(message, code);
}

/** An error for an answer of the server, as axios raises it for a status outside 2xx. */
function answer(status: number, data: unknown): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST'
  );
  error.response = {
    status,
    data,
    statusText: '',
    headers: {},
    config: {} as any,
  };
  return error;
}

/** A tree whose only node has no coordinates. */
function treeWithoutCoordinates(): any {
  return {
    _id: 'Sample',
    entryNodeId: 'node',
    nodes: {
      node: {
        nodeType: 'DecisionNode',
        version: '1.0',
        connections: { done: TERMINAL },
      },
    },
    staticNodes: {},
  };
}

/** The export of a journey whose node has no coordinates (an export written without them). */
function journeyExport(): any {
  return {
    tree: treeWithoutCoordinates(),
    nodes: {
      node: {
        _id: 'node',
        _type: { _id: 'DecisionNode', version: '1.0' },
        _outcomes: [{ id: 'done' }],
      },
    },
    innerNodes: {},
  };
}

/** Run `updateCoordinates()` for a tree that is not known yet and return what it rejects with. */
async function rejection(): Promise<unknown> {
  try {
    await updateCoordinates({
      tree: treeWithoutCoordinates(),
      nodesAttributeName: 'nodes',
      serverTree: null,
      state,
    });
  } catch (error) {
    return error;
  }
  throw new Error('updateCoordinates was expected to reject');
}

beforeEach(() => {
  for (const mock of [getTree, putTree, updateNode]) mock.mockReset();
  putTree.mockImplementation(async ({ treeData }: any) => treeData);
  updateNode.mockResolvedValue({});
});

describe('updateCoordinates(): the request for the tree fails without an answer', () => {
  test.each([
    ['connection reset', 'ECONNRESET', 'socket hang up'],
    ['connection refused', 'ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:9'],
    ['timeout', 'ECONNABORTED', 'timeout of 30000ms exceeded'],
    ['DNS failure', 'ENOTFOUND', 'getaddrinfo ENOTFOUND example.invalid'],
  ])(
    '1: %s (%s): the original error is rethrown, not a TypeError',
    async (_name, code, message) => {
      const original = noAnswer(code, message);
      getTree.mockRejectedValue(original);

      const thrown = await rejection();

      expect(thrown).toBe(original);
      expect(thrown).not.toBeInstanceOf(TypeError);
      expect((thrown as AxiosError).code).toBe(code);
      expect((thrown as AxiosError).message).toBe(message);
    }
  );
});

describe('updateCoordinates(): the request for the tree is answered', () => {
  test('2: a 404 is expected: the coordinates become 0 and there is no server tree', async () => {
    getTree.mockRejectedValue(answer(404, { message: 'Not Found' }));
    const tree = treeWithoutCoordinates();

    const serverTree = await updateCoordinates({
      tree,
      nodesAttributeName: 'nodes',
      serverTree: null,
      state,
    });

    expect(serverTree).toBeNull();
    expect(tree.nodes.node).toMatchObject({ x: 0, y: 0 });
  });

  test('3: a 500 is rethrown as it is', async () => {
    const original = answer(500, { message: 'Internal Server Error' });
    getTree.mockRejectedValue(original);

    expect(await rejection()).toBe(original);
  });

  test('4: a 401 is rethrown as it is', async () => {
    const original = answer(401, { message: 'Access Denied' });
    getTree.mockRejectedValue(original);

    expect(await rejection()).toBe(original);
  });

  test('5: an error that is not an axios error is rethrown as it is', async () => {
    const original = new Error('something else');
    getTree.mockRejectedValue(original);

    expect(await rejection()).toBe(original);
  });

  test('5b: an error that is not an axios error is rethrown even when it carries a 404', async () => {
    const original: any = new Error('not from axios');
    original.response = { status: 404 };
    getTree.mockRejectedValue(original);

    expect(await rejection()).toBe(original);
  });

  test('6: an answer is used: the coordinates of the server tree are taken', async () => {
    getTree.mockResolvedValue({
      _id: 'Sample',
      nodes: { node: { x: 11, y: 22 } },
    });
    const tree = treeWithoutCoordinates();

    await updateCoordinates({
      tree,
      nodesAttributeName: 'nodes',
      serverTree: null,
      state,
    });

    expect(tree.nodes.node).toMatchObject({ x: 11, y: 22 });
  });
});

describe('importJourney(): the lookup of the tree fails without an answer', () => {
  test('7: the import reports the network error as its cause and does not write the tree', async () => {
    const original = noAnswer('ECONNRESET', 'socket hang up');
    getTree.mockRejectedValue(original);

    const failure: any = await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    }).then(
      () => {
        throw new Error('importJourney was expected to reject');
      },
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure.originalErrors).toHaveLength(1);
    expect(failure.originalErrors[0]).toBe(original);
    expect(failure.originalErrors[0]).not.toBeInstanceOf(TypeError);
    expect(putTree).not.toHaveBeenCalled();
  });

  test('8: a 404 for the tree lets the import write it with coordinates 0', async () => {
    getTree.mockRejectedValue(answer(404, { message: 'Not Found' }));

    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });

    expect(putTree).toHaveBeenCalledTimes(1);
    expect(putTree.mock.calls[0][0]).toMatchObject({
      treeId: 'Sample',
      treeData: { nodes: { node: { x: 0, y: 0 } } },
    });
  });
});
