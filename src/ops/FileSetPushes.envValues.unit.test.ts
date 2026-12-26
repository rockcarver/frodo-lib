/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.envValues
 *
 * The pushes of file sets read the value of a placeholder by the one rule of the imports and the exports: a value that is the
 * content of a JSON string (escaped by hand, as an env file holds it: `ab\"cd`, `line1\nline2`) is read as escaped, and every
 * other value is taken as it is (`ab"cd`, a line break, `C:\zion`). So what a pull or an export wrote goes back as it was,
 * whichever of the two forms the value is given in (https://github.com/rockcarver/frodo-lib/issues/1413).
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import {
  newState,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { pushSecretsConfig, splitSecretsConfig } from './cloud/SecretsOps';
import {
  pushVariablesConfig,
  splitVariablesConfig,
} from './cloud/VariablesOps';
import FileSetPlaceholderOps from './FileSetPlaceholderOps';
import {
  exportConfigEntity,
  pullEmailProviderConfig,
  pushEmailProviderConfig,
  pushEndpointsConfig,
} from './IdmConfigOps';
import { readFileSetJson } from './internal/FileSetEngine';

afterEach(restoreAdapter);

/** A value as an env file or `--env` may give it, and the text that the tenant has to get for it. */
const FORMS: [string, string, string][] = [
  ['a quote, escaped', 'ab\\"cd', 'ab"cd'],
  ['a quote, as it is', 'ab"cd', 'ab"cd'],
  ['a line break, escaped', 'line1\\nline2', 'line1\nline2'],
  ['a line break, as it is', 'line1\nline2', 'line1\nline2'],
  ['a tab, escaped', 'a\\tb', 'a\tb'],
  ['backslashes, escaped', '^\\\\d+$', '^\\d+$'],
  ['a backslash that no JSON escape starts', 'C:\\zion', 'C:\\zion'],
  ['one backslash at the end', 'zion\\', 'zion\\'],
  ['a letter written as an escape', 'caf\\u00e9', 'café'],
  ['a key set, escaped', '{\\"keys\\":[]}', '{"keys":[]}'],
  ['a key set, as it is', '{"keys":[]}', '{"keys":[]}'],
  [
    'a member that would be added, escaped',
    'x\\", \\"admin\\": \\"true',
    'x", "admin": "true',
  ],
  [
    'a member that would be added, as it is',
    'x", "admin": "true',
    'x", "admin": "true',
  ],
  ['an escaped text beside a quote as it is', 'a\\n"b', 'a\\n"b'],
];

const b64 = (text: string): string => Buffer.from(text).toString('base64');

/** A value as JSON writes it inside a string: the escaped form, which stands for the value whatever it holds. */
const escaped = (value: string): string => JSON.stringify(value).slice(1, -1);

describe('the fill of a file of a file set', () => {
  const read = async (text: string, env: Record<string, string>) => {
    const state = newState();
    state.setEnvs(env);
    return {
      pushed: await readFileSetJson({
        reader: readerOf({ 'a.json': text }),
        path: 'a.json',
        state,
      }),
      filled: JSON.parse(
        FileSetPlaceholderOps(state).fillFileSetPlaceholders(text)
      ),
    };
  };

  it.each(FORMS)('reads %s', async (_what, value, meant) => {
    const data = { a: meant, b: `x ${meant} y`, c: 1 };

    expect(
      await read('{"a": "${NAME}", "b": "x ${NAME} y", "c": 1}', {
        NAME: value,
      })
    ).toEqual({ pushed: data, filled: data });
  });

  it.each(FORMS)(
    'reads what `BASE64:` decodes to by the same rule, as `readJsonFile` does: %s',
    async (_what, value, meant) => {
      expect(
        await read('{"a": "${BASE64:NAME}"}', { NAME: b64(value) })
      ).toEqual({ pushed: { a: meant }, filled: { a: meant } });
    }
  );

  it('puts a value for a whole value in as it is', async () => {
    const data = { a: 'x"y', b: { c: 'd\ne' } };

    expect(
      await read('{"a": ${TEXT}, "b": ${OBJECT}}', {
        TEXT: '"x\\"y"',
        OBJECT: '{"c": "d\\ne"}',
      })
    ).toEqual({ pushed: data, filled: data });
  });
});

describe('a push of the variables and the secrets', () => {
  it.each(FORMS)('sends %s as a variable', async (_what, value, meant) => {
    const tenant = routedTenant(
      {
        'GET /environment/variables/*': { status: 404, data: { code: 404 } },
        'PUT /environment/variables/*': ({ body }) => ({
          data: body as never,
        }),
      },
      { scope: 'fr:idc:esv:read fr:idc:esv:update' }
    );
    tenant.state.setEnv('ESV_A', value);
    const { fileSet } = splitVariablesConfig({
      variables: [
        { _id: 'esv-a', expressionType: 'string', valueBase64: b64('unused') },
      ],
    });

    const outcomes = await pushVariablesConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'esv-a' }]);
    expect(
      tenant.requests().find(({ method }) => method === 'PUT')?.body
    ).toMatchObject({ valueBase64: b64(meant) });
  });

  it.each(FORMS)('sends %s as a secret', async (_what, value, meant) => {
    const tenant = routedTenant(
      {
        'GET /environment/secrets': {
          data: { result: [], pagedResultsCookie: null },
        },
        'PUT /environment/secrets/*': { data: { activeVersion: '1' } },
      },
      { scope: 'fr:idc:esv:read fr:idc:esv:update' }
    );
    tenant.state.setEnv('ESV_A_1', value);
    const { fileSet } = splitSecretsConfig({
      secrets: {
        result: [
          {
            _id: 'esv-a',
            activeVersion: '1',
            encoding: 'generic',
            useInPlaceholders: true,
          },
        ],
      },
      versions: new Map([['esv-a', [{ version: '1', status: 'ENABLED' }]]]),
    });

    const outcomes = await pushSecretsConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(
      tenant.requests().find(({ method }) => method === 'PUT')?.body
    ).toMatchObject({ valueBase64: b64(meant) });
  });
});

/** Values that a tenant may hold at a secret place, each of which an env file can give escaped. */
const SECRETS = [
  'plain-zion',
  'ab"cd',
  'line1\nline2',
  'a\tb',
  '^\\d+$',
  'C:\\zion',
  'C:\\temp',
  'one\\ntwo',
  '{"keys":[{"kty":"oct","k":"a\\"b"}]}',
  'Grüße, Ζιόν 🚀',
];

/**
 * The forms in which a value can be given: escaped, which stands for every value, and as it is, which stands for a value that
 * does not itself read as escaped.
 */
const formsOf = (value: string): [string, string][] => {
  let meant = value;
  try {
    meant = JSON.parse(`"${value}"`);
  } catch {
    // not the content of a JSON string, so it stands for itself
  }
  return [
    ['escaped', escaped(value)],
    ...(meant === value ? ([['as it is', value]] as [string, string][]) : []),
  ];
};

const ROUND_TRIPS: [string, string, string, string][] = SECRETS.flatMap(
  (secret) =>
    formsOf(secret).map(
      ([form, given]) =>
        [JSON.stringify(secret), form, secret, given] as [
          string,
          string,
          string,
          string,
        ]
    )
);

describe('a pull and then a push gives the tenant what it held', () => {
  const entityHolding = (password: string) => ({
    _id: 'external.email',
    _rev: '1',
    host: 'smtp.zion.example.com',
    description: 'costs ${NOTHING} and C:\\temp',
    auth: { enable: true, username: 'zion', password },
  });

  const tenantHolding = (entity: object) =>
    routedTenant({
      'GET /openidm/config/external.email': { data: entity },
      'PUT /openidm/config/external.email': ({ body }) => ({
        data: body as never,
      }),
    });

  const sentTo = (tenant: ReturnType<typeof tenantHolding>): unknown =>
    tenant.requests().find(({ method }) => method === 'PUT')?.body;

  it('names both forms of the values', () => {
    expect(ROUND_TRIPS.filter(([, form]) => form === 'escaped')).toHaveLength(
      SECRETS.length
    );
    expect(
      ROUND_TRIPS.filter(([, form]) => form === 'as it is').length
    ).toBeGreaterThan(0);
  });

  it.each(ROUND_TRIPS)(
    'with the secret %s, given %s',
    async (_text, _form, secret, given) => {
      const entity = entityHolding(secret);
      const tenant = tenantHolding(entity);
      const pulled = await pullEmailProviderConfig({ state: tenant.state });
      const [, name] = pulled.fileSet.files[0].content.match(
        /(?<!\\)\$\{([A-Z0-9_]+)\}/
      ) as RegExpMatchArray;
      tenant.state.setEnv(name, given);

      const outcomes = await pushEmailProviderConfig({
        reader: createMemoryFileSetReader(pulled.fileSet),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'external.email' }]);
      expect(sentTo(tenant)).toEqual(entity);
    }
  );

  it.each(ROUND_TRIPS)(
    'with an export that names %s, given %s, and a push of what it wrote',
    async (_text, _form, secret, given) => {
      const entity = {
        _id: 'external.email',
        host: 'smtp.zion.example.com',
        from: secret,
      };
      const tenant = tenantHolding(entity);
      tenant.state.setEnv('SENDER', given);
      tenant.state.setPrintHandler(() => {});
      const exported = await exportConfigEntity({
        entityId: 'external.email',
        state: tenant.state,
      });
      expect(exported.idm['external.email'].from).toBe('${SENDER}');

      const outcomes = await pushEmailProviderConfig({
        reader: readerOf({
          'email-provider/external.email.json': JSON.stringify(
            exported.idm['external.email']
          ),
        }),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'external.email' }]);
      expect(sentTo(tenant)).toEqual(entity);
    }
  );
});

describe('the script file of a push of a configuration object', () => {
  it('takes a value as it is written: a script is not a JSON string', async () => {
    const tenant = routedTenant({
      'PUT *': ({ body }) => ({ data: body as never }),
    });
    tenant.state.setEnv('NAME', 'a\\nb\\"c');

    await pushEndpointsConfig({
      reader: readerOf({
        'endpoints/zion/zion.json': JSON.stringify({
          _id: 'endpoint/zion',
          type: 'text/javascript',
          description: '${NAME}',
          file: 'zion.js',
        }),
        'endpoints/zion/zion.js': 'return "${NAME}";\n',
      }),
      state: tenant.state,
    });

    expect(
      tenant.requests().find(({ method }) => method === 'PUT')?.body
    ).toMatchObject({
      description: 'a\nb"c',
      source: 'return "a\\nb\\"c";\n',
    });
  });
});
