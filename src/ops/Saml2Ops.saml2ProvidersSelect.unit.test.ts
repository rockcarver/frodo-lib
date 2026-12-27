/**
 * Run tests
 *
 *        npm run test:only -- src/ops/Saml2Ops.saml2ProvidersSelect
 *
 * The selection of the pull and the push of the SAML2 entity providers (`select`, the entity ids of the providers for each
 * realm): a pull asks for each named provider and reads no list, a push writes the files of the named providers only, and both
 * read the selection as data of its own that cannot reach beyond the realms and ids that it holds.
 *
 * Hermetic: made-up providers of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { facadeOf } from '../test/utils/ThemesServicesKit';
import { type PushOutcome } from './OpsTypes';
import {
  exportSaml2Provider,
  pullSaml2ProvidersConfig,
  pushSaml2ProvidersConfig,
} from './Saml2Ops';

const CALLER_SECRET = 'zz-caller-secret-4711';

const b64u = (text: string): string => Buffer.from(text).toString('base64url');

const QUERY = (realm: string) =>
  `${amRealm(realm)}/realm-config/saml2?_queryFilter=entityId*`;
const queryLine = (realm: string, entityId: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=${encodeURIComponent(`entityId eq '${entityId}'`)}&_fields=*`;
const GET = (realm: string, location: string, entityId: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2/${location}/${b64u(entityId)}`;
const META = (realm: string, entityId: string) =>
  `GET /am/saml2/jsp/exportmetadata.jsp?entityid=${encodeURIComponent(entityId)}&realm=${realm}`;
const CREATE_HOSTED = (realm: string) =>
  `POST ${amRealm(realm)}/realm-config/saml2/hosted/?_action=create`;
const FOLDER = (realm: string, location: string) =>
  `realms/${realm}/realm-config/saml/${location}`;

const PROVIDERS: Record<string, [string, 'hosted' | 'remote'][]> = {
  alpha: [
    ['urn:matrix:sp', 'remote'],
    ['urn:zion:idp', 'hosted'],
    ['urn:oracle:sp', 'hosted'],
  ],
  bravo: [['urn:neo:sp', 'hosted']],
};

/** A tenant that answers a query for an entity id with the provider that has it, and reads each provider and its metadata. */
const routes = (): Record<string, Route> => {
  const table: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  };
  for (const [realm, list] of Object.entries(PROVIDERS)) {
    table[`GET ${QUERY(realm)}`] = ({ path }) => {
      const filter = new URL(`https://x.example.com${path}`).searchParams.get(
        '_queryFilter'
      ) as string;
      const wanted = filter.slice("entityId eq '".length, -1);
      return listAnswer(
        ...list
          .filter(([entityId]) => entityId === wanted)
          .map(([entityId, location]) => ({
            _id: b64u(entityId),
            entityId,
            location,
          }))
      );
    };
    table[`GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=true`] =
      listAnswer(
        ...list.map(([entityId, location]) => ({
          _id: b64u(entityId),
          entityId,
          location,
        }))
      );
    for (const [entityId, location] of list) {
      table[GET(realm, location, entityId)] = {
        data: { _id: b64u(entityId), entityId },
      };
      table[META(realm, entityId)] = { data: '<a/>' };
    }
  }
  return table;
};

const tenant = () => routedTenant(routes());

const paths = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map(({ path }) => path);

const fileOf = (entityId: string): string =>
  `${JSON.stringify({ config: { _id: b64u(entityId), entityId }, metadata: '<a/>' })}\n`;

/** Hosted files of alpha and one of bravo. */
const FILES: Record<string, string> = {
  [`${FOLDER('alpha', 'hosted')}/oracle.json`]: fileOf('urn:oracle:sp'),
  [`${FOLDER('alpha', 'hosted')}/zion.json`]: fileOf('urn:zion:idp'),
  [`${FOLDER('bravo', 'hosted')}/neo.json`]: fileOf('urn:neo:sp'),
};

const writeTenant = (more: Record<string, Route> = {}) =>
  routedTenant({
    [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
    [CREATE_HOSTED('bravo')]: { status: 201, data: {} },
    ...more,
  });

const summary = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error, skipped }) => [
    id,
    error ? 'error' : skipped ? 'skipped' : 'written',
  ]);

afterEach(restoreAdapter);

describe('the pull of named providers', () => {
  it('asks for each named provider and reads it, in the order named, and reads no list; the set owns no folder', async () => {
    const held = tenant();

    const result = await pullSaml2ProvidersConfig({
      select: {
        alpha: ['urn:zion:idp', 'urn:matrix:sp'],
        bravo: ['urn:neo:sp'],
      },
      state: held.state,
    });

    expect(held.seen()).toEqual([
      queryLine('alpha', 'urn:zion:idp'),
      GET('alpha', 'hosted', 'urn:zion:idp'),
      META('alpha', 'urn:zion:idp'),
      queryLine('alpha', 'urn:matrix:sp'),
      GET('alpha', 'remote', 'urn:matrix:sp'),
      META('alpha', 'urn:matrix:sp'),
      queryLine('bravo', 'urn:neo:sp'),
      GET('bravo', 'hosted', 'urn:neo:sp'),
      META('bravo', 'urn:neo:sp'),
    ]);
    expect(paths(result)).toEqual([
      `${FOLDER('alpha', 'hosted')}/urn_zion_idp.json`,
      `${FOLDER('alpha', 'remote')}/urn_matrix_sp.json`,
      `${FOLDER('bravo', 'hosted')}/urn_neo_sp.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('makes for one provider the requests of `exportSaml2Provider`, the export that it replaces', async () => {
    const held = tenant();
    held.state.setRealm('alpha');

    await exportSaml2Provider({
      entityId: 'urn:matrix:sp',
      options: { deps: false },
      state: held.state,
    });
    const ofExport = held.seen();
    await pullSaml2ProvidersConfig({
      select: { alpha: ['urn:matrix:sp'] },
      state: held.state,
    });

    expect(ofExport).toHaveLength(3);
    expect(held.seen().slice(ofExport.length)).toEqual(ofExport);
  });

  it('gives the files that the pull of every provider gives for the named ones', async () => {
    const all = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: tenant().state,
    });

    const named = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      select: { alpha: ['urn:zion:idp'] },
      state: tenant().state,
    });

    expect(named.fileSet.files).toEqual(
      all.fileSet.files.filter(({ path }) => path.endsWith('urn_zion_idp.json'))
    );
  });

  it('asks for an id once however often it is named, and reads only the realm that was asked for', async () => {
    const held = tenant();

    const result = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      select: {
        alpha: ['urn:zion:idp', 'urn:zion:idp'],
        bravo: ['urn:neo:sp'],
      },
      state: held.state,
    });

    expect(held.seen()).toEqual([
      queryLine('alpha', 'urn:zion:idp'),
      GET('alpha', 'hosted', 'urn:zion:idp'),
      META('alpha', 'urn:zion:idp'),
    ]);
    // the other realm is narrowed out, and nothing is said of it
    expect(result.findings).toEqual([]);
  });

  it.each([
    ['a selection with no realm', undefined, {}],
    ['realms with no id', undefined, { alpha: [], bravo: undefined }],
  ])('reads nothing for %s', async (_what, realm, select) => {
    const held = tenant();

    const result = await pullSaml2ProvidersConfig({
      realm,
      select: select as Record<string, string[]>,
      state: held.state,
    });

    expect(held.seen()).toEqual([]);
    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
  });

  const NOT_VISITED =
    'the provider was named in a realm that is not read: the root realm of a Cloud deployment, or a realm other than the one that was asked for';

  it('says of each provider that is named that it was not read, when the realm that was asked for is named by none', async () => {
    for (const select of [
      { bravo: ['urn:neo:sp'] },
      { alpha: [], bravo: ['urn:neo:sp'] },
    ]) {
      const held = tenant();

      const result = await pullSaml2ProvidersConfig({
        realm: 'alpha',
        select,
        state: held.state,
      });

      expect(held.seen()).toEqual([]);
      expect(result).toEqual({
        fileSet: { files: [], ownedFolders: [] },
        findings: [
          { kind: 'unreadable', id: 'bravo/urn:neo:sp', message: NOT_VISITED },
        ],
      });
    }
  });

  it('compares a realm by its folder: `/alpha` is `alpha`, for the realm that is asked for and for the selection', async () => {
    for (const [realm, select] of [
      ['/alpha', { alpha: ['urn:zion:idp'] }],
      ['alpha', { '/alpha': ['urn:zion:idp'] }],
      [undefined, { alpha: ['urn:zion:idp'], '/alpha': ['urn:zion:idp'] }],
    ] as const) {
      const held = tenant();

      const result = await pullSaml2ProvidersConfig({
        realm,
        select: select as unknown as Record<string, string[]>,
        state: held.state,
      });

      expect(held.seen()).toEqual([
        queryLine('alpha', 'urn:zion:idp'),
        GET('alpha', 'hosted', 'urn:zion:idp'),
        META('alpha', 'urn:zion:idp'),
      ]);
      expect(result.findings).toEqual([]);
    }
  });

  it.each([
    [
      'the realm has no provider with it',
      listAnswer(),
      'the realm has no object with this id',
    ],
    [
      'the tenant answers another provider',
      listAnswer({
        _id: b64u('urn:other'),
        entityId: 'urn:other',
        location: 'hosted',
      }),
      'the realm has no object with this id',
    ],
    [
      'the tenant answers two',
      listAnswer(
        { _id: 'a', entityId: 'urn:zion:idp', location: 'hosted' },
        { _id: 'b', entityId: 'urn:zion:idp', location: 'remote' }
      ),
      'more than one provider of the realm has this entity id',
    ],
    [
      'the query fails',
      { status: 500, data: {} } as Route,
      'it could not be read from the tenant (HTTP 500)',
    ],
    [
      'the answer is cut',
      { data: { result: [], pagedResultsCookie: 'more' } } as Route,
      'it could not be read from the tenant',
    ],
  ])('says of a named id when %s', async (_what, answer, message) => {
    const held = tenant();
    held.route({ [`GET ${QUERY('alpha')}`]: answer });

    const result = await pullSaml2ProvidersConfig({
      select: { alpha: ['urn:zion:idp'] },
      state: held.state,
    });

    expect(result.findings).toEqual([
      { kind: 'unreadable', id: 'alpha/urn:zion:idp', message },
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('takes no entity id of the prototype chain for an entry of the answer', async () => {
    const held = tenant();
    held.route({
      [`GET ${QUERY('alpha')}`]: listAnswer({ _id: 'x', location: 'hosted' }),
    });
    (Object.prototype as unknown as Record<string, unknown>).entityId =
      'urn:zion:idp';
    try {
      const result = await pullSaml2ProvidersConfig({
        select: { alpha: ['urn:zion:idp'] },
        state: held.state,
      });

      expect(held.seen()).toEqual([queryLine('alpha', 'urn:zion:idp')]);
      expect(result.findings.map(({ message }) => message)).toEqual([
        'the realm has no object with this id',
      ]);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'entityId');
    }
  });

  it('sends no request for an id that cannot be an entity id, and says so for each', async () => {
    const hostile = ['', '${x}', 'urn:a\u0007', 'urn:a\ud800', 'urn:${a'];
    const held = tenant();

    const result = await pullSaml2ProvidersConfig({
      select: { alpha: [...hostile, 'urn:zion:idp'] },
      state: held.state,
    });

    expect(held.seen()[0]).toBe(queryLine('alpha', 'urn:zion:idp'));
    expect(held.seen()).toHaveLength(3);
    expect(result.findings).toHaveLength(hostile.length);
    expect(result.findings.every(({ kind }) => kind === 'refused')).toBe(true);
  });

  it('puts a quote of a named id into the filter as part of the id', async () => {
    const held = tenant();

    await pullSaml2ProvidersConfig({
      select: { alpha: ["urn:x' or '1' eq '1"] },
      state: held.state,
    });

    expect(held.seen()).toEqual([
      queryLine('alpha', "urn:x\\' or \\'1\\' eq \\'1"),
    ]);
  });

  it('reads nothing of the root realm of a Cloud deployment, and says of a provider that is named in it that it was not read', async () => {
    for (const realm of [undefined, '/']) {
      const held = tenant();

      const result = await pullSaml2ProvidersConfig({
        realm,
        select: { '/': ['urn:zion:idp'] },
        state: held.state,
      });

      expect(held.seen()).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'root/urn:zion:idp',
          message: NOT_VISITED,
        },
      ]);
    }
  });

  it('is copied once: what the caller changes while the tenant is asked changes nothing', async () => {
    const held = tenant();
    const list = ['urn:zion:idp'];
    const select = { alpha: list, bravo: ['urn:neo:sp'] };
    held.state.setDebugHandler(() => {
      list.push('urn:matrix:sp');
      select.bravo = [];
    });

    await pullSaml2ProvidersConfig({ select, state: held.state });

    expect(held.seen().filter((line) => line.includes('_fields'))).toEqual([
      queryLine('alpha', 'urn:zion:idp'),
      queryLine('bravo', 'urn:neo:sp'),
    ]);
  });

  it('passes the realm and the selection on from the facade, in that order', async () => {
    const held = tenant();

    const result = await facadeOf(
      held
    ).saml2.entityProvider.pullSaml2ProvidersConfig('bravo', {
      alpha: ['urn:zion:idp'],
      bravo: ['urn:neo:sp'],
    });

    expect(paths(result)).toEqual([
      `${FOLDER('bravo', 'hosted')}/urn_neo_sp.json`,
    ]);
  });

  it('gives the same answer for a selection of `undefined` as for no selection', async () => {
    const without = await pullSaml2ProvidersConfig({ state: tenant().state });

    const given = await pullSaml2ProvidersConfig({
      select: undefined,
      state: tenant().state,
    });

    expect(given).toEqual(without);
    expect(without.fileSet.files).toHaveLength(4);
  });
});

describe('the push of named providers', () => {
  it('writes the files of the named providers, reads only the realms that are named, and reports no other file', async () => {
    const held = writeTenant();
    const { reader, asked } = countingReader(FILES);

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      select: { alpha: ['urn:zion:idp'] },
      state: held.state,
    });

    expect(asked.listed).toEqual([
      FOLDER('alpha', 'hosted'),
      FOLDER('alpha', 'remote'),
      // the realm has no folder `remote`: the folder above is looked at for one that is spelled otherwise
      'realms/alpha/realm-config/saml',
    ]);
    expect(summary(outcomes)).toEqual([['alpha/urn:zion:idp', 'written']]);
    expect(held.requests()).toHaveLength(1);
  });

  it('narrows the named realms by the realm that was asked for', async () => {
    const held = writeTenant();

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(FILES),
      realm: 'bravo',
      select: { alpha: ['urn:zion:idp'], bravo: ['urn:neo:sp'] },
      state: held.state,
    });

    expect(summary(outcomes)).toEqual([['bravo/urn:neo:sp', 'written']]);
  });

  it('visits the named realms in the order that was asked for', async () => {
    const outcomesOf = async (realmOrder?: 'realm-name' | 'folder-name') => {
      const held = routedTenant(
        {
          [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
          [CREATE_HOSTED('/')]: { status: 201, data: {} },
        },
        { deployment: 'forgeops' }
      );
      return (
        await pushSaml2ProvidersConfig({
          reader: readerOf({
            'realms/root/realm-config/saml/hosted/a.json': fileOf('urn:root'),
            [`${FOLDER('alpha', 'hosted')}/a.json`]: fileOf('urn:alpha'),
          }),
          select: { '/': ['urn:root'], alpha: ['urn:alpha'] },
          ...(realmOrder ? { realmOrder } : {}),
          state: held.state,
        })
      ).map(({ id }) => id);
    };

    // the root realm comes first by name (`/`), and last by the name of its folder (`root`)
    expect(await outcomesOf()).toEqual(['root/urn:root', 'alpha/urn:alpha']);
    expect(await outcomesOf('folder-name')).toEqual([
      'alpha/urn:alpha',
      'root/urn:root',
    ]);
  });

  it('says of a named provider that no file holds that none does, and writes the others', async () => {
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(FILES),
      select: { alpha: ['urn:zion:idp', 'urn:matrix:sp'], charlie: ['urn:a'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([
      ['alpha/urn:zion:idp', 'written'],
      ['alpha/urn:matrix:sp', 'error'],
      ['charlie/urn:a', 'error'],
    ]);
    expect(everythingOf(outcomes[1].error)).toContain(
      'No file of the realm holds the provider'
    );
  });

  it('leaves a file that cannot be used alone when every named provider was found in another file', async () => {
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        ...FILES,
        [`${FOLDER('alpha', 'hosted')}/broken.json`]: '{',
      }),
      select: { alpha: ['urn:zion:idp'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([
      ['alpha/urn:zion:idp', 'written'],
      [`${FOLDER('alpha', 'hosted')}/broken.json`, 'skipped'],
    ]);
  });

  it('reports a file that cannot be used when a named provider was not found, and not that no file holds it', async () => {
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        ...FILES,
        [`${FOLDER('alpha', 'hosted')}/broken.json`]: '{',
      }),
      select: { alpha: ['urn:zion:idp', 'urn:matrix:sp'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([
      [`${FOLDER('alpha', 'hosted')}/broken.json`, 'error'],
      ['alpha/urn:zion:idp', 'written'],
    ]);
  });

  it('reports the failure of the file of a named provider', async () => {
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'remote')}/a.json`]: JSON.stringify({
          config: { entityId: 'urn:matrix:sp' },
        }),
      }),
      select: { alpha: ['urn:matrix:sp'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([
      [`${FOLDER('alpha', 'remote')}/a.json`, 'error'],
    ]);
  });

  it('writes one of two files of a named provider and fails the later, and leaves the two files of another provider out', async () => {
    const held = writeTenant();

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'hosted')}/a.json`]: fileOf('urn:zion:idp'),
        [`${FOLDER('alpha', 'hosted')}/b.json`]: fileOf('urn:zion:idp'),
        [`${FOLDER('alpha', 'hosted')}/c.json`]: fileOf('urn:oracle:sp'),
        [`${FOLDER('alpha', 'hosted')}/d.json`]: fileOf('urn:oracle:sp'),
      }),
      select: { alpha: ['urn:zion:idp'] },
      state: held.state,
    });

    expect(summary(outcomes)).toEqual([
      [`${FOLDER('alpha', 'hosted')}/b.json`, 'error'],
      ['alpha/urn:zion:idp', 'written'],
    ]);
    expect(held.requests()).toHaveLength(1);
  });

  it.each([
    ['holds no realm', {}],
    ['holds realms with no id', { alpha: [] }],
  ])('that %s lists and reads nothing', async (_what, select) => {
    const { reader, asked } = countingReader(FILES);
    const held = writeTenant();

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      select: select as Record<string, string[]>,
      state: held.state,
    });

    expect(outcomes).toEqual([]);
    expect(asked).toEqual({ listed: [], read: [] });
    expect(held.seen()).toEqual([]);
  });

  it.each([
    [
      'the root realm of a Cloud deployment',
      undefined,
      { '/': ['urn:a'] },
      'root/urn:a',
    ],
    [
      'the root realm of a Cloud deployment that is asked for',
      '/',
      { '/': ['urn:a'] },
      'root/urn:a',
    ],
    [
      'a realm when another one was asked for, which is named by none',
      'alpha',
      { bravo: ['urn:neo:sp'] },
      'bravo/urn:neo:sp',
    ],
    [
      'a realm when the one that was asked for is named with no provider',
      'alpha',
      { alpha: [], bravo: ['urn:neo:sp'] },
      'bravo/urn:neo:sp',
    ],
  ])(
    'says of a provider that is named in %s that it was not pushed, and lists and reads nothing',
    async (_what, realm, select, id) => {
      const { reader, asked } = countingReader(FILES);
      const held = writeTenant();

      const outcomes = await pushSaml2ProvidersConfig({
        reader,
        realm,
        select,
        state: held.state,
      });

      expect(summary(outcomes)).toEqual([[id, 'error']]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'The provider was not pushed'
      );
      expect(asked).toEqual({ listed: [], read: [] });
      expect(held.seen()).toEqual([]);
    }
  );

  it('compares a realm by its folder, and writes a provider once that two spellings of a realm name', async () => {
    for (const [realm, select] of [
      ['/alpha', { alpha: ['urn:zion:idp'] }],
      ['alpha', { '/alpha': ['urn:zion:idp'] }],
      [undefined, { alpha: ['urn:zion:idp'], '/alpha': ['urn:zion:idp'] }],
    ] as const) {
      const held = writeTenant();

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf(FILES),
        realm,
        select: select as unknown as Record<string, string[]>,
        state: held.state,
      });

      expect(summary(outcomes)).toEqual([['alpha/urn:zion:idp', 'written']]);
      expect(held.requests()).toHaveLength(1);
    }
  });

  it('takes the key of the default realm for every realm that is named', async () => {
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(FILES),
      realm: '__default__realm__',
      select: { bravo: ['urn:neo:sp'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([['bravo/urn:neo:sp', 'written']]);
  });

  it('takes the entity id that a placeholder makes for the id of a file', async () => {
    const files = {
      [`${FOLDER('alpha', 'hosted')}/a.json`]: JSON.stringify({
        config: { entityId: '${SP_ENTITY_ID}' },
      }),
    };
    const named = async (entityId: string) => {
      const held = writeTenant();
      held.state.setEnv('SP_ENTITY_ID', 'urn:target:sp');
      return summary(
        await pushSaml2ProvidersConfig({
          reader: readerOf(files),
          select: { alpha: [entityId] },
          state: held.state,
        })
      );
    };

    expect(await named('urn:target:sp')).toEqual([
      ['alpha/urn:target:sp', 'written'],
    ]);
    expect(await named('${SP_ENTITY_ID}')).toEqual([
      ['alpha/${SP_ENTITY_ID}', 'error'],
    ]);
  });

  it('gives an outcome for a named realm that is not a name, and reads nothing of it', async () => {
    const { reader, asked } = countingReader(FILES);

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      select: { '..': ['urn:a'] },
      state: writeTenant().state,
    });

    expect(summary(outcomes)).toEqual([['..', 'error']]);
    expect(asked).toEqual({ listed: [], read: [] });
  });

  it('passes the realm, the selection and the order on from the facade, in that order', async () => {
    const held = writeTenant();

    const outcomes = await facadeOf(
      held
    ).saml2.entityProvider.pushSaml2ProvidersConfig(
      readerOf(FILES),
      'alpha',
      { alpha: ['urn:oracle:sp'], bravo: ['urn:neo:sp'] },
      'folder-name'
    );

    expect(summary(outcomes)).toEqual([['alpha/urn:oracle:sp', 'written']]);
  });
});

describe('a selection that is refused', () => {
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const withGetter = () =>
    Object.defineProperty({}, 'alpha', {
      enumerable: true,
      get: () => {
        throw new Error(CALLER_SECRET);
      },
    });
  const listWithGetter = () => {
    const list = ['urn:zion:idp'];
    Object.defineProperty(list, 0, {
      enumerable: true,
      get: () => CALLER_SECRET,
    });
    return { alpha: list };
  };

  it.each<[string, () => unknown]>([
    ['is null', () => null],
    ['is a text', () => CALLER_SECRET],
    ['is a number', () => 7],
    ['is a list', () => ['urn:zion:idp']],
    ['is a list of lists', () => [['urn:zion:idp']]],
    ['holds a list that is a text', () => ({ alpha: 'urn:zion:idp' })],
    [
      'holds a list that is an object',
      () => ({ alpha: { 0: 'urn:zion:idp' } }),
    ],
    // eslint-disable-next-line no-sparse-arrays
    ['holds a list with a hole', () => ({ alpha: ['a', , 'b'] })],
    ['holds a list with a hole at the start', () => ({ alpha: new Array(3) })],
    ['holds an entry that is no text', () => ({ alpha: ['a', 7] })],
    ['holds a getter', withGetter],
    ['holds a list with a getter', listWithGetter],
    ['is a revoked Proxy', revoked],
    ['holds a revoked Proxy as a list', () => ({ alpha: revoked() })],
    [
      'throws when it is asked for its keys',
      () =>
        new Proxy(
          {},
          {
            ownKeys: () => {
              throw new Error(CALLER_SECRET);
            },
          }
        ),
    ],
  ])(
    'is one refused finding with no request for a pull, and throws before anything is listed for a push, when it %s',
    async (_what, make) => {
      for (const realm of [undefined, 'alpha', '/']) {
        const held = tenant();

        const pulled = await pullSaml2ProvidersConfig({
          realm,
          select: make() as Record<string, string[]>,
          state: held.state,
        });

        expect(held.seen()).toEqual([]);
        expect(pulled.fileSet).toEqual({ files: [], ownedFolders: [] });
        expect(pulled.findings).toEqual([
          {
            kind: 'refused',
            message:
              'the selection is not an object that holds a list of ids for each realm',
          },
        ]);

        const { reader, asked } = countingReader(FILES);
        const failure = await pushSaml2ProvidersConfig({
          reader,
          realm,
          select: make() as Record<string, string[]>,
          state: held.state,
        }).catch((error: Error) => error);

        expect(asked).toEqual({ listed: [], read: [] });
        expect(held.seen()).toEqual([]);
        expect((failure as Error).message).toContain(
          'the selection is not an object'
        );
        expect(everythingOf(failure)).not.toContain(CALLER_SECRET);
      }
    }
  );
});

describe('a name on Object.prototype', () => {
  const polluted = async <T>(
    name: string,
    value: unknown,
    run: () => Promise<T>
  ): Promise<T> => {
    (Object.prototype as unknown as Record<string, unknown>)[name] = value;
    try {
      return await run();
    } finally {
      Reflect.deleteProperty(Object.prototype, name);
    }
  };

  it.each([
    ['select', { alpha: ['urn:zion:idp'] }],
    ['alpha', ['urn:zion:idp']],
  ])(
    'named `%s` selects nothing: every provider of every realm is pulled and pushed',
    async (name, value) => {
      const clean = await pullSaml2ProvidersConfig({ state: tenant().state });
      const cleanPush = await pushSaml2ProvidersConfig({
        reader: readerOf(FILES),
        state: writeTenant().state,
      });

      const result = await polluted(name, value, () =>
        pullSaml2ProvidersConfig({ state: tenant().state })
      );
      const pushed = await polluted(name, value, () =>
        pushSaml2ProvidersConfig({
          reader: readerOf(FILES),
          state: writeTenant().state,
        })
      );

      expect(result).toEqual(clean);
      expect(summary(pushed)).toEqual(summary(cleanPush));
      expect(summary(pushed)).toHaveLength(3);
    }
  );

  it('named `alpha` adds no id to a selection that holds no list for it', async () => {
    const held = tenant();

    await polluted('alpha', ['urn:zion:idp'], () =>
      pullSaml2ProvidersConfig({ select: {}, state: held.state })
    );

    expect(held.seen()).toEqual([]);
  });
});
