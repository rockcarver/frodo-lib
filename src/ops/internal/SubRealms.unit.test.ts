/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/SubRealms
 *
 * Sub-realms in the file-set pulls and pushes. The tenant lists a sub-realm by its name and the path of its parent; the
 * library addresses it as `parent/child` (`listedRealm`), and a file set holds it in `realms/parent/child`
 * (`realmsOfTree`). A pull and a push of every realm visit it. The themes of a realm are under the name of the realm in the
 * theme document of the tenant, which another realm can have, so the themes of a sub-realm are never pulled, written or
 * deleted. The password policy and the organization privileges of a sub-realm are refused too.
 *
 * Hermetic: a made-up tenant that is an axios adapter, readers over memory; no tenant, no recording.
 */
import {
  amRealm,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import {
  countingReader,
  newState,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { pullAuthenticationSettingsConfig } from '../AuthenticationSettingsOps';
import { ConfigTypeRegistry } from '../ConfigTypeRegistry';
import { type FrodoError } from '../FrodoError';
import {
  pullOrgPrivilegesConfig,
  pullPasswordPolicyConfig,
  pushPasswordPolicyConfig,
} from '../IdmConfigOps';
import {
  createTheme,
  deleteTheme,
  deleteThemeByName,
  deleteThemes,
  importThemes,
  pullThemesConfig,
  pushThemesConfig,
  readTheme,
  updateTheme,
  updateThemeByName,
  updateThemes,
} from '../ThemeOps';
import { listedRealm, realmsOfTree } from './FileSetEngine';

afterEach(restoreAdapter);

/** The realms of a deployment that has a sub-realm, as the tenant lists them. */
const REALMS = {
  data: {
    result: [
      { _id: 'r', name: '/', parentPath: null },
      { _id: 'p', name: 'parent', parentPath: '/' },
      { _id: 'c', name: 'child', parentPath: '/parent' },
    ],
  },
};

const tenantOf = (routes: Parameters<typeof routedTenant>[0]): RoutedTenant => {
  return routedTenant(
    { [REALMS_ROUTE]: REALMS, ...routes },
    { deployment: 'forgeops' }
  );
};

const file = (members: Record<string, unknown>) =>
  `${JSON.stringify(members)}\n`;

describe('listedRealm', () => {
  it.each([
    [{ name: '/', parentPath: null }, '/'],
    [{ name: 'parent', parentPath: '/' }, 'parent'],
    [{ name: 'alpha' }, 'alpha'],
    [{ name: 'child', parentPath: '/parent' }, 'parent/child'],
    [{ name: 'deep', parentPath: '/parent/child' }, 'parent/child/deep'],
    [{ parentPath: '/parent' }, undefined],
    [Object.create({ name: 'inherited', parentPath: '/' }), undefined],
  ])('%j is the realm %j', (listed, expected) => {
    expect(listedRealm(listed)).toBe(expected);
  });
});

describe('the folders of sub-realms', () => {
  it('lists a folder below a realm that holds a folder of a type, and no other folder', async () => {
    const reader = readerOf({
      'realms/root/themes/a/a.json': '{}',
      'realms/alpha/journeys/scripts/scripts.json': '{}',
      'realms/parent/themes/b/b.json': '{}',
      'realms/parent/child/scripts/s.json': '{}',
      'realms/parent/child/grandchild/journeys/j/j.json': '{}',
      'realms/parent/between/inner/services/s.json': '{}',
      'realms/parent/notes/readme.txt': '',
    });

    expect(await realmsOfTree(reader)).toEqual([
      '/',
      'alpha',
      'parent',
      'parent/between/inner',
      'parent/child',
      'parent/child/grandchild',
    ]);
  });
});

describe('the walk for sub-realms', () => {
  /** A reader that lists these folders, as a reader that lists a link to a folder as a folder does. */
  const listing = (folders: Record<string, string[]>): FileSetReader => ({
    readFile: async () => undefined,
    listDirectory: async (path) =>
      folders[path]?.map((name) => ({ name, isDirectory: true })),
  });

  it('takes a folder that lists what the folder around it lists for a link to it, and no realm', async () => {
    const alpha = ['journeys', 'mirror'];

    expect(
      await realmsOfTree(
        listing({
          realms: ['alpha'],
          'realms/alpha': alpha,
          'realms/alpha/mirror': alpha,
          'realms/alpha/mirror/mirror': alpha,
        })
      )
    ).toEqual(['alpha']);
  });

  it('does not go into a name a second time on the way down', async () => {
    const realms = ['alpha'];

    expect(
      await realmsOfTree(
        listing({
          realms,
          'realms/alpha': ['journeys', 'up'],
          'realms/alpha/up': realms,
          'realms/alpha/up/alpha': ['journeys', 'up'],
        })
      )
    ).toEqual(['alpha']);
  });

  it('finds none below the folder of the root realm', async () => {
    const reader = readerOf({
      'realms/root/themes/a/a.json': '{}',
      'realms/root/copy/themes/a/a.json': '{}',
    });

    expect(await realmsOfTree(reader)).toEqual(['/']);
  });
});

describe('a Cloud deployment, which has no sub-realms', () => {
  it('does not look for them in the folders of a file set', async () => {
    const reader = readerOf({
      'realms/alpha/themes/a/a.json': '{}',
      'realms/alpha/child/scripts/s.json': '{}',
    });

    expect(await realmsOfTree(reader, 'realm-name', newState())).toEqual([
      'alpha',
    ]);
  });
});

describe('a push of each type', () => {
  const FILES = Object.fromEntries(
    [
      'applications',
      'authorization',
      'journeys',
      'password-policy',
      'realm-config',
      'scripts',
      'secret-mappings',
      'services',
      'themes',
    ].map((folder) => [`realms/alpha/child/${folder}/a/a.json`, '{}'])
  );
  const listedBy = async (
    type: (typeof ConfigTypeRegistry)[number],
    deployment: string
  ): Promise<string[]> => {
    const tenant = routedTenant(
      { [REALMS_ROUTE]: realmsAnswer('alpha') },
      { deployment }
    );
    const { reader, asked } = countingReader(FILES);
    await type.push({ reader, state: tenant.state }).catch(() => undefined);
    return asked.listed;
  };
  /**
   * The types that have their files in a folder for each realm and can be pushed. The organization privileges have one folder
   * of files for all realms.
   */
  const types = ConfigTypeRegistry.filter(
    (type) =>
      type.scope === 'realm' && type.push && type.key !== 'org-privileges'
  ).map((type) => [type.key, type] as const);

  it('covers the types that are pushed realm by realm', () => {
    expect(types.length).toBeGreaterThan(10);
  });

  it.each(types)(
    'of %s looks in no folder of a realm for a sub-realm on a Cloud deployment, and does on ForgeOps',
    async (_key, type) => {
      expect(await listedBy(type, 'cloud')).not.toContain('realms/alpha/child');
      expect(await listedBy(type, 'forgeops')).toContain('realms/alpha/child');
    }
  );
});

describe('a pull of every realm', () => {
  it('asks a sub-realm below its parent and writes it in the folder of its path', async () => {
    const tenant = tenantOf({
      'GET /am/json/realms/root*': { data: { _id: '', core: {} } },
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toContain(
      `GET ${amRealm('parent/realms/child')}/realm-config/authentication`
    );
    expect(tenant.seen()).not.toContain(
      `GET ${amRealm('child')}/realm-config/authentication`
    );
    expect(result.fileSet.files.map((f) => f.path)).toContain(
      'realms/parent/child/realm-config/authentication.json'
    );
  });
});

/** A deployment with a realm `x` and a sub-realm `alpha/x`: two realms with one name. */
const NAMESAKES = {
  data: {
    result: [
      { _id: 'x', name: 'x', parentPath: '/' },
      { _id: 'a', name: 'alpha', parentPath: '/' },
      { _id: 'ax', name: 'x', parentPath: '/alpha' },
    ],
  },
};
const ENTITY = '/openidm/config/ui/themerealm';
const theme = (id: string, name: string) => ({ _id: id, name });
/** A tenant that holds themes under the keys `alpha` and `x`. */
const themesTenant = (deployment = 'forgeops'): RoutedTenant =>
  routedTenant(
    {
      [REALMS_ROUTE]: NAMESAKES,
      [`GET ${ENTITY}`]: () => ({
        data: {
          _id: 'ui/themerealm',
          realm: {
            alpha: [theme('a1', 'Alpha')],
            x: [theme('x1', 'Ex')],
          },
        },
      }),
      [`PUT ${ENTITY}`]: ({ body }) => ({ data: body as never }),
    },
    { deployment }
  );
const writes = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(
      ({ body }) =>
        (body as { realm: Record<string, { name: string }[]> }).realm
    );
const NO_THEMES = 'themes of a sub-realm are not supported';
/** What an error says with everything that caused it, or `done` for no error. */
const words = (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'done',
    (error: FrodoError) => error.getCombinedMessage?.() ?? String(error)
  );

describe('the themes of a sub-realm', () => {
  const WHY = expect.stringContaining(NO_THEMES);

  it('are a notice in a pull of every realm, and the namesake realm alone has a folder of them', async () => {
    const tenant = themesTenant();

    const result = await pullThemesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      { kind: 'notice', id: 'alpha/x', message: WHY },
    ]);
    expect(result.fileSet.files.map((f) => f.path).sort()).toEqual([
      'realms/alpha/themes/Alpha/Alpha.json',
      'realms/x/themes/Ex/Ex.json',
    ]);
    expect(result.fileSet.ownedFolders).not.toContain('realms/alpha/x/themes');
    expect(tenant.seen().filter((line) => line.includes(ENTITY))).toHaveLength(
      2
    );
  });

  it.each([undefined, { id: 'x1' }, { name: 'Ex' }])(
    'are refused when the sub-realm is pulled (selection %j), with no request',
    async (select) => {
      const tenant = themesTenant();

      const result = await pullThemesConfig({
        realm: 'alpha/x',
        select,
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        { kind: 'refused', id: 'alpha/x', message: WHY },
      ]);
      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(tenant.seen()).toEqual([]);
    }
  );

  const tree = () =>
    readerOf({
      'realms/x/themes/Ex/Ex.json': file(theme('x1', 'Ex')),
      'realms/alpha/x/themes/Ex/Ex.json': file(theme('x1', 'Edited')),
    });

  it('are an error in a push of every realm that holds their folder, so an edit there is not lost without a word', async () => {
    const tenant = themesTenant();

    const outcomes = await pushThemesConfig({
      reader: tree(),
      state: tenant.state,
    });

    expect(
      outcomes.filter((o) => o.error).map((o) => [o.id, o.error.message])
    ).toEqual([['alpha/x', WHY]]);
    expect(writes(tenant).map((realm) => realm.x)).toEqual([
      [theme('x1', 'Ex')],
    ]);
  });

  it('are nothing in a push of every realm that holds no folder of them', async () => {
    const tenant = themesTenant();

    const outcomes = await pushThemesConfig({
      reader: readerOf({
        'realms/x/themes/Ex/Ex.json': file(theme('x1', 'Ex')),
        'realms/alpha/x/scripts/s.json': '{}',
      }),
      state: tenant.state,
    });

    expect(outcomes.filter((o) => o.error)).toEqual([]);
  });

  // a Cloud deployment has no sub-realm, so a realm written as a path is none that it has: a write under its last name would
  // change the themes of another realm
  const DEPLOYMENTS = ['forgeops', 'cloud'];

  it.each(DEPLOYMENTS)(
    'are refused on %s when the push is asked for the sub-realm, with a folder of them or without, and with no request',
    async (deployment) => {
      for (const reader of [tree(), readerOf({})]) {
        const tenant = themesTenant(deployment);

        const outcomes = await pushThemesConfig({
          reader,
          realm: '/alpha/x',
          state: tenant.state,
        });

        expect(outcomes.map((o) => o.error?.message)).toEqual([WHY]);
        expect(tenant.seen()).toEqual([]);
      }
    }
  );

  const data = () => theme('n1', 'New') as never;
  it.each([
    [
      'createTheme',
      (realm: string, state: RoutedTenant['state']) =>
        createTheme({ themeId: 'n1', themeData: data(), realm, state }),
    ],
    [
      'updateTheme',
      (realm: string, state: RoutedTenant['state']) =>
        updateTheme({ themeId: 'x1', themeData: data(), realm, state }),
    ],
    [
      'updateThemeByName',
      (realm: string, state: RoutedTenant['state']) =>
        updateThemeByName({
          themeName: 'Ex',
          themeData: data(),
          realm,
          state,
        }),
    ],
    [
      'updateThemes',
      (realm: string, state: RoutedTenant['state']) =>
        updateThemes({ themeMap: { n1: data() }, realm, state }),
    ],
    [
      'importThemes',
      (realm: string, state: RoutedTenant['state']) =>
        importThemes({ importData: { theme: { n1: data() } }, realm, state }),
    ],
    [
      'deleteTheme',
      (realm: string, state: RoutedTenant['state']) =>
        deleteTheme({ themeId: 'x1', realm, state }),
    ],
    [
      'deleteThemeByName',
      (realm: string, state: RoutedTenant['state']) =>
        deleteThemeByName({ themeName: 'Ex', realm, state }),
    ],
    [
      'deleteThemes',
      (realm: string, state: RoutedTenant['state']) =>
        deleteThemes({ realm, state }),
    ],
  ])(
    'are refused by %s on every deployment, for the realm that is given and for the realm of the state, with no request',
    async (_name, call) => {
      for (const deployment of DEPLOYMENTS) {
        const given = themesTenant(deployment);
        given.state.setRealm('alpha');
        expect(await words(call('alpha/x', given.state))).toContain(NO_THEMES);
        expect(given.seen()).toEqual([]);

        const current = themesTenant(deployment);
        current.state.setRealm('/alpha/x');
        expect(await words(call(undefined, current.state))).toContain(
          NO_THEMES
        );
        expect(current.seen()).toEqual([]);
      }
    }
  );

  it('that are none are imported as nothing, with no request', async () => {
    const tenant = themesTenant();

    await expect(
      importThemes({
        importData: { theme: {} },
        realm: 'alpha/x',
        state: tenant.state,
      })
    ).resolves.toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('are read from the key of the name, as the list and the export of a realm always read them', async () => {
    const tenant = themesTenant();

    await expect(
      readTheme({ themeId: 'x1', realm: 'alpha/x', state: tenant.state })
    ).resolves.toEqual(theme('x1', 'Ex'));
  });
});

describe('the key of a realm that is written with slashes', () => {
  const data = () => theme('a1', 'Changed') as never;
  it.each([
    [
      'updateTheme',
      (state: RoutedTenant['state']) =>
        updateTheme({
          themeId: 'a1',
          themeData: data(),
          realm: '/alpha',
          state,
        }),
      ['a1:Changed'],
    ],
    [
      'updateThemeByName',
      (state: RoutedTenant['state']) =>
        updateThemeByName({
          themeName: 'Alpha',
          themeData: theme('a2', 'Other') as never,
          realm: 'alpha/',
          state,
        }),
      ['a2:Alpha'],
    ],
    [
      'updateThemes',
      (state: RoutedTenant['state']) =>
        updateThemes({ themeMap: { a1: data() }, realm: '/alpha/', state }),
      ['a1:Changed'],
    ],
    [
      'deleteTheme',
      (state: RoutedTenant['state']) =>
        deleteTheme({ themeId: 'a1', realm: '/alpha', state }),
      [],
    ],
    [
      'deleteThemeByName',
      (state: RoutedTenant['state']) =>
        deleteThemeByName({ themeName: 'Alpha', realm: '/alpha', state }),
      [],
    ],
    [
      'deleteThemes',
      (state: RoutedTenant['state']) =>
        deleteThemes({ realm: '/alpha', state }),
      [],
    ],
  ])(
    'is the name of the realm in %s, on a Cloud deployment too',
    async (_name, call, held) => {
      for (const deployment of ['forgeops', 'cloud']) {
        const tenant = themesTenant(deployment);

        await words(call(tenant.state));

        expect(Object.keys(writes(tenant)[0])).toEqual(['alpha', 'x']);
        expect(
          writes(tenant)[0].alpha.map((t) => `${t['_id']}:${t.name}`)
        ).toEqual(held);
      }
    }
  );

  it.each(['/alpha', 'alpha/', '/alpha/'])(
    'is the name of the realm in a push of the themes: %j',
    async (realm) => {
      const tenant = themesTenant();

      await pushThemesConfig({
        reader: readerOf({
          'realms/alpha/themes/New/New.json': file(theme('n1', 'New')),
        }),
        realm,
        state: tenant.state,
      });

      expect(Object.keys(writes(tenant)[0])).toEqual(['alpha', 'x']);
    }
  );
});

describe('a sub-realm with the name of a folder of a type', () => {
  /** The sub-realms `parent/themes`, `parent/Journeys` and `parent/scripts/inner`. */
  const tenant = () =>
    routedTenant(
      {
        [REALMS_ROUTE]: {
          data: {
            result: [
              { _id: 'p', name: 'parent', parentPath: '/' },
              { _id: 't', name: 'themes', parentPath: '/parent' },
              { _id: 'j', name: 'Journeys', parentPath: '/parent' },
              { _id: 'i', name: 'inner', parentPath: '/parent/scripts' },
            ],
          },
        },
        'GET /am/json/realms/root*': { data: { _id: '', core: {} } },
      },
      { deployment: 'forgeops' }
    );
  const WHY = expect.stringContaining(
    'it has no folder of its own: a request is never sent for it'
  );

  it('is refused by a pull, which writes nothing into the folders of its parent', async () => {
    const forgeops = tenant();

    const result = await pullAuthenticationSettingsConfig({
      state: forgeops.state,
    });

    expect(result.findings).toEqual(
      ['parent/themes', 'parent/Journeys', 'parent/scripts/inner'].map(
        (id) => ({
          kind: 'refused',
          id,
          message: WHY,
        })
      )
    );
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/parent/realm-config/authentication.json',
    ]);
    expect(
      forgeops.seen().filter((line) => /themes|Journeys|inner/.test(line))
    ).toEqual([]);
  });

  it('is an error of a push that is asked for it, and nothing is sent', async () => {
    const forgeops = themesTenant();

    const outcomes = await pushThemesConfig({
      reader: readerOf({
        'realms/parent/themes/themes/A/A.json': file(theme('n1', 'A')),
      }),
      realm: 'parent/themes',
      state: forgeops.state,
    });

    expect(outcomes.map((o) => o.error?.message)).toEqual([
      expect.stringContaining('it has no folder of its own'),
    ]);
    expect(forgeops.seen()).toEqual([]);
  });

  it('leaves a realm that is directly below the root realm alone, whatever its name', async () => {
    const forgeops = themesTenant();

    const outcomes = await pushThemesConfig({
      reader: readerOf({
        'realms/themes/themes/A/A.json': file(theme('n1', 'A')),
      }),
      state: forgeops.state,
    });

    expect(outcomes.map((o) => o.error)).toEqual([undefined]);
    expect(Object.keys(writes(forgeops)[0])).toContain('themes');
  });
});

describe('the password policy of a sub-realm', () => {
  const policy = (realm: string) => ({ _id: `fieldPolicy/${realm}_user` });
  const policyTenant = () =>
    tenantOf({
      'GET /openidm/config/fieldPolicy/user': {
        data: { _id: 'fieldPolicy/user' },
      },
      'GET /openidm/config/fieldPolicy/parent_user': { data: policy('parent') },
      'PUT /openidm/config/fieldPolicy/parent_user': { data: policy('parent') },
    });
  const WHY = expect.stringContaining(
    'password policies of a sub-realm are not supported'
  );
  const PARENT =
    'realms/parent/password-policy/parent_user-password-policy.json';

  it('is a notice in a pull of every realm, with no request for it', async () => {
    const tenant = policyTenant();

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      { kind: 'notice', id: 'parent/child', message: WHY },
    ]);
    expect(tenant.seen().filter((line) => line.includes('child'))).toEqual([]);
  });

  it('is refused when the sub-realm is asked for, with no request at all', async () => {
    const tenant = policyTenant();

    const result = await pullPasswordPolicyConfig({
      realm: 'parent/child',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      { kind: 'refused', id: 'parent/child', message: WHY },
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('is the error of a push that holds its folder, and the other realms are pushed', async () => {
    const tenant = policyTenant();

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        [PARENT]: file(policy('parent')),
        'realms/parent/child/password-policy/any.json': file({}),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      'PUT /openidm/config/fieldPolicy/parent_user',
    ]);
    expect(outcomes.filter((o) => o.error).map((o) => o.error.message)).toEqual(
      [WHY]
    );
  });

  it('is the error of a push when the folder of a sub-realm cannot be listed', async () => {
    const tenant = policyTenant();
    const inner = readerOf({
      [PARENT]: file(policy('parent')),
      'realms/parent/child/scripts/s.json': '{}',
    });

    const outcomes = await pushPasswordPolicyConfig({
      reader: {
        readFile: inner.readFile,
        listDirectory: async (path) => {
          if (path === 'realms/parent/child/password-policy') {
            throw new Error('a link that leads out of the folder');
          }
          return inner.listDirectory(path);
        },
      },
      state: tenant.state,
    });

    expect(outcomes.filter((o) => o.error).map((o) => o.error.message)).toEqual(
      [WHY]
    );
  });

  it('is nothing in a push of every realm that holds no folder of it', async () => {
    const tenant = policyTenant();

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        [PARENT]: file(policy('parent')),
        'realms/parent/child/scripts/s.json': '{}',
      }),
      state: tenant.state,
    });

    expect(outcomes.filter((o) => o.error)).toEqual([]);
  });

  it('is refused when the push is asked for the sub-realm', async () => {
    const tenant = policyTenant();

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({}),
      realm: 'parent/child',
      state: tenant.state,
    });

    expect(outcomes.map((o) => o.error?.message)).toEqual([WHY]);
    expect(tenant.seen()).toEqual([]);
  });
});

describe('the organization privileges of a sub-realm', () => {
  const entity = (id: string) => ({ data: { _id: id } });
  const privilegesTenant = () =>
    tenantOf({
      'GET /openidm/config/privilegeAssignments': entity(
        'privilegeAssignments'
      ),
      'GET /openidm/config/privileges': entity('privileges'),
      'GET /openidm/config/parentOrgPrivileges': entity('parentOrgPrivileges'),
    });
  const WHY = expect.stringContaining(
    'organization privileges of a sub-realm are not supported'
  );

  it('are a notice in a pull of every realm, with no request for them', async () => {
    const tenant = privilegesTenant();

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      { kind: 'notice', id: 'parent/child', message: WHY },
    ]);
    expect(tenant.seen().filter((line) => line.includes('child'))).toEqual([]);
  });

  it('are refused when the sub-realm is asked for', async () => {
    const tenant = privilegesTenant();

    const result = await pullOrgPrivilegesConfig({
      realm: 'parent/child',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      { kind: 'refused', id: 'parent/child', message: WHY },
    ]);
    expect(tenant.seen()).toEqual(['GET /openidm/config/privilegeAssignments']);
  });
});
