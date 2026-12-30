/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.placeholderEscaping
 *
 * What the pushes of file sets do with the value of a placeholder: a value whose placeholder stands inside a JSON string of a
 * file is the content of that string, and a placeholder that stands for a whole value (written without quotes) is replaced as
 * it is. A file set push that goes through the import of an IDM config object does not fill what it read a second time. The
 * import that is not a file set push, and `readJsonFile`, keep the same rule. Here the values arrive character for character;
 * a value that is escaped as JSON writes it is read as escaped (`FileSetPushes.envValues`).
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routedTenant, type Route } from '../test/utils/AgentFamilyKit';
import {
  newState,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  readJsonFile,
  unSubstituteEnvParams,
} from '../utils/ExportImportUtils';
import { pushCirclesOfTrustConfig } from './CirclesOfTrustOps';
import { pushSecretsConfig, splitSecretsConfig } from './cloud/SecretsOps';
import { pushTelemetryConfig } from './cloud/TelemetryOps';
import {
  pushVariablesConfig,
  splitVariablesConfig,
} from './cloud/VariablesOps';
import { FrodoError } from './FrodoError';
import { importConfigEntities, pushEndpointsConfig } from './IdmConfigOps';
import { mergeList, readFileSetJson } from './internal/FileSetEngine';
import { pushManagedObjectsConfig } from './ManagedObjectSchemaOps';
import { pushCorsConfig } from './ServiceOps';

afterEach(restoreAdapter);

/** A value that a hostile holder of a variable could use to add a member to the object that holds it. */
const INJECTION = 'x", "description": "injected';

/** Values that are not the content of a JSON string, so they have to arrive as they are. */
const VALUES: [string, string][] = [
  ['a quote', 'say "hello"'],
  ['a backslash', 'C:\\zion\\nebuchadnezzar'],
  ['a newline and a tab', 'one\ntwo\tthree'],
  ['a brace and a comma', '}, "x": 1'],
  ['control characters', 'a\u0000b\u0007c\u001bd\u001fe'],
  ['text of other scripts', 'Grüße, Ζιόν 🚀'],
  ['the patterns of a replacement', "$& $1 $$ $` $'"],
  ['a placeholder of another name', 'see ${OTHER} here'],
  ['a member that would be added', INJECTION],
  ['a JSON object', '{"keys":[{"kty":"oct","k":"a\\"b"}]}'],
  ['a long text', `${'"\\\n'.repeat(50_000)}end`],
];

const b64 = (text: string): string => Buffer.from(text).toString('base64');

describe('readFileSetJson: the value of a placeholder', () => {
  const read = async (text: string, env: Record<string, string>) => {
    const state = newState();
    state.setEnvs(env);
    return readFileSetJson({
      reader: readerOf({ 'a.json': text }),
      path: 'a.json',
      state,
    });
  };

  it.each(VALUES)('arrives as %s is', async (_what, value) => {
    expect(await read('{"a": "${NAME}", "b": 1}', { NAME: value })).toEqual({
      a: value,
      b: 1,
    });
  });

  it('is put in as it is where the placeholder stands for a whole value', async () => {
    const env = { NUMBER: '7', OBJECT: '{"b": "c\\"d"}', TEXT: '"quoted"' };

    expect(
      await read('{"n": ${NUMBER}, "o": ${OBJECT}, "t": ${TEXT}}', env)
    ).toEqual({ n: 7, o: { b: 'c"d' }, t: 'quoted' });
  });

  it('is taken from the environment of the process literally too, when the state says so', async () => {
    const state = newState();
    state.setUseProcessEnvironmentForPlaceholders(true);
    process.env.ZZ_ESC_VALUE = INJECTION;
    try {
      expect(
        await readFileSetJson({
          reader: readerOf({ 'a.json': '{"a": "${ZZ_ESC_VALUE}"}' }),
          path: 'a.json',
          state,
        })
      ).toEqual({ a: INJECTION });
    } finally {
      delete process.env.ZZ_ESC_VALUE;
    }
  });

  it('fails as before for a name with no value, and names it', async () => {
    const error = await read('{"a": "${GONE}"}', {}).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toContain('No value found for placeholder "GONE"');
  });
});

describe('pushVariablesConfig: the value of a variable', () => {
  const tenantOfVariables = () =>
    routedTenant(
      {
        'GET /environment/variables/*': { status: 404, data: { code: 404 } },
        'PUT /environment/variables/*': ({ path, body }) => ({
          data: {
            _id: path.slice('/environment/variables/'.length),
            ...(body as object),
          },
        }),
      },
      { scope: 'fr:idc:esv:read fr:idc:esv:update' }
    );
  /** The files that a pull writes for one variable with a description. */
  const pulled = (description: string): Record<string, string> =>
    Object.fromEntries(
      splitVariablesConfig({
        variables: [
          {
            _id: 'esv-a',
            description,
            expressionType: 'string',
            valueBase64: b64('not written to a file'),
          },
        ],
      }).fileSet.files.map(({ path, content }) => [path, content])
    );

  it.each(VALUES)(
    'goes back to the tenant as %s is, after a pull of it',
    async (_what, value) => {
      const tenant = tenantOfVariables();
      tenant.state.setEnv('ESV_A', value);

      const outcomes = await pushVariablesConfig({
        reader: readerOf(pulled('the description')),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'esv-a' }]);
      expect(
        tenant.requests().filter(({ method }) => method === 'PUT')
      ).toEqual([
        expect.objectContaining({
          body: {
            valueBase64: b64(value),
            description: 'the description',
            expressionType: 'string',
          },
        }),
      ]);
    }
  );
});

describe('pushSecretsConfig: the value of a secret', () => {
  const tenantOfSecrets = () =>
    routedTenant(
      {
        'GET /environment/secrets': {
          data: { result: [], pagedResultsCookie: null },
        },
        'PUT /environment/secrets/*': { data: { activeVersion: '1' } },
      },
      { scope: 'fr:idc:esv:read fr:idc:esv:update' }
    );
  /** The files that a pull writes for one secret with a description. */
  const pulled = (description: string): Record<string, string> =>
    Object.fromEntries(
      splitSecretsConfig({
        secrets: {
          result: [
            {
              _id: 'esv-a',
              activeVersion: '1',
              description,
              encoding: 'generic',
              useInPlaceholders: true,
            },
          ],
        },
        versions: new Map([['esv-a', [{ version: '1', status: 'ENABLED' }]]]),
      }).fileSet.files.map(({ path, content }) => [path, content])
    );

  it.each(VALUES)(
    'goes to the tenant as %s is, after a pull of it',
    async (_what, value) => {
      const tenant = tenantOfSecrets();
      tenant.state.setEnv('ESV_A_1', value);

      const outcomes = await pushSecretsConfig({
        reader: readerOf(pulled('a ${DESCRIPTION} that a pull escapes')),
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(
        tenant.requests().filter(({ method }) => method === 'PUT')
      ).toEqual([
        expect.objectContaining({
          body: {
            valueBase64: b64(value),
            description: 'a ${DESCRIPTION} that a pull escapes',
            encoding: 'generic',
            useInPlaceholders: true,
          },
        }),
      ]);
    }
  );
});

describe('mergeList: what a value can do to the id of a file', () => {
  const merge = async (text: string, env: Record<string, string>) => {
    const state = newState();
    state.setEnvs(env);
    return mergeList({
      folder: 'things',
      idPrefix: '',
      type: { key: 'zion', volume: 'bounded', secrets: 'none' as const },
      reader: readerOf({ 'things/a.json': text }),
      state,
    });
  };

  it('cannot add an `_id`: the value is the content of its string', async () => {
    const reads = await merge('{"_id": "a", "x": "${INJECTED}"}', {
      INJECTED: '","_id":"other","y":"',
    });

    expect(reads).toEqual([
      {
        id: 'a',
        path: 'things/a.json',
        object: { _id: 'a', x: '","_id":"other","y":"' },
      },
    ]);
  });

  it('refuses a file whose id a placeholder of a member name would change', async () => {
    const reads = await merge('{"_id": "a", "${KEY}": "other"}', {
      KEY: '_id',
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe('things/a.json');
    expect(String(reads[0].error)).toContain(
      'holds a placeholder in the name of a member'
    );
  });

  it.each([
    ['as it is', '{"keys":[]}', '{"keys":[]}'],
    ['escaped by hand', '{\\"keys\\":[]}', '{"keys":[]}'],
    [
      'a text that is no key set, literally',
      'x", "injected": "y',
      'x", "injected": "y',
    ],
    ['an escaped text that is no key set, as escaped', 'a\\"b', 'a"b'],
    [
      'a key set with a member added after it, literally',
      '{}", "injected": "y',
      '{}", "injected": "y',
    ],
  ])('takes a key set %s', async (_what, value, expected) => {
    const [read] = await merge('{"_id": "a", "jwkSet": "${NAME}"}', {
      NAME: value,
    });

    expect(read).toMatchObject({ object: { _id: 'a', jwkSet: expected } });
    expect(Object.keys((read as { object: object }).object)).toEqual([
      '_id',
      'jwkSet',
    ]);
  });
});

describe('pushCirclesOfTrustConfig: the value of a placeholder', () => {
  it('cannot add a provider or change the status of a circle', async () => {
    const tenant = routedTenant(
      {
        'GET *': { data: { result: [{ entityId: 'urn:zion:sp' }] } },
        'POST *': { status: 201, data: {} },
      },
      { deployment: 'forgeops' }
    );
    const value =
      'x", "status": "inactive", "trustedProviders": ["urn:zion:sp|saml2"], "y": "';
    tenant.state.setEnv('NOTE', value);

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        'realms/alpha/realm-config/saml/COT/zion.json':
          '{"_id": "zion", "status": "active", "trustedProviders": [], "description": "${NOTE}"}',
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
    expect(
      tenant.requests().filter(({ method }) => method === 'POST')[0].body
    ).toEqual({
      _id: 'zion',
      status: 'active',
      trustedProviders: [],
      description: value,
    });
  });
});

describe('pushTelemetryConfig: the value of a header', () => {
  it('arrives with its quotes, and cannot replace the endpoint', async () => {
    const tenant = routedTenant(
      { 'PUT *': ({ body }) => ({ data: body as never }) },
      { scope: 'fr:idc:telemetry:read' }
    );
    const value = 'x", "endpoint": "https://zion.example.com/collect';
    tenant.state.setEnv('KEY', value);

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json':
          '{"id":"zion-a","type":"HTTP","endpoint":"https://matrix.example.com/collect","headers":{"api-key":"${KEY}"}}',
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'otlp/zion-a' }]);
    expect(
      tenant.requests().filter(({ method }) => method === 'PUT')[0].body
    ).toEqual({
      id: 'zion-a',
      type: 'HTTP',
      endpoint: 'https://matrix.example.com/collect',
      headers: { 'api-key': value },
    });
  });
});

/**
 * The pushes that go through the import of an IDM config object: a value arrives literally, in the JSON and in the text of a
 * script file, and nothing that was read is filled again. The values are carried by script files here and, for the CORS filter,
 * which has none, by a value that names a later one.
 */
describe('a file set push that goes through the IDM import', () => {
  const PUT_ANY: Record<string, Route> = {
    'PUT *': ({ body }) => ({ data: body as never }),
  };

  const bodyOfPut = (tenant: ReturnType<typeof routedTenant>) =>
    tenant.requests().filter(({ method }) => method === 'PUT')[0]
      .body as Record<string, unknown>;

  const VALUE = `${INJECTION}\n\\n`;

  it('keeps the value literal in the script file of an endpoint', async () => {
    const tenant = routedTenant(PUT_ANY);
    tenant.state.setEnv('NAME', VALUE);

    const outcomes = await pushEndpointsConfig({
      reader: readerOf({
        'endpoints/zion/zion.json': JSON.stringify({
          _id: 'endpoint/zion',
          file: 'zion.js',
          type: 'text/javascript',
        }),
        'endpoints/zion/zion.js': 'return "${NAME}";',
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'endpoint/zion' }]);
    expect(bodyOfPut(tenant)).toEqual({
      _id: 'endpoint/zion',
      source: `return "${VALUE}";`,
      type: 'text/javascript',
    });
  });

  it('lets a value add no member to the IDM part of the CORS configuration', async () => {
    const tenant = routedTenant(PUT_ANY);
    // the value of the first names the second, which a fill that read the value again would fill
    tenant.state.setEnv('ORIGIN', 'see ${LATER}');
    tenant.state.setEnv('LATER', VALUE);

    const outcomes = await pushCorsConfig({
      reader: readerOf({
        'cors/cors-config.json': JSON.stringify({
          corsServiceGlobal: { _id: '', _type: { _id: 'CorsService' } },
          corsServices: [],
          idmCorsConfig: {
            _id: 'servletfilter/cors',
            initParams: { allowedOrigins: '${ORIGIN}' },
          },
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes[0]).toEqual({ id: 'servletfilter/cors' });
    const body = bodyOfPut(tenant) as {
      initParams: Record<string, string>;
    };
    expect(Object.keys(body)).toEqual(['_id', 'initParams']);
    expect(Object.keys(body.initParams)).toEqual(['allowedOrigins']);
    expect(body.initParams.allowedOrigins).toBe('see ${LATER}');
  });

  const managedType = (members: Record<string, unknown>) => ({
    name: 'zion_a',
    schema: { type: 'object', properties: {} },
    ...members,
  });
  /** The script of a type as the tenant is sent it. */
  const script = (source: string) => ({ type: 'text/javascript', source });
  const managedTenant = (objects: unknown[] = []) =>
    routedTenant({
      'GET /openidm/config/managed': { data: { _id: 'managed', objects } },
      'GET /openidm/config/repo.ds': { status: 404, data: { code: 404 } },
      ...PUT_ANY,
    });
  /** The files of one type, whose script file holds a placeholder for `TITLE`. */
  const managedFiles = () =>
    readerOf({
      'managed-objects/zion_a/zion_a.json': JSON.stringify(
        managedType({
          onCreate: { type: 'text/javascript', file: 'zion_a.onCreate.js' },
        })
      ),
      'managed-objects/zion_a/zion_a.onCreate.js': 'return "${TITLE}";',
    });
  /** The type as it is sent when `TITLE` is filled with the value given. */
  const pushedType = (value: string) =>
    managedType({ onCreate: script(`return "${value}";`) });

  it.each([
    ['a push that merges', false],
    ['a push that replaces every type', true],
  ])(
    'keeps the value literal in the managed object types of %s',
    async (_what, replaceAll) => {
      const tenant = managedTenant();
      tenant.state.setEnv('TITLE', VALUE);

      const outcomes = await pushManagedObjectsConfig({
        reader: managedFiles(),
        replaceAll,
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'zion_a' }]);
      expect(bodyOfPut(tenant).objects).toEqual([pushedType(VALUE)]);
    }
  );

  it('fills the file part of a merging push once: a name that a value holds, and that the fill has passed, adds no member', async () => {
    const tenant = managedTenant();
    // the names are taken in the order of the state: `EARLIER` is passed when the value of `TITLE` puts its name into the
    // script, so a second run over the merged entity would be the one that fills it, as it is, and adds a member
    tenant.state.setEnv('EARLIER', 'x", "injected": "y');
    tenant.state.setEnv('TITLE', 'see ${EARLIER}');

    const outcomes = await pushManagedObjectsConfig({
      reader: managedFiles(),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'zion_a' }]);
    expect(bodyOfPut(tenant).objects).toEqual([pushedType('see ${EARLIER}')]);
  });

  it('gives the types that the tenant holds back as they are, whatever values the state holds', async () => {
    // a value of the state that stands in another type, written as JSON, is left alone: this one is a line break of the tenant,
    // written `\n` in the text
    const held = { name: 'zion_b', title: 'one\ntwo', hooks: 'a "b" c' };
    const tenant = managedTenant([held]);
    tenant.state.setEnv('BREAK', '\\n');
    tenant.state.setEnv('TITLE', VALUE);

    const outcomes = await pushManagedObjectsConfig({
      reader: managedFiles(),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'zion_a' }]);
    expect(bodyOfPut(tenant)).toEqual({
      _id: 'managed',
      objects: [held, pushedType(VALUE)],
    });
  });

  it('takes the place of a type of the tenant that has the same name, and keeps the others', async () => {
    const tenant = managedTenant([
      managedType({ title: 'before' }),
      { name: 'zion_b', title: 'kept' },
    ]);
    tenant.state.setEnv('TITLE', VALUE);

    await pushManagedObjectsConfig({
      reader: managedFiles(),
      state: tenant.state,
    });

    expect(bodyOfPut(tenant).objects).toEqual([
      pushedType(VALUE),
      { name: 'zion_b', title: 'kept' },
    ]);
  });
});

/** The import paths that are not a push of a file set keep the same rule (https://github.com/rockcarver/frodo-lib/issues/1413). */
describe('the paths that are not file set pushes', () => {
  it('`importConfigEntities` puts a value with a quote into its string as it is', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('NAME', 'say "hello"');

    await importConfigEntities({
      importData: { idm: { zion: { _id: 'zion', a: '${NAME}' } } },
      options: { validate: false },
      state: tenant.state,
    });

    expect(tenant.requests()[0].body).toEqual({
      _id: 'zion',
      a: 'say "hello"',
    });
  });

  it('`readJsonFile` puts a value into its string as it is: it cannot add a member', () => {
    const folder = mkdtempSync(join(tmpdir(), 'frodo-esc-'));
    try {
      const filePath = join(folder, 'a.json');
      writeFileSync(filePath, '{"a": "${NAME}", "n": ${NUMBER}}');
      const state = newState();
      state.setEnv('NAME', INJECTION);
      state.setEnv('NUMBER', '5');

      expect(readJsonFile({ filePath, state })).toEqual({
        a: INJECTION,
        n: 5,
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('`readJsonFile` puts a key set in as it is, and one that was escaped by hand is read as escaped', () => {
    const keySet = JSON.stringify({ keys: [{ kty: 'RSA', kid: 'zion' }] });
    const folder = mkdtempSync(join(tmpdir(), 'frodo-esc-'));
    try {
      const filePath = join(folder, 'a.json');
      writeFileSync(
        filePath,
        '{"jwkSet": "${AS_IT_IS}", "other": { "jwkSet": "${BY_HAND}" }, "note": "${NOTE}"}'
      );
      const state = newState();
      state.setEnv('AS_IT_IS', keySet);
      state.setEnv('BY_HAND', JSON.stringify(keySet).slice(1, -1));
      // the same rule everywhere: a value that is the content of a JSON string is read as escaped
      state.setEnv('NOTE', '{\\"a\\":1}');

      expect(readJsonFile({ filePath, state })).toEqual({
        jwkSet: keySet,
        other: { jwkSet: keySet },
        note: '{"a":1}',
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    [
      'a value without quotes that would add a member',
      '{"a": ${NAME}}',
      '1, "b": 2',
      'holds a placeholder without quotes whose value is not one JSON value.',
    ],
    [
      'a value without quotes that is a text without its quotes',
      '{"a": ${NAME}}',
      'zz-secret-word',
      'holds a placeholder without quotes whose value is not one JSON value.',
    ],
    [
      'a placeholder without quotes that follows a value',
      '{"a": 1${NAME}}',
      '0',
      'holds a placeholder without quotes that does not stand where a value stands.',
    ],
    [
      'a placeholder in the name of a member',
      '{"${NAME}": 1}',
      'zz-secret-word',
      'holds a placeholder in the name of a member.',
    ],
    [
      'a placeholder in the name of a member, written with an escape',
      '{"\\u0024{NAME}": 1}',
      'zz-secret-word',
      'holds a placeholder in the name of a member.',
    ],
  ])(
    '`readJsonFile` refuses %s, and names no value',
    (_what, text, value, refusal) => {
      const folder = mkdtempSync(join(tmpdir(), 'frodo-esc-'));
      try {
        const filePath = join(folder, 'a.json');
        writeFileSync(filePath, text);
        const state = newState();
        state.setEnv('NAME', value);

        expect(() => readJsonFile({ filePath, state })).toThrow(
          new FrodoError(`The file ${filePath} ${refusal}`)
        );
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
  );

  it('`readJsonFile` takes a whole object for a value without quotes, and an escaped placeholder in a name', () => {
    const folder = mkdtempSync(join(tmpdir(), 'frodo-esc-'));
    try {
      const filePath = join(folder, 'a.json');
      writeFileSync(filePath, '{"\\\\${NAME}": ${NAME}}');
      const state = newState();
      state.setEnv('NAME', '{"b": 2}');

      expect(readJsonFile({ filePath, state })).toEqual({
        '${NAME}': { b: 2 },
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    [
      'a JSON text: the content of the string, and a whole value as it is',
      '{"a": "x ${NAME}", "b": ${NUMBER}, "c": "${OTHER}"}',
      '{"a": "x say \\"hi\\" ${NUMBER}", "b": 5, "c": "${OTHER}"}',
    ],
    [
      'a text that is not JSON: every value as it is',
      'a = "${NAME}" ${NUMBER}',
      'a = "say "hi" ${NUMBER}" 5',
    ],
  ])(
    '`unSubstituteEnvParams` of %s, each value once',
    (_what, text, filled) => {
      expect(
        unSubstituteEnvParams(text, {
          NAME: 'say "hi" ${NUMBER}',
          NUMBER: '5',
        })
      ).toBe(filled);
    }
  );
});
