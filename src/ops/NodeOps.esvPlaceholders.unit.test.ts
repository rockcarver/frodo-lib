/**
 * Run tests
 *
 *        npm run test:only NodeOps.esvPlaceholders
 *
 * The script of a custom node is checked for ESV placeholders (`&{esv.<name>}`, no default) before it is written: a script
 * that names an ESV that the tenant does not hold is not written, because AM may not start with it. The api functions of the
 * custom nodes and of the ESVs are fakes that count their requests: a refused write is zero PUTs or creates, an allowed one
 * is one. The real precondition and the real scanner run. `importCustomNodes` is the only function that creates a custom
 * node. Unit test: no network, no recordings, no tenant. The names are made up.
 */
import { jest } from '@jest/globals';

const getVariablesMock: any = jest.fn();
const getSecretsMock: any = jest.fn();
const putCustomNodeMock: any = jest.fn();
const createCustomNodeMock: any = jest.fn();

// the api modules of the ESVs are replaced before anything else is loaded, so that the precondition, which is linked once,
// calls the fakes; the other functions of the two modules are only named, because the modules that import them are linked too
jest.unstable_mockModule('../api/cloud/VariablesApi', () => ({
  getVariables: getVariablesMock,
  getVariable: jest.fn(),
  putVariable: jest.fn(),
  setVariableDescription: jest.fn(),
  deleteVariable: jest.fn(),
}));
jest.unstable_mockModule('../api/cloud/SecretsApi', () => ({
  getSecrets: getSecretsMock,
  getSecret: jest.fn(),
  putSecret: jest.fn(),
  setSecretDescription: jest.fn(),
  deleteSecret: jest.fn(),
  getSecretVersions: jest.fn(),
  createNewVersionOfSecret: jest.fn(),
  getVersionOfSecret: jest.fn(),
  setStatusOfVersionOfSecret: jest.fn(),
  deleteVersionOfSecret: jest.fn(),
}));

const actualNodeApi = await import('../api/NodeApi');
jest.unstable_mockModule('../api/NodeApi', () => ({
  ...actualNodeApi,
  putCustomNode: putCustomNodeMock,
  createCustomNode: createCustomNodeMock,
}));

const { default: StateImpl } = await import('../shared/State');
const NodeOps = await import('./NodeOps');

const page = (items: object[]) => ({
  result: items,
  resultCount: items.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});
const variable = (id: string) => ({
  _id: id,
  valueBase64: Buffer.from('MARKER-VALUE').toString('base64'),
  loaded: true,
});

function newState(deploymentType = 'cloud') {
  const state = StateImpl({
    host: 'https://openam-example.forgeblocks.com/am',
    deploymentType,
    realm: 'alpha',
  });
  return state;
}

const SCRIPT = ['// uses &{esv.example.name}', 'var x = 1;'];

const node = (name: string, script: string | string[], extra: object = {}) =>
  ({
    _id: `${name}-1`,
    serviceName: name,
    displayName: name,
    script,
    ...extra,
  }) as any;

const puts = () => putCustomNodeMock.mock.calls.length;
const creates = () => createCustomNodeMock.mock.calls.length;
const esvReads = () =>
  getVariablesMock.mock.calls.length + getSecretsMock.mock.calls.length;

async function refusal(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the write was not refused');
}

let clock = 1_900_000_000_000;

beforeEach(() => {
  jest.restoreAllMocks();
  clock += 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  putCustomNodeMock.mockReset();
  createCustomNodeMock.mockReset();
  getVariablesMock.mockReset();
  getSecretsMock.mockReset();
  putCustomNodeMock.mockImplementation(
    async ({ nodeData }: { nodeData: any }) => nodeData
  );
  createCustomNodeMock.mockImplementation(
    async ({ nodeData }: { nodeData: any }) => nodeData
  );
  getVariablesMock.mockImplementation(async () => page([]));
  getSecretsMock.mockImplementation(async () => page([]));
});

describe('updateCustomNode', () => {
  test('1: a script that names an ESV that does not exist is not written: zero PUTs, the error carries the code', async () => {
    const state = newState();
    const error = await refusal(
      NodeOps.updateCustomNode({
        nodeId: 'node-1',
        nodeData: node('node', SCRIPT),
        state,
      })
    );
    expect(puts()).toBe(0);
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
  });

  test('2: the same script is written when the ESV exists: one PUT, joined by new lines', async () => {
    getSecretsMock.mockResolvedValue(
      page([{ _id: 'esv-example-name', loaded: true }])
    );
    const state = newState();
    await NodeOps.updateCustomNode({
      nodeId: 'node-1',
      nodeData: node('node', SCRIPT),
      state,
    });
    expect(puts()).toBe(1);
    expect(putCustomNodeMock.mock.calls[0][0].nodeData.script).toBe(
      SCRIPT.join('\n')
    );
  });

  test.each([
    ['lines of an array', () => SCRIPT],
    ['plain text', () => SCRIPT.join('\n')],
  ])('3: %s is checked', async (_label, make) => {
    const state = newState();
    await refusal(
      NodeOps.updateCustomNode({
        nodeId: 'node-1',
        nodeData: node('node', make()),
        state,
      })
    );
    expect(puts()).toBe(0);
  });

  test('4: a script with no placeholder, a default, another namespace or a bare reference is written with no ESV request', async () => {
    const state = newState();
    for (const text of [
      'var x = 1;',
      'var x = "&{esv.example.name|fallback}";',
      '&{openidm.host}',
      'systemEnv.getProperty("esv.example.name");',
    ]) {
      await NodeOps.updateCustomNode({
        nodeId: 'node-1',
        nodeData: node('node', text),
        state,
      });
    }
    expect(puts()).toBe(4);
    expect(esvReads()).toBe(0);
  });

  test('5: only the script is read: a placeholder in the other fields of the custom node is not checked', async () => {
    const state = newState();
    await NodeOps.updateCustomNode({
      nodeId: 'node-1',
      nodeData: node('node', 'var x = 1;', {
        description: '&{esv.example.name}',
        properties: { a: { title: '&{esv.example.name}' } },
      }),
      state,
    });
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(0);
  });

  test('6: the override writes the script with no ESV request', async () => {
    const state = newState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await NodeOps.updateCustomNode({
      nodeId: 'node-1',
      nodeData: node('node', SCRIPT),
      state,
    });
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(0);
  });

  test('7: a display name that is taken is renamed and written again: the ESVs are read once for the two attempts', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const conflict: any = new Error('conflict');
    conflict.response = {
      status: 409,
      data: { message: 'Node Type with display name node already exists' },
    };
    putCustomNodeMock.mockRejectedValueOnce(conflict);
    const state = newState();
    await NodeOps.updateCustomNode({
      nodeId: 'node-1',
      nodeData: node('node', SCRIPT),
      state,
    });
    expect(puts()).toBe(2);
    expect(esvReads()).toBe(2);
  });

  test('8: the ESVs cannot be read: the write is refused as not verified', async () => {
    getVariablesMock.mockRejectedValue(new Error('down'));
    getSecretsMock.mockRejectedValue(new Error('down'));
    const state = newState();
    const error = await refusal(
      NodeOps.updateCustomNode({
        nodeId: 'node-1',
        nodeData: node('node', SCRIPT),
        state,
      })
    );
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(puts()).toBe(0);
  });

  test('9: a tenant that is not a Cloud tenant gets a notice, and the script is written', async () => {
    const warnings: string[] = [];
    const state = newState('forgeops');
    state.setPrintHandler((message, type) => {
      if (type === 'warn') warnings.push(String(message));
    });
    await NodeOps.updateCustomNode({
      nodeId: 'node-1',
      nodeData: node('node', SCRIPT),
      state,
    });
    state.setPrintHandler(undefined as any);
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(0);
    expect(warnings).toHaveLength(1);
  });
});

describe('importCustomNodes', () => {
  const importData = (...nodes: any[]) =>
    ({
      meta: {},
      nodeTypes: Object.fromEntries(nodes.map((n) => [n._id, n])),
    }) as any;

  test('10: a refused create is zero creates, the error goes to the callback and the next custom node is imported', async () => {
    const results: { error?: any; value?: any }[] = [];
    const state = newState();
    await NodeOps.importCustomNodes({
      importData: importData(
        node('first', SCRIPT),
        node('second', 'var y = 2;')
      ),
      options: { reUuid: false, wait: false },
      resultCallback: (error, value) => results.push({ error, value }),
      state,
    });
    expect(creates()).toBe(1);
    expect(puts()).toBe(0);
    expect(results).toHaveLength(2);
    expect(results[0].error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(results[1].value.displayName).toBe('second');
    expect(createCustomNodeMock.mock.calls[0][0].nodeData.displayName).toBe(
      'second'
    );
  });

  test('11: without a callback the refusal is thrown with the code in the cause, and nothing is created', async () => {
    const state = newState();
    const error = await refusal(
      NodeOps.importCustomNodes({
        importData: importData(node('first', SCRIPT)),
        options: { reUuid: false, wait: false },
        state,
      })
    );
    expect(error.message).toBe("Error importing custom node 'first'");
    expect(error.originalErrors[0].code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(creates()).toBe(0);
  });

  test('12: the same custom node is created when the ESV exists', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const state = newState();
    const imported = await NodeOps.importCustomNodes({
      importData: importData(node('first', SCRIPT)),
      options: { reUuid: false, wait: false },
      state,
    });
    expect(imported).toHaveLength(1);
    expect(creates()).toBe(1);
  });

  test('13: a custom node that exists is updated after the create answers 409, and that write is guarded too (one read for both)', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const conflict: any = new Error('exists');
    conflict.response = { status: 409, data: { message: 'exists' } };
    createCustomNodeMock.mockRejectedValueOnce(conflict);
    const state = newState();
    await NodeOps.importCustomNodes({
      importData: importData(node('first', SCRIPT)),
      options: { reUuid: false, wait: false },
      state,
    });
    expect(creates()).toBe(1);
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(2);
  });

  test('14: the override creates the custom node with no ESV request', async () => {
    const state = newState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await NodeOps.importCustomNodes({
      importData: importData(node('first', SCRIPT)),
      options: { reUuid: false, wait: false },
      state,
    });
    expect(creates()).toBe(1);
    expect(esvReads()).toBe(0);
  });

  test('15: the other custom nodes of an import with no placeholder cost no ESV request', async () => {
    const state = newState();
    await NodeOps.importCustomNodes({
      importData: importData(node('a', 'var a;'), node('b', ['var b;'])),
      options: { reUuid: false, wait: false },
      state,
    });
    expect(creates()).toBe(2);
    expect(esvReads()).toBe(0);
  });
});
