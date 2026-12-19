import { jest } from '@jest/globals';

const getMock: any = jest.fn();
const postMock: any = jest.fn();
const putMock: any = jest.fn();
const deleteMock: any = jest.fn();

const generateAmApiMock = jest.fn(() => ({
  get: getMock,
  post: postMock,
  put: putMock,
  delete: deleteMock,
}));

jest.unstable_mockModule('./BaseApi', () => ({
  generateAmApi: generateAmApiMock,
}));

jest.unstable_mockModule('../utils/ForgeRockUtils', () => ({
  getCurrentRealmPath: () => '/realms/root/realms/alpha',
}));

jest.unstable_mockModule('../utils/JsonUtils', () => ({
  deleteDeepByKey: (value: unknown) => value,
}));

const NodeApi = await import('./NodeApi');

const makeState = (amVersion?: string) =>
  ({
    getHost: () => 'https://example.com/am',
    getAmVersion: () => amVersion,
  }) as any;

const nodeType = 'PageNode';
const nodeId = 'node-id-123';
const nodeData = { _id: nodeId, _type: { _id: nodeType } } as any;

// Coverage note:
// - AM < 8.1.0 and unset AM version must use resource 1.0 and unversioned URLs.
// - AM >= 8.1.0 must use resource 3.0 and include /{nodeTypeVersion} in version-aware node URLs.
// - This suite covers every NodeApi function that changed when version support was introduced.

beforeEach(() => {
  jest.clearAllMocks();

  getMock.mockResolvedValue({ data: {} });
  postMock.mockResolvedValue({ data: {} });
  putMock.mockResolvedValue({ data: {} });
  deleteMock.mockResolvedValue({ data: {} });
});

describe('NodeApi versioning unit coverage', () => {
  test('requireVersion covers unset, below, equal and above threshold', () => {
    expect(NodeApi.requireVersion(makeState(undefined))).toBe(false);
    expect(NodeApi.requireVersion(makeState('8.0.9'))).toBe(false);
    expect(NodeApi.requireVersion(makeState('8.1.0'))).toBe(true);
    expect(NodeApi.requireVersion(makeState('8.1.1'))).toBe(true);
  });

  test('getNodeVersionPathSegment covers explicit version paths and has no default', () => {
    expect(
      NodeApi.getNodeVersionPathSegment({
        nodeTypeVersion: '2.0',
        state: makeState('8.1.0'),
      })
    ).toBe('/2.0');
    // the api layer has no default version: with AM 8.1.0 or later a call without one is refused
    expect(() =>
      NodeApi.getNodeVersionPathSegment({
        state: makeState('8.1.0'),
      })
    ).toThrow(expect.objectContaining({ code: 'NODE_VERSION_INVALID' }));
    expect(
      NodeApi.getNodeVersionPathSegment({
        nodeTypeVersion: '2.0',
        state: makeState('8.0.9'),
      })
    ).toBe('');
    expect(
      NodeApi.getNodeVersionPathSegment({
        nodeTypeVersion: '2.0',
        state: makeState(undefined),
      })
    ).toBe('');
  });

  test('getNodeTypes uses resource 1.0 below threshold and 3.0 at/above threshold', async () => {
    await NodeApi.getNodeTypes({ state: makeState('8.0.9') });
    await NodeApi.getNodeTypes({ state: makeState('8.1.0') });

    expect(generateAmApiMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        resource: { apiVersion: 'protocol=2.1,resource=1.0' },
      })
    );
    expect(generateAmApiMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        resource: { apiVersion: 'protocol=2.1,resource=3.0' },
      })
    );
  });

  test('getNodeType covers the explicit nodeTypeVersion path and has no default', async () => {
    await NodeApi.getNodeType({
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.1.0'),
    });
    await expect(
      NodeApi.getNodeType({
        nodeType,
        state: makeState('8.1.0'),
      })
    ).rejects.toMatchObject({ code: 'NODE_VERSION_INVALID' });

    expect(postMock).toHaveBeenCalledTimes(1);
    expect(postMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0?_action=getType',
      {},
      expect.any(Object)
    );
  });

  test('getNodesByType includes version path only when version support is enabled', async () => {
    await NodeApi.getNodesByType({
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.1.0'),
    });
    await NodeApi.getNodesByType({
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.0.9'),
    });

    expect(getMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0?_queryFilter=true',
      expect.any(Object)
    );
    expect(getMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode?_queryFilter=true',
      expect.any(Object)
    );
  });

  test('getNode includes version path only when version support is enabled', async () => {
    await NodeApi.getNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.1.0'),
    });
    await NodeApi.getNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.0.9'),
    });

    expect(getMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0/node-id-123',
      expect.any(Object)
    );
    expect(getMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/node-id-123',
      expect.any(Object)
    );
  });

  test('createNode includes version path only when version support is enabled', async () => {
    await NodeApi.createNode({
      nodeType,
      nodeTypeVersion: '2.0',
      nodeData,
      state: makeState('8.1.0'),
    });
    await NodeApi.createNode({
      nodeType,
      nodeTypeVersion: '2.0',
      nodeData,
      state: makeState('8.0.9'),
    });

    expect(postMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0?_action=create',
      nodeData,
      expect.any(Object)
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode?_action=create',
      nodeData,
      expect.any(Object)
    );
  });

  test('getNodeSchema includes version path only when version support is enabled', async () => {
    await NodeApi.getNodeSchema({
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.1.0'),
    });
    await NodeApi.getNodeSchema({
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.0.9'),
    });

    expect(postMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0?_action=schema',
      {},
      expect.any(Object)
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode?_action=schema',
      {},
      expect.any(Object)
    );
  });

  test('putNode includes version path only when version support is enabled', async () => {
    await NodeApi.putNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      nodeData,
      state: makeState('8.1.0'),
    });
    await NodeApi.putNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      nodeData,
      state: makeState('8.0.9'),
    });

    expect(putMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0/node-id-123',
      nodeData,
      expect.any(Object)
    );
    expect(putMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/node-id-123',
      nodeData,
      expect.any(Object)
    );
  });

  test('deleteNode includes version path only when version support is enabled', async () => {
    await NodeApi.deleteNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.1.0'),
    });
    await NodeApi.deleteNode({
      nodeId,
      nodeType,
      nodeTypeVersion: '2.0',
      state: makeState('8.0.9'),
    });

    expect(deleteMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/2.0/node-id-123',
      expect.any(Object)
    );
    expect(deleteMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/PageNode/node-id-123',
      expect.any(Object)
    );
  });

  test('getCustomNodeSchema delegates to getNodeSchema with version 1.0', async () => {
    await NodeApi.getCustomNodeSchema({
      serviceName: 'my-service',
      state: makeState('8.1.0'),
    });

    expect(postMock).toHaveBeenCalledWith(
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/designer-my-service/1.0?_action=schema',
      {},
      expect.any(Object)
    );
  });
});

/**
 * The seven functions of this file that put a node type version into the path, each called the way a caller calls it, with the
 * version as the one thing that changes. `send` says which mock receives the request.
 */
const VERSIONED_CALLS: {
  name: string;
  call: (nodeTypeVersion: unknown, state: any) => Promise<unknown>;
  send: () => any;
}[] = [
  {
    name: 'getNodeType',
    call: (v, state) =>
      NodeApi.getNodeType({ nodeType, nodeTypeVersion: v as string, state }),
    send: () => postMock,
  },
  {
    name: 'getNodesByType',
    call: (v, state) =>
      NodeApi.getNodesByType({ nodeType, nodeTypeVersion: v as string, state }),
    send: () => getMock,
  },
  {
    name: 'getNode',
    call: (v, state) =>
      NodeApi.getNode({
        nodeId,
        nodeType,
        nodeTypeVersion: v as string,
        state,
      }),
    send: () => getMock,
  },
  {
    name: 'createNode',
    call: (v, state) =>
      NodeApi.createNode({
        nodeType,
        nodeTypeVersion: v as string,
        nodeData,
        state,
      }),
    send: () => postMock,
  },
  {
    name: 'getNodeSchema',
    call: (v, state) =>
      NodeApi.getNodeSchema({ nodeType, nodeTypeVersion: v as string, state }),
    send: () => postMock,
  },
  {
    name: 'putNode',
    call: (v, state) =>
      NodeApi.putNode({
        nodeId,
        nodeType,
        nodeTypeVersion: v as string,
        nodeData,
        state,
      }),
    send: () => putMock,
  },
  {
    name: 'deleteNode',
    call: (v, state) =>
      NodeApi.deleteNode({
        nodeId,
        nodeType,
        nodeTypeVersion: v as string,
        state,
      }),
    send: () => deleteMock,
  },
];

describe.each(VERSIONED_CALLS)(
  'NodeApi.$name and the node type version',
  ({ call, send }) => {
    test('1: AM 8.1.0 or later and no version: refused with NODE_VERSION_INVALID, nothing is sent', async () => {
      for (const amVersion of ['8.1.0', '8.1.1', '9.0.0']) {
        await expect(
          call(undefined, makeState(amVersion))
        ).rejects.toMatchObject({
          code: 'NODE_VERSION_INVALID',
        });
      }
      expect(generateAmApiMock).not.toHaveBeenCalled();
      expect(send()).not.toHaveBeenCalled();
    });

    test('2: AM 8.1.0 or later and the word latest: refused, this layer has nothing to resolve it with', async () => {
      await expect(call('latest', makeState('9.0.0'))).rejects.toMatchObject({
        code: 'NODE_VERSION_INVALID',
      });
      expect(send()).not.toHaveBeenCalled();
    });

    test.each([
      ['an empty text', ''],
      ['a number', 2],
      ['null', null],
      ['an object', { toString: () => '2.0' }],
      ['a path', '1.0/../x'],
      ['an escaped path', '%2e%2e'],
      ['a newline', '2.0\n'],
      ['a NUL character', '2.0\u0000'],
      ['a text of a million characters', '1.'.repeat(500000)],
    ])(
      '3: AM 8.1.0 or later and %s: refused before the request, with a text that does not hold it',
      async (_label, value) => {
        const failure: any = await call(value, makeState('9.0.0')).catch(
          (e) => e
        );
        expect(failure.code).toBe('NODE_VERSION_INVALID');
        expect(failure.message).not.toContain('..');
        expect(generateAmApiMock).not.toHaveBeenCalled();
        expect(send()).not.toHaveBeenCalled();
      }
    );

    test('4: a revoked proxy is refused with the code, not with the error of the engine', async () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      await expect(call(proxy, makeState('9.0.0'))).rejects.toMatchObject({
        code: 'NODE_VERSION_INVALID',
      });
      expect(send()).not.toHaveBeenCalled();
    });

    test.each([undefined, 'latest', '2.0', 2, '1.0/../x', { any: 'thing' }])(
      '5: below AM 8.1.0 the version is not read and not checked: %p sends the request without a version',
      async (value) => {
        for (const amVersion of ['8.0.9', '7.5.0', undefined]) {
          send().mockClear();
          await call(value, makeState(amVersion));
          expect(send()).toHaveBeenCalledTimes(1);
          const url: string = send().mock.calls[0][0];
          expect(url).toContain('/nodes/PageNode');
          expect(url).not.toMatch(/\/nodes\/PageNode\/[0-9]/);
          expect(url).not.toContain('..');
        }
      }
    );

    test.each(['1.0', '2.0', '1.1.0', '1234.5678.90'])(
      '6: AM 8.1.0 or later and %s: the version is the one in the path',
      async (version) => {
        await call(version, makeState('8.1.0'));
        expect(send()).toHaveBeenCalledTimes(1);
        expect(send().mock.calls[0][0]).toContain(`/nodes/PageNode/${version}`);
      }
    );
  }
);

describe('NodeApi and a node type or a node id that is a name of Object.prototype', () => {
  test.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    '1: %s is only text in the path of the request',
    async (name) => {
      await NodeApi.getNode({
        nodeId: name,
        nodeType: name,
        nodeTypeVersion: '2.0',
        state: makeState('8.1.0'),
      });
      expect(getMock).toHaveBeenCalledWith(
        `https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/${name}/2.0/${name}`,
        expect.any(Object)
      );
      expect(Object.keys({})).toEqual([]);
      expect(({} as any).polluted).toBeUndefined();
    }
  );
});

describe('NodeApi: the calls that never take a version from a caller', () => {
  test('1: getNodeTypes and getNodes send no version, at any AM version', async () => {
    for (const amVersion of ['7.5.0', '9.0.0']) {
      await NodeApi.getNodeTypes({ state: makeState(amVersion) });
      await NodeApi.getNodes({ state: makeState(amVersion) });
    }
    for (const call of postMock.mock.calls) {
      expect(call[0]).toMatch(/nodes\?_action=(getAllTypes|nextdescendents)$/);
    }
  });

  test('2: a custom node (node designer) schema asks for 1.0 on its own at AM 8.1.0 or later, and for no version below', async () => {
    await NodeApi.getCustomNodeSchema({
      serviceName: 'my-service',
      state: makeState('9.0.0'),
    });
    await NodeApi.getCustomNodeSchema({
      serviceName: 'my-service',
      state: makeState('7.5.0'),
    });
    expect(postMock).toHaveBeenNthCalledWith(
      1,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/designer-my-service/1.0?_action=schema',
      {},
      expect.any(Object)
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      'https://example.com/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/designer-my-service?_action=schema',
      {},
      expect.any(Object)
    );
  });
});
