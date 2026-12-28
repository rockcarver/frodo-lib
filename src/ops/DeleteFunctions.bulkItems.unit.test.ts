/**
 * Unit tests for the ids that a `delete*` function takes from a list that the tenant gave, or finds by a name that the caller gave.
 *
 * Run with:
 *
 *        npm run test:only src/ops/DeleteFunctions.bulkItems
 *
 * A listed id that leaves the route of its request (here a `..`) is refused before a request is sent for it, and the function
 * treats it as it treats an item whose delete fails with HTTP 500: the other items are tried or not exactly as they are for that
 * failure (some functions go on and collect the failures, some call a result callback, some stop at the first failure), and the
 * result has the same shape. Every scenario here runs the function twice against the same fake tenant: once with a list whose
 * second item is a refused id, once with a list whose second item is a good name whose requests fail with HTTP 500, and compares
 * what was deleted, whether the call was rejected, and how many failures it reports. Which layer refuses the id is not the business
 * of this file (the request path guard refuses the request that carries it, and a check of the type of the item may refuse it
 * before). Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that records every
 * request and refuses the path of a request as the instances of the library do (it calls `assertRequestPath` first), and the real
 * api and ops layers run through the `frodo` facade.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import { BULK_ITEM_METHODS } from '../test/deleteFunctionsCoverage';

type Call = { method: string; url: string };
type Answer = { data: unknown } | undefined;

const calls: Call[] = [];
/** what the fake answers; a request that nothing answers gets the default answer of its method */
let script: ((call: Call) => Answer) | undefined;
/** a request that this says so fails with HTTP 500 */
let failing: ((call: Call) => boolean) | undefined;

function serverError(call: Call): AxiosError {
  return new AxiosError(
    'Request failed with status code 500',
    'ERR_BAD_RESPONSE',
    { url: call.url, method: call.method.toLowerCase() } as never,
    undefined,
    {
      status: 500,
      statusText: 'Internal Server Error',
      data: { code: 500, message: 'Internal Server Error' },
      headers: {},
      config: {} as never,
    }
  );
}

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      // a request whose path leaves its route is refused and recorded nowhere, as the instance of the library does
      assertRequestPath(url);
      const call = { method, url };
      calls.push(call);
      if (failing?.(call)) throw serverError(call);
      const scripted = script?.(call);
      if (scripted) return scripted;
      switch (method) {
        case 'POST':
          return { data: { result: [], resultCount: 0, totalCount: 0 } };
        case 'DELETE':
          return { data: { _id: 'deleted' } };
        case 'PUT':
          return { data: body };
        default:
          return { data: { result: [], resultCount: 0, totalCount: 0 } };
      }
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

// the one function that every instance of the library calls before a request: the fake calls it too
const { assertRequestPath } = await import('../api/RequestPathRefusal');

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

type Frodo = ReturnType<typeof FrodoLib>;
type Failure = InstanceType<typeof FrodoError>;

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha`;
const ENV = 'https://openam-matrix.example.com/environment';
const IDM = 'https://openam-matrix.example.com/openidm';
const IGA = 'https://openam-matrix.example.com/iga';

/** a Cloud deployment, the realm alpha */
const cloud = FrodoLib({ host: HOST, deploymentType: 'cloud', realm: 'alpha' });
/** a deployment that has secret stores to delete */
const classic = FrodoLib({
  host: HOST,
  deploymentType: 'classic',
  realm: 'alpha',
});

/** a deployment whose agent type list no other scenario has asked for, so none of their answers is cached for it */
const forgeops = FrodoLib({
  host: HOST,
  deploymentType: 'forgeops',
  realm: 'alpha',
});

/** a text that no refusal may hold; the refused id is built around it */
const MARK = 'zz-marker';
const GOOD_FIRST = 'good-one';
const GOOD_LAST = 'good-three';
const BAD = 'bad-two';
/** what a refused id looks like: it leaves the route of the request, and the marker makes it one that a request can be searched for */
const HOSTILE = `../${MARK}`;

/**
 * What a refusal looks like: the fixed sentence of the check that refused it, which says what an id has to be and never holds it
 * (`The managed object type is not one name`), or the fixed sentence of the request path guard (`The request was not sent: ...`).
 */
const REFUSAL =
  /^(The [A-Za-z0-9 ]+ (is not|does not start with) |The request was not sent: )/;

type Route = [
  method: string,
  test: string | RegExp,
  data: unknown | ((call: Call) => unknown),
];
/** A fake tenant: the first route whose method and URL match answers. */
function tenant(routes: Route[]): (call: Call) => Answer {
  return (call) => {
    for (const [method, test, data] of routes) {
      const matches =
        typeof test === 'string' ? call.url === test : test.test(call.url);
      if (method === call.method && matches) {
        return { data: typeof data === 'function' ? data(call) : data };
      }
    }
    return undefined;
  };
}

/** What a scenario sees of one run. */
type Run = {
  calls: Call[];
  deletes: string[];
  rejected: boolean;
  error?: Failure;
  /** the errors that a result callback was given */
  callbackErrors: Failure[];
  value: unknown;
};

type Scenario = {
  /** the path of the function on the facade, as the walk lists it */
  method: string;
  /** one list of three items (a good one, the one that is refused or fails, a good one), or one item */
  items: 1 | 3;
  /** what the tenant answers for these ids (the ids are the ones that the function lists or finds) */
  tenant: (ids: string[]) => (call: Call) => Answer;
  /** the call; `onError` is the result callback, for the functions that take one */
  run: (
    frodo: Frodo,
    ids: string[],
    onError: (error?: Failure) => void
  ) => Promise<unknown>;
  /** a scenario of a function that has a row in the walk for the ids that the caller gives: it is not counted in the list of the functions that this file covers */
  extra?: boolean;
  /** the id that the caller gives goes into a query that a read sends (it does not go into a path): such a request may hold it */
  markInReads?: boolean;
  /** which request fails for the item that fails: default is the delete that names it */
  fails?: (call: Call) => boolean;
  /** how to count the failures that the call reports: default is the nested errors of the rejection and the callback errors */
  failures?: (run: Run) => number;
};

async function execute(
  scenario: Scenario,
  ids: string[],
  fail: boolean
): Promise<Run> {
  calls.length = 0;
  const callbackErrors: Failure[] = [];
  script = scenario.tenant(ids);
  failing = fail
    ? (scenario.fails ??
      ((call) => call.method === 'DELETE' && call.url.includes(BAD)))
    : undefined;
  let value: unknown;
  let error: Failure | undefined;
  let rejected = false;
  try {
    value = await scenario.run(
      scenario.method.startsWith('secretStore') ? classic : cloud,
      ids,
      (e) => {
        if (e) callbackErrors.push(e as Failure);
      }
    );
  } catch (e) {
    rejected = true;
    error = e as Failure;
  }
  failing = undefined;
  return {
    calls: [...calls],
    deletes: calls.filter((c) => c.method === 'DELETE').map((c) => c.url),
    rejected,
    error,
    callbackErrors,
    value,
  };
}

/** the errors of a failure and the ones nested in it */
function chain(error: unknown): Failure[] {
  if (!(error instanceof Error)) return [];
  const nested = ((error as Failure).originalErrors ?? []).flatMap(chain);
  return [error as Failure, ...nested];
}

/** a refusal anywhere in what the run reported, and none of them holds the id */
function refusals(run: Run): Failure[] {
  return [run.error, ...run.callbackErrors, ...statusErrors(run.value)]
    .flatMap(chain)
    .filter(
      (e) => REFUSAL.test(e.message) || e.code === 'REQUEST_PATH_REFUSED'
    );
}

/** the errors in the statuses of a result that reports its failures as data (`deleteJourneys`) */
function statusErrors(value: unknown): Failure[] {
  if (!value || typeof value !== 'object') return [];
  const found: Failure[] = [];
  for (const entry of Object.values(value as Record<string, unknown>)) {
    const status = entry as { status?: string; error?: Failure } | undefined;
    if (status?.status === 'error' && status.error) found.push(status.error);
  }
  return found;
}

function failureCount(scenario: Scenario, run: Run): number {
  if (scenario.failures) return scenario.failures(run);
  return (
    (run.rejected ? Math.max(run.error?.originalErrors?.length ?? 0, 1) : 0) +
    run.callbackErrors.length +
    statusErrors(run.value).length
  );
}

const exercised = new Set<string>();
/** functions whose name does not start with `delete` but that delete what they find, and are covered here too */
const EXTRA_METHODS = ['cloud.secret.pruneVersionsOfSecret'];

const SCENARIOS: Scenario[] = [];

/** the answer of a list on a governance endpoint: the page that holds everything */
const iga = (list: unknown[]) => ({
  result: list,
  resultCount: list.length,
  totalCount: list.length,
});
/** the answer of a list of the managed objects: one page */
const page = (list: unknown[]) => ({
  result: list,
  resultCount: list.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});
/** a request that the server answers with 404 */
const notFound = (call: Call): never => {
  throw new AxiosError(
    'Request failed with status code 404',
    'ERR_BAD_REQUEST',
    { url: call.url, method: call.method.toLowerCase() } as never,
    undefined,
    {
      status: 404,
      statusText: 'Not Found',
      data: { code: 404, message: 'Not Found' },
      headers: {},
      config: {} as never,
    }
  );
};

/** an agent of a type, as the lists answer it */
const agent = (id: string, type: string) => ({
  _id: id,
  _type: { _id: type, name: type },
});
const agentsOfType = (
  type: string,
  listMethod: string,
  run: Scenario['run'],
  markInReads = false
): Scenario => ({
  method: listMethod,
  items: 3,
  markInReads,
  tenant: (ids) =>
    tenant([
      [
        'GET',
        `${AM}/realm-config/agents/${type}?_queryFilter=true`,
        { result: ids.map((id) => agent(id, type)) },
      ],
      [
        'GET',
        new RegExp(`/agents/${type}\\?_queryFilter=_id`),
        (call) => {
          const id = decodeURIComponent(
            call.url.split("_id+eq+'")[1] ?? ''
          ).replace(/'$/, '');
          return { result: [agent(id, type)] };
        },
      ],
    ]),
  run,
});
/** a function that finds the agent by the id that the caller gives, which the tenant lists */
const agentFound = (
  type: string,
  method: string,
  run: Scenario['run']
): Scenario => ({
  method,
  items: 1,
  markInReads: true,
  tenant: (ids) =>
    tenant([
      [
        'GET',
        new RegExp(`/agents/${type}\\?_queryFilter=_id`),
        { result: [agent(ids[0], type)] },
      ],
    ]),
  run,
});

SCENARIOS.push(
  {
    method: 'agent.deleteAgents',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          `${AM}/realm-config/agents?_action=getAllTypes`,
          { result: [{ _id: 'J2EEAgent', name: 'Java agent' }] },
        ],
        [
          'GET',
          `${AM}/realm-config/agents/J2EEAgent?_queryFilter=true`,
          { result: ids.map((id) => agent(id, 'J2EEAgent')) },
        ],
      ]),
    run: (f, _ids, onError) => f.agent.deleteAgents(onError),
  },
  agentsOfType('J2EEAgent', 'agent.deleteJavaAgents', (f, _ids, onError) =>
    f.agent.deleteJavaAgents(onError)
  ),
  agentsOfType('WebAgent', 'agent.deleteWebAgents', (f, _ids, onError) =>
    f.agent.deleteWebAgents(onError)
  ),
  agentsOfType(
    'IdentityGatewayAgent',
    'agent.deleteIdentityGatewayAgents',
    (f, _ids, onError) => f.agent.deleteIdentityGatewayAgents(onError)
  ),
  // deleteAIAgent finds the agent by the id that the tenant listed, in the query of a read: the id may be in a read, not in a write
  agentsOfType(
    'AIAgent',
    'agent.deleteAIAgents',
    (f, _ids, onError) => f.agent.deleteAIAgents(onError),
    true
  ),
  {
    method: 'agent.deleteAgent',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          `${AM}/realm-config/agents?_action=getAllTypes`,
          { result: [{ _id: 'J2EEAgent', name: 'Java agent' }] },
        ],
        [
          'GET',
          `${AM}/realm-config/agents/J2EEAgent?_queryFilter=true`,
          { result: [agent(ids[0], 'J2EEAgent')] },
        ],
      ]),
    run: (f, ids) => f.agent.deleteAgent(ids[0]),
  },
  agentFound('J2EEAgent', 'agent.deleteJavaAgent', (f, ids) =>
    f.agent.deleteJavaAgent(ids[0])
  ),
  agentFound('WebAgent', 'agent.deleteWebAgent', (f, ids) =>
    f.agent.deleteWebAgent(ids[0])
  ),
  agentFound(
    'IdentityGatewayAgent',
    'agent.deleteIdentityGatewayAgent',
    (f, ids) => f.agent.deleteIdentityGatewayAgent(ids[0])
  ),
  agentFound('AIAgent', 'agent.deleteAIAgent', (f, ids) =>
    f.agent.deleteAIAgent(ids[0])
  )
);

// ---- journeys, nodes, scripts
const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
SCENARIOS.push(
  {
    method: 'authn.journey.deleteJourneys',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${TREES}?_queryFilter=true`,
          { result: ids.map((_id) => ({ _id })) },
        ],
        // after the delete the tree is gone
        [
          'GET',
          new RegExp(`${TREES.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^?]+$`),
          notFound,
        ],
        [
          'DELETE',
          new RegExp(`${TREES.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`),
          { nodes: {} },
        ],
      ]),
    run: (f, _ids, onError) =>
      f.authn.journey.deleteJourneys({ deep: false, verbose: false }, onError),
  },
  {
    method: 'authn.node.deleteCustomNodes',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${HOST}/json/node-designer/node-type?_queryFilter=true`,
          // the id of a custom node ends in -1 (a service name and the version)
          {
            result: ids.map((id) => ({
              _id: `${id}-1`,
              displayName: `node ${id}`,
            })),
          },
        ],
      ]),
    run: (f, _ids, onError) => f.authn.node.deleteCustomNodes(onError),
  },
  {
    method: 'script.deleteScripts',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${AM}/scripts?_queryFilter=true`,
          {
            result: ids.map((id) => ({
              _id: id,
              name: `script ${id}`,
              default: false,
            })),
          },
        ],
      ]),
    run: (f, _ids, onError) => f.script.deleteScripts(onError),
  },
  {
    method: 'script.deleteScriptByName',
    items: 1,
    markInReads: false,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(
            `${AM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/scripts\\?_queryFilter=name`
          ),
          { result: [{ _id: ids[0], name: 'a script' }] },
        ],
      ]),
    run: (f) => f.script.deleteScriptByName('a script'),
  }
);

// ---- cloud environment
SCENARIOS.push(
  {
    method: 'cloud.env.cert.deleteCertificates',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${ENV}/certificates`,
          ids.map((id) => ({ id, active: false, live: false })),
        ],
      ]),
    run: (f) => f.cloud.env.cert.deleteCertificates(),
  },
  {
    method: 'cloud.env.csr.deleteCSRs',
    items: 3,
    tenant: (ids) =>
      tenant([['GET', `${ENV}/csrs`, ids.map((id) => ({ id }))]]),
    run: (f) => f.cloud.env.csr.deleteCSRs(),
  },
  {
    method: 'cloud.log.deleteLogApiKeys',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          'https://openam-matrix.example.com/keys',
          { result: ids.map((api_key_id) => ({ api_key_id })) },
        ],
      ]),
    run: (f) => f.cloud.log.deleteLogApiKeys(),
  },
  {
    method: 'cloud.telemetry.deleteTelemetry',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${ENV}/telemetry`,
          { otlp: ids.map((id) => ({ id })), splunk: [] },
        ],
      ]),
    run: (f) => f.cloud.telemetry.deleteTelemetry(),
  }
);

// ---- IGA
const GOV = `${IGA}/governance`;
const idOf = (call: Call) =>
  decodeURIComponent(call.url.split('/').pop().split('?')[0]);
SCENARIOS.push(
  {
    method: 'cloud.iga.certificationTemplate.deleteCertificationTemplates',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/certification/template\\?`),
          iga(ids.map((id) => ({ id, name: `template ${id}` }))),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.iga.certificationTemplate.deleteCertificationTemplates(
        { includeEventTemplates: false },
        onError
      ),
  },
  {
    method: 'cloud.iga.certificationTemplate.deleteCertificationTemplateByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          new RegExp(`^${GOV}/certification/template/search`),
          iga([{ id: ids[0], name: 'a template' }]),
        ],
      ]),
    run: (f) =>
      f.cloud.iga.certificationTemplate.deleteCertificationTemplateByName(
        'a template'
      ),
  },
  {
    method: 'cloud.iga.event.deleteEvents',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/event\\?`),
          iga(ids.map((id) => ({ id, name: `event ${id}` }))),
        ],
      ]),
    run: (f, _ids, onError) => f.cloud.iga.event.deleteEvents(onError),
  },
  {
    method: 'cloud.iga.event.deleteEventByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/event\\?`),
          iga([{ id: ids[0], name: 'an event' }]),
        ],
      ]),
    run: (f) => f.cloud.iga.event.deleteEventByName('an event'),
  },
  {
    method: 'cloud.iga.glossary.deleteGlossarySchemas',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          new RegExp(`^${IGA}/commons/glossary/schema/search`),
          iga(
            ids.map((id) => ({ id, name: `schema ${id}`, isInternal: false }))
          ),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.iga.glossary.deleteGlossarySchemas(onError),
  },
  {
    method: 'cloud.iga.glossary.deleteGlossarySchemaByNameAndObjectType',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          new RegExp(`^${IGA}/commons/glossary/schema/search`),
          iga([
            {
              id: ids[0],
              name: 'a schema',
              objectType: '/openidm/managed/alpha_user',
            },
          ]),
        ],
      ]),
    run: (f) =>
      f.cloud.iga.glossary.deleteGlossarySchemaByNameAndObjectType(
        'a schema',
        '/openidm/managed/alpha_user' as never
      ),
  },
  {
    method: 'cloud.iga.requestForm.deleteRequestForms',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/requestForms\\?`),
          iga(ids.map((id) => ({ id, name: `form ${id}` }))),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.iga.requestForm.deleteRequestForms(onError),
  },
  {
    method: 'cloud.iga.requestForm.deleteRequestFormByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/requestForms\\?`),
          iga([{ id: ids[0], name: 'a form' }]),
        ],
      ]),
    run: (f) => f.cloud.iga.requestForm.deleteRequestFormByName('a form'),
  },
  {
    method: 'cloud.iga.requestType.deleteRequestTypes',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/requestTypes\\?`),
          iga(
            ids.map((id) => ({ id, displayName: `type ${id}`, custom: true }))
          ),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.iga.requestType.deleteRequestTypes(onError),
  },
  {
    method: 'cloud.iga.requestType.deleteRequestTypeByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/requestTypes\\?`),
          iga([{ id: ids[0], displayName: 'a type', custom: true }]),
        ],
      ]),
    run: (f) => f.cloud.iga.requestType.deleteRequestTypeByName('a type'),
  },
  {
    method: 'cloud.iga.scope.deleteScopes',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/scope\\?`),
          iga(ids.map((id) => ({ id, name: `scope ${id}` }))),
        ],
      ]),
    run: (f, _ids, onError) => f.cloud.iga.scope.deleteScopes(onError),
  },
  {
    method: 'cloud.iga.scope.deleteScopeByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/scope\\?`),
          iga([{ id: ids[0], name: 'a scope' }]),
        ],
      ]),
    run: (f) => f.cloud.iga.scope.deleteScopeByName('a scope'),
  },
  {
    method: 'cloud.iga.workflow.deleteWorkflows',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${GOV}/workflow\\?`),
          iga(
            ids.map((id) => ({
              id,
              name: `workflow ${id}`,
              status: 'draft',
              mutable: true,
            }))
          ),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.iga.workflow.deleteWorkflows(
        true,
        true,
        { force: false },
        onError
      ),
  }
);

// ---- secret stores
const STORES = `${AM}/realm-config/secrets/stores`;
SCENARIOS.push(
  {
    method: 'secretStore.deleteSecretStores',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          `${STORES}?_action=nextdescendents`,
          {
            result: ids.map((_id) => ({
              _id,
              _type: { _id: 'KeyStoreSecretStore' },
            })),
          },
        ],
      ]),
    run: (f, _ids, onError) => f.secretStore.deleteSecretStores(false, onError),
  },
  {
    method: 'secretStore.deleteSecretStoreMappings',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${STORES}/KeyStoreSecretStore/a-store/mappings\\?`),
          { result: ids.map((_id) => ({ _id })) },
        ],
      ]),
    run: (f, _ids, onError) =>
      f.secretStore.deleteSecretStoreMappings(
        'a-store',
        'KeyStoreSecretStore',
        false,
        onError
      ),
  }
);

// ---- AM and IDM objects
SCENARIOS.push(
  {
    method: 'oauth2oidc.client.deleteOAuth2Clients',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${AM}/realm-config/agents/OAuth2Client?_queryFilter=true`,
          { result: ids.map((_id) => ({ _id })) },
        ],
      ]),
    run: (f) => f.oauth2oidc.client.deleteOAuth2Clients(),
  },
  {
    method: 'oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuers',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${AM}/realm-config/agents/TrustedJwtIssuer?_queryFilter=true`,
          { result: ids.map((_id) => ({ _id })) },
        ],
      ]),
    run: (f, _ids, onError) =>
      f.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuers(onError),
  },
  {
    method: 'oauth2oidc.publisher.deleteSoftwarePublishers',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          `${AM}/realm-config/agents?_action=getAllTypes`,
          { result: [{ _id: 'SoftwarePublisher' }] },
        ],
        [
          'GET',
          `${AM}/realm-config/agents/SoftwarePublisher?_queryFilter=true`,
          { result: ids.map((_id) => ({ _id })) },
        ],
      ]),
    run: (_f, _ids, onError) =>
      forgeops.oauth2oidc.publisher.deleteSoftwarePublishers(onError),
  },
  {
    method: 'saml2.circlesOfTrust.deleteCirclesOfTrust',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${AM}/realm-config/federation/circlesoftrust?_queryFilter=true`,
          { result: ids.map((_id) => ({ _id, trustedProviders: [] })) },
        ],
      ]),
    run: (f) => f.saml2.circlesOfTrust.deleteCirclesOfTrust(),
  },
  {
    method: 'oauth2oidc.external.deleteSocialIdentityProviders',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'POST',
          `${AM}/realm-config/services/SocialIdentityProviders?_action=nextdescendents`,
          {
            result: ids.map((_id) => ({ _id, _type: { _id: 'googleConfig' } })),
          },
        ],
      ]),
    run: (f) => f.oauth2oidc.external.deleteSocialIdentityProviders(),
  },
  {
    method: 'saml2.entityProvider.deleteSaml2Providers',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${AM}/realm-config/saml2?_queryFilter=true`,
          {
            result: ids.map((_id) => ({
              _id,
              entityId: `https://sp.example.com/${_id.split('/')[0]}`,
              location: 'hosted',
            })),
          },
        ],
      ]),
    run: (f) => f.saml2.entityProvider.deleteSaml2Providers(),
  },
  {
    method: 'saml2.entityProvider.deleteSaml2Provider',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(
            `^${AM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/realm-config/saml2\\?_queryFilter=entityId`
          ),
          {
            result: [
              {
                _id: ids[0],
                entityId: 'https://sp.example.com/saml',
                location: 'hosted',
              },
            ],
            resultCount: 1,
          },
        ],
      ]),
    // the entity id is a URL: it is the caller's, and it is not checked; the stub id that the tenant lists is
    run: (f) =>
      f.saml2.entityProvider.deleteSaml2Provider('https://sp.example.com/saml'),
  },
  {
    method: 'role.deleteInternalRoles',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/internal/role\\?_queryFilter=true`),
          page(ids.map((_id) => ({ _id }))),
        ],
      ]),
    run: (f) => f.role.deleteInternalRoles(),
  },
  {
    method: 'role.deleteInternalRoleByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/internal/role\\?_queryFilter=`),
          page([{ _id: ids[0], name: 'a role' }]),
        ],
      ]),
    run: (f) => f.role.deleteInternalRoleByName('a role'),
  },
  {
    method: 'realm.deleteRealmByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${HOST}/json/global-config/realms/\\?_queryFilter=true`),
          { result: [{ _id: ids[0], name: 'a-realm' }] },
        ],
      ]),
    run: (f) => f.realm.deleteRealmByName('a-realm'),
  },
  {
    method: 'authz.resourceType.deleteResourceTypeByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(
            `^${AM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/resourcetypes\\?`
          ),
          { result: [{ uuid: ids[0], name: 'a resource type' }] },
        ],
      ]),
    run: (f) =>
      f.authz.resourceType.deleteResourceTypeByName('a resource type'),
  },
  {
    method: 'idm.managed.deleteManagedObjects',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/managed/alpha_user\\?_queryFilter=`),
          page(ids.map((_id) => ({ _id }))),
        ],
      ]),
    run: (f) => f.idm.managed.deleteManagedObjects('alpha_user', 'true'),
  },
  {
    method: 'idm.managedSystem.deleteManagedSystemObjects',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/managed/svcacct\\?_queryFilter=`),
          page(ids.map((_id) => ({ _id }))),
        ],
      ]),
    run: (f) =>
      f.idm.managedSystem.deleteManagedSystemObjects('svcacct', 'true'),
  },
  {
    method: 'app.deleteApplications',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/managed/alpha_application\\?_queryFilter=true`),
          page(ids.map((_id) => ({ _id, name: `app ${_id}` }))),
        ],
      ]),
    run: (f) => f.app.deleteApplications(false),
  },
  {
    method: 'app.deleteApplicationByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/managed/alpha_application\\?_queryFilter=`),
          page([{ _id: ids[0], name: 'an application' }]),
        ],
      ]),
    run: (f) => f.app.deleteApplicationByName('an application', false),
  }
);

// ---- the objects that an application owns: the record names them, and each goes through the delete function of its own type
const SYNC = `${IDM}/config/sync`;
/** the routes of the tenant that holds the mappings that an application record names */
const mappingsOfRecordRoutes = (names: string[]): Route[] => [
  ['GET', SYNC, { _id: 'sync', mappings: [] }],
  [
    'GET',
    new RegExp(`^${IDM}/config\\?_queryFilter=`),
    {
      result: names.map((name) => ({
        _id: `mapping/${name}`,
        name,
        source: 'managed/alpha_user',
        target: 'system/ldap/account',
      })),
    },
  ],
];
const mappingsOfRecord = (names: string[]) =>
  tenant(mappingsOfRecordRoutes(names));
const record = (names: string[]) => ({
  _id: 'an-application',
  name: 'an application',
  mappingNames: names,
});
/** the results that were reported as failed */
const failedResults = (run: Run) =>
  ((run.value as { outcome?: string }[]) ?? []).filter(
    (result) => result.outcome === 'failed'
  ).length;
SCENARIOS.push(
  {
    method: 'app.deleteApplicationOwnedObjects',
    items: 3,
    tenant: (ids) => mappingsOfRecord(ids),
    run: (f, ids, onError) =>
      f.app.deleteApplicationOwnedObjects(
        record(ids) as never,
        {
          resultCallback: (error) => onError(error as Failure),
        } as never
      ),
    failures: failedResults,
  },
  {
    method: 'app.deleteApplicationOwnedObjectsByName',
    items: 1,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          new RegExp(`^${IDM}/managed/alpha_application\\?_queryFilter=name`),
          page([record(ids)]),
        ],
        ...mappingsOfRecordRoutes(ids),
      ]),
    run: (f, _ids, onError) =>
      f.app.deleteApplicationOwnedObjectsByName('an application', {
        resultCallback: (error) => onError(error as Failure),
      } as never),
    failures: failedResults,
  },
  {
    method: 'cloud.secret.pruneVersionsOfSecret',
    items: 3,
    tenant: (ids) =>
      tenant([
        [
          'GET',
          `${ENV}/secrets/a-secret`,
          { _id: 'a-secret', activeVersion: 'active', loadedVersion: 'active' },
        ],
        [
          'GET',
          `${ENV}/secrets/a-secret/versions`,
          [...ids, 'active'].map((version) => ({
            version,
            status: 'ENABLED',
            loaded: false,
          })),
        ],
      ]),
    run: (f, _ids, onError) =>
      f.cloud.secret.pruneVersionsOfSecret('a-secret', false, false, (error) =>
        onError(error as Failure)
      ),
  }
);

// ---- a function that has a row in the walk for the ids that the caller gives also finds objects by a name
SCENARIOS.push({
  method: 'authn.node.deleteCustomNode (by the display name)',
  extra: true,
  items: 1,
  tenant: (ids) =>
    tenant([
      [
        'GET',
        `${HOST}/json/node-designer/node-type?_queryFilter=true`,
        { result: [{ _id: `${ids[0]}-1`, displayName: 'a custom node' }] },
      ],
    ]),
  run: (f) => f.authn.node.deleteCustomNode(undefined, 'a custom node'),
});

describe.each(SCENARIOS.filter((s) => s.items === 3))(
  '$method: a listed id that leaves the route of its request is one failed item',
  (scenario) => {
    test('a refused item is treated like an item whose delete fails with HTTP 500', async () => {
      const refused = await execute(
        scenario,
        [GOOD_FIRST, HOSTILE, GOOD_LAST],
        false
      );
      const failed = await execute(
        scenario,
        [GOOD_FIRST, BAD, GOOD_LAST],
        true
      );

      // not one request for the refused id (a function that finds the object by that id sends it in the query of a read: no request that writes holds it)
      const sent = scenario.markInReads
        ? refused.calls.filter(({ method }) => method !== 'GET')
        : refused.calls;
      expect(sent.some(({ url }) => url.includes(MARK))).toBe(false);
      // the refusal is in what the function reports, and it says what an id has to be and does not hold the id
      const found = refusals(refused);
      expect(found.length).toBeGreaterThan(0);
      for (const refusal of found) expect(refusal.message).not.toContain(MARK);
      // the others are deleted or not, and the call reports the failure, exactly as for a request that failed
      // (some functions delete the items at once, so the order of the requests is not compared)
      expect(refused.deletes.sort()).toEqual(
        failed.deletes.filter((url) => !url.includes(BAD)).sort()
      );
      expect(refused.rejected).toBe(failed.rejected);
      expect(failureCount(scenario, refused)).toBe(
        failureCount(scenario, failed)
      );
      expect(failureCount(scenario, refused)).toBeGreaterThan(0);
      // the good item first is always deleted; the one last is deleted when the function goes on after a failure, as the failed run shows
      expect(refused.deletes.some((url) => url.includes(GOOD_FIRST))).toBe(
        true
      );
      if (!scenario.extra) exercised.add(scenario.method);
    });
  }
);

describe.each(SCENARIOS.filter((s) => s.items === 1))(
  '$method: an id that the tenant lists and that leaves the route of its request is refused',
  (scenario) => {
    test('is refused like a delete that fails with HTTP 500, and nothing is requested for it', async () => {
      const refused = await execute(scenario, [HOSTILE], false);
      const failed = await execute(scenario, [BAD], true);

      // a function that finds an object by the name that the caller gives sends that name in a query: no request that writes holds it
      const sent = scenario.markInReads
        ? refused.calls.filter(({ method }) => method !== 'GET')
        : refused.calls;
      expect(sent.some(({ url }) => url.includes(MARK))).toBe(false);
      expect(refused.deletes).toEqual([]);
      expect(refused.rejected).toBe(failed.rejected);
      const found = refusals(refused);
      expect(found.length).toBeGreaterThan(0);
      for (const refusal of found) expect(refusal.message).not.toContain(MARK);
      expect(failureCount(scenario, refused)).toBe(
        failureCount(scenario, failed)
      );
      if (!scenario.extra) exercised.add(scenario.method);
    });
  }
);

// this test stays last in the file: it checks which of the scenarios ran
describe('the scenarios of the lists', () => {
  test('every function that is listed as covered by a test of its list had a scenario that ran', () => {
    expect([...exercised].sort()).toEqual(
      [...BULK_ITEM_METHODS, ...EXTRA_METHODS].sort()
    );
  });
});
