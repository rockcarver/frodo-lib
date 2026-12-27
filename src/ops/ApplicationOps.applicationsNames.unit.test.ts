/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ApplicationOps.applicationsNames
 *
 * The names that a pull of the applications gives: the variables that stand for the secrets of a client (one for each realm
 * and name, whatever else is pulled), and the files of the scripts and circles of trust that applications share (named over
 * every object of the realm, as their own pulls name them). Also a record that is not plain data, which reads nothing.
 *
 * Hermetic: made-up applications of the sample data, a tenant that is an axios adapter; no tenant, no recording.
 */
import {
  listAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  APPLICATION,
  APPLICATIONS,
  CIRCLES,
  CLIENT,
  readRoutes,
  sampleInput,
  SCRIPT,
  SCRIPTS,
} from '../test/utils/ApplicationFileSetKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  pullApplicationsConfig,
  splitApplicationsConfig,
  type ApplicationContents,
} from './ApplicationOps';
import { applicationVariableName } from './internal/OAuth2ClientFile';
import { type ObjectSelector, type PullResult } from './OpsTypes';

afterEach(restoreAdapter);

const ALPHA = 'realms/alpha/applications';

const failures = (result: PullResult) =>
  result.findings.filter(({ kind }) => kind !== 'notice');

const paths = (result: PullResult) =>
  result.fileSet.files.map(({ path }) => path);

const confidential = (id: string, type: unknown = 'Confidential') => ({
  _id: id,
  coreOAuth2ClientConfig: { clientType: type },
});

const application = (
  name: string,
  id: string = `id-${name}`,
  client: Record<string, unknown> = confidential(`client-of-${id}`)
): ApplicationContents => ({
  record: { _id: id, name, ssoEntities: { oidcId: client._id } },
  client,
});

const split = (
  contents: ApplicationContents[],
  options: Record<string, unknown> = {}
) => splitApplicationsConfig({ applications: { alpha: contents }, ...options });

/** The variable of the secret of each client that a split wrote, by the folder of its application. */
const variablesOf = (result: PullResult): Record<string, string> =>
  Object.fromEntries(
    result.fileSet.files
      .filter(({ path }) => path.endsWith('/oauth2-client.json'))
      .map(({ path, content }) => [
        path.split('/').at(-2),
        JSON.parse(content).userpassword,
      ])
  );

describe('the variable of a secret of an application', () => {
  it.each([
    ['alpha', 'Zion-HR', 'APP_ALPHA_ZION_HR_CLIENT_SECRET'],
    ['alpha', 'Zion HR', 'APP_ALPHA_ZION_HR_CLIENT_SECRET_2D8B7551'],
    ['alpha', 'Zion.HR', 'APP_ALPHA_ZION_HR_CLIENT_SECRET_D8D889FE'],
    ['alpha', 'eu hr', 'APP_ALPHA_EU_HR_CLIENT_SECRET_E28AE882'],
    ['alpha', '日本', 'APP_ALPHA_CLIENT_SECRET_83CC5281'],
    ['alpha', '中国', 'APP_ALPHA_CLIENT_SECRET_5A192F79'],
    ['alpha', 'zion--hr', 'APP_ALPHA_ZION__HR_CLIENT_SECRET'],
    ['root', 'zion', 'APP_ROOT_ZION_CLIENT_SECRET'],
  ])('of the realm %s and the name %j is %s', (realm, name, variable) => {
    expect(applicationVariableName(realm, name, 'CLIENT_SECRET')).toBe(
      variable
    );
  });

  // every pair of a realm and a name that these words make, and names that imitate the form with a checksum
  const realms = [
    'alpha',
    'alpha_eu',
    'alpha-eu',
    'alphaeu',
    'alpha/eu',
    'eu',
    'a',
    'root',
  ];
  const words = ['a', 'A', 'b', '-', '_', ' ', '.', '1', 'é', '日', 'eu', 'hr'];
  const names = [
    ...words,
    ...words.flatMap((one) => words.map((two) => one + two)),
    ...words.flatMap((one) =>
      words.flatMap((two) => words.map((three) => one + two + three))
    ),
    'zion-hr-client-secret-2d8b7551',
    'ZION_HR_CLIENT_SECRET_2D8B7551',
    'x'.repeat(200),
    `${'x'.repeat(200)}y`,
    `${'x'.repeat(60)} ${'y'.repeat(60)}`,
    `${'x'.repeat(60)} ${'y'.repeat(61)}`,
  ];

  it.each(['CLIENT_SECRET', 'JWKSET'] as const)(
    'is never the variable of two realms and names, but for names that differ in case only: %s',
    (suffix) => {
      const owners = new Map<string, [string, string]>();
      const shared: string[] = [];
      let pairs = 0;
      for (const realm of realms) {
        for (const name of new Set(names)) {
          pairs += 1;
          const variable = applicationVariableName(realm, name, suffix);
          expect(variable).toMatch(/^APP_[A-Z0-9_]+$/);
          expect(variable.length).toBeLessThanOrEqual(100);
          const [otherRealm, otherName] = owners.get(variable) ?? [realm, name];
          owners.set(variable, [otherRealm, otherName]);
          if (
            otherRealm !== realm ||
            otherName.toLowerCase() !== name.toLowerCase()
          ) {
            shared.push(`${otherRealm}/${otherName} and ${realm}/${name}`);
          }
        }
      }
      expect(pairs).toBeGreaterThan(14000);
      expect(shared).toEqual([]);
    }
  );

  it('keeps its checksum when it is cut to the longest length', () => {
    for (const name of ['x'.repeat(200), `${'x'.repeat(100)} zion`]) {
      const variable = applicationVariableName('alpha', name, 'CLIENT_SECRET');

      expect(variable).toHaveLength(100);
      expect(variable).toMatch(/^APP_ALPHA_X+_CLIENT_SECRET_[0-9A-F]{8}$/);
    }
    // a readable variable that just fits stays readable, and one character more gets a checksum
    const fits = 'x'.repeat(100 - 'APP_ALPHA__CLIENT_SECRET'.length);
    expect(applicationVariableName('alpha', fits, 'CLIENT_SECRET')).toBe(
      `APP_ALPHA_${fits.toUpperCase()}_CLIENT_SECRET`
    );
    expect(
      applicationVariableName('alpha', `${fits}x`, 'CLIENT_SECRET')
    ).toMatch(/_CLIENT_SECRET_[0-9A-F]{8}$/);
  });

  const trio = ['Zion-HR', 'Zion HR', 'Zion.HR'];

  it('does not depend on the other applications of a split', () => {
    const all = split(trio.map((name) => application(name)));

    expect(Object.values(variablesOf(all))).toHaveLength(3);
    expect(new Set(Object.values(variablesOf(all))).size).toBe(3);
    for (const name of trio) {
      const alone = split([application(name)]);
      const [folder] = Object.keys(variablesOf(alone));
      expect(variablesOf(alone)[folder]).toBe(variablesOf(all)[folder]);
    }
    expect(
      all.findings.filter(({ message }) => /another/.test(message))
    ).toEqual([]);
  });

  it('is told by a notice when a checksum makes two names meet after all', () => {
    const result = split([application('Zion HR'), application('Zion.HR')], {
      checksum: () => '00000000',
    });

    expect(
      result.findings
        .filter(({ message }) => message.includes('another application'))
        .map(({ kind, id }) => [kind, id])
    ).toEqual([['notice', 'alpha/Zion.HR']]);
  });

  it('is written for a client whose type is in lower case', () => {
    const result = split([
      application('Zion', 'one', confidential('zion', 'confidential')),
    ]);

    expect(variablesOf(result)).toEqual({
      Zion: '${APP_ALPHA_ZION_CLIENT_SECRET}',
    });
  });
});

describe('two applications of a realm whose names differ only in case', () => {
  const twinsOf = (one: string, two: string) => [
    application(one, 'one'),
    application(two, 'two'),
  ];

  it.each([
    ['Zion', 'zion'],
    ['Zion HR', 'zion hr'],
    [`${'x'.repeat(300)}a`, `${'x'.repeat(300)}A`],
  ])('get no variable, and are told: %j', (one, two) => {
    const result = split(twinsOf(one, two));

    expect(variablesOf(result)).toEqual({});
    expect(
      failures(result)
        .map(({ id }) => id)
        .sort()
    ).toEqual([`alpha/${one}`, `alpha/${two}`].sort());
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('are told of by their client ids too: two that differ only in case get no variable for the secret', () => {
    const result = split([
      application('Zion', 'one', confidential('portal')),
      application('Matrix', 'two', confidential('Portal')),
      application('Trinity', 'three', confidential('trinity')),
    ]);

    expect(variablesOf(result)).toEqual({
      Trinity: '${APP_ALPHA_TRINITY_CLIENT_SECRET}',
    });
    expect(
      failures(result)
        .map(({ id }) => id)
        .sort()
    ).toEqual(['alpha/Matrix', 'alpha/Zion']);
    expect(failures(result).map(({ message }) => message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('this client id but for its case'),
      ])
    );
  });

  it('are written when neither needs a variable', () => {
    const result = split([
      application('Zion', 'one', confidential('zion-one', 'Public')),
      application('Matrix', 'two'),
      application('matrix', 'three', confidential('matrix', 'Public')),
    ]);

    expect(paths(result)).toContain(`${ALPHA}/Zion/oauth2-client.json`);
    // one of the two needs a variable, so that one is not written, and its twin is
    expect(paths(result)).not.toContain(`${ALPHA}/Matrix/oauth2-client.json`);
    expect(failures(result).some(({ id }) => id === 'alpha/Matrix')).toBe(true);
  });

  it.each([{ id: 'one' }, { id: 'two' }, { name: 'zion' }])(
    'get none in a pull of one of them either: %j',
    async (select) => {
      const records = [
        { _id: 'one', name: 'Zion', ssoEntities: { oidcId: 'first' } },
        { _id: 'two', name: 'zion', ssoEntities: { oidcId: 'second' } },
      ];
      const tenant = routedTenant({
        ...readRoutes(),
        [APPLICATIONS('alpha')]: listAnswer(...records),
        ...Object.fromEntries(
          records.map((record) => [
            APPLICATION('alpha', record._id),
            { data: record },
          ])
        ),
        [CLIENT('alpha', 'first')]: { data: confidential('first') },
        [CLIENT('alpha', 'second')]: { data: confidential('second') },
      });

      const result = await pullApplicationsConfig({
        realm: 'alpha',
        select: select as ObjectSelector,
        state: tenant.state,
      });

      expect(variablesOf(result)).toEqual({});
      expect(failures(result).length).toBeGreaterThan(0);
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );
});

describe('the scripts and circles of trust that applications share', () => {
  const [oidc, sso] = sampleInput().applications.alpha as any[];
  const [sampleScript] = sampleInput().scripts.alpha;
  const [sampleCircle] = sampleInput().circlesOfTrust.alpha;
  const script = (_id: string, name: string) => ({
    ...sampleScript,
    _id,
    name,
  });
  const first = script('a1', 'Zion Scope Check');
  const second = script('a2', 'zion scope check');
  const circle = (_id: string) => ({ ...sampleCircle, _id });
  const contentFiles = (result: PullResult) =>
    paths(result).filter((path) => path.includes('/scripts-content/'));

  it.each([
    ['the later one is used', second, []],
    [
      'the first one is used',
      first,
      [
        'realms/alpha/scripts/scripts-content/OAUTH2_VALIDATE_SCOPE/Zion Scope Check.js',
      ],
    ],
  ])(
    'are named over all of them, so that no file is written over another: %s',
    (_what, used, written) => {
      const result = split([oidc], {
        scripts: { alpha: [used] },
        allScripts: { alpha: [first, second] },
      });

      expect(contentFiles(result)).toEqual(written);
      expect(failures(result)).toMatchObject([
        { kind: 'collision', id: 'alpha/a2', firstId: 'alpha/a1' },
      ]);
    }
  );

  it('say nothing about objects that no application uses', () => {
    const result = split([oidc], {
      scripts: { alpha: [sampleScript] },
      allScripts: {
        alpha: [sampleScript, script('b1', 'x y'), script('b2', 'X Y')],
      },
    });

    expect(failures(result)).toEqual([]);
    expect(contentFiles(result)).toHaveLength(1);
  });

  it('name the circles of trust over all of them too', () => {
    const [one, two] = [circle('Zion-Circle'), circle('zion-circle')];

    const result = split([sso], {
      circlesOfTrust: { alpha: [two] },
      allCirclesOfTrust: { alpha: [one, two] },
    });

    expect(paths(result).filter((path) => path.includes('/COT/'))).toEqual([]);
    expect(failures(result)).toMatchObject([
      {
        kind: 'collision',
        id: 'alpha/zion-circle',
        firstId: 'alpha/Zion-Circle',
      },
    ]);
  });

  it.each([undefined, { name: 'Zion Portal' }])(
    'are read as one list of the realm, and a pull reports the clash with %j',
    async (select) => {
      const used = sampleScript;
      const clash = script('a0', 'zion scope check');
      const tenant = routedTenant({
        ...readRoutes(),
        [SCRIPTS('alpha')]: listAnswer(clash, used),
      });

      const result = await pullApplicationsConfig({
        realm: 'alpha',
        select: select as ObjectSelector | undefined,
        state: tenant.state,
      });

      expect(contentFiles(result)).toEqual([]);
      expect(failures(result)).toMatchObject([
        { kind: 'collision', id: `alpha/${used._id}`, firstId: 'alpha/a0' },
      ]);
      expect(
        tenant.seen().filter((line) => line === SCRIPTS('alpha'))
      ).toHaveLength(1);
    }
  );

  it('tell of a script that the list of the realm does not hold', async () => {
    const tenant = routedTenant({
      ...readRoutes(),
      [SCRIPTS('alpha')]: listAnswer(),
      [CIRCLES('alpha')]: listAnswer(),
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion Portal' },
      state: tenant.state,
    });

    expect(failures(result)).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Zion Portal',
        name: 'Zion Portal',
        message: `the script '${sampleScript._id}' does not exist`,
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });
});

describe('an application record that is not plain data', () => {
  const deep = () => {
    let value: unknown = 'x';
    for (let level = 0; level < 70; level += 1) value = { value };
    return value;
  };
  const [oidc] = sampleInput().applications.alpha as any[];
  const tooDeep = { ...oidc.record, uiConfig: deep() };

  it('is told with its name, and has no files', () => {
    const result = split([{ record: tooDeep }]);

    expect(result.fileSet.files).toEqual([]);
    expect(failures(result)).toEqual([
      {
        kind: 'refused',
        id: 'alpha/Zion Portal',
        message: 'the record of the application is not plain data',
      },
    ]);
  });

  const objectRequests = (seen: string[]) =>
    seen.filter(
      (line) => line.includes('/agents/') || line.includes('/scripts')
    );

  it.each([
    ['the list', { [APPLICATIONS('alpha')]: listAnswer(tooDeep) }],
    [
      'the read of it',
      {
        [APPLICATIONS('alpha')]: listAnswer(oidc.record),
        [APPLICATION('alpha', oidc.record._id)]: { data: tooDeep },
      },
    ],
  ])(
    'reads none of its objects, as %s answers it',
    async (_what, routes: Record<string, Route>) => {
      const tenant = routedTenant({
        ...readRoutes(),
        ...routes,
        [SCRIPT('alpha', sampleInput().scripts.alpha[0]._id)]: {
          data: sampleInput().scripts.alpha[0],
        },
      });

      const result = await pullApplicationsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(objectRequests(tenant.seen())).toEqual([]);
      expect(failures(result)).toMatchObject([
        { kind: 'refused', id: 'alpha/Zion Portal' },
      ]);
      expect(
        paths(result).filter((path) => path.includes('/scripts/'))
      ).toEqual([]);
    }
  );
});
