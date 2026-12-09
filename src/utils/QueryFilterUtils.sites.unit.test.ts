/**
 * Run tests
 *
 *        npm run test:only -- src/utils/QueryFilterUtils.sites
 *
 * Every lookup of the library that puts a name or an id into the `_queryFilter` of a request. The value is one value for the
 * filter: a double quote, an apostrophe or a backslash in it is escaped for the grammar of the filter (`escapeFilterValue`), and
 * the request carries the filter URL encoded, so that `&`, `+`, `%` and `#` in a value stay in the one `_queryFilter` parameter.
 * A value without such characters gives the request that the library has always sent.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request, and the real api and ops layers run, mostly
 * through the `frodo` facade. Nothing here needs a tenant or a recording. What the platform answers to such a filter is not
 * tested: the tests read the filter that the library sends, back, with a reader that follows the rules of the filter parser, and
 * they check that the literal reads as the typed value and that no value text is read as filter text.
 *
 * Each site is one row of `SITES`; the rows are the sites that the grep of `_queryFilter`, `eq "`, `eq '`, `sw "` and `co "` over
 * `src/api`, `src/ops` and `src/utils` finds. The request log of `LogOps` is in `LogOps.unit.test.ts`.
 */
import { jest } from '@jest/globals';
import { readLiteralAfter } from '../test/utils/QueryFilterLiteral';

type Call = { method: string; url: string; body?: unknown };

const calls: Call[] = [];
const EMPTY_PAGE = {
  result: [],
  resultCount: 0,
  totalCount: 0,
  totalPagedResults: 0,
  pagedResultsCookie: null,
};
/** what the fake tenant answers; a site can replace it for the run of its test */
let answerOf: (call: Call) => unknown = () => EMPTY_PAGE;

function generate() {
  const record =
    (method: string) =>
    async (
      url: string,
      body?: unknown
    ): Promise<{ data: unknown; headers: Record<string, string> }> => {
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      const call: Call = { method, url, body };
      calls.push(call);
      return { data: answerOf(call), headers: {} };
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

const refusal = await import('../api/RequestPathRefusal');
const { default: FrodoLib } = await import('../lib/FrodoLib');
const { getScriptByName, getLibraryScriptConfigByName } =
  await import('../api/ScriptApi');
const { findAgentById } = await import('../api/AgentApi');
const { getConfigEntitiesByType } = await import('../api/IdmConfigApi');
const { getRequestFormAssignments } =
  await import('../api/cloud/iga/IgaRequestFormApi');

const HOST = 'https://openam-matrix.example.com/am';
const frodo = FrodoLib({ host: HOST, deploymentType: 'cloud', realm: 'alpha' });
const state = frodo.state;

/** the value of the first `_queryFilter` of a request and the names of all its query parameters */
function filterOf(call: Call): { filters: string[]; keys: string[] } {
  const { searchParams } = new URL(call.url);
  return {
    filters: searchParams.getAll('_queryFilter'),
    keys: [...searchParams.keys()],
  };
}

type Site = {
  /** where the filter is built, for the title of the test */
  site: string;
  /** the quote that the site puts around the value */
  quote: '"' | "'";
  /** the path of the request that carries the filter */
  path: RegExp;
  /** the text of the filter before the string literal */
  prefix: string;
  /** the text of the literal before the value (`workflow/`) */
  inside?: string;
  /** the text of the filter after the literal */
  suffix?: string;
  /** the query parameters of the request, in order */
  keys: string[];
  /** the URL that the library sent before the values were escaped, as the request layer sends it, for a value without special characters: `{v}` stands for the value, URL encoded */
  legacy: string;
  /** values that this site never sends in a filter: an empty id means no id, and an id that leaves the route of a request is refused */
  skip?: string[];
  /** the site writes the value in lower case */
  lowercase?: boolean;
  /** what the fake tenant answers for this site */
  answer?: (value: string) => (call: Call) => unknown;
  run: (value: string) => Promise<unknown>;
};

const ignore = () => undefined;
const IGA_KEYS = ['_queryFilter', '_pageSize', '_pagedResultsOffset'];
const IGA_FIELD_KEYS = [
  '_queryFilter',
  '_fields',
  '_pageSize',
  '_pagedResultsOffset',
];

const SITES: Site[] = [
  {
    site: 'api/ScriptApi.ts getScriptByName (via script.readScriptByName)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/scripts?_queryFilter=name+eq+%22{v}%22',
    quote: '"',
    path: /\/am\/json\/realms\/root\/realms\/alpha\/scripts$/,
    prefix: 'name eq ',
    keys: ['_queryFilter'],
    run: (v) => frodo.script.readScriptByName(v).catch(ignore),
  },
  {
    site: 'api/ScriptApi.ts getScriptByName (direct)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/scripts?_queryFilter=name+eq+%22{v}%22',
    quote: '"',
    path: /\/am\/json\/realms\/root\/realms\/alpha\/scripts$/,
    prefix: 'name eq ',
    keys: ['_queryFilter'],
    run: (v) => getScriptByName({ scriptName: v, state }).catch(ignore),
  },
  {
    site: 'api/ScriptApi.ts getLibraryScriptConfigByName',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/libraries?_queryFilter=name+eq+%22{v}%22',
    quote: '"',
    path: /\/am\/json\/realms\/root\/realms\/alpha\/libraries$/,
    prefix: 'name eq ',
    keys: ['_queryFilter'],
    run: (v) =>
      getLibraryScriptConfigByName({ scriptName: v, state }).catch(ignore),
  },
  {
    site: 'api/ResourceTypesApi.ts getResourceTypeByName (via resourceType.readResourceTypeByName)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/resourcetypes?_sortKeys=name&_queryFilter=name+eq+%22{v}%22+AND+name+eq+%22%5E(%3F!Delegation%20Service%24).*%22',
    quote: '"',
    path: /\/am\/json\/realms\/root\/realms\/alpha\/resourcetypes$/,
    prefix: 'name eq ',
    suffix: ' AND name eq "^(?!Delegation Service$).*"',
    keys: ['_sortKeys', '_queryFilter'],
    run: (v) =>
      frodo.authz.resourceType.readResourceTypeByName(v).catch(ignore),
  },
  {
    site: 'api/PoliciesApi.ts getPoliciesByPolicySet (via policy.readPoliciesByPolicySet)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/policies?_queryFilter=applicationName+eq+%22{v}%22',
    quote: '"',
    path: /\/am\/json\/realms\/root\/realms\/alpha\/policies$/,
    prefix: 'applicationName eq ',
    keys: ['_queryFilter'],
    run: (v) => frodo.authz.policy.readPoliciesByPolicySet(v).catch(ignore),
  },
  {
    site: 'api/AgentApi.ts findAgentById',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/realm-config/agents?_queryFilter=_id+eq+%27{v}%27',
    quote: "'",
    path: /\/am\/json\/realms\/root\/realms\/alpha\/realm-config\/agents$/,
    prefix: '_id eq ',
    keys: ['_queryFilter'],
    run: (v) => findAgentById({ agentId: v, state }).catch(ignore),
  },
  {
    site: 'api/AgentApi.ts findAgentByTypeAndId (via agent.deleteJavaAgent)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/realm-config/agents/J2EEAgent?_queryFilter=_id+eq+%27{v}%27',
    quote: "'",
    path: /\/realm-config\/agents\/J2EEAgent$/,
    prefix: '_id eq ',
    keys: ['_queryFilter'],
    run: (v) => frodo.agent.deleteJavaAgent(v).catch(ignore),
  },
  {
    site: 'api/IdmConfigApi.ts getConfigEntitiesByType',
    legacy:
      'https://openam-matrix.example.com/openidm/config?_queryFilter=_id%20sw%20%27{v}%27',
    quote: "'",
    path: /\/openidm\/config$/,
    prefix: '_id sw ',
    keys: ['_queryFilter'],
    run: (v) => getConfigEntitiesByType({ type: v, state }).catch(ignore),
  },
  {
    site: 'ops/Saml2Ops.ts getSaml2ProviderStub (via saml2.entityProvider.readSaml2ProviderStub)',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/realm-config/saml2?_queryFilter=entityId%20eq%20%27{v}%27&_fields=*',
    quote: "'",
    path: /\/am\/json\/realms\/root\/realms\/alpha\/realm-config\/saml2$/,
    prefix: 'entityId eq ',
    keys: ['_queryFilter', '_fields'],
    run: (v) =>
      frodo.saml2.entityProvider.readSaml2ProviderStub(v).catch(ignore),
  },
  {
    site: 'ops/JourneyOps.ts importJourney, SAML2 entity id of the import file',
    legacy:
      'https://openam-matrix.example.com/am/json/realms/root/realms/alpha/realm-config/saml2?_queryFilter=entityId%20eq%20%27{v}%27&_fields=location',
    quote: "'",
    path: /\/am\/json\/realms\/root\/realms\/alpha\/realm-config\/saml2$/,
    prefix: 'entityId eq ',
    keys: ['_queryFilter', '_fields'],
    run: (v) =>
      frodo.authn.journey
        .importJourney(
          {
            tree: {
              _id: 'Sample',
              entryNodeId: 'node',
              nodes: {},
              staticNodes: {},
            },
            saml2Entities: {
              sample: { entityId: v, entityLocation: 'hosted' },
            },
          } as any,
          { reUuid: false, deps: true, validate: false }
        )
        .catch(ignore),
  },
  {
    site: 'ops/InternalRoleOps.ts readInternalRoleByName',
    legacy:
      'https://openam-matrix.example.com/openidm/internal/role?_queryFilter=name%20eq%20%27{v}%27&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints',
    quote: "'",
    path: /\/openidm\/internal\/role$/,
    prefix: 'name eq ',
    keys: ['_queryFilter', '_pageSize', '_fields'],
    run: (v) => frodo.role.readInternalRoleByName(v).catch(ignore),
  },
  {
    site: 'ops/ApplicationOps.ts readApplicationByName',
    legacy:
      'https://openam-matrix.example.com/openidm/managed/alpha_application?_queryFilter=name%20eq%20%27{v}%27&_pageSize=1000&_fields=authoritative,connectorId,description,icon,mappingNames,name,ssoEntities,templateName,templateVersion,uiConfig,url',
    quote: "'",
    path: /\/openidm\/managed\/alpha_application$/,
    prefix: 'name eq ',
    keys: ['_queryFilter', '_pageSize', '_fields'],
    run: (v) => frodo.app.readApplicationByName(v).catch(ignore),
  },
  {
    site: 'ops/ApplicationOps.ts deleteApplicationByName',
    legacy:
      'https://openam-matrix.example.com/openidm/managed/alpha_application?_queryFilter=name%20eq%20%27{v}%27&_pageSize=1000&_fields=_id,name',
    quote: "'",
    path: /\/openidm\/managed\/alpha_application$/,
    prefix: 'name eq ',
    keys: ['_queryFilter', '_pageSize', '_fields'],
    run: (v) => frodo.app.deleteApplicationByName(v).catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaScopeOps.ts readScopeByName',
    legacy:
      'https://openam-matrix.example.com/iga/governance/scope?_queryFilter=name%20eq%20%22{v}%22&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/scope$/,
    prefix: 'name eq ',
    keys: IGA_KEYS,
    run: (v) => frodo.cloud.iga.scope.readScopeByName(v).catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaEventOps.ts readEventByName',
    legacy:
      'https://openam-matrix.example.com/iga/governance/event?_queryFilter=name%20eq%20%22{v}%22&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/event$/,
    prefix: 'name eq ',
    keys: IGA_KEYS,
    run: (v) => frodo.cloud.iga.event.readEventByName(v).catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaRequestTypeOps.ts readRequestTypeByName',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestTypes?_queryFilter=displayName%20eq%20%22{v}%22&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestTypes$/,
    prefix: 'displayName eq ',
    keys: IGA_KEYS,
    run: (v) =>
      frodo.cloud.iga.requestType.readRequestTypeByName(v).catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaRequestFormOps.ts readRequestFormByName',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestForms?_queryFilter=name%20eq%20%22{v}%22&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestForms$/,
    prefix: 'name eq ',
    keys: IGA_KEYS,
    run: (v) =>
      frodo.cloud.iga.requestForm.readRequestFormByName(v).catch(ignore),
  },
  {
    site: 'api/cloud/iga/IgaRequestFormApi.ts getRequestFormAssignments, form id',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestFormAssignments?_queryFilter=formId%20eq%20%22{v}%22&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestFormAssignments$/,
    prefix: 'formId eq ',
    keys: IGA_KEYS,
    skip: [''],
    run: (v) => getRequestFormAssignments({ formId: v, state }).catch(ignore),
  },
  {
    site: 'api/cloud/iga/IgaRequestFormApi.ts getRequestFormAssignments, workflow id',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestFormAssignments?_queryFilter=(objectId%20sw%20%22workflow/{v}%22)&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestFormAssignments$/,
    prefix: '(objectId sw ',
    inside: 'workflow/',
    suffix: ')',
    keys: IGA_KEYS,
    skip: [''],
    run: (v) =>
      getRequestFormAssignments({ workflowId: v, state }).catch(ignore),
  },
  {
    site: 'api/cloud/iga/IgaRequestFormApi.ts getRequestFormAssignments, application id',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestFormAssignments?_queryFilter=(objectId%20sw%20%22application/{v}%22)&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestFormAssignments$/,
    prefix: '(objectId sw ',
    inside: 'application/',
    suffix: ')',
    keys: IGA_KEYS,
    skip: [''],
    run: (v) =>
      getRequestFormAssignments({ applicationId: v, state }).catch(ignore),
  },
  {
    site: 'api/cloud/iga/IgaRequestFormApi.ts getRequestFormAssignments, request type id',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestFormAssignments?_queryFilter=(objectId%20sw%20%22requestType/{v}%22)&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestFormAssignments$/,
    prefix: '(objectId sw ',
    inside: 'requestType/',
    suffix: ')',
    keys: IGA_KEYS,
    skip: [''],
    run: (v) =>
      getRequestFormAssignments({ requestTypeId: v, state }).catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaRequestFormOps.ts deleteOrphanedRequestFormAssignments, application id',
    legacy:
      'https://openam-matrix.example.com/openidm/managed/alpha_application?_queryFilter=_id%20eq%20%22{v}%22&_pageSize=1000&_fields=_id',
    quote: '"',
    path: /\/openidm\/managed\/alpha_application$/,
    prefix: '_id eq ',
    keys: ['_queryFilter', '_pageSize', '_fields'],
    skip: ['', 'a/b'],
    answer: (v) => (call) =>
      /requestFormAssignments$/.test(new URL(call.url).pathname)
        ? {
            ...EMPTY_PAGE,
            result: [{ formId: 'form', objectId: `application/${v}` }],
            resultCount: 1,
            totalCount: 1,
          }
        : EMPTY_PAGE,
    run: (v) =>
      frodo.cloud.iga.requestForm
        .deleteOrphanedRequestFormAssignments(undefined, undefined, v)
        .catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaRequestFormOps.ts deleteOrphanedRequestFormAssignments, request type id',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestTypes?_queryFilter=id%20eq%20%22{v}%22&_fields=id&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestTypes$/,
    prefix: 'id eq ',
    keys: IGA_FIELD_KEYS,
    skip: ['', 'a/b'],
    answer: (v) => (call) =>
      /requestFormAssignments$/.test(new URL(call.url).pathname)
        ? {
            ...EMPTY_PAGE,
            result: [{ formId: 'form', objectId: `requestType/${v}` }],
            resultCount: 1,
            totalCount: 1,
          }
        : EMPTY_PAGE,
    run: (v) =>
      frodo.cloud.iga.requestForm
        .deleteOrphanedRequestFormAssignments(
          undefined,
          undefined,
          undefined,
          v
        )
        .catch(ignore),
  },
  {
    site: 'ops/cloud/iga/IgaWorkflowOps.ts exportWorkflow, request types that use the workflow (lowercased id)',
    legacy:
      'https://openam-matrix.example.com/iga/governance/requestTypes?_queryFilter=workflow/id%20eq%20%22{v}%22&_fields=id&_pageSize=10000&_pagedResultsOffset=0',
    quote: '"',
    path: /\/iga\/governance\/requestTypes$/,
    prefix: 'workflow/id eq ',
    keys: IGA_FIELD_KEYS,
    skip: ['', 'a/b', 'a#b', 'a\\b', 'CORP\\'],
    lowercase: true,
    answer: (v) => (call) =>
      /\/iga\/governance\/workflow\//.test(new URL(call.url).pathname)
        ? {
            id: v,
            name: v,
            status: new URL(call.url).pathname.endsWith('/published')
              ? 'published'
              : 'draft',
            mutable: true,
            steps: [],
            staticNodes: {},
            childWorkflows: [],
          }
        : EMPTY_PAGE,
    run: (v) => frodo.cloud.iga.workflow.exportWorkflow(v).catch(ignore),
  },
];

/** the values of the table: what the caller typed, and the text that goes between the quotes of the two sites */
const VALUES: {
  name: string;
  value: string;
  double: string;
  single: string;
}[] = [
  { name: 'plain', value: 'plain', double: 'plain', single: 'plain' },
  { name: 'empty', value: '', double: '', single: '' },
  {
    name: 'blanks',
    value: 'My Name 1',
    double: 'My Name 1',
    single: 'My Name 1',
  },
  { name: 'double quote', value: 'a"b', double: 'a\\"b', single: 'a"b' },
  { name: 'apostrophe', value: "a'b", double: "a'b", single: "a\\'b" },
  { name: 'backslash', value: 'a\\b', double: 'a\\\\b', single: 'a\\\\b' },
  {
    name: 'backslash at the end',
    value: 'CORP\\',
    double: 'CORP\\\\',
    single: 'CORP\\\\',
  },
  {
    name: 'filter text with double quotes',
    value: 'x" or name pr or name eq "',
    double: 'x\\" or name pr or name eq \\"',
    single: 'x" or name pr or name eq "',
  },
  {
    name: 'filter text with apostrophes',
    value: "x' or name pr or name eq '",
    double: "x' or name pr or name eq '",
    single: "x\\' or name pr or name eq \\'",
  },
  {
    name: 'unicode',
    value: 'Zoë 名前',
    double: 'Zoë 名前',
    single: 'Zoë 名前',
  },
  {
    name: 'leading and trailing blank',
    value: ' a ',
    double: ' a ',
    single: ' a ',
  },
  { name: 'asterisk', value: 'a*b', double: 'a*b', single: 'a*b' },
  { name: 'slash', value: 'a/b', double: 'a/b', single: 'a/b' },
  { name: 'percent sign', value: 'a%b', double: 'a%b', single: 'a%b' },
  { name: 'ampersand', value: 'A&B', double: 'A&B', single: 'A&B' },
  { name: 'plus sign', value: 'a+b', double: 'a+b', single: 'a+b' },
  { name: 'number sign', value: 'a#b', double: 'a#b', single: 'a#b' },
];

beforeEach(() => {
  calls.length = 0;
  answerOf = () => EMPTY_PAGE;
});

/** run a site with a value and return the requests that carry its filter */
async function lookups(site: Site, value: string): Promise<Call[]> {
  if (site.answer) answerOf = site.answer(value);
  await site.run(value);
  return calls.filter(
    (call) =>
      site.path.test(new URL(call.url).pathname) &&
      new URL(call.url).searchParams.has('_queryFilter')
  );
}

describe.each(SITES)('$site', (site) => {
  const values = VALUES.filter((row) => !site.skip?.includes(row.value));

  test.each(values)(
    '1: $name: the filter holds the value as one escaped string and nothing else',
    async ({ value, double, single }) => {
      const sent = await lookups(site, value);
      expect(sent.length).toBeGreaterThan(0);
      const written = (text: string) =>
        site.lowercase ? text.toLowerCase() : text;
      const expectedText = written(site.quote === '"' ? double : single);
      for (const call of sent) {
        const { filters, keys } = filterOf(call);
        // one filter, and no parameter that the value made up (`A&B`)
        expect(filters).toHaveLength(1);
        expect(keys).toEqual(site.keys);
        const filter = filters[0];
        const literal = `${site.inside ?? ''}${expectedText}`;
        expect(filter).toBe(
          `${site.prefix}${site.quote}${literal}${site.quote}${site.suffix ?? ''}`
        );
        // read back the way the parser reads it
        const read = readLiteralAfter(filter, site.prefix);
        expect(read.value).toBe(`${site.inside ?? ''}${written(value)}`);
        expect(read.rest).toBe(site.suffix ?? '');
      }
    }
  );
});

/** values that the request layer and `encodeURIComponent` write the same way: letters, digits, blanks, `. - _ ! ~ ( )`, unicode */
const ORDINARY_VALUES = [
  'plain',
  'My Name 1',
  'Zoë 名前',
  'a.b-c_d',
  'a(b)',
  'a!b',
  'a~b',
];

describe.each(SITES)('$site, a value without special characters', (site) => {
  test.each(ORDINARY_VALUES)(
    '2: %s: the request is the one that the library has always sent',
    async (value) => {
      const sent = await lookups(site, value);
      const written = site.lowercase ? value.toLowerCase() : value;
      expect(sent.map((call) => new URL(call.url).href)).toEqual([
        site.legacy.replace('{v}', encodeURIComponent(written)),
      ]);
    }
  );
});

/**
 * values with a character that the request layer leaves raw in a query (`: , ; = @`): the library has always sent them raw at the
 * sites that did not URL encode the filter (agents, policy sets, resource types and the IGA lookups), and sends them percent
 * encoded now, as the other sites always did. The encoded text is written by hand here (not computed), so that a site that
 * writes the character raw again fails.
 */
const ENCODED_VALUES = [
  { value: 'a:b', encoded: 'a%3Ab' },
  { value: 'a,b', encoded: 'a%2Cb' },
  { value: 'a;b', encoded: 'a%3Bb' },
  { value: 'a=b', encoded: 'a%3Db' },
  { value: 'a@b', encoded: 'a%40b' },
];

describe.each(SITES)('$site, a value with : , ; = @', (site) => {
  test.each(ENCODED_VALUES)(
    '3: $value: the character is sent percent encoded: $encoded',
    async ({ value, encoded }) => {
      const sent = await lookups(site, value);
      expect(sent.map((call) => new URL(call.url).href)).toEqual([
        site.legacy.replace('{v}', encoded),
      ]);
      // and the filter decodes to the value that was typed
      const { filters } = filterOf(sent[0]);
      expect(readLiteralAfter(filters[0], site.prefix).value).toBe(
        `${site.inside ?? ''}${value}`
      );
    }
  );
});
