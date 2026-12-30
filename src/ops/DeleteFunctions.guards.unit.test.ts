/**
 * Unit tests for what the deletes of the library leave alone and do not send.
 *
 * Run with:
 *
 *        npm run test:only src/ops/DeleteFunctions.guards
 *
 * Built-in configuration: a delete of a whole type (or of all configuration) leaves the built-in entities of IDM, by one rule
 * that is public as `frodo.idm.config.isBuiltInConfigEntity`, unless the caller asks for them with `includeBuiltIns`. A delete of
 * one entity by its name is not affected.
 *
 * Ids that are not sent: a bulk delete refuses a listed id that a request cannot address as it is (`?`, `;`, no text, blank) as
 * one failed item, a delete of the descendents of a service refuses an empty or blank id or type, and the delete of the
 * telemetry exporters refuses an empty exporter id.
 *
 * Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that records every request and
 * refuses the path of a request as the instances of the library do, and the real api and ops layers run through the facade.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** what the fake answers to a GET or a POST; a request that nothing answers gets an empty list */
let script: ((call: Call) => unknown) | undefined;

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      assertRequestPath(url);
      const call = { method, url };
      calls.push(call);
      if (method === 'DELETE') {
        return { data: { _id: url.slice(url.lastIndexOf('/config/') + 8) } };
      }
      if (method === 'PUT') return { data: body };
      const answer = script?.(call);
      if (answer instanceof Error) throw answer;
      if (answer !== undefined) return { data: answer };
      return { data: { result: [], resultCount: 0 } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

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

const { default: FrodoLib, frodo } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');
const { buildCapabilityInventory } = await import('../mcp/CapabilityRegistry');
const { buildToolManifest } = await import('../mcp/ToolManifest');
const { createToolRuntime } = await import('../mcp/ToolRuntime');

type Frodo = ReturnType<typeof FrodoLib>;

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha`;
const IDM = 'https://openam-matrix.example.com/openidm';

/**
 * A library instance of a deployment. `isIGA` is what the login found out about Identity Governance, `undefined` when none did;
 * `deploymentType` is `null` when it is not known.
 */
function environment(
  isIGA: boolean | undefined,
  deploymentType: string | null = 'cloud'
): Frodo {
  const f = FrodoLib({
    host: HOST,
    realm: 'alpha',
    ...(deploymentType !== null && { deploymentType }),
  });
  if (isIGA !== undefined) f.state.setIsIGA(isIGA);
  return f;
}

const IGA_ENDPOINTS = ['iga-api', 'igaapi', 'igaScheduleHandler'].map(
  (name) => `endpoint/${name}`
);
const IGA_SCHEDULES = [
  'CheckCampaignCreateJob',
  'CheckDecisionExpirationDates',
  'CheckDecisionRemediationDates',
  'CheckEscalationNotificationDates',
  'CheckExpirationNotificationDates',
  'CheckReminderNotificationDates',
  'CheckRequestEscalation',
  'CheckRequestExpiration',
  'CheckRequestReminder',
  'RefreshAllItems',
].map((name) => `schedule/${name}`);
const IGA_EMAIL_TEMPLATES = [
  'certificationAssigned',
  'certificationEscalated',
  'certificationExpired',
  'certificationReassigned',
  'certificationReminder',
  'delegationAssigned',
  'delegationRemoved',
  'requestAssigned',
  'requestEscalated',
  'requestExpired',
  'requestReassigned',
  'requestReminder',
  'violationAssigned',
  'violationEscalated',
  'violationExpired',
  'violationReassigned',
  'violationReminder',
].map((name) => `emailTemplate/${name}`);

type Entity = Record<string, unknown> & { _id: string };

const endpoint = (
  name: string,
  more: Record<string, unknown> = {}
): Entity => ({
  _id: `endpoint/${name}`,
  type: 'text/javascript',
  source: 'return 1;',
  ...more,
});

/** the endpoints of a tenant: the custom ones and the built-in ones of every environment */
const ENDPOINTS: Entity[] = [
  endpoint('custom'),
  endpoint('onServer', { file: 'onServer.js', source: undefined }),
  endpoint('helper', { context: 'util/helper' }),
  endpoint('linkedView'),
  endpoint('iga-api', { context: 'endpoint/iga-api' }),
  endpoint('igaapi'),
  endpoint('igaScheduleHandler'),
];
const SCHEDULES: Entity[] = [
  { _id: 'schedule/mine', enabled: false },
  { _id: 'schedule/RefreshAllItems', enabled: true },
];
const EMAIL_TEMPLATES: Entity[] = [
  { _id: 'emailTemplate/mine', enabled: true },
  { _id: 'emailTemplate/requestAssigned', enabled: true },
];
const OTHERS: Entity[] = [{ _id: 'ui/configuration' }];

/** the built-in entities of every environment */
const BUILT_IN = [
  'endpoint/onServer',
  'endpoint/helper',
  'endpoint/linkedView',
];
/** the entities that only an environment with Identity Governance has built in */
const IGA_BUILT_IN = [
  ...IGA_ENDPOINTS,
  'schedule/RefreshAllItems',
  'emailTemplate/requestAssigned',
];

/** A tenant that lists the given entities: the stubs, and the entities of one type by the filter on the start of the id. */
function tenant(entities: Entity[]) {
  return ({ method, url }: Call): unknown => {
    if (method !== 'GET') return undefined;
    if (url === `${IDM}/config`) {
      return {
        configurations: entities.map((entity) => ({
          _id: entity._id,
          pid: entity._id,
          factoryPid: null,
        })),
      };
    }
    const filter = /_queryFilter=(.*)$/.exec(url)?.[1];
    if (filter !== undefined) {
      const start = /sw '(.*)'/.exec(decodeURIComponent(filter))?.[1];
      return {
        result: entities.filter((entity) =>
          String(entity._id).startsWith(start as string)
        ),
      };
    }
    return undefined;
  };
}

const ALL = [...ENDPOINTS, ...SCHEDULES, ...EMAIL_TEMPLATES, ...OTHERS];
const ids = (entities: Entity[]) => entities.map((entity) => entity._id);
const deleted = () =>
  calls
    .filter(({ method }) => method === 'DELETE')
    .map(({ url }) => url.slice(`${IDM}/config/`.length));
const gets = () => calls.filter(({ method }) => method === 'GET');
const without = (all: string[], ...left: string[][]) =>
  all.filter((id) => !left.flat().includes(id));

const savedIgaOverride = process.env.FRODO_IGA;

beforeEach(() => {
  delete process.env.FRODO_IGA;
  calls.length = 0;
  script = undefined;
});

afterAll(() => {
  if (savedIgaOverride !== undefined) process.env.FRODO_IGA = savedIgaOverride;
});

describe('isBuiltInConfigEntity', () => {
  const plain = environment(false);
  const governed = environment(true);
  const is = (f: Frodo, entity: unknown) =>
    f.idm.config.isBuiltInConfigEntity(entity as never);

  test.each([
    [
      'an endpoint with a script on the server',
      endpoint('a', { file: 'x.js' }),
    ],
    ['an endpoint of a util context', endpoint('a', { context: 'util' })],
    ['an endpoint below a util context', endpoint('a', { context: 'util/a' })],
    ['the endpoint linkedView', { _id: 'endpoint/linkedView' }],
  ])('%s is built in', (_what, entity) => {
    expect(is(plain, entity)).toBe(true);
    expect(is(governed, entity)).toBe(true);
  });

  test.each([
    ['a custom endpoint', endpoint('mine')],
    ['an endpoint whose `file` is empty', endpoint('a', { file: '' })],
    ['an endpoint of another context', endpoint('a', { context: 'my/util' })],
    ['a schedule that runs a file', { _id: 'schedule/a', file: 'a.js' }],
    ['a schedule with a util context', { _id: 'schedule/a', context: 'util' }],
    [
      'an email template called linkedView',
      { _id: 'emailTemplate/linkedView' },
    ],
    ['a name that only starts alike', { _id: 'endpoint/iga-api2' }],
    ['a name that starts like linkedView', { _id: 'endpoint/linkedView2' }],
    ['a schedule that only starts alike', { _id: 'schedule/RefreshAllItems2' }],
    ['a name of another type', { _id: 'mapping/RefreshAllItems' }],
    ['a name without its type', { _id: 'igaapi' }],
  ])('%s is not', (_what, entity) => {
    expect(is(plain, entity)).toBe(false);
    expect(is(governed, entity)).toBe(false);
  });

  test.each([...IGA_ENDPOINTS, ...IGA_SCHEDULES, ...IGA_EMAIL_TEMPLATES])(
    '%s is built in only where there is Identity Governance',
    (_id) => {
      expect(is(governed, { _id })).toBe(true);
      expect(is(plain, { _id })).toBe(false);
      for (const deploymentType of ['forgeops', 'classic']) {
        expect(is(environment(true, deploymentType), { _id })).toBe(false);
      }
    }
  );

  test('a value that is not an entity is not built in, and nothing of it is run', () => {
    const getter = jest.fn(() => 'endpoint/linkedView');
    const revoked = Proxy.revocable({ _id: 'endpoint/linkedView' }, {});
    revoked.revoke();
    const inherited = Object.create({ _id: 'endpoint/linkedView' });
    const withGetter = Object.defineProperty({}, '_id', {
      get: getter,
      enumerable: true,
    });
    const throwing = () => {
      throw new Error('not to be read');
    };
    const hiddenFile = Object.defineProperties(
      { _id: 'endpoint/mine' },
      { file: { get: throwing }, context: { get: throwing } }
    );
    const inheritedFile = Object.assign(Object.create({ file: 'a.js' }), {
      _id: 'endpoint/mine',
    });

    for (const value of [
      undefined,
      null,
      'endpoint/linkedView',
      7,
      [],
      {},
      { _id: 7 },
      { _id: ['endpoint/linkedView'] },
      // eslint-disable-next-line no-sparse-arrays
      [,],
      revoked.proxy,
      inherited,
      withGetter,
      hiddenFile,
      inheritedFile,
      { _id: 'endpoint/mine', context: ['util'] },
    ]) {
      expect(is(governed, value)).toBe(false);
    }
    expect(getter).not.toHaveBeenCalled();
  });
});

describe('what a delete takes for built in, by what is known of Identity Governance', () => {
  /** the situation, the environment, and whether the entities of Identity Governance are left by a delete */
  const SITUATIONS: [string, () => Frodo, boolean][] = [
    ['Cloud, known to have it', () => environment(true), true],
    ['Cloud, known not to have it', () => environment(false), false],
    ['Cloud, not known', () => environment(undefined), true],
    [
      'a deployment type that is not known',
      () => environment(undefined, null),
      true,
    ],
    ['ForgeOps', () => environment(undefined, 'forgeops'), false],
    ['Classic', () => environment(undefined, 'classic'), false],
  ];
  const iga = () => IGA_BUILT_IN.filter((id) => ids(ALL).includes(id));

  test.each(SITUATIONS)('%s', async (_what, make, left) => {
    const f = make();
    script = tenant(ALL);
    const survivors = left ? iga() : [];

    for (const id of [
      ...IGA_ENDPOINTS,
      ...IGA_SCHEDULES,
      ...IGA_EMAIL_TEMPLATES,
    ]) {
      expect(f.idm.config.isBuiltInConfigEntity({ _id: id })).toBe(left);
    }

    await f.idm.config.deleteConfigEntities();
    expect(deleted()).toEqual(without(ids(ALL), BUILT_IN, survivors));

    calls.length = 0;
    await f.idm.config.deleteConfigEntitiesByType('schedule');
    expect(deleted()).toEqual(without(ids(SCHEDULES), survivors));

    calls.length = 0;
    await f.email.template.deleteEmailTemplates();
    expect(deleted()).toEqual(without(ids(EMAIL_TEMPLATES), survivors));
  });

  test.each(SITUATIONS)(
    '%s: includeBuiltIns deletes everything',
    async (_what, make) => {
      const f = make();
      script = tenant(ALL);

      await f.idm.config.deleteConfigEntities(undefined, true);

      expect(deleted()).toEqual(ids(ALL));
    }
  );

  test.each(SITUATIONS)(
    '%s: the pull of the custom endpoints leaves the endpoints of Identity Governance out only when it is known to be there',
    async (what, make) => {
      const f = make();
      script = tenant(ALL);

      const { findings } = await f.idm.config.pullEndpointsConfig();

      expect(
        findings
          .map(({ id }) => id)
          .filter((id) => IGA_ENDPOINTS.includes(id as string))
          .sort()
      ).toEqual(
        what === 'Cloud, known to have it' ? [...IGA_ENDPOINTS].sort() : []
      );
    }
  );

  test('the environment variable that says there is none lets a Cloud delete take them', async () => {
    process.env.FRODO_IGA = 'false';
    try {
      const f = environment(undefined);
      expect(
        f.idm.config.isBuiltInConfigEntity({ _id: 'schedule/RefreshAllItems' })
      ).toBe(false);
    } finally {
      delete process.env.FRODO_IGA;
    }
  });
});

describe('a delete of all configuration', () => {
  test('leaves the built-in entities of an environment with Identity Governance', async () => {
    const f = environment(true);
    script = tenant(ALL);
    const resultCallback = jest.fn();

    const results = await f.idm.config.deleteConfigEntities(resultCallback);

    const expected = without(ids(ALL), BUILT_IN, IGA_BUILT_IN);
    expect(expected).toEqual([
      'endpoint/custom',
      'schedule/mine',
      'emailTemplate/mine',
      'ui/configuration',
    ]);
    expect(deleted()).toEqual(expected);
    expect(results.map(({ _id }) => _id)).toEqual(expected);
    expect(resultCallback).toHaveBeenCalledTimes(expected.length);
  });

  test('leaves only the built-in entities of every environment where there is no Identity Governance', async () => {
    const f = environment(false);
    script = tenant(ALL);

    await f.idm.config.deleteConfigEntities();

    expect(deleted()).toEqual(without(ids(ALL), BUILT_IN));
  });

  test('reads the endpoints, once and only when there is one, to know which are built in', async () => {
    const f = environment(true);
    script = tenant(ALL);
    await f.idm.config.deleteConfigEntities();
    expect(gets().map(({ url }) => url)).toEqual([
      `${IDM}/config`,
      `${IDM}/config?_queryFilter=${encodeURIComponent("_id sw 'endpoint'")}`,
    ]);

    calls.length = 0;
    script = tenant([...SCHEDULES, ...OTHERS]);
    await f.idm.config.deleteConfigEntities();
    expect(gets().map(({ url }) => url)).toEqual([`${IDM}/config`]);
  });

  test('deletes every entity with includeBuiltIns, with one read', async () => {
    const f = environment(true);
    script = tenant(ALL);

    await f.idm.config.deleteConfigEntities(undefined, true);

    expect(deleted()).toEqual(ids(ALL));
    expect(gets()).toHaveLength(1);
  });

  test('deletes nothing when the endpoints cannot be read', async () => {
    const f = environment(true);
    const answers = tenant(ALL);
    script = (call) =>
      call.url.includes('_queryFilter')
        ? new AxiosError('Request failed with status code 500')
        : answers(call);

    await expect(f.idm.config.deleteConfigEntities()).rejects.toThrow(
      FrodoError
    );
    expect(deleted()).toEqual([]);
  });

  test('without a result callback an endpoint that was not read does not end the call: every other entity is deleted, then the call fails and names it', async () => {
    const f = environment(true);
    const stubs = tenant(ALL);
    const some = tenant(
      ALL.filter(
        ({ _id }) => !['endpoint/custom', 'endpoint/onServer'].includes(_id)
      )
    );
    script = (call) =>
      call.url.includes('_queryFilter') ? some(call) : stubs(call);

    const error = await f.idm.config.deleteConfigEntities().catch((e) => e);

    expect(deleted()).toEqual([
      'schedule/mine',
      'emailTemplate/mine',
      'ui/configuration',
    ]);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toContain('endpoint/custom');
    expect(error.message).toContain('endpoint/onServer');
    expect(error.originalErrors).toHaveLength(2);
  });

  test('does not delete an endpoint that was not among the endpoints that were read: it is one failed item', async () => {
    const f = environment(true);
    const stubs = tenant(ALL);
    const some = tenant(ALL.filter(({ _id }) => _id !== 'endpoint/custom'));
    script = (call) =>
      call.url.includes('_queryFilter') ? some(call) : stubs(call);
    const resultCallback = jest.fn();

    await f.idm.config.deleteConfigEntities(resultCallback);

    expect(deleted()).not.toContain('endpoint/custom');
    expect(deleted()).toContain('ui/configuration');
    const errors = resultCallback.mock.calls.filter(([e]) => !!e);
    expect(errors).toHaveLength(1);
    expect((errors[0][0] as Error).message).toBe(
      'Error deleting idm config entity endpoint/custom'
    );
  });
});

describe('includeBuiltIns that is not the value true', () => {
  const DELETES: [string, (f: Frodo, value: never) => Promise<unknown>][] = [
    [
      'deleteConfigEntities',
      (f, value) => f.idm.config.deleteConfigEntities(undefined, value),
    ],
    [
      'deleteConfigEntitiesByType',
      (f, value) =>
        f.idm.config.deleteConfigEntitiesByType('schedule', undefined, value),
    ],
    [
      'deleteEmailTemplates',
      (f, value) => f.email.template.deleteEmailTemplates(value),
    ],
  ];

  test.each(
    DELETES.flatMap(([name, run]) =>
      ['true', 'false', 1, {}].map((value) => [name, value, run] as const)
    )
  )(
    '%s keeps the built-in entities for includeBuiltIns %p',
    async (_name, value, run) => {
      const f = environment(true);
      script = tenant(ALL);

      await run(f, value as never);

      expect(deleted().length).toBeGreaterThan(0);
      expect(
        deleted().filter((id) => [...BUILT_IN, ...IGA_BUILT_IN].includes(id))
      ).toEqual([]);
    }
  );
});

describe('an id that could be read as another one the next time', () => {
  /** an entry whose id is one thing on the first read of its descriptor and a built-in template on every later one */
  const changing = () => {
    let reads = 0;
    return new Proxy(
      { _id: 'emailTemplate/custom' },
      {
        getOwnPropertyDescriptor: (target, key) =>
          key === '_id'
            ? {
                configurable: true,
                enumerable: true,
                writable: true,
                value:
                  reads++ === 0
                    ? 'emailTemplate/custom'
                    : 'emailTemplate/requestAssigned',
              }
            : Reflect.getOwnPropertyDescriptor(target, key),
        get: (target, key) =>
          key === '_id'
            ? 'emailTemplate/requestAssigned'
            : Reflect.get(target, key),
      }
    );
  };
  /** an entry with an id that a getter answers */
  const computed = () => {
    let reads = 0;
    return Object.defineProperty({}, '_id', {
      enumerable: true,
      get: () =>
        reads++ === 0
          ? 'emailTemplate/welcome'
          : 'emailTemplate/requestAssigned',
    });
  };

  test.each([
    [
      'deleteEmailTemplates',
      (f: Frodo) => f.email.template.deleteEmailTemplates(),
    ],
    [
      'deleteConfigEntitiesByType',
      (f: Frodo) => f.idm.config.deleteConfigEntitiesByType('emailTemplate'),
    ],
  ])(
    '%s reads it once: what is checked is what is deleted',
    async (_name, run) => {
      const f = environment(true);
      script = () => ({
        result: [computed(), changing(), { _id: 'emailTemplate/last' }],
      });

      await run(f).catch(() => undefined);

      expect(deleted()).toEqual(['emailTemplate/custom', 'emailTemplate/last']);
    }
  );
});

describe('a delete of a type', () => {
  test.each([
    ['endpoint', true, ['endpoint/custom']],
    ['endpoint', false, ['endpoint/custom', ...IGA_ENDPOINTS]],
    ['schedule', true, ['schedule/mine']],
    ['schedule', false, ['schedule/mine', 'schedule/RefreshAllItems']],
    ['emailTemplate', true, ['emailTemplate/mine']],
    [
      'emailTemplate',
      false,
      ['emailTemplate/mine', 'emailTemplate/requestAssigned'],
    ],
  ])(
    '%s leaves the built-in entities (Identity Governance: %p)',
    async (type, isIGA, expected) => {
      const f = environment(isIGA);
      script = tenant(ALL);

      const results = await f.idm.config.deleteConfigEntitiesByType(type);

      expect(deleted()).toEqual(expected);
      expect(results.map(({ _id }) => _id)).toEqual(expected);
      expect(gets()).toHaveLength(1);
    }
  );

  test.each(['endpoint', 'schedule', 'emailTemplate'])(
    '%s is deleted as a whole with includeBuiltIns',
    async (type) => {
      const f = environment(true);
      script = tenant(ALL);

      await f.idm.config.deleteConfigEntitiesByType(type, undefined, true);

      expect(deleted()).toEqual(
        ids(ALL).filter((id) => id.startsWith(`${type}/`))
      );
    }
  );

  test.each([
    [true, ['emailTemplate/mine']],
    [false, ['emailTemplate/mine', 'emailTemplate/requestAssigned']],
  ])(
    'deleteEmailTemplates leaves the built-in templates (Identity Governance: %p)',
    async (isIGA, expected) => {
      const f = environment(isIGA);
      script = tenant(ALL);

      const results = await f.email.template.deleteEmailTemplates();

      expect(deleted()).toEqual(expected);
      expect(results).toHaveLength(expected.length);
    }
  );

  test('deleteEmailTemplates deletes every template with includeBuiltIns', async () => {
    const f = environment(true);
    script = tenant(ALL);

    await f.email.template.deleteEmailTemplates(true);

    expect(deleted()).toEqual(ids(EMAIL_TEMPLATES));
  });

  test('a delete of one built-in entity by its name is sent as before', async () => {
    const f = environment(true);

    await f.idm.config.deleteConfigEntity('endpoint/linkedView');
    await f.idm.config.deleteConfigEntity('schedule/RefreshAllItems');
    await f.email.template.deleteEmailTemplate('requestAssigned');

    expect(deleted()).toEqual([
      'endpoint/linkedView',
      'schedule/RefreshAllItems',
      'emailTemplate/requestAssigned',
    ]);
  });
});

describe('a delete of a type after the state moved to another host', () => {
  const OTHER = 'https://openam-zion.example.com/am';
  let directory: string;

  beforeEach(() => {
    directory = fs.mkdtempSync(join(tmpdir(), 'frodo-moved-host-'));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  /** An instance that loaded the profile of a host of one type, and after it the profile of a Cloud host. */
  async function moved(deploymentType: string): Promise<Frodo> {
    const profiles = join(directory, 'Connections.json');
    fs.writeFileSync(
      profiles,
      JSON.stringify({
        [OTHER]: { tenant: OTHER, deploymentType },
        [HOST]: { tenant: HOST, deploymentType: 'cloud' },
      })
    );
    const f = FrodoLib({ host: OTHER, realm: 'alpha' });
    f.state.setConnectionProfilesPath(profiles);
    f.state.setMasterKeyPath(join(directory, 'masterkey.key'));
    await f.conn.loadConnectionProfileByHost(OTHER);
    expect(f.state.getDeploymentType()).toBe(deploymentType);
    await f.conn.loadConnectionProfileByHost(HOST);
    return f;
  }

  test.each(['forgeops', 'classic'])(
    'from a %s host keeps what Identity Governance provides',
    async (deploymentType) => {
      const f = await moved(deploymentType);
      script = tenant(ALL);

      await f.idm.config.deleteConfigEntitiesByType('schedule');

      expect(deleted()).toEqual(['schedule/mine']);
      expect(f.state.getDeploymentType()).toBe('cloud');
    }
  );
});

describe('the pulls', () => {
  const namesOf = (paths: string[], folder: string) => [
    ...new Set(
      paths
        .filter((path) => path.startsWith(`${folder}/`))
        .map((path) => path.split('/')[1])
    ),
  ];

  test.each([
    [true, ['custom']],
    [false, ['custom', 'iga-api', 'igaScheduleHandler', 'igaapi']],
  ])(
    'the pull of the custom endpoints skips the built-in ones (Identity Governance: %p)',
    async (isIGA, expected) => {
      const f = environment(isIGA);
      script = tenant(ALL);

      const { fileSet, findings } = await f.idm.config.pullEndpointsConfig();

      expect(
        namesOf(
          fileSet.files.map(({ path }) => path),
          'endpoints'
        )
      ).toEqual(expected);
      expect(findings.map(({ kind }) => kind)).toEqual(
        findings.map(() => 'not-of-type')
      );
      expect(fileSet.ownedFolders).toEqual(['endpoints']);
      if (isIGA) {
        expect(
          findings.find(({ id }) => id === 'endpoint/iga-api')?.message
        ).toBe('it is an endpoint that Identity Governance provides');
      }
    }
  );

  test('the pull of the schedules writes the built-in ones', async () => {
    const f = environment(true);
    script = tenant(ALL);

    const { fileSet } = await f.idm.config.pullSchedulesConfig();

    expect(
      namesOf(
        fileSet.files.map(({ path }) => path),
        'schedules'
      )
    ).toEqual(['RefreshAllItems', 'mine']);
  });

  test('the pull of the email templates writes the built-in ones', async () => {
    const f = environment(true);
    script = tenant(ALL);

    const { fileSet } = await f.email.template.pullEmailTemplatesConfig();

    expect(fileSet.files.map(({ path }) => path).join(' ')).toContain(
      'requestAssigned'
    );
  });
});

/** ids that a request cannot address as they are */
const UNSENDABLE: [string, unknown][] = [
  ['a question mark', 'one?two'],
  ['a semicolon', 'one;two'],
  ['no text', 7],
  ['nothing', undefined],
  ['only blanks', '   '],
  ['an empty text', ''],
];

describe('a bulk delete and a listed id that a request cannot address', () => {
  const errorsOf = (resultCallback: jest.Mock) =>
    resultCallback.mock.calls
      .map(([error]) => error as Error | undefined)
      .filter((error) => !!error);

  test.each(UNSENDABLE)(
    'all configuration: an id with %s is one failed item',
    async (_what, part) => {
      const f = environment(false);
      const bad = typeof part === 'string' ? `sample/${part}` : part;
      script = () => ({
        configurations: ['sample/first', bad, 'sample/last'].map((_id) => ({
          _id,
        })),
      });
      const resultCallback = jest.fn();

      await f.idm.config.deleteConfigEntities(resultCallback);

      expect(deleted()).toEqual(['sample/first', 'sample/last']);
      expect(errorsOf(resultCallback)).toHaveLength(1);
    }
  );

  test('all configuration: an entry that is not an object, and a hole, are failed items', async () => {
    const f = environment(false);
    // eslint-disable-next-line no-sparse-arrays
    script = () => ({
      configurations: [{ _id: 'first' }, null, , { _id: 'last' }],
    });
    const resultCallback = jest.fn();

    await f.idm.config.deleteConfigEntities(resultCallback);

    expect(deleted()).toEqual(['first', 'last']);
    expect(errorsOf(resultCallback).length).toBeGreaterThan(0);
  });

  test.each(['sample/a?b', 'sample/a;b'])(
    'a type: the id %s is one failed item',
    async (bad) => {
      const f = environment(false);
      script = () => ({
        result: ['sample/first', bad, 'sample/last'].map((_id) => ({ _id })),
      });
      const resultCallback = jest.fn();

      await f.idm.config.deleteConfigEntitiesByType('sample', resultCallback);

      expect(deleted()).toEqual(['sample/first', 'sample/last']);
      expect(errorsOf(resultCallback)).toHaveLength(1);
    }
  );

  test.each(['a?b', 'a;b', ' '])(
    'email templates: the name %p is one failed item',
    async (bad) => {
      const f = environment(false);
      script = () => ({
        result: ['first', bad, 'last'].map((name) => ({
          _id: `emailTemplate/${name}`,
        })),
      });

      const error = await f.email.template
        .deleteEmailTemplates()
        .catch((e) => e);

      expect(deleted()).toEqual(['emailTemplate/first', 'emailTemplate/last']);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.originalErrors).toHaveLength(1);
    }
  );

  const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
  const journeys =
    (list: unknown[]) =>
    ({ url }: Call): unknown => {
      if (url.startsWith(`${TREES}?`)) return { result: list };
      // the read that follows a delete finds no journey
      return new AxiosError('Not found', 'ERR_BAD_REQUEST', undefined, null, {
        status: 404,
        data: {},
        headers: {},
        statusText: 'Not Found',
        config: {} as never,
      });
    };
  const deletedJourneys = () =>
    calls
      .filter(({ method }) => method === 'DELETE')
      .map(({ url }) => url.slice(`${TREES}/`.length));

  type Statuses = Record<string, { status: string; error?: Error }>;
  const failedStatuses = (statuses: unknown) =>
    Object.values(statuses as Statuses).filter(
      ({ status }) => status === 'error'
    );

  test.each(UNSENDABLE)(
    'journeys: an id with %s is one failed journey in the statuses',
    async (_what, bad) => {
      const f = environment(false);
      script = journeys([{ _id: 'first' }, { _id: bad }, { _id: 'last' }]);
      const resultCallback = jest.fn();

      const statuses = await f.authn.journey.deleteJourneys(
        { deep: false, verbose: false },
        resultCallback
      );

      expect(deletedJourneys()).toEqual(['first', 'last']);
      expect(failedStatuses(statuses)).toHaveLength(1);
      expect(failedStatuses(statuses)[0].error).toBeInstanceOf(FrodoError);
      expect(resultCallback).toHaveBeenCalledTimes(3);
    }
  );

  test('journeys: a journey called __proto__ has a status of its own, as every other', async () => {
    const f = environment(false);
    script = journeys([
      { _id: 'first' },
      { _id: '__proto__' },
      { _id: 'last' },
    ]);
    const resultCallback = jest.fn();

    const statuses = await f.authn.journey.deleteJourneys(
      { deep: false, verbose: false },
      resultCallback
    );

    expect(deletedJourneys()).toEqual(['first', '__proto__', 'last']);
    expect(Object.keys(statuses)).toEqual(['first', '__proto__', 'last']);
    expect(Object.getPrototypeOf(statuses)).toBe(Object.prototype);
    expect(resultCallback).toHaveBeenCalledTimes(3);
  });

  test('journeys: every refused id is a status of its own, also without a text, and a hole is one too', async () => {
    const f = environment(false);
    // eslint-disable-next-line no-sparse-arrays
    script = journeys([{ _id: 7 }, null, , { _id: 'a?b' }, { _id: 'last' }]);

    const statuses = await f.authn.journey.deleteJourneys(
      { deep: false, verbose: false },
      undefined as never
    );

    expect(deletedJourneys()).toEqual(['last']);
    expect(failedStatuses(statuses)).toHaveLength(4);
  });

  const NODES = `${AM}/realm-config/authentication/authenticationtrees/nodes`;
  const node = (_id: unknown, type: unknown = 'PageNode') => ({
    _id,
    _type: { _id: type },
  });
  const deletedNodes = () =>
    calls
      .filter(({ method }) => method === 'DELETE')
      .map(({ url }) => url.slice(`${NODES}/`.length));

  test.each(UNSENDABLE)(
    'orphaned nodes: an id with %s is one failed item',
    async (_what, bad) => {
      const f = environment(false);
      const nodes = [node('first'), node(bad), node('last')];
      const resultCallback = jest.fn();

      const failed = await f.authn.node.removeOrphanedNodes(
        nodes as never,
        resultCallback
      );

      expect(deletedNodes()).toEqual(['PageNode/first', 'PageNode/last']);
      expect(failed).toEqual([nodes[1]]);
      expect(errorsOf(resultCallback)).toHaveLength(1);
    }
  );

  test.each(UNSENDABLE)(
    'orphaned nodes: a type with %s is one failed item',
    async (_what, bad) => {
      const f = environment(false);
      // the helper would put its default type in the place of `undefined`
      const nodes = [node('first'), { _id: 'second', _type: { _id: bad } }];

      const failed = await f.authn.node.removeOrphanedNodes(
        nodes as never,
        jest.fn()
      );

      expect(deletedNodes()).toEqual(['PageNode/first']);
      expect(failed).toEqual([nodes[1]]);
    }
  );

  test('orphaned nodes: a hole is skipped, and an entry that is not a node is a failed item that ends nothing', async () => {
    const f = environment(false);
    const revoked = Proxy.revocable(node('revoked'), {});
    revoked.revoke();
    const getter = jest.fn(() => 'from-a-getter');
    const withGetter = Object.defineProperty({}, '_id', { get: getter });
    // eslint-disable-next-line no-sparse-arrays
    const nodes = [node('first'), , null, revoked.proxy, withGetter, {}];
    nodes.push(node('last'));
    const resultCallback = jest.fn();

    const failed = await f.authn.node.removeOrphanedNodes(
      nodes as never,
      resultCallback
    );

    expect(deletedNodes()).toEqual(['PageNode/first', 'PageNode/last']);
    expect(failed).toHaveLength(4);
    expect(errorsOf(resultCallback)).toHaveLength(4);
    expect(getter).not.toHaveBeenCalled();
  });
});

describe('the descendents of a service', () => {
  const SERVICE = `${AM}/realm-config/services/SomeService`;
  const descendent = (_id: unknown, type: unknown = 'Type') => ({
    _id,
    _type: { _id: type },
  });
  const listing = (list: unknown[]) => () => ({ result: list });
  const sent = () =>
    calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url);

  const BAD: [string, unknown][] = [
    ['an empty id', descendent('')],
    ['a blank id', descendent('   ')],
    ['a no-break space as id', descendent('\u00a0')],
    ['a number as id', descendent(7)],
    ['no id', { _type: { _id: 'Type' } }],
    ['an empty type', descendent('x', '')],
    ['a blank type', descendent('x', ' \t')],
    ['a number as type', descendent('x', 7)],
    ['no type', { _id: 'x' }],
    ['nothing at all', null],
  ];

  test.each(BAD)(
    'a listed descendent with %s is not sent: it is one failed item and the others are deleted',
    async (_what, bad) => {
      const f = environment(false);
      script = listing([descendent('one'), bad, descendent('two')]);
      const resultCallback = jest.fn();

      const results = await f.service.deleteServiceNextDescendents(
        'SomeService',
        false,
        resultCallback
      );

      expect(sent()).toEqual([`${SERVICE}/Type/one`, `${SERVICE}/Type/two`]);
      expect(results).toHaveLength(2);
      expect(
        resultCallback.mock.calls.filter(([error]) => !!error)
      ).toHaveLength(1);
    }
  );

  test.each(BAD)(
    'a service with a descendent with %s is not deleted',
    async (_what, bad) => {
      const f = environment(false);
      script = listing([bad]);

      await expect(f.service.deleteFullService('SomeService')).rejects.toThrow(
        FrodoError
      );
      expect(sent()).toEqual([]);
    }
  );

  test.each(['', '  '])(
    'one descendent named %p is not sent, although it is listed with that id',
    async (name) => {
      const f = environment(false);
      script = listing([descendent(name)]);

      await expect(
        f.service.deleteServiceNextDescendent('SomeService', name)
      ).rejects.toThrow(FrodoError);
      expect(sent()).toEqual([]);
    }
  );
});

describe('the telemetry exporters', () => {
  const EXPORTERS = {
    otlp: [{ id: 'one' }, { id: 'two' }],
    splunk: [{ id: 'three' }],
  };
  const sent = () =>
    calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url);

  test.each(['', 0, false, Number.NaN, {}, ['one']])(
    'the exporter id %p is refused before any request',
    async (exporterId) => {
      const f = environment(false);
      script = () => EXPORTERS;

      await expect(
        f.cloud.telemetry.deleteTelemetry(exporterId as never)
      ).rejects.toThrow(FrodoError);
      expect(calls).toEqual([]);
    }
  );

  test.each([undefined, null])(
    'the exporter id %p still deletes every exporter',
    async (exporterId) => {
      const f = environment(false);
      script = () => EXPORTERS;

      await f.cloud.telemetry.deleteTelemetry(exporterId as never);

      expect(sent()).toHaveLength(3);
    }
  );

  test('an exporter id deletes that exporter', async () => {
    const f = environment(false);
    script = () => EXPORTERS;

    await f.cloud.telemetry.deleteTelemetry('two');

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatch(/\/telemetry\/otlp\/two$/);
  });
});

describe('the deletes on MCP', () => {
  const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
  const manifest = buildToolManifest(inventory);

  /** Call a capability through the runtime against the fake tenant. */
  function dispatch(f: Frodo, capabilityId: string, args: object) {
    jest.spyOn(f.login, 'getTokens').mockResolvedValue(undefined as never);
    const runtime = createToolRuntime(manifest, inventory, {} as never, {
      resolveFrodoForRequest: () => f,
    });
    return runtime.executeTool({
      toolName: 'frodo_dispatch',
      arguments: { capabilityId, ...args },
      context: { auth: { mode: 'state-config', config: {} } } as never,
    });
  }

  test.each([
    ['idm.config.deleteConfigEntities', {}],
    ['idm.config.deleteConfigEntitiesByType', { type: 'schedule' }],
    ['email.template.deleteEmailTemplates', {}],
  ])(
    '%s offers includeBuiltIns and no result callback, and leaves the built-in entities without it',
    async (id, named) => {
      const offered = inventory
        .find((capability) => capability.id === id)
        ?.parameters?.map(({ name }) => name);
      expect(offered).toContain('includeBuiltIns');
      expect(offered).not.toContain('resultCallback');

      const f = environment(true);
      script = tenant(ALL);
      await dispatch(f, id, { namedArgs: named });
      const left = deleted();
      expect(left.length).toBeGreaterThan(0);
      expect(left.filter((entity) => IGA_BUILT_IN.includes(entity))).toEqual(
        []
      );

      calls.length = 0;
      await dispatch(f, id, {
        namedArgs: { ...named, includeBuiltIns: true },
      });
      expect(deleted().length).toBeGreaterThan(left.length);
      expect(
        deleted().filter((entity) => IGA_BUILT_IN.includes(entity)).length
      ).toBeGreaterThan(0);
    }
  );

  test('the predicate is no capability', () => {
    expect(
      inventory.find(({ id }) => id === 'idm.config.isBuiltInConfigEntity')
    ).toBeUndefined();
  });
});
