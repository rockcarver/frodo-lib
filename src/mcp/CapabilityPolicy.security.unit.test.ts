/**
 * Which security capabilities each built-in policy preset and each profile of the MCP server offers, who may call them,
 * and which inputs are refused.
 *
 * Run with:
 *
 *        npm run test:only -- src/mcp/CapabilityPolicy.security
 *
 * The decision is
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/0034-a-security-capability-on-mcp-takes-a-fixed-list-of-inputs-returns-a-bounded-view-and-writes-nothing.md
 * (a security capability on MCP takes a fixed list of inputs, returns a bounded view and writes nothing). `find`,
 * `checks.status` and `checks.load` are offered. `scan` has its complete reviewed entry and stays excluded, because its full
 * result holds the tenant host and the next baseline; this file switches it on for itself, in `beforeAll`, and back off in
 * `afterAll` (jest gives every test file its own copy of the modules), so that its presets, its profile and its pins run
 * through the real inventory and the real runtime. The seven capabilities that stay out are never in an inventory.
 *
 * `find` needs its realm: an input without one is refused before the library runs, so that the library never lists the realms
 * of the deployment on behalf of an MCP client (the error text of that read holds the tenant host).
 *
 * The four are `special`, so only the dispatch tool that may mutate runs them, and the presets that take special
 * capabilities offer them. No tenant and no recording: the method behind a capability is a fake that records its
 * arguments, except where a result is read (the last block), which calls the library functions that read no tenant.
 */
import { jest } from '@jest/globals';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { frodo } from '../lib/FrodoLib';
import { CAPABILITY_META } from './CapabilityMetadata';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityDescriptor } from './CapabilityTypes';
import { createMcpService, type McpService } from './McpService';
import { listAllMcpProfiles } from './ProfileRegistry';
import type { McpToolExecutionResult } from './ToolRuntime';

type Handler = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

/** The capabilities that an MCP client can call. */
const OFFERED = [
  'security.checks.load',
  'security.checks.status',
  'security.find',
];
const SCAN = 'security.scan';
/** What this file switches on: the offered ones and scan. */
const SWITCHED_ON = [...OFFERED, SCAN].sort();
/** The capabilities that stay out of every inventory. */
const STAY_OUT = [
  'security.describe',
  'security.checks.validate',
  'security.baseline.compare',
  'security.baseline.accept',
  'security.mitigate.plan',
  'security.mitigate.apply',
  'security.mitigate.revert',
];
const PRESETS = ['read-only', 'agentic', 'standard', 'admin'] as const;

/** The keys of `options` that each capability takes, and no other. */
const ALLOWED: Record<string, string[]> = {
  [SCAN]: ['realm', 'components', 'checks', 'families', 'findingIds'],
  'security.find': ['realm'],
  'security.checks.status': [],
  'security.checks.load': [],
};
/** A finding id in the shape of the ones that a scan prints. */
const FINDING_ID = 'SEC-ATH-1F2E3D4C';
/** The keys that could weaken a scan or change what a caller reads from it, and the names that an object inherits. */
const FORBIDDEN = [
  'layers',
  'policy',
  'profile',
  'asOf',
  'versions',
  'mode',
  'allowCustomMitigations',
  'allowCustomAutomatic',
  'baseline',
  'now',
  'readSource',
  'listers',
  'readRealms',
  'timeoutMs',
  'failOn',
  'strictCatalogue',
  'pruneBaseline',
  '__proto__',
  'constructor',
  'prototype',
];
/** Every key of `options` that any of the four takes, so that a key of another capability is refused too. */
const EVERY_KEY = [
  ...new Set([...FORBIDDEN, ...Object.values(ALLOWED).flat()]),
];

const shipped = CAPABILITY_META[SCAN].excluded;
let inventory: McpCapabilityDescriptor[];
let service: McpService;
let currentFake: unknown;
/** The tier that the fake state of the next call reports for the caller. */
let callerTier: 'full-trust' | 'delegated' = 'full-trust';

beforeAll(() => {
  // the shipped state: scan is excluded, so that nothing below could pass by accident
  expect(shipped).toBe(true);
  CAPABILITY_META[SCAN].excluded = false;
  inventory = buildCapabilityInventory(frodo, { includeUtils: false });
  service = createMcpService(frodo, {
    policyPreset: 'admin',
    inventoryOptions: { includeUtils: false },
    runtimeOptions: {
      resolveFrodoForRequest: () => currentFake as never,
    },
  });
});

afterAll(() => {
  CAPABILITY_META[SCAN].excluded = shipped;
});

const securityIds = (descriptors: McpCapabilityDescriptor[]): string[] =>
  descriptors
    .map((descriptor) => descriptor.id)
    .filter((id) => id.startsWith('security.'))
    .sort();

/** The ids of `ids` that a preset offers out of the inventory. */
const offered = (preset: (typeof PRESETS)[number], ids: string[]): string[] =>
  securityIds(
    applyCapabilityPolicy(
      inventory.filter((descriptor) => ids.includes(descriptor.id)),
      MCP_POLICY_PRESETS[preset]
    )
  );

describe('the security capabilities in the inventory', () => {
  test('T1: the offered ones and scan are there, each special and a read that changes nothing', () => {
    expect(securityIds(inventory)).toEqual(SWITCHED_ON);
    for (const id of SWITCHED_ON) {
      expect(
        inventory.find((descriptor) => descriptor.id === id)
      ).toMatchObject({
        operationType: 'special',
        mutating: false,
        riskClass: 'low',
        trustTier: 'full-trust',
        annotations: { readOnlyHint: true, destructiveHint: false },
      });
    }
  });

  test('T1: the seven that stay out are in no inventory, whatever the preset', () => {
    const ids = new Set(inventory.map((descriptor) => descriptor.id));
    for (const id of STAY_OUT) expect(ids.has(id)).toBe(false);
  });
});

describe('the presets', () => {
  test('T2: read-only offers none of them, because it takes no special capability', () => {
    expect(offered('read-only', SWITCHED_ON)).toEqual([]);
  });

  test.each(['agentic', 'standard', 'admin'] as const)(
    'T2: %s offers all four',
    (preset) => {
      expect(offered(preset, SWITCHED_ON)).toEqual(SWITCHED_ON);
    }
  );

  test('T3: no preset on any profile offers a security capability that is not one of the four', () => {
    for (const profile of listAllMcpProfiles()) {
      for (const preset of PRESETS) {
        const built = createMcpService(frodo, {
          policyPreset: preset,
          profileName: profile.name,
          inventoryOptions: { includeUtils: false },
        });
        const security = securityIds(built.capabilities);
        const stray = security.filter((id) => !SWITCHED_ON.includes(id));
        expect({ profile: profile.name, preset, stray }).toEqual({
          profile: profile.name,
          preset,
          stray: [],
        });
      }
    }
  });
});

describe('the profiles', () => {
  /** The security capabilities that a profile lets through when the admin preset is used. */
  const inProfile = (profileName: string): string[] =>
    securityIds(
      createMcpService(frodo, {
        policyPreset: 'admin',
        profileName: profileName as never,
        inventoryOptions: { includeUtils: false },
      }).capabilities
    );

  test.each(['security', 'all'])(
    'T4: the profile %s holds exactly the four',
    (profile) => {
      expect(inProfile(profile)).toEqual(SWITCHED_ON);
    }
  );

  test('T4: the profile security is in the list of profiles, with a description that says it only reads', () => {
    const profile = listAllMcpProfiles().find(
      (candidate) => candidate.name === 'security'
    );
    expect(profile?.description).toBe(
      'Security findings and checks. Reads only: nothing is written and no mitigation is offered.'
    );
    expect(profile?.hidden).not.toBe(true);
    // the offered capabilities are the only ones that it names, and no `realm.readRealms`
    expect(profile?.includePathPrefixes).toEqual(['security']);
  });

  test('T4: self-service and every other profile hold none', () => {
    for (const profile of listAllMcpProfiles()) {
      if (profile.name === 'security' || profile.name === 'all') continue;
      expect({ profile: profile.name, ids: inProfile(profile.name) }).toEqual({
        profile: profile.name,
        ids: [],
      });
    }
  });
});

/**
 * A fake Frodo instance that has one method, at the module path of the capability, and the little of the rest that a
 * dispatch looks at.
 */
function fakeInstance(id: string, handler: Handler): unknown {
  const path = id.split('.');
  const methodName = path.pop() as string;
  const root: Record<string, unknown> = {
    login: { getTokens: jest.fn(async () => undefined) },
    state: {
      getDeploymentType: () => 'cloud',
      getLogApiKey: () => 'key',
      getLogApiSecret: () => 'secret',
      getCallerTrustTier: () => callerTier,
    },
  };
  let node = root;
  for (const segment of path) {
    node[segment] = (node[segment] as Record<string, unknown>) ?? {};
    node = node[segment] as Record<string, unknown>;
  }
  node[methodName] = handler;
  return root;
}

/** The arguments of a call of each capability that name its options. */
function namedArgsOf(id: string, options: unknown): Record<string, unknown> {
  return id === 'security.find' ? { id: FINDING_ID, options } : { options };
}

/** The options of a call that is complete: `find` cannot be called without its realm, and the others take nothing of it. */
function completeOptions(id: string): Record<string, unknown> {
  return id === 'security.find' ? { realm: 'alpha' } : {};
}

/** One call through the service, against a fake that records its arguments. */
async function call(
  toolName: string,
  id: string,
  args: Record<string, unknown>,
  tier: 'full-trust' | 'delegated' = 'full-trust'
): Promise<{ handler: Handler; result: McpToolExecutionResult }> {
  const handler: Handler = jest.fn(async () => ({ ok: true }));
  currentFake = fakeInstance(id, handler);
  callerTier = tier;
  const result = await service.executeTool({
    toolName,
    arguments: { capabilityId: id, ...args },
    context: { auth: { mode: 'state-config', config: {} } },
  });
  return { handler, result };
}

/** A call that the runtime must refuse before the method is called. */
async function refused(
  id: string,
  args: Record<string, unknown>,
  expected: string | RegExp,
  toolName = 'frodo_dispatch'
): Promise<void> {
  const handler: Handler = jest.fn(async () => ({ ok: true }));
  currentFake = fakeInstance(id, handler);
  callerTier = 'full-trust';
  await expect(
    service.executeTool({
      toolName,
      arguments: { capabilityId: id, ...args },
      context: { auth: { mode: 'state-config', config: {} } },
    })
  ).rejects.toThrow(expected);
  expect(handler).not.toHaveBeenCalled();
}

describe('the dispatch tools', () => {
  test.each(SWITCHED_ON)(
    'T5: %s is refused by the read-only dispatch, which takes only the operation types that cannot mutate, and run once by the other',
    async (id) => {
      await refused(
        id,
        { namedArgs: namedArgsOf(id, completeOptions(id)) },
        "cannot execute 'special'",
        'frodo_dispatch_read_only'
      );
      const { handler } = await call('frodo_dispatch', id, {
        namedArgs: namedArgsOf(id, completeOptions(id)),
      });
      expect(handler).toHaveBeenCalledTimes(1);
    }
  );

  test.each(SWITCHED_ON)(
    'T6: %s runs for a full-trust caller and is refused, with no call of the method, for a delegated one',
    async (id) => {
      const full = await call('frodo_dispatch', id, {
        namedArgs: namedArgsOf(id, completeOptions(id)),
      });
      expect(full.handler).toHaveBeenCalledTimes(1);

      const handler: Handler = jest.fn(async () => ({ ok: true }));
      currentFake = fakeInstance(id, handler);
      callerTier = 'delegated';
      await expect(
        service.executeTool({
          toolName: 'frodo_dispatch',
          arguments: {
            capabilityId: id,
            namedArgs: namedArgsOf(id, completeOptions(id)),
          },
          context: { auth: { mode: 'state-config', config: {} } },
        })
      ).rejects.toThrow("requires trust tier 'full-trust'");
      expect(handler).not.toHaveBeenCalled();
      callerTier = 'full-trust';
    }
  );
});

describe('the inputs', () => {
  /** The options of a complete call with one more key; a JSON payload makes `__proto__` an own key, as an object literal does not. */
  const withKey = (id: string, key: string): unknown => {
    const entries = Object.entries(completeOptions(id)).map(
      ([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`
    );
    return JSON.parse(
      `{${[...entries, `${JSON.stringify(key)}: ["x"]`].join(', ')}}`
    );
  };

  test.each(SWITCHED_ON)(
    'T7: %s refuses every key that it does not take, and never calls the method for one',
    async (id) => {
      const refusedKeys = EVERY_KEY.filter((key) => !ALLOWED[id].includes(key));
      // every key that could weaken a scan is among them, and so is every key that another of the four takes
      expect(refusedKeys).toEqual(expect.arrayContaining(FORBIDDEN));
      for (const key of refusedKeys) {
        await refused(
          id,
          { namedArgs: namedArgsOf(id, withKey(id, key)) },
          'unexpected field(s)'
        );
        await refused(
          id,
          { namedArgs: namedArgsOf(id, withKey(id, key)) },
          key
        );
      }
    }
  );

  test.each(SWITCHED_ON)(
    'T7: %s refuses an input at the top level of the call, and every positional argument',
    async (id) => {
      await refused(
        id,
        { namedArgs: { ...namedArgsOf(id, completeOptions(id)), layers: [] } },
        'does not accept named argument(s) layers'
      );
      await refused(
        id,
        {
          namedArgs: { ...namedArgsOf(id, completeOptions(id)), baseline: {} },
        },
        'does not accept named argument(s) baseline'
      );
      // a capability in named mode takes no positional argument, so the options cannot be handed in by position either
      const options = { layers: [] };
      for (const positionalArgs of [
        [options],
        [FINDING_ID, options],
        [{}],
        [],
      ]) {
        await refused(id, { positionalArgs }, 'requires namedArgs');
      }
    }
  );

  test.each(SWITCHED_ON)(
    'T7: %s refuses options that are not an object',
    async (id) => {
      for (const options of [null, [], ['realm'], 'alpha', 5, true]) {
        await refused(
          id,
          { namedArgs: namedArgsOf(id, options) },
          'must be an object'
        );
      }
    }
  );

  test.each([
    [SCAN, { realm: 5 }, 'must be string'],
    [SCAN, { realm: null }, 'must be string'],
    [SCAN, { components: 'am' }, 'must be an array'],
    [SCAN, { components: ['am', 'ldap'] }, 'must be one of'],
    [SCAN, { components: [1] }, 'must be string'],
    [SCAN, { checks: 'x' }, 'must be an array'],
    [SCAN, { families: [null] }, 'must be string'],
    [SCAN, { findingIds: [1] }, 'must be string'],
    [SCAN, { findingIds: [null] }, 'must be string'],
    [SCAN, { findingIds: 'SEC-ATH-1F2E3D4C' }, 'must be an array'],
    ['security.find', { realm: 5 }, 'must be string'],
    ['security.find', { realm: ['alpha'] }, 'must be string'],
  ])(
    'T7: %s refuses a value of the wrong type in %j',
    async (id, options, expected) => {
      await refused(id, { namedArgs: namedArgsOf(id, options) }, expected);
    }
  );

  test('T7: find refuses an id that is not a text, and a call without one', async () => {
    await refused(
      'security.find',
      { namedArgs: { id: 5, options: { realm: 'alpha' } } },
      'must be string'
    );
    await refused(
      'security.find',
      { namedArgs: { options: { realm: 'alpha' } } },
      'missing required named argument(s): id'
    );
  });

  test.each([
    [
      'no options at all',
      { id: FINDING_ID },
      'missing required named argument(s): options',
    ],
    [
      'empty options',
      { id: FINDING_ID, options: {} },
      'missing field(s): realm',
    ],
    ['options of null', { id: FINDING_ID, options: null }, 'must be an object'],
  ])(
    'T7: find refuses a call without its realm (%s), before the library runs',
    async (_name, namedArgs, expected) => {
      await refused('security.find', { namedArgs }, expected);
      // the realm of the call itself is not the realm of the search
      await refused('security.find', { realm: 'alpha', namedArgs }, expected);
    }
  );

  test.each([[5], [true], [null], [['alpha']], [{ name: 'alpha' }]])(
    'T7: find refuses the realm %j, which is not a text, before the library runs',
    async (realm) => {
      await refused(
        'security.find',
        { namedArgs: { id: FINDING_ID, options: { realm } } },
        'must be string'
      );
    }
  );

  test.each([
    ['checks', [1]],
    ['checks', [null]],
    ['checks', ['SEC-ATH-001', 5]],
    ['families', [1]],
    ['families', [{}]],
  ])(
    'T7: scan refuses an item of %s that is not a text (%j)',
    async (key, value) => {
      await refused(
        SCAN,
        { namedArgs: { options: { [key]: value } } },
        'must be string'
      );
    }
  );

  test('T7: a good call reaches the method with exactly its object, and the call without options with none', async () => {
    const scanOptions = {
      realm: 'alpha',
      components: ['am'],
      checks: ['SEC-ATH-001'],
      families: ['ATH'],
      findingIds: [FINDING_ID],
    };
    expect(
      (
        await call('frodo_dispatch', SCAN, {
          namedArgs: { options: scanOptions },
        })
      ).handler.mock.calls
    ).toEqual([[scanOptions]]);
    expect(
      (
        await call('frodo_dispatch', 'security.find', {
          namedArgs: { id: FINDING_ID, options: { realm: 'alpha' } },
        })
      ).handler.mock.calls
    ).toEqual([[FINDING_ID, { realm: 'alpha' }]]);
    for (const id of ['security.checks.status', 'security.checks.load']) {
      for (const args of [
        {},
        { namedArgs: {} },
        { namedArgs: { options: {} } },
      ]) {
        const { handler } = await call('frodo_dispatch', id, args);
        expect(handler).toHaveBeenCalledTimes(1);
        // nothing but the empty object, or no argument at all
        expect(
          handler.mock.calls[0].filter((arg) => arg !== undefined)
        ).toEqual(
          'namedArgs' in args && 'options' in (args.namedArgs ?? {}) ? [{}] : []
        );
      }
    }
  });

  test('T7: the realm of the call itself is not merged into the options, so the option decides which realm is searched', async () => {
    const { handler } = await call('frodo_dispatch', 'security.find', {
      realm: 'bravo',
      namedArgs: { id: FINDING_ID, options: { realm: 'alpha' } },
    });
    expect(handler.mock.calls).toEqual([[FINDING_ID, { realm: 'alpha' }]]);
    // and a realm of the call alone does not make a call: the option is what names the realm
    await refused(
      'security.find',
      { realm: 'bravo', namedArgs: { id: FINDING_ID } },
      'missing required named argument(s): options'
    );
  });

  test('T7: lists of 10000 entries are accepted, because the number of entries is not capped', async () => {
    const findingIds = Array.from(
      { length: 10_000 },
      (_, index) =>
        `SEC-ATH-${index.toString(16).toUpperCase().padStart(8, '0')}`
    );
    const { handler } = await call('frodo_dispatch', SCAN, {
      namedArgs: { options: { findingIds } },
    });
    expect(handler.mock.calls[0]).toEqual([{ findingIds }]);
  });
});

describe('the results', () => {
  const HOST = 'https://openam-matrix.example.com/am';
  const ALIAS = 'matrix-alias';

  /** A call of the library function behind the capability on an instance that holds a host and an alias. */
  async function read(
    id: string,
    args: Record<string, unknown>
  ): Promise<McpToolExecutionResult> {
    const real = frodo.createInstance({
      host: HOST,
      alias: ALIAS,
      deploymentType: 'cloud',
    });
    const root = {
      login: { getTokens: jest.fn(async () => undefined) },
      state: real.state,
      security: real.security,
    };
    currentFake = root;
    return service.executeTool({
      toolName: 'frodo_dispatch',
      arguments: { capabilityId: id, ...args },
      context: { auth: { mode: 'state-config', config: {} } },
    });
  }

  test.each([
    ['security.checks.status', {}],
    ['security.checks.load', {}],
    [
      'security.find',
      { namedArgs: { id: 'not an id', options: { realm: 'alpha' } } },
    ],
  ])(
    'T8: the whole result of %s holds neither the host nor the alias of the connection, and no baseline',
    async (id, args) => {
      const result = await read(id, args);
      const text = JSON.stringify(result);
      expect(text).not.toContain(HOST);
      expect(text).not.toContain('openam-matrix');
      expect(text).not.toContain(ALIAS);
      expect(text).not.toContain('nextBaseline');
      expect(text).not.toContain('"baseline"');
      // a call that read something, so that the checks above are about a real result
      expect(text.length).toBeGreaterThan(100);
    }
  );

  describe('a read that fails', () => {
    /** The host name of the connection, and what the error text of a failed transport says about it. */
    const HOST_NAME = new URL(HOST).hostname;
    /** The id of a finding of a check of the journeys: it needs the list of the journeys of the realm. */
    const JOURNEY_FINDING_ID = 'SEC-JRN-00000000';
    const requests: string[] = [];
    let failure: Error = new Error('unset');
    const adapterBefore = axios.defaults.adapter;

    beforeAll(() => {
      // every request that a library function makes ends at the transport of axios, which fails the way a network does
      axios.defaults.adapter = async (
        config: InternalAxiosRequestConfig
      ): Promise<never> => {
        requests.push(`${config.baseURL ?? ''}${config.url ?? ''}`);
        throw failure;
      };
    });
    afterAll(() => {
      axios.defaults.adapter = adapterBefore;
    });
    beforeEach(() => {
      requests.length = 0;
    });

    /** The errors that a transport gives for a host that does not resolve and for one that refuses the connection. */
    const FAILURES: [string, () => Error][] = [
      [
        // no code, so that the diagnosis of a name that does not resolve asks no resolver of this machine
        `getaddrinfo ENOTFOUND ${HOST_NAME}`,
        () => new AxiosError(`getaddrinfo ENOTFOUND ${HOST_NAME}`),
      ],
      [
        'connect ECONNREFUSED 127.0.0.1:1',
        () =>
          new AxiosError('connect ECONNREFUSED 127.0.0.1:1', 'ECONNREFUSED'),
      ],
    ];

    /** What a result must not hold: the host, its name, the alias of the connection, an address, the text of the transport, a baseline. */
    const holdsNothingOfTheConnection = (text: string): void => {
      for (const needle of [
        HOST,
        HOST_NAME,
        'openam-matrix',
        ALIAS,
        '127.0.0.1',
        'getaddrinfo',
        'connect ',
        'nextBaseline',
        '"baseline"',
      ]) {
        expect({ needle, held: text.includes(needle) }).toEqual({
          needle,
          held: false,
        });
      }
      expect(text).not.toMatch(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/);
    };

    test.each(FAILURES)(
      'T8: find of a finding whose read fails with "%s" says that the realm was not fully searched, and its whole result holds neither the host, the alias nor an address',
      async (_text, makeFailure) => {
        failure = makeFailure();
        const result = await read('security.find', {
          namedArgs: {
            id: JOURNEY_FINDING_ID,
            options: { realm: 'alpha' },
          },
        });
        // the library read, and the read failed at the transport of the connection
        expect(requests.length).toBeGreaterThan(0);
        for (const request of requests) expect(request).toContain(HOST_NAME);
        // a failed read is not "no such finding"
        expect(result.data).toMatchObject({
          status: 'not-found',
          findings: [],
          coverage: { complete: false },
          located: {
            complete: false,
            read: [
              {
                source: 'journeys',
                realm: '/alpha',
                status: 'failed',
                error: expect.stringMatching(
                  /^Error reading security journeys( \(ECONNREFUSED\))?$/
                ),
              },
            ],
          },
        });
        holdsNothingOfTheConnection(JSON.stringify(result));
      }
    );

    test('T8: find refuses a call without its realm before anything is read, whatever the id and the call', async () => {
      failure = new AxiosError(`getaddrinfo ENOTFOUND ${HOST_NAME}`);
      for (const [namedArgs, expected] of [
        [{ id: JOURNEY_FINDING_ID }, 'missing required named argument(s)'],
        [{ id: JOURNEY_FINDING_ID, options: {} }, 'missing field(s): realm'],
        [
          { id: JOURNEY_FINDING_ID, options: { realm: ['alpha'] } },
          'must be string',
        ],
      ] as const) {
        const error = await read('security.find', { namedArgs }).then(
          () => undefined,
          (rejected: unknown) => rejected
        );
        expect(String(error)).toContain(expected);
        // the refusal says nothing of the connection either
        holdsNothingOfTheConnection(String(error));
      }
      expect(requests).toEqual([]);
    });

    test.each([[''], ['../alpha'], ['alpha\u0000'], ['a'.repeat(100_000)]])(
      'T8: the library refuses the realm %j before anything is read, and says so without the text that was typed',
      async (realm) => {
        failure = new AxiosError(`getaddrinfo ENOTFOUND ${HOST_NAME}`);
        const result = await read('security.find', {
          namedArgs: { id: JOURNEY_FINDING_ID, options: { realm } },
        });
        expect(result.data).toMatchObject({
          status: 'refused',
          refusal: { reason: 'realm' },
        });
        expect(requests).toEqual([]);
        const text = JSON.stringify(result);
        holdsNothingOfTheConnection(text);
        expect(text.length).toBeLessThan(2000);
      }
    );
  });

  test('T9: the result of load is the whole catalogue, under the size that a server cuts, and a large one says how to read less', async () => {
    const result = await read('security.checks.load', {});
    const compact = JSON.stringify(frodo.security.checks.load());
    // the MCP server of the command line holds an inline result of 256 KB
    expect(compact.length).toBeLessThan(256 * 1024);
    expect(result.metadata?.result?.isLarge).toBe(true);
    expect(result.metadata?.result?.warning).toBe(
      CAPABILITY_META['security.checks.load'].largeResultHint
    );
    // the profiles and the default in force, and no masked value
    expect(result.data).toMatchObject({
      profile: { id: 'nist' },
      profiles: [{ profile: 'nist' }, { profile: 'pqc-strict' }],
    });
    expect(JSON.stringify(result.data)).not.toContain('<frodo:masked>');
  });

  test('T9: the result of status is small', async () => {
    const result = await read('security.checks.status', {});
    // a library that is older than a check says so in one short line for each
    // such check, which it does until the release that carries the newest ones
    const { notLoaded } = result.data as { notLoaded: unknown[] };
    expect(result.metadata?.result?.payloadSizeBytes).toBeLessThan(
      2048 + 256 * notLoaded.length
    );
  });
});
