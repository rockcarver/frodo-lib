/**
 * Run tests
 *
 *        npm run test:only -- src/ops/CirclesOfTrustOps.circlesOfTrustFileSet
 *
 * The circles of trust as a file set (`pullCirclesOfTrustConfig`, `pushCirclesOfTrustConfig`, `splitCirclesOfTrustConfig` and
 * `mergeCirclesOfTrustConfig` in `src/ops/CirclesOfTrustOps.ts`): one file for each circle of trust of every realm,
 * `realms/<realm folder>/realm-config/saml/COT/<name>.json`. The files are the files that the command line writes today (the
 * whole circle with `_rev`, without the modified properties, the name from the id), except that a `${` of a text is escaped, as
 * every file of a file set escapes it. The push is the import of the circles that the library has today: the entity ids of the
 * providers of the realm are read once, a member that is no provider of the realm is left out, a circle that exists gets the
 * members that it lacks and loses none.
 *
 * Hermetic: made-up circles of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording. The golden folder is read, nothing is written.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  everythingOf,
  facadePaths,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import { serializeExportJson } from '../utils/ExportFileFormatUtils';
import {
  circlesOfTrustConfigType,
  importCirclesOfTrust,
  mergeCirclesOfTrustConfig,
  pullCirclesOfTrustConfig,
  pushCirclesOfTrustConfig,
  splitCirclesOfTrustConfig,
} from './CirclesOfTrustOps';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { type PushOutcome } from './OpsTypes';

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'saml-circles-of-trust'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const NOT_AVAILABLE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

const COT = (realm: string) =>
  `${amRealm(realm)}/realm-config/federation/circlesoftrust`;
const LIST = (realm: string) => `GET ${COT(realm)}?_queryFilter=true`;
const ONE = (realm: string, id: string) => `GET ${COT(realm)}/${id}`;
const CREATE = (realm: string) => `POST ${COT(realm)}/?_action=create`;
const PUT = (realm: string, id: string) => `PUT ${COT(realm)}/${id}`;
const PROVIDERS = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=true`;
const FOLDER = (realm: string) => `realms/${realm}/realm-config/saml/COT`;

const stubs = (...entityIds: string[]) =>
  listAnswer(...entityIds.map((entityId) => ({ entityId })));
const ALPHA_PROVIDERS = [
  'https://matrix.example.com/saml2',
  'urn:zion:sp',
  'https://zion.example.com/saml2',
];

/** The text of the file of a circle of trust. */
const file = (id: string, more: Record<string, unknown> = {}): string =>
  `${JSON.stringify({ _id: id, status: 'active', trustedProviders: [], ...more })}\n`;

/** The files of the golden folder as a reader has them. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitCirclesOfTrustConfig({ circles: ENTITIES }).fileSet.files.map(
      (one) => [one.path, one.content]
    )
  );

/** A tenant that lists the golden circles of alpha and bravo. */
const goldenRoutes = (): Record<string, Route> => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [LIST('alpha')]: listAnswer(...ENTITIES.alpha),
  [LIST('bravo')]: listAnswer(...ENTITIES.bravo),
});

/** A tenant that has the providers of the sample data, and creates every circle. */
const pushRoutes = (...realms: string[]): Record<string, Route> =>
  Object.fromEntries(
    realms.flatMap((realm) => [
      [PROVIDERS(realm), stubs(...ALPHA_PROVIDERS)],
      [CREATE(realm), { status: 201, data: {} }],
    ])
  );

const bodiesOf = (requests: { method: string; body: unknown }[]) =>
  requests
    .filter(({ method }) => method !== 'GET')
    .map(({ body }) => body as Record<string, unknown>);

const errorsOf = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => [id, error ? everythingOf(error) : '']);

afterEach(restoreAdapter);

describe('the descriptor and the facade', () => {
  it('lists the circles of trust, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(circlesOfTrustConfigType).toEqual({
      key: 'saml-circles-of-trust',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 385,
      importOrder: 1385,
      pull: pullCirclesOfTrustConfig,
      push: pushCirclesOfTrustConfig,
      secrets: 'pending',
    });
    expect(
      ConfigTypeRegistry.filter((type) => type === circlesOfTrustConfigType)
    ).toHaveLength(1);
  });

  it('has its pull and its push on the facade, once, and not its split and merge', () => {
    const paths = facadePaths(frodo);

    for (const name of [
      'pullCirclesOfTrustConfig',
      'pushCirclesOfTrustConfig',
    ]) {
      expect(paths.filter((path) => path.endsWith(`.${name}`))).toEqual([
        `saml2.circlesOfTrust.${name}`,
      ]);
    }
    expect(
      paths.filter((path) => /(split|merge)CirclesOfTrustConfig$/.test(path))
    ).toEqual([]);
  });

  it('is not offered on MCP, neither the pull nor the push', () => {
    for (const name of [
      'pullCirclesOfTrustConfig',
      'pushCirclesOfTrustConfig',
    ]) {
      expect(
        resolveCapabilityMeta(`saml2.circlesOfTrust.${name}`)?.excluded
      ).toBe(true);
    }
  });
});

describe('the pull', () => {
  it('gives the golden folder byte for byte for every realm, with one list for each realm after the list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullCirclesOfTrustConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, LIST('alpha'), LIST('bravo')]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('is the split of the same answers, as the pure function gives it', async () => {
    const tenant = routedTenant(goldenRoutes());

    const pulled = await pullCirclesOfTrustConfig({ state: tenant.state });

    expect(pulled).toEqual(splitCirclesOfTrustConfig({ circles: ENTITIES }));
  });

  it('gives the same file set twice, and changes no answer', async () => {
    const before = JSON.stringify(ENTITIES);
    const first = splitCirclesOfTrustConfig({ circles: ENTITIES });

    const second = splitCirclesOfTrustConfig({ circles: ENTITIES });

    expect(second).toEqual(first);
    expect(JSON.stringify(ENTITIES)).toBe(before);
  });

  it('writes the bytes that the command line writes today for a circle that holds no placeholder: `_rev` kept, no modified property', () => {
    const circle = {
      _id: 'matrix-circle',
      _rev: '641713822',
      _type: { _id: 'circlesoftrust', collection: true, name: 'Circle' },
      description: 'testCircle',
      lastModifiedDate: '2026-01-01T00:00:00.000Z',
      status: 'active',
      trustedProviders: ['urn:zion:sp|saml2'],
    };

    const result = splitCirclesOfTrustConfig({ circles: { alpha: [circle] } });

    expect(result.fileSet.files).toEqual([
      {
        path: `${FOLDER('alpha')}/matrix-circle.json`,
        content: serializeExportJson({
          data: circle,
          metadata: {},
          includeMeta: false,
          keepRev: true,
          keepModifiedProperties: false,
        }),
      },
    ]);
    expect(result.fileSet.files[0].content).toContain('"_rev": "641713822"');
    expect(result.fileSet.files[0].content).not.toContain('lastModifiedDate');
  });

  it('reads the one realm that was asked for, and never asks for the list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullCirclesOfTrustConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST('bravo')]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER('bravo')]);
  });

  it('answers the root realm of a Cloud deployment with one notice and no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullCirclesOfTrustConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'root'],
    ]);
  });

  it('reads the root realm of another deployment into the folder root', async () => {
    const tenant = routedTenant(
      {
        [REALMS_ROUTE]: realmsAnswer('/'),
        [LIST('/')]: listAnswer({ _id: 'zion' }),
      },
      { deployment: 'forgeops' }
    );

    const result = await pullCirclesOfTrustConfig({ state: tenant.state });

    expect(result.fileSet.files.map((one) => one.path)).toEqual([
      `${FOLDER('root')}/zion.json`,
    ]);
  });

  it('owns the folder of a realm that has no circle of trust', async () => {
    const tenant = routedTenant({ [LIST('alpha')]: listAnswer() });

    const result = await pullCirclesOfTrustConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER('alpha')] },
      findings: [],
    });
  });

  it.each([
    ['fails', { status: 500, data: {} }],
    [
      'says that it is cut',
      {
        data: {
          result: [{ _id: 'zion' }],
          resultCount: 1,
          pagedResultsCookie: 'more',
        },
      },
    ],
  ])(
    'leaves a realm whose list %s to the finding of that realm, which owns no folder, and pulls the others',
    async (_what, answer) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [LIST('alpha')]: answer,
      });

      const result = await pullCirclesOfTrustConfig({ state: tenant.state });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'alpha'],
      ]);
      expect(result.fileSet.ownedFolders).toEqual([FOLDER('bravo')]);
    }
  );

  it('says for a realm that the deployment does not offer circles of trust in that it does not offer them, with no folder', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: { status: 403, data: { message: NOT_AVAILABLE } },
    });

    const result = await pullCirclesOfTrustConfig({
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
  });

  it('sends nothing with a token of another scope: the realm is a finding', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:idm:*' });

    const result = await pullCirclesOfTrustConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
  });

  it.each(['..', 'a%2fb', '${x}', ';x', 'a'.repeat(300)])(
    'sends no request for a realm that is no name: %p',
    async (realm) => {
      const tenant = routedTenant(goldenRoutes());

      const result = await pullCirclesOfTrustConfig({
        realm,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    }
  );

  it('writes no file for an id that is not one name, holds a placeholder or is not text, and says which, without a second request', async () => {
    const hostile = [
      '..',
      '.',
      'a/b',
      'a\\b',
      'a?b',
      'a#b',
      'a%2fb',
      ';x',
      ' x',
      '${x}',
      'a\u0007b',
      'a\ud800',
    ];
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer(...hostile.map((_id) => ({ _id })), {
        _id: 'zion',
      }),
    });

    const result = await pullCirclesOfTrustConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST('alpha')]);
    expect(result.fileSet.files.map((one) => one.path)).toEqual([
      `${FOLDER('alpha')}/zion.json`,
    ]);
    expect(result.findings).toHaveLength(hostile.length);
    expect(result.findings.every(({ kind }) => kind === 'refused')).toBe(true);
  });

  it('reports an entry that holds no id that is a text, and writes the others', async () => {
    const tenant = routedTenant({
      [LIST('alpha')]: listAnswer(
        null,
        'a text',
        {},
        { _id: 7 },
        { _id: '' },
        { _id: 'zion' }
      ),
    });

    const result = await pullCirclesOfTrustConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.findings.map(({ kind }) => kind)).toEqual(
      Array(5).fill('unreadable')
    );
  });

  it('takes no id of the prototype chain: an entry without an `_id` of its own is not a circle of trust', async () => {
    const tenant = routedTenant({ [LIST('alpha')]: listAnswer({}) });
    (Object.prototype as unknown as { _id?: string })._id = 'polluted';
    try {
      const result = await pullCirclesOfTrustConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    } finally {
      Reflect.deleteProperty(Object.prototype, '_id');
    }
  });

  it('takes no realm name of the prototype chain: a realm that the tenant lists without a name of its own gets no request', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: { data: { result: [{ _id: 'x' }] } },
      [LIST('alpha')]: listAnswer({ _id: 'zion' }),
    });
    (Object.prototype as unknown as { name?: string }).name = 'alpha';
    try {
      const result = await pullCirclesOfTrustConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([REALMS_ROUTE]);
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map((finding) => finding.message)).toEqual([
        'it is not the name of a realm: a request is never sent for it',
      ]);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'name');
    }
  });

  it('names the file of an id of 300 or of 1,000 characters with a cut and a checksum, and keeps the id', () => {
    const long = 'a'.repeat(300);
    const longer = 'a'.repeat(1000);

    const result = splitCirclesOfTrustConfig({
      circles: {
        alpha: [{ _id: long }, { _id: longer }, { _id: '__proto__' }],
      },
    });

    expect(result.findings).toEqual([]);
    const paths = result.fileSet.files.map((one) => one.path);
    expect(paths).toContain(`${FOLDER('alpha')}/__proto__.json`);
    expect(paths).toContain(
      `${FOLDER('alpha')}/${'a'.repeat(241)}~e8722168.json`
    );
    expect(
      paths.filter((path) => path.startsWith(`${FOLDER('alpha')}/aaaa`))
    ).toHaveLength(2);
    expect(
      result.fileSet.files.map((one) => JSON.parse(one.content)._id).sort()
    ).toEqual(['__proto__', long, longer]);
  });

  it('keeps one file for ids that are one name on a file system that ignores case, or for an id listed twice, and reports the other', () => {
    const result = splitCirclesOfTrustConfig({
      circles: {
        alpha: [{ _id: 'zion' }, { _id: 'Zion' }, { _id: 'zion' }],
      },
    });

    expect(result.fileSet.files.map((one) => one.path)).toEqual([
      `${FOLDER('alpha')}/Zion.json`,
    ]);
    expect(result.findings.map(({ kind, firstId }) => [kind, firstId])).toEqual(
      [
        ['collision', 'alpha/zion'],
        ['collision', 'alpha/Zion'],
      ]
    );
  });

  it('names a file after the id as it is, and writes a name that no file can have with the characters of a path as %XX', () => {
    const result = splitCirclesOfTrustConfig({
      circles: { alpha: [{ _id: 'Login:SSO' }, { _id: 'ABC:matrix' }] },
    });

    expect(result.fileSet.files.map((one) => one.path)).toEqual([
      `${FOLDER('alpha')}/ABC%3Amatrix.json`,
      `${FOLDER('alpha')}/Login:SSO.json`,
    ]);
  });

  it('puts the realm of the caller back, whatever the pull did', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('bravo')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('charlie');

    await pullCirclesOfTrustConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('charlie');
  });
});

describe('the push', () => {
  it('reads the entity ids of the providers of a realm once, then creates each circle in the order of the ids, without `_rev`', async () => {
    const tenant = routedTenant(pushRoutes('alpha', 'bravo'), {
      deployment: 'forgeops',
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PROVIDERS('alpha'),
      CREATE('alpha'),
      CREATE('alpha'),
      PROVIDERS('bravo'),
      CREATE('bravo'),
    ]);
    expect(outcomes).toEqual([
      { id: 'alpha/ABC:matrix' },
      { id: 'alpha/zion-circle' },
      { id: 'bravo/Matrix Partners' },
    ]);
    const bodies = bodiesOf(tenant.requests());
    expect(bodies.map((body) => body._id)).toEqual([
      'ABC:matrix',
      'zion-circle',
      'Matrix Partners',
    ]);
    expect(bodies.every((body) => !('_rev' in body))).toBe(true);
    expect(bodies[1]).toEqual({
      _id: 'zion-circle',
      _type: {
        _id: 'circlesoftrust',
        collection: true,
        name: 'Circle of Trust',
      },
      description: 'Zion – naïve círculo ☃, not a placeholder: ${oracle}',
      status: 'active',
      trustedProviders: [
        'https://matrix.example.com/saml2|saml2',
        'urn:zion:sp|saml2',
      ],
    });
  });

  it('sends the same requests for a second push of the same files', async () => {
    const tenant = routedTenant(pushRoutes('alpha', 'bravo'));
    const push = () =>
      pushCirclesOfTrustConfig({
        reader: readerOf(goldenFiles()),
        state: tenant.state,
      });

    await push();
    const first = tenant.requests();
    await push();

    expect(tenant.requests().slice(first.length)).toEqual(first);
  });

  it('leaves out the members that the realm lacks, in the order of the providers of the realm', async () => {
    const tenant = routedTenant({
      [PROVIDERS('alpha')]: stubs('b-provider', 'a-provider'),
      [CREATE('alpha')]: { status: 201, data: {} },
    });

    await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/zion.json`]: file('zion', {
          trustedProviders: [
            'a-provider|saml2',
            'gone|saml2',
            'b-provider|saml2',
            'a-provider|wsfed',
          ],
        }),
      }),
      state: tenant.state,
    });

    expect(bodiesOf(tenant.requests())[0].trustedProviders).toEqual([
      'b-provider|saml2',
      'a-provider|saml2',
    ]);
  });

  it('takes the id of a circle from its file and never from the name of the file', async () => {
    const tenant = routedTenant(pushRoutes('alpha'));

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/another-name.json`]: file('zion'),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
    expect(bodiesOf(tenant.requests())[0]._id).toBe('zion');
  });

  describe('a circle of trust that exists', () => {
    const existing = {
      _id: 'zion',
      _rev: '7',
      description: 'as the tenant has it',
      status: 'active',
      trustedProviders: ['kept|saml2', 'urn:zion:sp|saml2'],
    };
    const tenantWith = (held: unknown = existing) =>
      routedTenant({
        [PROVIDERS('alpha')]: stubs(...ALPHA_PROVIDERS),
        [CREATE('alpha')]: { status: 409, data: { code: 409 } },
        [ONE('alpha', 'zion')]: { data: held as never },
        [PUT('alpha', 'zion')]: { data: {} },
      });
    const push = (
      tenant: ReturnType<typeof tenantWith>,
      members: string[],
      more: Record<string, unknown> = {}
    ) =>
      pushCirclesOfTrustConfig({
        reader: readerOf({
          [`${FOLDER('alpha')}/zion.json`]: file('zion', {
            trustedProviders: members,
            ...more,
          }),
        }),
        state: tenant.state,
      });

    it('gets the members that it lacks and never loses one, and nothing else of it changes', async () => {
      const tenant = tenantWith();

      const outcomes = await push(
        tenant,
        ['https://matrix.example.com/saml2|saml2', 'urn:zion:sp|saml2'],
        { description: 'as the file has it', status: 'inactive' }
      );

      expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
      expect(tenant.seen()).toEqual([
        PROVIDERS('alpha'),
        CREATE('alpha'),
        ONE('alpha', 'zion'),
        PUT('alpha', 'zion'),
      ]);
      expect(bodiesOf(tenant.requests())[1]).toEqual({
        _id: 'zion',
        description: 'as the tenant has it',
        status: 'active',
        trustedProviders: [
          'kept|saml2',
          'urn:zion:sp|saml2',
          'https://matrix.example.com/saml2|saml2',
        ],
      });
    });

    it.each([
      ['holds every member of the file', ['urn:zion:sp|saml2']],
      ['lacks only members that are no providers of the realm', ['gone|saml2']],
      ['gets no member from the file', []],
    ])('is not written when it %s', async (_what, members) => {
      const tenant = tenantWith();

      const outcomes = await push(tenant, members);

      expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
      expect(tenant.seen()).not.toContain(PUT('alpha', 'zion'));
    });

    it('gets no member of the prototype chain when the tenant answers it without a list of its own', async () => {
      const tenant = tenantWith({ _id: 'zion', status: 'active' });
      (
        Object.prototype as unknown as { trustedProviders?: string[] }
      ).trustedProviders = ['polluted.example.com|saml2'];
      try {
        await push(tenant, ['urn:zion:sp|saml2']);
      } finally {
        Reflect.deleteProperty(Object.prototype, 'trustedProviders');
      }

      expect(tenant.seen()).toContain(PUT('alpha', 'zion'));
      expect(bodiesOf(tenant.requests())[1]).toEqual({
        _id: 'zion',
        status: 'active',
        trustedProviders: ['urn:zion:sp|saml2'],
      });
    });

    it('gets the members of the file when it holds none', async () => {
      const tenant = tenantWith({ _id: 'zion' });

      await push(tenant, ['urn:zion:sp|saml2']);

      expect(bodiesOf(tenant.requests())[1]).toEqual({
        _id: 'zion',
        trustedProviders: ['urn:zion:sp|saml2'],
      });
    });

    it.each([
      ['holds members that are no list', { trustedProviders: 'a|saml2' }],
      ['is answered with a text', 'a login page'],
      ['is answered with a list', []],
    ])(
      'is not written and fails when the one that %s cannot be merged',
      async (_what, held) => {
        const tenant = tenantWith(held);

        const [outcome] = await push(tenant, ['urn:zion:sp|saml2']);

        expect(outcome.error).toBeDefined();
        expect(tenant.seen()).not.toContain(PUT('alpha', 'zion'));
      }
    );
  });

  it('writes the file as it is when the create of a new circle is refused because the providers cannot be updated (a second request with the same data)', async () => {
    // the file names a member that the realm lacks: it is in neither request
    const tenant = routedTenant({
      [PROVIDERS('alpha')]: stubs('urn:zion:sp'),
      [CREATE('alpha')]: {
        status: 500,
        data: {
          code: 500,
          message: "Unable to update entity provider's circle of trust",
        },
      },
      [PUT('alpha', 'zion')]: { data: {} },
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/zion.json`]: file('zion', {
          _rev: '7',
          trustedProviders: ['gone|saml2', 'urn:zion:sp|saml2'],
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
    expect(tenant.seen()).toEqual([
      PROVIDERS('alpha'),
      CREATE('alpha'),
      PUT('alpha', 'zion'),
    ]);
    const sent = {
      _id: 'zion',
      status: 'active',
      trustedProviders: ['urn:zion:sp|saml2'],
    };
    expect(bodiesOf(tenant.requests())).toEqual([sent, sent]);
  });

  it('sends for the same circles the requests of `importCirclesOfTrust`, the import that the push replaces: a new circle, one that lacks a member and one that lacks none', async () => {
    const circles = {
      'a-new': {
        _id: 'a-new',
        _rev: '1',
        _type: { _id: 'circlesoftrust', collection: true },
        status: 'active',
        // not in the order of the providers of the realm, which is the order that is sent
        trustedProviders: [
          'https://zion.example.com/saml2|saml2',
          'gone|saml2',
          'urn:zion:sp|saml2',
        ],
      },
      'b-old': {
        _id: 'b-old',
        status: 'active',
        trustedProviders: ['https://zion.example.com/saml2|saml2'],
      },
      'c-same': {
        _id: 'c-same',
        status: 'active',
        trustedProviders: ['urn:zion:sp|saml2'],
      },
    };
    const existing = (id: string) => ({
      data: { _id: id, _rev: '1', trustedProviders: ['urn:zion:sp|saml2'] },
    });
    const routes = (): Record<string, Route> => ({
      [PROVIDERS('alpha')]: stubs(...ALPHA_PROVIDERS),
      [CREATE('alpha')]: ({ body }) =>
        (body as { _id: string })._id === 'a-new'
          ? { status: 201, data: {} }
          : { status: 409, data: { code: 409 } },
      [ONE('alpha', 'b-old')]: existing('b-old'),
      [ONE('alpha', 'c-same')]: existing('c-same'),
      [PUT('alpha', 'b-old')]: { data: {} },
    });
    const old = routedTenant(routes());
    old.state.setRealm('alpha');
    await importCirclesOfTrust({
      importData: {
        saml: { cot: structuredClone(circles) },
      } as never,
      state: old.state,
    });
    const next = routedTenant(routes());

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf(
        Object.fromEntries(
          Object.entries(circles).map(([id, circle]) => [
            `${FOLDER('alpha')}/${id}.json`,
            JSON.stringify(circle),
          ])
        )
      ),
      realm: 'alpha',
      state: next.state,
    });

    // every request with its body as it went out, so that a change of one byte shows
    const sent = (tenant: typeof old) =>
      tenant
        .requests()
        .map(({ method, path, body }) => [method, path, JSON.stringify(body)]);
    expect(errorsOf(outcomes).every(([, error]) => error === '')).toBe(true);
    expect(sent(next)).toEqual(sent(old));
    expect(next.seen()).toEqual([
      PROVIDERS('alpha'),
      CREATE('alpha'),
      CREATE('alpha'),
      ONE('alpha', 'b-old'),
      PUT('alpha', 'b-old'),
      CREATE('alpha'),
      ONE('alpha', 'c-same'),
    ]);
  });

  it('creates a circle of a file without members without the member, and fails a file whose members are no list of texts, with no write for it', async () => {
    const tenant = routedTenant(pushRoutes('alpha'));

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a-none.json`]: '{"_id":"a-none"}',
        [`${FOLDER('alpha')}/b-text.json`]:
          '{"_id":"b-text","trustedProviders":"urn:zion:sp|saml2"}',
        [`${FOLDER('alpha')}/c-null.json`]:
          '{"_id":"c-null","trustedProviders":null}',
        [`${FOLDER('alpha')}/d-mixed.json`]:
          '{"_id":"d-mixed","trustedProviders":["urn:zion:sp|saml2",7]}',
        [`${FOLDER('alpha')}/e-object.json`]:
          '{"_id":"e-object","trustedProviders":{"urn:zion:sp|saml2":true}}',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/a-none', false],
      ['alpha/b-text', true],
      ['alpha/c-null', true],
      ['alpha/d-mixed', true],
      ['alpha/e-object', true],
    ]);
    expect(tenant.seen()).toEqual([PROVIDERS('alpha'), CREATE('alpha')]);
    expect(bodiesOf(tenant.requests())).toEqual([{ _id: 'a-none' }]);
  });

  it('goes on after a circle that the tenant refuses, and the error holds no token and no request', async () => {
    const tenant = routedTenant({
      [PROVIDERS('alpha')]: stubs(),
      [CREATE('alpha')]: ({ body }) =>
        (body as { _id: string })._id === 'a-bad'
          ? { status: 400, data: { code: 400, message: 'Invalid attribute' } }
          : { status: 201, data: {} },
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a-bad.json`]: file('a-bad'),
        [`${FOLDER('alpha')}/b-good.json`]: file('b-good'),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/a-bad', true],
      ['alpha/b-good', false],
    ]);
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    expect(everythingOf(outcomes[0].error)).toContain('Invalid attribute');
  });

  it.each([
    ['fails', { status: 500, data: {} }],
    [
      'is cut',
      {
        data: {
          result: [{ entityId: 'urn:zion:sp' }],
          pagedResultsCookie: 'more',
        },
      },
    ],
    ['is no page', { data: 'a login page' }],
  ])(
    'writes no circle of a realm whose list of providers %s: each circle is the error of its outcome, after one request',
    async (_what, answer) => {
      const tenant = routedTenant({
        ...pushRoutes('bravo'),
        [PROVIDERS('alpha')]: answer,
      });

      const outcomes = await pushCirclesOfTrustConfig({
        reader: readerOf({
          [`${FOLDER('alpha')}/a.json`]: file('a'),
          [`${FOLDER('alpha')}/b.json`]: file('b'),
          [`${FOLDER('bravo')}/c.json`]: file('c'),
        }),
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['alpha/a', true],
        ['alpha/b', true],
        ['bravo/c', false],
      ]);
      expect(tenant.seen()).toEqual([
        PROVIDERS('alpha'),
        PROVIDERS('bravo'),
        CREATE('bravo'),
      ]);
      expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    }
  );

  it('writes nothing to a realm that does not offer providers: one skipped outcome, and the files that cannot be used are still errors', async () => {
    const tenant = routedTenant({
      [PROVIDERS('alpha')]: { status: 403, data: { message: NOT_AVAILABLE } },
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('a'),
        [`${FOLDER('alpha')}/b.json`]: 'not JSON',
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PROVIDERS('alpha')]);
    expect(
      outcomes.map(({ id, error, skipped }) => [id, !!error, skipped])
    ).toEqual([
      [`${FOLDER('alpha')}/b.json`, true, undefined],
      ['alpha', false, 'the realm does not offer this type of object'],
    ]);
  });

  it('sends nothing for a realm whose files are all unusable, and for no files at all', async () => {
    const tenant = routedTenant({});

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/b.json`]: 'not JSON' }),
      state: tenant.state,
    });
    const none = await pushCirclesOfTrustConfig({
      reader: readerOf({}),
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(1);
    expect(none).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  describe('a file that cannot be used', () => {
    it.each([
      ['is not JSON', 'nothing'],
      ['is a list', '[1, 2]'],
      ['is a number', '7'],
      ['holds no id', '{}'],
      ['holds an id that is no text', '{"_id":7}'],
      ['holds an empty id', '{"_id":""}'],
      [
        'holds a placeholder that fills to no name as its id',
        '{"_id":"${ID}"}',
      ],
      ['holds `..` as its id', '{"_id":".."}'],
      ['holds a path as its id', '{"_id":"a/b"}'],
      ['holds a query as its id', '{"_id":"a?b"}'],
      ['holds an escape as its id', '{"_id":"a%2fb"}'],
      ['holds `;x` as its id', '{"_id":";x"}'],
      ['holds a control character in its id', '{"_id":"a\\u0007b"}'],
      ['holds a lone surrogate in its id', '{"_id":"a\\ud800"}'],
    ])('%s: an error that names the file, and no request', async (_w, text) => {
      const tenant = routedTenant({});
      tenant.state.setEnv('ID', 'zion/x');

      const [outcome] = await pushCirclesOfTrustConfig({
        reader: readerOf({ [`${FOLDER('alpha')}/x.json`]: text }),
        state: tenant.state,
      });

      expect(outcome.id).toBe(`${FOLDER('alpha')}/x.json`);
      expect(outcome.error).toBeDefined();
      expect(tenant.seen()).toEqual([]);
    });

    it('is the second of two files with one id, or with ids that differ only in case: the later path fails and the first is written', async () => {
      const tenant = routedTenant(pushRoutes('alpha'));

      const outcomes = await pushCirclesOfTrustConfig({
        reader: readerOf({
          [`${FOLDER('alpha')}/a.json`]: file('zion'),
          [`${FOLDER('alpha')}/b.json`]: file('zion'),
          [`${FOLDER('alpha')}/c.json`]: file('Zion'),
        }),
        state: tenant.state,
      });

      // the outcomes are in the order of their ids: the id of a file that cannot be used is its path
      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        [`${FOLDER('alpha')}/b.json`, true],
        [`${FOLDER('alpha')}/c.json`, true],
        ['alpha/zion', false],
      ]);
      expect(tenant.seen()).toEqual([PROVIDERS('alpha'), CREATE('alpha')]);
    });

    it('takes no `_id` of the prototype chain for a file that holds none, and writes nothing for it', async () => {
      const tenant = routedTenant(pushRoutes('alpha'));
      (Object.prototype as unknown as { _id?: string })._id = 'polluted';
      let outcomes: PushOutcome[];
      try {
        outcomes = await pushCirclesOfTrustConfig({
          reader: readerOf({
            [`${FOLDER('alpha')}/x.json`]: '{"status":"active"}',
          }),
          state: tenant.state,
        });
      } finally {
        Reflect.deleteProperty(Object.prototype, '_id');
      }

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      expect(bodiesOf(tenant.requests())).toEqual([]);
    });

    it('takes no `trustedProviders` of the prototype chain', async () => {
      const tenant = routedTenant(pushRoutes('alpha'));
      (
        Object.prototype as unknown as { trustedProviders?: string[] }
      ).trustedProviders = ['urn:zion:sp|saml2'];
      let body: Record<string, unknown>;
      try {
        await pushCirclesOfTrustConfig({
          reader: readerOf({ [`${FOLDER('alpha')}/x.json`]: '{"_id":"zion"}' }),
          state: tenant.state,
        });
        body = bodiesOf(tenant.requests())[0];
      } finally {
        Reflect.deleteProperty(Object.prototype, 'trustedProviders');
      }

      expect(Object.hasOwn(body, 'trustedProviders')).toBe(false);
    });

    it('takes no `trustedProviders` of the prototype chain for a circle that exists: nothing is added to it', async () => {
      const tenant = routedTenant({
        [PROVIDERS('alpha')]: stubs(...ALPHA_PROVIDERS),
        [CREATE('alpha')]: { status: 409, data: { code: 409 } },
        [ONE('alpha', 'zion')]: {
          data: { _id: 'zion', trustedProviders: ['kept|saml2'] },
        },
        [PUT('alpha', 'zion')]: { data: {} },
      });
      (
        Object.prototype as unknown as { trustedProviders?: string[] }
      ).trustedProviders = ['gone|saml2', 'urn:zion:sp|saml2'];
      let outcomes: PushOutcome[];
      try {
        outcomes = await pushCirclesOfTrustConfig({
          reader: readerOf({ [`${FOLDER('alpha')}/x.json`]: '{"_id":"zion"}' }),
          state: tenant.state,
        });
      } finally {
        Reflect.deleteProperty(Object.prototype, 'trustedProviders');
      }

      expect(outcomes).toEqual([{ id: 'alpha/zion' }]);
      expect(tenant.seen()).toEqual([
        PROVIDERS('alpha'),
        CREATE('alpha'),
        ONE('alpha', 'zion'),
      ]);
    });
  });

  describe('the realms', () => {
    const files = () => ({
      [`${FOLDER('root')}/a.json`]: file('a'),
      [`${FOLDER('alpha')}/b.json`]: file('b'),
      [`${FOLDER('bravo')}/c.json`]: file('c'),
    });
    const realmsOf = (outcomes: PushOutcome[]) =>
      outcomes.map(({ id }) => id.split('/')[0]);
    const tenant = () =>
      routedTenant(pushRoutes('/', 'alpha', 'bravo'), {
        deployment: 'forgeops',
      });

    it('are visited in the order of their names, the root realm first, when no order is asked for', async () => {
      const outcomes = await pushCirclesOfTrustConfig({
        reader: readerOf(files()),
        state: tenant().state,
      });

      expect(realmsOf(outcomes)).toEqual(['root', 'alpha', 'bravo']);
    });

    it('are visited in the order of the names of their folders when `folder-name` is asked for', async () => {
      const held = tenant();

      const outcomes = await pushCirclesOfTrustConfig({
        reader: readerOf(files()),
        realmOrder: 'folder-name',
        state: held.state,
      });

      expect(realmsOf(outcomes)).toEqual(['alpha', 'bravo', 'root']);
      expect(held.seen()).toEqual([
        PROVIDERS('alpha'),
        CREATE('alpha'),
        PROVIDERS('bravo'),
        CREATE('bravo'),
        PROVIDERS('/'),
        CREATE('/'),
      ]);
    });

    it('reject an order that is none of the two before anything is listed or read', async () => {
      const held = tenant();
      let listed = 0;
      const inner = readerOf(files());

      await expect(
        pushCirclesOfTrustConfig({
          reader: {
            readFile: (path) => inner.readFile(path),
            listDirectory: (path) => {
              listed += 1;
              return inner.listDirectory(path);
            },
          },
          realmOrder: 'sideways' as never,
          state: held.state,
        })
      ).rejects.toThrow('not one of realm-name and folder-name');
      expect(listed).toBe(0);
      expect(held.seen()).toEqual([]);
    });

    it('take no order of the prototype chain', async () => {
      (Object.prototype as unknown as { realmOrder?: string }).realmOrder =
        'folder-name';
      let outcomes: PushOutcome[];
      try {
        outcomes = await pushCirclesOfTrustConfig({
          reader: readerOf(files()),
          state: tenant().state,
        });
      } finally {
        Reflect.deleteProperty(Object.prototype, 'realmOrder');
      }

      expect(realmsOf(outcomes)).toEqual(['root', 'alpha', 'bravo']);
    });

    it('are the one that was asked for, and the list of folders is not read', async () => {
      const held = tenant();
      const listed: string[] = [];
      const inner = readerOf(files());

      const outcomes = await pushCirclesOfTrustConfig({
        reader: {
          readFile: (path) => inner.readFile(path),
          listDirectory: (path) => {
            listed.push(path);
            return inner.listDirectory(path);
          },
        },
        realm: 'bravo',
        state: held.state,
      });

      expect(outcomes).toEqual([{ id: 'bravo/c' }]);
      expect(listed).toEqual([FOLDER('bravo')]);
    });

    it('leave out the root realm of a Cloud deployment, asked for or in the files', async () => {
      const held = routedTenant(pushRoutes('alpha', 'bravo'));

      const asked = await pushCirclesOfTrustConfig({
        reader: readerOf(files()),
        realm: '/',
        state: held.state,
      });
      const all = await pushCirclesOfTrustConfig({
        reader: readerOf(files()),
        state: held.state,
      });

      expect(asked).toEqual([]);
      expect(realmsOf(all)).toEqual(['alpha', 'bravo']);
    });

    it.each(['..', 'a%2fb', '${x}', ';x'])(
      'send no request for a folder whose name is no realm: %p',
      async (folder) => {
        const held = routedTenant({});

        const outcomes = await pushCirclesOfTrustConfig({
          reader: {
            readFile: async () => file('a'),
            listDirectory: async (path) =>
              path === 'realms'
                ? [{ name: folder, isDirectory: true }]
                : [{ name: 'a.json', isDirectory: false }],
          },
          state: held.state,
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].error).toBeDefined();
        expect(held.seen()).toEqual([]);
      }
    );

    it('send no request for a folder with the name of the key of the default realm, which would stand for every realm', async () => {
      const held = routedTenant(pushRoutes('alpha'));

      const outcomes = await pushCirclesOfTrustConfig({
        reader: readerOf({
          'realms/__default__realm__/realm-config/saml/COT/a.json': file('a'),
          [`${FOLDER('alpha')}/b.json`]: file('b'),
        }),
        state: held.state,
      });

      expect(outcomes.map(({ id, error }) => [id, !!error])).toEqual([
        ['__default__realm__', true],
        ['alpha/b', false],
      ]);
      expect(held.seen()).toEqual([PROVIDERS('alpha'), CREATE('alpha')]);
    });

    it('reject when the reader cannot list the folder `realms`', async () => {
      const held = tenant();

      await expect(
        pushCirclesOfTrustConfig({
          reader: {
            readFile: async () => undefined,
            listDirectory: async () => {
              throw new Error('no such folder');
            },
          },
          state: held.state,
        })
      ).rejects.toThrow('no such folder');
      expect(held.seen()).toEqual([]);
    });

    it('puts the realm of the caller back', async () => {
      const held = tenant();
      held.state.setRealm('charlie');

      await pushCirclesOfTrustConfig({
        reader: readerOf(files()),
        state: held.state,
      });

      expect(held.state.getRealm()).toBe('charlie');
    });
  });
});

describe('the merge', () => {
  it('gives the circles of each realm with their placeholders filled, and the error of a file that cannot be used', async () => {
    const tenant = routedTenant({});

    const merged = await mergeCirclesOfTrustConfig({
      reader: readerOf({
        ...goldenFiles(),
        [`${FOLDER('bravo')}/x.json`]: '{}',
      }),
      state: tenant.state,
    });

    expect(Object.keys(merged)).toEqual(['alpha', 'bravo']);
    expect(merged.alpha.map(({ object }) => object?._id)).toEqual([
      'ABC:matrix',
      'zion-circle',
    ]);
    expect(merged.alpha[1].object?.description).toContain('${oracle}');
    expect(merged.bravo.map(({ id, error }) => [id, !!error])).toEqual([
      ['Matrix Partners', false],
      [`${FOLDER('bravo')}/x.json`, true],
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('reads the one realm that was asked for', async () => {
    const tenant = routedTenant({});

    const merged = await mergeCirclesOfTrustConfig({
      reader: readerOf(goldenFiles()),
      realm: 'bravo',
      state: tenant.state,
    });

    expect(Object.keys(merged)).toEqual(['bravo']);
  });
});

describe('a text with `${` is given back as it was by a pull and a push', () => {
  it.each(ROUND_TRIP_TEXTS)('$name', async ({ text, state: env }) => {
    const files = Object.fromEntries(
      splitCirclesOfTrustConfig({
        circles: { alpha: [{ _id: 'zion', description: text }] },
      }).fileSet.files.map((one) => [one.path, one.content])
    );
    const tenant = routedTenant(pushRoutes('alpha'));
    for (const [name, value] of Object.entries(env ?? {})) {
      tenant.state.setEnv(name, value);
    }

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(errorsOf(outcomes)).toEqual([['alpha/zion', '']]);
    expect(bodiesOf(tenant.requests())[0].description).toBe(text);
  });
});

describe.each(['state', 'environment'] as const)(
  'a file that is not JSON once its placeholders are filled, with the values in the %s',
  (mode) => {
    let restore: (() => void) | undefined;
    afterEach(() => restore?.());

    it.each(textsThatFailAfterTheFill('"_id":"zion",'))(
      'is the error of its outcome, with no part of the value in it, and no request: $name',
      async ({ text }) => {
        const tenant = routedTenant({});
        restore = holdFillValues(tenant.state, mode);

        const outcomes = await pushCirclesOfTrustConfig({
          reader: readerOf({ [`${FOLDER('alpha')}/x.json`]: text }),
          state: tenant.state,
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].error).toBeDefined();
        const said = reachableTextOf(outcomes);
        expect(said).not.toContain(FILL_SECRET);
        expect(said).not.toContain(FILL_SECRET_START);
        expect(tenant.seen()).toEqual([]);
      }
    );
  }
);
