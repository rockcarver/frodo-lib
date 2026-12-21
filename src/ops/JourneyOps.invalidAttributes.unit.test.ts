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
 * Now the repair starts only when the answer carries a list it can rely on: a non-empty list of names. Any other answer
 * is reported like every other refusal: the error of the request is the cause of the error of the import. That includes
 * an empty list: it names no attribute, so the repair would leave out every attribute and send the object with its
 * `_id` only (frodo-lib#1275).
 *
 * The same holds for a list that names attributes, but none of the attributes the object has (apart from `_id`, `_type`
 * and `_rev`): the repair would send the object with its `_id` only, or with its `_id` and `_type` only. A list that
 * names at least one other attribute of the object is used as before.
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
  INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST,
  INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST,
  invalidAttributeBody,
  VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT,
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

    test.each(INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST)(
      '1b: %s: no repair, the object is sent once and the error of the request is the cause',
      async (_name, body) => {
        const original = failedRequestWithBody(400, body);
        refuse(original);

        const failure = await rejection();

        expect(failure).toBeInstanceOf(FrodoError);
        const errors = chainOf(failure);
        expect(errors).toContain(original);
        expect(errors.some((error) => error instanceof TypeError)).toBe(false);
        expect(errors.map((error) => error.message)).toContain(message);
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

  test.each([
    ['an inner node', 'inner'],
    ['a node', 'node'],
  ])(
    '4: %s, an empty list: nothing is left out, the object is sent once and the error of the request is the cause',
    async (_site, refusedId) => {
      // a server that refuses the first write with an empty list and would take any second write
      const sent: any[] = [];
      const original = failedRequestWithBody(400, {
        message: INVALID,
        detail: { validAttributes: [] },
      });
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== refusedId) return nodeData;
        sent.push(JSON.parse(JSON.stringify(nodeData)));
        if ('unknownAttribute' in nodeData) throw refusedNode(original);
        return nodeData;
      });
      const importData = journeyExport();

      const failure = await importJourney({
        importData,
        options: { reUuid: false, deps: false },
        state,
      }).then(
        () => undefined,
        (error) => error
      );

      expect(failure).toBeInstanceOf(FrodoError);
      expect(chainOf(failure)).toContain(original);
      expect(sent).toHaveLength(1);
      // the object of the caller keeps every attribute it had
      const group = refusedId === 'inner' ? 'innerNodes' : 'nodes';
      expect(importData[group][refusedId]).toEqual(
        journeyExport()[group][refusedId]
      );
    }
  );

  test('5: the tree, an empty list: nothing is left out, the tree is sent once and the error of the request is the cause', async () => {
    const sent: any[] = [];
    const original = failedRequestWithBody(400, {
      message: INVALID,
      detail: { validAttributes: [] },
    });
    putTree.mockImplementation(async ({ treeData }: any) => {
      sent.push(JSON.parse(JSON.stringify(treeData)));
      if ('unknownAttribute' in treeData) throw original;
      return treeData;
    });
    const importData = journeyExport();

    const failure = await importJourney({
      importData,
      options: { reUuid: false, deps: false },
      state,
    }).then(
      () => undefined,
      (error) => error
    );

    expect(failure).toBeInstanceOf(FrodoError);
    expect(chainOf(failure)).toContain(original);
    expect(sent).toHaveLength(1);
    expect(importData.tree).toHaveProperty('unknownAttribute', true);
    expect(importData.tree).toHaveProperty('entryNodeId', 'node');
  });

  test.each([
    ['an inner node', 'inner'],
    ['a node', 'node'],
  ])(
    '6: %s, a non-empty list: the second request carries exactly the attributes of the list and the _id',
    async (_site, refusedId) => {
      const sent: any[] = [];
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== refusedId) return nodeData;
        sent.push(JSON.parse(JSON.stringify(nodeData)));
        if ('unknownAttribute' in nodeData)
          throw refusedNode(
            failedRequestWithBody(400, {
              message: INVALID,
              detail: { validAttributes: ['_type', 'script'] },
            })
          );
        return nodeData;
      });

      await importJourney({
        importData: journeyExport(),
        options: { reUuid: false, deps: false },
        state,
      });

      const group = refusedId === 'inner' ? 'innerNodes' : 'nodes';
      const { _id, _type, script } = journeyExport()[group][refusedId];
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual({ _id, _type, script });
    }
  );

  test('7: the tree, a non-empty list: the second request carries exactly the attributes of the list and the _id', async () => {
    const sent: any[] = [];
    putTree.mockImplementation(async ({ treeData }: any) => {
      sent.push(JSON.parse(JSON.stringify(treeData)));
      if ('unknownAttribute' in treeData)
        throw failedRequestWithBody(400, {
          message: INVALID,
          detail: { validAttributes: ['entryNodeId', 'nodes'] },
        });
      return treeData;
    });

    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });

    expect(sent).toHaveLength(2);
    // the import places the nodes of the flow (x and y) before it sends the tree, so the nodes are not compared whole
    expect(Object.keys(sent[1])).toEqual(['_id', 'entryNodeId', 'nodes']);
    expect(sent[1]).toHaveProperty('_id', 'Sample');
    expect(sent[1]).toHaveProperty('entryNodeId', 'node');
    expect(Object.keys(sent[1].nodes)).toEqual(['node']);
  });

  test('8: a very long list is used as before, for a node and for the tree', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sentNodes: any[] = [];
    const sentTrees: any[] = [];
    updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
      if (nodeId !== 'node') return nodeData;
      sentNodes.push(JSON.parse(JSON.stringify(nodeData)));
      if ('unknownAttribute' in nodeData)
        throw refusedNode(
          failedRequestWithBody(400, {
            message: INVALID,
            detail: { validAttributes: [...names, '_type', 'script'] },
          })
        );
      return nodeData;
    });
    putTree.mockImplementation(async ({ treeData }: any) => {
      sentTrees.push(JSON.parse(JSON.stringify(treeData)));
      if ('unknownAttribute' in treeData)
        throw failedRequestWithBody(400, {
          message: INVALID,
          detail: { validAttributes: [...names, 'entryNodeId', 'nodes'] },
        });
      return treeData;
    });

    await importJourney({
      importData: journeyExport(),
      options: { reUuid: false, deps: false },
      state,
    });

    expect(sentNodes).toHaveLength(2);
    expect(Object.keys(sentNodes[1])).toEqual(['_id', '_type', 'script']);
    expect(sentTrees).toHaveLength(2);
    expect(Object.keys(sentTrees[1])).toEqual(['_id', 'entryNodeId', 'nodes']);
  });
});

/**
 * The three places again, now with a server that decides for each write whether it refuses it. `install` makes the
 * server for one place and returns the bodies that were sent for the refused object (as JSON, so that a later change of
 * the object does not alter what was sent). `refuse` gets the object and the number of the write and returns the error
 * of the server, or nothing to take the write; `onSend` sees the object that was sent, before it is answered.
 */
type Server = {
  refuse: (body: any, call: number) => AxiosError | undefined;
  onSend?: (body: any) => void;
  serialise?: boolean;
};
const SERVERS: {
  name: string;
  group: 'innerNodes' | 'nodes' | 'tree';
  id?: string;
  install: (server: Server) => any[];
}[] = [
  {
    name: 'an inner node',
    group: 'innerNodes',
    id: 'inner',
    install: ({ refuse, onSend, serialise = true }) => {
      const sent: any[] = [];
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== 'inner') return nodeData;
        sent.push(serialise ? JSON.parse(JSON.stringify(nodeData)) : null);
        onSend?.(nodeData);
        const error = refuse(nodeData, sent.length);
        if (error) throw refusedNode(error);
        return nodeData;
      });
      return sent;
    },
  },
  {
    name: 'a node',
    group: 'nodes',
    id: 'node',
    install: ({ refuse, onSend, serialise = true }) => {
      const sent: any[] = [];
      updateNode.mockImplementation(async ({ nodeId, nodeData }: any) => {
        if (nodeId !== 'node') return nodeData;
        sent.push(serialise ? JSON.parse(JSON.stringify(nodeData)) : null);
        onSend?.(nodeData);
        const error = refuse(nodeData, sent.length);
        if (error) throw refusedNode(error);
        return nodeData;
      });
      return sent;
    },
  },
  {
    name: 'the tree',
    group: 'tree',
    install: ({ refuse, onSend, serialise = true }) => {
      const sent: any[] = [];
      putTree.mockImplementation(async ({ treeData }: any) => {
        sent.push(serialise ? JSON.parse(JSON.stringify(treeData)) : null);
        onSend?.(treeData);
        const error = refuse(treeData, sent.length);
        if (error) throw error;
        return treeData;
      });
      return sent;
    },
  },
];

/** The object of the export that the server refuses. */
const refusedObject = (importData: any, site: (typeof SERVERS)[number]): any =>
  site.group === 'tree' ? importData.tree : importData[site.group][site.id!];

/** The attribute of the refused object that the repair keeps in the tests: one that every object has. */
const keptBy = (site: (typeof SERVERS)[number]): string =>
  site.group === 'tree' ? 'entryNodeId' : 'script';

/** A server that refuses an object while it holds the attribute it does not know. */
const refusesTheUnknownAttribute =
  (original: AxiosError) =>
  (body: any): AxiosError | undefined =>
    'unknownAttribute' in body ? original : undefined;

/** Import the export and return what it rejects with, or undefined. */
async function importAndCatch(importData: any): Promise<any> {
  return importJourney({
    importData,
    options: { reUuid: false, deps: false },
    state,
  }).then(
    () => undefined,
    (error) => error
  );
}

describe.each(SERVERS)(
  'importJourney(): $name is refused, and the list names attributes',
  (site) => {
    test.each(VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT)(
      '8: %s: no repair, the object is sent once, the error of the request is the cause and the object keeps every attribute',
      async (_name, list) => {
        const original = failedRequestWithBody(400, invalidAttributeBody(list));
        const sent = site.install({
          refuse: refusesTheUnknownAttribute(original),
        });
        const importData = journeyExport();

        const failure = await importAndCatch(importData);

        expect(failure).toBeInstanceOf(FrodoError);
        expect(chainOf(failure)).toContain(original);
        expect(sent).toHaveLength(1);
        // the object is as it was sent (the import places the nodes of a flow before it sends the tree)
        expect(refusedObject(importData, site)).toEqual(sent[0]);
        expect(refusedObject(importData, site)).toHaveProperty(
          'unknownAttribute',
          true
        );
      }
    );

    test('9: a list that names one attribute of the object: the second request carries that attribute and the id, as before', async () => {
      const sent = site.install({
        refuse: refusesTheUnknownAttribute(
          failedRequestWithBody(
            400,
            invalidAttributeBody([
              'other',
              '__proto__',
              'toString',
              keptBy(site),
            ])
          )
        ),
      });

      const failure = await importAndCatch(journeyExport());

      expect(failure).toBeUndefined();
      expect(sent).toHaveLength(2);
      expect(Object.keys(sent[1])).toEqual(['_id', keptBy(site)]);
    });

    test('10: one attribute that matches among 20000 names that do not: the second request is the same as before', async () => {
      const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
      const sent = site.install({
        refuse: refusesTheUnknownAttribute(
          failedRequestWithBody(
            400,
            invalidAttributeBody([...names, keptBy(site)])
          )
        ),
      });

      const failure = await importAndCatch(journeyExport());

      expect(failure).toBeUndefined();
      expect(sent).toHaveLength(2);
      expect(Object.keys(sent[1])).toEqual(['_id', keptBy(site)]);
    });

    test('11: a list that names every attribute of the object: the second request is the same as the first', async () => {
      const sent = site.install({
        refuse: (body, call) =>
          call === 1
            ? failedRequestWithBody(
                400,
                invalidAttributeBody(Object.keys(body))
              )
            : undefined,
      });

      const failure = await importAndCatch(journeyExport());

      expect(failure).toBeUndefined();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
    });

    test('12: an attribute that the object owns and that is named like a member of every object is an attribute like any other', async () => {
      const importData = journeyExport();
      refusedObject(importData, site).constructor = 'c';
      const sent = site.install({
        refuse: refusesTheUnknownAttribute(
          failedRequestWithBody(400, invalidAttributeBody(['constructor']))
        ),
      });

      const failure = await importAndCatch(importData);

      expect(failure).toBeUndefined();
      expect(sent).toHaveLength(2);
      expect(Object.keys(sent[1])).toEqual(['_id', 'constructor']);
    });

    test('13: a getter is never run when the repair is refused', async () => {
      let runs = 0;
      const importData = journeyExport();
      Object.defineProperty(
        refusedObject(importData, site),
        'unknownAttribute',
        {
          enumerable: true,
          configurable: true,
          get() {
            runs++;
            return true;
          },
        }
      );
      const original = failedRequestWithBody(
        400,
        invalidAttributeBody(['_id', '_type'])
      );
      const sent = site.install({
        refuse: () => original,
        serialise: false,
      });

      const failure = await importAndCatch(importData);

      expect(failure).toBeInstanceOf(FrodoError);
      expect(chainOf(failure)).toContain(original);
      expect(sent).toHaveLength(1);
      expect(runs).toBe(0);
    });
  }
);

// The tree is not in this table: after a failure the import reads the id of the tree again for its message, which a
// revoked proxy cannot serve, whatever the repair did. A proxy whose reading traps fail but whose `get` still works is
// tested for the tree below.
describe.each(SERVERS.filter((site) => site.group !== 'tree'))(
  'importJourney(): $name is refused, and the object cannot be read any more',
  (site) => {
    test('14: an object that cannot be read any more (a revoked proxy) is not repaired and the error of the request is the cause', async () => {
      const importData = journeyExport();
      const { proxy, revoke } = Proxy.revocable(
        refusedObject(importData, site),
        {}
      );
      importData[site.group][site.id!] = proxy;
      const original = failedRequestWithBody(
        400,
        invalidAttributeBody([keptBy(site)])
      );
      const sent = site.install({
        refuse: () => original,
        onSend: () => revoke(),
        serialise: false,
      });

      const failure = await importAndCatch(importData);

      expect(failure).toBeInstanceOf(FrodoError);
      const errors = chainOf(failure);
      expect(errors).toContain(original);
      expect(errors.some((error) => error instanceof TypeError)).toBe(false);
      expect(sent).toHaveLength(1);
    });
  }
);

describe('importJourney(): the tree is refused, and the traps that list its members fail after the first request', () => {
  test('15: the tree is not repaired and the error of the request is the cause, not the error of the trap', async () => {
    const tree = SERVERS.find((site) => site.group === 'tree')!;
    const importData = journeyExport();
    let trapped = false;
    importData.tree = new Proxy(importData.tree, {
      ownKeys(target) {
        if (trapped) throw new Error('the trap that lists the members');
        return Reflect.ownKeys(target);
      },
      getOwnPropertyDescriptor(target, key) {
        if (trapped) throw new Error('the trap that describes a member');
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const original = failedRequestWithBody(
      400,
      invalidAttributeBody(['entryNodeId'])
    );
    const sent = tree.install({
      refuse: () => original,
      onSend: () => {
        trapped = true;
      },
      serialise: false,
    });

    const failure = await importAndCatch(importData);

    expect(failure).toBeInstanceOf(FrodoError);
    const errors = chainOf(failure);
    expect(errors).toContain(original);
    expect(errors.map((error) => error.message)).toContain(
      'Error importing alpha realm journey flow Sample'
    );
    expect(errors.map((error) => error.message)).not.toContain(
      'the trap that lists the members'
    );
    expect(sent).toHaveLength(1);
  });
});
