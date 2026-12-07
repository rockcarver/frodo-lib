/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.scriptParseError
 *
 * A journey import takes a script that is neither an array of lines nor Base64 for a JSON string and parses it. The data of an
 * import is read from a file whose placeholders were filled with the values of the state, so the text of a script can hold a
 * secret, and the parser puts a window of the text that failed into its error message. That error is kept in the chain of the
 * error of the import, so a secret in the text of the script reached the message, the causes and the stack. These tests prove
 * that the error of a script that is not JSON says which script it is and where the parser failed, and shows no part of the text.
 *
 * The same holds for the two places where a re-uuid import writes the new ids into the text of a node or of the tree and parses it
 * again: an id that is itself JSON text makes the text invalid, and the node or the tree holds values that placeholders were filled with.
 *
 * The request layer (`BaseApi`) is replaced by a fake tenant that answers every request. Unit test: no network, no recordings,
 * no tenant. The names and the values are made up.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import {
  chainOf,
  everythingOf,
  FILL_SECRET,
  FILL_SECRET_START,
} from '../test/utils/FileSetTestKit';

let requests: { method: string; path: string; body?: any }[] = [];

const answer = (method: string, url: string, body?: any) => {
  requests.push({ method, path: new URL(url).pathname, body });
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

// a new id that starts with a letter, so that the text that holds it fails at the same place each time (a new id that starts with a digit
// fails with a message that shows no window); `v4` of the `uuid` package asks `crypto.randomUUID` each time it is called
const NEW_ID = 'a1b2c3d4-0000-4000-8000-000000000000';

const { default: FrodoLib } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');

const SCRIPT_ID = '11111111-2222-3333-4444-555555555555';

const journey = (script: unknown) =>
  ({
    meta: {},
    tree: {
      _id: 'example-journey',
      entryNodeId: 'x',
      nodes: {},
      innerTreeOnly: false,
    },
    nodes: {},
    innerNodes: {},
    scripts: {
      [SCRIPT_ID]: {
        _id: SCRIPT_ID,
        name: 'example script',
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script,
      },
    },
  }) as any;

/**
 * Import a journey with one script and give what was thrown and everything that was printed meanwhile (verbose and debug are on).
 * @param {unknown} script the `script` field of the script
 * @returns {{ error: any; printed: string }} what was thrown, and what was printed
 */
async function importWith(
  script: unknown
): Promise<{ error: any; printed: string }> {
  const frodo = FrodoLib({
    host: 'https://tenant.example.com/am',
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  frodo.state.setForceUpdate(true);
  frodo.state.setVerbose(true);
  frodo.state.setDebug(true);
  const printed: string[] = [];
  frodo.state.setPrintHandler((message) => printed.push(String(message)));
  frodo.state.setVerboseHandler((message) => printed.push(String(message)));
  frodo.state.setDebugHandler((message) => printed.push(String(message)));
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (name) =>
      jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
        printed.push(a.map(String).join(' '));
      })
  );
  let error: any;
  try {
    await frodo.authn.journey.importJourney(journey(script), {
      reUuid: false,
      deps: true,
      validate: false,
    } as any);
  } catch (caught) {
    error = caught;
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  return { error, printed: printed.join('\n') };
}

beforeEach(() => {
  requests = [];
  jest.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(NEW_ID);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a journey import whose script is not JSON', () => {
  // the texts that V8 refuses, with the secret in front of the failure, behind it, and in the part that the window shows
  const NOT_JSON: [string, string][] = [
    ['plain text', `var secret = "${FILL_SECRET}";`],
    ['a quote that is not closed', `"${FILL_SECRET}`],
    ['two values', `"a" "${FILL_SECRET}"`],
    ['a word', `${FILL_SECRET} and more`],
    [
      'a long text that holds the secret late',
      `${'x'.repeat(300)}${FILL_SECRET}`,
    ],
  ];

  it.each(NOT_JSON)(
    'is an error of the import that names the script and shows no part of the text, for %s',
    async (_what, script) => {
      const { error, printed } = await importWith(script);

      expect(error).toBeInstanceOf(FrodoError);
      expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
      expect(inspect(error, { depth: null, showHidden: true })).not.toContain(
        FILL_SECRET_START
      );
      expect(printed).not.toContain(FILL_SECRET_START);
      expect(
        chainOf(error).filter((e) => e instanceof SyntaxError)
      ).toHaveLength(0);
      const messages = chainOf(error).map((e) => (e as Error).message);
      expect(messages.join('\n')).toContain(
        `script example script (${SCRIPT_ID}) in journey example-journey`
      );
      expect(messages.join('\n')).toMatch(/The text is not valid JSON/);
      // nothing of the script reached the tenant
      expect(requests.filter((r) => r.path.includes('/scripts'))).toEqual([]);
    }
  );

  it('says where the parser failed, in the text after the fill, when the parser gives a position', async () => {
    // an unterminated string: the parser gives the position of its end
    const { error } = await importWith(`"${FILL_SECRET}`);

    const causes = chainOf(error).map((e) => (e as Error).message);
    expect(causes.join('\n')).toMatch(
      /The text is not valid JSON at position \d+, counted in the text after its placeholders are filled\./
    );
    expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
  });

  it('still imports a script that is a JSON string: it is parsed and sent as Base64', async () => {
    const source = 'logger.info("hello");\nvar a = 1;';

    const { error } = await importWith(JSON.stringify(source));

    expect(error).toBeUndefined();
    const sent = requests.find(
      (r) => r.method !== 'GET' && r.path.includes('/scripts/')
    );
    expect(sent).toBeDefined();
    expect(Buffer.from(sent?.body.script, 'base64').toString('utf8')).toBe(
      source
    );
  });
});

/**
 * The runs of four characters of the secret that an error shows, in whatever it shows (a window of the parser can show the end of the
 * secret and not its start).
 * @param {string} text what the error shows
 * @returns {string[]} the runs that are in it
 */
const runsOfTheSecretIn = (text: string): string[] =>
  Array.from({ length: FILL_SECRET.length - 3 }, (_, i) =>
    FILL_SECRET.slice(i, i + 4)
  ).filter((run) => text.includes(run));

/**
 * Import a journey with the ids of its nodes written anew, and give what was thrown and everything that was printed.
 * @param {any} importData the journey
 * @returns {{ error: any; printed: string }} what was thrown, and what was printed
 */
async function reUuidImport(
  importData: any
): Promise<{ error: any; printed: string }> {
  const frodo = FrodoLib({
    host: 'https://tenant.example.com/am',
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  frodo.state.setForceUpdate(true);
  frodo.state.setVerbose(true);
  frodo.state.setDebug(true);
  const printed: string[] = [];
  frodo.state.setPrintHandler((message) => printed.push(String(message)));
  frodo.state.setVerboseHandler((message) => printed.push(String(message)));
  frodo.state.setDebugHandler((message) => printed.push(String(message)));
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (name) =>
      jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
        printed.push(a.map(String).join(' '));
      })
  );
  let error: any;
  try {
    await frodo.authn.journey.importJourney(importData, {
      reUuid: true,
      deps: true,
      validate: false,
    } as any);
  } catch (caught) {
    error = caught;
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  return { error, printed: printed.join('\n') };
}

describe('a journey import that writes new ids into the text of its nodes', () => {
  // an id that is the JSON text of a string (`"v"` with its quotes) is also found as an element of a list that holds the secret, and
  // the text of the node or of the tree is invalid once the id is replaced
  const innerNodesOf = () => ({
    meta: {},
    tree: {
      _id: 'example-journey',
      entryNodeId: 'x',
      nodes: {},
      innerTreeOnly: false,
    },
    nodes: {
      'page-1': {
        _id: 'page-1',
        _type: { _id: 'PageNode' },
        nodes: { '"v"': { _id: '"v"' } },
        tags: [FILL_SECRET, 'v'],
      },
    },
    innerNodes: {},
  });

  const treeOf = () => ({
    meta: {},
    tree: {
      _id: 'example-journey',
      entryNodeId: 'x',
      nodes: {},
      innerTreeOnly: false,
      tags: [FILL_SECRET, 'v'],
    },
    nodes: {
      '"v"': {
        _id: '"v"',
        _type: { _id: 'ScriptedDecisionNode' },
      },
    },
    innerNodes: {},
  });

  it('is an error of the import that names the node, shows no part of the text and keeps no SyntaxError, for the inner nodes of a page node', async () => {
    const { error, printed } = await reUuidImport(innerNodesOf());

    expect(error).toBeInstanceOf(FrodoError);
    const shown = everythingOf(error);
    expect(runsOfTheSecretIn(shown)).toEqual([]);
    expect(
      runsOfTheSecretIn(inspect(error, { depth: null, showHidden: true }))
    ).toEqual([]);
    expect(runsOfTheSecretIn(printed)).toEqual([]);
    expect(chainOf(error).filter((e) => e instanceof SyntaxError)).toHaveLength(
      0
    );
    const messages = chainOf(error)
      .map((e) => (e as Error).message)
      .join('\n');
    expect(messages).toContain(
      'Error replacing the ids of the inner nodes of alpha realm node page-1 in journey example-journey'
    );
    expect(messages).toMatch(/The text is not valid JSON/);
  });

  it('is an error of the import that names the journey, shows no part of the text and keeps no SyntaxError, for the tree', async () => {
    const { error, printed } = await reUuidImport(treeOf());

    expect(error).toBeInstanceOf(FrodoError);
    expect(runsOfTheSecretIn(everythingOf(error))).toEqual([]);
    expect(
      runsOfTheSecretIn(inspect(error, { depth: null, showHidden: true }))
    ).toEqual([]);
    expect(runsOfTheSecretIn(printed)).toEqual([]);
    expect(chainOf(error).filter((e) => e instanceof SyntaxError)).toHaveLength(
      0
    );
    const messages = chainOf(error)
      .map((e) => (e as Error).message)
      .join('\n');
    expect(messages).toContain(
      'Error replacing the ids of alpha realm journey example-journey'
    );
    expect(messages).toMatch(/The text is not valid JSON/);
  });

  it('still writes the new ids of an honest journey: nothing is refused', async () => {
    const honest = innerNodesOf();
    // the inner node has the id that the page node names, and was imported as an inner node first
    honest.nodes['page-1'].nodes = { 'inner-1': { _id: 'inner-1' } } as never;
    (honest as any).innerNodes = {
      'inner-1': { _id: 'inner-1', _type: { _id: 'ScriptedDecisionNode' } },
    };

    const { error } = await reUuidImport(honest);

    // the text of the node and of the tree is parsed again and the import goes on
    expect(error).toBeUndefined();
  });
});
