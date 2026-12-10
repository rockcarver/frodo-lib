/**
 * Run tests
 *
 *        npm run test:only JourneyOps.invalidAttributes
 *
 * `importJourney()` repairs one refusal of the server: a 400 "Invalid attribute specified." names the attributes the
 * server accepts (`detail.validAttributes`), the import removes the others and sends the object again. It does that for
 * an inner node, for a node and for the tree. The repair read the list without asking whether the answer has it. An
 * answer that carries the message but no list (no `detail`, a `detail` without the list, a list that is not an array)
 * made the handler throw a `TypeError`, and the answer of the server was lost (frodo-lib#1266).
 *
 * Now the repair starts only when the answer carries the list. Any other answer is reported like every other refusal:
 * the error of the request is the cause of the error of the import.
 *
 * The node and tree operations are replaced. The node operation throws what the real one throws, a `FrodoError` that
 * wraps the error axios raised; the tree operation throws the raw error of the api layer.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import {
  failedRequestWithBody,
  INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST,
} from '../test/utils/ErrorWrapping';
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

const { importJourney } = await import('./JourneyOps');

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
const INVALID = 'Invalid attribute specified.';

/** A journey with one node and one inner node, both with an attribute the server does not know. */
function journeyExport(): any {
  return {
    tree: {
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
      unknownAttribute: true,
    },
    nodes: {
      node: {
        _id: 'node',
        _type: { _id: 'DecisionNode', version: '1.0' },
        _outcomes: [{ id: 'done' }],
        script: 'sample-script',
        unknownAttribute: true,
      },
    },
    innerNodes: {
      inner: {
        _id: 'inner',
        _type: { _id: 'PageNodeChild', version: '1.0' },
        script: 'sample-script',
        unknownAttribute: true,
      },
    },
  };
}

/** What `updateNode` throws for an answer of the server: a FrodoError that wraps the error axios raised. */
function refusedNode(cause: AxiosError): FrodoError {
  return new FrodoError('Error updating node', cause);
}

/** Every error in the chain of causes, the error itself first. */
function chainOf(error: any): any[] {
  return [error, ...(error?.originalErrors ?? []).flatMap(chainOf)];
}

/** Run the import and return what it rejects with. */
async function rejection(): Promise<any> {
  try {
    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });
  } catch (error) {
    return error;
  }
  throw new Error('importJourney was expected to reject');
}

beforeEach(() => {
  for (const mock of [getTree, putTree, updateNode]) mock.mockReset();
  getTree.mockResolvedValue({});
  putTree.mockImplementation(async ({ treeData }: any) => treeData);
  updateNode.mockImplementation(async ({ nodeData }: any) => nodeData);
});

/** How many times the refused node was sent. */
const sentNode = (nodeId: string) =>
  updateNode.mock.calls.filter(([args]) => args.nodeId === nodeId).length;

/** The three places of the repair: what is refused, the message of the error of the import, how it is arranged and counted. */
const SITES: {
  name: string;
  message: string;
  refuse: (answer: AxiosError) => void;
  sent: () => number;
}[] = [
  {
    name: 'an inner node',
    message: 'Error importing alpha realm inner node inner in journey Sample',
    refuse: (answer) =>
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId === 'inner') throw refusedNode(answer);
        return nodeData;
      }),
    sent: () => sentNode('inner'),
  },
  {
    name: 'a node',
    message: 'Error importing alpha realm node node in journey Sample',
    refuse: (answer) =>
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId === 'node') throw refusedNode(answer);
        return nodeData;
      }),
    sent: () => sentNode('node'),
  },
  {
    name: 'the tree',
    message: 'Error importing alpha realm journey flow Sample',
    refuse: (answer) => putTree.mockRejectedValue(answer),
    sent: () => putTree.mock.calls.length,
  },
];

describe.each(SITES)(
  'importJourney(): $name is refused with "Invalid attribute specified."',
  ({ message, refuse, sent }) => {
    test.each(INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST)(
      '1: %s: the error of the request is the cause, not a TypeError',
      async (_name, body) => {
        const original = failedRequestWithBody(400, body);
        refuse(original);

        const failure = await rejection();

        expect(failure).toBeInstanceOf(FrodoError);
        const errors = chainOf(failure);
        expect(errors).toContain(original);
        expect(errors.some((error) => error instanceof TypeError)).toBe(false);
        expect(errors.map((error) => error.message)).toContain(message);
        // the object was not sent again
        expect(sent()).toBe(1);
      }
    );
  }
);

describe('importJourney(): an answer that carries the list is repaired as before', () => {
  const VALID = ['_type', 'script'];

  test.each([
    ['an inner node', 'inner'],
    ['a node', 'node'],
  ])(
    '2: %s: the attributes that are not in the list are left out and the object is sent again',
    async (_site, refusedId) => {
      // the import removes attributes from the object it sent: keep what was sent
      const sent: any[] = [];
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== refusedId) return nodeData;
        sent.push(JSON.parse(JSON.stringify(nodeData)));
        if ('unknownAttribute' in nodeData)
          throw refusedNode(
            failedRequestWithBody(400, {
              message: INVALID,
              detail: { validAttributes: [...VALID] },
            })
          );
        return nodeData;
      });

      await importJourney({
        importData: journeyExport(),
        options: { reUuid: false, deps: false },
        state,
      });

      expect(sent).toHaveLength(2);
      expect(sent[0]).toHaveProperty('unknownAttribute');
      expect(sent[1]).not.toHaveProperty('unknownAttribute');
      expect(sent[1]).toHaveProperty('script', 'sample-script');
    }
  );

  test('3: the tree: the attributes that are not in the list are left out and the tree is sent again', async () => {
    const sent: any[] = [];
    putTree.mockImplementation(async ({ treeData }: any) => {
      sent.push(JSON.parse(JSON.stringify(treeData)));
      if ('unknownAttribute' in treeData)
        throw failedRequestWithBody(400, {
          message: INVALID,
          detail: {
            validAttributes: ['entryNodeId', 'nodes', 'staticNodes'],
          },
        });
      return treeData;
    });

    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });

    expect(sent).toHaveLength(2);
    expect(sent[0]).toHaveProperty('unknownAttribute');
    expect(sent[1]).not.toHaveProperty('unknownAttribute');
    expect(sent[1]).toHaveProperty('entryNodeId', 'node');
    expect(sent[1]).toHaveProperty('_id', 'Sample');
  });

  // An empty list is an answer that carries the list, so the repair starts as it always did. Nothing here says that this
  // is right: the tests only pin what the code does today, so that a change of it is a decision and not an accident.
  test.each([
    ['an inner node', 'inner'],
    ['a node', 'node'],
  ])(
    "4: %s, an empty list (today's behaviour): every attribute but _id is left out and the object is sent again",
    async (_site, refusedId) => {
      const sent: any[] = [];
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== refusedId) return nodeData;
        sent.push(JSON.parse(JSON.stringify(nodeData)));
        if ('unknownAttribute' in nodeData)
          throw refusedNode(
            failedRequestWithBody(400, {
              message: INVALID,
              detail: { validAttributes: [] },
            })
          );
        return nodeData;
      });

      await importJourney({
        importData: journeyExport(),
        options: { reUuid: false, deps: false },
        state,
      });

      expect(sent).toHaveLength(2);
      expect(Object.keys(sent[1])).toEqual(['_id']);
    }
  );

  test("5: the tree, an empty list (today's behaviour): every attribute but _id is left out and the tree is sent again", async () => {
    const sent: any[] = [];
    putTree.mockImplementation(async ({ treeData }: any) => {
      sent.push(JSON.parse(JSON.stringify(treeData)));
      if ('unknownAttribute' in treeData)
        throw failedRequestWithBody(400, {
          message: INVALID,
          detail: { validAttributes: [] },
        });
      return treeData;
    });

    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });

    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[1])).toEqual(['_id']);
  });
});
