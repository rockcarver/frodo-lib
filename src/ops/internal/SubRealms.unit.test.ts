/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/SubRealms
 *
 * Sub-realms in the file-set pulls and pushes. The tenant lists a sub-realm by its name and the path of its parent; the
 * library addresses it as `parent/child` (`listedRealm`), and a file set holds it in `realms/parent/child`
 * (`realmsOfTree`). A pull and a push of every realm visit it. The themes of a realm are under the name of the realm in the
 * theme document of the tenant, and the password policy and the organization privileges of a sub-realm are refused.
 *
 * Hermetic: a made-up tenant that is an axios adapter, readers over memory; no tenant, no recording.
 */
import {
  amRealm,
  REALMS_ROUTE,
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import {
  newState,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { pullAuthenticationSettingsConfig } from '../AuthenticationSettingsOps';
import {
  pullOrgPrivilegesConfig,
  pullPasswordPolicyConfig,
  pushPasswordPolicyConfig,
} from '../IdmConfigOps';
import { pullThemesConfig, pushThemesConfig, readTheme } from '../ThemeOps';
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

describe('the themes of a sub-realm', () => {
  const ENTITY = '/openidm/config/ui/themerealm';
  const theme = (id: string, name: string) => ({ _id: id, name });
  const themesTenant = () =>
    tenantOf({
      [`GET ${ENTITY}`]: () => ({
        data: {
          _id: 'ui/themerealm',
          realm: {
            '/': [],
            parent: [theme('p1', 'Parent')],
            child: [theme('c1', 'Child')],
          },
        },
      }),
      [`PUT ${ENTITY}`]: ({ body }) => ({ data: body as never }),
    });
  const written = (tenant: RoutedTenant) =>
    (
      tenant.requests().filter(({ method }) => method === 'PUT')[0].body as {
        realm: Record<string, { name: string }[]>;
      }
    ).realm;

  it('are pulled from the key of its name into the folder of its path', async () => {
    const tenant = themesTenant();

    const result = await pullThemesConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual(
      expect.arrayContaining([
        'realms/parent/themes/Parent/Parent.json',
        'realms/parent/child/themes/Child/Child.json',
      ])
    );
  });

  it('are pushed under the key of its name', async () => {
    const tenant = themesTenant();

    await pushThemesConfig({
      reader: readerOf({
        'realms/parent/child/themes/New/New.json': file(theme('n1', 'New')),
      }),
      state: tenant.state,
    });

    expect(written(tenant).child.map(({ name }) => name)).toEqual([
      'Child',
      'New',
    ]);
    expect(Object.keys(written(tenant))).toEqual(['/', 'parent', 'child']);
  });

  it.each(['/alpha', 'alpha/', '/parent/alpha'])(
    'never make a key of the slashes of a realm: %j is the key alpha',
    async (realm) => {
      const tenant = themesTenant();

      await pushThemesConfig({
        reader: readerOf({
          [`realms/${realm.split('/').filter(Boolean).join('/')}/themes/New/New.json`]:
            file(theme('n1', 'New')),
        }),
        realm,
        state: tenant.state,
      });

      expect(Object.keys(written(tenant))).toEqual([
        '/',
        'parent',
        'child',
        'alpha',
      ]);
    }
  );

  it('are read by id from the same key as they are listed from', async () => {
    const tenant = themesTenant();

    await expect(
      readTheme({ themeId: 'c1', realm: 'parent/child', state: tenant.state })
    ).resolves.toEqual(theme('c1', 'Child'));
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
