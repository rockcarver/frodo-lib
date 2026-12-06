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
