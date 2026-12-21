/**
 * Unit tests for the ids that a delete (or a read of a service) takes from a list that the tenant gave, or from a caller, in the
 * three groups of the decision record of the ids that a list gave: the scripts, the custom nodes and the new-style mappings, the
 * internal roles, and the services.
 *
 * Run with:
 *
 *        npm run test:only src/ops/DeleteFunctions.oddIds
 *
 * The request path guard (`DeleteFunctions.bulkItems.unit.test.ts` and `DeleteFunctions.requestPath.unit.test.ts` test it with ids
 * that leave their route) leaves a `?`, a `;` after a name, a blank at the start and a slash in a route that has no row alone.
 * These functions refuse such an id themselves, before any request is made for it: a refused id is one failed item that is treated
 * as an item whose delete fails with HTTP 500 (the others are tried or not exactly as they are for that failure, and the result has
 * the same shape), and a plain id sends the request that it always sent. Every scenario runs the function twice against the same fake
 * tenant, once with a list whose second item is odd and once with a list whose second item is a good name whose delete fails with
 * HTTP 500, and compares them; a list item that is not an object of the usual shape (an id that is not text, an id that is
 * inherited, a getter, a getter that throws) is one more way for an item to be odd.
 *
 * Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that runs the request path guard
 * first, as every instance of the library does, and records every request that it did not refuse, so the refusals that are tested
 * are the ones of the functions and not the ones of the guard. The real api and ops layers run through the `frodo` facade.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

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
const IDM = 'https://openam-matrix.example.com/openidm';
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** a Cloud deployment, the realm alpha */
const cloud = FrodoLib({ host: HOST, deploymentType: 'cloud', realm: 'alpha' });

/** a text that no refusal may hold, and that no request may hold: every odd id is built around it */
const MARK = 'zz-marker';
const GOOD_FIRST = 'good-one';
const GOOD_LAST = 'good-three';
const BAD = 'bad-two';

/**
 * Ids that a list of a tenant could hold, that the request path guard leaves alone or refuses for another reason, and that are not
 * plain ids. The text of the first column is the id, the second says why it is refused.
 */
const ODD_IDS: [string, string][] = [
  [`${MARK}?b`, 'a question mark: the query would start there'],
  [`${MARK};b`, 'a path parameter after a name'],
  [`${MARK};`, 'an empty path parameter'],
  [`${MARK};b;c`, 'two path parameters'],
  [` ${MARK}`, 'a blank at the start'],
  [`${MARK} `, 'a blank at the end'],
  [`\u00a0${MARK}`, 'a no-break space at the start'],
  [`${MARK}/b`, 'a slash'],
  [`${MARK}\\b`, 'a backslash'],
  [`${MARK}#b`, 'a fragment'],
  [
    `${MARK}%3f`,
    'an escape of a question mark: it is not decoded and then accepted',
  ],
  [`${MARK}%3b`, 'an escape of a semicolon'],
  [`${MARK}\u0000`, 'a null character'],
  [`..;${MARK}`, 'the parent folder with a path parameter'],
  [`;${MARK}`, 'a path parameter and no name'],
];

/**
 * what a refusal looks like: the fixed sentence of the check that refused it, which says what an id has to be and never holds it.
 * The last sentence is the one of a custom node that has neither an id that can be read nor a display name.
 */
const REFUSAL =
  /^(The [A-Za-z0-9 ]+ is not (a plain id|one name) |The request was not sent: |No custom node ID or display name provided)/;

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

/** the answer of a list on the IDM: one page */
const page = (list: unknown[]) => ({
  result: list,
  resultCount: list.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});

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

/** One item of a list: an id as text, or the way that an object that holds a good id is made odd */
type Item = string | ((entity: Record<string, unknown>) => unknown);

type Scenario = {
  /** the path of the function on the facade */
  method: string;
  /** one list of three items (a good one, the odd one, a good one), or the one id that a caller gives or a lookup finds */
  items: 1 | 3;
  /** the object that the list holds for an id */
  entity?: (id: string) => Record<string, unknown>;
  /** what the tenant answers for these items */
  tenant: (items: unknown[]) => (call: Call) => Answer;
  /** the call; `onError` is the result callback, for the functions that take one */
  run: (
    frodo: Frodo,
    ids: string[],
    onError: (error?: Failure) => void
  ) => Promise<unknown>;
  /** the request that deletes a plain id */
  deleteUrl: (id: string) => string;
  /** which request fails for the item that fails: default is the delete that names it */
  fails?: (call: Call) => boolean;
  /** how to count the failures that the call reports: default is the nested errors of the rejection and the callback errors */
  failures?: (run: Run) => number;
  /** the facade functions of the group that a typed id goes to, which are one item of their own */
  typed?: boolean;
  /** a function that looks one object up by its name in a list that the tenant gave, and deletes it by the id that the list holds */
  byName?: boolean;
};

async function execute(
  scenario: Scenario,
  items: Item[],
  fail: boolean
): Promise<Run> {
  calls.length = 0;
  const callbackErrors: Failure[] = [];
  const ids = items.map((item) =>
    typeof item === 'string' ? item : GOOD_LAST
  );
  const entities = items.map((item) =>
    typeof item === 'string'
      ? (scenario.entity?.(item) ?? { _id: item })
      : item(scenario.entity?.(GOOD_LAST) ?? { _id: GOOD_LAST })
  );
  script = scenario.tenant(entities);
  failing = fail
    ? (scenario.fails ??
      ((call) => call.method === 'DELETE' && call.url.includes(BAD)))
    : undefined;
  let value: unknown;
  let error: Failure | undefined;
  let rejected = false;
  try {
    value = await scenario.run(
      cloud,
      items.map((item, index) =>
        typeof item === 'string' ? item : ids[index]
      ),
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

/** a refusal anywhere in what the run reported */
function refusals(run: Run): Failure[] {
  return [run.error, ...run.callbackErrors]
    .flatMap(chain)
    .filter(
      (e) => REFUSAL.test(e.message) || e.code === 'REQUEST_PATH_REFUSED'
    );
}

function failureCount(scenario: Scenario, run: Run): number {
  if (scenario.failures) return scenario.failures(run);
  return (
    (run.rejected ? Math.max(run.error?.originalErrors?.length ?? 0, 1) : 0) +
    run.callbackErrors.length
  );
}

const SCENARIOS: Scenario[] = [];

// ---- the scripts
const scriptEntity = (id: string) => ({
  _id: id,
  name: `script ${id}`,
  default: false,
});
SCENARIOS.push(
  {
    method: 'script.deleteScripts',
    items: 3,
    entity: scriptEntity,
    tenant: (entities) =>
      tenant([
        ['GET', `${AM}/scripts?_queryFilter=true`, { result: entities }],
      ]),
    run: (f, _ids, onError) => f.script.deleteScripts(onError),
    deleteUrl: (id) => `${AM}/scripts/${id}`,
  },
  {
    method: 'script.deleteScriptByName',
    items: 1,
    byName: true,
    entity: (id) => ({ _id: id, name: 'a script', default: false }),
    tenant: (entities) =>
      tenant([
        [
          'GET',
          new RegExp(`^${escaped(AM)}/scripts\\?_queryFilter=name`),
          { result: entities },
        ],
      ]),
    run: (f) => f.script.deleteScriptByName('a script'),
    deleteUrl: (id) => `${AM}/scripts/${id}`,
  },
  {
    method: 'script.deleteScript',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.script.deleteScript(ids[0]),
    deleteUrl: (id) => `${AM}/scripts/${id}`,
  }
);

// ---- the custom nodes: the id that the tenant lists ends in -1, an odd one does not have to
const NODES = `${HOST}/json/node-designer/node-type`;
/** a good id that the tenant lists ends in -1 (a service name and the version) */
const listedNode = (id: string) =>
  id.startsWith('good-') || id.startsWith('bad-') ? `${id}-1` : id;
SCENARIOS.push(
  {
    method: 'authn.node.deleteCustomNodes',
    items: 3,
    entity: (id) => ({ _id: listedNode(id), displayName: `node ${id}` }),
    tenant: (entities) =>
      tenant([['GET', `${NODES}?_queryFilter=true`, { result: entities }]]),
    run: (f, _ids, onError) => f.authn.node.deleteCustomNodes(onError),
    deleteUrl: (id) => `${NODES}/${id}-1`,
  },
  {
    method: 'authn.node.deleteCustomNode (by the display name)',
    items: 1,
    byName: true,
    entity: (id) => ({ _id: id, displayName: 'a node' }),
    tenant: (entities) =>
      tenant([['GET', `${NODES}?_queryFilter=true`, { result: entities }]]),
    run: (f) => f.authn.node.deleteCustomNode(undefined, 'a node'),
    // the node that is found by its display name is deleted by the id that the tenant lists for it, as it is listed
    deleteUrl: (id) => `${NODES}/${id}`,
  },
  {
    method: 'authn.node.deleteCustomNode (by the id)',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.authn.node.deleteCustomNode(ids[0]),
    deleteUrl: (id) => `${NODES}/${id}-1`,
  }
);

// ---- the new-style mappings: the id is `mapping/` and the name that the configuration holds
const SYNC = `${IDM}/config/sync`;
/** the configuration entry of a new-style mapping: its id is not read, the library derives it from the name */
const mappingEntry = (name: string) => ({
  _id: `mapping/${name}`,
  name,
  source: 'managed/alpha_user',
  target: 'system/ldap/account',
});
const mappingRoutes = (entries: unknown[]): Route[] => [
  ['GET', SYNC, { _id: 'sync', mappings: [] }],
  [
    'GET',
    new RegExp(`^${escaped(IDM)}/config\\?_queryFilter=`),
    { result: entries },
  ],
];
SCENARIOS.push(
  {
    method: 'idm.mapping.deleteMappings',
    items: 3,
    entity: mappingEntry,
    tenant: (entities) => tenant(mappingRoutes(entities)),
    run: (f, _ids, onError) =>
      f.idm.mapping.deleteMappings(undefined, undefined, onError),
    deleteUrl: (id) => `${IDM}/config/mapping/${id}`,
  },
  {
    method: 'idm.mapping.deleteMapping',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.idm.mapping.deleteMapping(`mapping/${ids[0]}`),
    deleteUrl: (id) => `${IDM}/config/mapping/${id}`,
  }
);

// ---- the internal roles
const ROLES = `${IDM}/internal/role`;
SCENARIOS.push(
  {
    method: 'role.deleteInternalRoles',
    items: 3,
    entity: (id) => ({ _id: id }),
    tenant: (entities) =>
      tenant([
        [
          'GET',
          new RegExp(`^${escaped(ROLES)}\\?_queryFilter=true`),
          page(entities),
        ],
      ]),
    run: (f) => f.role.deleteInternalRoles(),
    deleteUrl: (id) => `${ROLES}/${id}`,
  },
  {
    method: 'role.deleteInternalRoleByName',
    items: 1,
    byName: true,
    entity: (id) => ({ _id: id, name: 'a role' }),
    tenant: (entities) =>
      tenant([
        [
          'GET',
          new RegExp(`^${escaped(ROLES)}\\?_queryFilter=`),
          page(entities),
        ],
      ]),
    run: (f) => f.role.deleteInternalRoleByName('a role'),
    deleteUrl: (id) => `${ROLES}/${id}`,
  },
  {
    method: 'role.deleteInternalRole',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.role.deleteInternalRole(ids[0]),
    deleteUrl: (id) => `${ROLES}/${id}`,
  }
);

// ---- the services
const SERVICES = `${AM}/realm-config/services`;
const serviceList = (entities: unknown[]): Route[] => [
  [
    'POST',
    `${SERVICES}?_action=nextdescendents`,
    {
      result: entities,
      resultCount: entities.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    },
  ],
];
SCENARIOS.push(
  {
    method: 'service.deleteFullServices',
    items: 3,
    entity: (id) => ({ _id: id, _type: { _id: 'a-type' } }),
    tenant: (entities) => tenant(serviceList(entities)),
    run: (f) => f.service.deleteFullServices(false),
    deleteUrl: (id) => `${SERVICES}/${id}`,
  },
  {
    method: 'service.deleteFullService',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.service.deleteFullService(ids[0], false),
    deleteUrl: (id) => `${SERVICES}/${id}`,
  },
  {
    method: 'service.deleteServiceNextDescendent',
    typed: true,
    items: 1,
    tenant: () =>
      tenant([
        [
          'POST',
          new RegExp(`^${escaped(SERVICES)}/[^?]*\\?_action=nextdescendents`),
          { result: [{ _id: 'an-id', _type: { _id: 'a-type' } }] },
        ],
      ]),
    run: (f, ids) =>
      f.service.deleteServiceNextDescendent(ids[0], 'an-id', false),
    deleteUrl: (id) => `${SERVICES}/${id}/a-type/an-id`,
  },
  {
    method: 'service.deleteServiceNextDescendents',
    typed: true,
    items: 1,
    tenant: () =>
      tenant([
        [
          'POST',
          new RegExp(`^${escaped(SERVICES)}/[^?]*\\?_action=nextdescendents`),
          { result: [{ _id: 'an-id', _type: { _id: 'a-type' } }] },
        ],
      ]),
    run: (f, ids) => f.service.deleteServiceNextDescendents(ids[0], false),
    deleteUrl: (id) => `${SERVICES}/${id}/a-type/an-id`,
  },
  {
    method: 'service.exportService',
    typed: true,
    items: 1,
    tenant: () => tenant([]),
    run: (f, ids) => f.service.exportService(ids[0], false),
    // a read: the id is in the path of the GET that reads the service
    deleteUrl: (id) => `${SERVICES}/${id}`,
    fails: (call) => call.method === 'GET' && call.url.includes(BAD),
  },
  {
    method: 'service.getFullServices',
    items: 3,
    entity: (id) => ({ _id: id, _type: { _id: 'a-type' } }),
    tenant: (entities) => tenant(serviceList(entities)),
    run: (f, _ids, onError) => f.service.getFullServices(false, onError),
    // a read: one GET for each service, and one request for its descendents
    deleteUrl: (id) => `${SERVICES}/${id}`,
    fails: (call) => call.method === 'GET' && call.url.includes(BAD),
  }
);

/** the requests that read or delete one object of a scenario (a delete, or the GET of a read) */
const writes = (scenario: Scenario, run: Run): string[] =>
  scenario.method === 'service.getFullServices' ||
  scenario.method === 'service.exportService'
    ? run.calls.filter((c) => c.method === 'GET').map((c) => c.url)
    : run.deletes;

describe.each(SCENARIOS.filter((s) => s.items === 3))(
  '$method: a listed id that is not a plain id is one failed item',
  (scenario) => {
    test.each(ODD_IDS)(
      'the id %j (%s) is treated like an item whose delete fails with HTTP 500, and nothing is requested for it',
      async (odd) => {
        const refused = await execute(
          scenario,
          [GOOD_FIRST, odd, GOOD_LAST],
          false
        );
        const failed = await execute(
          scenario,
          [GOOD_FIRST, BAD, GOOD_LAST],
          true
        );

        // not one request for the odd id, whatever the request is
        expect(refused.calls.some(({ url }) => url.includes(MARK))).toBe(false);
        // the refusal is in what the function reports, it says what an id has to be, and it does not hold the id
        const found = refusals(refused);
        expect(found.length).toBeGreaterThan(0);
        for (const refusal of found)
          expect(refusal.message).not.toContain(MARK);
        // the others are deleted or not, and the call reports the failure, exactly as for a request that failed
        expect(writes(scenario, refused).sort()).toEqual(
          writes(scenario, failed)
            .filter((url) => !url.includes(BAD))
            .sort()
        );
        expect(refused.rejected).toBe(failed.rejected);
        expect(failureCount(scenario, refused)).toBe(
          failureCount(scenario, failed)
        );
        expect(failureCount(scenario, refused)).toBeGreaterThan(0);
        // the good item first is always handled
        expect(
          writes(scenario, refused).includes(scenario.deleteUrl(GOOD_FIRST))
        ).toBe(true);
      }
    );

    test('plain ids send the requests that they always sent: one delete for each, at the same address', async () => {
      const run = await execute(
        scenario,
        [GOOD_FIRST, 'plain-two', GOOD_LAST],
        false
      );

      expect(run.rejected).toBe(false);
      expect(writes(scenario, run).sort()).toEqual(
        [GOOD_FIRST, 'plain-two', GOOD_LAST]
          .map((id) => scenario.deleteUrl(id))
          .sort()
      );
    });
  }
);

/** the ways that an object of a list can hold an id that no delete may use: each is one failed item, with no request for it */
/** the entity without its id: the other properties stay own properties of the hostile entity, so that only the id is odd */
const withoutId = (entity: Record<string, unknown>) => {
  const rest = { ...entity };
  delete rest._id;
  return rest;
};

const HOSTILE_ENTITIES: [string, Item][] = [
  ['an id that is a number', (e) => ({ ...e, _id: 7 })],
  ['an id that is a list', (e) => ({ ...e, _id: [e._id] })],
  [
    'an id that is an object with a toString that answers a good id',
    (e) => ({ ...e, _id: { toString: () => String(e._id) } }),
  ],
  [
    'an id that is a String object',
    // eslint-disable-next-line no-new-wrappers
    (e) => ({ ...e, _id: new String(String(e._id)) }),
  ],
  [
    `an id that is inherited and odd (it holds ${MARK})`,
    (e) =>
      Object.assign(
        Object.create({ _id: `${MARK}?${String(e._id)}` }),
        withoutId(e)
      ),
  ],
  [
    'an id that is inherited and good: only an own property counts',
    (e) => Object.assign(Object.create({ _id: e._id }), withoutId(e)),
  ],
  [
    'an id that is a getter that answers a good id: a getter is not run',
    (e) =>
      Object.defineProperty(withoutId(e), '_id', {
        enumerable: true,
        get: () => e._id,
      }),
  ],
  [
    'an id that is a getter that answers a good id the first time and an odd one after',
    (e) => {
      let reads = 0;
      return Object.defineProperty(withoutId(e), '_id', {
        enumerable: true,
        get: () => (reads++ === 0 ? e._id : `${MARK}?x`),
      });
    },
  ],
  [
    'an entry that is a revoked proxy',
    () => {
      const revoked = Proxy.revocable({}, {});
      revoked.revoke();
      return revoked.proxy;
    },
  ],
  [
    'an entry whose own property read throws (a proxy trap)',
    (e) =>
      new Proxy(
        { ...e },
        {
          getOwnPropertyDescriptor() {
            throw new Error(`${MARK} boom`);
          },
        }
      ),
  ],
  ['an entry that is not an object', () => `${MARK} not an object`],
  [
    'an id that is a getter that throws',
    (e) =>
      Object.defineProperty(withoutId(e), '_id', {
        enumerable: true,
        get: () => {
          throw new Error(`${MARK} boom`);
        },
      }),
  ],
];

/**
 * The entries that end the whole call, before the function reaches its first delete or after it deleted the entries before the
 * odd one: the code before this change ended the same way (the read of the list, or of the display name of the entry, touches
 * the entry and throws), and no request is made for the entry. The key is the name of the function, a bar and the entry; the
 * value is the plain ids that were deleted before the call ended.
 */
const ENTRY_ENDS_THE_CALL = new Map<string, string[]>([
  ['role.deleteInternalRoles | an id that is a getter that throws', []],
  ['script.deleteScripts | an entry that is a revoked proxy', []],
  ['role.deleteInternalRoles | an entry that is a revoked proxy', []],
  ['service.deleteFullServices | an entry that is a revoked proxy', []],
  ['service.getFullServices | an entry that is a revoked proxy', []],
  // the display name of every entry is read inside the loop, so the entries before the revoked proxy are deleted
  [
    'authn.node.deleteCustomNodes | an entry that is a revoked proxy',
    [GOOD_FIRST],
  ],
]);

/** the lists whose entries the function reads one by one, where a hostile entry reaches the delete */
const LIST_SCENARIOS_FOR_HOSTILE_ENTITIES = [
  'script.deleteScripts',
  'authn.node.deleteCustomNodes',
  'role.deleteInternalRoles',
  'service.deleteFullServices',
  'service.getFullServices',
];

describe.each(
  SCENARIOS.filter((s) =>
    LIST_SCENARIOS_FOR_HOSTILE_ENTITIES.includes(s.method)
  )
)('$method: an entry of the list that holds no usable id', (scenario) => {
  test.each(HOSTILE_ENTITIES)(
    'an entry with %s is one failed item, nothing is requested for it, and the others are handled',
    async (what, hostile) => {
      const run = await execute(
        scenario,
        [GOOD_FIRST, hostile, GOOD_LAST],
        false
      );

      expect(run.calls.some(({ url }) => url.includes(MARK))).toBe(false);
      const early = ENTRY_ENDS_THE_CALL.get(`${scenario.method} | ${what}`);
      if (early) {
        expect(run.rejected).toBe(true);
        expect(writes(scenario, run)).toEqual(
          early.map((id) => scenario.deleteUrl(id))
        );
        return;
      }
      const found = refusals(run);
      expect(found.length).toBeGreaterThan(0);
      for (const refusal of found) expect(refusal.message).not.toContain(MARK);
      expect(failureCount(scenario, run)).toBeGreaterThan(0);
      // the entry before it and the entry after it are handled, as they are when a request fails
      const handled = writes(scenario, run);
      expect(handled).toContain(scenario.deleteUrl(GOOD_FIRST));
      expect(handled).toContain(scenario.deleteUrl(GOOD_LAST));
      // and nothing was requested for the entry itself: the other two are all that was handled
      expect(handled).toHaveLength(2);
    }
  );
});

describe.each(SCENARIOS.filter((s) => s.byName && s.items === 1))(
  '$method: the entry that the lookup finds holds no usable id',
  (scenario) => {
    test.each(HOSTILE_ENTITIES)(
      'an entry with %s is refused, and nothing is deleted or requested for it',
      async (_what, hostile) => {
        const run = await execute(scenario, [hostile], false);

        expect(run.calls.some(({ url }) => url.includes(MARK))).toBe(false);
        expect(run.rejected).toBe(true);
        // not one delete: an id that is read as it comes (a getter, an inherited property) would be a good id here
        expect(writes(scenario, run)).toEqual([]);
        for (const refusal of refusals(run)) {
          expect(refusal.message).not.toContain(MARK);
        }
      }
    );
  }
);

/**
 * The id of a listed new-style mapping is not read from the entry: the library derives it from the name, `mapping/` and the name,
 * as text, and an id that the entry lists is replaced. So what is odd in an entry is its name, and the check is made on the
 * derived text that is sent.
 */
describe('idm.mapping.deleteMappings: the id of a listed mapping is derived from its name', () => {
  const scenario = SCENARIOS.find(
    (s) => s.method === 'idm.mapping.deleteMappings'
  );

  /** the entries whose `_id` is replaced by the derived id: the mapping is deleted at its derived address, once for each entry */
  const ID_IS_REPLACED = [
    'an id that is a number',
    'an id that is a list',
    'an id that is an object with a toString that answers a good id',
    'an id that is a String object',
    `an id that is inherited and odd (it holds ${MARK})`,
    'an id that is inherited and good: only an own property counts',
  ];

  test.each(HOSTILE_ENTITIES)('an entry with %s', async (what, hostile) => {
    const run = await execute(
      scenario,
      [GOOD_FIRST, hostile, GOOD_LAST],
      false
    );

    expect(run.calls.some(({ url }) => url.includes(MARK))).toBe(false);
    if (ID_IS_REPLACED.includes(what)) {
      // the listed id is never read: the entry is deleted at the address that its name makes
      expect(run.rejected).toBe(false);
      expect(run.deletes.sort()).toEqual(
        [GOOD_FIRST, GOOD_LAST, GOOD_LAST]
          .map((id) => scenario.deleteUrl(id))
          .sort()
      );
    } else {
      // an entry that cannot be given its derived id (a getter without a setter, a proxy, text) fails the read of the
      // mappings, before any delete, as it did before this change
      expect(run.rejected).toBe(true);
      expect(run.deletes).toEqual([]);
    }
  });

  /** the name is what the id is made of: [what is odd, the entry, the ids that are deleted, whether an item fails] */
  const NAMES: [string, Item, string[], boolean][] = [
    [
      'a name that is a number: the id is the text of the number',
      (e) => ({ ...e, name: 7 }),
      [GOOD_FIRST, '7', GOOD_LAST],
      false,
    ],
    [
      'a name that is a list that holds a good name: the id is the text of the list',
      (e) => ({ ...e, name: [e.name] }),
      [GOOD_FIRST, GOOD_LAST, GOOD_LAST],
      false,
    ],
    [
      'a name that is inherited and good: a read of the name finds it',
      (e) => {
        const rest = { ...e };
        delete rest.name;
        return Object.assign(Object.create({ name: e.name }), rest);
      },
      [GOOD_FIRST, GOOD_LAST, GOOD_LAST],
      false,
    ],
    [
      'a name that is a list that holds an odd name',
      (e) => ({ ...e, name: [`${MARK}?b`] }),
      [GOOD_FIRST, GOOD_LAST],
      true,
    ],
    [
      'a name that is an object with a toString that answers an odd name',
      (e) => ({ ...e, name: { toString: () => `${MARK};b` } }),
      [GOOD_FIRST, GOOD_LAST],
      true,
    ],
    [
      'a name that is inherited and odd',
      (e) => {
        const rest = { ...e };
        delete rest.name;
        return Object.assign(Object.create({ name: `${MARK}?b` }), rest);
      },
      [GOOD_FIRST, GOOD_LAST],
      true,
    ],
    [
      'a name that is a getter that answers an odd name the first time and a good one after',
      (e) => {
        const rest = { ...e };
        delete rest.name;
        let reads = 0;
        return Object.defineProperty(rest, 'name', {
          enumerable: true,
          get: () => (reads++ === 0 ? `${MARK}?b` : e.name),
        });
      },
      [GOOD_FIRST, GOOD_LAST],
      true,
    ],
  ];

  test.each(NAMES)('%s', async (_what, entry, deleted, itemFails) => {
    const run = await execute(scenario, [GOOD_FIRST, entry, GOOD_LAST], false);

    // what is checked is the text that is sent: an odd derived id is refused, a plain one is deleted
    expect(run.calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(run.deletes.sort()).toEqual(
      deleted.map((id) => scenario.deleteUrl(id)).sort()
    );
    expect(run.callbackErrors.length > 0 || run.rejected).toBe(itemFails);
    for (const refusal of refusals(run)) {
      expect(refusal.message).not.toContain(MARK);
    }
  });

  test('a name that is a getter that throws fails the read of the mappings, before any delete', async () => {
    const run = await execute(
      scenario,
      [
        GOOD_FIRST,
        (e) => {
          const rest = { ...e };
          delete rest.name;
          return Object.defineProperty(rest, 'name', {
            enumerable: true,
            get: () => {
              throw new Error(`${MARK} boom`);
            },
          });
        },
        GOOD_LAST,
      ],
      false
    );

    expect(run.rejected).toBe(true);
    expect(run.deletes).toEqual([]);
    expect(run.calls.some(({ url }) => url.includes(MARK))).toBe(false);
  });
});

describe.each(
  SCENARIOS.filter(
    (s) =>
      s.items === 3 &&
      (LIST_SCENARIOS_FOR_HOSTILE_ENTITIES.includes(s.method) ||
        s.method === 'idm.mapping.deleteMappings') &&
      s.method !== 'authn.node.deleteCustomNodes'
  )
)('$method: a list with a hole in it', (scenario) => {
  test('the hole is skipped, the other two entries are handled, and no request is made for the hole', async () => {
    calls.length = 0;
    const sparse: unknown[] = [];
    sparse[0] = scenario.entity?.(GOOD_FIRST);
    sparse[2] = scenario.entity?.(GOOD_LAST);
    script = scenario.tenant(sparse);
    const errors: Failure[] = [];

    await scenario.run(cloud, [], (e) => {
      if (e) errors.push(e);
    });

    expect(errors).toEqual([]);
    const handled = writes(scenario, {
      calls: [...calls],
      deletes: calls.filter((c) => c.method === 'DELETE').map((c) => c.url),
    } as Run);
    expect(handled.sort()).toEqual(
      [GOOD_FIRST, GOOD_LAST].map((id) => scenario.deleteUrl(id)).sort()
    );
  });
});

describe('a list with a hole in it, where the display name of every entry is read', () => {
  test('authn.node.deleteCustomNodes: the call ends with the error of the read, after the entry before the hole was deleted, as it did before this change', async () => {
    const scenario = SCENARIOS.find(
      (s) => s.method === 'authn.node.deleteCustomNodes'
    );
    calls.length = 0;
    const sparse: unknown[] = [];
    sparse[0] = scenario.entity?.(GOOD_FIRST);
    sparse[2] = scenario.entity?.(GOOD_LAST);
    script = scenario.tenant(sparse);

    const error = await scenario
      .run(cloud, [], () => undefined)
      .then(
        () => undefined,
        (e: unknown) => e as Error
      );

    expect(error).toBeInstanceOf(TypeError);
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(
      calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)
    ).toEqual([scenario.deleteUrl(GOOD_FIRST)]);
  });

  test.each([
    ['script.deleteScriptByName', true],
    ['role.deleteInternalRoleByName', true],
    ['authn.node.deleteCustomNode (by the display name)', false],
  ])(
    '%s with a hole before the entry that it finds: it finds the entry: %s',
    async (method, finds) => {
      const scenario = SCENARIOS.find((s) => s.method === method);
      calls.length = 0;
      const sparse: unknown[] = [];
      sparse[1] = scenario.entity?.(GOOD_LAST);
      script = scenario.tenant(sparse);

      const run = await scenario
        .run(cloud, [], () => undefined)
        .then(
          () => true,
          () => false
        );

      expect(run).toBe(finds);
      expect(
        calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)
      ).toEqual(finds ? [scenario.deleteUrl(GOOD_LAST)] : []);
      expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    }
  );
});

describe.each(SCENARIOS.filter((s) => s.items === 1))(
  '$method: an id that the tenant lists, or that a caller gives, and that is not a plain id is refused',
  (scenario) => {
    test.each(ODD_IDS)(
      'the id %j (%s) is refused before any request is made for it, as a delete that fails with HTTP 500 is',
      async (odd) => {
        const refused = await execute(scenario, [odd], false);
        const failed = await execute(scenario, [BAD], true);

        expect(refused.calls.some(({ url }) => url.includes(MARK))).toBe(false);
        expect(writes(scenario, refused)).toEqual([]);
        expect(refused.rejected).toBe(true);
        expect(refused.rejected).toBe(failed.rejected);
        const found = refusals(refused);
        expect(found.length).toBeGreaterThan(0);
        for (const refusal of found)
          expect(refusal.message).not.toContain(MARK);
        expect(failureCount(scenario, refused)).toBe(
          failureCount(scenario, failed)
        );
      }
    );

    test('a plain id sends the request that it always sent', async () => {
      const run = await execute(scenario, ['a-plain-id'], false);

      expect(run.rejected).toBe(false);
      expect(writes(scenario, run)).toEqual([scenario.deleteUrl('a-plain-id')]);
    });

    test('a very long id, an id of letters that are not ASCII and an id with a colon send the request that they always sent (the length is not part of the rule)', async () => {
      for (const id of ['a'.repeat(2000), 'é€😀', 'a:b']) {
        const run = await execute(scenario, [id], false);

        expect(run.rejected).toBe(false);
        expect(writes(scenario, run)).toEqual([scenario.deleteUrl(id)]);
      }
    });
  }
);

describe('an id that is not text is refused, and is never written into the path as text', () => {
  const NOT_TEXT: [string, unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['an empty object', {}],
    ['a number', 42],
    ['a list', ['a']],
    [
      'an object with a toString that answers a good id',
      { toString: () => 'a' },
    ],
  ];

  describe.each([
    ['script.deleteScript', (f: Frodo, id: never) => f.script.deleteScript(id)],
    [
      'service.deleteFullService',
      (f: Frodo, id: never) => f.service.deleteFullService(id),
    ],
    [
      'role.deleteInternalRole',
      (f: Frodo, id: never) => f.role.deleteInternalRole(id),
    ],
  ])('%s', (_name, call) => {
    test.each(NOT_TEXT)('%s sends nothing', async (_what, value) => {
      calls.length = 0;
      script = undefined;

      await expect(call(cloud, value as never)).rejects.toBeInstanceOf(
        FrodoError
      );
      expect(calls).toEqual([]);
    });
  });
});

/**
 * The write paths are not covered by the decision: the id of a service that an import writes comes from the file, and the file sets
 * have their own rule. What follows is the one place where the two meet, shown so that nobody is surprised: the clean step of an
 * import deletes first, so it is refused with the id, and an import without it writes the id as the file holds it.
 */
describe('importService with an id that holds a semicolon: the delete that comes first is refused, the write is not checked', () => {
  const ID = `${MARK};b`;
  const importData = {
    service: { [ID]: { _id: ID, _type: { _id: ID }, location: 'alpha' } },
  } as never;

  test('with clean, the call fails at the delete and sends nothing', async () => {
    calls.length = 0;
    script = undefined;

    await expect(
      cloud.service.importService(ID, importData, {
        clean: true,
        global: false,
        realm: true,
      })
    ).rejects.toBeInstanceOf(FrodoError);

    expect(calls).toEqual([]);
  });

  test('without clean, the write is sent with the id as the file holds it: this is the known gap of the write paths', async () => {
    calls.length = 0;
    script = undefined;

    await cloud.service.importService(ID, importData, {
      clean: false,
      global: false,
      realm: true,
    });

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `PUT ${SERVICES}/${ID}`,
    ]);
  });
});

describe('service.deleteServiceNextDescendents with a result callback and an id that is not a plain id', () => {
  test.each(ODD_IDS)(
    'the id %j (%s) is refused: the function throws, the callback is not called, and nothing is requested',
    async (odd) => {
      calls.length = 0;
      script = undefined;
      const callback = jest.fn();

      await expect(
        cloud.service.deleteServiceNextDescendents(odd, false, callback)
      ).rejects.toBeInstanceOf(FrodoError);

      expect(callback).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    }
  );
});

describe('the functions that take the id from a caller and not from a list', () => {
  test.each([
    ['script.deleteScript', (f: Frodo) => f.script.deleteScript('')],
    [
      'authn.node.deleteCustomNode',
      (f: Frodo) => f.authn.node.deleteCustomNode('', ''),
    ],
    ['role.deleteInternalRole', (f: Frodo) => f.role.deleteInternalRole('')],
    [
      'service.deleteFullService',
      (f: Frodo) => f.service.deleteFullService(''),
    ],
  ])('%s with an empty id fails and sends nothing', async (_name, call) => {
    calls.length = 0;
    script = undefined;
    await expect(call(cloud)).rejects.toBeInstanceOf(FrodoError);
    expect(calls).toEqual([]);
  });

  test('deleteCustomNode adds the version suffix to a service name after the check: a name that is plain stays plain', async () => {
    calls.length = 0;
    script = undefined;
    await cloud.authn.node.deleteCustomNode('MyNode');
    await cloud.authn.node.deleteCustomNode('MyNode-1');

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `DELETE ${NODES}/MyNode-1`,
      `DELETE ${NODES}/MyNode-1`,
    ]);
  });

  test('a service id of the federation family keeps its slash: it is read and deleted at its address', async () => {
    calls.length = 0;
    script = undefined;
    await cloud.service.deleteFullService('federation/common', true);

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${HOST}/json/global-config/services/federation/common?_action=nextdescendents`,
      `DELETE ${HOST}/json/global-config/services/federation/common`,
    ]);
  });
});

describe('a function without a result callback stops at the first failed item, as it does for a request that failed', () => {
  test('deleteScripts: nothing is requested for the odd one, and the item after it is not tried', async () => {
    const scenario = SCENARIOS.find((s) => s.method === 'script.deleteScripts');
    calls.length = 0;
    script = scenario.tenant([
      scriptEntity(GOOD_FIRST),
      scriptEntity(`${MARK}?b`),
      scriptEntity(GOOD_LAST),
    ]);

    const error = (await cloud.script
      .deleteScripts()
      .catch((e: unknown) => e)) as Failure;

    expect(error).toBeInstanceOf(FrodoError);
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(
      calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)
    ).toEqual([`${AM}/scripts/${GOOD_FIRST}`]);
    expect(chain(error).some((e) => REFUSAL.test(e.message))).toBe(true);
  });
});
