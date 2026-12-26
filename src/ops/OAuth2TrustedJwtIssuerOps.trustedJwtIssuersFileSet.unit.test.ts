/**
 * Run tests
 *
 *        npm run test:only -- src/ops/OAuth2TrustedJwtIssuerOps.trustedJwtIssuersFileSet
 *
 * The trusted JWT issuers as a file set (`pullTrustedJwtIssuersConfig`, `pushTrustedJwtIssuersConfig`,
 * `splitTrustedJwtIssuersConfig` and `mergeTrustedJwtIssuersConfig` in `src/ops/OAuth2TrustedJwtIssuerOps.ts`): what is about this
 * type alone. What every type that has a list of objects in every realm has (the golden folder, the realms, the overrides, the key
 * sets, the order of a push, the texts that hold `${`) is in the shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`.
 *
 * The requests are the ones that the command line made for these issuers before the move: the list of the issuers of a realm, and
 * a read of each issuer by its id (the file is made from that read, which is not the list item); a push asks the realm for its
 * issuers once, writes each issuer, and writes an issuer that did not exist a second time.
 *
 * Hermetic: made-up issuers, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  listAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { FrodoError } from './FrodoError';
import {
  mergeTrustedJwtIssuersConfig,
  pullTrustedJwtIssuersConfig,
  pushTrustedJwtIssuersConfig,
  splitTrustedJwtIssuersConfig,
  trustedJwtIssuersConfigType,
} from './OAuth2TrustedJwtIssuerOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'oauth-issuers'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const NOT_AVAILABLE =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const BASE = (realm: string) =>
  `${amRealm(realm)}/realm-config/agents/TrustedJwtIssuer`;
const LIST = (realm: string) => `GET ${BASE(realm)}?_queryFilter=true`;
const ONE = (realm: string, id: string) => `GET ${BASE(realm)}/${id}`;
const PUT = (realm: string, id: string) => `PUT ${BASE(realm)}/${id}`;
const FOLDER = (realm: string) =>
  `realms/${realm}/realm-config/agents/TrustedJwtIssuer`;
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, issuer: 'https://x.example.com', ...more })}\n`;

describe('the descriptor', () => {
  it('lists the trusted JWT issuers, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(trustedJwtIssuersConfigType).toEqual({
      key: 'oauth-issuers',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 330,
      importOrder: 1330,
      pull: pullTrustedJwtIssuersConfig,
      push: pushTrustedJwtIssuersConfig,
      secrets: 'replace',
    });
  });
});

describe('the pull', () => {
  it('lists the issuers of the realm once and reads each issuer by its id, in the realm, with no question about the types of the realm', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer(
        ...ENTITIES.alpha.map(({ _id }) => ({ _id }))
      ),
      ...Object.fromEntries(
        ENTITIES.alpha.map((issuer) => [
          ONE('alpha', issuer._id as string),
          { data: issuer },
        ])
      ),
    });

    const result = await pullTrustedJwtIssuersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      ...ENTITIES.alpha.map(({ _id }) => ONE('alpha', _id as string)),
    ]);
    expect(result.findings).toEqual([]);
  });

  it('makes the file from the read of the issuer and not from the list item: what the list left out is in the file', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer({ _id: 'zion', issuer: 'from the list' }),
      [ONE('alpha', 'zion')]: {
        data: {
          _id: 'zion',
          issuer: { inherited: false, value: 'https://zion.example.com' },
          allowedSubjects: { inherited: false, value: ['neo'] },
          jwksUri: { inherited: false },
        },
      },
    });

    const result = await pullTrustedJwtIssuersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'zion',
      issuer: 'https://zion.example.com',
      allowedSubjects: ['neo'],
    });
  });

  it('says for an issuer that cannot be read that it is unreadable, with the status and no id in the message, and pulls the others', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer({ _id: 'gone' }, { _id: 'zion' }),
      [ONE('alpha', 'gone')]: { status: 500, data: {} },
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
    });

    const result = await pullTrustedJwtIssuersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/gone',
        message: 'it could not be read from the tenant (HTTP 500)',
      },
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
  });

  it('says, for a realm that the deployment does not offer trusted JWT issuers in (the list answers 403 "not available"), that it does not offer them: a finding of the kind notice, no folder, no issuer read', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: { status: 403, data: { message: NOT_AVAILABLE } },
    });

    const result = await pullTrustedJwtIssuersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'notice',
          id: 'alpha',
          message: 'the realm does not offer this type of object',
        },
      ],
    });
    expect(tenant.seen()).toEqual([LIST('alpha')]);
  });

  it('does not take the answer 403 of another text, or a 500 with the text of the platform, for a realm that does not offer them: the realm cannot be read', async () => {
    for (const answer of [
      { status: 403, data: { message: 'Forbidden' } },
      { status: 500, data: { message: NOT_AVAILABLE } },
    ]) {
      const tenant = routedTenant({ [LIST('alpha')]: answer });
      const result = await pullTrustedJwtIssuersConfig({
        realm: 'alpha',
        state: tenant.state,
      });
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    }
  });

  it('names the file of an id after the id with every character of a path as %XX, the colon included', () => {
    const result = splitTrustedJwtIssuersConfig({
      issuers: { alpha: [{ _id: 'login:sso' }, { _id: 'Neo Issuer' }] },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/Neo Issuer.json`,
      `${FOLDER('alpha')}/login%3Asso.json`,
    ]);
  });

  it('does not list the issuers when ids were named: each is read by its id and a realm that is not named is not read', async () => {
    const tenant = routedTenant({
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
    });

    const result = await pullTrustedJwtIssuersConfig({
      select: { alpha: ['zion'], bravo: [] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([ONE('alpha', 'zion')]);
    // a read that was narrowed to the ids that were named cannot say what the tenant no longer has: no folder is owned, for the
    // realm that was read and for the one that was named with no ids
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });
});

describe('the push', () => {
  const state = () => {
    const tenant = routedTenant({});
    // the library prints a warning when it leaves an attribute out; nothing of it is wanted here
    tenant.state.setPrintHandler(() => undefined);
    return tenant;
  };

  it('asks the realm for its issuers once, before the first write, however many files it has', async () => {
    const tenant = state();
    tenant.route({
      [LIST('alpha')]: listAnswer({ _id: 'neo' }, { _id: 'zion' }),
      [PUT('alpha', 'neo')]: { data: {} },
      [PUT('alpha', 'zion')]: { data: {} },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/z.json`]: file('zion'),
        [`${FOLDER('alpha')}/n.json`]: file('neo'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/neo' }, { id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      PUT('alpha', 'neo'),
      PUT('alpha', 'zion'),
    ]);
  });

  it('does not ask the realm for its issuers when no file can be used', async () => {
    const tenant = state();

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/bad.json`]: '{ not json' }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('writes an issuer that did not exist twice, one after the other, and an issuer that exists once, whatever the case of its id in the list', async () => {
    const tenant = state();
    tenant.route({
      [LIST('alpha')]: listAnswer({ _id: 'EXISTING' }),
      [PUT('alpha', 'existing')]: { data: {} },
      [PUT('alpha', 'fresh')]: { data: {} },
      [PUT('alpha', 'fresh-2')]: { data: {} },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('existing'),
        [`${FOLDER('alpha')}/b.json`]: file('fresh'),
        [`${FOLDER('alpha')}/c.json`]: file('fresh-2'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      PUT('alpha', 'existing'),
      PUT('alpha', 'fresh'),
      PUT('alpha', 'fresh'),
      PUT('alpha', 'fresh-2'),
      PUT('alpha', 'fresh-2'),
    ]);
    // the two writes of an issuer are the same body
    const bodies = tenant.requests().filter((r) => r.path.endsWith('/fresh'));
    expect(bodies[0].body).toEqual(bodies[1].body);
  });

  it('says in the outcome that the issuer was created and that the second write failed', async () => {
    const tenant = state();
    let writes = 0;
    tenant.route({
      [LIST('alpha')]: listAnswer(),
      [PUT('alpha', 'zion')]: () => {
        writes += 1;
        return writes === 1 ? { data: {} } : { status: 500, data: {} };
      },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(1);
    expect(everythingOf(outcomes[0].error)).toContain(
      'The issuer was created, but the second write that makes it equal to its file failed'
    );
  });

  it('fails every file of a realm whose list of issuers cannot be read, with one request for the list', async () => {
    const tenant = state();
    tenant.route({ [LIST('alpha')]: { status: 500, data: {} } });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('a'),
        [`${FOLDER('alpha')}/b.json`]: file('b'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/a', true],
      ['alpha/b', true],
    ]);
    expect(tenant.seen()).toEqual([LIST('alpha')]);
  });

  it('sends no file to a realm that the deployment does not offer trusted JWT issuers in (the list answers 403 "not available"): one outcome for the realm, no failure, one request for the list', async () => {
    const tenant = state();
    tenant.route({
      [LIST('alpha')]: { status: 403, data: { message: NOT_AVAILABLE } },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('a'),
        [`${FOLDER('alpha')}/b.json`]: file('b'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'alpha', skipped: 'the realm does not offer this type of object' },
    ]);
    expect(tenant.seen()).toEqual([LIST('alpha')]);
  });

  it('is a failure, with the names of the attributes, when the server refuses an attribute and the issuer is stored without it', async () => {
    const tenant = state();
    let writes = 0;
    tenant.route({
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
      [PUT('alpha', 'zion')]: () => {
        writes += 1;
        return writes === 1
          ? {
              status: 400,
              data: {
                message: 'Invalid attribute specified.',
                detail: { validAttributes: ['issuer'] },
              },
            }
          : { data: {} };
      },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/z.json`]: file('zion', { bogus: 1, other: 2 }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(everythingOf(outcomes[0].error)).toContain(
      'The server refused the attributes bogus, other: the issuer is stored without them'
    );
    // the second request is the first one without the attributes
    const puts = tenant.requests().filter((r) => r.method === 'PUT');
    expect(puts.map((r) => Object.keys(r.body as object))).toEqual([
      ['issuer', 'bogus', 'other'],
      ['issuer'],
    ]);
  });

  it('refuses a file of another `_type` without a request, and accepts a file that has none', async () => {
    const tenant = state();
    tenant.route({
      [LIST('alpha')]: listAnswer({ _id: 'zion' }, { _id: 'none' }),
      [PUT('alpha', 'zion')]: { data: {} },
      [PUT('alpha', 'none')]: { data: {} },
    });

    const outcomes = await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/foreign.json`]: file('foreign', {
          _type: { _id: 'CIMDProfile' },
        }),
        [`${FOLDER('alpha')}/own.json`]: file('zion', {
          _type: { _id: 'TrustedJwtIssuer' },
        }),
        [`${FOLDER('alpha')}/none.json`]: file('none'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/foreign', true],
      ['alpha/none', false],
      ['alpha/zion', false],
    ]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      PUT('alpha', 'none'),
      PUT('alpha', 'zion'),
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      'The _type of the file is not the agent type TrustedJwtIssuer.'
    );
    expect(everythingOf(outcomes[0].error)).not.toContain('CIMDProfile');
  });

  it('sends no `_provider` and no `_rev`', async () => {
    const tenant = state();
    tenant.route({
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
      [PUT('alpha', 'zion')]: { data: {} },
    });

    await pushTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/z.json`]: file('zion', {
          _rev: '3',
          _provider: { _id: 'x' },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.requests()[1].body).toEqual({
      issuer: 'https://x.example.com',
    });
  });
});

describe('the merge', () => {
  it('reads the files of the folder of every realm, and the id of an issuer is the id that its file holds', async () => {
    const merged = await mergeTrustedJwtIssuersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/whatever-name.json`]: file('zion'),
        [`${FOLDER('bravo')}/other.json`]: file('neo'),
      }),
      state: routedTenant({}).state,
    });

    expect(
      Object.fromEntries(
        Object.entries(merged).map(([realm, reads]) => [
          realm,
          reads.map((read) => read.id),
        ])
      )
    ).toEqual({ alpha: ['zion'], bravo: ['neo'] });
  });
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-2.example.com/am',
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
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
      [PUT('alpha', 'zion')]: { data: {} },
    });

    const pulled =
      await library.oauth2oidc.issuer.pullTrustedJwtIssuersConfig('alpha');
    const pushed = await library.oauth2oidc.issuer.pushTrustedJwtIssuersConfig(
      readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      'alpha'
    );

    expect(pulled.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
    expect(pushed).toEqual([{ id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      ONE('alpha', 'zion'),
      LIST('alpha'),
      PUT('alpha', 'zion'),
    ]);
  });
});
