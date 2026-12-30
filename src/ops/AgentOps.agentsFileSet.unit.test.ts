/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.agentsFileSet
 *
 * The agents as a file set (`pullAgentsConfig`, `pushAgentsConfig`, `splitAgentsConfig` and `mergeAgentsConfig` in
 * `src/ops/AgentOps.ts`): what is about this type alone. It is every agent type that no other type of the registry pulls, one
 * folder for each type of a realm. What every type that has a list of objects in every realm has is in the shared suite
 * `ConfigTypeRegistry.realmLists.unit.test.ts`; the walk that every agent type has one owner is in `AgentOps.fileSetOwners.unit.test.ts`.
 *
 * The requests are the ones that the command line made for these agents before the move, without the lists of the types that
 * other types pull: the realm is asked for its agent types once, each type that this type pulls is listed once, and each agent is
 * read by its type and id. No request is ever sent for the AI agents, the issuers, the CIMD profiles, the publishers or the clients.
 *
 * Hermetic: made-up agents, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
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
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  AGENT_TYPES_OUTSIDE_AGENTS_CONFIG,
  agentsConfigType,
  mergeAgentsConfig,
  pullAgentsConfig,
  pushAgentsConfig,
  splitAgentsConfig,
} from './AgentOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'agents'
);
const ENTITIES: Record<
  string,
  Record<string, Record<string, unknown>[]>
> = JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

const BASE = (realm: string) => `${amRealm(realm)}/realm-config/agents`;
const LIST = (realm: string, type: string) =>
  `GET ${BASE(realm)}/${type}?_queryFilter=true`;
const ONE = (realm: string, type: string, id: string) =>
  `GET ${BASE(realm)}/${type}/${id}`;
const PUT = (realm: string, type: string, id: string) =>
  `PUT ${BASE(realm)}/${type}/${id}`;
const FOLDER = (realm: string, type: string) =>
  `realms/${realm}/realm-config/agents/${type}`;
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;

describe('the descriptor', () => {
  it('lists the agents, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(agentsConfigType).toEqual({
      key: 'agents',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 360,
      importOrder: 1360,
      pull: pullAgentsConfig,
      push: pushAgentsConfig,
      secrets: 'replace',
    });
  });

  it('leaves five agent types to other owners', () => {
    expect([...AGENT_TYPES_OUTSIDE_AGENTS_CONFIG].sort()).toEqual([
      'AIAgent',
      'CIMDProfile',
      'OAuth2Client',
      'SoftwarePublisher',
      'TrustedJwtIssuer',
    ]);
  });
});

describe('the pull', () => {
  it('lists each type that it pulls once and reads each agent by its type and id; the five other types and the Soap STS agent of Cloud are not asked for', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer(
        'WebAgent',
        'TrustedJwtIssuer',
        'AIAgent',
        'CIMDProfile',
        'SoapSTSAgent',
        'OAuth2Client',
        'SoftwarePublisher',
        'J2EEAgent'
      ),
      [LIST('alpha', 'WebAgent')]: listAnswer({ _id: 'zion-web' }),
      [ONE('alpha', 'WebAgent', 'zion-web')]: { data: { _id: 'zion-web' } },
      [LIST('alpha', 'J2EEAgent')]: listAnswer(),
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'WebAgent'),
      ONE('alpha', 'WebAgent', 'zion-web'),
      LIST('alpha', 'J2EEAgent'),
    ]);
    expect(result.fileSet.ownedFolders).toEqual([
      FOLDER('alpha', 'J2EEAgent'),
      FOLDER('alpha', 'WebAgent'),
    ]);
    expect(result.findings).toEqual([]);
  });

  it('asks for the Soap STS agents of a classic deployment, and only there', async () => {
    const tenant = routedTenant(
      {
        [typesRoute('alpha')]: typesAnswer('SoapSTSAgent'),
        [LIST('alpha', 'SoapSTSAgent')]: listAnswer({ _id: 'sts' }),
        [ONE('alpha', 'SoapSTSAgent', 'sts')]: { data: { _id: 'sts' } },
      },
      { deployment: 'classic' }
    );
    tenant.state.setUseBearerTokenForAmApis(false);

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'SoapSTSAgent'),
      ONE('alpha', 'SoapSTSAgent', 'sts'),
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha', 'SoapSTSAgent')}/sts.json`,
    ]);
  });

  it('gives a type whose list answers 501 no folder, and fails the realm for any other failure of a list after every list was tried', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer(
        'WebAgent',
        'J2EEAgent',
        'SharedAgent'
      ),
      [LIST('alpha', 'WebAgent')]: { status: 501, data: {} },
      [LIST('alpha', 'J2EEAgent')]: { status: 500, data: {} },
      [LIST('alpha', 'SharedAgent')]: listAnswer(),
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'WebAgent'),
      LIST('alpha', 'J2EEAgent'),
      LIST('alpha', 'SharedAgent'),
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);

    const only501 = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent'),
      [LIST('alpha', 'WebAgent')]: { status: 501, data: {} },
    });
    const quiet = await pullAgentsConfig({
      realm: 'alpha',
      state: only501.state,
    });
    expect(quiet.findings).toEqual([]);
    expect(quiet.fileSet.ownedFolders).toEqual([]);
  });

  it('gives a realm that answers 404 for the list of types an empty folder set and no finding, and a realm that answers 403 "not available" an empty folder set and a notice', async () => {
    const answer = {
      message:
        'This operation is not available in PingOne Advanced Identity Cloud.',
    };
    const notFound = routedTenant({
      [typesRoute('alpha')]: { status: 404, data: answer },
    });
    expect(
      await pullAgentsConfig({ realm: 'alpha', state: notFound.state })
    ).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
    // a deployment that does not offer agents in the realm is not a realm without agent types: the pull says so
    const refused = routedTenant({
      [typesRoute('alpha')]: { status: 403, data: answer },
    });
    expect(
      await pullAgentsConfig({ realm: 'alpha', state: refused.state })
    ).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'notice',
          id: 'alpha',
          message: 'the realm does not offer this type of object',
        },
      ],
    });
  });

  it('does not take the answer 403 of another text, or a 500 with the text of the platform, for a realm that does not offer agents: the realm cannot be read', async () => {
    const text =
      'This operation is not available in PingOne Advanced Identity Cloud.';
    for (const answer of [
      { status: 403, data: { message: 'Forbidden' } },
      { status: 500, data: { message: text } },
    ]) {
      const tenant = routedTenant({ [typesRoute('alpha')]: answer });
      const result = await pullAgentsConfig({
        realm: 'alpha',
        state: tenant.state,
      });
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    }
  });

  it('refuses an agent type that is not a name: a finding, no request for the type, and the other types are pulled', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('a%2fb', '..', 'WebAgent'),
      [LIST('alpha', 'WebAgent')]: listAnswer(),
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'WebAgent'),
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha/a%2fb'],
      ['refused', 'alpha/..'],
    ]);
  });

  it('writes the files of two agents of different types that have one id into the folder of their own types', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent', 'J2EEAgent'),
      [LIST('alpha', 'WebAgent')]: listAnswer({ _id: 'twin' }),
      [LIST('alpha', 'J2EEAgent')]: listAnswer({ _id: 'twin' }),
      [ONE('alpha', 'WebAgent', 'twin')]: { data: { _id: 'twin', n: 1 } },
      [ONE('alpha', 'J2EEAgent', 'twin')]: { data: { _id: 'twin', n: 2 } },
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha', 'J2EEAgent')}/twin.json`,
      `${FOLDER('alpha', 'WebAgent')}/twin.json`,
    ]);
    expect(result.findings).toEqual([]);
  });

  it('writes the golden agents of every type through the split too: the types that other owners pull are not written', () => {
    const entities = JSON.parse(JSON.stringify(ENTITIES));
    entities.alpha.TrustedJwtIssuer = [{ _id: 'issuer' }];
    entities.alpha.AIAgent = [{ _id: 'ai' }];

    const result = splitAgentsConfig({ agents: entities });

    expect(result.fileSet.files.map((f) => f.path)).toEqual(
      splitAgentsConfig({ agents: ENTITIES }).fileSet.files.map((f) => f.path)
    );
    expect(result.findings).toEqual([]);
  });

  describe('a selection', () => {
    it('reads each named agent by its type and id with no list and no question about the types, in the realms that the selection names', async () => {
      const tenant = routedTenant({
        [ONE('alpha', 'WebAgent', 'zion-web')]: { data: { _id: 'zion-web' } },
        [ONE('alpha', 'J2EEAgent', 'gone')]: { status: 404, data: {} },
      });

      const result = await pullAgentsConfig({
        select: { alpha: { WebAgent: ['zion-web'], J2EEAgent: ['gone'] } },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        ONE('alpha', 'WebAgent', 'zion-web'),
        ONE('alpha', 'J2EEAgent', 'gone'),
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha/gone',
          message: 'it could not be read from the tenant (HTTP 404)',
        },
      ]);
      // a read that was narrowed to the ids that were named cannot say what the tenant no longer has: nothing is owned
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('refuses an id of a type that another owner pulls, and a type that is not a name, without a request', async () => {
      const tenant = routedTenant({});

      const result = await pullAgentsConfig({
        select: {
          alpha: {
            TrustedJwtIssuer: ['issuer'],
            AIAgent: ['ai'],
            OAuth2Client: ['client'],
            'a/b': ['x'],
          },
        },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'alpha/issuer'],
        ['refused', 'alpha/ai'],
        ['refused', 'alpha/client'],
        ['refused', 'alpha/x'],
      ]);
      expect(result.fileSet.files).toEqual([]);
    });
  });
});

describe('the push', () => {
  const state = () => routedTenant({});

  it('reads the folders of the agent types that this type writes, and no other: not the folders of the five types of other owners, and no folder that is not a folder', async () => {
    const tenant = state();
    tenant.route({
      [PUT('alpha', 'WebAgent', 'zion')]: { data: {} },
    });
    const { reader, asked } = countingReader({
      [`${FOLDER('alpha', 'WebAgent')}/z.json`]: file('zion'),
      [`${FOLDER('alpha', 'TrustedJwtIssuer')}/i.json`]: file('issuer'),
      [`${FOLDER('alpha', 'CIMDProfile')}/c.json`]: file('cimd'),
      [`${FOLDER('alpha', 'SoftwarePublisher')}/p.json`]: file('publisher'),
      [`${FOLDER('alpha', 'AIAgent')}/a.json`]: file('ai'),
      [`${FOLDER('alpha', 'OAuth2Client')}/o.json`]: file('client'),
      'realms/alpha/realm-config/agents/stray.json': file('stray'),
    });

    const outcomes = await pushAgentsConfig({
      reader,
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
    expect(asked.read).toEqual([`${FOLDER('alpha', 'WebAgent')}/z.json`]);
    expect(tenant.seen()).toEqual([PUT('alpha', 'WebAgent', 'zion')]);
  });

  it('writes folder by folder in the order of the type names, and in a folder in the order of the ids', async () => {
    const tenant = state();
    tenant.route({
      [PUT('alpha', 'J2EEAgent', 'a')]: { data: {} },
      [PUT('alpha', 'WebAgent', 'b')]: { data: {} },
      [PUT('alpha', 'WebAgent', 'c')]: { data: {} },
    });

    const outcomes = await pushAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'WebAgent')}/1.json`]: file('c'),
        [`${FOLDER('alpha', 'WebAgent')}/2.json`]: file('b'),
        [`${FOLDER('alpha', 'J2EEAgent')}/3.json`]: file('a'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/a',
      'alpha/b',
      'alpha/c',
    ]);
    expect(tenant.seen()).toEqual([
      PUT('alpha', 'J2EEAgent', 'a'),
      PUT('alpha', 'WebAgent', 'b'),
      PUT('alpha', 'WebAgent', 'c'),
    ]);
  });

  it('writes the agent type of the folder: a `_type` that names another type, one of another owner above all, is refused without a request', async () => {
    const tenant = state();
    tenant.route({ [PUT('alpha', 'WebAgent', 'fine')]: { data: {} } });

    const outcomes = await pushAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'WebAgent')}/fine.json`]: file('fine', {
          _type: { _id: 'WebAgent' },
        }),
        [`${FOLDER('alpha', 'WebAgent')}/issuer.json`]: file('issuer', {
          _type: { _id: 'TrustedJwtIssuer' },
        }),
        [`${FOLDER('alpha', 'WebAgent')}/ai.json`]: file('ai', {
          _type: { _id: 'AIAgent' },
        }),
        [`${FOLDER('alpha', 'WebAgent')}/other.json`]: file('other', {
          _type: { _id: 'J2EEAgent' },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/ai', true],
      ['alpha/fine', false],
      ['alpha/issuer', true],
      ['alpha/other', true],
    ]);
    expect(tenant.seen()).toEqual([PUT('alpha', 'WebAgent', 'fine')]);
    for (const outcome of outcomes.filter(({ error }) => error)) {
      expect(everythingOf(outcome.error)).toContain(
        'The _type of the file is not the agent type of its folder.'
      );
      expect(everythingOf(outcome.error)).not.toContain('TrustedJwtIssuer');
    }
  });

  it('gives a file that has no `_type`, or a `_type` without an id, the type of its folder, and keeps what else its `_type` holds', async () => {
    const tenant = state();
    tenant.route({
      [PUT('alpha', 'WebAgent', 'a')]: { data: {} },
      [PUT('alpha', 'WebAgent', 'b')]: { data: {} },
    });

    await pushAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'WebAgent')}/a.json`]: file('a'),
        [`${FOLDER('alpha', 'WebAgent')}/b.json`]: file('b', {
          _type: { name: 'Mine' },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(
      tenant.requests().map((r) => (r.body as { _type: unknown })._type)
    ).toEqual([{ _id: 'WebAgent' }, { _id: 'WebAgent', name: 'Mine' }]);
  });

  it('never gives the reader a folder that is not the name of an agent type: the folder is one failed outcome, and the folders of the other types are pushed', async () => {
    const tenant = routedTenant({
      [PUT('alpha', 'WebAgent', 'z')]: { status: 200, data: {} } as never,
    });
    const asked: string[] = [];
    const entry = (name: string, isDirectory = true) => ({ name, isDirectory });
    const hostile = ['..', '.', '${x}', ';x', 'a%2fb', 'C:x', '%2e'];
    const reader = {
      listDirectory: async (path: string) => {
        asked.push(`list ${path}`);
        if (path === 'realms') return [entry('alpha')];
        if (path === 'realms/alpha/realm-config/agents') {
          return [...hostile.map((name) => entry(name)), entry('WebAgent')];
        }
        if (path === FOLDER('alpha', 'WebAgent'))
          return [entry('z.json', false)];
        return undefined;
      },
      readFile: async (path: string) => {
        asked.push(`read ${path}`);
        return path === `${FOLDER('alpha', 'WebAgent')}/z.json`
          ? file('z')
          : undefined;
      },
    };

    const outcomes = await pushAgentsConfig({
      reader,
      realm: 'alpha',
      state: tenant.state,
    });

    // no path with the name of a folder that is not an agent type reached the reader, and nothing reached the tenant for it
    expect(asked).toEqual([
      'list realms/alpha/realm-config/agents',
      `list ${FOLDER('alpha', 'WebAgent')}`,
      `read ${FOLDER('alpha', 'WebAgent')}/z.json`,
    ]);
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/${x}', true],
      ['alpha/%2e', true],
      ['alpha/.', true],
      ['alpha/..', true],
      ['alpha/;x', true],
      ['alpha/C:x', true],
      ['alpha/z', false],
      ['alpha/a%2fb', true],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      'The folder is not the name of an agent type'
    );
    expect(tenant.seen()).toEqual([PUT('alpha', 'WebAgent', 'z')]);
  });

  it('says that the variable of a key set is shared by two agents of one realm whose ids are one, also when their types differ', async () => {
    const secret = JSON.stringify({
      keys: [{ kty: 'oct', k: 'canary-private-part-4711' }],
    });
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent', 'J2EEAgent') as never,
      [LIST('alpha', 'J2EEAgent')]: listAnswer({ _id: 'zion' }) as never,
      [LIST('alpha', 'WebAgent')]: listAnswer({ _id: 'zion' }) as never,
      [ONE('alpha', 'J2EEAgent', 'zion')]: {
        data: { _id: 'zion', jwkSet: secret },
      } as never,
      [ONE('alpha', 'WebAgent', 'zion')]: {
        data: { _id: 'zion', jwkSet: secret },
      } as never,
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha/zion'],
      ['notice', 'alpha/zion'],
      ['notice', 'alpha/zion'],
    ]);
    expect(result.findings[2].message).toContain(
      'the variable APP_ALPHA_ZION_JWKSET is also the variable of another object of this realm'
    );
    expect(JSON.stringify(result)).not.toContain('canary-private-part-4711');
  });

  it('ignores the folders of the agent types that another type owns, as the tree of the old command line and of every full pull has them: no outcome, and the reader is never asked for them', async () => {
    const tenant = routedTenant({
      [PUT('alpha', 'WebAgent', 'z')]: { status: 200, data: {} } as never,
    });
    const asked: string[] = [];
    const entry = (name: string, isDirectory = true) => ({ name, isDirectory });
    const owned = [...AGENT_TYPES_OUTSIDE_AGENTS_CONFIG];
    const reader = {
      listDirectory: async (path: string) => {
        asked.push(path);
        if (path === 'realms') return [entry('alpha')];
        if (path === 'realms/alpha/realm-config/agents') {
          return [...owned.map((name) => entry(name)), entry('WebAgent')];
        }
        if (path === FOLDER('alpha', 'WebAgent'))
          return [entry('z.json', false)];
        return undefined;
      },
      readFile: async (path: string) => {
        asked.push(path);
        return path === `${FOLDER('alpha', 'WebAgent')}/z.json`
          ? file('z')
          : undefined;
      },
    };

    const outcomes = await pushAgentsConfig({
      reader,
      realm: 'alpha',
      state: tenant.state,
    });

    // one outcome, for the one file that this type writes; nothing for the five folders that other types write
    expect(outcomes).toEqual([{ id: 'alpha/z' }]);
    expect(
      asked.filter((path) => owned.some((type) => path.includes(`/${type}`)))
    ).toEqual([]);
    expect(tenant.seen()).toEqual([PUT('alpha', 'WebAgent', 'z')]);
  });

  it('refuses a folder of an agent type whose name holds `C:` instead of throwing in the pull', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent', 'aC:b') as never,
      [LIST('alpha', 'WebAgent')]: listAnswer() as never,
    });

    const result = await pullAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'refused', id: 'alpha/aC:b' }),
    ]);
    // a request was never sent for the type whose name no folder can have
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'WebAgent'),
    ]);
  });

  it('writes the Soap STS agent on a deployment that cannot take it as the failure of the file, not of the push', async () => {
    const tenant = state();

    const outcomes = await pushAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'SoapSTSAgent')}/s.json`]: file('s'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/s', true],
    ]);
    expect(tenant.seen()).toEqual([]);
  });
});

describe('the merge', () => {
  it('reads the files of the folder of each agent type of every realm, and the id of an agent is the id that its file holds', async () => {
    const merged = await mergeAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'WebAgent')}/whatever.json`]: file('zion'),
        [`${FOLDER('alpha', 'AIAgent')}/ai.json`]: file('ai'),
        [`${FOLDER('bravo', 'J2EEAgent')}/x.json`]: file('neo'),
      }),
      state: routedTenant({}).state,
    });

    expect(
      Object.fromEntries(
        Object.entries(merged).map(([realm, byType]) => [
          realm,
          Object.fromEntries(
            Object.entries(byType).map(([type, reads]) => [
              type,
              reads.map((read) => read.id),
            ])
          ),
        ])
      )
    ).toEqual({ alpha: { WebAgent: ['zion'] }, bravo: { J2EEAgent: ['neo'] } });
  });
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-4.example.com/am',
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
      [typesRoute('alpha')]: typesAnswer('WebAgent'),
      [LIST('alpha', 'WebAgent')]: listAnswer({ _id: 'zion' }),
      [ONE('alpha', 'WebAgent', 'zion')]: { data: { _id: 'zion' } },
      [PUT('alpha', 'WebAgent', 'zion')]: { data: {} },
    });

    const pulled = await library.agent.pullAgentsConfig('alpha');
    const pushed = await library.agent.pushAgentsConfig(
      readerOf({ [`${FOLDER('alpha', 'WebAgent')}/z.json`]: file('zion') }),
      'alpha'
    );

    expect(pulled.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha', 'WebAgent')}/zion.json`,
    ]);
    expect(pushed).toEqual([{ id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha', 'WebAgent'),
      ONE('alpha', 'WebAgent', 'zion'),
      PUT('alpha', 'WebAgent', 'zion'),
    ]);
  });
});
