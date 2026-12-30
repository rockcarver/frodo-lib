/**
 * Run tests
 *
 *        npm run test:only -- src/ops/OAuth2CIMDProfileOps.cimdProfilesFileSet
 *
 * The CIMD profiles as a file set (`pullCimdProfilesConfig`, `pushCimdProfilesConfig`, `splitCimdProfilesConfig` and
 * `mergeCimdProfilesConfig` in `src/ops/OAuth2CIMDProfileOps.ts`): what is about this type alone. What every type that has a
 * list of objects in every realm has (the golden folder, the realms, the overrides, the key sets, the order of a push, the
 * texts that hold `${`) is in the shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`.
 *
 * The requests are the ones that the command line made for these profiles before the move: the realm is asked for the agent
 * types it offers (one request, kept for the life of the process), the list of the profiles is read once, and a profile is the list
 * item, so none is read by its id. A push asks the realm the same question before it writes, and writes with `putCIMDProfileExact`.
 *
 * Hermetic: made-up profiles, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  listAnswer,
  routedTenant,
  typesAnswer,
  typesRoute,
} from '../test/utils/AgentFamilyKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { FrodoError } from './FrodoError';
import {
  cimdProfilesConfigType,
  mergeCimdProfilesConfig,
  pullCimdProfilesConfig,
  pushCimdProfilesConfig,
  splitCimdProfilesConfig,
} from './OAuth2CIMDProfileOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'oauth-cimd-profiles'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const LIST = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/agents/CIMDProfile?_queryFilter=true`;
const PUT = (realm: string, id: string) =>
  `PUT ${amRealm(realm)}/realm-config/agents/CIMDProfile/${encodeURIComponent(id)}`;
const FOLDER = (realm: string) =>
  `realms/${realm}/realm-config/agents/CIMDProfile`;
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;

describe('the descriptor', () => {
  it('lists the CIMD profiles, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(cimdProfilesConfigType).toEqual({
      key: 'oauth-cimd-profiles',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 320,
      importOrder: 1320,
      pull: pullCimdProfilesConfig,
      push: pushCimdProfilesConfig,
      secrets: 'replace',
    });
  });
});

describe('the pull', () => {
  it('asks the realm for its agent types once, reads the list once, and reads no profile by its id', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent', 'CIMDProfile'),
      [LIST('alpha')]: listAnswer(...ENTITIES.alpha),
    });

    await pullCimdProfilesConfig({ realm: 'alpha', state: tenant.state });

    expect(tenant.seen()).toEqual([typesRoute('alpha'), LIST('alpha')]);
    expect(tenant.requests().map(({ body }) => body)).toEqual([{}, undefined]);
  });

  it('writes the same file for the answer of the list (plain, null for what is not set) and for the answer of a read by id (wrapped)', () => {
    const wrapped = (value: unknown) => ({ inherited: false, value });
    const plain = {
      _id: 'zion',
      _rev: '3',
      cimdConfig: { cimdClientIdUrlPatterns: ['https://zion.example.com/*'] },
      coreOAuth2ClientConfig: { status: 'Active', defaultScopes: null },
    };
    const byId = {
      _id: 'zion',
      _rev: '3',
      cimdConfig: {
        cimdClientIdUrlPatterns: wrapped(['https://zion.example.com/*']),
      },
      coreOAuth2ClientConfig: {
        status: wrapped('Active'),
        defaultScopes: { inherited: false },
      },
    };

    const a = splitCimdProfilesConfig({ profiles: { alpha: [plain] } });
    const b = splitCimdProfilesConfig({ profiles: { alpha: [byId] } });

    expect(a.fileSet).toEqual(b.fileSet);
    expect(a.fileSet.files[0].content).not.toContain('inherited');
    expect(a.fileSet.files[0].content).not.toContain('null');
  });

  it('names the file of an id after the id with every character of a path as %XX, the colon included', () => {
    const result = splitCimdProfilesConfig({
      profiles: { alpha: [{ _id: 'login:sso' }, { _id: 'Neo Portal [dev]' }] },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/Neo Portal [dev].json`,
      `${FOLDER('alpha')}/login%3Asso.json`,
    ]);
  });

  describe('a selection', () => {
    it('finds a profile by its id, then ignoring case, and names the file after the stored id', async () => {
      const tenant = routedTenant({
        [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
        [LIST('alpha')]: listAnswer(
          { _id: 'Zion' },
          { _id: 'zion' },
          { _id: 'Neo' }
        ),
      });

      const result = await pullCimdProfilesConfig({
        realm: 'alpha',
        select: { alpha: ['zion', 'NEO'] },
        state: tenant.state,
      });

      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER('alpha')}/Neo.json`,
        `${FOLDER('alpha')}/zion.json`,
      ]);
      expect(result.findings).toEqual([]);
      expect(tenant.seen()).toEqual([typesRoute('alpha'), LIST('alpha')]);
    });
  });
});

describe('the push', () => {
  const pushOf = (
    files: Record<string, string>,
    answers: Record<string, never> = {},
    state?: ReturnType<typeof routedTenant>
  ) => {
    const tenant =
      state ??
      routedTenant({
        [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
        [PUT('alpha', 'zion')]: { status: 200, data: { _id: 'zion' } },
        ...answers,
      });
    return {
      tenant,
      run: () =>
        pushCimdProfilesConfig({
          reader: readerOf(files),
          realm: 'alpha',
          state: tenant.state,
        }),
    };
  };

  it('asks the realm for its agent types once, however many files it has, and writes each profile once when the server stores it as sent', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
      [PUT('alpha', 'neo')]: { status: 200, data: {} },
      [PUT('alpha', 'zion')]: { status: 200, data: {} },
    });

    const outcomes = await pushCimdProfilesConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/z.json`]: file('zion'),
        [`${FOLDER('alpha')}/n.json`]: file('neo'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/neo' }, { id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      PUT('alpha', 'neo'),
      PUT('alpha', 'zion'),
    ]);
  });

  it('does not ask the realm for its types when no file can be used', async () => {
    const { tenant, run } = pushOf({
      [`${FOLDER('alpha')}/bad.json`]: '{ not json',
    });

    const outcomes = await run();

    expect(tenant.seen()).toEqual([]);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('writes a profile a second time when the server completed it with its defaults on creating it, and says so in the outcome when that second write fails', async () => {
    let puts = 0;
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
      [PUT('alpha', 'zion')]: ({ body }) => {
        puts += 1;
        // the first write creates (201) and the server answers with attributes that the body did not have
        return puts === 1
          ? {
              status: 201,
              data: { ...(body as object), cimdConfig: { ssrf: true } },
            }
          : { status: 500, data: {} };
      },
    });

    const outcomes = await pushCimdProfilesConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/z.json`]: file('zion', { note: 'x' }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      PUT('alpha', 'zion'),
      PUT('alpha', 'zion'),
    ]);
    expect(outcomes.map(({ id }) => id)).toEqual(['alpha/zion']);
    expect(everythingOf(outcomes[0].error)).toContain(
      'created, but not restored to the exported state'
    );
  });

  it('writes a created profile once when the answer holds nothing that the body lacked', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
      [PUT('alpha', 'zion')]: ({ body }) => ({ status: 201, data: body }),
    });

    await pushCimdProfilesConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([typesRoute('alpha'), PUT('alpha', 'zion')]);
  });

  it('refuses a file of another `_type` without a write, and accepts a file that has none', async () => {
    const { tenant, run } = pushOf(
      {
        [`${FOLDER('alpha')}/foreign.json`]: file('foreign', {
          _type: { _id: 'TrustedJwtIssuer' },
        }),
        [`${FOLDER('alpha')}/own.json`]: file('zion', {
          _type: { _id: 'CIMDProfile' },
        }),
        [`${FOLDER('alpha')}/none.json`]: file('none'),
      },
      { [PUT('alpha', 'none')]: { status: 200, data: {} } as never }
    );

    const outcomes = await run();

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/foreign', true],
      ['alpha/none', false],
      ['alpha/zion', false],
    ]);
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      PUT('alpha', 'none'),
      PUT('alpha', 'zion'),
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      "Wrong agent type! Expected 'CIMDProfile'"
    );
  });

  it.each(['a!b', 'a+b', 'a,b', 'a;b', "a'b", 'a(b)', 'a*b'])(
    'refuses the id %j, which a deployment refuses, without a write',
    async (id) => {
      const { tenant, run } = pushOf({
        [`${FOLDER('alpha')}/x.json`]: file(id),
      });

      const outcomes = await run();

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      expect(tenant.seen()).toEqual([typesRoute('alpha')]);
    }
  );

  it('writes the profile whose id has blanks, brackets and a pipe, under its encoded id', async () => {
    const id = 'Neo Portal [dev] | x';
    const { tenant, run } = pushOf(
      { [`${FOLDER('alpha')}/x.json`]: file(id) },
      { [PUT('alpha', id)]: { status: 200, data: {} } as never }
    );

    const outcomes = await run();

    expect(outcomes).toEqual([{ id: `alpha/${id}` }]);
    expect(tenant.seen()).toEqual([typesRoute('alpha'), PUT('alpha', id)]);
  });

  it('sends the body that the file holds and nothing that the tenant keeps, with the profile as it was written', async () => {
    const { tenant, run } = pushOf({
      [`${FOLDER('alpha')}/z.json`]: file('zion', {
        _rev: '9',
        cimdConfig: { cimdClientIdUrlPatterns: ['https://zion.example.com/*'] },
      }),
    });

    await run();

    expect(tenant.requests()[1].body).toEqual({
      cimdConfig: { cimdClientIdUrlPatterns: ['https://zion.example.com/*'] },
    });
  });
});

describe('the merge', () => {
  it('reads the files of the folder of every realm, and the id of a profile is the id that its file holds', async () => {
    const state = routedTenant({}).state;

    const merged = await mergeCimdProfilesConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/whatever-name.json`]: file('zion', { a: 1 }),
        [`${FOLDER('bravo')}/other.json`]: file('neo'),
      }),
      state,
    });

    expect(
      Object.fromEntries(
        Object.entries(merged).map(([realm, reads]) => [
          realm,
          reads.map((read) => [read.id, read.object]),
        ])
      )
    ).toEqual({
      alpha: [['zion', { _id: 'zion', a: 1 }]],
      bravo: [['neo', { _id: 'neo' }]],
    });
  });
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go to the host of the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-1.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('CIMDProfile'),
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
      [PUT('alpha', 'zion')]: { status: 200, data: {} },
    });
    // the tenant made its own state, whose host is not the instance's: the answers are by path, so both reach it
    const pulled =
      await library.oauth2oidc.cimd.pullCimdProfilesConfig('alpha');
    const pushed = await library.oauth2oidc.cimd.pushCimdProfilesConfig(
      readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      'alpha'
    );

    expect(pulled.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
    expect(pushed).toEqual([{ id: 'alpha/zion' }]);
    // the realm is asked for its types once for the instance: the push finds the answer kept
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha'),
      PUT('alpha', 'zion'),
    ]);
  });
});
