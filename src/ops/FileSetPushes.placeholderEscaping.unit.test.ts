/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.placeholderEscaping
 *
 * What the pushes of file sets do with the value of a placeholder: a value whose placeholder stands inside a JSON string of a
 * file is the content of that string, character for character, and a placeholder that stands for a whole value (written
 * without quotes) is replaced as before. The second fill of the import of an IDM config object follows the same rule when a
 * file set push calls it. The import that is not a file set push, and `readJsonFile`, are unchanged.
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
import { readJsonFile } from '../utils/ExportImportUtils';
import {
  pushVariablesConfig,
  splitVariablesConfig,
} from './cloud/VariablesOps';
import { FrodoError } from './FrodoError';
import { importConfigEntities, pushEndpointsConfig } from './IdmConfigOps';
import { keySetFillValues } from './internal/AgentKeySets';
import { mergeList, readFileSetJson } from './internal/FileSetEngine';
import { pushManagedObjectsConfig } from './ManagedObjectSchemaOps';
import { pushCorsConfig } from './ServiceOps';

afterEach(restoreAdapter);

/** A value that a hostile holder of a variable could use to add a member to the object that holds it. */
const INJECTION = 'x", "description": "injected';

/** Values that have to arrive as they are. */
const VALUES: [string, string][] = [
  ['a quote', 'say "hello"'],
  ['a backslash', 'C:\\zion\\nebuchadnezzar'],
  ['a backslash and an n, typed', 'one\\ntwo'],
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

describe('mergeList: what a value can do to the id of a file', () => {
  const merge = async (text: string, env: Record<string, string>) => {
    const state = newState();
    state.setEnvs(env);
    return mergeList({
      folder: 'things',
      idPrefix: '',
      type: { key: 'zion', volume: 'bounded' },
      reader: readerOf({ 'things/a.json': text }),
      state,
      fillValuesOf: keySetFillValues,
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

  it('still refuses a file whose id a placeholder of a member name changes', async () => {
    const reads = await merge('{"_id": "a", "${KEY}": "other"}', {
      KEY: '_id',
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe('things/a.json');
    expect(String(reads[0].error)).toContain('its placeholders changed');
  });

  it.each([
    ['as it is', '{"keys":[]}', '{"keys":[]}'],
    ['escaped by hand, as before', '{\\"keys\\":[]}', '{"keys":[]}'],
    [
      'a text that is no key set, literally',
      'x", "injected": "y',
      'x", "injected": "y',
    ],
    ['an escaped text that is no key set, literally', 'a\\"b', 'a\\"b'],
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

/**
 * The import of an IDM config object fills the placeholders that are left in the object a second time (a `${NAME}` that a file
 * holds escaped, and the text of a script file, which is read as it is). The pushes of file sets give it the values as the
 * content of the strings they stand in.
 */
describe('the second fill of the IDM import, for a file set push', () => {
  const PUT_ANY: Record<string, Route> = {
    'PUT *': ({ body }) => ({ data: body as never }),
  };

  const bodyOfPut = (tenant: ReturnType<typeof routedTenant>) =>
    tenant.requests().filter(({ method }) => method === 'PUT')[0]
      .body as Record<string, unknown>;

  const VALUE = `${INJECTION}\n\\n`;

  it('keeps the value literal in the script file of an endpoint and in an escaped placeholder of its JSON', async () => {
    const tenant = routedTenant(PUT_ANY);
    tenant.state.setEnv('NAME', VALUE);

    const outcomes = await pushEndpointsConfig({
      reader: readerOf({
        'endpoints/zion/zion.json': JSON.stringify({
          _id: 'endpoint/zion',
          description: '\\${NAME}',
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
      description: VALUE,
      source: `return "${VALUE}";`,
      type: 'text/javascript',
    });
  });

  it('keeps the value literal in the IDM part of the CORS configuration', async () => {
    const tenant = routedTenant(PUT_ANY);
    tenant.state.setEnv('ORIGIN', VALUE);

    const outcomes = await pushCorsConfig({
      reader: readerOf({
        'cors/cors-config.json': JSON.stringify({
          corsServiceGlobal: { _id: '', _type: { _id: 'CorsService' } },
          corsServices: [],
          idmCorsConfig: {
            _id: 'servletfilter/cors',
            initParams: { allowedOrigins: '\\${ORIGIN}' },
          },
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes[0]).toEqual({ id: 'servletfilter/cors' });
    expect(bodyOfPut(tenant)).toEqual({
      _id: 'servletfilter/cors',
      initParams: { allowedOrigins: VALUE },
    });
  });

  const managedType = (members: Record<string, unknown>) => ({
    name: 'zion_a',
    schema: { type: 'object', properties: {} },
    ...members,
  });
  const managedTenant = (objects: unknown[] = []) =>
    routedTenant({
      'GET /openidm/config/managed': { data: { _id: 'managed', objects } },
      'GET /openidm/config/repo.ds': { status: 404, data: { code: 404 } },
      ...PUT_ANY,
    });
  const managedFiles = () =>
    readerOf({
      'managed-objects/zion_a/zion_a.json': JSON.stringify(
        managedType({ title: '\\${TITLE}' })
      ),
    });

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
      expect(bodyOfPut(tenant).objects).toEqual([
        managedType({ title: VALUE }),
      ]);
    }
  );

  it('gives the types that the tenant holds back as they are: what the read put a placeholder for is put back', async () => {
    // a value that the read of the tenant finds in the text of another type, written as JSON, is replaced by its name and has
    // to come back as it was: this one is a line break of the tenant, written `\n` in the text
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
      objects: [held, managedType({ title: VALUE })],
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
      managedType({ title: VALUE }),
      { name: 'zion_b', title: 'kept' },
    ]);
  });
});

describe('what is not a file set push is unchanged', () => {
  it('`importConfigEntities` still puts the value into the text as it is', async () => {
    const state = newState();
    state.setEnv('NAME', 'say "hello"');

    await expect(
      importConfigEntities({
        importData: { idm: { zion: { _id: 'zion', a: '${NAME}' } } },
        options: { validate: false },
        state,
      })
    ).rejects.toThrow('Error importing idm config entities');
  });

  it('`readJsonFile` still puts the value into the text as it is', () => {
    const folder = mkdtempSync(join(tmpdir(), 'frodo-esc-'));
    try {
      const filePath = join(folder, 'a.json');
      writeFileSync(filePath, '{"a": "${NAME}"}');
      const state = newState();
      state.setEnv('NAME', INJECTION);

      expect(readJsonFile({ filePath, state })).toEqual({
        a: 'x',
        description: 'injected',
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
