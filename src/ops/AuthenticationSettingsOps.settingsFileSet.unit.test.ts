/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AuthenticationSettingsOps.settingsFileSet
 *
 * The authentication settings of the realms as a file set (`pullAuthenticationSettingsConfig`,
 * `pushAuthenticationSettingsConfig`, `splitAuthenticationSettingsConfig` and `mergeAuthenticationSettingsConfig` in
 * `src/ops/AuthenticationSettingsOps.ts`): the settings that the command line calls `authn`, one file for each realm,
 * `realms/<realm folder>/realm-config/authentication.json`. What is about this type: the requests that the command line made
 * for these settings before the move (the list of realms, then the settings of each realm, then one `PUT` for each file), the
 * file that it wrote, a realm that does not offer the settings (the answer that the operation is not available in PingOne
 * Advanced Identity Cloud: a notice, and not a failure), a realm that cannot be read (a finding that names it, the others are
 * pulled), the rule about the shared secrets (a pull never writes one in the clear and a push never takes one in the clear,
 * as secrets are never exported in the clear), `_rev` left out of what is pushed, and the texts that hold `${`. The rules about the
 * realms that every type with one object in a realm shares are proved with a toy in
 * `src/ops/internal/RealmSingletonEngine.unit.test.ts`.
 *
 * Hermetic: the settings are the answers of the recording of the command line (with the host of a demo replaced), a tenant
 * that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import Constants from '../shared/Constants';
import {
  amRealm,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  everythingOf,
  newState,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import {
  authenticationSettingsConfigType,
  mergeAuthenticationSettingsConfig,
  pullAuthenticationSettingsConfig,
  pushAuthenticationSettingsConfig,
  splitAuthenticationSettingsConfig,
} from './AuthenticationSettingsOps';
import { FrodoError } from './FrodoError';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'authn'
);
/** What the tenant answered for the realms `alpha` and `bravo` in the recording of the command line. */
const ENTITIES: Record<string, Record<string, unknown>> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const GET = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/authentication`;
const PUT = (realm: string) =>
  `PUT ${amRealm(realm)}/realm-config/authentication`;
const pathOf = (realmFolder: string) =>
  `realms/${realmFolder}/realm-config/authentication.json`;
const ALPHA = pathOf('alpha');
const BRAVO = pathOf('bravo');
const ROOT = pathOf('root');
const NOT_AVAILABLE = {
  status: 403,
  data: {
    message:
      'This operation is not available in PingOne Advanced Identity Cloud.',
  },
};

/** The routes of a tenant that holds the golden settings, with the realms `/`, `alpha` and `bravo`. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [GET('alpha')]: { data: ENTITIES.alpha },
  [GET('bravo')]: { data: ENTITIES.bravo },
});

/** The files of a pull, as a reader has them. */
const filesOf = (
  result: Awaited<ReturnType<typeof pullAuthenticationSettingsConfig>>
): Record<string, string> =>
  Object.fromEntries(result.fileSet.files.map((f) => [f.path, f.content]));

/** A sample value that stands for a secret in the clear: it must never show in a message, a finding, an outcome or an error. */
const CLEAR = 'sample-clear-secret-5d1e9b';

/** The places that the rule about the shared secrets looks at, and how to put a value in each. */
const PLACES: {
  name: string;
  put: (settings: Record<string, unknown>, value: unknown) => unknown;
}[] = [
  {
    name: 'security.sharedSecret',
    put: (settings, value) => ({
      ...settings,
      security: {
        ...(settings.security as Record<string, unknown>),
        sharedSecret: value,
      },
    }),
  },
  {
    name: 'defaults.security.sharedSecret',
    put: (settings, value) => ({
      ...settings,
      defaults: { security: { sharedSecret: value } },
    }),
  },
];

/** What holds no secret in the clear: a pull writes it as it is, and a push sends it as it is. */
const ACCEPTED: [string, unknown][] = [
  ['null', null],
  ['a reference', '&{am.authentication.shared.secret}'],
  [
    'a reference in a $string, as the tenant answers it',
    { $string: '&{am.authentication.shared.secret}' },
  ],
  ['a short reference', '&{x}'],
  [
    'a reference of letters, digits, dots, hyphens and underscores',
    '&{A-b.9_c}',
  ],
  ['a $string with a short reference', { $string: '&{x}' }],
  ['an empty text', ''],
  ['true', true],
  ['false', false],
  ['a list that holds a reference', ['&{am.shared.secret}']],
  ['an empty object', {}],
  ['a $string that is null', { $string: null }],
  [
    'a $string inside a $string',
    { $string: { $string: '&{am.shared.secret}' } },
  ],
  [
    'a $string that is a list that holds a reference',
    { $string: ['&{am.shared.secret}'] },
  ],
];

/** A value in the clear: a pull writes a variable in its place, and a push never takes it from a file as it is. */
const CLEAR_TEXTS: [string, unknown][] = [
  ['a text', CLEAR],
  ['an empty reference', '&{}'],
  ['a reference with a default', '&{am.shared.secret|default-text}'],
  ['a reference with a space in it', '&{am shared}'],
  ['a reference with text before it', 'text &{am.shared.secret}'],
  ['a reference with text after it', '&{am.shared.secret} text'],
  ['a reference with a line break after it', '&{am.shared.secret}\n'],
  ['a $string that holds a text', { $string: CLEAR }],
];

/** What no variable can stand for: a number. A pull writes no file for it, and a push never takes it from a file. */
const NUMBERS: [string, unknown][] = [
  ['a number', 5],
  [
    'a $string with another member next to the reference',
    { $string: '&{am.shared.secret}', other: 1 },
  ],
  ['a member that is not $string', { $int: 5 }],
];

/** The sentence of a push that names the places that are refused, as the library writes it. */
const SENTENCE = (...places: string[]): string =>
  `${
    places.length === 1
      ? `The member \`${places[0]}\` of the file holds a value that is`
      : `The members ${places.map((p) => `\`${p}\``).join(' and ')} of the file hold values that are`
  } neither null, a reference to a secret (&{name}) nor the placeholder of a variable (\${NAME}): a secret is never taken from a file in the clear.`;

/** The value at a place of the settings, as a file holds it. */
const at = (settings: unknown, place: string): unknown =>
  place
    .split('.')
    .reduce(
      (holder, name) => (holder as Record<string, unknown>)[name],
      settings
    );

describe('the descriptor', () => {
  it('lists the authentication settings with the fields that its owner gave it: every deployment, a realm each, static, the 3rd of the pull and the 26th of the static list', () => {
    expect(authenticationSettingsConfigType).toEqual({
      key: 'authn',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 30,
      importOrder: 260,
      pull: pullAuthenticationSettingsConfig,
      push: pushAuthenticationSettingsConfig,
      secrets: 'replace',
    });
  });
});

describe('the split', () => {
  it('gives the golden folder byte for byte: one file for each realm, and no folder owned by the set', () => {
    const result = splitAuthenticationSettingsConfig({ settings: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('writes the bytes that `saveJsonToFile` writes for the command line, with `_rev` kept and no envelope, for the settings of each realm', () => {
    const settings: Record<string, Record<string, unknown>> = {
      '/': { ...ENTITIES.alpha, _rev: '4' },
      alpha: ENTITIES.alpha,
      bravo: ENTITIES.bravo,
    };
    let compared = 0;
    for (const [realm, data] of Object.entries(settings)) {
      const folder = mkdtempSync(join(tmpdir(), 'authn-'));
      try {
        const target = join(folder, 'x.json');
        saveJsonToFile({
          data,
          filename: target,
          includeMeta: false,
          keepRev: true,
          state: newState(),
        });

        const [written] = splitAuthenticationSettingsConfig({
          settings: { [realm]: data },
        }).fileSet.files;

        expect(written.content).toBe(readFileSync(target, 'utf8'));
        compared += 1;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    expect(compared).toBe(3);
  });

  it('names the file after the realm: `realms/<realm folder>/realm-config/authentication.json`, in the folder `root` for the root realm, and owns no folder', () => {
    const result = splitAuthenticationSettingsConfig({
      settings: { '/': ENTITIES.alpha, alpha: ENTITIES.alpha },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA, ROOT]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('keeps `_rev` and leaves out the modified properties at every depth', () => {
    const result = splitAuthenticationSettingsConfig({
      settings: {
        alpha: {
          ...ENTITIES.alpha,
          _rev: '7',
          lastChanged: { date: 'yesterday' },
          trees: { ...(ENTITIES.alpha.trees as object), modifiedDate: 'today' },
        },
      },
    });

    const written = JSON.parse(result.fileSet.files[0].content);
    expect(written._rev).toBe('7');
    expect(written.lastChanged).toBeUndefined();
    expect(written.trees.modifiedDate).toBeUndefined();
    expect(written.trees.suspendedAuthenticationTimeout).toBe(1440);
  });

  it('writes the settings whatever their `_id` is, because the settings of a realm are not found by an id', () => {
    const result = splitAuthenticationSettingsConfig({
      settings: {
        alpha: { ...ENTITIES.alpha, _id: 'anything' },
        bravo: { ...ENTITIES.bravo, _id: undefined },
      },
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA, BRAVO]);
  });

  it('writes nothing for a realm that is not a name or an answer that is not an object', () => {
    const result = splitAuthenticationSettingsConfig({
      settings: {
        '..': ENTITIES.alpha,
        alpha: null as never,
        bravo: [] as never,
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['unreadable', 'alpha'],
      ['unreadable', 'bravo'],
    ]);
  });

  it('gives a collision for a realm whose file has the path of another realm on a file system that ignores case', () => {
    const result = splitAuthenticationSettingsConfig({
      settings: { alpha: ENTITIES.alpha, Alpha: ENTITIES.alpha },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'collision',
        id: 'Alpha',
        firstId: 'alpha',
      }),
    ]);
  });

  describe('the shared secrets', () => {
    it.each(
      PLACES.flatMap((place) =>
        ACCEPTED.map(([what, value]) => [place.name, what, place, value])
      )
    )(
      'writes the file when %s is %s',
      (_name, _what, place: (typeof PLACES)[number], value) => {
        const settings = place.put(ENTITIES.alpha, value) as Record<
          string,
          unknown
        >;

        const result = splitAuthenticationSettingsConfig({
          settings: { alpha: settings },
        });

        expect(result.findings).toEqual([]);
        expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
        // what is written is the value as it was, so a reference is a reference in the file
        const written = JSON.parse(result.fileSet.files[0].content);
        const place0 = place.name.split('.');
        const at = place0
          .slice(0, -1)
          .reduce((o, name) => o[name], written as Record<string, never>);
        expect(at[place0[place0.length - 1]]).toEqual(value);
      }
    );

    it.each(
      PLACES.flatMap((place) =>
        CLEAR_TEXTS.map(([what, value]) => [place.name, what, place, value])
      )
    )(
      'writes a variable in the place of %s when it is %s, says so, and shows no value',
      (_name, _what, place: (typeof PLACES)[number], value) => {
        const settings = place.put(ENTITIES.alpha, value) as Record<
          string,
          unknown
        >;

        const result = splitAuthenticationSettingsConfig({
          settings: { alpha: settings },
        });

        expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
        const written = at(
          JSON.parse(result.fileSet.files[0].content),
          place.name
        );
        expect(JSON.stringify(written)).toMatch(
          /"\$\{AUTHN_ALPHA_[A-Z0-9_]+\}"/
        );
        expect(result.findings).toEqual([
          {
            kind: 'notice',
            id: 'alpha',
            message: expect.stringContaining('is not written'),
          },
        ]);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(
      PLACES.flatMap((place) =>
        NUMBERS.map(([what, value]) => [place.name, what, place, value])
      )
    )(
      'writes no file and gives a refused finding that names the place when %s is %s, which no variable can stand for',
      (_name, _what, place: (typeof PLACES)[number], value) => {
        const settings = place.put(ENTITIES.alpha, value) as Record<
          string,
          unknown
        >;

        const result = splitAuthenticationSettingsConfig({
          settings: { alpha: settings, bravo: ENTITIES.bravo },
        });

        expect(result.fileSet.files.map((f) => f.path)).toEqual([BRAVO]);
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: 'alpha',
            message: expect.stringContaining(
              'a variable cannot stand for a secret that is a number'
            ),
          },
        ]);
        expect(result.findings[0].message).toContain(place.name.split('.')[0]);
      }
    );

    it.each([
      ['security.sharedSecret is absent', { security: {} }],
      ['security is absent', {}],
      ['security is null', { security: null }],
      ['security is a text', { security: CLEAR }],
      ['security is a list', { security: [CLEAR] }],
      ['defaults is absent', { defaults: undefined }],
      ['defaults is a text', { defaults: CLEAR }],
      ['defaults has no security', { defaults: { other: CLEAR } }],
      ['defaults.security is a text', { defaults: { security: CLEAR } }],
    ])('has no secret to look at when %s', (_what, members) => {
      const result = splitAuthenticationSettingsConfig({
        settings: { alpha: { _id: '', ...members } },
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(1);
    });

    it('writes a variable for each place when both hold a secret in the clear, and says each', () => {
      const result = splitAuthenticationSettingsConfig({
        settings: {
          alpha: {
            _id: '',
            security: { sharedSecret: CLEAR },
            defaults: { security: { sharedSecret: CLEAR } },
          },
        },
      });

      const written = JSON.parse(result.fileSet.files[0].content);
      expect(written.security.sharedSecret).toBe(
        '${AUTHN_ALPHA_SECURITY_SHAREDSECRET}'
      );
      expect(written.defaults.security.sharedSecret).toBe(
        '${AUTHN_ALPHA_DEFAULTS_SECURITY_SHAREDSECRET}'
      );
      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'notice',
        'notice',
      ]);
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    });

    it('writes a variable for any other member that is named like a secret, and leaves a key alias as it is', () => {
      const settings = {
        _id: '',
        security: { keyAlias: 'sample-alias', sharedSecret: null },
        general: { secret: CLEAR },
      };

      const result = splitAuthenticationSettingsConfig({
        settings: { alpha: settings },
      });

      const written = JSON.parse(result.fileSet.files[0].content);
      expect(written.security.keyAlias).toBe('sample-alias');
      expect(written.general.secret).toBe('${AUTHN_ALPHA_GENERAL_SECRET}');
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    });

    it('does not change what it was given', () => {
      const settings = {
        alpha: { _id: '', security: { sharedSecret: CLEAR } },
      };
      const before = JSON.stringify(settings);

      splitAuthenticationSettingsConfig({ settings });

      expect(JSON.stringify(settings)).toBe(before);
    });
  });
});

describe('the pull', () => {
  it('reads the list of realms and then the settings of each realm, in the order of the list, and leaves out the root realm of Cloud: the requests that the command line made', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, GET('alpha'), GET('bravo')]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('never reads the global settings', async () => {
    const tenant = routedTenant(goldenRoutes());

    await pullAuthenticationSettingsConfig({ state: tenant.state });

    expect(
      tenant.seen().some((line) => line.includes('global-config/auth'))
    ).toBe(false);
  });

  it('reads the one realm that was asked for with no list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullAuthenticationSettingsConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([GET('bravo')]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([BRAVO]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('takes the default realm key for every realm', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullAuthenticationSettingsConfig({
      realm: Constants.DEFAULT_REALM_KEY,
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(REALMS_ROUTE);
    expect(result.fileSet.files).toHaveLength(2);
  });

  it('answers the root realm of Cloud, when it was asked for, with one notice and no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullAuthenticationSettingsConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'root',
        message:
          'the root realm of a Cloud deployment has no objects of this type',
      },
    ]);
  });

  it.each(['forgeops', 'classic'])(
    'reads the settings of the root realm of a %s deployment, into the folder `root`',
    async (deployment) => {
      const tenant = routedTenant(
        {
          ...goldenRoutes(),
          [GET('/')]: { data: { ...ENTITIES.alpha, _rev: '4' } },
        },
        { deployment }
      );

      const result = await pullAuthenticationSettingsConfig({
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        REALMS_ROUTE,
        GET('/'),
        GET('alpha'),
        GET('bravo'),
      ]);
      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        ALPHA,
        BRAVO,
        ROOT,
      ]);
    }
  );

  it('makes a realm that does not offer the settings a notice and not a failure: no file, and the other realms are pulled', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alpha')]: NOT_AVAILABLE,
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, GET('alpha'), GET('bravo')]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([BRAVO]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
  });

  it('makes the one realm that was asked for, and does not offer the settings, a notice with an empty file set', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alpha')]: NOT_AVAILABLE,
    });

    const result = await pullAuthenticationSettingsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha'],
    ]);
  });

  it.each([
    ['a 403 of another text', { status: 403, data: { message: 'Forbidden' } }],
    [
      'a 500 that holds the text of the platform',
      {
        status: 500,
        data: {
          message:
            'This operation is not available in PingOne Advanced Identity Cloud.',
        },
      },
    ],
    ['a 404', { status: 404, data: { message: 'Not Found' } }],
  ])(
    'does not take %s for a realm that does not offer the settings: the realm cannot be read',
    async (_what, answer) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('alpha')]: answer,
      });

      const result = await pullAuthenticationSettingsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
      expect(result.fileSet.files).toEqual([]);
    }
  );

  it('gives one finding that names a realm that cannot be read, with the cause, writes no file for it, and pulls the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('bravo')]: {
        status: 500,
        data: { code: 500, message: 'Internal Server Error' },
      },
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'unreadable',
      id: 'bravo',
    });
    expect(result.findings[0].message).toContain(
      'Error reading bravo realm authentication settings'
    );
    expect(result.findings[0].message).toContain('Status: 500');
    expect(result.findings[0].message).toContain(
      'Message: Internal Server Error'
    );
    expect(result.findings[0].message).not.toContain('\n');
  });

  it('puts the realm of the caller back, also when a realm fails', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alpha')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('caller');

    await pullAuthenticationSettingsConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('caller');
  });

  it('gives one finding that names the list when the list of realms cannot be read, and reads nothing else', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: { status: 403, data: { message: 'no' } },
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 403)',
      },
    ]);
  });

  it('refuses a realm whose name is not one name before any request, and reads the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer('alpha', '..', 'a%2fb', ';x', '${REALM}'),
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, GET('alpha')]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
  });

  it('sends nothing with a token of another scope: the list of realms is a finding, and a realm that was asked for is a finding, and no request goes out', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:idm:*' });

    const all = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });
    const one = await pullAuthenticationSettingsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(all.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'realms'],
    ]);
    expect(one.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
    ]);
  });

  it.each([
    ['a text', 'not an object'],
    ['a list', []],
  ])(
    'takes an answer that is %s for an unreadable realm, not for empty settings',
    async (_what, data) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('alpha')]: { data: data as never },
      });

      const result = await pullAuthenticationSettingsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
      expect(result.fileSet.files).toEqual([]);
    }
  );

  it('writes a variable in the place of a shared secret in the clear, says where without showing it, and pulls every realm', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alpha')]: {
        data: {
          ...ENTITIES.alpha,
          security: {
            ...(ENTITIES.alpha.security as object),
            sharedSecret: CLEAR,
          },
        },
      },
    });

    const result = await pullAuthenticationSettingsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, GET('alpha'), GET('bravo')]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA, BRAVO]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message:
          'The value of security.sharedSecret is not written: the file has ${AUTHN_ALPHA_SECURITY_SHAREDSECRET} in its place, and a push fills it from the variable of that name.',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
  });
});

describe('the merge', () => {
  it('reads only the file of each realm folder, at the path that a pull gives it, and no other file of the folder', async () => {
    const merged = await mergeAuthenticationSettingsConfig({
      reader: readerOf({
        [BRAVO]: '{}',
        [ALPHA]: '{}',
        'realms/alpha/realm-config/other.json': '{}',
        'other/c.json': '{}',
      }),
      state: newState(),
    });

    expect(merged.map((m) => [m.realm, m.path])).toEqual([
      ['alpha', ALPHA],
      ['bravo', BRAVO],
    ]);
  });

  it('takes the file as the settings, with whatever `_id` it holds, and fills its placeholders from the state', async () => {
    const state = newState();
    state.setEnv('LOGIN_PAGE', 'https://login.example.com/start');

    const merged = await mergeAuthenticationSettingsConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify({
          _id: 'anything',
          general: { externalLoginPageUrl: '${LOGIN_PAGE}' },
        }),
      }),
      state,
    });

    expect(merged[0].error).toBeUndefined();
    expect(merged[0].object).toEqual({
      _id: 'anything',
      general: { externalLoginPageUrl: 'https://login.example.com/start' },
    });
  });

  it('says missing for a realm that has no file, and gives an error for a file that does not hold an object', async () => {
    const merged = await mergeAuthenticationSettingsConfig({
      reader: readerOf({
        [ALPHA]: '[]',
        [BRAVO]: '"text"',
        [pathOf('charlie')]: 'not json',
        'realms/delta/other/x.json': '{}',
      }),
      state: newState(),
    });

    expect(merged.map((m) => [m.realm, Boolean(m.error), m.missing])).toEqual([
      ['alpha', true, undefined],
      ['bravo', true, undefined],
      ['charlie', true, undefined],
      ['delta', false, true],
    ]);
  });

  it('refuses a file that holds a shared secret in the clear, with an error that names the file and the place and shows no value, and fills the placeholder of a variable', async () => {
    const state = newState();
    state.setEnv('SAMPLE_SECRET', CLEAR);

    const merged = await mergeAuthenticationSettingsConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify({
          _id: '',
          security: { sharedSecret: CLEAR },
        }),
        [BRAVO]: JSON.stringify({
          _id: '',
          security: { sharedSecret: '${SAMPLE_SECRET}' },
        }),
      }),
      state,
    });

    expect(merged[0].object).toBeUndefined();
    expect(merged[0].error).toBeInstanceOf(FrodoError);
    expect(merged[0].error?.message).toBe(
      `The file ${ALPHA} is refused: ${SENTENCE('security.sharedSecret')}`
    );
    expect(everythingOf(merged[0].error)).not.toContain(CLEAR);
    expect(merged[1].object).toEqual({
      _id: '',
      security: { sharedSecret: CLEAR },
    });
  });

  it('takes a placeholder that the state fills with a reference for a reference', async () => {
    const state = newState();
    state.setEnv('SAMPLE_REFERENCE', '&{am.authentication.shared.secret}');

    const merged = await mergeAuthenticationSettingsConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify({
          _id: '',
          security: { sharedSecret: '${SAMPLE_REFERENCE}' },
        }),
      }),
      state,
    });

    expect(merged[0].error).toBeUndefined();
    expect(merged[0].object).toEqual({
      _id: '',
      security: { sharedSecret: '&{am.authentication.shared.secret}' },
    });
  });
});

describe('the push', () => {
  const goldenFiles = (): Record<string, string> =>
    Object.fromEntries(
      splitAuthenticationSettingsConfig({
        settings: ENTITIES,
      }).fileSet.files.map((f) => [f.path, f.content])
    );
  const withoutRev = (settings: Record<string, unknown>) => {
    const copy = { ...settings };
    delete copy._rev;
    return copy;
  };

  it('puts the settings of each realm with one PUT to the url of the realm, in the order of the realm folders, and asks the tenant for no list of realms', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha'), PUT('bravo')]);
    expect(outcomes).toEqual([{ id: 'alpha' }, { id: 'bravo' }]);
  });

  it('sends the settings of the file without `_rev`, as the command line did, and nothing else changed: the reference of the shared secret goes out as it is', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    const bodies = tenant.requests().map(({ body }) => body);
    expect(bodies).toEqual([
      withoutRev(ENTITIES.alpha),
      withoutRev(ENTITIES.bravo),
    ]);
    expect(
      (bodies[0] as { security: { sharedSecret: unknown } }).security
        .sharedSecret
    ).toEqual({ $string: '&{am.authentication.shared.secret}' });
    expect(JSON.stringify(bodies)).not.toContain('_rev');
  });

  it('puts the one realm that was asked for, and fails a realm that was asked for and has no file', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const one = await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'bravo',
      state: tenant.state,
    });
    const absent = await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'charlie',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('bravo')]);
    expect(one).toEqual([{ id: 'bravo' }]);
    expect(absent[0].id).toBe('charlie');
    expect(absent[0].error).toBeInstanceOf(FrodoError);
  });

  it('skips a realm folder that has no file, with a note and no request', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf({
        ...goldenFiles(),
        'realms/charlie/scripts/x.json': '{}',
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha'), PUT('bravo')]);
    expect(outcomes.map(({ id }) => id)).toEqual(['alpha', 'bravo', 'charlie']);
    expect(outcomes[2].skipped).toBeDefined();
    expect(outcomes[2].error).toBeUndefined();
  });

  it('writes a realm that the tenant does not have: no realm is looked up', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf({ [pathOf('zion')]: '{"_id":""}' }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('zion')]);
    expect(outcomes).toEqual([{ id: 'zion' }]);
  });

  it.each(['forgeops', 'classic'])(
    'never writes the root realm of Cloud, and writes the root realm of a %s deployment',
    async (deployment) => {
      const files = { [ROOT]: '{"_id":""}' };
      const cloud = routedTenant({ 'PUT *': { data: {} } });
      const other = routedTenant({ 'PUT *': { data: {} } }, { deployment });

      const onCloud = await pushAuthenticationSettingsConfig({
        reader: readerOf(files),
        state: cloud.state,
      });
      const onOther = await pushAuthenticationSettingsConfig({
        reader: readerOf(files),
        state: other.state,
      });

      expect(cloud.seen()).toEqual([]);
      expect(onCloud).toEqual([]);
      expect(other.seen()).toEqual([PUT('/')]);
      expect(onOther).toEqual([{ id: 'root' }]);
    }
  );

  it('makes settings that the tenant refuses the error of their outcome and pushes the others', async () => {
    const tenant = routedTenant({
      [PUT('alpha')]: { status: 500, data: { message: 'boom' } },
      [PUT('bravo')]: { data: {} },
    });

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha'), PUT('bravo')]);
    expect(outcomes[0].id).toBe('alpha');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1]).toEqual({ id: 'bravo' });
  });

  it('puts the realm of the caller back', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 500, data: {} } });
    tenant.state.setRealm('caller');

    await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('caller');
  });

  it('fills the placeholders of a file from the state, and fails the file whose placeholder has no value without showing a value', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('LOGIN_PAGE', 'https://login.example.com/start');

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify({
          general: { externalLoginPageUrl: '${LOGIN_PAGE}' },
        }),
        [BRAVO]: JSON.stringify({
          general: { externalLoginPageUrl: '${GONE}' },
        }),
      }),
      state: tenant.state,
    });

    expect(tenant.requests().map(({ body }) => body)).toEqual([
      { general: { externalLoginPageUrl: 'https://login.example.com/start' } },
    ]);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).not.toContain(
      'https://login.example.com/start'
    );
  });

  it('sends nothing with a token of another scope', async () => {
    const tenant = routedTenant(
      { 'PUT *': { data: {} } },
      { scope: 'fr:idm:*' }
    );

    const outcomes = await pushAuthenticationSettingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes.map(({ error }) => error instanceof FrodoError)).toEqual([
      true,
      true,
    ]);
  });

  it('rejects when the reader cannot list the folder `realms`', async () => {
    const tenant = routedTenant({});
    const reader = {
      listDirectory: async () => {
        throw new Error('no access');
      },
      readFile: async () => undefined,
    };

    await expect(
      pushAuthenticationSettingsConfig({ reader, state: tenant.state })
    ).rejects.toThrow();
  });

  describe('the shared secrets', () => {
    it.each(
      PLACES.flatMap((place) =>
        ACCEPTED.map(([what, value]) => [place.name, what, place, value])
      )
    )(
      'sends the settings when %s is %s',
      async (_name, _what, place: (typeof PLACES)[number], value) => {
        const tenant = routedTenant({ 'PUT *': { data: {} } });
        const settings = place.put({ _id: '', security: {} }, value) as Record<
          string,
          unknown
        >;

        const outcomes = await pushAuthenticationSettingsConfig({
          reader: readerOf({ [ALPHA]: JSON.stringify(settings) }),
          state: tenant.state,
        });

        expect(outcomes).toEqual([{ id: 'alpha' }]);
        expect(tenant.requests().map(({ body }) => body)).toEqual([settings]);
      }
    );

    it.each(
      PLACES.flatMap((place) =>
        [...CLEAR_TEXTS, ...NUMBERS].map(([what, value]) => [
          place.name,
          what,
          place,
          value,
        ])
      )
    )(
      'sends no request and gives an error that names the place and never the value when %s is %s',
      async (_name, _what, place: (typeof PLACES)[number], value) => {
        const tenant = routedTenant({ 'PUT *': { data: {} } });
        const settings = place.put({ _id: '', security: {} }, value) as Record<
          string,
          unknown
        >;

        const outcomes = await pushAuthenticationSettingsConfig({
          reader: readerOf({
            [ALPHA]: JSON.stringify(settings),
            [BRAVO]: JSON.stringify({ _id: '' }),
          }),
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([PUT('bravo')]);
        expect(outcomes[0].id).toBe(ALPHA);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(outcomes[0].error?.message).toBe(
          `The file ${ALPHA} is refused: ${SENTENCE(place.name)}`
        );
        expect(everythingOf(outcomes[0].error)).not.toContain(CLEAR);
        expect(outcomes[1]).toEqual({ id: 'bravo' });
      }
    );

    it('fills the variable that a pull wrote in the place of a secret, and sends nothing when it is not set', async () => {
      const file = JSON.stringify({
        security: { sharedSecret: '${SAMPLE_SECRET}' },
      });
      const push = async (env: Record<string, string>) => {
        const tenant = routedTenant({ 'PUT *': { data: {} } });
        for (const [name, value] of Object.entries(env)) {
          tenant.state.setEnv(name, value);
        }
        const outcomes = await pushAuthenticationSettingsConfig({
          reader: readerOf({ [ALPHA]: file }),
          state: tenant.state,
        });
        return {
          outcomes,
          seen: tenant.seen(),
          bodies: tenant.requests().map(({ body }) => body),
        };
      };

      const filled = await push({ SAMPLE_SECRET: CLEAR });
      const unset = await push({});

      expect(filled.outcomes).toEqual([{ id: 'alpha' }]);
      expect(filled.bodies).toEqual([{ security: { sharedSecret: CLEAR } }]);
      expect(unset.seen).toEqual([]);
      expect(everythingOf(unset.outcomes[0].error)).toContain('SAMPLE_SECRET');
    });

    it('sends a `${NAME}` that the tenant holds, which a pull wrote escaped, as the text that it is', async () => {
      const tenant = routedTenant({ 'PUT *': { data: {} } });
      const [file] = splitAuthenticationSettingsConfig({
        settings: {
          alpha: { _id: '', security: { sharedSecret: '${TENANT_NAME}' } },
        },
      }).fileSet.files;
      expect(file.content).toContain('\\\\${TENANT_NAME}');

      const outcomes = await pushAuthenticationSettingsConfig({
        reader: readerOf({ [ALPHA]: file.content }),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha' }]);
      expect(tenant.requests().map(({ body }) => body)).toEqual([
        { _id: '', security: { sharedSecret: '${TENANT_NAME}' } },
      ]);
    });
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  it.each(ROUND_TRIP_TEXTS)(
    'gives back the text with $name',
    async ({ text, state: values }) => {
      const answered = {
        ...ENTITIES.alpha,
        postauthprocess: {
          ...(ENTITIES.alpha.postauthprocess as object),
          loginSuccessUrl: [text],
        },
      };
      const pulling = routedTenant({
        [GET('alpha')]: { data: answered },
      });
      const pulled = await pullAuthenticationSettingsConfig({
        realm: 'alpha',
        state: pulling.state,
      });
      const pushing = routedTenant({ 'PUT *': { data: {} } });
      // a `${NAME}` that the state holds is a value of the state, and the file of a pull never holds one unescaped
      for (const [name, value] of Object.entries(values ?? {})) {
        pushing.state.setEnv(name, value);
      }

      await pushAuthenticationSettingsConfig({
        reader: readerOf(filesOf(pulled)),
        state: pushing.state,
      });

      const sent = pushing.requests()[0].body as {
        postauthprocess: { loginSuccessUrl: string[] };
      };
      expect(sent.postauthprocess.loginSuccessUrl).toEqual([text]);
    }
  );
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-7.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = routedTenant({
      ...goldenRoutes(),
      'PUT *': { data: {} },
    });

    const pulled =
      await library.authn.settings.pullAuthenticationSettingsConfig('bravo');
    const pushed =
      await library.authn.settings.pushAuthenticationSettingsConfig(
        readerOf(filesOf(pulled)),
        'bravo'
      );

    expect(tenant.seen()).toEqual([GET('bravo'), PUT('bravo')]);
    expect(pushed).toEqual([{ id: 'bravo' }]);
  });
});
