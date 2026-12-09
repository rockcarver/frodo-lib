/**
 * Unit tests for how the generic agent api sets up the requests for the agent type `AIAgent`.
 *
 * Run with:
 *
 *        npm run test:only src/api/AgentApi.aiAgent
 *
 * The AI agent type is handled by the api module `AIAgentApi.ts`, and the generic `AgentApi.ts` hands it the requests of that
 * type. What a caller of the generic functions can see must stay as it was: the URL, the resource version (`2.0` for this type,
 * `1.0` for every other agent type), the scopes and what is sent. The HTTP layer (`BaseApi`) is replaced by a fake that
 * records how each request was set up. Nothing here needs a tenant or a recording.
 */
import { jest } from '@jest/globals';

type Call = {
  method: string;
  url: string;
  body?: unknown;
  resource: { apiVersion?: string };
  requiredScopes: string[];
  requestOverride: Record<string, unknown>;
  withCredentials?: boolean;
};

const calls: Call[] = [];

function generate(options: {
  resource: { apiVersion?: string };
  requiredScopes: string[];
  requestOverride?: Record<string, unknown>;
}) {
  const record =
    (method: string) =>
    async (url: string, ...rest: any[]) => {
      // for get and delete the second argument is the request config, for put and post the body comes first
      const hasBody = method === 'PUT' || method === 'POST';
      const config = hasBody ? rest[1] : rest[0];
      calls.push({
        method,
        url,
        body: hasBody ? rest[0] : undefined,
        resource: options.resource,
        requiredScopes: options.requiredScopes,
        requestOverride: options.requestOverride ?? {},
        withCredentials: config?.withCredentials,
      });
      return { status: 200, data: { result: [], _id: 'answer' } };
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
const { default: Constants } = await import('../shared/Constants');

const HOST = 'https://openam-matrix.example.com/am';
const ALPHA = `${HOST}/json/realms/root/realms/alpha/realm-config/agents`;
const VERSION_AI = 'protocol=2.1,resource=2.0';
const VERSION_OTHER = 'protocol=2.1,resource=1.0';

function newState() {
  const state = State({});
  state.setHost(HOST);
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  return state;
}

const lastCall = () => calls[calls.length - 1];

beforeEach(() => {
  calls.length = 0;
});

describe('the generic agent api, for the agent type AIAgent', () => {
  test('getAgentsByType lists the type with the resource version of AI agents', async () => {
    await getAgentsByType({ agentType: 'AIAgent', state: newState() });

    expect(calls).toHaveLength(1);
    expect(lastCall()).toMatchObject({
      method: 'GET',
      url: `${ALPHA}/AIAgent?_queryFilter=true`,
      resource: { apiVersion: VERSION_AI },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      requestOverride: {},
      withCredentials: true,
    });
  });

  test('findAgentByTypeAndId queries the type by id, with the id escaped for the filter and encoded for the URL', async () => {
    await findAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: "matrix's agent",
      state: newState(),
    });

    expect(calls).toHaveLength(1);
    expect(lastCall()).toMatchObject({
      method: 'GET',
      url: `${ALPHA}/AIAgent?_queryFilter=_id+eq+'matrix%5C's%20agent'`,
      resource: { apiVersion: VERSION_AI },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
  });

  test('getAgentByTypeAndId reads one agent of the type of the realm', async () => {
    await getAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: 'banking-assistant',
      globalConfig: false,
      state: newState(),
    });

    expect(calls).toHaveLength(1);
    expect(lastCall()).toMatchObject({
      method: 'GET',
      url: `${ALPHA}/AIAgent/banking-assistant`,
      resource: { apiVersion: VERSION_AI },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
  });

  test('putAgentByTypeAndId writes one agent without the members that the server refuses, and answers what the server answered', async () => {
    const answer = await putAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: 'banking-assistant',
      agentData: {
        _id: 'banking-assistant',
        _rev: '-1001',
        _provider: 'x',
        coreOAuth2ClientConfig: {
          status: 'Active',
          userpassword: 'x',
          'userpassword-encrypted': true,
        },
      } as any,
      globalConfig: false,
      state: newState(),
    });

    expect(calls).toHaveLength(1);
    expect(lastCall()).toMatchObject({
      method: 'PUT',
      url: `${ALPHA}/AIAgent/banking-assistant`,
      resource: { apiVersion: VERSION_AI },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
    expect(lastCall().body).toEqual({
      _id: 'banking-assistant',
      coreOAuth2ClientConfig: { status: 'Active', userpassword: 'x' },
    });
    expect(answer).toEqual({ result: [], _id: 'answer' });
  });

  test('deleteAgentByTypeAndId deletes one agent of the type', async () => {
    await deleteAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId: 'banking-assistant',
      state: newState(),
    });

    expect(calls).toHaveLength(1);
    expect(lastCall()).toMatchObject({
      method: 'DELETE',
      url: `${ALPHA}/AIAgent/banking-assistant`,
      resource: { apiVersion: VERSION_AI },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
  });
});

describe('the generic agent api, for another agent type', () => {
  test('the resource version of the other types is 1.0 in every request', async () => {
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

    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['GET', `${ALPHA}/WebAgent?_queryFilter=true`],
      ['GET', `${ALPHA}/WebAgent?_queryFilter=_id+eq+'matrix-web'`],
      ['GET', `${ALPHA}/WebAgent/matrix-web`],
      ['PUT', `${ALPHA}/WebAgent/matrix-web`],
      ['DELETE', `${ALPHA}/WebAgent/matrix-web`],
    ]);
    expect(calls.map((c) => c.resource.apiVersion)).toEqual(
      Array(5).fill(VERSION_OTHER)
    );
  });
});
