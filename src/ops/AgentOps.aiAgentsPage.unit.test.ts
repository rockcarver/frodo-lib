/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.aiAgentsPage
 *
 * The list of the AI agents is read in one page. A read never returns the first page of a longer list, so an answer that says it
 * is cut (a paged results cookie, or more results remaining) and an answer that is not a page are errors, and the functions that
 * build on the read (the export, the delete of all AI agents) do nothing on such an answer: a delete of all AI agents that read
 * the first page only would leave the rest behind and say that it deleted everything. A page without those marks is believed,
 * and so is an empty one.
 *
 * Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that records every request, and
 * the real api and ops layers run through the `frodo` facade of a classic deployment (no identity requests to IDM).
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** the ids that the realm holds */
let held: string[] = [];
/** what the list adds to its page, or replaces it with */
let marks: Record<string, unknown> = {};
let answerOverride: unknown;

const pageOf = () => ({
  result: held.map((_id) => ({ _id, _type: { _id: 'AIAgent' } })),
  resultCount: held.length,
  pagedResultsCookie: null,
  totalPagedResults: held.length,
  remainingPagedResults: 0,
  ...marks,
});

function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      calls.push({ method, url });
      if (method === 'GET' && url.includes('/realm-config/agents/AIAgent?')) {
        return {
          data: answerOverride !== undefined ? answerOverride : pageOf(),
        };
      }
      return { data: { _id: 'answer' } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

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

type Failure = InstanceType<typeof FrodoError>;

const frodo = FrodoLib({
  host: 'https://openam-matrix.example.com/am',
  deploymentType: 'classic',
  realm: 'alpha',
});

/** the messages of the error that a call throws and of every error nested in it */
function messages(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const nested = ((error as Failure).originalErrors ?? []).flatMap(messages);
  return [error.message, ...nested];
}

async function failureOf(call: Promise<unknown>): Promise<Failure> {
  try {
    await call;
  } catch (error) {
    return error as Failure;
  }
  throw new Error('the call was expected to fail');
}

const requestsOtherThanTheList = () =>
  calls.filter((c) => !c.url.includes('/realm-config/agents/AIAgent?'));

beforeEach(() => {
  calls.length = 0;
  held = ['lending-agent', 'banking-assistant'];
  marks = {};
  answerOverride = undefined;
});

const CUT: [string, Record<string, unknown>][] = [
  ['a paged results cookie', { pagedResultsCookie: 'abc' }],
  ['results remaining', { remainingPagedResults: 5 }],
  [
    'a cookie and results remaining',
    { pagedResultsCookie: 'abc', remainingPagedResults: 5 },
  ],
];

describe('the list of the AI agents, whole', () => {
  it('readAIAgents answers the agents of the page', async () => {
    const agents = await frodo.agent.readAIAgents(false);
    expect(agents.map((a) => a._id)).toEqual([
      'lending-agent',
      'banking-assistant',
    ]);
  });

  it('believes an empty page, with an empty cookie and nothing remaining', async () => {
    held = [];
    marks = { pagedResultsCookie: null, remainingPagedResults: 0 };
    expect(await frodo.agent.readAIAgents(false)).toEqual([]);
  });

  it('exportAIAgents exports the agents of the page', async () => {
    const exported = await frodo.agent.exportAIAgents(false);
    expect(Object.keys(exported.agent)).toEqual([
      'lending-agent',
      'banking-assistant',
    ]);
  });

  it('deleteAIAgents deletes each agent of the page', async () => {
    await frodo.agent.deleteAIAgents();
    expect(
      calls
        .filter((c) => c.method === 'DELETE')
        .map((c) => c.url.split('/').pop())
    ).toEqual(['lending-agent', 'banking-assistant']);
  });
});

describe.each(CUT)('a list of the AI agents with %s', (_name, pageMarks) => {
  beforeEach(() => {
    marks = pageMarks;
  });

  it('readAIAgents is an error that says the page was cut, and returns no agent', async () => {
    const error = await failureOf(frodo.agent.readAIAgents(false));
    expect(error.message).toBe('Error reading alpha realm AI agents');
    expect(messages(error).join('\n')).toContain(
      'page of AI agents that was cut'
    );
  });

  it('exportAIAgents is an error, and exports no agent', async () => {
    const error = await failureOf(frodo.agent.exportAIAgents(false));
    expect(messages(error).join('\n')).toContain(
      'page of AI agents that was cut'
    );
  });

  it('deleteAIAgents is an error and deletes nothing, instead of deleting the first page only', async () => {
    const error = await failureOf(frodo.agent.deleteAIAgents());
    expect(messages(error).join('\n')).toContain(
      'page of AI agents that was cut'
    );
    expect(requestsOtherThanTheList()).toEqual([]);
  });
});

describe('an answer to the list of the AI agents that is not a page', () => {
  it.each([
    ['an empty object', {}],
    ['a text', 'Sign in'],
    ['a result that is not a list', { result: 'none' }],
  ])('readAIAgents is an error for %s', async (_name, answer) => {
    answerOverride = answer;
    const error = await failureOf(frodo.agent.readAIAgents(false));
    expect(error.message).toBe('Error reading alpha realm AI agents');
    expect(messages(error).join('\n')).toContain('is not a page of AI agents');
  });
});
