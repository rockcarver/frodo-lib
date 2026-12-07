/**
 * Unit tests for how the generic agent api hands the agent type `AIAgent` to the api module of the AI agents.
 *
 * Run with:
 *
 *        npm run test:only src/api/AgentApi.aiAgentModule
 *
 * The URL and the resource version of the AI agent type live in `AIAgentApi.ts`, which the guard test of the full export
 * (`ConfigOps.ownModules.unit.test.ts`) reads. The generic functions of `AgentApi.ts` send the realm-level requests of the type
 * through it and nothing else through it. `AgentApi.aiAgent.unit.test.ts` shows that the requests are the same as before.
 */
import { jest } from '@jest/globals';

const moduleCalls: string[] = [];
const sentinel = (name: string) =>
  jest.fn(async (..._args: unknown[]) => {
    moduleCalls.push(name);
    return { from: name };
  });

jest.unstable_mockModule('./AIAgentApi', () => ({
  deleteAIAgent: sentinel('deleteAIAgent'),
  findAIAgentById: sentinel('findAIAgentById'),
  getAIAgent: sentinel('getAIAgent'),
  getAIAgents: sentinel('getAIAgents'),
  putAIAgent: sentinel('putAIAgent'),
}));

const requests: string[] = [];
function generate() {
  const record =
    (method: string) =>
    async (url: string, ..._rest: unknown[]) => {
      requests.push(`${method} ${url}`);
      return { status: 200, data: { result: [] } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    delete: record('DELETE'),
  };
}
jest.unstable_mockModule('./BaseApi', () => ({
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

const {
  deleteAgentByTypeAndId,
  findAgentByTypeAndId,
  getAgentByTypeAndId,
  getAgentsByType,
  putAgentByTypeAndId,
} = await import('./AgentApi');
const { default: State } = await import('../shared/State');

function newState() {
  const state = State({});
  state.setHost('https://openam-matrix.example.com/am');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  return state;
}

beforeEach(() => {
  moduleCalls.length = 0;
  requests.length = 0;
});

describe('the generic agent api and the api module of the AI agents', () => {
  test('the five realm-level requests of the type AIAgent go through the module, each to its own function, and send nothing themselves', async () => {
    const state = newState();
    const answers = [
      await getAgentsByType({ agentType: 'AIAgent', state }),
      await findAgentByTypeAndId({
        agentType: 'AIAgent',
        agentId: 'banking-assistant',
        state,
      }),
      await getAgentByTypeAndId({
        agentType: 'AIAgent',
        agentId: 'banking-assistant',
        globalConfig: false,
        state,
      }),
      await putAgentByTypeAndId({
        agentType: 'AIAgent',
        agentId: 'banking-assistant',
        agentData: { _id: 'banking-assistant' } as any,
        globalConfig: false,
        state,
      }),
      await deleteAgentByTypeAndId({
        agentType: 'AIAgent',
        agentId: 'banking-assistant',
        state,
      }),
    ];

    expect(moduleCalls).toEqual([
      'getAIAgents',
      'findAIAgentById',
      'getAIAgent',
      'putAIAgent',
      'deleteAIAgent',
    ]);
    // what the module answers is what the generic function answers
    expect(answers).toEqual(moduleCalls.map((from) => ({ from })));
    expect(requests).toEqual([]);
  });

  test('another agent type does not go through the module', async () => {
    const state = newState();
    await getAgentsByType({ agentType: 'WebAgent', state });
    await findAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId: 'matrix-web',
      state,
    });
    await getAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId: 'matrix-web',
      globalConfig: false,
      state,
    });
    await putAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId: 'matrix-web',
      agentData: { _id: 'matrix-web' } as any,
      globalConfig: false,
      state,
    });
    await deleteAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId: 'matrix-web',
      state,
    });

    expect(moduleCalls).toEqual([]);
    expect(requests).toHaveLength(5);
  });

  test('a read or a write of the type in the global configuration does not go through the module, which knows the realm only', async () => {
    const state = newState();
    await getAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: 'banking-assistant',
      globalConfig: true,
      state,
    });
    await putAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: 'banking-assistant',
      agentData: { _id: 'banking-assistant' } as any,
      globalConfig: true,
      state,
    });

    expect(moduleCalls).toEqual([]);
    expect(requests).toHaveLength(2);
    expect(
      requests.every((request) => request.includes('/global-config/'))
    ).toBe(true);
  });
});
