/**
 * Unit tests for AI agents in a full configuration import: the export key `aiAgent` and the section `agent` of an export made
 * before the key existed.
 *
 * Run with:
 *
 *        npm run test:only ConfigOps.aiAgents
 *
 * A full import writes every AI agent once, through the AI agent code (`importAIAgents`), after the journeys and the scripts that
 * an agent can name, whichever section of the file holds it: the key `aiAgent` of an export of this version, or the section
 * `agent` of an export made before the AI agents had a key of their own (the import routes it by `_type`). An id that both
 * sections hold is written once, from `aiAgent`. The step makes no entry in the progress bar of the realm.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake tenant that records every request. A classic deployment keeps it small: an AI
 * agent has no identity there. No recording, no tenant.
 */
import { jest } from '@jest/globals';

type Request = { method: string; path: string; query: string; body?: any };
const requests: Request[] = [];
/** ids of AI agents whose PUT fails with 400 */
let failingAgents: string[] = [];

function answer(method: string, url: string, body?: any) {
  const queryAt = url.indexOf('?');
  const query = queryAt < 0 ? '' : url.slice(queryAt);
  const path = (queryAt < 0 ? url : url.slice(0, queryAt)).replace(
    /^https:\/\/[^/]+\/am/,
    ''
  );
  requests.push({ method, path, query, body });
  const agent = path.match(
    /^\/json\/realms\/root\/realms\/alpha\/realm-config\/agents\/AIAgent\/([^/]+)$/
  );
  if (agent && method === 'PUT') {
    if (failingAgents.includes(agent[1])) {
      throw {
        response: {
          status: 400,
          data: { code: 400, message: 'Data validation failed' },
        },
      };
    }
    return { status: 200, data: body };
  }
  if (agent && method === 'GET') {
    // the agent does not exist yet
    throw { response: { status: 404, data: { code: 404 } } };
  }
  return {
    data:
      method === 'PUT'
        ? (body ?? {})
        : {
            result: [],
            resultCount: 0,
            pagedResultsCookie: null,
            totalPagedResults: 0,
            remainingPagedResults: 0,
          },
  };
}

const generate = () => ({
  get: async (url: string) => answer('GET', url),
  post: async (url: string, body?: any) => answer('POST', url, body),
  put: async (url: string, body?: any) => answer('PUT', url, body),
  patch: async (url: string, body?: any) => answer('PATCH', url, body),
  delete: async (url: string) => answer('DELETE', url),
  request: async (config: { method?: string; url: string; data?: any }) =>
    answer((config.method ?? 'GET').toUpperCase(), config.url, config.data),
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
const { importFullConfiguration } = await import('./ConfigOps');

let hostCounter = 0;
function newState() {
  hostCounter += 1;
  const state = State({});
  state.setHost(`https://tenant-ai-${hostCounter}.example.com/am`);
  state.setDeploymentType('classic');
  state.setRealm('/bravo');
  const updates: { id: string; message: string }[] = [];
  const created: { id: string; total: number; message?: string }[] = [];
  state.setPrintHandler(() => undefined);
  state.setCreateProgressHandler((_type, total, message) => {
    const id = `indicator-${created.length + 1}`;
    created.push({ id, total, message });
    return id;
  });
  state.setUpdateProgressHandler((id, message) => {
    updates.push({ id, message });
  });
  state.setStopProgressHandler(() => undefined);
  return { state, updates, created };
}

const importOptions = {
  reUuidJourneys: false,
  reUuidScripts: false,
  reUuidCustomNodes: false,
  cleanServices: false,
  includeDefault: false,
  includeActiveValues: true,
  source: '',
  onlyCustom: false,
};

const ALPHA = '/json/realms/root/realms/alpha/realm-config';
const aiAgent = (id: string, more: Record<string, unknown> = {}) => ({
  _id: id,
  _rev: '-1001',
  _type: { _id: 'AIAgent', name: 'AI Agent', collection: true },
  coreOAuth2ClientConfig: { status: 'Active' },
  ...more,
});
const webAgent = (id: string) => ({
  _id: id,
  _rev: '-99',
  _type: { _id: 'WebAgent', name: 'Web Agents', collection: true },
});

const aiAgentPuts = () =>
  requests.filter(
    (r) => r.method === 'PUT' && r.path.includes('/agents/AIAgent/')
  );

async function runImport(
  realmData: Record<string, unknown>,
  { flags = {}, withCallback = true } = {}
) {
  const errors: string[] = [];
  const { state, updates, created } = newState();
  await importFullConfiguration({
    importData: {
      meta: {},
      global: {},
      realm: { 'root-alpha': realmData },
    } as never,
    options: { ...importOptions, ...flags } as never,
    // a call without a callback is what a caller that passes none does: the type asks for one, the step does not need it
    resultCallback: (withCallback
      ? (error) => {
          if (error) errors.push(error.message);
        }
      : undefined) as never,
    state,
  });
  return { errors, updates, created };
}

beforeEach(() => {
  requests.length = 0;
  failingAgents = [];
});

describe('importFullConfiguration: AI agents', () => {
  test('1: a file with the aiAgent key: one PUT for each AI agent, through the AI agent code, without the member that is not the tenant’s', async () => {
    const { errors } = await runImport({
      aiAgent: {
        'banking-assistant': aiAgent('banking-assistant', {
          _aiAgentIdentity: { _id: 'identity', _privileges: [] },
        }),
        'lending-agent': aiAgent('lending-agent'),
      },
    });

    expect(errors).toEqual([]);
    expect(
      aiAgentPuts()
        .map((r) => r.path)
        .sort()
    ).toEqual([
      `${ALPHA}/agents/AIAgent/banking-assistant`,
      `${ALPHA}/agents/AIAgent/lending-agent`,
    ]);
    // a classic deployment has no identity: the object of Access Management is what is written, without `_aiAgentIdentity`
    for (const put of aiAgentPuts()) {
      expect(put.body).not.toHaveProperty('_aiAgentIdentity');
      expect(put.body).not.toHaveProperty('_rev');
    }
  });

  test('2: an export made before the key existed holds an AI agent only under agent: it is written once, through the AI agent import, the other agents through the agent import', async () => {
    const { errors } = await runImport({
      agent: {
        'banking-assistant': aiAgent('banking-assistant'),
        'matrix-web': webAgent('matrix-web'),
      },
    });

    expect(errors).toEqual([]);
    expect(aiAgentPuts()).toHaveLength(1);
    expect(aiAgentPuts()[0].path).toBe(
      `${ALPHA}/agents/AIAgent/banking-assistant`
    );
    // the AI agent import looks for the agent before it writes it, the generic agent import writes without looking: the read
    // of the agent that precedes its one write is what shows which of the two wrote it
    const forAiAgent = requests.filter(
      (r) => r.path === `${ALPHA}/agents/AIAgent/banking-assistant`
    );
    expect(forAiAgent.map((r) => r.method)).toEqual(['GET', 'PUT']);
    const forWebAgent = requests.filter(
      (r) => r.path === `${ALPHA}/agents/WebAgent/matrix-web`
    );
    expect(forWebAgent.map((r) => r.method)).toEqual(['PUT']);
  });

  test('3: a file that holds the same AI agent in both places writes it once, from aiAgent; another id of either section is written too', async () => {
    const { errors } = await runImport({
      agent: {
        'banking-assistant': aiAgent('banking-assistant', {
          coreOAuth2ClientConfig: { status: 'Inactive' },
        }),
        'old-agent': aiAgent('old-agent'),
      },
      aiAgent: {
        'banking-assistant': aiAgent('banking-assistant'),
        'lending-agent': aiAgent('lending-agent'),
      },
    });

    expect(errors).toEqual([]);
    expect(
      aiAgentPuts()
        .map((r) => r.path)
        .sort()
    ).toEqual([
      `${ALPHA}/agents/AIAgent/banking-assistant`,
      `${ALPHA}/agents/AIAgent/lending-agent`,
      `${ALPHA}/agents/AIAgent/old-agent`,
    ]);
    expect(
      aiAgentPuts().find((r) => r.path.endsWith('banking-assistant')).body
        .coreOAuth2ClientConfig
    ).toEqual({ status: 'Active' });
  });

  test('4: a file that holds under agent an object that is not an AI agent, with an id of the key, does not hide the AI agent of the key', async () => {
    await runImport({
      agent: { 'banking-assistant': webAgent('banking-assistant') },
      aiAgent: { 'banking-assistant': aiAgent('banking-assistant') },
    });

    expect(aiAgentPuts()).toHaveLength(1);
  });

  test.each([
    ['dynamic is off', { includeStatic: true, includeDynamic: false }],
    ['both are off', { includeStatic: false, includeDynamic: false }],
  ])('5: nothing is written for the key when %s', async (_name, flags) => {
    await runImport({ aiAgent: { a: aiAgent('a') } }, { flags });

    expect(aiAgentPuts()).toEqual([]);
  });

  test('6: a file without the key asks for nothing about AI agents', async () => {
    const { errors } = await runImport({
      agent: { 'matrix-web': webAgent('matrix-web') },
    });

    expect(errors).toEqual([]);
    expect(requests.filter((r) => r.path.includes('AIAgent'))).toEqual([]);
  });

  test('7: an AI agent that cannot be written is an error of the callback, and the others are written; without a callback it is thrown', async () => {
    failingAgents = ['bad'];
    const { errors } = await runImport({
      aiAgent: { bad: aiAgent('bad'), good: aiAgent('good') },
    });

    expect(errors.some((message) => message.includes('agent bad'))).toBe(true);
    expect(errors.some((message) => message.includes('agent good'))).toBe(
      false
    );
    expect(aiAgentPuts().map((r) => r.path.split('/').pop())).toEqual([
      'bad',
      'good',
    ]);

    // without a callback the failure is thrown, as for every other step of the import
    failingAgents = ['bad'];
    await expect(
      runImport({ aiAgent: { bad: aiAgent('bad') } }, { withCallback: false })
    ).rejects.toThrow('Error Importing AI Agents');
  });

  test('8: the file is not changed, and importing it twice sends the same requests', async () => {
    const realmData = { aiAgent: { a: aiAgent('a') } };
    const before = JSON.parse(JSON.stringify(realmData));

    await runImport(realmData);
    const first = JSON.parse(JSON.stringify(aiAgentPuts()));
    requests.length = 0;
    await runImport(realmData);

    expect(realmData).toEqual(before);
    expect(aiAgentPuts()).toEqual(first);
  });

  test('9: the step makes no entry in the progress bar of the realm: it still ends with the CIMD profiles and has the same number of steps as updates', async () => {
    const { updates, created } = await runImport({
      aiAgent: { a: aiAgent('a') },
    });

    // the bar of the realm is the one whose message names the realm: its total is what the code reports, never a number that
    // another step of the full import (the global bar has its own, and it grows when a type is added) would change
    const bar = created.find((c) =>
      c.message?.startsWith('Importing everything for root-alpha realm')
    );
    expect(bar).toBeDefined();
    const steps = updates
      .filter((u) => u.id === bar.id)
      .map((u) =>
        u.message.replace(/^(Importing|Skipping) /, '').replace(/\.\.\.$/, '')
      );
    expect(steps).toHaveLength(bar.total);
    expect(steps[steps.length - 1]).toBe('CIMD Profiles');
    expect(steps.some((step) => step.includes('AI'))).toBe(false);
  });
});
