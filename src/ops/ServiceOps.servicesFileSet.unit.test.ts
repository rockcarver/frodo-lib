/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ServiceOps.servicesFileSet
 *
 * The services of the realms as a file set (`pullServicesConfig`, `pushServicesConfig`, `splitServicesConfig` and
 * `mergeServicesConfig` in `src/ops/ServiceOps.ts`). A service is a file, `realms/<realm>/services/<id>.json`, and each next
 * descendent of a service is a file in the folder of the service, `realms/<realm>/services/<id>/<descendent id>.json`. The id of a
 * service is the id of its type (`_type._id`), because the `_id` of a service is empty in the answer of the tenant. A push writes
 * each service with `putFullService`, as its file holds it: `enabled: false` included, and nothing retried without it.
 *
 * Hermetic: made-up services, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxiosError, AxiosHeaders } from 'axios';
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  countingReader,
  everythingOf,
  facadePaths,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { FrodoError } from './FrodoError';
import {
  mergeServicesConfig,
  pullServicesConfig,
  pushServicesConfig,
  servicesConfigType,
  splitServicesConfig,
} from './ServiceOps';

afterEach(restoreAdapter);

const GOLDEN_ROOT = fileURLToPath(new URL('../test/golden', import.meta.url));
const GOLDEN = join(GOLDEN_ROOT, 'services');
type Entity = Record<string, any>;
/** The services of the golden folder, by realm, as the tenant answers them (with their next descendents). */
const ENTITIES: Record<string, Entity[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
/** The files of the golden folder, as the pull writes them. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitServicesConfig({ services: ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

const SERVICES = (realm: string) => `${amRealm(realm)}/realm-config/services`;
const LIST = (realm: string) =>
  `POST ${SERVICES(realm)}?_action=nextdescendents`;
const GET = (realm: string, id: string) => `GET ${SERVICES(realm)}/${id}`;
const DESCENDENTS = (realm: string, id: string) =>
  `POST ${SERVICES(realm)}/${id}?_action=nextdescendents`;
const PUT = (realm: string, id: string) => `PUT ${SERVICES(realm)}/${id}`;
const PUT_DESCENDENT = (realm: string, id: string, type: string, did: string) =>
  `PUT ${SERVICES(realm)}/${id}/${type}/${did}`;

/** The answer of a tenant that does not offer an operation in PingOne Advanced Identity Cloud. */
const NOT_AVAILABLE: Route = {
  status: 403,
  data: {
    code: 403,
    message:
      'This operation is not available in PingOne Advanced Identity Cloud.',
  },
};

/**
 * A tenant that holds the services given (an entry of a realm is a service with its next descendents), answers each read by what
 * it is, lists the realms that hold services, and answers every write with what it was sent.
 */
function tenantWith(
  realms: Record<string, Entity[]> = ENTITIES,
  more: Record<string, Route> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer(...Object.keys(realms)),
    // a copy: the library puts the answers of the writes of the descendents into the answer of the write of the service
    'PUT *': ({ body }) => ({ data: structuredClone(body) as never }),
  };
  for (const [realm, services] of Object.entries(realms)) {
    routes[LIST(realm)] = {
      data: {
        result: services.map((service) => ({
          _id: service._type._id,
          _type: service._type,
        })),
        resultCount: services.length,
        pagedResultsCookie: null,
      },
    };
    for (const service of services) {
      const { nextDescendents, ...own } = service;
      routes[GET(realm, service._type._id)] = {
        data: structuredClone(own),
      };
      routes[DESCENDENTS(realm, service._type._id)] = {
        data: { result: structuredClone(nextDescendents ?? []) },
      };
    }
  }
  return routedTenant({ ...routes, ...more }, options);
}

/** The writes that a tenant saw, one line each, with their bodies. */
const writes = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method === 'PUT');
const writeLines = (tenant: RoutedTenant) =>
  tenant
    .seen()
    .filter((line) => line.startsWith('PUT '))
    .map((line) => line.slice('PUT '.length).replace(/^.*\/services\//, ''));

const file = (members: Entity) => `${JSON.stringify(members, null, 2)}\n`;
const typed = (id: string, members: Entity = {}) => ({
  _id: '',
  _rev: '1',
  _type: { _id: id, name: id, collection: false },
  ...members,
});
const descendent = (id: string, type: string, members: Entity = {}) => ({
  _id: id,
  _rev: '2',
  _type: { _id: type, name: type, collection: true },
  ...members,
});
const files = (
  realm: string,
  entries: Record<string, Entity>
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(entries).map(([path, members]) => [
      `realms/${realm}/services/${path}`,
      file(members),
    ])
  );

/**
 * Ids that are not one name of a request path: `a/b` and `a\\b` are two segments, `a?b` and `a#b` end the path, `a%2Fb` is decoded by
 * a server, `.` and `..` are resolved, a name that begins with `;` holds a matrix parameter, and a blank at an end is cut.
 */
const BAD_IDS = [
  'a/b',
  'a\\b',
  'a?b',
  'a#b',
  'a%2Fb',
  '..',
  '.',
  ' a',
  'a ',
  ';a',
  '.;a',
  '..;a',
];

/**
 * Values of a `nextDescendents` member of a service file that a push refuses: the member is accepted only as an empty list, so every
 * other list, `null` and every value that a lazy test (`!length`, `== null`, a falsy value, a `length` of 0) would let through are
 * here, one by one.
 */
const NOT_AN_EMPTY_LIST: [string, unknown][] = [
  ['a list of one descendent', [descendent('d', 't')]],
  ['a list of one empty list', [[]]],
  ['a list of null', [null]],
  ['null', null],
  ['an object', {}],
  ['an object that holds a descendent', { d: descendent('d', 't') }],
  ['an object with a length of 0', { length: 0 }],
  ['a text', 'x'],
  ['an empty text', ''],
  ['a number', 3],
  ['zero', 0],
  ['true', true],
  ['false', false],
];

describe('the descriptor', () => {
  it('lists the services: a type of the realms, static, for every deployment, in the places of the full pull and of the static push that the plan names', () => {
    expect(servicesConfigType).toEqual({
      key: 'services',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 270,
      importOrder: 270,
      pull: pullServicesConfig,
      push: pushServicesConfig,
      secrets: 'pending',
    });
  });
});

describe('the golden folder', () => {
  it('is what a split of the services of the tenant gives, byte for byte, and the one finding is that DataStoreService is never written', () => {
    const result = splitServicesConfig({ services: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/DataStoreService',
        message: 'this service is never written to a file set',
      },
    ]);
  });

  it('is what a pull of a tenant gives, with the requests that the library sends to read each service and its descendents and no other', async () => {
    const tenant = tenantWith();

    const result = await pullServicesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
    const expected = [
      REALMS_ROUTE,
      ...Object.entries(ENTITIES).flatMap(([realm, services]) => [
        LIST(realm),
        ...services.flatMap((service) => [
          GET(realm, service._type._id),
          DESCENDENTS(realm, service._type._id),
        ]),
      ]),
    ];
    expect([...tenant.seen()].sort()).toEqual([...expected].sort());
  });

  it('is the same for a second pull, whatever order the tenant lists the services in', async () => {
    const reversed = Object.fromEntries(
      Object.entries(ENTITIES).map(([realm, services]) => [
        realm,
        [...services].reverse(),
      ])
    );

    const first = await pullServicesConfig({ state: tenantWith().state });
    const second = await pullServicesConfig({
      state: tenantWith(reversed).state,
    });

    expect(second.fileSet).toEqual(first.fileSet);
  });

  it('is what a push sends back: one write for each service and one for each next descendent, and nothing else', async () => {
    const tenant = tenantWith();

    const outcomes = await pushServicesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/SocialIdentityProviders', undefined],
      ['alpha/baseurl', undefined],
      ['alpha/policyconfiguration', undefined],
      ['alpha/session', undefined],
      ['bravo/session', undefined],
    ]);
    expect(tenant.seen().filter((line) => !line.startsWith('PUT '))).toEqual(
      []
    );
    expect(writeLines(tenant)).toEqual([
      'SocialIdentityProviders',
      'SocialIdentityProviders/githubConfig/github',
      'SocialIdentityProviders/googleConfig/google',
      'baseurl',
      'policyconfiguration',
      'session',
      'session',
    ]);
  });
});

describe('the facade', () => {
  it('has the pull and the push of the services, and not the split and the merge', () => {
    const library = FrodoLib({
      host: 'https://openam-facade-service.example.com/am',
      deploymentType: 'cloud',
    });

    const paths = facadePaths(library).filter((path) =>
      path.startsWith('service.')
    );

    expect(paths).toContain('service.pullServicesConfig');
    expect(paths).toContain('service.pushServicesConfig');
    expect(paths.filter((path) => /split|merge/i.test(path))).toEqual([]);
  });

  it('pulls the realm that was asked for', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-service-2.example.com/am',
      deploymentType: 'cloud',
    });
    const tenant = tenantWith();

    const result = await library.service.pullServicesConfig('bravo');

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/bravo/services/session.json',
    ]);
    expect(tenant.seen()).toEqual([
      LIST('bravo'),
      GET('bravo', 'session'),
      DESCENDENTS('bravo', 'session'),
    ]);
  });
});

describe('the layout of a service', () => {
  const split = (...services: unknown[]) =>
    splitServicesConfig({ services: { alpha: services } });

  it('writes a service as a file named by the id of its type, and its next descendents as files in a folder of that name', () => {
    const result = split(
      typed('SocialIdentityProviders', {
        enabled: true,
        nextDescendents: [
          descendent('google', 'googleConfig'),
          descendent('apple', 'appleConfig'),
        ],
      })
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/SocialIdentityProviders.json',
      'realms/alpha/services/SocialIdentityProviders/apple.json',
      'realms/alpha/services/SocialIdentityProviders/google.json',
    ]);
    expect(
      JSON.parse(result.fileSet.files[0].content).nextDescendents
    ).toBeUndefined();
  });

  it('keeps the _id of the answer (empty) and the _rev, drops location and the modified properties, and keeps every other member as it is', () => {
    const result = split(
      typed('baseurl', {
        location: '/alpha',
        lastModifiedBy: 'x',
        source: 'FIXED_VALUE',
        list: [1, { a: null }],
      })
    );

    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: '',
      _rev: '1',
      _type: { _id: 'baseurl', name: 'baseurl', collection: false },
      source: 'FIXED_VALUE',
      list: [1, { a: null }],
    });
  });

  it('writes the file of an id with every character of a path as %XX, and the folder of the root realm as root', () => {
    const result = splitServicesConfig({
      services: { '/': [typed('aC:b'), typed('Neo Portal')] },
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/root/services/Neo Portal.json',
      'realms/root/services/aC%3Ab.json',
    ]);
  });

  it('names the file of a next descendent by its id as it names every file: a character of a path is %XX', () => {
    const result = split(
      typed('S', {
        nextDescendents: [
          descendent('dC:1', 't'),
          descendent('Zion:Login', 't'),
          descendent('plain', 't'),
        ],
      })
    );

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/S.json',
      'realms/alpha/services/S/Zion:Login.json',
      'realms/alpha/services/S/dC%3A1.json',
      'realms/alpha/services/S/plain.json',
    ]);
  });

  it('gives a collision for the service whose folder of descendents is the file of another service on a file system that ignores case', () => {
    const result = split(
      typed('A'),
      typed('a.json', { nextDescendents: [descendent('d', 't')] })
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/A.json',
    ]);
    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([['collision', 'alpha/a.json', 'alpha/A']]);
  });

  it('writes two realms whose names differ only in case as one folder: the later realm is a collision and leaves no file', () => {
    const result = splitServicesConfig({
      services: { Alpha: [typed('a')], alpha: [typed('b')] },
    });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/Alpha/services/a.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/Alpha/services']);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha',
        firstId: 'Alpha',
        message: expect.any(String),
      },
    ]);
  });

  it('cuts the name of a file that is too long, with the room that the ending takes: no name of a file or of a folder is more than 255 bytes', () => {
    for (let length = 240; length <= 262; length += 1) {
      const id = 'x'.repeat(length);
      const result = split(
        typed(id, { nextDescendents: [descendent('y'.repeat(length), 't')] })
      );

      const names = result.fileSet.files.flatMap(({ path }) => path.split('/'));
      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(2);
      for (const name of names) {
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      }
    }
    const [service] = split(typed('x'.repeat(251))).fileSet.files;
    expect(service.path).not.toContain('x'.repeat(251));
  });

  it('escapes every ${ of a file, so that a push reads it as text', () => {
    const result = split(typed('baseurl', { fixedValue: 'https://${HOST}' }));

    expect(result.fileSet.files[0].content).toContain('https://\\\\${HOST}');
  });

  it('does not change what the tenant answered', () => {
    const answered = {
      alpha: [
        typed('x', {
          location: '/alpha',
          nextDescendents: [descendent('d', 't')],
        }),
      ],
    };
    const before = JSON.stringify(answered);

    splitServicesConfig({ services: answered });

    expect(JSON.stringify(answered)).toBe(before);
  });

  it('never writes DataStoreService, and says so as a notice', () => {
    const result = split(typed('DataStoreService'), typed('session'));

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/session.json',
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha/DataStoreService'],
    ]);
    // a notice is not a service that is missing: the folder stays owned
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/services']);
  });

  describe('a service that cannot be written is a finding, the others are written, and the folder is not owned', () => {
    it('with no _type._id that is a text: unreadable, and no id is made up', () => {
      const result = split(
        { _id: '', _rev: '1' },
        { _id: '', _type: { _id: 7 } },
        typed('session')
      );

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'unreadable',
        'unreadable',
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('with an id that holds ${: refused', () => {
      const result = split(typed('${HOST}'));

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        { kind: 'refused', id: 'alpha/${HOST}', message: expect.any(String) },
      ]);
    });

    it('with the id of another service in other case: a collision for the later one', () => {
      const result = split(typed('Session'), typed('session'));

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'alpha/session',
          firstId: 'alpha/Session',
          message: expect.any(String),
        },
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/alpha/services/Session.json',
      ]);
    });

    it('with the file name of another service as its folder: a collision for the later one', () => {
      const result = split(
        typed('a', { nextDescendents: [] }),
        typed('a.json', { nextDescendents: [descendent('d', 't')] })
      );

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['collision', 'alpha/a.json'],
      ]);
    });

    it('with next descendents that are not a list, and with a descendent that has no _id that is a text', () => {
      const result = split(
        typed('one', { nextDescendents: 'x' }),
        typed('two', { nextDescendents: [{ _id: 3 }, descendent('d', 't')] })
      );

      expect(result.findings.map(({ kind }) => kind).sort()).toEqual([
        'refused',
        'unreadable',
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/alpha/services/one.json',
        'realms/alpha/services/two.json',
        'realms/alpha/services/two/d.json',
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('with two next descendents of one id: a collision for the later one, and the descendent that has a file is the first', () => {
      const result = split(
        typed('x', {
          nextDescendents: [descendent('Same', 't1'), descendent('same', 't2')],
        })
      );

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'alpha/x/same',
          firstId: 'alpha/x/Same',
          message: expect.any(String),
        },
      ]);
    });

    it('with a realm that is not a name: the realm is refused and leaves no file', () => {
      const result = splitServicesConfig({
        services: { '..': [typed('x')], alpha: [typed('y')] },
      });

      expect(result.findings).toEqual([
        { kind: 'refused', id: '..', message: expect.any(String) },
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/alpha/services/y.json',
      ]);
    });
  });
});

describe('the pull', () => {
  it('reads the services of the realm that was asked for, and does not ask the tenant for its realms', async () => {
    const tenant = tenantWith();

    const result = await pullServicesConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(LIST('bravo'));
    expect(tenant.seen()).not.toContain(REALMS_ROUTE);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/services']);
  });

  it('sends no request for the root realm of a Cloud deployment, and says so', async () => {
    const tenant = tenantWith();

    const result = await pullServicesConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'notice', id: 'root', message: expect.any(String) },
    ]);
  });

  it('pulls the root realm of ForgeOps and of a classic deployment', async () => {
    for (const deployment of ['forgeops', 'classic']) {
      const tenant = tenantWith(
        { '/': [typed('session')] },
        {},
        { deployment }
      );

      const result = await pullServicesConfig({ state: tenant.state });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/root/services/session.json',
      ]);
    }
  });

  it('is one finding that names the list when the realms cannot be read, and reads nothing else', async () => {
    const tenant = tenantWith(ENTITIES, {
      [REALMS_ROUTE]: { status: 500, data: { message: 'down' } },
    });

    const result = await pullServicesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 500)',
      },
    ]);
    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
  });

  it('is a finding of the realm, with its status, when the list of its services cannot be read: no file and no owned folder for it, and the other realm is pulled', async () => {
    const tenant = tenantWith(ENTITIES, {
      [LIST('alpha')]: { status: 500, data: { message: 'down' } },
    });

    const result = await pullServicesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/services']);
  });

  it('is a notice, and not a realm without services, when the deployment does not offer services in the realm', async () => {
    const tenant = tenantWith(ENTITIES, { [LIST('alpha')]: NOT_AVAILABLE });

    const result = await pullServicesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      { kind: 'notice', id: 'alpha', message: expect.any(String) },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/services']);
  });

  it('leaves out a service that the tenant says is not available, without a finding, and reads the others', async () => {
    const tenant = tenantWith(ENTITIES, {
      [GET('alpha', 'baseurl')]: NOT_AVAILABLE,
      [DESCENDENTS('alpha', 'baseurl')]: NOT_AVAILABLE,
    });

    const result = await pullServicesConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
    expect(result.fileSet.files.map(({ path }) => path)).not.toContain(
      'realms/alpha/services/baseurl.json'
    );
    expect(result.fileSet.files.length).toBeGreaterThan(3);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/services']);
  });

  it('is a finding of the service, with its status, when it cannot be read: the others are pulled, and the folder is not owned', async () => {
    const tenant = tenantWith(ENTITIES, {
      [GET('alpha', 'baseurl')]: { status: 500, data: { message: 'down' } },
    });

    const result = await pullServicesConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha/baseurl'],
      ['notice', 'alpha/DataStoreService'],
    ]);
    expect(result.findings[0].message).toBe(
      'the service could not be read (HTTP 500)'
    );
    expect(result.fileSet.files.map(({ path }) => path)).toContain(
      'realms/alpha/services/session.json'
    );
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('puts the realm that the state had back', async () => {
    const tenant = tenantWith();
    tenant.state.setRealm('bravo');

    await pullServicesConfig({ realm: 'alpha', state: tenant.state });

    expect(tenant.state.getRealm()).toBe('bravo');
  });

  it('sends no request for a realm that is not a name', async () => {
    const tenant = tenantWith();

    const result = await pullServicesConfig({
      realm: '..',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'refused', id: '..', message: expect.any(String) },
    ]);
  });
});

describe('an id that is not one name is refused by a pull with no file, because the push of that file would be refused', () => {
  const split = (...services: Entity[]) =>
    splitServicesConfig({ services: { alpha: services } });

  it.each(BAD_IDS)('for the _type._id of a service: %j', (bad) => {
    const result = split(typed(bad), typed('good'));

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/good.json',
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', `alpha/${bad}`],
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each(BAD_IDS)('for the _id of a next descendent: %j', (bad) => {
    const result = split(
      typed('S', {
        nextDescendents: [descendent(bad, 't'), descendent('ok', 't')],
      })
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/S.json',
      'realms/alpha/services/S/ok.json',
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', `alpha/S/${bad}`],
    ]);
  });

  it.each(BAD_IDS)('for the _type._id of a next descendent: %j', (bad) => {
    const result = split(
      typed('S', {
        nextDescendents: [descendent('d', bad), descendent('ok', 't')],
      })
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/services/S.json',
      'realms/alpha/services/S/ok.json',
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha/S/d'],
    ]);
  });

  it('keeps the ids that a tenant has: a name with a blank inside, a dot inside, a hyphen and a colon, and a name of a member of every object', () => {
    const ids = [
      'Neo Portal',
      'a.b-c_d:e',
      '__proto__',
      'toString',
      'constructor',
    ];

    const result = split(...ids.map((id) => typed(id)));

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path).sort()).toEqual(
      ids.map((id) => `realms/alpha/services/${id}.json`).sort()
    );
  });

  it('never names the id in the message of a finding', () => {
    const marker = 'zz-marker?x';
    const results = [
      split(typed(marker)),
      split(typed('S', { nextDescendents: [descendent(marker, 't')] })),
      split(typed('S', { nextDescendents: [descendent('d', marker)] })),
    ];

    for (const result of results) {
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
      expect(result.findings[0].message).not.toContain('zz-marker');
    }
  });
});

describe('the merge', () => {
  it('gives back what the tenant held, minus what the file set never holds: the service files with their descendents attached in the order of the file names, and a ${ of the file as the text it was', async () => {
    const answered = {
      alpha: [
        ...ENTITIES.alpha,
        typed('baseurl2', { fixedValue: 'https://${HOST}/x' }),
      ],
    };
    const set = Object.fromEntries(
      splitServicesConfig({ services: answered }).fileSet.files.map((f) => [
        f.path,
        f.content,
      ])
    );

    const merged = await mergeServicesConfig({
      reader: readerOf(set),
      state: tenantWith().state,
    });

    const expected = answered.alpha
      .filter((service) => service._type._id !== 'DataStoreService')
      .map(({ location: _location, ...service }) => service as Entity);
    const byId = (list: Entity[]) =>
      [...list].sort((a, b) => (a._type._id < b._type._id ? -1 : 1));
    expect(byId(merged.alpha.map(({ service }) => service as Entity))).toEqual(
      byId(expected).map((service) =>
        service.nextDescendents
          ? {
              ...service,
              // the descendents are the files of the folder, in the order of their names
              nextDescendents: [...service.nextDescendents].sort((a, b) =>
                a._id < b._id ? -1 : 1
              ),
            }
          : service
      )
    );
  });

  it('knows a service by the _type._id of its file, and not by the name of the file', async () => {
    const merged = await mergeServicesConfig({
      reader: readerOf(files('alpha', { 'whatever.json': typed('session') })),
      state: tenantWith().state,
    });

    expect(merged.alpha.map(({ id }) => id)).toEqual(['session']);
  });

  it('fills the placeholders of a file from the state', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('HOST', 'zion.example.com');

    const merged = await mergeServicesConfig({
      reader: readerOf(
        files('alpha', {
          'baseurl.json': typed('baseurl', { fixedValue: 'https://${HOST}/x' }),
        })
      ),
      state: tenant.state,
    });

    expect((merged.alpha[0].service as Entity).fixedValue).toBe(
      'https://zion.example.com/x'
    );
  });

  describe('a file that cannot be used is a result of its own with its path, and the others are read', () => {
    const refused = async (set: Record<string, string>) => {
      const merged = await mergeServicesConfig({
        reader: readerOf({
          ...files('alpha', { 'good.json': typed('good') }),
          ...set,
        }),
        state: tenantWith().state,
      });
      return merged.alpha;
    };

    it('with no _type._id that is a text, or with a placeholder in it', async () => {
      const reads = await refused({
        ...files('alpha', {
          'a.json': { _id: '' },
          'b.json': { _id: '', _type: { _id: '' } },
          'c.json': { _id: '', _type: { _id: 'x/${HOST}' } },
        }),
      });

      expect(reads.map(({ error }) => Boolean(error))).toEqual([
        true,
        true,
        true,
        false,
      ]);
      expect(reads.slice(0, 3).map(({ id }) => id)).toEqual([
        'realms/alpha/services/a.json',
        'realms/alpha/services/b.json',
        'realms/alpha/services/c.json',
      ]);
    });

    it('that is not JSON, or is a list', async () => {
      const reads = await refused({
        'realms/alpha/services/a.json': '{ not json',
        'realms/alpha/services/b.json': '[]\n',
      });

      expect(reads.map(({ error }) => Boolean(error))).toEqual([
        true,
        true,
        false,
      ]);
    });

    it('that holds a nextDescendents member, because the descendents are the files of the folder', async () => {
      const reads = await refused(
        files('alpha', {
          'a.json': typed('a', { nextDescendents: [descendent('d', 't')] }),
        })
      );

      expect(reads[0].error).toBeInstanceOf(FrodoError);
      expect(reads[0].service).toBeUndefined();
    });

    it.each(NOT_AN_EMPTY_LIST)(
      'that holds a nextDescendents member that is not an empty list (%s), with the message of the refusal and the other files read',
      async (_name, value) => {
        const reads = await refused(
          files('alpha', { 'a.json': typed('a', { nextDescendents: value }) })
        );

        expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['realms/alpha/services/a.json', true],
          ['good', false],
        ]);
        expect(reads[0].service).toBeUndefined();
        expect(reads[0].error).toBeInstanceOf(FrodoError);
        expect(everythingOf(reads[0].error)).toContain(
          'The file realms/alpha/services/a.json holds a nextDescendents member: the next descendents of a service are the files of its folder.'
        );
      }
    );

    it('that holds a nextDescendents member that is not an empty list and has a folder of descendents: the file is the only error, and the folder is not an error of its own', async () => {
      const reads = await refused(
        files('alpha', {
          'b.json': typed('b', { nextDescendents: null }),
          'b/d.json': descendent('d', 't'),
        })
      );

      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/b.json', true],
        ['good', false],
      ]);
    });

    it('that holds a nextDescendents member that is not an empty list and fails an earlier check: it is the earlier check that says so', async () => {
      const reads = await refused(
        files('alpha', {
          'a.json': typed('a/b', { nextDescendents: [descendent('d', 't')] }),
          'b.json': typed('c'),
          'c.json': typed('c', { nextDescendents: [descendent('d', 't')] }),
        })
      );

      // the check of the id comes first, then the check that a service is not in two files, then the member
      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/a.json', true],
        ['c', false],
        ['realms/alpha/services/c.json', true],
        ['good', false],
      ]);
      expect(everythingOf(reads[0].error)).not.toContain('nextDescendents');
      expect(everythingOf(reads[2].error)).toContain(
        'holds the service of the file realms/alpha/services/b.json'
      );
      expect(everythingOf(reads[2].error)).not.toContain('nextDescendents');
    });

    it('that holds a nextDescendents member that is an empty list: the service is read as the file without the member, and the member is not kept', async () => {
      const reads = await refused(
        files('alpha', {
          'a.json': typed('a', { enabled: true, nextDescendents: [] }),
          'b.json': typed('b', { nextDescendents: [] }),
        })
      );

      expect(reads.map(({ id, error }) => [id, error])).toEqual([
        ['a', undefined],
        ['b', undefined],
        ['good', undefined],
      ]);
      expect(reads[0].service).toEqual(typed('a', { enabled: true }));
      expect(reads[1].service).toEqual(typed('b'));
      for (const read of reads) {
        expect(Object.hasOwn(read.service as Entity, 'nextDescendents')).toBe(
          false
        );
      }
    });

    it('that holds a nextDescendents member that is an empty list and a folder of descendents: the descendents of the folder are attached, in the order of their names', async () => {
      const reads = await refused(
        files('alpha', {
          'S.json': typed('S', { nextDescendents: [] }),
          'S/two.json': descendent('two', 't'),
          'S/one.json': descendent('one', 't'),
        })
      );

      expect(reads.map(({ id, error }) => [id, error])).toEqual([
        ['S', undefined],
        ['good', undefined],
      ]);
      expect(reads[0].service).toEqual(
        typed('S', {
          nextDescendents: [descendent('one', 't'), descendent('two', 't')],
        })
      );
    });

    it('that holds the service of a file before it', async () => {
      const reads = await refused(
        files('alpha', { 'a.json': typed('good'), 'b.json': typed('other') })
      );

      // the files are read in the order of their names: the later file of the service is the one that is refused
      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['good', false],
        ['other', false],
        ['realms/alpha/services/good.json', true],
      ]);
    });

    it('whose descendent holds no _id and _type._id that are texts, or is one that another file holds', async () => {
      const reads = await refused({
        ...files('alpha', {
          'a.json': typed('a'),
          'a/one.json': { _id: 'x' },
          'b.json': typed('b'),
          'b/one.json': descendent('d', 't'),
          'b/two.json': descendent('d', 't'),
        }),
      });

      expect(reads.map(({ error }) => Boolean(error))).toEqual([
        true,
        true,
        false,
      ]);
    });

    it('a folder of descendents that has no file of its service, and a folder that holds none', async () => {
      const reads = await refused({
        ...files('alpha', { 'orphan/one.json': descendent('d', 't') }),
        'realms/alpha/services/empty/notes.txt': 'nothing',
      });

      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['good', false],
        ['realms/alpha/services/orphan', true],
      ]);
    });
  });

  it('reads only the files that it uses and only the realm that was asked for', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      'realms/alpha/services/notes.txt': 'not a service',
    });

    const merged = await mergeServicesConfig({
      reader,
      realm: 'bravo',
      state: tenantWith().state,
    });

    expect(Object.keys(merged)).toEqual(['bravo']);
    expect(asked.read).toEqual(['realms/bravo/services/session.json']);
  });

  it('is an error of the realm, and not of the others, when the reader cannot list the folder of its services', async () => {
    const inner = readerOf(goldenFiles());
    const reader = {
      readFile: inner.readFile,
      listDirectory: async (path: string) => {
        if (path === 'realms/alpha/services') throw new Error('cannot list');
        return inner.listDirectory(path);
      },
    };

    const merged = await mergeServicesConfig({
      reader,
      state: tenantWith().state,
    });

    expect(merged.alpha).toHaveLength(1);
    expect(merged.alpha[0].error).toBeInstanceOf(FrodoError);
    expect(merged.bravo.map(({ error }) => error)).toEqual([undefined]);
  });
});

describe('the push', () => {
  const push = (
    tenant: RoutedTenant,
    set: Record<string, string>,
    realm?: string
  ) =>
    pushServicesConfig({ reader: readerOf(set), realm, state: tenant.state });

  it('writes a service with its own PUT, then each descendent with its own PUT, and sends neither the _rev nor the descendents nor location with the service', async () => {
    const tenant = tenantWith();
    const set = files('alpha', {
      'SocialIdentityProviders.json': typed('SocialIdentityProviders', {
        enabled: true,
        location: '/alpha',
      }),
      'SocialIdentityProviders/google.json': descendent(
        'google',
        'googleConfig'
      ),
    });

    const outcomes = await push(tenant, set, 'alpha');

    expect(outcomes).toEqual([{ id: 'alpha/SocialIdentityProviders' }]);
    expect(tenant.seen()).toEqual([
      PUT('alpha', 'SocialIdentityProviders'),
      PUT_DESCENDENT(
        'alpha',
        'SocialIdentityProviders',
        'googleConfig',
        'google'
      ),
    ]);
    expect(writes(tenant)[0].body).toEqual({
      _id: '',
      _type: expect.any(Object),
      enabled: true,
    });
    expect(writes(tenant)[1].body).toMatchObject({
      _id: 'google',
      redirectAfterFormPostURI: '',
    });
  });

  it('writes the services of every realm folder of the file set in the order of the realms and of the file names, and asks the tenant for no realm', async () => {
    const tenant = tenantWith();

    await push(tenant, goldenFiles());

    expect(tenant.seen()).not.toContain(REALMS_ROUTE);
    expect(tenant.seen()[0]).toBe(PUT('alpha', 'SocialIdentityProviders'));
    expect(tenant.seen().at(-1)).toBe(PUT('bravo', 'session'));
  });

  it('puts the realm that the state had back', async () => {
    const tenant = tenantWith();
    tenant.state.setRealm('charlie');

    await push(tenant, goldenFiles());

    expect(tenant.state.getRealm()).toBe('charlie');
  });

  it('never pushes the root realm of a Cloud deployment, and pushes it on ForgeOps', async () => {
    const set = files('root', { 'session.json': typed('session') });
    const cloud = tenantWith();
    const forgeops = tenantWith({}, {}, { deployment: 'forgeops' });

    const onCloud = await push(cloud, set);
    const onForgeops = await push(forgeops, set);

    expect(onCloud).toEqual([]);
    expect(cloud.seen()).toEqual([]);
    expect(onForgeops.map(({ id }) => id)).toEqual(['root/session']);
    expect(forgeops.seen()).toEqual([PUT('/', 'session')]);
  });

  it('sends nothing, and gives no outcome, for a file set that has no realm', async () => {
    const tenant = tenantWith();

    expect(await push(tenant, { 'kba/other.json': '{}' })).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  describe('enabled is sent as the file holds it (the policy of https://github.com/rockcarver/frodo-lib/pull/1264: nothing is stripped, defaulted or retried)', () => {
    it('sends enabled: false as it is, for a service and for a descendent, and none for an entry that has none', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'a.json': typed('a', { enabled: false }),
        'a/d.json': descendent('d', 't', { enabled: false }),
        'b.json': typed('b'),
      });

      await push(tenant, set, 'alpha');

      const [first, second, third] = writes(tenant).map(
        ({ body }) => body as Entity
      );
      expect(first.enabled).toBe(false);
      expect(second.enabled).toBe(false);
      expect(Object.hasOwn(third, 'enabled')).toBe(false);
    });

    it('is a failed outcome with the answer of the tenant when the tenant refuses it with a 400, the other services are still written, nothing throws, and nothing is retried without it', async () => {
      const tenant = tenantWith(
        {},
        {
          [PUT('alpha', 'CorsService')]: {
            status: 400,
            data: { code: 400, message: 'enabled can only be true' },
          },
        }
      );
      const set = files('alpha', {
        'CorsService.json': typed('CorsService', { enabled: false }),
        'baseurl.json': typed('baseurl', { source: 'FIXED_VALUE' }),
        'session.json': typed('session'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/CorsService', true],
        ['alpha/baseurl', false],
        ['alpha/session', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'enabled can only be true'
      );
      expect(
        tenant.seen().filter((line) => line === PUT('alpha', 'CorsService'))
      ).toHaveLength(1);
      expect(writeLines(tenant)).toEqual(['CorsService', 'baseurl', 'session']);
      expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    });
  });

  it('is a failed outcome for the service, with its descendents not written, when the write of the service fails: it is not written atomically, and a failure of a descendent leaves the service written', async () => {
    const tenant = tenantWith(
      {},
      {
        [PUT_DESCENDENT('alpha', 'a', 't', 'bad')]: {
          status: 500,
          data: { message: 'down' },
        },
      }
    );
    const set = files('alpha', {
      'a.json': typed('a'),
      'a/bad.json': descendent('bad', 't'),
      'b.json': typed('b'),
    });

    const outcomes = await push(tenant, set, 'alpha');

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['alpha/a', true],
      ['alpha/b', false],
    ]);
    expect(tenant.seen()).toContain(PUT('alpha', 'a'));
    expect(tenant.seen()).toContain(PUT('alpha', 'b'));
  });

  describe('a file that cannot be used is the error of its outcome, with its path as the id, and the others are written', () => {
    it('with no _type._id, that is not JSON, or that is an orphan folder of descendents', async () => {
      const tenant = tenantWith();
      const set = {
        ...files('alpha', {
          'a.json': { _id: '' },
          'good.json': typed('good'),
          'orphan/d.json': descendent('d', 't'),
        }),
        'realms/alpha/services/broken.json': '{',
      };

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/a.json', true],
        ['realms/alpha/services/broken.json', true],
        ['alpha/good', false],
        ['realms/alpha/services/orphan', true],
      ]);
      expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
    });
  });

  describe('a service file whose nextDescendents member is an empty list is pushed as if the member were absent, and any other value is refused', () => {
    /** Push two file sets to two tenants, and give back what each tenant saw, request by request, with the outcomes. */
    const pushBoth = async (
      withMember: Record<string, string>,
      withoutMember: Record<string, string>
    ) => {
      // a tenant is the adapter of axios, of which there is one at a time: each push goes to the tenant that was made last
      const first = tenantWith();
      const outcomesWith = await push(first, withMember, 'alpha');
      const second = tenantWith();
      const outcomesWithout = await push(second, withoutMember, 'alpha');
      return { first, second, outcomesWith, outcomesWithout };
    };

    it('sends the same requests with the same bodies as the file without the member, request by request, and no body holds the member', async () => {
      const { first, second, outcomesWith, outcomesWithout } = await pushBoth(
        files('alpha', {
          'a.json': typed('a', {
            enabled: true,
            fixedValue: 'x',
            nextDescendents: [],
          }),
          'b.json': typed('b', { nextDescendents: [] }),
        }),
        files('alpha', {
          'a.json': typed('a', { enabled: true, fixedValue: 'x' }),
          'b.json': typed('b'),
        })
      );

      expect(outcomesWith).toEqual([{ id: 'alpha/a' }, { id: 'alpha/b' }]);
      expect(outcomesWith).toEqual(outcomesWithout);
      expect(first.seen()).toEqual([PUT('alpha', 'a'), PUT('alpha', 'b')]);
      expect(first.requests()).toEqual(second.requests());
      expect(first.requests()).toHaveLength(2);
      for (const { body } of first.requests()) {
        expect(Object.hasOwn(body as Entity, 'nextDescendents')).toBe(false);
      }
      expect(writes(first)[0].body).toEqual({
        _id: '',
        _type: expect.any(Object),
        enabled: true,
        fixedValue: 'x',
      });
    });

    it('writes the descendents of the folder of the service as the file without the member does, each with its own PUT, in the order of the names', async () => {
      const { first, second, outcomesWith, outcomesWithout } = await pushBoth(
        files('alpha', {
          'S.json': typed('S', { nextDescendents: [] }),
          'S/google.json': descendent('google', 'googleConfig'),
          'S/apple.json': descendent('apple', 'appleConfig'),
        }),
        files('alpha', {
          'S.json': typed('S'),
          'S/google.json': descendent('google', 'googleConfig'),
          'S/apple.json': descendent('apple', 'appleConfig'),
        })
      );

      expect(outcomesWith).toEqual([{ id: 'alpha/S' }]);
      expect(outcomesWith).toEqual(outcomesWithout);
      expect(first.seen()).toEqual([
        PUT('alpha', 'S'),
        PUT_DESCENDENT('alpha', 'S', 'appleConfig', 'apple'),
        PUT_DESCENDENT('alpha', 'S', 'googleConfig', 'google'),
      ]);
      expect(first.requests()).toEqual(second.requests());
      expect(writes(first)[1].body).toMatchObject({ _id: 'apple' });
      expect(writes(first)[2].body).toMatchObject({ _id: 'google' });
    });

    it('is the same for every realm folder of the file set, and for a file in the layout of the pull', async () => {
      const golden = goldenFiles();
      const withMember = Object.fromEntries(
        Object.entries(golden).map(([path, content]) => {
          // a file of a service (not a file of a descendent: those are in a folder below) holds the empty member
          const isService = /^realms\/[^/]+\/services\/[^/]+\.json$/.test(path);
          return [
            path,
            isService
              ? file({ ...JSON.parse(content), nextDescendents: [] })
              : content,
          ];
        })
      );
      const first = tenantWith();
      const outcomesWith = await push(first, withMember);
      const second = tenantWith();
      const outcomesWithout = await push(second, golden);

      expect(outcomesWith.filter(({ error }) => error)).toEqual([]);
      expect(outcomesWith).toEqual(outcomesWithout);
      expect(first.requests()).toEqual(second.requests());
      expect(writes(first).length).toBeGreaterThan(5);
    });

    it.each(NOT_AN_EMPTY_LIST)(
      'refuses any other value (%s) as its error, with the message of the refusal, and writes the other services',
      async (_name, value) => {
        const tenant = tenantWith();
        const set = files('alpha', {
          'a.json': typed('a', { nextDescendents: value }),
          'good.json': typed('good'),
        });

        const outcomes = await push(tenant, set, 'alpha');

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['realms/alpha/services/a.json', true],
          ['alpha/good', false],
        ]);
        expect(everythingOf(outcomes[0].error)).toContain(
          'The file realms/alpha/services/a.json holds a nextDescendents member: the next descendents of a service are the files of its folder.'
        );
        expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
      }
    );

    it('refuses any other value together with a folder of descendents, and sends nothing of the service or of the folder', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'a.json': typed('a', { nextDescendents: null }),
        'a/d.json': descendent('d', 't'),
        'b.json': typed('b', { nextDescendents: [descendent('d', 't')] }),
        'b/d.json': descendent('d', 't'),
        'good.json': typed('good', { nextDescendents: [] }),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/a.json', true],
        ['realms/alpha/services/b.json', true],
        ['alpha/good', false],
      ]);
      expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
    });
  });

  describe('an id that would reach the tenant as more than one segment of a path, a query or an escape is the error of its file, with nothing sent for it', () => {
    it.each(BAD_IDS)('for the _type._id of a service: %j', async (bad) => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'bad.json': typed(bad),
        'good.json': typed('good'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/bad.json', true],
        ['alpha/good', false],
      ]);
      expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
    });

    it.each(BAD_IDS)('for the _id of a next descendent: %j', async (bad) => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'S.json': typed('S'),
        'S/d.json': descendent(bad, 't'),
        'good.json': typed('good'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/services/S.json', true],
        ['alpha/good', false],
      ]);
      expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
    });

    it.each(BAD_IDS)(
      'for the _type._id of a next descendent: %j',
      async (bad) => {
        const tenant = tenantWith();
        const set = files('alpha', {
          'S.json': typed('S'),
          'S/d.json': descendent('d', bad),
          'good.json': typed('good'),
        });

        const outcomes = await push(tenant, set, 'alpha');

        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          ['realms/alpha/services/S.json', true],
          ['alpha/good', false],
        ]);
        expect(tenant.seen()).toEqual([PUT('alpha', 'good')]);
      }
    );

    it('keeps the ids that a tenant has: a name with a blank inside, a dot inside, a hyphen and a colon', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'a.json': typed('Neo Portal'),
        'b.json': typed('a.b-c_d:e'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(tenant.seen()).toEqual([
        PUT('alpha', 'Neo Portal'),
        PUT('alpha', 'a.b-c_d:e'),
      ]);
    });
  });

  describe('the refusal of an id, its message and what else is refused or kept', () => {
    it('never names the id in the error of the outcome, for each of the three places', async () => {
      const marker = 'zz-marker?x';
      const sets = [
        files('alpha', { 'S.json': typed(marker) }),
        files('alpha', {
          'S.json': typed('S'),
          'S/d.json': descendent(marker, 't'),
        }),
        files('alpha', {
          'S.json': typed('S'),
          'S/d.json': descendent('d', marker),
        }),
      ];

      for (const set of sets) {
        const tenant = tenantWith();

        const outcomes = await push(tenant, set, 'alpha');

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].error).toBeDefined();
        expect(reachableTextOf(outcomes)).not.toContain('zz-marker');
        expect(tenant.seen()).toEqual([]);
      }
    });

    it('refuses a next descendent that holds no _type._id with its own sentence', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'S.json': typed('S'),
        'S/d.json': { _id: 'd' },
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes).toHaveLength(1);
      expect(everythingOf(outcomes[0].error)).toContain(
        'holds no _id and _type._id that are texts'
      );
      expect(tenant.seen()).toEqual([]);
    });

    it('refuses the _type._id of a service that has a folder of descendents, and writes nothing of it', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'S.json': typed('a/b'),
        'S/d.json': descendent('d', 't'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([true]);
      expect(tenant.seen()).toEqual([]);
    });

    it('writes two next descendents with one _id and two types, and refuses two with one _id and one type', async () => {
      const tenant = tenantWith();
      const set = files('alpha', {
        'S.json': typed('S'),
        'S/a.json': descendent('x', 't1'),
        'S/b.json': descendent('x', 't2'),
      });

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(tenant.seen()).toEqual([
        PUT('alpha', 'S'),
        PUT_DESCENDENT('alpha', 'S', 't1', 'x'),
        PUT_DESCENDENT('alpha', 'S', 't2', 'x'),
      ]);
      const twice = tenantWith();
      const refused = await push(
        twice,
        files('alpha', {
          'S.json': typed('S'),
          'S/a.json': descendent('x', 't1'),
          'S/b.json': descendent('x', 't1'),
        }),
        'alpha'
      );
      expect(refused.map(({ error }) => Boolean(error))).toEqual([true]);
      expect(twice.seen()).toEqual([]);
    });

    it.each(['__proto__', 'toString', 'constructor'])(
      'writes a service whose id is %s, and refuses a folder of descendents with that name that has no file of its service',
      async (id) => {
        const written = tenantWith();
        const outcomes = await push(
          written,
          files('alpha', {
            [`${id}.json`]: typed(id),
            'other.json': typed('other'),
          }),
          'alpha'
        );
        expect(outcomes.filter(({ error }) => error)).toEqual([]);
        expect([...written.seen()].sort()).toEqual(
          [PUT('alpha', id), PUT('alpha', 'other')].sort()
        );

        const orphan = tenantWith();
        const refused = await push(
          orphan,
          files('alpha', { [`${id}/d.json`]: descendent('d', 't') }),
          'alpha'
        );
        expect(refused.map(({ error }) => Boolean(error))).toEqual([true]);
        expect(orphan.seen()).toEqual([]);
      }
    );
  });

  describe('a reader that fails with the error of a request leaves nothing of the request in what the push gives back', () => {
    const TOKEN = 'SECRET-TOKEN-XYZ';
    const BODY = 'SECRET-BODY';
    /** The error that a reader on a remote store throws: the request of axios, with its headers and its body. */
    const requestError = () =>
      new AxiosError('remote store failed', 'ERR_BAD_RESPONSE', {
        headers: new AxiosHeaders({ Authorization: `Bearer ${TOKEN}` }),
        url: 'https://store.example.com/files',
        method: 'get',
        data: JSON.stringify({ body: BODY }),
      } as never);
    const SET = files('alpha', {
      'S.json': typed('S'),
      'S/d.json': descendent('d', 't'),
      'T.json': typed('T'),
      'orphan/d.json': descendent('d', 't'),
    });
    const failingAt = (
      op: 'list' | 'read',
      path: string,
      thrown: unknown[]
    ) => {
      const inner = readerOf(SET);
      const fail = (): never => {
        const error = requestError();
        thrown.push(error);
        throw error;
      };
      return {
        listDirectory: async (at: string) =>
          op === 'list' && at === path ? fail() : inner.listDirectory(at),
        readFile: async (at: string) =>
          op === 'read' && at === path ? fail() : inner.readFile(at),
      };
    };
    const leaks = (shown: unknown) =>
      [TOKEN, BODY, 'Bearer'].filter((canary) =>
        reachableTextOf(shown).includes(canary)
      );

    it.each([
      [
        'the folder of the services of the realm',
        'list',
        'realms/alpha/services',
      ],
      [
        'the folder of the descendents of a service',
        'list',
        'realms/alpha/services/S',
      ],
      [
        'a folder of descendents that has no file of its service',
        'list',
        'realms/alpha/services/orphan',
      ],
      ['the file of a service', 'read', 'realms/alpha/services/T.json'],
      ['the file of a descendent', 'read', 'realms/alpha/services/S/d.json'],
    ] as const)('when it cannot list or read %s', async (_name, op, path) => {
      const tenant = tenantWith();
      const thrown: unknown[] = [];

      const outcomes = await pushServicesConfig({
        reader: failingAt(op, path, thrown),
        realm: 'alpha',
        state: tenant.state,
      });

      // the control: the error as the reader threw it holds the token and the body, so that the check below can fail
      expect(thrown).toHaveLength(1);
      expect(leaks(thrown[0])).toEqual([TOKEN, BODY, 'Bearer']);
      expect(outcomes.some(({ error }) => error)).toBe(true);
      expect(leaks(outcomes)).toEqual([]);
      expect(
        outcomes.some(
          ({ error }) =>
            error !== undefined &&
            everythingOf(error).includes('remote store failed')
        )
      ).toBe(true);
    });

    it('when it cannot list the folder of the realms: the push rejects with the error, without the request', async () => {
      const tenant = tenantWith();
      const thrown: unknown[] = [];

      const rejection = await pushServicesConfig({
        reader: failingAt('list', 'realms', thrown),
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(leaks(thrown[0])).toEqual([TOKEN, BODY, 'Bearer']);
      expect(rejection).toBeInstanceOf(Error);
      expect(leaks(rejection)).toEqual([]);
      expect(everythingOf(rejection)).toContain('remote store failed');
    });
  });

  it('gives the error of a realm that is not a name as its outcome, and sends no request for it', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, goldenFiles(), '..');

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(tenant.seen()).toEqual([]);
  });

  describe('the check of the ESVs that a service names', () => {
    const SCOPE = 'fr:am:* fr:idm:* fr:idc:esv:read';
    const page = (ids: string[]) => ({
      result: ids.map((id) => ({
        _id: id,
        loaded: true,
        useInPlaceholders: true,
      })),
      resultCount: ids.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    });
    const esvTenant = (held: string[]) =>
      tenantWith(
        {},
        {
          'GET /environment/variables': { data: page(held) },
          'GET /environment/secrets': { data: page([]) },
        },
        { scope: SCOPE }
      );
    const set = files('alpha', {
      'named.json': typed('named', { note: '&{esv.example.name}' }),
      'inDescendent.json': typed('inDescendent'),
      'inDescendent/d.json': descendent('d', 't', {
        note: '&{esv.example.name}',
      }),
      'plain.json': typed('plain'),
    });

    it('refuses the service that names an ESV that the tenant does not hold, in its own file or in the file of a descendent, and writes the other services', async () => {
      const tenant = esvTenant([]);

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/inDescendent', true],
        ['alpha/named', true],
        ['alpha/plain', false],
      ]);
      expect(
        (outcomes[1].error as FrodoError & { originalErrors: FrodoError[] })
          .originalErrors[0].code
      ).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(writeLines(tenant)).toEqual(['plain']);
    });

    it('writes all of them when the tenant holds the ESV', async () => {
      const tenant = esvTenant(['esv-example-name']);

      const outcomes = await push(tenant, set, 'alpha');

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(writeLines(tenant)).toEqual([
        'inDescendent',
        'inDescendent/t/d',
        'named',
        'plain',
      ]);
    });

    it('asks for no ESV when no service names one', async () => {
      const tenant = esvTenant([]);

      await push(
        tenant,
        files('alpha', { 'plain.json': typed('plain') }),
        'alpha'
      );

      expect(
        tenant.seen().filter((line) => line.includes('/environment/'))
      ).toEqual([]);
    });
  });
});

/**
 * Secrets: the services are not touched by the helper that knows the names of the members that hold a secret
 * (https://github.com/rockcarver/frodo-lib/issues/1303), because neither the pull nor the push of a service calls it. That is safe
 * only while no service holds a clear text in a member that is named like a secret, so the walk below pins it on every service
 * object that the repository keeps: the golden folder of the services and the recordings of the service operations. A member
 * whose name ends with `secret`, `password`, `passphrase`, `privatekey` or `apikey` must be empty, or hold a reference
 * (`&{...}`, `${...}`), or an object whose `$string` or `$bool` is one. The two members that are the name of a journey and not a
 * secret (`resetPassword` and `updatePassword` of the user self-service) are the ones that the list below allows.
 */
describe('no service object that the repository keeps holds a secret in the clear', () => {
  const SECRET_NAME = /(secret|password|passphrase|privatekey|apikey)$/i;
  const NAMES_OF_JOURNEYS = ['resetPassword', 'updatePassword'];
  const isReference = (value: string) =>
    value === '' || /^(&|\$)\{.*\}$/s.test(value);

  /** The places (as paths, never the value) of a member named like a secret that holds a clear text. */
  function clearTexts(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) {
      return value.flatMap((item, index) =>
        clearTexts(item, `${path}[${index}]`)
      );
    }
    if (typeof value !== 'object' || value === null) return [];
    return Object.entries(value).flatMap(([name, member]) => {
      const here = path === '' ? name : `${path}.${name}`;
      if (SECRET_NAME.test(name) && !NAMES_OF_JOURNEYS.includes(name)) {
        const holder =
          typeof member === 'object' &&
          member !== null &&
          !Array.isArray(member)
            ? Object.values(member)
            : [member];
        const clear = holder.some(
          (item) => typeof item === 'string' && !isReference(item)
        );
        return clear
          ? [here, ...clearTexts(member, here)]
          : clearTexts(member, here);
      }
      return clearTexts(member, here);
    });
  }

  it('finds the member of a made-up service that holds a clear text, and not one that holds a reference, null or nothing', () => {
    expect(
      clearTexts({
        a: { bindPassword: 'hunter2' },
        b: { clientSecret: { $string: 'hunter2' } },
        c: { bindPassword: { $string: '&{am.stores.user.password}' } },
        d: { bindPassword: null, clientSecret: '', apiKey: '${KEY}' },
        e: { updatePassword: 'UpdatePassword' },
      })
    ).toEqual(['a.bindPassword', 'b.clientSecret']);
  });

  it('holds for the services of the golden folder and for every file that a pull of them writes', () => {
    const texts = Object.values(goldenFiles()).map((text) => JSON.parse(text));

    expect(clearTexts(ENTITIES)).toEqual([]);
    expect(texts.flatMap((text) => clearTexts(text))).toEqual([]);
  });

  it('holds for every service and next descendent in the recordings of the service operations', () => {
    const recordings = join(
      fileURLToPath(new URL('../test/mock-recordings', import.meta.url)),
      'ServiceOps_4015860032'
    );
    const hars: string[] = [];
    const walk = (folder: string) => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith('.har')) hars.push(path);
      }
    };
    walk(recordings);

    const found = hars.flatMap((har) =>
      (
        JSON.parse(readFileSync(har, 'utf8')).log.entries as {
          response: { content: { text?: string } };
        }[]
      ).flatMap(({ response }) => {
        try {
          return clearTexts(JSON.parse(response.content.text ?? ''));
        } catch {
          return [];
        }
      })
    );

    expect(hars.length).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });
});
