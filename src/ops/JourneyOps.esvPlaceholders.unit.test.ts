/**
 * Run tests
 *
 *        npm run test:only JourneyOps.esvPlaceholders
 *
 * A journey import writes the custom nodes of the journey, and the check of ESV placeholders refuses the script of a custom
 * node that names an ESV that the tenant does not hold. The refusal reaches the caller as the error of the import, also when
 * the import is verbose: the progress line of a node is printed for a node that was written, and a node that failed has no
 * line (the error names it); the other custom nodes of the journey are still imported.
 *
 * The request layer (`BaseApi`) is replaced by a fake tenant that holds no ESV and records the requests. Unit test: no
 * network, no recordings, no tenant. The names are made up.
 */
import { jest } from '@jest/globals';

let log: string[] = [];

const answer = (method: string, url: string, body?: any) => {
  const path = new URL(url).pathname;
  log.push(`${method} ${path}`);
  if (method === 'GET' && /^\/environment\/(variables|secrets)$/.test(path)) {
    return {
      data: {
        result: [],
        resultCount: 0,
        pagedResultsCookie: null,
        totalPagedResultsPolicy: 'NONE',
        totalPagedResults: -1,
        remainingPagedResults: -1,
      },
    };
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

const REFUSED = 'cccccccccccccccccccccccccccccccc';
const CLEAN = 'dddddddddddddddddddddddddddddddd';
const node = (id: string, script: string) => ({
  _id: `${id}-1`,
  serviceName: id,
  displayName: `node ${id.slice(0, 2)}`,
  script,
  outcomes: ['true'],
  inputs: [],
  outputs: [],
  properties: {},
  errorOutcome: false,
  tags: [],
});
const journey = () =>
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
    nodeTypes: {
      [REFUSED]: node(REFUSED, '// &{esv.example.name}'),
      [CLEAN]: node(CLEAN, 'logger.info(1);'),
    },
  }) as any;

/** the custom nodes that were created: one create request each */
const creates = () =>
  log.filter((l) => l === 'POST /am/json/node-designer/node-type');
const touched = (id: string) => log.some((l) => l.includes(`designer-${id}`));

const codesOf = (error: any): string[] => {
  if (!error) return [];
  return [
    ...(error.code ? [error.code as string] : []),
    ...(error.originalErrors ?? []).flatMap(codesOf),
  ];
};

async function importWith(verbose: boolean) {
  const frodo = FrodoLib({
    host: 'https://tenant.example.com/am',
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  frodo.state.setForceUpdate(true);
  frodo.state.setVerbose(verbose);
  const printed: string[] = [];
  frodo.state.setPrintHandler((message) => printed.push(String(message)));
  frodo.state.setVerboseHandler((message) => printed.push(String(message)));
  let error: any;
  try {
    await frodo.authn.journey.importJourney(journey(), {
      reUuid: false,
      deps: true,
      validate: false,
    } as any);
  } catch (caught) {
    error = caught;
  }
  frodo.state.setPrintHandler(undefined as any);
  frodo.state.setVerboseHandler(undefined as any);
  return { error, printed };
}

beforeEach(() => {
  log = [];
});

describe('a journey import whose custom node names an ESV that the tenant does not hold', () => {
  test('1: the refusal is the error of the import, and the other custom node is written', async () => {
    const { error } = await importWith(false);
    expect(codesOf(error)).toContain('ESV_PLACEHOLDER_UNRESOLVED');
    expect(creates()).toHaveLength(1);
    expect(touched(REFUSED)).toBe(false);
    expect(touched(CLEAN)).toBe(true);
  });

  test('2: with verbose output the refusal is still the error of the import, not a TypeError, and the other custom node is written', async () => {
    const { error, printed } = await importWith(true);
    expect(error).toBeDefined();
    expect(codesOf(error)).toContain('ESV_PLACEHOLDER_UNRESOLVED');
    expect(String(error?.getCombinedMessage?.() ?? error)).not.toMatch(
      /TypeError|Cannot read properties/
    );
    expect(creates()).toHaveLength(1);
    expect(touched(REFUSED)).toBe(false);
    expect(touched(CLEAN)).toBe(true);
    // the node that was written has its line, the one that was refused has none
    expect(printed.join('\n')).toContain(
      `${CLEAN} (node ${CLEAN.slice(0, 2)})`
    );
    expect(printed.join('\n')).not.toContain(`${REFUSED} (`);
  });
});
