/**
 * Run tests
 *
 *        npm run test:only ConfigOps.esvPlaceholders
 *
 * Two things that make the check of ESV placeholders in script text (`assertEsvPlaceholdersBeforeWrite`) true while a tenant
 * changes.
 *
 * 1. A full import writes the custom nodes BEFORE the secrets and the variables, so a custom node of the import data that
 *    names a variable of the same import data would be refused for an ESV that the import creates a moment later. The ids of
 *    the variables and secrets of the import data count as present while the import runs (`declareEsvIds`), and not after it.
 * 2. Every function of the library that creates, updates or deletes an ESV clears the list of the ESVs that the check kept
 *    (`forgetEsvIndex`), the facade `deleteSecret` too, which does not go through the function of the ops module.
 *
 * The request layer (`BaseApi`) is replaced by a fake tenant that keeps its variables and secrets and records the requests.
 * Unit test: no network, no recordings, no tenant. The names are made up.
 */
import { jest } from '@jest/globals';

type Entry = { _id: string; [key: string]: unknown };
const variables = new Map<string, Entry>();
const secrets = new Map<string, Entry>();
let log: string[] = [];

const notFound = () => ({
  response: { status: 404, data: { code: 404, message: 'Not Found' } },
});

const answer = (method: string, url: string, body?: any) => {
  const path = new URL(url).pathname;
  log.push(`${method} ${path}`);
  const list = path.match(/^\/environment\/(variables|secrets)$/);
  if (list && method === 'GET') {
    const store = list[1] === 'variables' ? variables : secrets;
    const result = [...store.values()];
    return {
      data: {
        result,
        resultCount: result.length,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'NONE',
        totalPagedResults: -1,
        remainingPagedResults: -1,
      },
    };
  }
  const one = path.match(/^\/environment\/(variables|secrets)\/([^/]+)$/);
  if (one) {
    const store = one[1] === 'variables' ? variables : secrets;
    const id = one[2];
    if (method === 'GET') {
      if (!store.has(id)) throw notFound();
      return { data: store.get(id) };
    }
    if (method === 'PUT') {
      const entry = { _id: id, ...(body ?? {}), loaded: true };
      store.set(id, entry);
      return { data: entry };
    }
    if (method === 'DELETE') {
      const entry = store.get(id);
      if (!entry) throw notFound();
      store.delete(id);
      return { data: entry };
    }
  }
  return { data: method === 'GET' ? {} : (body ?? {}) };
};

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string, body?: any) => answer('POST', url, body),
  put: async (url: string, body?: any) => answer('PUT', url, body),
  patch: async (url: string, body?: any) => answer('PATCH', url, body),
  delete: async (url: string) => answer('DELETE', url),
  request: async (c: { method?: string; url: string; data?: any }) =>
    answer((c.method ?? 'GET').toUpperCase(), c.url, c.data),
  defaults: { headers: { common: {} } },
  interceptors: {
    request: { use: jest.fn() },
    response: { use: jest.fn() },
  },
});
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
const { assertEsvPlaceholdersBeforeWrite } =
  await import('./internal/EsvPlaceholderPrecondition');
const SecretsOps = await import('./cloud/SecretsOps');

const HOST = 'https://tenant.example.com/am';
let clock = 1_950_000_000_000;

function instance() {
  const frodo = FrodoLib({
    host: HOST,
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  frodo.state.setForceUpdate(true);
  return frodo;
}

beforeEach(() => {
  jest.restoreAllMocks();
  clock += 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  variables.clear();
  secrets.clear();
  log = [];
});

const reads = () =>
  log.filter(
    (line) =>
      line.startsWith('GET /environment/') &&
      !/\/[^/]+\/[^/]+$/.test(line.slice(4))
  ).length;

/** the code of the error, or of the first error it wraps that has one */
function codeOf(error: any): string | undefined {
  if (!error) return undefined;
  if (error.code) return error.code;
  for (const inner of error.originalErrors ?? []) {
    const code = codeOf(inner);
    if (code) return code;
  }
  return undefined;
}

async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'written';
  } catch (error) {
    return codeOf(error) ?? 'failed';
  }
}

const check = (frodo: ReturnType<typeof instance>, id: string) =>
  outcome(
    assertEsvPlaceholdersBeforeWrite({
      text: `// &{${id.replace(/-/g, '.')}}`,
      state: frodo.state,
    })
  );

const node = (name: string, script: string) => ({
  _id: `${name}-1`,
  serviceName: name,
  displayName: name,
  script,
});

const variableEntry = (id: string) => ({
  _id: id,
  valueBase64: Buffer.from('MARKER-VALUE').toString('base64'),
  description: 'd',
  expressionType: 'string',
});

const payload = (nodeScript: string, variableIds: string[]) =>
  ({
    meta: {},
    global: {
      nodeTypes: { 'node-1': node('node', nodeScript) },
      variable: Object.fromEntries(
        variableIds.map((id) => [id, variableEntry(id)])
      ),
    },
    realm: {},
  }) as any;

describe('the ESVs of the same import data', () => {
  const nodeWrites = () =>
    log.filter((l) => l.includes('/json/node-designer/node-type'));

  test('1: a custom node that names a variable of the same import data is created, before the variable, with no ESV request', async () => {
    const frodo = instance();
    const errors: any[] = [];
    await frodo.config.importFullConfiguration(
      payload('// &{esv.example.name}', ['esv-example-name']),
      { includeStatic: true, includeDynamic: true } as any,
      (error) => error && errors.push(error)
    );
    expect(errors).toEqual([]);
    expect(nodeWrites().length).toBeGreaterThan(0);
    expect(variables.has('esv-example-name')).toBe(true);
    expect(reads()).toBe(0);
    const created = log.findIndex((l) =>
      l.includes('/json/node-designer/node-type')
    );
    const written = log.findIndex(
      (l) => l === 'PUT /environment/variables/esv-example-name'
    );
    expect(created).toBeGreaterThanOrEqual(0);
    expect(created).toBeLessThan(written);
  });

  test('2: the same import data without that variable is refused: the custom node is not created and the error is reported', async () => {
    const frodo = instance();
    const errors: any[] = [];
    await frodo.config.importFullConfiguration(
      payload('// &{esv.example.name}', ['esv-another']),
      { includeStatic: true, includeDynamic: true } as any,
      (error) => error && errors.push(error)
    );
    expect(nodeWrites()).toEqual([]);
    expect(errors.map(codeOf)).toContain('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('3: the ids are declared only for the import: after it the same placeholder is checked again', async () => {
    const frodo = instance();
    await frodo.config.importFullConfiguration(
      payload('// &{esv.example.name}', ['esv-example-name']),
      { includeStatic: true, includeDynamic: true } as any,
      () => undefined
    );
    variables.delete('esv-example-name');
    clock += 100_000;
    expect(await check(frodo, 'esv-example-name')).toBe(
      'ESV_PLACEHOLDER_UNRESOLVED'
    );
  });

  test('4: the ids are released when the import fails', async () => {
    const frodo = instance();
    const data = payload('// &{esv.example.name}', ['esv-example-name']);
    // the first thing that the import reads of the global section: it throws
    data.global = new Proxy(data.global, {
      get(target, property, receiver) {
        if (property === 'server')
          throw new Error('the import data cannot be read');
        return Reflect.get(target, property, receiver);
      },
    });
    await expect(
      frodo.config.importFullConfiguration(
        data,
        { includeStatic: true, includeDynamic: true } as any,
        () => undefined
      )
    ).rejects.toThrow('the import data cannot be read');
    expect(await check(frodo, 'esv-example-name')).toBe(
      'ESV_PLACEHOLDER_UNRESOLVED'
    );
  });

  test.each([
    [
      'only the static configuration is imported',
      { includeStatic: true, includeDynamic: false },
    ],
  ])(
    '5: the variables are not imported when %s, so they are not declared',
    async (_label, options) => {
      const frodo = instance();
      const errors: any[] = [];
      await frodo.config.importFullConfiguration(
        payload('// &{esv.example.name}', ['esv-example-name']),
        options as any,
        (error) => error && errors.push(error)
      );
      expect(variables.size).toBe(0);
      expect(nodeWrites()).toEqual([]);
      expect(errors.map(codeOf)).toContain('ESV_PLACEHOLDER_UNRESOLVED');
    }
  );

  test('5a: the id that counts is the _id of the entry, which is the id that the import writes, and not the key it is filed under', async () => {
    const frodo = instance();
    const errors: any[] = [];
    const data = payload('// &{esv.example.name}', []);
    data.global.variable = {
      'a-key-that-is-not-the-id': variableEntry('esv-example-name'),
    };
    await frodo.config.importFullConfiguration(
      data,
      { includeStatic: true, includeDynamic: true } as any,
      (error) => error && errors.push(error)
    );
    expect(errors).toEqual([]);
    expect(variables.has('esv-example-name')).toBe(true);
    expect(nodeWrites().length).toBeGreaterThan(0);
  });

  test('6: a tenant that is not a Cloud tenant imports no ESVs and declares none', async () => {
    const frodo = FrodoLib({
      host: HOST,
      deploymentType: 'classic',
      realm: '/',
    });
    frodo.state.setForceUpdate(true);
    const warnings: string[] = [];
    frodo.state.setPrintHandler((message, type) => {
      if (type === 'warn') warnings.push(String(message));
    });
    await frodo.config.importFullConfiguration(
      payload('// &{esv.example.name}', ['esv-example-name']),
      { includeStatic: true, includeDynamic: true } as any,
      () => undefined
    );
    frodo.state.setPrintHandler(undefined as any);
    expect(variables.size).toBe(0);
    expect(warnings.some((w) => w.includes('has no ESV API'))).toBe(true);
  });
});

describe('a write of an ESV clears the list that the check kept', () => {
  const ID = 'esv-example-name';

  test('7: createVariable: an ESV that did not exist is seen by the next check', async () => {
    const frodo = instance();
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    await frodo.cloud.variable.createVariable(ID, 'value', 'd');
    expect(await check(frodo, ID)).toBe('written');
  });

  test('8: updateVariable (which creates a variable that does not exist): seen by the next check', async () => {
    const frodo = instance();
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    await frodo.cloud.variable.updateVariable(ID, 'value', 'd');
    expect(await check(frodo, ID)).toBe('written');
  });

  test('9: deleteVariable: a variable that is gone is not taken for present', async () => {
    const frodo = instance();
    variables.set(ID, variableEntry(ID));
    expect(await check(frodo, ID)).toBe('written');
    await frodo.cloud.variable.deleteVariable(ID);
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('10: createSecret: a secret that did not exist is seen by the next check', async () => {
    const frodo = instance();
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    await frodo.cloud.secret.createSecret(ID, 'value', 'd');
    expect(await check(frodo, ID)).toBe('written');
  });

  test('11: deleteSecret of the ops module: a secret that is gone is not taken for present', async () => {
    const frodo = instance();
    secrets.set(ID, { _id: ID, useInPlaceholders: true });
    expect(await check(frodo, ID)).toBe('written');
    await SecretsOps.deleteSecret({ secretId: ID, state: frodo.state });
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('12: deleteSecret of the facade, which does not go through the ops function: a secret that is gone is not taken for present', async () => {
    const frodo = instance();
    secrets.set(ID, { _id: ID, useInPlaceholders: true });
    expect(await check(frodo, ID)).toBe('written');
    await frodo.cloud.secret.deleteSecret(ID);
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('13: a write that fails clears the list too: the tenant may have applied it', async () => {
    const frodo = instance();
    secrets.set(ID, { _id: ID, useInPlaceholders: true });
    expect(await check(frodo, ID)).toBe('written');
    // the delete is applied and the answer is lost
    secrets.delete(ID);
    const original = frodo.cloud.secret.deleteSecret;
    await expect(original(ID)).rejects.toBeDefined();
    expect(await check(frodo, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('14: a write of one instance leaves the list of another instance alone', async () => {
    const first = instance();
    const second = instance();
    secrets.set(ID, { _id: ID, useInPlaceholders: true });
    expect(await check(first, ID)).toBe('written');
    expect(await check(second, ID)).toBe('written');
    secrets.delete(ID);
    await first.cloud.variable.createVariable('esv-other', 'v', 'd');
    // the second instance still holds the list that it read: it is not told about the change of the other
    expect(await check(second, ID)).toBe('written');
    expect(await check(first, ID)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });
});
