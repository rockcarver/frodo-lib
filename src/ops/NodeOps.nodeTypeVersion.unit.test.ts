/**
 * Run tests
 *
 *        npm run test:only src/ops/NodeOps.nodeTypeVersion
 *
 * The node type version in the requests of the node functions, seen from the facade and from the ops layer:
 *
 * - AM 8.1.0 or later puts the version into the path. A call without a version, or with the word `latest`, still asks for
 *   `1.0`, as it always did (the api layer has no default of its own now, the ops layer passes `1.0` itself), and a version that
 *   the caller gives is the one in the path. `createNode`, `updateNode` and `deleteNode` of the facade take it as their last
 *   parameter.
 * - AM below 8.1.0, or a deployment whose version is not known, has no versions: nothing is put into the path, whatever the
 *   caller gives and as it always was.
 * - A version that is not text of two or three numbers joined by dots (or `latest`, or left out) is refused with the code
 *   `NODE_VERSION_INVALID` before any request, on every deployment, with a text that never holds it.
 * - A node type or a node id that is named like a member of `Object.prototype` is only text.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request and refuses the path of a request as the
 * instances of the library do, so the real api and ops layers run through the `frodo` facade. Nothing here needs a tenant or a
 * recording.
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string; body?: unknown };
type Answer = { data: unknown } | undefined;

const calls: Call[] = [];
/** what the fake answers for the requests that a test cares about; undefined falls back to the default answer */
let script: ((call: Call) => Answer) | undefined;

function defaultAnswer(call: Call): { data: unknown } {
  switch (call.method) {
    case 'POST':
      return { data: { result: [] } };
    case 'DELETE':
      return { data: { _id: 'deleted' } };
    case 'PUT':
      return { data: call.body };
    default:
      return { data: { result: [], _id: 'read' } };
  }
}

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      // a request whose path leaves its route is refused and recorded nowhere, as the instance of the library does
      assertRequestPath(url);
      const call = { method, url, body };
      calls.push(call);
      return script?.(call) ?? defaultAnswer(call);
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
const NodeOps = await import('./NodeOps');
const { FrodoError } = await import('./FrodoError');

type Frodo = ReturnType<typeof FrodoLib>;

const HOST = 'https://example.com/am';
const NODES = `${HOST}/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes`;
const TREES = `${HOST}/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees`;
const ID = '313597f3-2e86-4476-b899-17a0209f0386';
const NODE_DATA: any = { _id: ID, _type: { _id: 'PageNode' } };

function instance(amVersion?: string): Frodo {
  const frodo = FrodoLib({
    host: HOST,
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  if (amVersion) frodo.state.setAmVersion(amVersion);
  frodo.state.setPrintHandler(() => undefined);
  return frodo;
}

/** the three kinds of deployment: AM 8.1.0 or later, below it, and one whose version is not known */
const modern = instance('9.0.0');
const legacy = instance('7.5.0');
const unknown = instance();

beforeEach(() => {
  calls.length = 0;
  script = undefined;
});

/**
 * One row for each function that takes a node type version from a caller: how the facade is called with the version, and the
 * request that it sends for a version `v` (`undefined` for none: the path then has no version).
 */
type Row = {
  name: string;
  /** the facade function, called with the version as the caller gives it; the node type is the one of the row */
  run: (frodo: Frodo, nodeType: string, version?: unknown) => Promise<unknown>;
  method: string;
  /** the URL of the request for a node type and a version segment (`''` or `/2.0`) */
  url: (nodeType: string, segment: string) => string;
};

const ROWS: Row[] = [
  {
    name: 'readNodeType',
    run: (f, t, v) => f.authn.node.readNodeType(t, v as string),
    method: 'POST',
    url: (t, s) => `${NODES}/${t}${s}?_action=getType`,
  },
  {
    name: 'readNodeSchema',
    // refresh: the schema of a node type is kept for the next read
    run: (f, t, v) => f.authn.node.readNodeSchema(t, v as string, true),
    method: 'POST',
    url: (t, s) => `${NODES}/${t}${s}?_action=schema`,
  },
  {
    name: 'readNodesByType',
    run: (f, t, v) => f.authn.node.readNodesByType(t, v as string),
    method: 'GET',
    url: (t, s) => `${NODES}/${t}${s}?_queryFilter=true`,
  },
  {
    name: 'readNode',
    run: (f, t, v) => f.authn.node.readNode(ID, t, v as string),
    method: 'GET',
    url: (t, s) => `${NODES}/${t}${s}/${ID}`,
  },
  {
    name: 'createNode',
    run: (f, t, v) => f.authn.node.createNode(t, NODE_DATA, v as string),
    method: 'POST',
    url: (t, s) => `${NODES}/${t}${s}?_action=create`,
  },
  {
    name: 'updateNode',
    run: (f, t, v) => f.authn.node.updateNode(ID, t, NODE_DATA, v as string),
    method: 'PUT',
    url: (t, s) => `${NODES}/${t}${s}/${ID}`,
  },
  {
    name: 'deleteNode',
    run: (f, t, v) => f.authn.node.deleteNode(ID, t, v as string),
    method: 'DELETE',
    url: (t, s) => `${NODES}/${t}${s}/${ID}`,
  },
];

const sent = (): string[] => calls.map(({ method, url }) => `${method} ${url}`);

describe.each(ROWS)('$name', (row) => {
  describe('AM 8.1.0 or later', () => {
    test.each([
      ['no version', undefined, '1.0'],
      ['the word latest', 'latest', '1.0'],
      ['an explicit 1.0', '1.0', '1.0'],
      ['an explicit 2.0', '2.0', '2.0'],
      ['an explicit three part version', '1.1.0', '1.1.0'],
    ])('1: %s asks for %s', async (_label, version, expected) => {
      await row.run(modern, 'PageNode', version);
      expect(sent()).toEqual([
        `${row.method} ${row.url('PageNode', `/${expected}`)}`,
      ]);
    });
  });

  describe.each([
    ['AM below 8.1.0', legacy],
    ['a deployment whose version is not known', unknown],
  ])('%s', (_name, frodo) => {
    test.each([undefined, 'latest', '1.0', '2.0'])(
      '2: the version %p is not put into the path',
      async (version) => {
        await row.run(frodo, 'PageNode', version);
        expect(sent()).toEqual([`${row.method} ${row.url('PageNode', '')}`]);
      }
    );
  });
});

/** What a caller may give as a version that is not one: the class of the value, and the value. */
const NOT_A_VERSION: [string, unknown][] = [
  ['an empty text', ''],
  ['a blank', ' '],
  ['blanks around a version', ' 2.0 '],
  ['a number', 2],
  ['a number with a fraction', 2.0],
  ['null', null],
  ['true', true],
  ['an object', { version: '2.0' }],
  ['an array', ['2.0']],
  ['a function', () => '2.0'],
  ['a string object', new String('2.0')],
  ['an upper case LATEST', 'LATEST'],
  ['another word', 'newest'],
  ['a path', '1.0/../x'],
  ['an escaped dot dot', '%2e%2e'],
  ['an escaped path', '1.0%2f..%2fx'],
  ['a newline', '2.0\n'],
  ['a NUL character', '2.0\u0000'],
  ['a text of thirteen characters', '1234.5678.901'],
  ['a text of a million characters', '1.'.repeat(500000)],
];

describe.each(ROWS)('$name refuses a version that is not one', (row) => {
  describe.each([
    ['AM 8.1.0 or later', modern],
    ['AM below 8.1.0', legacy],
    ['a deployment whose version is not known', unknown],
  ])('%s', (_name, frodo) => {
    test.each(NOT_A_VERSION)(
      '3: %s: NODE_VERSION_INVALID, no request, and the text does not hold it',
      async (_label, value) => {
        const failure: any = await row
          .run(frodo, 'PageNode', value)
          .catch((error) => error);
        expect(failure).toBeInstanceOf(FrodoError);
        // the error itself carries the code (it is not wrapped in the error of the function), and nothing was sent
        expect(failure.code).toBe('NODE_VERSION_INVALID');
        expect(calls).toEqual([]);
        expect(failure.message).toContain("for example '2.0'");
        expect(failure.message).not.toContain('..');
      }
    );

    test('4: a revoked proxy is refused with the code, not with the error of the engine', async () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      const failure: any = await row
        .run(frodo, 'PageNode', proxy)
        .catch((error) => error);
      expect(failure.code).toBe('NODE_VERSION_INVALID');
      expect(calls).toEqual([]);
    });
  });
});

describe.each(ROWS)(
  '$name with a node type named like a member of Object.prototype',
  (row) => {
    test.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
      '5: %s is only text in the path',
      async (nodeType) => {
        await row.run(modern, nodeType, '2.0');
        expect(sent()).toEqual([`${row.method} ${row.url(nodeType, '/2.0')}`]);
        await row.run(legacy, nodeType, undefined);
        expect(sent()[1]).toBe(`${row.method} ${row.url(nodeType, '')}`);
        expect(({} as any).polluted).toBeUndefined();
        expect(Object.keys({})).toEqual([]);
      }
    );
  }
);

describe('a node id named like a member of Object.prototype', () => {
  test.each(['__proto__', 'constructor', 'toString'])(
    '1: %s is only text in the path of readNode, updateNode and deleteNode',
    async (nodeId) => {
      await modern.authn.node.readNode(nodeId, 'PageNode', '2.0');
      await modern.authn.node.updateNode(nodeId, 'PageNode', NODE_DATA);
      await modern.authn.node.deleteNode(nodeId, 'PageNode', '2.0');
      expect(sent()).toEqual([
        `GET ${NODES}/PageNode/2.0/${nodeId}`,
        `PUT ${NODES}/PageNode/1.0/${nodeId}`,
        `DELETE ${NODES}/PageNode/2.0/${nodeId}`,
      ]);
    }
  );
});

describe('the schema that readNodeSchema keeps', () => {
  test('1: a read with no version and one with latest are one read at 1.0, a read of 2.0 is another', async () => {
    const frodo = instance('9.0.0');
    await frodo.authn.node.readNodeSchema('PageNode');
    await frodo.authn.node.readNodeSchema('PageNode', 'latest');
    await frodo.authn.node.readNodeSchema('PageNode', '1.0');
    expect(sent()).toEqual([`POST ${NODES}/PageNode/1.0?_action=schema`]);
    await frodo.authn.node.readNodeSchema('PageNode', '2.0');
    expect(sent()).toEqual([
      `POST ${NODES}/PageNode/1.0?_action=schema`,
      `POST ${NODES}/PageNode/2.0?_action=schema`,
    ]);
  });

  test('2: the word latest is never a key of the cache', async () => {
    const frodo = instance('9.0.0');
    await frodo.authn.node.readNodeSchema('PageNode', 'latest');
    script = () => ({ data: { changed: true } });
    // the refresh reads again, the cached schema of 1.0 is the one that a read of 1.0 gets afterwards
    await frodo.authn.node.readNodeSchema('PageNode', undefined, true);
    expect(await frodo.authn.node.readNodeSchema('PageNode', '1.0')).toEqual({
      changed: true,
    });
    expect(calls).toHaveLength(2);
  });

  test('3: a failed read of a version that is not valid reads nothing and keeps nothing', async () => {
    const frodo = instance('9.0.0');
    await expect(
      frodo.authn.node.readNodeSchema('PageNode', 2 as unknown as string)
    ).rejects.toMatchObject({ code: 'NODE_VERSION_INVALID' });
    expect(calls).toEqual([]);
    await frodo.authn.node.readNodeSchema('PageNode');
    expect(calls).toHaveLength(1);
  });
});

describe('createNode of the ops layer, with a node id', () => {
  const notFound = () =>
    Object.assign(new Error('Request failed with status code 404'), {
      isAxiosError: true,
      response: { status: 404, data: { code: 404 } },
    });

  test.each([
    ['no version', undefined, '1.0'],
    ['the word latest', 'latest', '1.0'],
    ['an explicit 2.0', '2.0', '2.0'],
  ])(
    '1: %s: the existence check and the write ask for the same version, %s',
    async (_label, version, expected) => {
      script = (call) => {
        if (call.method === 'GET') throw notFound();
        return undefined;
      };
      await NodeOps.createNode({
        nodeId: ID,
        nodeType: 'PageNode',
        nodeTypeVersion: version,
        nodeData: NODE_DATA,
        state: modern.state,
      });
      expect(sent()).toEqual([
        `GET ${NODES}/PageNode/${expected}/${ID}`,
        `PUT ${NODES}/PageNode/${expected}/${ID}`,
      ]);
    }
  );

  test('2: a version that is not valid is refused before the existence check', async () => {
    const failure: any = await NodeOps.createNode({
      nodeId: ID,
      nodeType: 'PageNode',
      nodeTypeVersion: 2 as unknown as string,
      nodeData: NODE_DATA,
      state: modern.state,
    }).catch((error) => error);
    expect(failure.code).toBe('NODE_VERSION_INVALID');
    expect(calls).toEqual([]);
  });

  test('3: below AM 8.1.0 neither request has a version', async () => {
    script = (call) => {
      if (call.method === 'GET') throw notFound();
      return undefined;
    };
    await NodeOps.createNode({
      nodeId: ID,
      nodeType: 'PageNode',
      nodeTypeVersion: '2.0',
      nodeData: NODE_DATA,
      state: legacy.state,
    });
    expect(sent()).toEqual([
      `GET ${NODES}/PageNode/${ID}`,
      `PUT ${NODES}/PageNode/${ID}`,
    ]);
  });
});

describe('findOrphanedNodes asks for 1.0 itself, for a type that lists no versions', () => {
  test('1: AM 8.1.0 or later: a type without versions is read at 1.0, a type with versions at each of them', async () => {
    script = (call) => {
      if (
        call.method === 'POST' &&
        call.url === `${NODES}?_action=getAllTypes`
      ) {
        return {
          data: {
            result: [
              { _id: 'AccountLockoutNode', name: 'Account Lockout' },
              { _id: 'PageNode', name: 'Page Node', versions: ['1.0', '2.0'] },
            ],
          },
        };
      }
      if (call.method === 'GET' && call.url.startsWith(TREES)) {
        return { data: { result: [] } };
      }
      return undefined;
    };
    await NodeOps.findOrphanedNodes({ state: modern.state });
    expect([...sent()].sort()).toEqual(
      [
        `POST ${NODES}?_action=getAllTypes`,
        `GET ${TREES}?_queryFilter=true`,
        `GET ${NODES}/AccountLockoutNode/1.0?_queryFilter=true`,
        `GET ${NODES}/PageNode/1.0?_queryFilter=true`,
        `GET ${NODES}/PageNode/2.0?_queryFilter=true`,
      ].sort()
    );
  });

  test('2: below AM 8.1.0 no type is asked for with a version', async () => {
    script = (call) => {
      if (
        call.method === 'POST' &&
        call.url === `${NODES}?_action=getAllTypes`
      ) {
        return {
          data: {
            result: [
              { _id: 'AccountLockoutNode', name: 'Account Lockout' },
              { _id: 'PageNode', name: 'Page Node', versions: ['1.0', '2.0'] },
            ],
          },
        };
      }
      return undefined;
    };
    await NodeOps.findOrphanedNodes({ state: legacy.state });
    const nodeReads = sent().filter(
      (entry) =>
        entry.includes('_queryFilter=true') && entry.includes('/nodes/')
    );
    expect(nodeReads).toEqual([
      `GET ${NODES}/AccountLockoutNode?_queryFilter=true`,
      `GET ${NODES}/PageNode?_queryFilter=true`,
    ]);
  });
});

describe('readNodesByVersion reads a type that lists no versions at 1.0', () => {
  test('1: AM 8.1.0 or later', async () => {
    script = (call) => {
      if (
        call.method === 'POST' &&
        call.url === `${NODES}?_action=getAllTypes`
      ) {
        return {
          data: {
            result: [
              { _id: 'AccountLockoutNode', name: 'Account Lockout' },
              { _id: 'PageNode', name: 'Page Node', versions: ['2.0'] },
            ],
          },
        };
      }
      return undefined;
    };
    await modern.authn.node.readNodesByVersion();
    expect(sent().slice(1)).toEqual([
      `GET ${NODES}/AccountLockoutNode/1.0?_queryFilter=true`,
      `GET ${NODES}/PageNode/2.0?_queryFilter=true`,
    ]);
  });
});

describe('the other node functions keep what they send', () => {
  test('1: readNodes and readNodeTypes send no version, at any AM version', async () => {
    for (const frodo of [modern, legacy, unknown]) {
      calls.length = 0;
      await frodo.authn.node.readNodeTypes();
      await frodo.authn.node.readNodes();
      expect(sent()).toEqual([
        `POST ${NODES}?_action=getAllTypes`,
        `POST ${NODES}?_action=nextdescendents`,
      ]);
    }
  });

  test('2: a custom node schema asks for 1.0 at AM 8.1.0 or later, and for no version below', async () => {
    await modern.authn.node.readCustomNodeSchema('my-service');
    await legacy.authn.node.readCustomNodeSchema('my-service');
    expect(sent()).toEqual([
      `POST ${NODES}/designer-my-service/1.0?_action=schema`,
      `POST ${NODES}/designer-my-service?_action=schema`,
    ]);
  });
});
