/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.optionalParameters
 *
 * A capability of the MCP server whose descriptor lists a parameter as optional has to work when a caller leaves it out
 * (https://github.com/rockcarver/frodo-lib/issues/1288). Two things can go wrong, and the tests below look for both through the
 * runtime, against a loopback server that records every request:
 *
 *  - the descriptor lists the parameter as required, although its own text says it defaults or is optional: the runtime refuses
 *    the call before the library is reached. A table names the 28 capabilities whose parameters were repaired and the
 *    parameters that a caller leaves out; each is called with the other required arguments and has to reach the library.
 *  - the library puts the missing value into the path of a request (`.../undefined`). Every capability that has an optional
 *    parameter is called with its required arguments only, one shard for each domain, and no request may carry `undefined`,
 *    `null` or `[object Object]` in its path.
 *
 * The sweep calls the capabilities with dummy values taken from the examples and the types of the descriptor, and the server
 * answers every request with an object that has the fields that the libraries read (`_id`, `name`, `entityId`, ...). A capability
 * that fails on such an answer is a failed invocation, not a failed test: only a refusal by the runtime for a missing argument,
 * a request with a missing value in its path, and a call that does not end are failures. A guard on the sockets refuses every
 * connection to a host that is not the loopback server, and a test says that none was tried.
 * Unit test: a loopback server answers, no recordings, no tenant.
 */
import '../index';
import net from 'net';
import { frodo } from '../lib/FrodoLib';
import Constants from '../shared/Constants';
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type {
  McpCapabilityDescriptor,
  McpCapabilityParameter,
} from './CapabilityTypes';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const byId = new Map(
  inventory.map((capability) => [capability.id, capability])
);

/** an object with the fields that the libraries read from an answer, also the page that a list is read from */
const RICH = {
  _id: 'id-1',
  id: 'id-1',
  name: 'n1',
  location: 'hosted',
  entityId: 'e1',
  entityID: 'e1',
  secretId: 'secret.id.one',
  api_key_id: 'k1',
  policySetName: 'ps1',
  applicationName: 'ps1',
  _type: { _id: 'T' },
};
const ANSWER = {
  ...RICH,
  result: [RICH],
  resultCount: 1,
  pagedResultsCookie: null,
  totalPagedResults: 1,
};

/** a request path that carries a value that was not there */
const MISSING_VALUE = /undefined|\[object Object\]|\/null(\/|\?|$)/;

/** what the runtime says when it refuses a call for its arguments, before the library is reached */
const REFUSED_BY_THE_RUNTIME =
  /missing required named argument|requires arguments|requires namedArgs|requires positionalArgs|does not accept/;

let loopback: Loopback;
const blockedHosts: string[] = [];
const realConnect = net.Socket.prototype.connect;

beforeAll(async () => {
  // a connection to any host but the loopback server is refused and remembered
  net.Socket.prototype.connect = function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const first = args[0] as { host?: string } | number | string | undefined;
    const host =
      typeof first === 'object' && first
        ? (first.host ?? 'localhost')
        : ((args[1] as string | undefined) ?? 'localhost');
    if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
      blockedHosts.push(host);
      throw new Error(`blocked connection to ${host}`);
    }
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  loopback = await startLoopback('cloud', {
    answer: ANSWER,
    // every scope that the library knows, so that a call is not stopped by the check of the scopes before its request
    scope: Object.values(Constants.AVAILABLE_SCOPES).join(' '),
  });
});

afterAll(async () => {
  net.Socket.prototype.connect = realConnect;
  await loopback.close();
});

beforeEach(() => {
  loopback.seen.length = 0;
});

/** a value for a parameter: its first example, else one that fits its type */
function dummy(parameter: McpCapabilityParameter): unknown {
  if (parameter.examples?.length) return parameter.examples[0];
  const type = parameter.type ?? 'string';
  const literal = type.match(/'([^']+)'/);
  if (literal) return literal[1];
  if (/url/i.test(parameter.name)) return loopback.host;
  if (/^string\[\]|\[\]$/.test(type)) return [];
  if (
    type.startsWith('Record') ||
    type === 'object' ||
    type.startsWith('{') ||
    /Skeleton|Interface/.test(type)
  ) {
    return { ...RICH };
  }
  if (type.includes('boolean')) return false;
  if (type.includes('number')) return 1;
  if (/id$/i.test(parameter.name)) return 'id-1';
  return 'x1';
}

/** the arguments of a call that gives the named parameters and nothing else */
function argumentsFor(
  capability: McpCapabilityDescriptor,
  given: McpCapabilityParameter[]
): { namedArgs: Record<string, unknown>; positionalArgs?: unknown[] } {
  if (capability.argumentMode === 'positional') {
    return {
      namedArgs: {},
      positionalArgs: given
        .slice()
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map(dummy),
    };
  }
  return {
    namedArgs: Object.fromEntries(given.map((p) => [p.name, dummy(p)])),
  };
}

/** one call through the runtime that ends, or does not end, within the time */
async function callIt(
  capability: McpCapabilityDescriptor,
  given: McpCapabilityParameter[],
  milliseconds = 15000
) {
  const { namedArgs, positionalArgs } = argumentsFor(capability, given);
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    loopback.invoke(capability.id, namedArgs, { positionalArgs }),
    new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), milliseconds);
    }),
  ]);
  clearTimeout(timer);
  return outcome;
}

/**
 * The capabilities that put a value of the answer into the path of the next request, where the answer of this server has
 * none: a request with a missing value in its path is what the fake makes of them, and no tenant would, so the sweep does not
 * count it. The reason says which value. The test below the sweep fails for an entry whose request has no missing value any more.
 */
const FAKE_ANSWER_HAS_NO_VALUE: Record<string, string> = {
  'cloud.telemetry.deleteTelemetry':
    'deletes each exporter of the answer by its `id`, and the exporters of the answer of this server are plain values with none',
  'cloud.iga.workflow.exportWorkflow':
    'exports the request form of each assignment of the answer by its `formId`, and the answer of this server has no such field',
};

/** what is wrong with a call, one line each; empty when the call is right */
function problemsOf(
  capability: McpCapabilityDescriptor,
  outcome: Awaited<ReturnType<typeof callIt>>,
  requests: string[]
): string[] {
  const problems: string[] = [];
  if (outcome === 'timeout') {
    problems.push(`${capability.id}: the call did not end`);
  } else if (
    !outcome.ok &&
    REFUSED_BY_THE_RUNTIME.test(outcome.error.message)
  ) {
    problems.push(
      `${capability.id}: refused by the runtime: ${outcome.error.message}`
    );
  }
  if (capability.id in FAKE_ANSWER_HAS_NO_VALUE) return problems;
  for (const request of requests.filter((r) => MISSING_VALUE.test(r))) {
    problems.push(`${capability.id}: ${request}`);
  }
  return problems;
}

/**
 * The capabilities that are not called by the sweep, as `<capability id>` or `<domain>.` with the reason. A domain that
 * works on the login or the state of the instance is not a call to a tenant.
 */
const NOT_SWEPT: Record<string, string> = {
  'login.':
    'logs in to the instance or reads the state of its login, which the loopback instance replaces',
  'info.':
    'reads the state of the instance and its versions, not a call to a tenant',
  'app.template.listTemplates':
    'reads the catalog of the templates from a public host, which is not the loopback server',
  'app.template.readTemplate':
    'reads the catalog of the templates from a public host, which is not the loopback server',
  'admin.trainAA':
    'logs in many times in a loop to train an analytics model, which takes longer than a unit test may',
  'idm.connector.enableConnector':
    'waits until the connector reports that it is ready, and the loopback server never says so',
};
const isSwept = (id: string) =>
  !Object.keys(NOT_SWEPT).some((entry) =>
    entry.endsWith('.') ? id.startsWith(entry) : id === entry
  );

describe('the entries of NOT_SWEPT', () => {
  test('each names a domain or a capability that exists, and gives a reason', () => {
    for (const [entry, reason] of Object.entries(NOT_SWEPT)) {
      const exists = entry.endsWith('.')
        ? inventory.some((capability) => capability.id.startsWith(entry))
        : byId.has(entry);
      expect([entry, exists]).toEqual([entry, true]);
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});

/**
 * The 28 capabilities whose parameters were repaired and the parameters that a caller leaves out: a parameter whose text says
 * "Default: false" or "Optional" (`globalConfig`, `fields`, `scriptId` and `scriptName`), the type of a secret store that is
 * looked up when it is left out, and the id of an admin federation provider that is taken from its data. It is stated here on
 * purpose, not read from the descriptor: the call gives every parameter that is required, apart from these, so that a
 * descriptor that lists one of them as required is refused by the runtime and the test fails.
 */
const LEFT_OUT: Record<string, string[]> = {
  'agent.exportAgent': ['globalConfig'],
  'agent.exportAgents': ['globalConfig'],
  'agent.importAgent': ['globalConfig'],
  'agent.importAgents': ['globalConfig'],
  'agent.readAgent': ['globalConfig'],
  'agent.readAgents': ['globalConfig'],
  'authn.settings.exportAuthenticationSettings': ['globalConfig'],
  'authn.settings.importAuthenticationSettings': ['globalConfig'],
  'authn.settings.readAuthenticationSettings': ['globalConfig'],
  'authn.settings.updateAuthenticationSettings': ['globalConfig'],
  'cloud.adminFed.createAdminFederationProvider': ['providerId'],
  'idm.managedSystem.readManagedSystemObject': ['fields'],
  'script.importScripts': ['scriptId', 'scriptName'],
  'secretStore.createSecretStoreMapping': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.deleteSecretStore': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.deleteSecretStoreMapping': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.deleteSecretStoreMappings': [
    'secretStoreTypeId',
    'globalConfig',
  ],
  'secretStore.deleteSecretStores': ['globalConfig'],
  'secretStore.exportSecretStore': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.exportSecretStores': ['globalConfig'],
  'secretStore.importSecretStores': ['globalConfig'],
  'secretStore.readSecretStore': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.readSecretStoreMapping': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.readSecretStoreMappings': ['secretStoreTypeId', 'globalConfig'],
  'secretStore.readSecretStoreSchema': ['globalConfig'],
  'secretStore.readSecretStores': ['globalConfig'],
  'secretStore.updateSecretStore': ['globalConfig'],
  'secretStore.updateSecretStoreMapping': ['secretStoreTypeId', 'globalConfig'],
};

describe('a call that leaves out the parameters that the text calls optional', () => {
  test('the table names 28 capabilities and every parameter of it exists', () => {
    expect(Object.keys(LEFT_OUT)).toHaveLength(28);
    for (const [id, names] of Object.entries(LEFT_OUT)) {
      const parameters = byId.get(id)?.parameters ?? [];
      for (const name of names) {
        expect([id, name, parameters.some((p) => p.name === name)]).toEqual([
          id,
          name,
          true,
        ]);
      }
    }
  });

  test.each(Object.entries(LEFT_OUT))(
    '%s: a call with the other required arguments reaches the library, with no missing value in a path',
    async (id, leftOut) => {
      const capability = byId.get(id) as McpCapabilityDescriptor;
      const given = (capability.parameters ?? []).filter(
        (parameter) =>
          // the required parameters, apart from the ones that the table leaves out: a descriptor that still lists
          // one of them as required is refused
          (parameter.required || leftOut.includes(parameter.name)) &&
          !leftOut.includes(parameter.name)
      );
      const outcome = await callIt(capability, given);
      expect(problemsOf(capability, outcome, loopback.seen)).toEqual([]);
    }
  );

  test.each([
    ['cloud.env.csr.createCSR2', 'algorithm'],
    ['theme.updateThemes', 'themeMap'],
  ])(
    '%s: %s stays required, and a call without it is refused before the library is reached',
    async (id, name) => {
      const capability = byId.get(id) as McpCapabilityDescriptor;
      const given = (capability.parameters ?? []).filter(
        (parameter) => parameter.name !== name
      );
      const outcome = await callIt(capability, given);
      expect(outcome).not.toBe('timeout');
      if (outcome === 'timeout' || outcome.ok) {
        throw new Error(`${id} was not refused`);
      }
      expect(outcome.error.message).toMatch(
        new RegExp(`missing required named argument\\(s\\): ${name}`)
      );
      expect(loopback.seen).toEqual([]);
    }
  );
});

describe('the facade functions of the parameters that the text calls "Default: false"', () => {
  // A parameter with a default has a function length that stops in front of it, so the facade function of a parameter that
  // may be left out declares the default instead of passing `undefined` on.
  test.each(
    Object.entries(LEFT_OUT).filter(([, names]) =>
      names.includes('globalConfig')
    )
  )('%s declares the default of globalConfig', (id) => {
    const capability = byId.get(id) as McpCapabilityDescriptor;
    const position = capability.parameters?.find(
      ({ name }) => name === 'globalConfig'
    )?.position as number;
    const method = id
      .split('.')
      .reduce<any>((node, segment) => node?.[segment], frodo);
    expect(typeof method).toBe('function');
    expect(method.length).toBeLessThanOrEqual(position);
  });
});

/**
 * The number of swept capabilities that sent at least one request to the loopback server, measured on 2026-12-10: 188 of 259.
 * The others end before a request (a dummy input that the library refuses, a deployment that does not support the call, a
 * call that needs a key), and for them the check of the paths has nothing to look at. A sweep that reaches the server with far
 * fewer capabilities checks far less, and no assertion would say so: this floor does.
 * To raise it, take the number that the failure message of the test below the sweep prints for a run that you trust, and put a
 * little less than it here. To lower it, find out first which capabilities stopped reaching the server: the message lists the
 * ones that did not, and a lower floor that hides them hides the check for them.
 */
const FLOOR_OF_CAPABILITIES_THAT_REACH_THE_SERVER = 180;

describe('every capability that has an optional parameter, called with its required arguments only', () => {
  const candidates = inventory.filter(
    (capability) =>
      isSwept(capability.id) &&
      (capability.parameters ?? []).some((parameter) => !parameter.required)
  );
  const domains = [...new Set(candidates.map(({ domain }) => domain))].sort();
  /** the capabilities that were called, and the ones of them that sent a request, by the shards below */
  const called = new Set<string>();
  const reachedServer = new Set<string>();

  test('the sweep covers a large part of the registry', () => {
    // the registry has 774 capabilities and a third of them have an optional parameter; a sweep that sees far fewer than
    // that is not looking at the registry any more
    expect(candidates.length).toBeGreaterThan(200);
    expect(domains.length).toBeGreaterThan(10);
  });

  test('there is one shard for each domain of the registry that has a capability to sweep', () => {
    // the domain is the first segment of the id; it is computed here a second way, so that a shard list that skips a domain
    // is not read as the list of the domains
    const firstSegments = inventory
      .filter(
        (capability) =>
          isSwept(capability.id) &&
          (capability.parameters ?? []).some((parameter) => !parameter.required)
      )
      .map(({ id }) => id.split('.')[0]);
    expect(domains).toEqual([...new Set(firstSegments)].sort());
  });

  test.each(domains)(
    'the domain %s: no request has a missing value in its path',
    async (domain) => {
      const problems: string[] = [];
      const inTheDomain = candidates.filter((c) => c.domain === domain);
      for (const capability of inTheDomain) {
        loopback.seen.length = 0;
        const required = (capability.parameters ?? []).filter(
          ({ required }) => required
        );
        const outcome = await callIt(capability, required);
        called.add(capability.id);
        if (loopback.seen.length > 0) reachedServer.add(capability.id);
        problems.push(...problemsOf(capability, outcome, loopback.seen));
      }
      expect(problems).toEqual([]);
      expect(inTheDomain.every(({ id }) => called.has(id))).toBe(true);
    },
    120000
  );

  test('enough of the swept capabilities reach the server, so that the check of the paths looks at them', () => {
    // a run that selects single shards cannot say it; the whole run does
    if (called.size < candidates.length) return;
    const notReached = candidates
      .filter(({ id }) => !reachedServer.has(id))
      .map(({ id }) => id);
    const enough =
      reachedServer.size >= FLOOR_OF_CAPABILITIES_THAT_REACH_THE_SERVER;
    expect(
      enough
        ? 'enough'
        : `only ${reachedServer.size} of ${candidates.length} reached the server, the floor is ${FLOOR_OF_CAPABILITIES_THAT_REACH_THE_SERVER}; not reached: ${notReached.join(', ')}`
    ).toBe('enough');
  });
});

describe('the sweep itself', () => {
  describe('what counts as a problem of a call', () => {
    const capability = {
      id: 'sample.readSomething',
    } as McpCapabilityDescriptor;
    const refused = (message: string) =>
      ({ ok: false, error: new Error(message) }) as any;

    test.each([
      'MCP runtime error: descriptor x is missing required named argument(s): a',
      'MCP runtime error: descriptor x requires namedArgs.',
      'MCP runtime error: descriptor x requires positionalArgs in the documented order.',
      'MCP runtime error: descriptor x does not accept semanticTarget',
    ])('a refusal by the runtime is a problem: %s', (message) => {
      const problems = problemsOf(capability, refused(message), []);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('refused by the runtime');
    });

    test('a call that did not end is a problem', () => {
      expect(problemsOf(capability, 'timeout', [])).toEqual([
        'sample.readSomething: the call did not end',
      ]);
    });

    test.each([
      'GET /openidm/managed/alpha_user/undefined',
      'DELETE /environment/telemetry/id/null',
      'GET /openidm/config/null?_fields=*',
      'GET /am/json/realms/root/[object Object]',
    ])(
      'a request that carries a missing value in its path is a problem: %s',
      (request) => {
        const problems = problemsOf(capability, { ok: true, value: {} }, [
          'GET /openidm/managed/alpha_user?_queryFilter=true',
          request,
        ]);
        expect(problems).toEqual([`sample.readSomething: ${request}`]);
      }
    );

    test('a failed invocation of the library, and requests without a missing value, are not problems', () => {
      expect(
        problemsOf(
          capability,
          refused("MCP runtime error: failed invoking 'sample.readSomething'"),
          ['GET /openidm/managed/alpha_user/id-1', 'GET /nullable/path']
        )
      ).toEqual([]);
    });

    test('a capability of FAKE_ANSWER_HAS_NO_VALUE is not held to the check of the paths, but it is held to the refusal', () => {
      const exempt = {
        id: 'cloud.telemetry.deleteTelemetry',
      } as McpCapabilityDescriptor;
      expect(
        problemsOf(exempt, { ok: true, value: {} }, [
          'DELETE /environment/telemetry/id/undefined',
        ])
      ).toEqual([]);
      expect(
        problemsOf(
          exempt,
          refused('descriptor x is missing required named argument(s): a'),
          []
        )
      ).toHaveLength(1);
    });
  });

  test.each(Object.entries(FAKE_ANSWER_HAS_NO_VALUE))(
    '%s: the answer of this server still leaves a missing value in a path, so the entry is still needed',
    async (id) => {
      const capability = byId.get(id) as McpCapabilityDescriptor;
      const required = (capability.parameters ?? []).filter(
        ({ required }) => required
      );
      await callIt(capability, required);
      expect(loopback.seen.filter((r) => MISSING_VALUE.test(r))).not.toEqual(
        []
      );
    }
  );

  test.each([
    'agent.readAgents',
    'idm.managed.readManagedObjects',
    'script.readScripts',
    'secretStore.readSecretStores',
  ])(
    '%s: a call with its required arguments reaches the server and is answered',
    async (id) => {
      const capability = byId.get(id) as McpCapabilityDescriptor;
      const required = (capability.parameters ?? []).filter(
        ({ required }) => required
      );
      const outcome = await callIt(capability, required);
      expect(outcome).not.toBe('timeout');
      expect(loopback.seen.length).toBeGreaterThan(0);
    }
  );
});

describe('the sockets', () => {
  test('no call of this file tried a connection to a host that is not the loopback server', () => {
    expect(blockedHosts).toEqual([]);
  });
});
