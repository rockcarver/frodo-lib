/**
 * Unit tests for AI agents in a full configuration export: the export key `aiAgent`.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.aiAgentsExport
 *
 * AI agents have a module of their own, so the generic agent export leaves them out and a full export holds each of them once,
 * under the key `aiAgent` of its realm. The key is left out when the realm has none, when it does not list the agent type and
 * when it lists the type but answers HTTP 501 to its list (the AI agent feature is not enabled there), as the generic agent
 * export has always read the type. The AI agents are the objects of the list of Access Management, without identities and
 * privileges: nothing is requested from IDM for them.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake tenant that records every request. No recording, no tenant.
 */
import { jest } from '@jest/globals';

const empty = {
  result: [],
  resultCount: 0,
  pagedResultsCookie: null,
  totalPagedResults: 0,
  remainingPagedResults: 0,
};

type Request = { method: string; path: string; query: string };
const requests: Request[] = [];

/** the agent types that the realm lists */
let listedTypes: string[] = [];
/** the AI agents that the realm holds */
let aiAgentIds: string[] = [];
/** the status that the list of the AI agents answers: 200, or a failure */
let aiListStatus = 200;
/** what the list of the AI agents adds to its page: the marks of a page that says that it is cut, or nothing */
let aiPageMarks: Record<string, unknown> = {};

const typeObject = (type: string, id: string) => ({
  _id: id,
  _rev: '-1',
  _type: { _id: type, name: `${type} Agents`, collection: true },
  ...(type === 'AIAgent'
    ? { coreOAuth2ClientConfig: { status: 'Active' } }
    : {}),
});

function answer(method: string, url: string) {
  const queryAt = url.indexOf('?');
  const query = queryAt < 0 ? '' : url.slice(queryAt);
  const path = (queryAt < 0 ? url : url.slice(0, queryAt)).replace(
    /^https:\/\/[^/]+\/am/,
    ''
  );
  requests.push({ method, path, query });
  if (path === '/json/global-config/realms/') {
    const realms = [
      { _id: 'YWxwaGE', name: 'alpha', parentPath: '/', active: true },
    ];
    return { data: { ...empty, result: realms, resultCount: 1 } };
  }
  const agents = path.match(
    /^\/json\/realms\/root\/realms\/alpha\/realm-config\/agents(?:\/([^/]+))?$/
  );
  if (agents) {
    const [, type] = agents;
    if (method === 'POST' && !type && query.includes('_action=getAllTypes')) {
      return {
        data: {
          ...empty,
          result: listedTypes.map((_id) => ({
            _id,
            name: `${_id} Agents`,
            collection: true,
          })),
        },
      };
    }
    if (method === 'GET' && type && type !== 'groups') {
      if (type === 'AIAgent' && aiListStatus !== 200) {
        throw {
          response: {
            status: aiListStatus,
            data: { code: aiListStatus, message: 'refused' },
          },
        };
      }
      const ids = type === 'AIAgent' ? aiAgentIds : [`matrix-${type}`];
      return {
        data: {
          ...empty,
          result: ids.map((id) => typeObject(type, id)),
          resultCount: ids.length,
          ...(type === 'AIAgent' ? aiPageMarks : {}),
        },
      };
    }
  }
  return { data: { ...empty } };
}

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string) => answer('POST', url),
  put: async (url: string) => answer('PUT', url),
  patch: async (url: string) => answer('PATCH', url),
  delete: async (url: string) => answer('DELETE', url),
  request: async (config: { method?: string; url: string }) =>
    answer((config.method ?? 'GET').toUpperCase(), config.url),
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

const { default: State } = await import('../shared/State');
const { exportFullConfiguration } = await import('./ConfigOps');

let hostCounter = 0;

/** a full export of the realm alpha of a fresh tenant; the errors that the result callback was given are returned with it */
async function exportRealm(
  flags: Record<string, boolean> = {},
  deployment = 'classic'
): Promise<{
  realm: Record<string, any>;
  errors: string[];
  aiProgress: { total: number; message: string }[];
}> {
  hostCounter += 1;
  const state = State({});
  // a host of its own: the list of the agent types of a realm is kept for the process
  state.setHost(`https://tenant-ai-export-${hostCounter}.example.com/am`);
  state.setDeploymentType(deployment);
  state.setRealm('/alpha');
  state.setPrintHandler(() => undefined);
  // the bars that a full export opens, to see whether the AI agents have one: a realm without AI agents prints nothing
  const aiProgress: { total: number; message: string }[] = [];
  state.setCreateProgressHandler((_type, total, message) => {
    if (message?.includes('AI agents')) aiProgress.push({ total, message });
    return `indicator-${aiProgress.length}`;
  });
  state.setUpdateProgressHandler(() => undefined);
  state.setStopProgressHandler(() => undefined);
  const errors: string[] = [];
  const exported = await exportFullConfiguration({
    options: {
      useStringArrays: false,
      noDecode: false,
      coords: true,
      includeDefault: false,
      includeActiveValues: false,
      target: undefined as string,
      includeReadOnly: false,
      onlyRealm: false,
      onlyGlobal: false,
      onlyCustom: false,
      ...flags,
    } as never,
    resultCallback: (error) => {
      if (error) errors.push(error.message);
    },
    state,
  });
  return { realm: exported.realm['root-alpha'], errors, aiProgress };
}

const aiListRequests = () =>
  requests.filter(
    (r) => r.method === 'GET' && r.path.endsWith('/realm-config/agents/AIAgent')
  );

beforeEach(() => {
  requests.length = 0;
  listedTypes = ['WebAgent', 'AIAgent'];
  aiAgentIds = ['lending-agent', 'banking-assistant'];
  aiListStatus = 200;
  aiPageMarks = {};
});

describe('exportFullConfiguration: AI agents', () => {
  test('1: each AI agent is under the key aiAgent, sorted by id, and in no other section', async () => {
    const { realm, errors, aiProgress } = await exportRealm();

    expect(errors).toEqual([]);
    // one bar for the AI agents, as for the other agents
    expect(aiProgress).toEqual([
      { total: 2, message: 'Exporting alpha realm AI agents...' },
    ]);
    expect(Object.keys(realm.aiAgent)).toEqual([
      'banking-assistant',
      'lending-agent',
    ]);
    expect(realm.aiAgent['banking-assistant']).toMatchObject({
      _id: 'banking-assistant',
      _type: { _id: 'AIAgent' },
      coreOAuth2ClientConfig: { status: 'Active' },
    });
    // the other agents stay where they were, and the generic agent section holds no AI agent
    expect(Object.keys(realm.agent)).toEqual(['matrix-WebAgent']);
    for (const key of Object.keys(realm)) {
      if (key === 'aiAgent' || !realm[key] || typeof realm[key] !== 'object') {
        continue;
      }
      expect(Object.keys(realm[key])).not.toContain('banking-assistant');
      expect(Object.keys(realm[key])).not.toContain('lending-agent');
    }
  });

  test('2: the AI agents are listed once, and nothing is requested from IDM for them', async () => {
    await exportRealm();

    expect(aiListRequests()).toHaveLength(1);
    expect(requests.filter((r) => r.path.includes('/openidm/'))).toEqual([]);
    // the list is the only request that names the type
    expect(
      requests.filter((r) => r.path.includes('AIAgent')).map((r) => r.method)
    ).toEqual(['GET']);
  });

  test('2b: on Cloud, where an AI agent has an identity, the export still asks IDM nothing about the AI agents', async () => {
    const { realm } = await exportRealm({}, 'cloud');

    expect(Object.keys(realm.aiAgent)).toEqual([
      'banking-assistant',
      'lending-agent',
    ]);
    expect(aiListRequests()).toHaveLength(1);
    // the identities and their privileges are the managed objects `<realm>_aiagent` and `<realm>_aiagentprivilege`
    expect(requests.filter((r) => r.path.includes('aiagent'))).toEqual([]);
  });

  test('3: a realm without AI agents has no key', async () => {
    aiAgentIds = [];
    const { realm, errors, aiProgress } = await exportRealm();

    expect(errors).toEqual([]);
    expect('aiAgent' in realm).toBe(false);
    expect(aiProgress).toEqual([]);
    expect(Object.keys(realm.agent)).toEqual(['matrix-WebAgent']);
  });

  test('4: a realm that does not list the agent type has no key, and nothing is requested for the type', async () => {
    listedTypes = ['WebAgent'];
    const { realm, errors } = await exportRealm();

    expect(errors).toEqual([]);
    expect('aiAgent' in realm).toBe(false);
    expect(requests.filter((r) => r.path.includes('AIAgent'))).toEqual([]);
  });

  test('5: a realm that lists the type and answers 501 to its list (the feature is not enabled) has no key and no error', async () => {
    aiListStatus = 501;
    const { realm, errors } = await exportRealm();

    expect(errors).toEqual([]);
    expect('aiAgent' in realm).toBe(false);
    expect(aiListRequests()).toHaveLength(1);
    // the other agents are still exported
    expect(Object.keys(realm.agent)).toEqual(['matrix-WebAgent']);
  });

  test('6: any other failure of the list is an error of the callback, and the rest of the realm is still exported', async () => {
    aiListStatus = 500;
    const { realm, errors } = await exportRealm();

    expect(errors.some((message) => message.includes('AI Agents'))).toBe(true);
    expect('aiAgent' in realm).toBe(false);
    expect(Object.keys(realm.agent)).toEqual(['matrix-WebAgent']);
  });

  // a read never returns the first page of a list that says it is cut (core 0024): the full export that held the AI agents in its
  // agent section failed that section for such a page, and it fails the section of the AI agents now
  test.each([
    ['a paged results cookie', { pagedResultsCookie: 'abc' }],
    ['results remaining', { remainingPagedResults: 5 }],
    [
      'a cookie and results remaining',
      { pagedResultsCookie: 'abc', remainingPagedResults: 5 },
    ],
  ])(
    '6b: a page of the AI agents that says it is cut (%s) is an error of the callback, not the first page',
    async (_name, marks) => {
      aiPageMarks = marks;
      const { realm, errors } = await exportRealm();

      expect(errors.some((message) => message.includes('AI Agents'))).toBe(
        true
      );
      expect('aiAgent' in realm).toBe(false);
      // the rest of the realm is still exported, and no AI agent is written anywhere
      expect(Object.keys(realm.agent)).toEqual(['matrix-WebAgent']);
    }
  );

  test('6c: a page that does not say it is cut is believed, also with an empty cookie and nothing remaining', async () => {
    aiPageMarks = { pagedResultsCookie: null, remainingPagedResults: 0 };
    const { realm, errors } = await exportRealm();

    expect(errors).toEqual([]);
    expect(Object.keys(realm.aiAgent)).toEqual([
      'banking-assistant',
      'lending-agent',
    ]);
  });

  test('7: dynamic configuration that is not wanted asks for no AI agent', async () => {
    const { realm } = await exportRealm({
      includeStatic: true,
      includeDynamic: false,
    });

    expect('aiAgent' in realm).toBe(false);
    expect(aiListRequests()).toEqual([]);
  });
});
