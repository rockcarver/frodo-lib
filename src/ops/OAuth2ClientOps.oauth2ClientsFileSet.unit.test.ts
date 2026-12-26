/**
 * Run tests
 *
 *        npm run test:only -- src/ops/OAuth2ClientOps.oauth2ClientsFileSet
 *
 * The OAuth2 clients as a file set (`pullOAuth2ClientsConfig`, `pushOAuth2ClientsConfig`, `splitOAuth2ClientsConfig` and
 * `mergeOAuth2ClientsConfig` in `src/ops/OAuth2ClientOps.ts`): what is about this type alone, which is the secret of a client
 * and what a push refuses so that no secret of the tenant is lost. What every type that has a list of objects in every realm has
 * (the golden folder, the realms, the overrides, the selection, the key sets, the order of a push, the texts that hold `${`) is
 * in the shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`.
 *
 * The requests are the ones that the command line made for the clients before the move: the list of the clients of a realm once,
 * then one read for each client by its id, and one write for each file.
 *
 * Hermetic: made-up clients, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  listAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { type FrodoError } from './FrodoError';
import { toPlainShape } from './internal/AgentFileShape';
import { applicationVariableName } from './internal/OAuth2ClientFile';
import {
  mergeOAuth2ClientsConfig,
  pullOAuth2ClientsConfig,
  pushOAuth2ClientsConfig,
  splitOAuth2ClientsConfig,
} from './OAuth2ClientOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'oauth-clients'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
const goldenFile = (realm: string, name: string): string =>
  readFileSync(
    join(
      GOLDEN,
      'files/realms',
      realm,
      'realm-config/agents/OAuth2Client',
      `${name}.json`
    ),
    'utf8'
  );

const BASE = (realm: string) =>
  `${amRealm(realm)}/realm-config/agents/OAuth2Client`;
const LIST = (realm: string) => `GET ${BASE(realm)}?_queryFilter=true`;
const ONE = (realm: string, id: string) => `GET ${BASE(realm)}/${id}`;
const PUT = (realm: string, id: string) => `PUT ${BASE(realm)}/${id}`;
const PATH = (name: string) =>
  `realms/alpha/realm-config/agents/OAuth2Client/${name}.json`;

/** A value that stands for a secret: it must be in the request that writes it and nowhere else. */
const SECRET = 'canary-client-secret-9b21c4';

/** A confidential client as a single read answers it, with the members given in `coreOAuth2ClientConfig` and at the top. */
const client = (
  id: string,
  core: Record<string, unknown> = {},
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  _type: { _id: 'OAuth2Client', name: 'OAuth2 Clients', collection: true },
  coreOAuth2ClientConfig: {
    userpassword: null,
    clientType: { inherited: false, value: 'Confidential' },
    ...core,
  },
  ...more,
});

/** The one file of the split of one client of the realm `alpha`, as data, and the findings. */
function split(
  object: Record<string, unknown>,
  overrides?: Record<string, unknown>
) {
  const result = splitOAuth2ClientsConfig({
    clients: { alpha: [object] },
    overrides:
      overrides === undefined
        ? undefined
        : { alpha: [{ id: object._id as string, overrides }] },
  });
  return {
    data: JSON.parse(result.fileSet.files[0].content),
    text: result.fileSet.files[0].content,
    findings: result.findings,
  };
}

describe('the secret of a client in a file set', () => {
  it('is the variable APP_<REALM>_<ID>_CLIENT_SECRET for a confidential client, said as a notice', () => {
    const { data, findings } = split(client('zion-worker'));

    expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/zion-worker',
        message:
          'The secret is not written: the file has ${APP_ALPHA_ZION_WORKER_CLIENT_SECRET} in its place, and a push fills it from the variable of that name',
      },
    ]);
  });

  it('is named as the applications name the secret of the client of an application of that name', () => {
    for (const id of ['zion-worker', 'Zion.Worker', 'x'.repeat(120)]) {
      expect(split(client(id)).data.userpassword).toBe(
        `\${${applicationVariableName('alpha', id, 'CLIENT_SECRET')}}`
      );
    }
  });

  it('is written for a client that inherits that it is confidential, although the plain shape leaves the type out', () => {
    const { data } = split(
      client('zion-grouped', {
        clientType: { inherited: true, value: 'Confidential' },
      })
    );

    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('clientType');
    expect(data.userpassword).toBe('${APP_ALPHA_ZION_GROUPED_CLIENT_SECRET}');
  });

  it('is not written for a public client, nor for one whose type no answer says', () => {
    for (const type of [{ inherited: false, value: 'Public' }, null]) {
      const { data, findings } = split(client('neo-spa', { clientType: type }));

      expect(data).not.toHaveProperty('userpassword');
      expect(findings).toEqual([]);
    }
  });

  it.each([
    ['in the group of the client', { userpassword: SECRET }, {}],
    ['at the top of the client', {}, { userpassword: SECRET }],
    [
      'wrapped as a single read wraps',
      { userpassword: { inherited: false, value: SECRET } },
      {},
    ],
  ])(
    'is never written although the tenant answers it %s',
    (_words, core, more) => {
      const { data, text } = split(client('zion-worker', core, more));

      expect(text).not.toContain(SECRET);
      expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
      expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    }
  );

  it('is written as the variable that an override names, and not replaced', () => {
    for (const overrides of [
      { userpassword: '${MY_CLIENT_SECRET}' },
      { coreOAuth2ClientConfig: { userpassword: '${MY_CLIENT_SECRET}' } },
      { userpassword: '&{esv.zion.client.secret}' },
    ]) {
      const { data, findings } = split(client('zion-worker'), overrides);

      expect(data).toMatchObject(overrides);
      expect(findings).toEqual([]);
    }
  });

  it('keeps the variable of an override and drops a password that stands in the other place, and says so', () => {
    const { data, text, findings } = split(
      client('zion-worker', { userpassword: SECRET }),
      { userpassword: '${MY_CLIENT_SECRET}' }
    );

    expect(data.userpassword).toBe('${MY_CLIENT_SECRET}');
    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(text).not.toContain(SECRET);
    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/zion-worker',
        message:
          'A secret is not written: the client names the variable of its secret in another place',
      },
    ]);
  });

  it('takes the place of a value in the clear that an override gives', () => {
    const { data, text } = split(client('zion-worker'), {
      userpassword: SECRET,
    });

    expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
    expect(text).not.toContain(SECRET);
  });

  it('follows the type that an override gives the client', () => {
    const { data } = split(client('zion-worker'), {
      coreOAuth2ClientConfig: { clientType: 'Public' },
    });

    expect(data).not.toHaveProperty('userpassword');
  });

  it('leaves the other secrets to the rule of the pull, with a variable of the clients', () => {
    const { data, text } = split(
      client(
        'zion-worker',
        {},
        { advancedOAuth2ClientConfig: { clientSecret: SECRET } }
      )
    );

    expect(text).not.toContain(SECRET);
    expect(data.advancedOAuth2ClientConfig.clientSecret).toMatch(
      /^\$\{OAUTH_CLIENTS_ALPHA_[A-Z0-9_]+\}$/
    );
  });

  it('keeps the bytes of the plain file of the command line, but for the secret', () => {
    for (const [realm, list] of Object.entries(ENTITIES)) {
      for (const entity of list) {
        // what `pull oauth-clients` wrote: the plain shape, with every `${` escaped
        const plain = toPlainShape(entity).value;
        const written = JSON.parse(
          goldenFile(realm, entity._id as string)
        ) as Record<string, unknown>;
        delete written.userpassword;

        expect(JSON.stringify(written)).toBe(
          JSON.stringify(
            sorted(
              JSON.parse(
                JSON.stringify(plain).replace(/\$\{/g, '\\\\${')
              ) as unknown
            )
          )
        );
      }
    }
  });
});

/** A value with the keys of every object in order, without `_rev`, as a file holds it. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => key !== '_rev')
      .sort()
      .map((key) => [key, sorted((value as Record<string, unknown>)[key])])
  );
}

describe('the pull', () => {
  it('lists the clients of the realm once and reads each by its id, in the order of the ids', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer({ _id: 'zion' }, { _id: 'neo' }),
      [ONE('alpha', 'neo')]: { data: client('neo') },
      [ONE('alpha', 'zion')]: { data: client('zion') },
    });

    const result = await pullOAuth2ClientsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      ONE('alpha', 'neo'),
      ONE('alpha', 'zion'),
    ]);
    expect(result.findings.map(({ id }) => id)).toEqual([
      'alpha/neo',
      'alpha/zion',
    ]);
  });

  it('says for a list that was cut that the realm could not be read, and writes nothing of it', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: {
        data: { result: [{ _id: 'zion' }], pagedResultsCookie: 'more' },
      },
    });

    const result = await pullOAuth2ClientsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read',
      },
    ]);
  });

  it('says for a realm that does not offer the clients that it does not offer the type', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: {
        status: 403,
        data: {
          code: 403,
          reason: 'Forbidden',
          message:
            'This operation is not available in PingOne Advanced Identity Cloud.',
        },
      },
    });

    const result = await pullOAuth2ClientsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
  });

  it('gives the variable of the secret to a client that was read by its id and that inherits its type', async () => {
    const tenant = routedTenant({
      [ONE('alpha', 'zion')]: {
        data: client('zion', {
          clientType: { inherited: true, value: 'Confidential' },
        }),
      },
    });

    const result = await pullOAuth2ClientsConfig({
      realm: 'alpha',
      select: { alpha: ['zion'] },
      state: tenant.state,
    });

    expect(JSON.parse(result.fileSet.files[0].content).userpassword).toBe(
      '${APP_ALPHA_ZION_CLIENT_SECRET}'
    );
  });
});

/** A tenant that takes every write, and answers a read of a client with the client that is given. */
function pushTenant(routes: Record<string, Route> = {}) {
  return routedTenant({
    'PUT *': ({ body }) => ({ data: body as never }),
    ...routes,
  });
}

/** Push files of the realm `alpha`, by name. */
function push(
  tenant: ReturnType<typeof routedTenant>,
  files: Record<string, string>
) {
  return pushOAuth2ClientsConfig({
    reader: readerOf(
      Object.fromEntries(
        Object.entries(files).map(([name, text]) => [PATH(name), text])
      )
    ),
    realm: 'alpha',
    state: tenant.state,
  });
}

const fileOf = (object: Record<string, unknown>): string =>
  `${JSON.stringify(object, null, 2)}\n`;

const confidential = (more: Record<string, unknown> = {}) => ({
  _id: 'zion',
  coreOAuth2ClientConfig: { clientType: 'Confidential' },
  ...more,
});

const messageOf = (error: unknown): string =>
  (error as FrodoError).getCombinedMessage();

describe('the push', () => {
  it('writes the files that a pull wrote: the secret from its variable, as the member of the group of the client, with no read', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('APP_ALPHA_ZION_APP_CLIENT_SECRET', SECRET);
    tenant.state.setEnv(
      'APP_ALPHA_MATRIX_WORKER_CLIENT_SECRET_59062550',
      `${SECRET}-2`
    );

    const outcomes = await push(tenant, {
      'zion-app': goldenFile('alpha', 'zion-app'),
      'neo-public': goldenFile('alpha', 'neo-public'),
      'Matrix.Worker': goldenFile('alpha', 'Matrix.Worker'),
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(tenant.seen()).toEqual([
      PUT('alpha', 'Matrix.Worker'),
      PUT('alpha', 'neo-public'),
      PUT('alpha', 'zion-app'),
    ]);
    const [worker, spa, portal] = tenant
      .requests()
      .map(({ body }) => body as Record<string, any>);
    expect(portal.coreOAuth2ClientConfig.userpassword).toBe(SECRET);
    expect(worker.coreOAuth2ClientConfig.userpassword).toBe(`${SECRET}-2`);
    expect(spa.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    for (const body of [worker, spa, portal]) {
      expect(body).not.toHaveProperty('userpassword');
      expect(body).not.toHaveProperty('_id');
      expect(body._type._id).toBe('OAuth2Client');
    }
    // what a pull escaped is text again
    expect(portal.advancedOAuth2ClientConfig.descriptions).toEqual([
      'The ${greeting} of the matrix',
    ]);
  });

  it.each([
    [
      'a variable of the secret that has no value',
      confidential({ userpassword: '${ZION_SECRET}' }),
      undefined,
      'ZION_SECRET',
    ],
    [
      'a variable of the secret that is empty',
      confidential({ userpassword: '${ZION_SECRET}' }),
      '',
      'the value for it is empty',
    ],
    [
      'a variable of the secret in the group that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: {
          clientType: 'Public',
          userpassword: '${ZION_SECRET}',
        },
      },
      '',
      'the value for it is empty',
    ],
    [
      'a variable of a key set that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        signEncOAuth2ClientConfig: { jwkSet: '${ZION_SECRET}' },
      },
      '',
      'the value for it is empty',
    ],
    [
      'a variable of another secret that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        advancedOAuth2ClientConfig: { clientSecret: '${ZION_SECRET}' },
      },
      '',
      'the value for it is empty',
    ],
  ])(
    'sends nothing for %s: the secret of the tenant stays',
    async (_words, file, value, message) => {
      const tenant = pushTenant();
      if (value !== undefined) tenant.state.setEnv('ZION_SECRET', value);

      const [outcome] = await push(tenant, { zion: fileOf(file) });

      expect(messageOf(outcome.error)).toContain(message);
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('sends nothing for a placeholder without quotes that gives an empty secret', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('ZION_SECRET', '""');

    const [outcome] = await push(tenant, {
      zion: '{ "_id": "zion", "userpassword": ${ZION_SECRET} }\n',
    });

    expect(messageOf(outcome.error)).toContain('the value for it is empty');
    expect(tenant.seen()).toEqual([]);
  });

  it('writes an empty text that the file writes itself at a member that holds a key set', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        signEncOAuth2ClientConfig: { jwkSet: '' },
      }),
    });

    expect(outcome.error).toBeUndefined();
    expect(tenant.seen()).toEqual([PUT('alpha', 'zion')]);
  });

  it.each([
    ['no userpassword', {}],
    ['a userpassword that is null', { userpassword: null }],
    ['a userpassword that is an empty text', { userpassword: '' }],
  ])(
    'refuses a confidential client with %s: it would be written without its secret',
    async (_words, more) => {
      const tenant = pushTenant({
        [ONE('alpha', 'zion')]: { data: client('zion') },
      });

      const [outcome] = await push(tenant, {
        zion: fileOf(confidential(more)),
      });

      expect(messageOf(outcome.error)).toContain(
        `The file ${PATH('zion')} is of a confidential client and holds no userpassword, and how it authenticates cannot be told`
      );
      expect(messageOf(outcome.error)).toContain(
        'a pull writes "userpassword": "${APP_ALPHA_ZION_CLIENT_SECRET}" there. Nothing was written for the client.'
      );
      // the client of the tenant was read for what the file does not state; nothing was written
      expect(tenant.seen()).toEqual([ONE('alpha', 'zion')]);
    }
  );

  it('writes a confidential client that shows who it is without a secret, with no userpassword', async () => {
    const tenant = pushTenant({
      [ONE('alpha', 'zion')]: { data: client('zion') },
    });

    const [outcome] = await push(tenant, {
      zion: fileOf(
        confidential({
          advancedOAuth2ClientConfig: {
            tokenEndpointAuthMethod: 'private_key_jwt',
          },
        })
      ),
    });

    expect(outcome.error).toBeUndefined();
    const body = tenant.requests().pop()?.body as Record<string, any>;
    expect(body.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(body).not.toHaveProperty('userpassword');
  });

  it('refuses a file with two different secrets', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({
        _id: 'zion',
        userpassword: 'one',
        coreOAuth2ClientConfig: { userpassword: 'other' },
      }),
    });

    expect(messageOf(outcome.error)).toContain('holds two different secrets');
    expect(tenant.seen()).toEqual([]);
  });

  it('refuses a file of another agent type, without a request', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({ _id: 'zion', _type: { _id: 'WebAgent' } }),
    });

    expect(messageOf(outcome.error)).toContain(
      'The _type of the file is not the agent type OAuth2Client.'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('holds the secret in no part of the outcome of a write that the tenant refused', async () => {
    const tenant = routedTenant({
      [PUT('alpha', 'zion')]: {
        status: 400,
        data: { message: 'Invalid attribute specified.' },
      },
    });
    tenant.state.setEnv('ZION_SECRET', SECRET);

    const outcomes = await push(tenant, {
      zion: fileOf(confidential({ userpassword: '${ZION_SECRET}' })),
    });

    // the request was sent with the secret, and the tenant refused it
    expect(JSON.stringify(tenant.requests())).toContain(SECRET);
    expect(outcomes[0].error).toBeDefined();
    expect(everythingOf(outcomes[0].error)).not.toContain(SECRET);
    expect(JSON.stringify(outcomes)).not.toContain(SECRET);
  });
});

describe('the merge', () => {
  it('reads the files of the clients of each realm, and refuses a file whose variable of a secret is empty', async () => {
    const { state } = routedTenant({});
    state.setEnv('ZION_SECRET', '');

    const merged = await mergeOAuth2ClientsConfig({
      reader: readerOf({
        [PATH('neo')]: fileOf({ _id: 'neo' }),
        [PATH('zion')]: fileOf(
          confidential({ userpassword: '${ZION_SECRET}' })
        ),
      }),
      state,
    });

    expect(
      merged.alpha.map(({ id, error }) => [id, error !== undefined])
    ).toEqual([
      ['neo', false],
      [PATH('zion'), true],
    ]);
  });
});
