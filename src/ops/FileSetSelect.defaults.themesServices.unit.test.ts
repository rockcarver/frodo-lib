/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.themesServices
 *
 * The differential of the selection of one object in a pull and a push of a file set, for the themes and the services: what the
 * four functions do when they are given no selection and no order of the realms. With the arguments left out, and with each
 * given as `undefined`, they send the same requests (in the same order, but for the reads of the services of a realm, which go out
 * together and are put in order here), give the same file set, the same owned folders, the same findings and the same outcomes as
 * they did before they could take a selection, and no finding has a member `name`. Each case is pinned twice: by what it says in
 * words (the requests, and the findings by their type and id) and by a digest of everything that the call gave (every request with its body, every file with
 * its bytes, every finding, every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up themes and services of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import { createHash } from 'node:crypto';
import { REALMS_ROUTE, type RoutedTenant } from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  realmsListedAs,
  SERVICE_DESCENDENTS,
  SERVICE_ENTITIES,
  SERVICE_GET,
  SERVICE_LIST,
  SERVICE_PUT,
  servicesTenant,
  THEME_ENTITIES,
  THEME_READ,
  THEME_WRITE,
  themesTenant,
} from '../test/utils/ThemesServicesKit';
import { type PullResult, type PushOutcome } from './OpsTypes';
import {
  pullServicesConfig,
  pushServicesConfig,
  splitServicesConfig,
} from './ServiceOps';
import {
  pullThemesConfig,
  pushThemesConfig,
  splitThemesConfig,
} from './ThemeOps';

afterEach(restoreAdapter);

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** What a pull gave, and what the tenant saw of it, as plain data. The requests that go out together are put in order. */
const pulled = (tenant: RoutedTenant, result: PullResult) => ({
  requests: [...tenant.requests()].sort((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`)
  ),
  files: result.fileSet.files,
  ownedFolders: result.fileSet.ownedFolders,
  findings: result.findings,
});

/** What a push gave, and what the tenant saw of it, as plain data: the messages and codes of the errors, never their stacks. */
const pushed = (tenant: RoutedTenant, outcomes: PushOutcome[]) => ({
  requests: tenant.requests(),
  outcomes: outcomes.map((outcome) => ({
    ...outcome,
    error: outcome.error
      ? chainOf(outcome.error).map((error) => ({
          message: (error as Error).message,
          code: (error as { code?: unknown }).code,
        }))
      : undefined,
  })),
});

/**
 * The arguments `select` and `realmOrder` given as `undefined`. They are spread from a value that is typed as an object, so that
 * the file compiles (and runs) on code that has no such arguments too.
 */
const PULL_UNDEFINED: object = { select: undefined };
const PUSH_UNDEFINED: object = { select: undefined, realmOrder: undefined };

/** Whether a finding has an own member `name`. */
const hasName = (findings: PullResult['findings']): boolean =>
  findings.some((finding) => Object.hasOwn(finding, 'name'));

type PullCase = {
  title: string;
  tenant: () => RoutedTenant;
  /** The arguments of the pull besides the state. */
  arguments?: { realm?: string };
  /** The requests that the pull sends, in order (those that go out together in the order of their lines). */
  seen: string[];
  /** The type and the id of each finding. */
  findings: [string, string | undefined][];
  digest: string;
};

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  /** How the folder `realms` is listed, when the order of the reader is not the one to test. */
  listed?: string[];
  tenant: () => RoutedTenant;
  arguments?: { realm?: string };
  /** The requests that the push sends, in order. */
  seen: string[];
  /** The ids of the outcomes, in order, and whether each failed. */
  outcomes: [string, boolean][];
  digest: string;
};

// ── The themes ──────────────────────────────────────────────────────────────────────────────────────────────────────

const themeFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitThemesConfig({ themes: THEME_ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

/** A theme as an entry of the answer, with the members that matter. */
const theme = (_id: unknown, name: unknown, more: object = {}) => ({
  ...THEME_ENTITIES.alpha[0],
  _id,
  name,
  ...more,
});

/** The JSON of a theme as a file holds it. */
const themeJson = (members: object) => `${JSON.stringify(members, null, 2)}\n`;

const THEME_PULLS: PullCase[] = [
  {
    title:
      'every realm of the golden themes: the list of realms, then the themes of each realm',
    tenant: () => themesTenant(),
    seen: [REALMS_ROUTE, THEME_READ, THEME_READ],
    findings: [],
    digest: '18f4754d77106e70f9a83888b92a7077a952a10b0d82fa571e5344b93c8efa43',
  },
  {
    title: 'one realm',
    tenant: () => themesTenant(),
    arguments: { realm: 'bravo' },
    seen: [THEME_READ],
    findings: [],
    digest: '1f793d49507befd2dfd36d0bf9d476ee5c01e780a119ec0c055d38106c43e234',
  },
  {
    title: 'the root realm of a Cloud deployment, which has no themes',
    tenant: () => themesTenant(),
    arguments: { realm: '/' },
    seen: [],
    findings: [['notice', 'root']],
    digest: '47fd0d0df2dd280283d707b2bc0bd2448467202d1a34b77b1df5f32bdde0aaa2',
  },
  {
    title: 'a theme configuration that cannot be read, in every realm',
    tenant: () =>
      themesTenant(THEME_ENTITIES, {
        [THEME_READ]: { status: 500, data: { message: 'boom' } },
      }),
    seen: [REALMS_ROUTE, THEME_READ, THEME_READ],
    findings: [
      ['unreadable', 'alpha'],
      ['unreadable', 'bravo'],
    ],
    digest: 'ece15994951a507bc3c3739b3552525fc5e6177361449e481af2511cf779b5a7',
  },
  {
    title: 'a list of realms that cannot be read',
    tenant: () =>
      themesTenant(THEME_ENTITIES, {
        [REALMS_ROUTE]: { status: 500, data: { message: 'boom' } },
      }),
    seen: [REALMS_ROUTE],
    findings: [['unreadable', 'realms']],
    digest: '466459d4e722b0fe1498681ae39754723338a072bb2f2123844e8cd360745719',
  },
  {
    title:
      'themes that cannot be written: a collision, a name that is not a text, a page that is not a text, an entry without an id',
    tenant: () =>
      themesTenant({
        alpha: [
          theme('id-2', 'same'),
          theme('id-1', 'Same'),
          theme('id-3', 7),
          theme('id-4', 'Pages', { journeyHeader: 5 }),
          theme(undefined, 'No id'),
          theme('id-5', 'Fine', { accountFooter: '<p>fine</p>' }),
        ],
      }),
    arguments: { realm: 'alpha' },
    seen: [THEME_READ],
    findings: [
      ['unreadable', undefined],
      ['collision', 'alpha/id-2'],
      ['refused', 'alpha/id-3'],
      ['refused', 'alpha/id-4'],
    ],
    digest: 'c3b59ddfc60f434ab8506c18a0e6b2bd668b2c012b58c30847b116fdf35db8b5',
  },
  {
    title:
      'the root realm of a deployment that is not Cloud, in the order of the realms',
    tenant: () =>
      themesTenant(
        { '/': THEME_ENTITIES.bravo, alpha: THEME_ENTITIES.alpha },
        {},
        { deployment: 'forgeops' }
      ),
    seen: [REALMS_ROUTE, THEME_READ, THEME_READ],
    findings: [],
    digest: 'e8f9fb5ea90fd6fd91fc42135bcbc337bd3b8d1cc9a7a99a57c4173c68624bf9',
  },
];

describe('pullThemesConfig without a selection', () => {
  it.each(THEME_PULLS)(
    'is what it was: $title',
    async ({ tenant, arguments: args = {}, seen, findings, digest }) => {
      const left = tenant();
      const result = await pullThemesConfig({ ...args, state: left.state });
      const given = tenant();
      const withUndefined = await pullThemesConfig({
        ...args,
        ...PULL_UNDEFINED,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.findings.map(({ kind, id }) => [kind, id]).sort()).toEqual(
        [...findings].sort()
      );
      expect(digestOf(pulled(left, result))).toBe(digest);
      // the arguments given as `undefined` are the arguments left out
      expect(given.seen()).toEqual(seen);
      expect(pulled(given, withUndefined)).toEqual(pulled(left, result));
      expect(digestOf(pulled(given, withUndefined))).toBe(digest);
      expect(hasName(result.findings)).toBe(false);
      expect(hasName(withUndefined.findings)).toBe(false);
    }
  );

  it('gives the golden folder for the golden themes, owning the folder of the themes of every realm that was read', async () => {
    const tenant = themesTenant();

    const result = await pullThemesConfig({ state: tenant.state });

    expect(
      goldenDifferences(
        result.fileSet,
        new URL('../test/golden/themes', import.meta.url).pathname
      )
    ).toEqual([]);
  });
});

const ZION = THEME_ENTITIES.alpha[0];
const NEO = THEME_ENTITIES.alpha[1];
/** The themes of the realm alpha in the order of their folders (Neo Dark, Zion Light), which is the order of the outcomes. */
const ALPHA_BY_FOLDER = [NEO, ZION];

/** The files of a folder of a theme that is broken in one way: the folder is named after the way. */
const BROKEN_THEMES: Record<string, string> = {
  ...themeFiles(),
  // a folder without its JSON
  'realms/alpha/themes/Lost/notes.txt': 'no json here\n',
  // a JSON that holds no `_id`
  'realms/alpha/themes/NoId/NoId.json': themeJson({ name: 'No id' }),
  // the `_id` of a theme that an earlier folder holds
  'realms/alpha/themes/Zz Twin/Zz Twin.json': themeJson({
    _id: ZION._id,
    name: 'Zz Twin',
  }),
  // a page that is not there
  'realms/alpha/themes/NoPage/NoPage.json': themeJson({
    _id: 'id-nopage',
    name: 'NoPage',
    journeyHeader: { file: 'journeyHeader.html' },
  }),
};

const THEME_PUSHES: PushCase[] = [
  {
    title:
      'every realm of the golden files: one read and one write for each realm',
    files: themeFiles,
    tenant: () => themesTenant(),
    seen: [THEME_READ, THEME_WRITE, THEME_READ, THEME_WRITE],
    outcomes: [
      ...ALPHA_BY_FOLDER.map((t): [string, boolean] => [
        `alpha/${t._id}`,
        false,
      ]),
      ...THEME_ENTITIES.bravo.map((t): [string, boolean] => [
        `bravo/${t._id}`,
        false,
      ]),
    ],
    digest: 'b59d1dd3adc0c626c9f53216eaf068cfa294193a3c90d1b01346e955445c8dbf',
  },
  {
    title: 'one realm',
    files: themeFiles,
    tenant: () => themesTenant(),
    arguments: { realm: 'bravo' },
    seen: [THEME_READ, THEME_WRITE],
    outcomes: THEME_ENTITIES.bravo.map((t): [string, boolean] => [
      `bravo/${t._id}`,
      false,
    ]),
    digest: '3ace465191aeb2b7deeaa5c9cf4b1978dbb011faab1aa62aff15f140ed85be0d',
  },
  {
    title:
      'folders that cannot be used: no JSON, no id, the id of another folder, a page that is missing',
    files: () => BROKEN_THEMES,
    tenant: () => themesTenant(),
    arguments: { realm: 'alpha' },
    seen: [THEME_READ, THEME_WRITE],
    outcomes: [
      ['realms/alpha/themes/Lost/Lost.json', true],
      [`alpha/${NEO._id}`, false],
      ['realms/alpha/themes/NoId/NoId.json', true],
      ['realms/alpha/themes/NoPage/NoPage.json', true],
      [`alpha/${ZION._id}`, false],
      ['realms/alpha/themes/Zz Twin/Zz Twin.json', true],
    ],
    digest: 'a7e6bbfdbd7b9aac0f10f69361a94b4425d9223f36c5c0bf31d28b23f43812db',
  },
  {
    title: 'a realm that the file set has no folder for',
    files: () => themeFiles(),
    tenant: () => themesTenant(),
    arguments: { realm: 'zion' },
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
  {
    title: 'a realm whose write fails: every theme of the realm has the error',
    files: themeFiles,
    tenant: () =>
      themesTenant(THEME_ENTITIES, {
        [THEME_WRITE]: { status: 500, data: { message: 'boom' } },
      }),
    arguments: { realm: 'alpha' },
    seen: [THEME_READ, THEME_WRITE],
    outcomes: ALPHA_BY_FOLDER.map((t): [string, boolean] => [
      `alpha/${t._id}`,
      true,
    ]),
    digest: '50fe4e7ea4552ae8435c4d18178bcbb0a4f3edc2259346928c742673fd6ea533',
  },
  {
    title:
      'the root realm of a Cloud deployment is not visited, the others are in the order of their names',
    files: () => ({
      ...themeFiles(),
      'realms/root/themes/R/R.json': themeJson({ _id: 'id-r', name: 'R' }),
    }),
    listed: ['root', 'bravo', 'alpha'],
    tenant: () => themesTenant(),
    seen: [THEME_READ, THEME_WRITE, THEME_READ, THEME_WRITE],
    outcomes: [
      ...ALPHA_BY_FOLDER.map((t): [string, boolean] => [
        `alpha/${t._id}`,
        false,
      ]),
      ...THEME_ENTITIES.bravo.map((t): [string, boolean] => [
        `bravo/${t._id}`,
        false,
      ]),
    ],
    digest: 'b59d1dd3adc0c626c9f53216eaf068cfa294193a3c90d1b01346e955445c8dbf',
  },
  {
    title:
      'a deployment that is not Cloud: the realms in the order of their names, the root realm first, however the folders are listed',
    files: () => ({
      ...themeFiles(),
      'realms/root/themes/R/R.json': themeJson({ _id: 'id-r', name: 'R' }),
    }),
    listed: ['bravo', 'root', 'alpha'],
    tenant: () => themesTenant(THEME_ENTITIES, {}, { deployment: 'forgeops' }),
    seen: [
      THEME_READ,
      THEME_WRITE,
      THEME_READ,
      THEME_WRITE,
      THEME_READ,
      THEME_WRITE,
    ],
    outcomes: [
      ['root/id-r', false],
      ...ALPHA_BY_FOLDER.map((t): [string, boolean] => [
        `alpha/${t._id}`,
        false,
      ]),
      ...THEME_ENTITIES.bravo.map((t): [string, boolean] => [
        `bravo/${t._id}`,
        false,
      ]),
    ],
    digest: 'ac644fc75f98b0bab4cc8f25039330755412c792df6b2928b93d2ce2853e42df',
  },
];

describe('pushThemesConfig without a selection', () => {
  it.each(THEME_PUSHES)(
    'is what it was: $title',
    async ({
      files,
      listed,
      tenant,
      arguments: args = {},
      seen,
      outcomes,
      digest,
    }) => {
      const run = async (withUndefined: boolean) => {
        const held = tenant();
        const reader = readerOf(files());
        const result = await pushThemesConfig({
          reader: listed ? realmsListedAs(reader, listed) : reader,
          ...args,
          ...(withUndefined ? PUSH_UNDEFINED : {}),
          state: held.state,
        });
        return { held, result };
      };

      const left = await run(false);
      const given = await run(true);

      expect(left.held.seen()).toEqual(seen);
      expect(
        left.result.map(({ id, error }) => [id, error !== undefined])
      ).toEqual(outcomes);
      expect(digestOf(pushed(left.held, left.result))).toBe(digest);
      // the arguments given as `undefined` are the arguments left out
      expect(given.held.seen()).toEqual(seen);
      expect(digestOf(pushed(given.held, given.result))).toBe(digest);
    }
  );
});

// ── The services ────────────────────────────────────────────────────────────────────────────────────────────────────

const serviceFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitServicesConfig({ services: SERVICE_ENTITIES }).fileSet.files.map(
      (file) => [file.path, file.content]
    )
  );

/** A service as an entry of the answer, with the members that matter. */
const service = (id: unknown, more: object = {}) => ({
  _id: '',
  _rev: '1',
  _type: { _id: id, name: String(id), collection: false },
  ...more,
});

const NOT_AVAILABLE = {
  status: 403,
  data: {
    code: 403,
    message:
      'This operation is not available in PingOne Advanced Identity Cloud.',
  },
};

const GOLDEN_ALPHA = SERVICE_ENTITIES.alpha.map(
  (entity) => entity._type._id as string
);

/** The requests that a pull of the services of the golden realm alpha sends, once the list is read. */
const readsOfAlpha = GOLDEN_ALPHA.flatMap((id) => [
  SERVICE_DESCENDENTS('alpha', id),
  SERVICE_GET('alpha', id),
]);

const SERVICE_PULLS: PullCase[] = [
  {
    title:
      'every realm of the golden services: the list of realms, then the list of each realm and a read of each service',
    tenant: () => servicesTenant(),
    seen: [
      REALMS_ROUTE,
      ...[
        SERVICE_LIST('alpha'),
        ...readsOfAlpha,
        SERVICE_LIST('bravo'),
        SERVICE_DESCENDENTS('bravo', 'session'),
        SERVICE_GET('bravo', 'session'),
      ].sort(),
    ].sort(),
    findings: [['notice', 'alpha/DataStoreService']],
    digest: '7592b2d7c0729a0733ebc7c95a998f2eca9dc98081b2867954b07e94fb190ec0',
  },
  {
    title: 'one realm',
    tenant: () => servicesTenant(),
    arguments: { realm: 'bravo' },
    seen: [
      SERVICE_LIST('bravo'),
      SERVICE_DESCENDENTS('bravo', 'session'),
      SERVICE_GET('bravo', 'session'),
    ].sort(),
    findings: [],
    digest: 'bb704f0667868c7ae4329ebd5f4bd0bfff51cfc5e303cb748373a7020c0156a3',
  },
  {
    title: 'the root realm of a Cloud deployment, which has no services',
    tenant: () => servicesTenant(),
    arguments: { realm: '/' },
    seen: [],
    findings: [['notice', 'root']],
    digest: '47fd0d0df2dd280283d707b2bc0bd2448467202d1a34b77b1df5f32bdde0aaa2',
  },
  {
    title: 'a realm that cannot be read, and one that can',
    tenant: () =>
      servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_LIST('alpha')]: { status: 500, data: { message: 'boom' } },
      }),
    seen: [
      REALMS_ROUTE,
      SERVICE_LIST('alpha'),
      SERVICE_LIST('bravo'),
      SERVICE_DESCENDENTS('bravo', 'session'),
      SERVICE_GET('bravo', 'session'),
    ].sort(),
    findings: [['unreadable', 'alpha']],
    digest: '78c8f134fdfaca68ee32e2c139838057433bab88943f741af5fb6c87d1c0caf9',
  },
  {
    title: 'a list of realms that cannot be read',
    tenant: () =>
      servicesTenant(SERVICE_ENTITIES, {
        [REALMS_ROUTE]: { status: 500, data: { message: 'boom' } },
      }),
    seen: [REALMS_ROUTE],
    findings: [['unreadable', 'realms']],
    digest: '466459d4e722b0fe1498681ae39754723338a072bb2f2123844e8cd360745719',
  },
  {
    title: 'a realm that does not offer services',
    tenant: () =>
      servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_LIST('bravo')]: NOT_AVAILABLE,
      }),
    arguments: { realm: 'bravo' },
    seen: [SERVICE_LIST('bravo')],
    findings: [['notice', 'bravo']],
    digest: '05a4b9cf13aae65f87414f7eaad36af3428d7e3f5ba40ccc74b91c77b88c8786',
  },
  {
    title:
      'a service that cannot be read, and one that the tenant does not offer: the first is a finding, the second is left out',
    tenant: () =>
      servicesTenant(
        { alpha: [service('a'), service('b'), service('c')] },
        {
          [SERVICE_GET('alpha', 'b')]: { status: 500, data: {} },
          [SERVICE_GET('alpha', 'c')]: NOT_AVAILABLE,
        }
      ),
    arguments: { realm: 'alpha' },
    seen: [
      SERVICE_LIST('alpha'),
      SERVICE_DESCENDENTS('alpha', 'a'),
      SERVICE_GET('alpha', 'a'),
      SERVICE_DESCENDENTS('alpha', 'b'),
      SERVICE_GET('alpha', 'b'),
      SERVICE_DESCENDENTS('alpha', 'c'),
      SERVICE_GET('alpha', 'c'),
    ].sort(),
    findings: [['unreadable', 'alpha/b']],
    digest: '6288b16f217a30cbb871690191f19a59d59d526233376b4f93b390ebc9c6f53c',
  },
  {
    title:
      'services that cannot be written: a collision, an id that is not one name, a service that holds no id of its type',
    tenant: () =>
      servicesTenant(
        {
          alpha: [
            service('same'),
            service('Same'),
            service('ok'),
            service('a%2Fb'),
            { _id: '', _rev: '1', _type: { name: 'no id' } },
          ],
        },
        {
          // the list names each service by its type, so the entry without an id is listed by the id that it is read by
          [SERVICE_LIST('alpha')]: {
            data: {
              result: ['same', 'Same', 'ok', 'a%2Fb', 'noid'].map((id) => ({
                _id: id,
              })),
              resultCount: 5,
              pagedResultsCookie: null,
            },
          },
          [SERVICE_GET('alpha', 'noid')]: {
            data: { _id: '', _rev: '1', _type: { name: 'no id' } },
          },
          [SERVICE_DESCENDENTS('alpha', 'noid')]: { data: { result: [] } },
        }
      ),
    arguments: { realm: 'alpha' },
    seen: [
      SERVICE_LIST('alpha'),
      ...['same', 'Same', 'ok', 'noid'].flatMap((id) => [
        SERVICE_DESCENDENTS('alpha', id),
        SERVICE_GET('alpha', id),
      ]),
    ].sort(),
    findings: [
      ['unreadable', 'alpha/a%2Fb'],
      ['unreadable', undefined],
      ['collision', 'alpha/same'],
    ],
    digest: '4e93184d0fcf76dfcb193820437f4a23871767a1dcc0c539f282f9846cdda067',
  },
];

describe('pullServicesConfig without a selection', () => {
  it.each(SERVICE_PULLS)(
    'is what it was: $title',
    async ({ tenant, arguments: args = {}, seen, findings, digest }) => {
      const left = tenant();
      const result = await pullServicesConfig({ ...args, state: left.state });
      const given = tenant();
      const withUndefined = await pullServicesConfig({
        ...args,
        ...PULL_UNDEFINED,
        state: given.state,
      });

      expect([...left.seen()].sort()).toEqual(seen);
      expect(result.findings.map(({ kind, id }) => [kind, id]).sort()).toEqual(
        [...findings].sort()
      );
      expect(digestOf(pulled(left, result))).toBe(digest);
      // the arguments given as `undefined` are the arguments left out
      expect([...given.seen()].sort()).toEqual(seen);
      expect(pulled(given, withUndefined)).toEqual(pulled(left, result));
      expect(digestOf(pulled(given, withUndefined))).toBe(digest);
      expect(hasName(result.findings)).toBe(false);
      expect(hasName(withUndefined.findings)).toBe(false);
    }
  );

  it('gives the golden folder for the golden services', async () => {
    const tenant = servicesTenant();

    const result = await pullServicesConfig({ state: tenant.state });

    expect(
      goldenDifferences(
        result.fileSet,
        new URL('../test/golden/services', import.meta.url).pathname
      )
    ).toEqual([]);
  });
});

const serviceFile = (members: object) =>
  `${JSON.stringify(members, null, 2)}\n`;

/** Files of the services of one realm, broken in one way each. */
const BROKEN_SERVICES: Record<string, string> = {
  'realms/alpha/services/a-ok.json': serviceFile(service('a-ok')),
  // a service that holds no id of its type
  'realms/alpha/services/b-noid.json': serviceFile({ _id: '', _rev: '1' }),
  // an id that another file holds
  'realms/alpha/services/c-twin.json': serviceFile(service('a-ok')),
  // an id that is not one name
  'realms/alpha/services/d-bad.json': serviceFile(service('a%2Fb')),
  // a member that the folder of the service is for
  'realms/alpha/services/e-members.json': serviceFile(
    service('e-members', { nextDescendents: [{ _id: 'x' }] })
  ),
  // a folder of descendents without the file of its service
  'realms/alpha/services/f-orphan/x.json': serviceFile({
    _id: 'x',
    _type: { _id: 'xType', name: 'x', collection: true },
  }),
};

/** The outcomes of the golden files of a realm, in the order of the file names. */
const GOLDEN_OUTCOMES = (realm: string): [string, boolean][] =>
  (realm === 'alpha'
    ? ['SocialIdentityProviders', 'baseurl', 'policyconfiguration', 'session']
    : ['session']
  ).map((id): [string, boolean] => [`${realm}/${id}`, false]);

/** The requests of the push of every service of the golden realm: in the order of the file names, a service and then each of its descendents. */
const WRITES_OF_ALPHA = [
  SERVICE_PUT('alpha', 'SocialIdentityProviders'),
  SERVICE_PUT('alpha', 'SocialIdentityProviders/githubConfig/github'),
  SERVICE_PUT('alpha', 'SocialIdentityProviders/googleConfig/google'),
  SERVICE_PUT('alpha', 'baseurl'),
  SERVICE_PUT('alpha', 'policyconfiguration'),
  SERVICE_PUT('alpha', 'session'),
];

const SERVICE_PUSHES: PushCase[] = [
  {
    title:
      'every realm of the golden files: a write for each service, and one for each descendent',
    files: serviceFiles,
    tenant: () => servicesTenant(),
    seen: [...WRITES_OF_ALPHA, SERVICE_PUT('bravo', 'session')],
    outcomes: [...GOLDEN_OUTCOMES('alpha'), ...GOLDEN_OUTCOMES('bravo')],
    digest: '8881fc81f791c19fb83d0959056660ff7df50cb531091152aae88a588ef94d89',
  },
  {
    title: 'one realm',
    files: serviceFiles,
    tenant: () => servicesTenant(),
    arguments: { realm: 'bravo' },
    seen: [SERVICE_PUT('bravo', 'session')],
    outcomes: GOLDEN_OUTCOMES('bravo'),
    digest: 'c2cffd674634d3beac73cb70e95294b52ed258569d8c7c11e6c87f82be21336c',
  },
  {
    title:
      'files that cannot be used: no id of the type, an id that another file holds, an id that is not one name, a member of the descendents, a folder of descendents without its service',
    files: () => BROKEN_SERVICES,
    tenant: () => servicesTenant(),
    arguments: { realm: 'alpha' },
    seen: [SERVICE_PUT('alpha', 'a-ok')],
    outcomes: [
      ['alpha/a-ok', false],
      ['realms/alpha/services/b-noid.json', true],
      ['realms/alpha/services/c-twin.json', true],
      ['realms/alpha/services/d-bad.json', true],
      ['realms/alpha/services/e-members.json', true],
      ['realms/alpha/services/f-orphan', true],
    ],
    digest: 'dc8adf44c8bcd55e3b6efeac5b8fb1c8bd92fc95b741f526d0ebe6c3d93abc21',
  },
  {
    title: 'a realm that the file set has no folder for',
    files: serviceFiles,
    tenant: () => servicesTenant(),
    arguments: { realm: 'zion' },
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
  {
    title:
      'a write that fails: the error of that service, the others are written',
    files: serviceFiles,
    tenant: () =>
      servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_PUT('bravo', 'session')]: {
          status: 500,
          data: { message: 'boom' },
        },
      }),
    arguments: { realm: 'bravo' },
    seen: [SERVICE_PUT('bravo', 'session')],
    outcomes: [['bravo/session', true]],
    digest: '516bff0505f2e550771295e33261b1eb62c3aa00fb554870225a03e2b053a958',
  },
  {
    title:
      'the root realm of a Cloud deployment is not visited, the others are in the order of their names',
    files: () => ({
      ...serviceFiles(),
      'realms/root/services/r.json': serviceFile(service('r')),
    }),
    listed: ['root', 'bravo', 'alpha'],
    tenant: () => servicesTenant(),
    seen: [...WRITES_OF_ALPHA, SERVICE_PUT('bravo', 'session')],
    outcomes: [...GOLDEN_OUTCOMES('alpha'), ...GOLDEN_OUTCOMES('bravo')],
    digest: '8881fc81f791c19fb83d0959056660ff7df50cb531091152aae88a588ef94d89',
  },
  {
    title:
      'a deployment that is not Cloud: the realms in the order of their names, the root realm first, however the folders are listed',
    files: () => ({
      ...serviceFiles(),
      'realms/root/services/r.json': serviceFile(service('r')),
    }),
    listed: ['bravo', 'root', 'alpha'],
    tenant: () =>
      servicesTenant(SERVICE_ENTITIES, {}, { deployment: 'forgeops' }),
    seen: [
      SERVICE_PUT('/', 'r'),
      ...WRITES_OF_ALPHA,
      SERVICE_PUT('bravo', 'session'),
    ],
    outcomes: [
      ['root/r', false],
      ...GOLDEN_OUTCOMES('alpha'),
      ...GOLDEN_OUTCOMES('bravo'),
    ],
    digest: 'e6311391c1a2fd576b286df2ad4eba7678b3f7e6d71dc2d2fffdc30023b9c9a1',
  },
];

describe('pushServicesConfig without a selection', () => {
  it.each(SERVICE_PUSHES)(
    'is what it was: $title',
    async ({
      files,
      listed,
      tenant,
      arguments: args = {},
      seen,
      outcomes,
      digest,
    }) => {
      const run = async (withUndefined: boolean) => {
        const held = tenant();
        const reader = readerOf(files());
        const result = await pushServicesConfig({
          reader: listed ? realmsListedAs(reader, listed) : reader,
          ...args,
          ...(withUndefined ? PUSH_UNDEFINED : {}),
          state: held.state,
        });
        return { held, result };
      };

      const left = await run(false);
      const given = await run(true);

      expect(left.held.seen()).toEqual(seen);
      expect(
        left.result.map(({ id, error }) => [id, error !== undefined])
      ).toEqual(outcomes);
      expect(digestOf(pushed(left.held, left.result))).toBe(digest);
      // the arguments given as `undefined` are the arguments left out
      expect(given.held.seen()).toEqual(seen);
      expect(digestOf(pushed(given.held, given.result))).toBe(digest);
    }
  );
});
