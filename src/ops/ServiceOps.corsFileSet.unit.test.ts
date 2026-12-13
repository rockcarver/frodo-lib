/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ServiceOps.corsFileSet
 *
 * The global CORS configuration as a file set (`pullCorsConfig`, `pushCorsConfig`, `splitCorsConfig`, `mergeCorsConfig` and
 * `corsConfigType` in `src/ops/ServiceOps.ts`). One file, `cors/cors-config.json`, holds three members: `corsServiceGlobal` (the
 * entry of the global service `CorsService`), `corsServices` (its configurations, which are its next descendents) and
 * `idmCorsConfig` (the IDM configuration `servletfilter/cors`). The type has two parts that are written to two places:
 *
 * - A pull reads only the service `CorsService` (the entry and its next descendents, two requests) and then, on a deployment that
 *   has IDM, the IDM configuration (one request). A classic deployment has no IDM: nothing is asked of it and the member is `{}`.
 *   A part that cannot be read, or that a push would refuse, ends the pull with an error and no file set.
 * - A push writes the IDM configuration first, then the entry, then each configuration. Every part has an outcome of its own and
 *   a part that fails does not stop the other. The ids of the two places are those of the type and never those of the file; a
 *   file that holds anything else for a part is the error of the outcome of that part and nothing is sent for it. A classic
 *   deployment is never sent the IDM part. The service is checked whole before its first request. `enabled` is sent as the file
 *   holds it and nothing is retried without it.
 * - The requests and the errors of a part never reach an outcome or a rejection: the bearer token and the bodies of the requests
 *   are taken out.
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording. The sample host is
 * `https://openam-matrix-<n>.example.com/am`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import { FrodoLib } from '../lib/FrodoLib';
import {
  routedTenant,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  everythingOf,
  facadePaths,
  FILL_SECRET_START,
  holdFillValues,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import { sourceText } from '../test/utils/SourceText';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';
import { AIC_PROTECTED_ENTITIES, readConfigEntity } from './IdmConfigOps';
import {
  corsConfigType,
  mergeCorsConfig,
  pullCorsConfig,
  pushCorsConfig,
  splitCorsConfig,
} from './ServiceOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(new URL('../test/golden/cors', import.meta.url));
const PATH = 'cors/cors-config.json';

type Entity = Record<string, any>;
type Held = {
  corsServiceGlobal: Entity;
  corsServices: Entity[];
  idmCorsConfig: Entity;
};

/** What the tenant answers, as the golden folder keeps it: the entry, two configurations and the filter of IDM. */
const ENTITY: Held = JSON.parse(
  readFileSync(join(GOLDEN, 'entity.json'), 'utf8')
);
/** The object that a file of the golden folder holds once read: the tenant answer without what a file leaves out. */
const FILE_OBJECT: Held = (() => {
  const held = JSON.parse(JSON.stringify(ENTITY)) as Held;
  for (const configuration of held.corsServices) {
    delete configuration.lastModifiedDate;
  }
  return held;
})();
const goldenText = (): string =>
  readFileSync(join(GOLDEN, 'files', PATH), 'utf8');
// a copy through JSON: `structuredClone` makes objects of the realm that runs the test runner, which the serializer does not sort
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const GLOBAL = '/am/json/global-config/services';
const ENTRY = `${GLOBAL}/CorsService`;
const DESCENDENTS = `${ENTRY}?_action=nextdescendents`;
const ALL_SERVICES = `${GLOBAL}?_action=nextdescendents`;
const IDM = '/openidm/config/servletfilter/cors';
const CONFIGURATION = (id: string) => `${ENTRY}/configuration/${id}`;
const GET_ENTRY = `GET ${ENTRY}`;
const POST_DESCENDENTS = `POST ${DESCENDENTS}`;
const GET_IDM = `GET ${IDM}`;
const PUT_IDM = `PUT ${IDM}`;
const PUT_ENTRY = `PUT ${ENTRY}`;
const PUT_CORS = `PUT ${CONFIGURATION('cors')}`;
const PUT_PARTNER = `PUT ${CONFIGURATION('partner')}`;
const ALL_PUTS = [PUT_IDM, PUT_ENTRY, PUT_CORS, PUT_PARTNER];
const CORS_SERVICE = 'CorsService';

const NOT_AVAILABLE: Route = {
  status: 403,
  data: {
    code: 403,
    message:
      'This operation is not available in PingOne Advanced Identity Cloud.',
  },
};

/** A tenant that holds the parts given, answers each write with what it was sent, and keeps every request. */
function tenantWith(
  held: Held = ENTITY,
  more: Record<string, Route> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant {
  return routedTenant(
    {
      [GET_ENTRY]: { data: copy(held.corsServiceGlobal) },
      [POST_DESCENDENTS]: { data: { result: copy(held.corsServices) } },
      [GET_IDM]: { data: copy(held.idmCorsConfig) },
      'PUT *': ({ body }) => ({ data: copy(body) as never }),
      ...more,
    },
    options
  );
}

/** The writes that a tenant saw, with their bodies. */
const writes = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method === 'PUT');
const lines = (tenant: RoutedTenant) => tenant.seen();
const putLines = (tenant: RoutedTenant) =>
  tenant.seen().filter((line) => line.startsWith('PUT '));
const bodyOf = (tenant: RoutedTenant, line: string) =>
  tenant.requests().find(({ method, path }) => `${method} ${path}` === line)
    ?.body as Entity;
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** The file of the golden folder with members changed: a member that is `undefined` is left out. */
const fileWith = (members: Record<string, unknown>): string => {
  const file = JSON.parse(goldenText());
  for (const [name, value] of Object.entries(members)) {
    if (value === undefined) delete file[name];
    else file[name] = value;
  }
  return JSON.stringify(file, null, 2);
};
const withEntry = (patch: Entity) => ({
  corsServiceGlobal: { ...ENTITY.corsServiceGlobal, ...patch },
});
const push = (
  tenant: RoutedTenant,
  text: string = goldenText(),
  files: Record<string, string> = {}
) =>
  pushCorsConfig({
    reader: readerOf({ [PATH]: text, ...files }),
    state: tenant.state,
  });
const configuration = (id: string, members: Entity = {}): Entity => ({
  _id: id,
  _type: { _id: 'configuration', collection: true, name: 'Cors Configuration' },
  enabled: true,
  ...members,
});

/**
 * Ids that are not one name of a request path: `a/b` and `a\\b` are two segments, `a?b` and `a#b` end the path, `a%2Fb` is decoded
 * by a server, `.` and `..` are resolved, a name that begins with `;` holds a matrix parameter, and a blank at an end is cut.
 */
const BAD_IDS = [
  '',
  'a/b',
  'a\\b',
  'a?b',
  'a#b',
  'a%2Fb',
  '..',
  '.',
  ' a',
  'a ',
  ';a',
  '.;a',
  '..;a',
];

describe('the descriptor', () => {
  it('lists the CORS configuration: a global type, static, for every deployment, at the places 60 of a pull and 70 of a push, and no volume', () => {
    expect(corsConfigType).toEqual({
      key: 'cors',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 60,
      importOrder: 70,
      pull: pullCorsConfig,
      push: pushCorsConfig,
    });
    expect(Object.keys(corsConfigType)).not.toContain('volume');
  });

  it('does not hold the filter of IDM among the entities that Cloud protects, so that the push of it is never skipped on a 403', () => {
    expect(AIC_PROTECTED_ENTITIES).not.toContain('servletfilter/cors');
  });
});

describe('splitCorsConfig', () => {
  const split = (held: Held = ENTITY) => splitCorsConfig(copy(held));
  const written = (held: Held = ENTITY) =>
    JSON.parse(split(held).files[0].content);

  it('gives the golden file set, byte for byte: one file, `cors/cors-config.json`, and the folder `cors` owned', () => {
    const set = split();

    expect(goldenDifferences(set, GOLDEN)).toEqual([]);
    expect(set.files.map((file) => file.path)).toEqual([PATH]);
    expect(set.ownedFolders).toEqual(['cors']);
  });

  it('holds the three members in order and the keys in order at every depth', () => {
    const file = written();

    expect(Object.keys(file)).toEqual([
      'corsServiceGlobal',
      'corsServices',
      'idmCorsConfig',
    ]);
    expect(Object.keys(file.corsServiceGlobal)).toEqual([
      '_id',
      '_rev',
      '_type',
      'enabled',
    ]);
    expect(Object.keys(file.corsServices[0])).toEqual(
      [...Object.keys(file.corsServices[0])].sort()
    );
    expect(Object.keys(file.idmCorsConfig.initParams)).toEqual(
      [...Object.keys(file.idmCorsConfig.initParams)].sort()
    );
  });

  it('escapes every `${` of a text, writes the text that is not ASCII as it is, and ends with one newline', () => {
    const { content } = split().files[0];

    expect(content).toContain('https://tenant-\\\\${sampleHost}.example.com');
    expect(content).not.toMatch(/[^\\]\$\{/);
    expect(content).toContain('réception');
    expect(content).not.toMatch(/\\u[0-9a-f]{4}/);
    expect(content.endsWith('}\n')).toBe(true);
    expect(content.endsWith('\n\n')).toBe(false);
  });

  it('keeps `_rev` and leaves out the modified properties at every depth, as the file of the command line did', () => {
    const held = copy(ENTITY);
    held.corsServices[1].lastModifiedBy = 'sample-admin';
    held.corsServices[1].nested = { modifiedDate: '2026-01-01', keep: true };
    held.corsServices[1]._rev = '7-sample';

    const file = written(held);

    expect(file.corsServiceGlobal._rev).toBe('515901845');
    expect(file.corsServices[1]._rev).toBe('7-sample');
    expect(file.corsServices[1].lastModifiedBy).toBeUndefined();
    expect(file.corsServices[1].nested).toEqual({ keep: true });
    expect(written().corsServices[0].lastModifiedDate).toBeUndefined();
  });

  it('leaves `location` and the next descendents out of the entry, and nothing else of it', () => {
    const held = copy(ENTITY);
    Object.assign(held.corsServiceGlobal, {
      location: 'global',
      nextDescendents: [configuration('stray')],
    });

    const file = written(held);

    expect(file.corsServiceGlobal).toEqual(ENTITY.corsServiceGlobal);
    expect(JSON.stringify(file)).not.toContain('stray');
  });

  it('keeps the configurations in the order that the tenant gave them, and an empty list for none', () => {
    const held = copy(ENTITY);
    held.corsServices = [
      configuration('c'),
      configuration('a'),
      configuration('b'),
    ];

    expect(written(held).corsServices.map((c: Entity) => c._id)).toEqual([
      'c',
      'a',
      'b',
    ]);
    held.corsServices = [];
    expect(written(held).corsServices).toEqual([]);
  });

  it('writes `{}` for the IDM member of a deployment that has no IDM', () => {
    const held = copy(ENTITY);
    held.idmCorsConfig = {};

    expect(written(held).idmCorsConfig).toEqual({});
    expect(split(held).files[0].content).toContain('"idmCorsConfig": {}');
  });

  /** What the command line wrote: `saveJsonToFile(data, path, false, true)` of the object that it built. */
  function writtenByTheCommandLine(held: Held): string {
    const folder = mkdtempSync(join(tmpdir(), 'cors-file-set-'));
    try {
      const path = join(folder, PATH);
      saveJsonToFile({
        data: {
          idmCorsConfig: copy(held.idmCorsConfig),
          corsServices: copy(held.corsServices),
          corsServiceGlobal: copy(held.corsServiceGlobal),
        },
        filename: path,
        includeMeta: false,
        keepRev: true,
        state: routedTenant({}).state,
      });
      return readFileSync(path, 'utf8');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  const SCENARIOS: [string, number, boolean | undefined][] = [
    ['cloud', 0, true],
    ['cloud', 1, true],
    ['cloud', 3, true],
    ['cloud', 1, false],
    ['cloud', 1, undefined],
    ['forgeops', 1, true],
    ['forgeops', 3, false],
    ['forgeops', 0, undefined],
    ['classic', 0, true],
    ['classic', 1, true],
    ['classic', 3, true],
    ['classic', 1, false],
  ];
  it.each(SCENARIOS)(
    'gives the bytes that `saveJsonToFile` gives with `_rev` kept, for a text without `${`: %s, %s configurations, enabled %s',
    (deployment, count, enabled) => {
      const held: Held = {
        corsServiceGlobal: { ...ENTITY.corsServiceGlobal },
        corsServices: Array.from({ length: count }, (_, place) =>
          configuration(`c${place}`, { acceptedOrigins: [`https://o${place}`] })
        ),
        idmCorsConfig:
          deployment === 'classic' ? {} : copy(ENTITY.idmCorsConfig),
      };
      if (enabled === undefined) delete held.corsServiceGlobal.enabled;
      else held.corsServiceGlobal.enabled = enabled;

      expect(split(held).files[0].content).toBe(writtenByTheCommandLine(held));
    }
  );

  it('gives a file that is a fixed point: the file, read and split again, is the file', () => {
    const read = JSON.parse(goldenText().replaceAll('\\\\${', '${'));

    expect(splitCorsConfig(read).files).toEqual([
      { path: PATH, content: goldenText() },
    ]);
  });

  it('does not change what it is given, and shares nothing with it', () => {
    const held = copy(ENTITY);
    Object.assign(held.corsServiceGlobal, {
      location: 'global',
      nextDescendents: [],
    });
    const before = JSON.stringify(held);

    const set = splitCorsConfig(held);
    held.corsServices[0].acceptedOrigins.push('https://changed.example.com');

    expect(JSON.stringify(held)).not.toBe(before);
    expect(set.files[0].content).not.toContain('changed.example.com');
    held.corsServices[0].acceptedOrigins.pop();
    expect(JSON.stringify(held)).toBe(before);
  });

  describe('refuses what a push would refuse, and what is not a part, with an error and no file set', () => {
    const refused = (held: Record<string, unknown>) => () =>
      splitCorsConfig(held as never);

    it.each([
      [
        'an entry that is a list',
        { corsServiceGlobal: [] },
        'holds no entry of the global service CorsService that is a JSON object',
      ],
      [
        'an entry that is a text',
        { corsServiceGlobal: 'text' },
        'holds no entry of the global service CorsService that is a JSON object',
      ],
      [
        'an entry that is null',
        { corsServiceGlobal: null },
        'holds no entry of the global service CorsService that is a JSON object',
      ],
      [
        'no entry',
        { corsServiceGlobal: undefined },
        'holds no entry of the global service CorsService that is a JSON object',
      ],
      [
        'an entry of another service type',
        { corsServiceGlobal: { _type: { _id: 'Other' } } },
        'does not hold the service type',
      ],
      [
        'an entry with no type',
        { corsServiceGlobal: { _id: '' } },
        'does not hold the service type',
      ],
      [
        'configurations that are not a list',
        { corsServices: {} },
        'holds no list of the configurations',
      ],
      [
        'no list of configurations',
        { corsServices: undefined },
        'holds no list of the configurations',
      ],
      [
        'a configuration that is a text',
        { corsServices: ['text'] },
        'configuration 1 of the global service CorsService is not a JSON object',
      ],
      [
        'a configuration without an _id',
        { corsServices: [{ _type: { _id: 't' } }] },
        'holds no _id that is a text',
      ],
      [
        'a configuration without a type',
        { corsServices: [{ _id: 'a' }] },
        'holds no _type._id that is a text',
      ],
      [
        'a duplicate _id',
        { corsServices: [configuration('a'), configuration('a')] },
        'holds an _id that configuration 1 holds as well',
      ],
      [
        'an IDM member that is a list',
        { idmCorsConfig: [] },
        'holds no IDM configuration servletfilter/cors that is a JSON object',
      ],
      [
        'an IDM member that is a text',
        { idmCorsConfig: 'text' },
        'holds no IDM configuration servletfilter/cors that is a JSON object',
      ],
      [
        'an IDM member that is null',
        { idmCorsConfig: null },
        'holds no IDM configuration servletfilter/cors that is a JSON object',
      ],
      [
        'no IDM member',
        { idmCorsConfig: undefined },
        'holds no IDM configuration servletfilter/cors that is a JSON object',
      ],
    ])('for %s', (_name, patch, reason) => {
      expect(refused({ ...copy(ENTITY), ...patch })).toThrow(FrodoError);
      expect(refused({ ...copy(ENTITY), ...patch })).toThrow(reason);
    });

    it.each(BAD_IDS)('for a configuration whose _id is %j', (id) => {
      expect(
        refused({ ...copy(ENTITY), corsServices: [configuration(id)] })
      ).toThrow(FrodoError);
    });

    it.each(BAD_IDS)('for a configuration whose type id is %j', (id) => {
      expect(
        refused({
          ...copy(ENTITY),
          corsServices: [configuration('a', { _type: { _id: id } })],
        })
      ).toThrow(FrodoError);
    });

    it('with a message that names the position and never holds the id', () => {
      const marker = 'zz-marker?x';
      const error = (() => {
        try {
          splitCorsConfig({
            ...copy(ENTITY),
            corsServices: [configuration('ok'), configuration(marker)],
          });
        } catch (e) {
          return e;
        }
      })() as FrodoError;

      expect(error.message).toContain('configuration 2');
      expect(everythingOf(error)).not.toContain('zz-marker');
    });

    it('but takes a configuration named like a property of every object', () => {
      const set = splitCorsConfig({
        ...copy(ENTITY),
        corsServices: [
          configuration('constructor'),
          configuration('toString'),
          configuration('__proto__'),
        ],
      });

      expect(
        JSON.parse(set.files[0].content).corsServices.map((c: Entity) => c._id)
      ).toEqual(['constructor', 'toString', '__proto__']);
    });
  });
});

describe('mergeCorsConfig', () => {
  const merged = (files: Record<string, string>, state = tenantWith().state) =>
    mergeCorsConfig({ reader: readerOf(files), state });

  it('gives the object of the file with the escaped `${` as text, whatever it holds', async () => {
    expect(await merged({ [PATH]: goldenText() })).toEqual(FILE_OBJECT);
    expect(
      await merged({ [PATH]: '{"idmCorsConfig":{"_id":"other"},"more":1}' })
    ).toEqual({ idmCorsConfig: { _id: 'other' }, more: 1 });
  });

  it('asks for the one file and lists nothing', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'cors/other.json': '{}',
    });

    await mergeCorsConfig({ reader, state: tenantWith().state });

    expect(asked).toEqual({ read: [PATH], listed: [] });
  });

  it('fills a placeholder that the state has a value for, and fails for one that has none, without showing a value', async () => {
    const withValue = tenantWith().state;
    withValue.setEnv('CORS_ORIGIN', 'https://filled.example.com');
    const text = '{"corsServices":[{"acceptedOrigins":["${CORS_ORIGIN}"]}]}';

    expect(await merged({ [PATH]: text }, withValue)).toEqual({
      corsServices: [{ acceptedOrigins: ['https://filled.example.com'] }],
    });
    const error = await merged({ [PATH]: text }).catch((e) => e);
    expect(error).toBeInstanceOf(FrodoError);
    expect(messagesOf(error)).toContain('CORS_ORIGIN');
  });

  it.each([
    ['is not there', undefined],
    ['is not JSON', '{"corsServices":'],
    ['holds a list', '[]'],
    ['holds a text', '"cors"'],
    ['holds `null`', 'null'],
    ['holds a number', '5'],
  ])('rejects for a file that %s', async (_name, text) => {
    await expect(
      merged(text === undefined ? {} : { [PATH]: text })
    ).rejects.toBeInstanceOf(FrodoError);
  });
});

describe.each(['state', 'environment'] as const)(
  'a file of the CORS configuration that is not JSON once its placeholders are filled, with the values in the %s',
  (mode) => {
    // V8 puts a window of the text that failed into the message of its parse error: the value of a placeholder would reach it
    let restore: () => void = () => undefined;
    afterEach(() => restore());
    const holding = () => {
      const tenant = tenantWith();
      restore = holdFillValues(tenant.state, mode);
      return tenant;
    };

    it.each(textsThatFailAfterTheFill(''))(
      'is one outcome with the path of the file and no request, and no part of the value, for a file that is $name',
      async ({ text }) => {
        const tenant = holding();

        const outcomes = await push(tenant, text);

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(PATH);
        expect(tenant.seen()).toEqual([]);
        expect(everythingOf(outcomes[0].error)).not.toContain(
          FILL_SECRET_START
        );
        expect(
          chainOf(outcomes[0].error).some((e) => e instanceof SyntaxError)
        ).toBe(false);
      }
    );
  }
);

describe('pullCorsConfig', () => {
  const pull = (tenant: RoutedTenant) =>
    pullCorsConfig({ state: tenant.state });
  const BOTH = [GET_ENTRY, POST_DESCENDENTS, GET_IDM];

  it.each([
    ['Cloud', 'cloud'],
    ['ForgeOps', 'forgeops'],
  ])(
    'reads the service and then the IDM configuration on %s: three requests, the entry and its descendents of the one service, and no list of the services',
    async (_name, deployment) => {
      const tenant = tenantWith(ENTITY, {}, { deployment });

      const result = await pull(tenant);

      expect(tenant.seen()).toEqual(BOTH);
      expect(tenant.seen()).not.toContain(`POST ${ALL_SERVICES}`);
      expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    }
  );

  it('asks the same of a Cloud tenant that is an IGA tenant', async () => {
    const tenant = tenantWith();
    tenant.state.setIsIGA(true);

    const result = await pull(tenant);

    expect(tenant.seen()).toEqual(BOTH);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('asks the IDM configuration when the deployment type is not set: only a classic deployment has none', async () => {
    const tenant = tenantWith();
    tenant.state.setDeploymentType(undefined as never);

    await pull(tenant);

    expect(tenant.seen()).toContain(GET_IDM);
  });

  it('asks for the service alone on a classic deployment, nothing under `/openidm`, and writes `{}` for the IDM member, with no finding', async () => {
    const tenant = tenantWith(
      { ...copy(ENTITY), idmCorsConfig: {} },
      {},
      { deployment: 'classic' }
    );

    const result = await pull(tenant);

    expect(tenant.seen()).toEqual([GET_ENTRY, POST_DESCENDENTS]);
    expect(tenant.seen().some((line) => line.includes('/openidm'))).toBe(false);
    expect(JSON.parse(result.fileSet.files[0].content).idmCorsConfig).toEqual(
      {}
    );
    expect(result.findings).toEqual([]);
  });

  it('writes nothing, and gives the file set and no finding and nothing else', async () => {
    const tenant = tenantWith();

    const result = await pull(tenant);

    expect(writes(tenant)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('gives the same file set twice, and `corsServices: []` for a service without configurations', async () => {
    const first = await pull(tenantWith());
    const second = await pull(tenantWith());
    const none = await pull(tenantWith({ ...copy(ENTITY), corsServices: [] }));

    expect(second).toEqual(first);
    expect(JSON.parse(none.fileSet.files[0].content).corsServices).toEqual([]);
  });

  it('keeps the order of the configurations that the tenant gave', async () => {
    const held = {
      ...copy(ENTITY),
      corsServices: [configuration('z'), configuration('a')],
    };

    const result = await pull(tenantWith(held));

    expect(
      JSON.parse(result.fileSet.files[0].content).corsServices.map(
        (c: Entity) => c._id
      )
    ).toEqual(['z', 'a']);
  });

  it('reads the IDM configuration as it is: a value that the state holds is not put back as a placeholder', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('SAMPLE_WORD', 'réception');

    const result = await pull(tenant);

    expect(result.fileSet.files[0].content).toContain('réception');
    expect(result.fileSet.files[0].content).not.toContain('SAMPLE_WORD');
  });

  describe('a part that cannot be read ends the pull with an error that names the part, and no file set', () => {
    const TOKEN = 'sample-bearer-token';
    it.each([
      [
        'the entry fails with a 500',
        { [GET_ENTRY]: { status: 500, data: { code: 500 } } },
        'CorsService',
        [GET_ENTRY, POST_DESCENDENTS],
      ],
      [
        'the entry is not there (404)',
        { [GET_ENTRY]: { status: 404, data: { code: 404 } } },
        'CorsService',
        [GET_ENTRY, POST_DESCENDENTS],
      ],
      [
        'the descendents fail with a 500',
        { [POST_DESCENDENTS]: { status: 500, data: { code: 500 } } },
        'CorsService',
        [GET_ENTRY, POST_DESCENDENTS],
      ],
      [
        'Cloud says the service is not available',
        { [GET_ENTRY]: NOT_AVAILABLE, [POST_DESCENDENTS]: NOT_AVAILABLE },
        'CorsService',
        [GET_ENTRY, POST_DESCENDENTS],
      ],
      [
        'the IDM configuration is not there (404)',
        { [GET_IDM]: { status: 404, data: { code: 404 } } },
        'servletfilter/cors',
        BOTH,
      ],
      [
        'the IDM configuration fails with a 500',
        { [GET_IDM]: { status: 500, data: { code: 500 } } },
        'servletfilter/cors',
        BOTH,
      ],
    ] as const)('when %s', async (_name, routes, part, expected) => {
      const tenant = tenantWith(ENTITY, routes as Record<string, Route>);

      const error = await pull(tenant).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(messagesOf(error)).toContain(part);
      // the IDM configuration is not asked for after the service failed
      expect(tenant.seen()).toEqual(expected);
      // no request of the failed read is kept: its headers hold the bearer token
      expect(reachableTextOf(error)).not.toContain(TOKEN);
    });

    it('after a control: the error that the api layer throws for the same failure does hold the token, so that the check above can fail', async () => {
      const tenant = tenantWith(ENTITY, {
        [GET_IDM]: { status: 500, data: { code: 500 } },
      });

      const error = await readConfigEntity({
        entityId: 'servletfilter/cors',
        state: tenant.state,
      }).catch((e) => e);

      expect(reachableTextOf(error)).toContain(TOKEN);
    });

    it.each([
      ['an entry that is a list', { [GET_ENTRY]: { data: [] } }],
      [
        'an entry of another type',
        { [GET_ENTRY]: { data: { _type: { _id: 'Other' } } } },
      ],
      [
        'an answer of the descendents with no list',
        { [POST_DESCENDENTS]: { data: {} } },
      ],
      [
        'a configuration whose _id is not one name',
        { [POST_DESCENDENTS]: { data: { result: [configuration('a/b')] } } },
      ],
      ['an IDM configuration that is a list', { [GET_IDM]: { data: [] } }],
    ] as const)(
      'when the tenant answers %s: nothing that a push would refuse is written to a file',
      async (_name, routes) => {
        const tenant = tenantWith(ENTITY, routes as Record<string, Route>);

        await expect(pull(tenant)).rejects.toBeInstanceOf(FrodoError);
      }
    );

    it('needs the scope of Access Management: a token of another scope sends nothing, and the pull rejects', async () => {
      const tenant = tenantWith(ENTITY, {}, { scope: 'fr:idm:*' });

      await expect(pull(tenant)).rejects.toBeInstanceOf(FrodoError);

      expect(tenant.seen()).toEqual([]);
    });
  });
});

describe('pushCorsConfig', () => {
  describe('the requests of a push, and their order: the IDM configuration, the entry, then each configuration', () => {
    it('on Cloud: a PUT for the filter, one for the entry and one for each configuration, and no read', async () => {
      const tenant = tenantWith();

      const outcomes = await push(tenant);

      expect(outcomes).toEqual([
        { id: 'servletfilter/cors' },
        { id: 'CorsService' },
      ]);
      expect(lines(tenant)).toEqual(ALL_PUTS);
    });

    it('on ForgeOps: three PUTs for a service with one configuration', async () => {
      const tenant = tenantWith(ENTITY, {}, { deployment: 'forgeops' });
      const held = fileWith({
        corsServices: [JSON.parse(goldenText()).corsServices[0]],
      });

      await push(tenant, held);

      expect(lines(tenant)).toEqual([PUT_IDM, PUT_ENTRY, PUT_CORS]);
    });

    it('on a classic deployment: the entry and each configuration, nothing under `/openidm`, whatever the file holds', async () => {
      const tenant = tenantWith(ENTITY, {}, { deployment: 'classic' });

      await push(tenant);

      expect(lines(tenant)).toEqual([PUT_ENTRY, PUT_CORS, PUT_PARTNER]);
    });

    it('with the bodies that the file holds: the filter as it is, the entry without `_rev`, `location` and descendents, each configuration as it is', async () => {
      const tenant = tenantWith();

      await push(tenant);

      expect(bodyOf(tenant, PUT_IDM)).toEqual(ENTITY.idmCorsConfig);
      expect(bodyOf(tenant, PUT_ENTRY)).toEqual({
        _id: '',
        _type: ENTITY.corsServiceGlobal._type,
        enabled: true,
      });
      expect(bodyOf(tenant, PUT_CORS)).toEqual(FILE_OBJECT.corsServices[0]);
      expect(bodyOf(tenant, PUT_PARTNER)).toEqual(FILE_OBJECT.corsServices[1]);
    });

    it('never sends the `_rev`, the `location` or a `nextDescendents` member of the entry', async () => {
      const tenant = tenantWith();

      await push(tenant);

      const sent = JSON.stringify(bodyOf(tenant, PUT_ENTRY));
      expect(sent).not.toMatch(/_rev|location|nextDescendents/);
    });

    it('deletes nothing and sends no read: every request of a push is a PUT, and a configuration that the file lacks has no request', async () => {
      const tenant = tenantWith();

      await push(tenant, fileWith({ corsServices: [] }));

      expect(lines(tenant)).toEqual([PUT_IDM, PUT_ENTRY]);
      expect(tenant.requests().map(({ method }) => method)).toEqual([
        'PUT',
        'PUT',
      ]);
    });

    it('writes every configuration of a big file: 1200 distinct ones are 1200 PUTs, none is left out and none is sent twice', async () => {
      const tenant = tenantWith();
      const ids = Array.from({ length: 1200 }, (_, place) => `c${place}`);

      const outcomes = await push(
        tenant,
        fileWith({ corsServices: ids.map((id) => configuration(id)) })
      );

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', false],
        ['CorsService', false],
      ]);
      const sent = lines(tenant);
      expect(sent).toHaveLength(2 + ids.length);
      expect(sent.slice(0, 2)).toEqual([PUT_IDM, PUT_ENTRY]);
      expect([...sent.slice(2)].sort()).toEqual(
        ids.map((id) => `PUT ${CONFIGURATION(id)}`).sort()
      );
    });

    it('gives one outcome for each part, the IDM part first', async () => {
      const outcomes = await push(tenantWith());

      expect(outcomes.map(({ id }) => id)).toEqual([
        'servletfilter/cors',
        'CorsService',
      ]);
    });

    it('takes no option and no callback: a callback that is handed to it is never called', async () => {
      const callback = jest.fn();

      const outcomes = await pushCorsConfig({
        reader: readerOf({ [PATH]: goldenText() }),
        resultCallback: callback,
        state: tenantWith().state,
      } as never);

      expect(outcomes).toHaveLength(2);
      expect(callback).not.toHaveBeenCalled();
    });

    it('asks the reader for the one file, and lists nothing', async () => {
      const { reader, asked } = countingReader({
        [PATH]: goldenText(),
        'cors/other.json': '{}',
      });

      await pushCorsConfig({ reader, state: tenantWith().state });

      expect(asked).toEqual({ read: [PATH], listed: [] });
    });
  });

  describe('enabled is sent as the file holds it: never stripped, defaulted or retried', () => {
    it.each([
      ['true', true],
      ['false', false],
    ])('for the entry that holds %s', async (_name, enabled) => {
      const tenant = tenantWith();

      const outcomes = await push(tenant, fileWith(withEntry({ enabled })));

      expect(outcomes.every(({ error }) => !error)).toBe(true);
      expect(bodyOf(tenant, PUT_ENTRY).enabled).toBe(enabled);
    });

    it('for an entry that holds none (a file of the command line): none is sent', async () => {
      const entry = { ...ENTITY.corsServiceGlobal };
      delete entry.enabled;
      const tenant = tenantWith();

      await push(tenant, fileWith({ corsServiceGlobal: entry }));

      expect('enabled' in bodyOf(tenant, PUT_ENTRY)).toBe(false);
    });

    it('for each configuration: true and false as the file holds them', async () => {
      const tenant = tenantWith();

      await push(tenant);

      expect(bodyOf(tenant, PUT_CORS).enabled).toBe(true);
      expect(bodyOf(tenant, PUT_PARTNER).enabled).toBe(false);
    });

    it('is a failed outcome of the service when the tenant refuses an entry that is disabled (a 400): one request for the entry, the filter is written, nothing is retried and the configurations are not written', async () => {
      const tenant = tenantWith(ENTITY, {
        [PUT_ENTRY]: { status: 400, data: { code: 400, message: 'sample' } },
      });

      const outcomes = await push(
        tenant,
        fileWith(withEntry({ enabled: false }))
      );

      expect(lines(tenant)).toEqual([PUT_IDM, PUT_ENTRY]);
      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', false],
        ['CorsService', true],
      ]);
      expect(
        chainOf(outcomes[1].error).some(
          (cause) =>
            (cause as { response?: { status?: number } }).response?.status ===
            400
        )
      ).toBe(true);
      expect(messagesOf(outcomes[1].error)).toContain('CorsService');
    });
  });

  describe('a part that fails does not stop the other, and what is written stays', () => {
    it('a failing write of the filter is the error of its outcome, and the service is written', async () => {
      const tenant = tenantWith(ENTITY, {
        [PUT_IDM]: { status: 500, data: { code: 500 } },
      });

      const outcomes = await push(tenant);

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', true],
        ['CorsService', false],
      ]);
      expect(lines(tenant)).toEqual(ALL_PUTS);
    });

    it('a failing write of a configuration is the error of the service: the entry was written, and the other configuration was tried', async () => {
      const tenant = tenantWith(ENTITY, {
        [PUT_CORS]: { status: 500, data: { code: 500 } },
      });

      const outcomes = await push(tenant);

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', false],
        ['CorsService', true],
      ]);
      expect(lines(tenant)).toContain(PUT_ENTRY);
      expect(lines(tenant)).toContain(PUT_PARTNER);
    });

    it('two failing parts are two errors, one in each outcome', async () => {
      const tenant = tenantWith(ENTITY, {
        [PUT_IDM]: { status: 500, data: { code: 500 } },
        [PUT_ENTRY]: { status: 500, data: { code: 500 } },
      });

      const outcomes = await push(tenant);

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([true, true]);
      expect(lines(tenant)).toEqual([PUT_IDM, PUT_ENTRY]);
    });
  });

  describe('the IDM part on a deployment that has IDM: a file that holds no filter for it is the error of its outcome, nothing is sent to IDM, and the service is written', () => {
    const SERVICE_ONLY = [PUT_ENTRY, PUT_CORS, PUT_PARTNER];

    it.each(['cloud', 'forgeops'])(
      'on %s, for a file that was pulled from a classic deployment (`{}`)',
      async (deployment) => {
        const tenant = tenantWith(ENTITY, {}, { deployment });

        const outcomes = await push(tenant, fileWith({ idmCorsConfig: {} }));

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['servletfilter/cors', true],
          ['CorsService', false],
        ]);
        expect(lines(tenant)).toEqual(SERVICE_ONLY);
        expect(tenant.seen().some((line) => line.includes('undefined'))).toBe(
          false
        );
        expect(messagesOf(outcomes[0].error)).toContain('idmCorsConfig');
      }
    );

    it.each([
      ['no member', { idmCorsConfig: undefined }],
      ['a list', { idmCorsConfig: [] }],
      ['a text', { idmCorsConfig: 'text' }],
      ['null', { idmCorsConfig: null }],
      ['a number', { idmCorsConfig: 5 }],
      ['an object without an _id', { idmCorsConfig: { initParams: {} } }],
      [
        'an _id that is not a text',
        { idmCorsConfig: { _id: 5, initParams: {} } },
      ],
      [
        'the _id of another configuration',
        { idmCorsConfig: { _id: 'servletfilter/other', initParams: {} } },
      ],
      [
        'the _id of the filter in another spelling',
        { idmCorsConfig: { _id: 'ServletFilter/cors', initParams: {} } },
      ],
      [
        'a filter that holds an _id and no initParams',
        { idmCorsConfig: { _id: 'servletfilter/cors' } },
      ],
      [
        'a filter whose initParams is a text',
        { idmCorsConfig: { _id: 'servletfilter/cors', initParams: 'text' } },
      ],
      [
        'a filter whose initParams is a list',
        { idmCorsConfig: { _id: 'servletfilter/cors', initParams: [] } },
      ],
      [
        'a filter whose initParams is null',
        { idmCorsConfig: { _id: 'servletfilter/cors', initParams: null } },
      ],
      [
        'a filter whose initParams is a number',
        { idmCorsConfig: { _id: 'servletfilter/cors', initParams: 5 } },
      ],
      [
        'the _id of a path out of the folder',
        {
          idmCorsConfig: {
            _id: 'servletfilter/cors/../../managed/x',
            initParams: {},
          },
        },
      ],
    ])('for %s', async (_name, patch) => {
      const tenant = tenantWith();

      const outcomes = await push(tenant, fileWith(patch));

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', true],
        ['CorsService', false],
      ]);
      expect(lines(tenant)).toEqual(SERVICE_ONLY);
    });

    it('says why: an empty filter, a part that is no object, an id that is not the id of the filter and a filter without initParams are four reasons', async () => {
      const reasonOf = async (patch: Record<string, unknown>) =>
        messagesOf((await push(tenantWith(), fileWith(patch)))[0].error);

      expect(await reasonOf({ idmCorsConfig: {} })).toContain(
        'holds an empty idmCorsConfig'
      );
      expect(await reasonOf({ idmCorsConfig: [] })).toContain(
        'holds no idmCorsConfig that is a JSON object'
      );
      expect(await reasonOf({ idmCorsConfig: undefined })).toContain(
        'holds no idmCorsConfig that is a JSON object'
      );
      expect(
        await reasonOf({ idmCorsConfig: { _id: 'other', initParams: {} } })
      ).toContain('does not hold the id of the IDM configuration');
      expect(
        await reasonOf({ idmCorsConfig: { _id: 'servletfilter/cors' } })
      ).toContain('holds no initParams that is a JSON object');
      // a filter that fails two checks is refused for the first one: the id
      expect(await reasonOf({ idmCorsConfig: { _id: 'other' } })).toContain(
        'does not hold the id of the IDM configuration'
      );
    });

    it('refuses a filter without initParams for what the push of it would do, with no request to IDM and no read of the tenant', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { _id: 'servletfilter/cors' } })
      );

      expect(outcomes[0].id).toBe('servletfilter/cors');
      expect(messagesOf(outcomes[0].error)).toContain('written whole');
      expect(tenant.seen().some((line) => line.includes('/openidm'))).toBe(
        false
      );
    });

    it.each([
      ['an empty initParams', { _id: 'servletfilter/cors', initParams: {} }],
      [
        'the allowed origins only',
        {
          _id: 'servletfilter/cors',
          initParams: { allowedOrigins: 'https://app.example.com' },
        },
      ],
    ])(
      'writes a filter that holds %s, as the file holds it and no more: the members that the file lacks are not taken from the tenant',
      async (_name, filter) => {
        const tenant = tenantWith();

        const outcomes = await push(
          tenant,
          fileWith({ idmCorsConfig: filter })
        );

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['servletfilter/cors', false],
          ['CorsService', false],
        ]);
        expect(lines(tenant)).toEqual(ALL_PUTS);
        expect(bodyOf(tenant, PUT_IDM)).toEqual(filter);
      }
    );

    it('writes a filter that holds a script with a syntax error as it is: the script hooks of the filter are not validated, as the import of the commands did not', async () => {
      const tenant = tenantWith();
      const filter = {
        ...ENTITY.idmCorsConfig,
        hook: { type: 'text/javascript', source: 'this is not ( valid' },
      };

      const outcomes = await push(tenant, fileWith({ idmCorsConfig: filter }));

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(bodyOf(tenant, PUT_IDM).hook).toEqual(filter.hook);
    });

    it('never shows the id that the file holds, which is what a placeholder was filled with', async () => {
      const tenant = tenantWith();
      tenant.state.setEnv('CORS_FILTER', 'zz-sentinel-9f3a');

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { _id: '${CORS_FILTER}' } })
      );

      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(reachableTextOf(outcomes)).not.toContain('zz-sentinel');
    });
  });

  describe('a classic deployment is never sent the IDM part', () => {
    const classic = () => tenantWith(ENTITY, {}, { deployment: 'classic' });

    it('says so in a skipped outcome when the file holds a filter, and writes the service', async () => {
      const tenant = classic();

      const outcomes = await push(tenant);

      expect(outcomes).toHaveLength(2);
      expect(outcomes[0].id).toBe('servletfilter/cors');
      expect(outcomes[0].skipped).toEqual(expect.any(String));
      expect(outcomes[0].error).toBeUndefined();
      expect(outcomes[1]).toEqual({ id: 'CorsService' });
      expect(tenant.seen().some((line) => line.includes('/openidm'))).toBe(
        false
      );
    });

    it.each([
      [
        '`{}` (what a pull of a classic deployment wrote)',
        { idmCorsConfig: {} },
      ],
      ['no member', { idmCorsConfig: undefined }],
      ['a list', { idmCorsConfig: [] }],
      ['a text', { idmCorsConfig: 'text' }],
      ['null', { idmCorsConfig: null }],
    ])(
      'has no outcome for the IDM part when the file holds %s',
      async (_name, patch) => {
        const tenant = classic();

        const outcomes = await push(tenant, fileWith(patch));

        expect(outcomes).toEqual([{ id: 'CorsService' }]);
        expect(lines(tenant)).toEqual([PUT_ENTRY, PUT_CORS, PUT_PARTNER]);
      }
    );

    it('says skipped for a filter that holds no initParams as well: the filter is never sent, so nothing of it is checked', async () => {
      const tenant = classic();

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { _id: 'servletfilter/cors' } })
      );

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', false],
        ['CorsService', false],
      ]);
      expect(outcomes[0].skipped).toEqual(expect.any(String));
      expect(lines(tenant)).toEqual([PUT_ENTRY, PUT_CORS, PUT_PARTNER]);
    });

    it.each([
      [
        'another _id',
        { _id: 'servletfilter/other', initParams: {}, note: 'x' },
      ],
      ['no _id', { initParams: {}, note: 'x' }],
      ['an _id that is not a text', { _id: 5, initParams: {} }],
      ['an _id in another spelling', { _id: 'ServletFilter/cors' }],
    ])(
      'says skipped for a filter that holds %s as well: the filter is never sent, so nothing of it is checked',
      async (_name, filter) => {
        const tenant = classic();

        const outcomes = await push(
          tenant,
          fileWith({ idmCorsConfig: filter })
        );

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['servletfilter/cors', false],
          ['CorsService', false],
        ]);
        expect(outcomes[0].skipped).toEqual(expect.any(String));
        expect(lines(tenant)).toEqual([PUT_ENTRY, PUT_CORS, PUT_PARTNER]);
      }
    );

    it('does not say skipped for another deployment type, or for none', async () => {
      const tenant = tenantWith();
      tenant.state.setDeploymentType(undefined as never);

      const outcomes = await push(tenant);

      expect(outcomes.map(({ skipped }) => skipped)).toEqual([
        undefined,
        undefined,
      ]);
      expect(lines(tenant)).toContain(PUT_IDM);
    });
  });

  describe('the service part is checked whole before its first request: a refusal sends nothing to Access Management and the filter is still written', () => {
    const REFUSALS: [string, Record<string, unknown>][] = [
      ['an entry that is a list', { corsServiceGlobal: [] }],
      ['an entry that is a text', { corsServiceGlobal: 'text' }],
      ['an entry that is null', { corsServiceGlobal: null }],
      ['no entry', { corsServiceGlobal: undefined }],
      [
        'an entry of another service type',
        withEntry({ _type: { _id: 'OtherService' } }),
      ],
      [
        'an entry of the type in another spelling',
        withEntry({ _type: { _id: 'corsservice' } }),
      ],
      ['an entry with no type', withEntry({ _type: undefined })],
      [
        'an entry that holds a nextDescendents member',
        withEntry({ nextDescendents: [] }),
      ],
      ['configurations that are an object', { corsServices: {} }],
      ['configurations that are a text', { corsServices: 'text' }],
      ['no configurations', { corsServices: undefined }],
      ['a configuration that is a text', { corsServices: ['text'] }],
      ['a configuration that is null', { corsServices: [null] }],
      [
        'a configuration without an _id',
        { corsServices: [{ _type: { _id: 'configuration' } }] },
      ],
      [
        'a configuration whose _id is a number',
        { corsServices: [configuration('x', { _id: 5 })] },
      ],
      ['a configuration without a type', { corsServices: [{ _id: 'a' }] }],
      [
        'two configurations with one _id',
        { corsServices: [configuration('a'), configuration('a')] },
      ],
      ...BAD_IDS.map((id): [string, Record<string, unknown>] => [
        `a configuration whose _id is ${JSON.stringify(id)}`,
        { corsServices: [configuration('fine'), configuration(id)] },
      ]),
      ...BAD_IDS.map((id): [string, Record<string, unknown>] => [
        `a configuration whose type id is ${JSON.stringify(id)}`,
        {
          corsServices: [
            configuration('fine'),
            configuration('a', { _type: { _id: id } }),
          ],
        },
      ]),
    ];

    it.each(REFUSALS)('for %s', async (_name, patch) => {
      const tenant = tenantWith();

      const outcomes = await push(tenant, fileWith(patch));

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', false],
        ['CorsService', true],
      ]);
      expect(lines(tenant)).toEqual([PUT_IDM]);
    });

    it.each([
      ['the _id', (id: string) => configuration(id)],
      [
        'the type id',
        (id: string) => configuration('a', { _type: { _id: id } }),
      ],
    ])(
      'for a name that holds `${…` once its placeholder is filled, in %s',
      async (_name, make) => {
        const tenant = tenantWith();
        tenant.state.setEnv('CORS_NAME', 'x${y}');

        const outcomes = await push(
          tenant,
          fileWith({ corsServices: [make('${CORS_NAME}')] })
        );

        expect(outcomes[1].error).toBeInstanceOf(FrodoError);
        expect(lines(tenant)).toEqual([PUT_IDM]);
        expect(reachableTextOf(outcomes)).not.toContain('x${y}');
      }
    );

    it('keeps the entry and the other configurations from being written when one configuration is refused', async () => {
      const tenant = tenantWith();

      await push(
        tenant,
        fileWith({
          corsServices: [
            configuration('one'),
            configuration('a/b'),
            configuration('three'),
          ],
        })
      );

      expect(lines(tenant)).toEqual([PUT_IDM]);
    });

    it.each([
      ['a text', 'text'],
      ['null', null],
      ['a list', []],
    ])(
      'says that a configuration that is %s is not a JSON object, and names its position',
      async (_name, configuration) => {
        const tenant = tenantWith();

        const outcomes = await push(
          tenant,
          fileWith({
            corsServices: [
              { ...JSON.parse(goldenText()).corsServices[0] },
              configuration,
            ],
          })
        );

        expect(messagesOf(outcomes[1].error)).toContain(
          'configuration 2 of the global service CorsService is not a JSON object'
        );
        expect(lines(tenant)).toEqual([PUT_IDM]);
      }
    );

    it('names the position of the configuration and never holds its id', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        fileWith({
          corsServices: [configuration('one'), configuration('zz-marker?x')],
        })
      );

      expect(messagesOf(outcomes[1].error)).toContain('configuration 2');
      expect(reachableTextOf(outcomes)).not.toContain('zz-marker');
    });

    it('takes a configuration named like a property of every object as one name, and writes it', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        fileWith({
          corsServices: [
            configuration('__proto__'),
            configuration('constructor'),
            configuration('toString'),
          ],
        })
      );

      expect(outcomes.every(({ error }) => !error)).toBe(true);
      expect(lines(tenant)).toEqual([
        PUT_IDM,
        PUT_ENTRY,
        `PUT ${CONFIGURATION('__proto__')}`,
        `PUT ${CONFIGURATION('constructor')}`,
        `PUT ${CONFIGURATION('toString')}`,
      ]);
    });

    it('refuses two configurations named `__proto__` as one id twice', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        fileWith({
          corsServices: [
            configuration('__proto__'),
            configuration('__proto__'),
          ],
        })
      );

      expect(outcomes[1].error).toBeInstanceOf(FrodoError);
      expect(lines(tenant)).toEqual([PUT_IDM]);
    });

    it('takes the id of the service from the type and never from the file: the PUT of the entry goes to `CorsService`', async () => {
      const tenant = tenantWith();

      await push(tenant);

      expect(tenant.seen()).toContain(PUT_ENTRY);
      expect(
        tenant
          .seen()
          .filter(
            (line) => line.startsWith('PUT') && !line.includes(CORS_SERVICE)
          )
      ).toEqual([PUT_IDM]);
    });

    it('does not read the name of the file for the id of a configuration: the `_id` of the file is the id', async () => {
      const tenant = tenantWith();

      await push(
        tenant,
        fileWith({ corsServices: [configuration('named-by-its-id')] })
      );

      expect(lines(tenant)).toContain(
        `PUT ${CONFIGURATION('named-by-its-id')}`
      );
    });
  });

  describe('a file that cannot be used is one outcome with its path, and no request', () => {
    it.each([
      ['is not there', undefined],
      ['is not JSON', '{"corsServices":'],
      ['holds a list', '[]'],
      ['holds a text', '"cors"'],
      ['holds `null`', 'null'],
    ])('when it %s', async (_name, text) => {
      const tenant = tenantWith();

      const outcomes = await pushCorsConfig({
        reader: readerOf(text === undefined ? {} : { [PATH]: text }),
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(PATH);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(tenant.seen()).toEqual([]);
    });

    it('is the outcome of a placeholder that has no value, which it names, and no request', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        fileWith({
          corsServices: [configuration('a', { note: '${CORS_GONE}' })],
        })
      );

      expect(outcomes.map(({ id }) => id)).toEqual([PATH]);
      expect(messagesOf(outcomes[0].error)).toContain('CORS_GONE');
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('what a push gives back never holds a request', () => {
    const TOKEN = 'sample-bearer-token';
    const BODY = 'zz-body-marker';
    const withBodyMarker = () =>
      fileWith({
        idmCorsConfig: { ...ENTITY.idmCorsConfig, note: BODY },
        corsServiceGlobal: { ...ENTITY.corsServiceGlobal, note: BODY },
        corsServices: [configuration('a', { note: BODY })],
      });
    const failing = (line: string): Record<string, Route> => ({
      [line]: { status: 500, data: { code: 500 } },
    });

    it('the control: the error that the api layer throws for a failed write holds the token and the body', async () => {
      const tenant = tenantWith(ENTITY, failing(GET_IDM));

      const error = await readConfigEntity({
        entityId: 'servletfilter/cors',
        state: tenant.state,
      }).catch((e) => e);

      expect(reachableTextOf(error)).toContain(TOKEN);
    });

    it.each([
      ['the write of the filter', PUT_IDM],
      ['the write of the entry', PUT_ENTRY],
      ['the write of a configuration', `PUT ${CONFIGURATION('a')}`],
    ])('when %s fails', async (_name, line) => {
      const tenant = tenantWith(ENTITY, failing(line));

      const outcomes = await push(tenant, withBodyMarker());

      expect(outcomes.some(({ error }) => error)).toBe(true);
      expect(lines(tenant)).toContain(line);
      for (const canary of [TOKEN, BODY, 'Bearer']) {
        expect(reachableTextOf(outcomes)).not.toContain(canary);
      }
    });

    describe('a reader that fails with the error of a request', () => {
      const requestError = () =>
        new AxiosError('remote store failed', 'ERR_BAD_RESPONSE', {
          headers: new AxiosHeaders({
            Authorization: 'Bearer SECRET-TOKEN-XYZ',
          }),
          url: 'https://store.example.com/files',
          method: 'get',
          data: JSON.stringify({ body: 'SECRET-BODY' }),
        } as never);

      it('leaves nothing of the request in the outcome of the file', async () => {
        const thrown: unknown[] = [];
        const reader = {
          listDirectory: async () => undefined,
          readFile: async (): Promise<never> => {
            const error = requestError();
            thrown.push(error);
            throw error;
          },
        };
        const tenant = tenantWith();

        const outcomes = await pushCorsConfig({ reader, state: tenant.state });

        // the control: the error as the reader threw it holds the token and the body
        expect(reachableTextOf(thrown[0])).toContain('SECRET-TOKEN-XYZ');
        expect(outcomes.map(({ id }) => id)).toEqual([PATH]);
        expect(reachableTextOf(outcomes)).not.toContain('SECRET-TOKEN-XYZ');
        expect(reachableTextOf(outcomes)).not.toContain('SECRET-BODY');
        expect(everythingOf(outcomes[0].error)).toContain(
          'remote store failed'
        );
        expect(tenant.seen()).toEqual([]);
      });
    });
  });

  describe('the check of the ESVs that a part names', () => {
    const SCOPE = 'fr:am:* fr:idm:* fr:idc:esv:read';
    const page = (ids: string[]) => ({
      result: ids.map((id) => ({
        _id: id,
        loaded: true,
        useInPlaceholders: true,
      })),
      resultCount: ids.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    });
    const esvTenant = (held: string[]) =>
      tenantWith(
        ENTITY,
        {
          'GET /environment/variables': { data: page(held) },
          'GET /environment/secrets': { data: page([]) },
        },
        { scope: SCOPE }
      );
    const NAMED = '&{esv.example.name}';
    const esvReads = (tenant: RoutedTenant) =>
      tenant.seen().filter((line) => line.includes('/environment/'));
    const codeOf = (outcomeError: unknown) =>
      (outcomeError as FrodoError & { originalErrors: FrodoError[] })
        .originalErrors[0].code;

    it('refuses the filter that names an ESV that the tenant does not hold, and writes the service', async () => {
      const tenant = esvTenant([]);

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { ...ENTITY.idmCorsConfig, note: NAMED } })
      );

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', true],
        ['CorsService', false],
      ]);
      expect(codeOf(outcomes[0].error)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(putLines(tenant)).toEqual([PUT_ENTRY, PUT_CORS, PUT_PARTNER]);
    });

    it.each([
      [
        'the entry',
        { corsServiceGlobal: { ...ENTITY.corsServiceGlobal, note: NAMED } },
      ],
      [
        'a configuration',
        { corsServices: [configuration('a', { note: NAMED })] },
      ],
    ])(
      'refuses the whole service when %s names one, and writes the filter',
      async (_name, patch) => {
        const tenant = esvTenant([]);

        const outcomes = await push(tenant, fileWith(patch));

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['servletfilter/cors', false],
          ['CorsService', true],
        ]);
        expect(codeOf(outcomes[1].error)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
        expect(putLines(tenant)).toEqual([PUT_IDM]);
      }
    );

    it('writes both parts when the tenant holds the ESV', async () => {
      const tenant = esvTenant(['esv-example-name']);

      const outcomes = await push(
        tenant,
        fileWith({
          idmCorsConfig: { ...ENTITY.idmCorsConfig, note: NAMED },
          corsServices: [configuration('a', { note: NAMED })],
        })
      );

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(putLines(tenant)).toHaveLength(3);
    });

    it('asks for no ESV when no part names one', async () => {
      const tenant = esvTenant([]);

      await push(tenant);

      expect(esvReads(tenant)).toEqual([]);
    });

    it('does not check a part that is refused before: no ESV is read for a service that a refusal keeps from being written', async () => {
      const tenant = esvTenant([]);

      await push(
        tenant,
        fileWith({ corsServices: [configuration('a/b', { note: NAMED })] })
      );

      expect(esvReads(tenant)).toEqual([]);
    });

    it('does not check the filter for an ESV before it is checked itself: a filter without initParams is refused for that, and no ESV is read', async () => {
      const tenant = esvTenant([]);

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { _id: 'servletfilter/cors', note: NAMED } })
      );

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['servletfilter/cors', true],
        ['CorsService', false],
      ]);
      expect(messagesOf(outcomes[0].error)).toContain(
        'holds no initParams that is a JSON object'
      );
      expect(esvReads(tenant)).toEqual([]);
    });

    it('is not told by its name because an earlier push of the same state wrote that name in plain text: each push has its own list of written names', async () => {
      const tenant = esvTenant([]);
      const first = await push(
        tenant,
        fileWith({
          idmCorsConfig: {
            ...ENTITY.idmCorsConfig,
            note: '&{esv.shared.name}',
          },
        })
      );
      expect(messagesOf(first[0].error)).toContain('&{esv.shared.name}');

      tenant.state.setEnv('ESV_PART', 'shared.name');
      const second = await push(
        tenant,
        fileWith({
          idmCorsConfig: {
            ...ENTITY.idmCorsConfig,
            note: '&{esv.${ESV_PART}}',
          },
        })
      );

      expect(second[0].error).toBeInstanceOf(FrodoError);
      expect(reachableTextOf(second)).not.toContain('shared.name');
    });

    it('leaves no request in the outcome when the ESVs cannot be read', async () => {
      const tenant = tenantWith(
        ENTITY,
        { 'GET /environment/variables': { status: 500, data: { code: 500 } } },
        { scope: SCOPE }
      );

      const outcomes = await push(
        tenant,
        fileWith({ idmCorsConfig: { ...ENTITY.idmCorsConfig, note: NAMED } })
      );

      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    });
  });
});

describe('a pull, a push, and a pull again', () => {
  /** A tenant that stores what it is sent, and keeps the `_rev` of the entry as it is. */
  function storing(held: Held) {
    const store = copy(held);
    const tenant = routedTenant({
      [GET_ENTRY]: () => ({ data: copy(store.corsServiceGlobal) }),
      [POST_DESCENDENTS]: () => ({
        data: { result: copy(store.corsServices) },
      }),
      [GET_IDM]: () => ({ data: copy(store.idmCorsConfig) }),
      [PUT_IDM]: ({ body }) => {
        store.idmCorsConfig = copy(body) as Entity;
        return { data: copy(body) as never };
      },
      [PUT_ENTRY]: ({ body }) => {
        store.corsServiceGlobal = {
          ...(body as Entity),
          _rev: held.corsServiceGlobal._rev,
        };
        return { data: copy(body) as never };
      },
      'PUT *': ({ path, body }) => {
        const id = path.split('/').pop() as string;
        store.corsServices = [
          ...store.corsServices.filter((c) => c._id !== id),
          copy(body) as Entity,
        ];
        return { data: copy(body) as never };
      },
    });
    return { tenant, store };
  }

  it('gives the file that it started from, and a second push sends the same requests', async () => {
    const { tenant } = storing(ENTITY);
    const first = await pullCorsConfig({ state: tenant.state });
    const reader = createMemoryFileSetReader(first.fileSet);
    await pushCorsConfig({ reader, state: tenant.state });
    const afterFirst = tenant
      .requests()
      .filter(({ method }) => method === 'PUT');
    const second = await pullCorsConfig({ state: tenant.state });
    await pushCorsConfig({ reader, state: tenant.state });
    const afterSecond = tenant
      .requests()
      .filter(({ method }) => method === 'PUT')
      .slice(afterFirst.length);

    expect(second.fileSet).toEqual(first.fileSet);
    expect(afterSecond.map(({ method, path }) => `${method} ${path}`)).toEqual(
      afterFirst.map(({ method, path }) => `${method} ${path}`)
    );
    expect(afterSecond.map(({ body }) => body)).toEqual(
      afterFirst.map(({ body }) => body)
    );
  });

  it.each(ROUND_TRIP_TEXTS)(
    'sends the text back as it was: $name',
    async ({ text, state: values, afterImport }) => {
      const held = copy(ENTITY);
      held.corsServices[0].acceptedOrigins = [text];
      held.idmCorsConfig.initParams.allowedOrigins = text;
      const { tenant } = storing(held);
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }
      const { fileSet } = await pullCorsConfig({ state: tenant.state });

      const outcomes = await pushCorsConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      const sent = (line: string) =>
        tenant
          .requests()
          .find(({ method, path }) => `${method} ${path}` === line)
          ?.body as Entity;
      // the update of a service does not fill a `${NAME}` that the state holds once more, and the import of the IDM configuration does
      expect(sent(PUT_CORS).acceptedOrigins).toEqual([text]);
      expect(sent(PUT_IDM).initParams.allowedOrigins).toBe(afterImport ?? text);
    }
  );
});

describe('the methods of the facade', () => {
  const instance = (host = 'https://openam-facade-cors.example.com/am') => {
    const library = FrodoLib({ host, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    library.state.setUseBearerTokenForAmApis(true);
    return library;
  };

  it('has the pull and the push of the CORS configuration, and not the split and the merge', () => {
    const paths = facadePaths(instance()).filter((path) =>
      path.startsWith('service.')
    );

    expect(paths).toContain('service.pullCorsConfig');
    expect(paths).toContain('service.pushCorsConfig');
    expect(paths.filter((path) => /split|merge/i.test(path))).toEqual([]);
  });

  it('pulls with the state of the instance: the three requests and the golden file set', async () => {
    const tenant = tenantWith();

    const result = await instance().service.pullCorsConfig();

    expect(tenant.seen()).toEqual([GET_ENTRY, POST_DESCENDENTS, GET_IDM]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('pushes with the state of the instance, taking the reader and nothing else', async () => {
    const tenant = tenantWith();

    const outcomes = await instance().service.pushCorsConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes.map(({ id }) => id)).toEqual([
      'servletfilter/cors',
      'CorsService',
    ]);
    expect(lines(tenant)).toEqual(ALL_PUTS);
    expect(instance().service.pushCorsConfig.length).toBe(1);
  });
});

describe('the module stays as the pattern says', () => {
  const block = (): string => {
    const text = sourceText('ops/ServiceOps.ts');
    return text.slice(
      text.indexOf('// ── The global CORS configuration as a file set ')
    );
  };

  it('has a block for the file set that takes no result callback, prints nothing and reads no file', () => {
    expect(block().length).toBeGreaterThan(1000);
    expect(block()).not.toMatch(
      /resultCallback|leftOutCallback|printMessage|verboseMessage|console\.|from 'fs'|from 'node:/
    );
  });

  it('imports no file system module', () => {
    expect(sourceText('ops/ServiceOps.ts')).not.toMatch(
      /from '(node:)?(fs|path)'|require\('(node:)?fs'\)/
    );
  });

  it('names the two ids and the path of the type once each, as constants', () => {
    const text = block();

    expect(
      text.match(/const CORS_IDM_ID = 'servletfilter\/cors';/g)
    ).toHaveLength(1);
    expect(text.match(/const CORS_SERVICE_ID = 'CorsService';/g)).toHaveLength(
      1
    );
    expect(
      text.match(/const CORS_PATH = 'cors\/cors-config\.json';/g)
    ).toHaveLength(1);
  });
});

describe('the heritage requests of the push', () => {
  it('are the same three PUTs that the recorded push of the command line made on ForgeOps: the filter, the entry, the configuration', async () => {
    const tenant = tenantWith(ENTITY, {}, { deployment: 'forgeops' });

    await push(
      tenant,
      fileWith({ corsServices: [JSON.parse(goldenText()).corsServices[0]] })
    );

    expect(lines(tenant)).toEqual([PUT_IDM, PUT_ENTRY, PUT_CORS]);
    expect(tenant.requests().every(({ method }) => method === 'PUT')).toBe(
      true
    );
  });
});
