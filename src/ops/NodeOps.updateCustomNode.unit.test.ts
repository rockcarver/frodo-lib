/**
 * Run tests
 *
 *        npm run test:only NodeOps.updateCustomNode
 *
 * `updateCustomNode()` answers one failure of the write itself: a 409 that says a custom node with the same display name
 * exists. It renames the node and tries again. Every other failure is wrapped as a `FrodoError` that keeps the cause.
 * The check for that 409 read `response.data.message` as text. A 409 whose body has no message (an empty body, a body
 * that is `null`, an object without the field, a field that is not text) made the check itself throw a `TypeError`, and
 * the answer of the server was lost (frodo-lib#1266).
 *
 * The api layer is replaced by a function that rejects with what the real one rejects with: the raw axios error.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import {
  expectWrappedFailure,
  failedRequestWithBody,
} from '../test/utils/ErrorWrapping';

const putCustomNode = jest.fn<(...args: any[]) => Promise<any>>();

const actualNodeApi = await import('../api/NodeApi');
jest.unstable_mockModule('../api/NodeApi', () => ({
  ...actualNodeApi,
  putCustomNode,
}));

const { updateCustomNode } = await import('./NodeOps');

const state = StateImpl({});
state.setRealm('alpha');

const MESSAGE = 'Error updating custom node';

function node(): any {
  return {
    _id: 'sample-node-1',
    serviceName: 'sample-node-1',
    displayName: 'Sample Node',
    script: 'outcome = "true";',
  };
}

beforeEach(() => {
  putCustomNode.mockReset();
});

describe('updateCustomNode(): a 409 whose body has no message', () => {
  test.each([
    ['an empty body', ''],
    ['a body that is null', null],
    ['an object without a message', {}],
    ['an object with another field', { error: 'conflict' }],
    ['a text body', '<html>Conflict</html>'],
    ['a message that is a number', { message: 409 }],
    ['a message that is an object', { message: { text: 'conflict' } }],
  ])(
    '1: %s: the original error is wrapped, not a TypeError',
    async (_name, body) => {
      const original = failedRequestWithBody(409, body);
      putCustomNode.mockRejectedValue(original);

      await expectWrappedFailure(
        updateCustomNode({
          nodeId: 'sample-node',
          nodeData: node(),
          state,
        }),
        MESSAGE,
        original
      );
      expect(putCustomNode).toHaveBeenCalledTimes(1);
    }
  );
});

describe('updateCustomNode(): answers that carry a message', () => {
  test('2: a 409 about another conflict is wrapped as it is and nothing is renamed', async () => {
    const original = failedRequestWithBody(409, {
      message: 'Another conflict',
    });
    // a second write, if the code made one, would succeed: the assertions below then fail instead of the test looping
    putCustomNode.mockRejectedValueOnce(original).mockResolvedValue(node());
    const data = node();

    await expectWrappedFailure(
      updateCustomNode({ nodeId: 'sample-node', nodeData: data, state }),
      MESSAGE,
      original
    );
    expect(putCustomNode).toHaveBeenCalledTimes(1);
    expect(data.displayName).toBe('Sample Node');
  });

  test.each([
    [
      'ends like the conflict but does not start like it',
      'Something already exists',
    ],
    [
      'starts like the conflict but does not end like it',
      'Node Type with display name Sample Node is taken',
    ],
  ])(
    '2b: a 409 whose text %s is wrapped as it is and nothing is renamed',
    async (_name, message) => {
      const original = failedRequestWithBody(409, { message });
      // a second write, if the code made one, would succeed: the assertions below then fail instead of the test looping
      putCustomNode.mockRejectedValueOnce(original).mockResolvedValue(node());
      const data = node();

      await expectWrappedFailure(
        updateCustomNode({ nodeId: 'sample-node', nodeData: data, state }),
        MESSAGE,
        original
      );
      expect(putCustomNode).toHaveBeenCalledTimes(1);
      expect(data.displayName).toBe('Sample Node');
    }
  );

  test('3: a 500 is wrapped as it is', async () => {
    const original = failedRequestWithBody(500, {
      message: 'Node Type with display name Sample Node already exists',
    });
    putCustomNode.mockRejectedValue(original);

    await expectWrappedFailure(
      updateCustomNode({
        nodeId: 'sample-node',
        nodeData: node(),
        state,
      }),
      MESSAGE,
      original
    );
    expect(putCustomNode).toHaveBeenCalledTimes(1);
  });

  test('4: a 409 that names the display name renames the node and writes it again', async () => {
    const saved = { ...node(), displayName: 'Sample Node - imported (1)' };
    putCustomNode
      .mockRejectedValueOnce(
        failedRequestWithBody(409, {
          message: 'Node Type with display name Sample Node already exists',
        })
      )
      .mockResolvedValueOnce(saved);
    const data = node();

    const result = await updateCustomNode({
      nodeId: 'sample-node',
      nodeData: data,
      state,
    });

    expect(result).toBe(saved);
    expect(putCustomNode).toHaveBeenCalledTimes(2);
    expect(putCustomNode.mock.calls[1][0]).toMatchObject({
      nodeId: 'sample-node-1',
      nodeData: { displayName: 'Sample Node - imported (1)' },
    });
  });

  test('5: a write that succeeds is returned', async () => {
    const saved = node();
    putCustomNode.mockResolvedValue(saved);

    const result = await updateCustomNode({
      nodeId: 'sample-node',
      nodeData: node(),
      state,
    });

    expect(result).toBe(saved);
    expect(putCustomNode).toHaveBeenCalledTimes(1);
  });
});
