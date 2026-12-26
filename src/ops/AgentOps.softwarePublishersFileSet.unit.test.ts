/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.softwarePublishersFileSet
 *
 * The software publishers as a file set (`pullSoftwarePublishersConfig`, `pushSoftwarePublishersConfig`,
 * `splitSoftwarePublishersConfig` and `mergeSoftwarePublishersConfig` in `src/ops/AgentOps.ts`): what is about this type alone.
 * What every type that has a list of objects in every realm has (the golden folder, the realms, the overrides, the key sets, the
 * order of a push, the texts that hold `${`) is in the shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`.
 *
 * The requests are the ones that the command line made for these publishers before the move, without the lists of the agent types
 * that are not publishers: the realm is asked for its agent types (once, kept for the life of the process), the list of the
 * publishers is read once, and each publisher is read by its id. A push asks the realm for its types and for its publishers once,
 * writes with `importAgent`, and writes a publisher that did not exist a second time.
 *
 * Hermetic: made-up publishers, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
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
import {
  mergeSoftwarePublishersConfig,
  pullSoftwarePublishersConfig,
  pushSoftwarePublishersConfig,
  softwarePublishersConfigType,
  splitSoftwarePublishersConfig,
} from './AgentOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'oauth-software-publishers'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const BASE = (realm: string) =>
  `${amRealm(realm)}/realm-config/agents/SoftwarePublisher`;
const LIST = (realm: string) => `GET ${BASE(realm)}?_queryFilter=true`;
const ONE = (realm: string, id: string) => `GET ${BASE(realm)}/${id}`;
const PUT = (realm: string, id: string) => `PUT ${BASE(realm)}/${id}`;
const FOLDER = (realm: string) =>
  `realms/${realm}/realm-config/agents/SoftwarePublisher`;
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, issuer: 'https://x.example.com', ...more })}\n`;

describe('the descriptor', () => {
  it('lists the software publishers, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(softwarePublishersConfigType).toEqual({
      key: 'oauth-software-publishers',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 340,
      importOrder: 1340,
      pull: pullSoftwarePublishersConfig,
      push: pushSoftwarePublishersConfig,
      secrets: 'replace',
    });
  });
});

describe('the pull', () => {
  it('asks the realm for its types once, lists the publishers once, reads each by its id, and asks for no other agent type', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer(
        'WebAgent',
        'SoftwarePublisher',
        'J2EEAgent'
      ),
      [LIST('alpha')]: listAnswer(
        ...ENTITIES.alpha.map(({ _id }) => ({ _id }))
      ),
      ...Object.fromEntries(
        ENTITIES.alpha.map((p) => [ONE('alpha', p._id as string), { data: p }])
      ),
    });

    const result = await pullSoftwarePublishersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha'),
      ...ENTITIES.alpha.map(({ _id }) => ONE('alpha', _id as string)),
    ]);
    expect(result.findings).toEqual([]);
  });

  it('makes the file from the read of the publisher in the plain shape, not from the list item', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('SoftwarePublisher'),
      [LIST('alpha')]: listAnswer({ _id: 'zion', issuer: 'from the list' }),
      [ONE('alpha', 'zion')]: {
        data: {
          _id: 'zion',
          issuer: { inherited: false, value: 'https://zion.example.com' },
          jwksUri: { inherited: false },
        },
      },
    });

    const result = await pullSoftwarePublishersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'zion',
      issuer: 'https://zion.example.com',
    });
  });

  it('says for a publisher that cannot be read that it is unreadable, with the status and no id in the message, and pulls the others', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('SoftwarePublisher'),
      [LIST('alpha')]: listAnswer({ _id: 'gone' }, { _id: 'zion' }),
      [ONE('alpha', 'gone')]: { status: 404, data: {} },
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
    });

    const result = await pullSoftwarePublishersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/gone',
        message: 'it could not be read from the tenant (HTTP 404)',
      },
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
  });

  it('reads the named publishers by their ids after the question about the types, and does not list', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('SoftwarePublisher'),
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
    });

    await pullSoftwarePublishersConfig({
      select: { alpha: ['zion'] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([typesRoute('alpha'), ONE('alpha', 'zion')]);
  });

  it('splits what the tenant answered the same way as the pull gives it', () => {
    const result = splitSoftwarePublishersConfig({ publishers: ENTITIES });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(3);
  });
});

describe('the push', () => {
  const tenantWith = (routes: Record<string, never> = {}) => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('SoftwarePublisher'),
      ...routes,
    });
    tenant.state.setPrintHandler(() => undefined);
    return tenant;
  };

  it('asks for the types and the publishers of the realm once each, before the first write, and writes a publisher that existed once', async () => {
    const tenant = tenantWith({
      [LIST('alpha')]: listAnswer({ _id: 'neo' }, { _id: 'zion' }) as never,
      [PUT('alpha', 'neo')]: { data: {} } as never,
      [PUT('alpha', 'zion')]: { data: {} } as never,
    });

    const outcomes = await pushSoftwarePublishersConfig({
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
      LIST('alpha'),
      PUT('alpha', 'neo'),
      PUT('alpha', 'zion'),
    ]);
  });

  it('writes a publisher that did not exist twice, with the same body', async () => {
    const tenant = tenantWith({
      [LIST('alpha')]: listAnswer() as never,
      [PUT('alpha', 'zion')]: { data: {} } as never,
    });

    const outcomes = await pushSoftwarePublishersConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
    const puts = tenant.requests().filter((r) => r.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[0].body).toEqual(puts[1].body);
  });

  it('says in the outcome that the publisher was created and that the second write failed', async () => {
    let writes = 0;
    const tenant = tenantWith({
      [LIST('alpha')]: listAnswer() as never,
      [PUT('alpha', 'zion')]: (() => {
        writes += 1;
        return writes === 1 ? { data: {} } : { status: 500, data: {} };
      }) as never,
    });

    const outcomes = await pushSoftwarePublishersConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(everythingOf(outcomes[0].error)).toContain(
      'The publisher was created, but the second write that makes it equal to its file failed'
    );
  });

  it('refuses a file of another `_type` without a write, and gives a file that has none, or has one without an id, the type of the publisher', async () => {
    const tenant = tenantWith({
      [LIST('alpha')]: listAnswer({ _id: 'a' }, { _id: 'b' }) as never,
      [PUT('alpha', 'a')]: { data: {} } as never,
      [PUT('alpha', 'b')]: { data: {} } as never,
    });

    const outcomes = await pushSoftwarePublishersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/foreign.json`]: file('foreign', {
          _type: { _id: 'WebAgent' },
        }),
        [`${FOLDER('alpha')}/a.json`]: file('a'),
        [`${FOLDER('alpha')}/b.json`]: file('b', { _type: {} }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/a', false],
      ['alpha/b', false],
      ['alpha/foreign', true],
    ]);
    const puts = tenant.requests().filter((r) => r.method === 'PUT');
    expect(puts.map((r) => (r.body as { _type: unknown })._type)).toEqual([
      expect.objectContaining({ _id: 'SoftwarePublisher' }),
      expect.objectContaining({ _id: 'SoftwarePublisher' }),
    ]);
    expect(everythingOf(outcomes[2].error)).not.toContain('WebAgent');
  });

  it('keeps the `_type` that a file has when it is the publisher type', async () => {
    const tenant = tenantWith({
      [LIST('alpha')]: listAnswer({ _id: 'a' }) as never,
      [PUT('alpha', 'a')]: { data: {} } as never,
    });

    await pushSoftwarePublishersConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('a', {
          _type: { _id: 'SoftwarePublisher', name: 'Mine', collection: true },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.requests()[2].body).toMatchObject({
      _type: { _id: 'SoftwarePublisher', name: 'Mine' },
    });
  });
});

describe('the merge', () => {
  it('reads the files of the folder of every realm, and the id of a publisher is the id that its file holds', async () => {
    const merged = await mergeSoftwarePublishersConfig({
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
      host: 'https://openam-facade-3.example.com/am',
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
      [typesRoute('alpha')]: typesAnswer('SoftwarePublisher'),
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
      [ONE('alpha', 'zion')]: { data: { _id: 'zion' } },
      [PUT('alpha', 'zion')]: { data: {} },
    });

    const pulled = await library.agent.pullSoftwarePublishersConfig('alpha');
    const pushed = await library.agent.pushSoftwarePublishersConfig(
      readerOf({ [`${FOLDER('alpha')}/z.json`]: file('zion') }),
      'alpha'
    );

    expect(pulled.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
    expect(pushed).toEqual([{ id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha'),
      ONE('alpha', 'zion'),
      LIST('alpha'),
      PUT('alpha', 'zion'),
    ]);
  });
});
