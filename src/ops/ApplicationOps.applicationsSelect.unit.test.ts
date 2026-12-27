/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ApplicationOps.applicationsSelect
 *
 * The pull of one application (`pullApplicationsConfig(realm?, select?)`): the list of the applications is read as for all of
 * them, only the selected one is read further, its folder and variables are decided as in a pull of all of them, the set owns
 * the folder of that application only, and a selection that is refused sends no request.
 *
 * Hermetic: made-up applications of the sample data, a tenant that is an axios adapter; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  listAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  APPLICATION,
  APPLICATIONS,
  APPLICATIONS_GOLDEN,
  CLIENT,
  readRoutes,
  sampleInput,
} from '../test/utils/ApplicationFileSetKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  pullApplicationsConfig,
  splitApplicationsConfig,
} from './ApplicationOps';
import { applicationVariableName } from './internal/OAuth2ClientFile';
import { type ObjectSelector, type PullResult } from './OpsTypes';

const ALPHA = 'realms/alpha/applications';
const PORTAL = '11111111-1111-4111-8111-111111111111';

afterEach(restoreAdapter);
afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).select;
});

const failures = (result: PullResult) =>
  result.findings.filter(({ kind }) => kind !== 'notice');

const tenantWith = (more: Record<string, Route | undefined> = {}) =>
  routedTenant({ ...readRoutes(), ...more });

const paths = (result: PullResult) =>
  result.fileSet.files.map(({ path }) => path);

const lines = (seen: string[]) => seen.map((line) => line.replace(/\?.*/, ''));

const listRead = (seen: string[], realm: string) =>
  seen.filter((line) => line.startsWith(APPLICATIONS(realm).slice(0, -1)));

describe('a pull of one application by its id', () => {
  it('reads the list and only the selected application, and gives its files with the files that it shares', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { id: PORTAL },
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toHaveLength(1);
    expect(
      lines(tenant.seen()).filter((line) =>
        line.startsWith('GET /openidm/managed/alpha_application/')
      )
    ).toEqual([`GET /openidm/managed/alpha_application/${PORTAL}`]);
    expect(failures(result)).toEqual([]);
    expect(paths(result)).toEqual([
      `${ALPHA}/Zion Portal/application.json`,
      `${ALPHA}/Zion Portal/oauth2-client.json`,
      'realms/alpha/scripts/scripts-config/a1000000-0000-4000-8000-000000000001.json',
      'realms/alpha/scripts/scripts-content/OAUTH2_VALIDATE_SCOPE/Zion Scope Check.js',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion Portal`]);
    for (const { path, content } of result.fileSet.files) {
      expect(content).toBe(
        readFileSync(join(APPLICATIONS_GOLDEN, 'files', path), 'utf8')
      );
    }
  });

  it('tells of each realm that has no application with the id', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      select: { id: 'missing' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/missing',
        message: 'the realm has no object with this id',
      },
      {
        kind: 'unreadable',
        id: 'bravo/missing',
        message: 'the realm has no object with this id',
      },
    ]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('tells of an application that cannot be read, and does not own its folder', async () => {
    const tenant = tenantWith({
      [APPLICATION('alpha', PORTAL)]: { status: 500 },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { id: PORTAL },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Zion Portal',
        name: 'Zion Portal',
        message: 'it could not be read from the tenant (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('sends no request for an id that is not one name', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      select: { id: '../x' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toMatchObject([{ kind: 'refused' }]);
  });
});

describe('a pull of one application by its name', () => {
  it('reads the list and what the named application is made of', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toHaveLength(1);
    expect(failures(result)).toEqual([]);
    expect(paths(result).map((path) => path.split('/')[3])).toEqual(
      Array(6).fill('Zion HR')
    );
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion HR`]);
  });

  it('takes only an application whose name is the name, character for character', async () => {
    const [, , hr] = sampleInput().applications.alpha as any[];
    const tenant = tenantWith({
      [APPLICATIONS('alpha')]: listAnswer({ ...hr.record, name: 'zion hr' }),
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'Zion HR',
        message: 'the realm has no object with this name (in the realm alpha)',
      },
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('tells of a name that more than one application has', async () => {
    const [, , hr] = sampleInput().applications.alpha as any[];
    const tenant = tenantWith({
      [APPLICATIONS('alpha')]: listAnswer(hr.record, {
        ...hr.record,
        _id: 'second',
      }),
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'Zion HR',
        message:
          'more than one application of the realm has this name (in the realm alpha)',
      },
    ]);
  });
});

describe('a selection among applications whose folders are one', () => {
  const record = (_id: string, name: string) => ({ _id, name });
  const twins = [
    record('one', 'HR/ Payroll'),
    record('two', 'HR: Payroll'),
    record('three', 'Zion'),
  ];
  const tenantOfTwins = () =>
    routedTenant({
      ...readRoutes(),
      [APPLICATIONS('alpha')]: listAnswer(...twins),
      ...Object.fromEntries(
        twins.map((twin) => [APPLICATION('alpha', twin._id), { data: twin }])
      ),
    });
  const pull = (select?: ObjectSelector) =>
    pullApplicationsConfig({
      realm: 'alpha',
      select,
      state: tenantOfTwins().state,
    });

  it.each([{ id: 'two' }, { name: 'HR: Payroll' }])(
    'writes nothing into the folder of another, as the pull of all of them: %j',
    async (select) => {
      const all = await pull();

      const result = await pull(select);

      const collision = all.findings.filter(({ kind }) => kind === 'collision');
      expect(collision).toHaveLength(1);
      expect(result.findings).toEqual([
        { ...collision[0], name: 'HR: Payroll' },
      ]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    }
  );

  it('writes the first of them and does not own the folder, as the pull of all of them', async () => {
    const result = await pull({ id: 'one' });

    expect(paths(result)).toEqual([`${ALPHA}/HR_ Payroll/application.json`]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('owns the folder of an application that shares it with no other', async () => {
    const result = await pull({ id: 'three' });

    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion`]);
  });

  it('reads nothing of the applications that were not selected', async () => {
    const tenant = tenantOfTwins();

    await pullApplicationsConfig({
      realm: 'alpha',
      select: { id: 'three' },
      state: tenant.state,
    });

    expect(lines(tenant.seen())).toEqual([
      'GET /openidm/managed/alpha_application',
      'GET /openidm/managed/alpha_application/three',
    ]);
  });
});

describe('the findings of a selection', () => {
  it('say the name of the application that they are about, and a full pull says none', async () => {
    const tenant = tenantWith({
      [CLIENT('alpha', 'zion-portal')]: { status: 500 },
    });

    const selected = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion Portal' },
      state: tenant.state,
    });
    const all = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(selected.findings.length).toBeGreaterThan(0);
    expect(selected.findings.map(({ name }) => name)).toEqual(
      selected.findings.map(() => 'Zion Portal')
    );
    expect(all.findings.some((finding) => 'name' in finding)).toBe(false);
  });
});

describe('a selection that the pull does not take', () => {
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const withGetter = () =>
    Object.defineProperty({} as Record<string, unknown>, 'id', {
      enumerable: true,
      get: () => 'x',
    });

  it.each([
    ['holds nothing', {}],
    ['holds an id and a name', { id: 'a', name: 'b' }],
    ['holds prefixes', { prefixes: ['a'] }],
    ['holds another member', { ids: ['a'] }],
    ['holds an empty id', { id: '' }],
    ['is a text', 'Zion'],
    ['is a revoked proxy', revoked()],
    ['has a getter', withGetter()],
  ])('is refused without a request: it %s', async (_what, select) => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      select: select as ObjectSelector,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toMatchObject([{ kind: 'refused' }]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('is not taken from the prototype chain of the options', async () => {
    (Object.prototype as Record<string, unknown>).select = { name: 'nothing' };
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toHaveLength(1);
    expect(paths(result)).toContain(`${ALPHA}/Zion HR/application.json`);
  });
});

describe('a variable that the clients of two applications share', () => {
  // two client ids whose checksums meet: found by a search over ids of the same words
  const [ONE, OTHER] = ['Zion ~++@HR', 'Zion,,(+!HR'];
  const VARIABLE = 'APP_ALPHA_ZION_HR_CLIENT_SECRET_95238026';

  const application = (name: string, id: string) => ({
    record: { _id: `record-${id}`, name, ssoEntities: { oidcId: id } },
    client: {
      _id: id,
      coreOAuth2ClientConfig: { clientType: 'Confidential' },
    },
  });

  const sharedNotices = (result: PullResult) =>
    result.findings.filter(({ message }) =>
      message.includes('is also the variable of another application')
    );

  it('is what the two client ids give', () => {
    expect(
      [ONE, OTHER].map((id) =>
        applicationVariableName('alpha', id, 'CLIENT_SECRET')
      )
    ).toEqual([VARIABLE, VARIABLE]);
  });

  it.each([
    [ONE, OTHER],
    [OTHER, ONE],
  ])(
    'is said of the application of the client %j although the one of %j was not read',
    (selected, other) => {
      const result = splitApplicationsConfig({
        applications: {
          alpha: [
            application('selected', selected),
            { record: application('other', other).record, notSelected: true },
          ],
        },
        partial: true,
      });

      expect(sharedNotices(result)).toMatchObject([
        { kind: 'notice', id: 'alpha/selected', name: 'selected' },
      ]);
    }
  );

  it.each([
    ['both of them are read', false],
    ['one of them was not read', true],
  ])(
    'is not said of two applications of one client, whose secret is one, when %s',
    (_what, notSelected) => {
      const result = splitApplicationsConfig({
        applications: {
          alpha: [
            application('selected', ONE),
            { ...application('other', ONE), notSelected },
          ],
        },
        partial: notSelected,
      });

      expect(
        result.fileSet.files.map(({ content }) => String(content)).join('')
      ).toContain(`"userpassword": "\${${VARIABLE}}"`);
      expect(sharedNotices(result)).toEqual([]);
    }
  );

  it('is said when the one that was not read is of a realm that comes later', () => {
    // the client ids of two realms whose checksums meet, found by a search too
    const [first, second] = [
      ['alpha_eu', 'HR.=,_~'],
      ['alpha', 'EU@!@_~HR'],
    ];
    expect(
      applicationVariableName(first[0], first[1], 'CLIENT_SECRET')
    ).toEqual(applicationVariableName(second[0], second[1], 'CLIENT_SECRET'));
    const result = splitApplicationsConfig({
      applications: {
        [first[0]]: [application('selected', first[1])],
        [second[0]]: [
          {
            record: application('other', second[1]).record,
            notSelected: true,
          },
        ],
      },
      partial: true,
    });

    expect(sharedNotices(result)).toMatchObject([
      { kind: 'notice', id: `${first[0]}/selected` },
    ]);
  });

  it.each(['JWKSET', 'JWKSET_2'])(
    'counts the %s of the one that was not read',
    (suffix) => {
      // every id ends with one checksum here, so that the key set variables of two client ids meet
      const checksum = () => 'aaaaaaaa';
      const jwkSet = JSON.stringify({ keys: [{ kty: 'oct', k: 'c2FtcGxl' }] });
      const mine = application('selected', ONE);
      const result = splitApplicationsConfig({
        applications: {
          alpha: [
            {
              ...mine,
              client: {
                ...mine.client,
                coreOAuth2ClientConfig: { clientType: 'Public' },
                signEncOAuth2ClientConfig: { jwkSet },
                ...(suffix === 'JWKSET_2' ? { jwkSet } : {}),
              },
            },
            {
              record: application('other', OTHER).record,
              notSelected: true,
            },
          ],
        },
        partial: true,
        checksum,
      });

      expect(
        sharedNotices(result).map(({ message }) => message.split(' ')[2])
      ).toContain(
        suffix === 'JWKSET'
          ? 'APP_ALPHA_ZION_HR_JWKSET_AAAAAAAA'
          : 'APP_ALPHA_ZION_HR_JWKSET_AAAAAAAA_2'
      );
    }
  );

  it('is not said of an application that was not read and has no OAuth2 client', () => {
    const result = splitApplicationsConfig({
      applications: {
        alpha: [
          application(ONE, 'selected'),
          { record: { _id: 'other', name: OTHER }, notSelected: true },
        ],
      },
      partial: true,
    });

    expect(sharedNotices(result)).toEqual([]);
  });
});
