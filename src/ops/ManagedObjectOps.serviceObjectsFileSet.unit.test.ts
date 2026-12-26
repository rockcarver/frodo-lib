/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ManagedObjectOps.serviceObjectsFileSet
 *
 * The service objects as a file set: managed objects that a search finds, one file for each in the folder
 * `service-objects/<managed object type>`. A pull takes the searches from the caller (the selection), asks the tenant once for each
 * and writes the object that each found; a push writes every file of the file set.
 *
 * - The split is pure: the files are the golden ones, byte for byte, and what cannot be written is a finding.
 * - The pull sends one query for each search, in the order of the selection, with the value escaped in the filter, and sends
 *   nothing for a search that is refused. The selection is read once and only by its own members.
 * - The merge reads the `.json` files of each folder of a type; the id is the `_id` of the file.
 * - The push sends one PUT for each file, without `_rev` and the `_refProperties` of the object itself.
 * - The descriptor says what the type is, and that its pull needs a selection.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix-<n>.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { FrodoLib } from '../lib/FrodoLib';
import {
  listAnswer,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { readLiteralAfter } from '../test/utils/QueryFilterLiteral';
import { nameInFolder } from '../utils/FileSetPathUtils';
import {
  createMemoryFileSetReader,
  type FileSetEntry,
  type FileSetReader,
} from '../utils/FileSetUtils';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { FrodoError } from './FrodoError';
import {
  mergeServiceObjectsConfig,
  pullServiceObjectsConfig,
  pushServiceObjectsConfig,
  serviceObjectsConfigType,
  splitServiceObjectsConfig,
} from './ManagedObjectOps';
import { type ServiceObjectsSelection } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/service-objects', import.meta.url)
);
const FOLDER = 'service-objects';

/** The selection of the golden set. */
const selection = (): ServiceObjectsSelection =>
  JSON.parse(readFileSync(join(GOLDEN, 'select.json'), 'utf8'));

/** The answer of the tenant to the query of a type, for the golden set. */
const goldenAnswer = (type: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(GOLDEN, 'answers', `${type}.json`), 'utf8'));

/** A page of a query that holds the objects given and no more. */
const page = (...result: unknown[]) => ({
  result,
  resultCount: result.length,
  pagedResultsCookie: null as string,
});

/** An object of a tenant, with the id given. */
const objectOf = (id: string, members: Record<string, unknown> = {}) => ({
  _id: id,
  _rev: `${id}-rev`,
  ...members,
});

/** A tenant that answers the query of each type with the page given. */
const tenantWithPages = (pages: Record<string, unknown>): RoutedTenant =>
  routedTenant(
    Object.fromEntries(
      Object.entries(pages).map(([type, data]) => [
        `GET /openidm/managed/${type}?*`,
        { data: data as never },
      ])
    )
  );

/** A tenant that takes every write of a managed object, and answers the ESV lists as empty. */
const writingTenant = (
  scope?: string,
  routes: Parameters<typeof routedTenant>[0] = {}
): RoutedTenant =>
  routedTenant(
    {
      'PUT /openidm/managed/*': ({ body }) => ({ data: body as never }),
      'GET /environment/variables': listAnswer(),
      'GET /environment/secrets': listAnswer(),
      ...routes,
    },
    scope ? { scope } : {}
  );

const puts = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method === 'PUT');

/** The query filter of a request, decoded. */
const filterOf = (path: string): string =>
  decodeURIComponent(/_queryFilter=([^&]*)/.exec(path)[1]);

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** A search by the user name, the plainest one. */
const byName = (searchValue: string, extra: Record<string, unknown> = {}) => ({
  searchField: 'userName',
  searchValue,
  ...extra,
});

const pullOf = (
  select: unknown,
  tenant: RoutedTenant = tenantWithPages({ alpha_user: page(objectOf('a')) })
) =>
  pullServiceObjectsConfig({
    select: select as ServiceObjectsSelection,
    state: tenant.state,
  });

const pathsOf = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map(({ path }) => path);

const findingsOf = (result: {
  findings: { kind: string; id?: string; message: string }[];
}) => result.findings.map(({ kind, id, message }) => [kind, id, message]);

describe('the split of the service objects', () => {
  const read = (
    type: string,
    searchValue: string,
    answer: unknown,
    overrides?: Record<string, unknown>
  ) => ({ type, searchValue, answer, overrides });

  it('gives the golden file set byte for byte, with no owned folder: `_rev` kept, the modified properties left out, `${` escaped, the overrides live', () => {
    const select = selection();
    const result = splitServiceObjectsConfig({
      reads: Object.entries(select).flatMap(([type, searches]) =>
        searches.map((search) =>
          read(type, search.searchValue, goldenAnswer(type), search.overrides)
        )
      ),
    });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('writes the overrides after the escaping: a `${NAME}` in an override stays a placeholder, one of the tenant does not', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read(
          'alpha_user',
          'a',
          page(objectOf('a', { description: '${OF_THE_TENANT}' })),
          { password: '${OF_THE_CALLER}' }
        ),
      ],
    });

    const [{ content }] = result.fileSet.files;
    expect(content).toContain('"password": "${OF_THE_CALLER}"');
    expect(content).toContain('"description": "\\\\${OF_THE_TENANT}"');
  });

  it('keeps `_rev` at every depth and leaves out the modified properties', () => {
    const [{ content }] = splitServiceObjectsConfig({
      reads: [
        read(
          'alpha_user',
          'a',
          page(
            objectOf('a', {
              lastModifiedDate: 'x',
              createdBy: 'y',
              nested: { _rev: 'nested-rev', lastChanged: 'z', kept: true },
            })
          )
        ),
      ],
    }).fileSet.files;

    expect(JSON.parse(content)).toEqual({
      _id: 'a',
      _rev: 'a-rev',
      nested: { _rev: 'nested-rev', kept: true },
    });
  });

  it.each([
    ['none', page(), '0 entries found, expected 1'],
    ['two', page(objectOf('a'), objectOf('b')), '2 entries found, expected 1'],
    [
      'one with a cookie',
      { ...page(objectOf('a')), pagedResultsCookie: 'more' },
      '1 or more entries found, expected 1',
    ],
    [
      'an answer without a result',
      { resultCount: 1 },
      'the answer of the search holds no list of entries',
    ],
    [
      'no answer',
      undefined,
      'the answer of the search holds no list of entries',
    ],
    [
      'an entry that is no object',
      page('a'),
      'the entry that was found is not an object that holds an id that is a text',
    ],
    [
      'an entry without an id',
      page({ name: 'x' }),
      'the entry that was found is not an object that holds an id that is a text',
    ],
  ])(
    'writes no file and gives one finding for %s',
    (_what, answer, message) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'svc', answer)],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(findingsOf(result)).toEqual([
        ['unreadable', 'alpha_user/svc', message],
      ]);
    }
  );

  it('keeps the first of two searches of a type that have one file, also when the values differ only in case', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'svc', page(objectOf('a'))),
        read('alpha_user', 'svc', page(objectOf('b'))),
        read('alpha_user', 'SVC', page(objectOf('c'))),
      ],
    });

    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_user/svc.json`]);
    expect(JSON.parse(result.fileSet.files[0].content)._id).toBe('a');
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha_user/svc',
        firstId: 'alpha_user/svc',
        message: 'another search has the same file',
      },
      {
        kind: 'collision',
        id: 'alpha_user/SVC',
        firstId: 'alpha_user/svc',
        message: 'another search has the same file',
      },
    ]);
  });

  it('takes two types whose folders differ only in case for one folder: the first keeps it', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'a', page(objectOf('a'))),
        read('ALPHA_USER', 'b', page(objectOf('b'))),
      ],
    });

    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_user/a.json`]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'ALPHA_USER/b',
        firstId: 'alpha_user/a',
        message: 'another search has the same file',
      },
    ]);
  });

  it('does not let a search that found nothing take a file name', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'svc', page()),
        read('alpha_user', 'svc', page(objectOf('b'))),
      ],
    });

    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_user/svc.json`]);
    expect(findingsOf(result)).toEqual([
      ['unreadable', 'alpha_user/svc', '0 entries found, expected 1'],
    ]);
  });

  it('names a file from the value as one name of a file, and shortens a long one with a checksum of the whole value', () => {
    const long = 'a'.repeat(300);
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'a/b', page(objectOf('1'))),
        read('alpha_user', `${long}1`, page(objectOf('2'))),
        read('alpha_user', `${long}2`, page(objectOf('3'))),
      ],
    });

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual(
      [
        `${FOLDER}/alpha_user/a%2Fb.json`,
        `${FOLDER}/alpha_user/${nameInFolder(`${long}1`)}.json`,
        `${FOLDER}/alpha_user/${nameInFolder(`${long}2`)}.json`,
      ].sort()
    );
    expect(new Set(pathsOf(result)).size).toBe(3);
  });

  it('gives a finding of a search that was not made as it is, with no id when the search has no type', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        { failure: { kind: 'refused', message: 'the selection' } },
        { type: 'alpha_user', failure: { kind: 'refused', message: 'a type' } },
        {
          type: 'alpha_user',
          searchValue: 'x',
          failure: { kind: 'unreadable', message: 'a value' },
        },
      ],
    });

    expect(result.findings).toEqual([
      { kind: 'refused', message: 'the selection' },
      { kind: 'refused', id: 'alpha_user', message: 'a type' },
      { kind: 'unreadable', id: 'alpha_user/x', message: 'a value' },
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  const CLEAR = 'CLEAR-SECRET-CANARY';
  const answerWith = (members: Record<string, unknown>) =>
    page(objectOf('a', members));

  it.each([
    ['a password of the tenant', { password: CLEAR }, 'password'],
    ['a password that is a list', { password: [CLEAR] }, 'password[0]'],
    ['a password that is an object', { password: { v: CLEAR } }, 'password.v'],
    ['a secret name in another case', { API_Key: CLEAR }, 'API_Key'],
    ['a secret below a list', { list: [{ token: CLEAR }] }, 'list[0].token'],
    ['a secret below an object', { a: { b: { secret: CLEAR } } }, 'a.b.secret'],
    ['a property of a connector', { refreshToken: CLEAR }, 'refreshToken'],
    ['a text in such a list', { credentials: [CLEAR] }, 'credentials[0]'],
    [
      'a text deeper down such a member',
      { credentials: [{ v: CLEAR }] },
      'credentials[0].v',
    ],
    ['a property named like a password', { dbPassword: CLEAR }, 'dbPassword'],
  ])(
    'writes a variable for %s, says so, and names the place and never the value',
    (_what, members, place) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'a', answerWith(members))],
      });

      const [{ content }] = result.fileSet.files;
      const [variable] = /SERVICE_OBJECTS_ALPHA_USER_A_[A-Z0-9_]+/.exec(
        content
      );
      expect(findingsOf(result)).toEqual([
        [
          'notice',
          'alpha_user/a',
          `The value of ${place} is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name.`,
        ],
      ]);
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    }
  );

  it.each([
    ['a password', { password: 1234 }, 'password'],
    ['a property of a connector', { jwtKey: 40291377 }, 'jwtKey'],
    [
      'a number deeper down such a member',
      { credentials: { pin: [40291377] } },
      'credentials.pin[0]',
    ],
  ])(
    'writes no file for %s that is a number, which no variable can stand for',
    (_what, members, place) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'a', answerWith(members))],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(findingsOf(result)).toEqual([
        [
          'refused',
          'alpha_user/a',
          `No file is written for it: the value of ${place} is a number, and a variable cannot stand for a secret that is a number.`,
        ],
      ]);
    }
  );

  it.each([
    ['a password that is a flag', { password: false }],
    ['a flag below a secret', { credentials: { password: false } }],
    ['a reference of the platform', { password: '&{esv.x}' }],
    ['a placeholder that is text of the tenant', { password: '${X}' }],
  ])('writes %s as it is, and says nothing', (_what, members) => {
    const result = splitServiceObjectsConfig({
      reads: [read('alpha_user', 'a', answerWith(members))],
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
    expect(result.fileSet.files[0].content).not.toMatch(/SERVICE_OBJECTS_/);
  });

  it.each([
    [
      'at the top of a member',
      { answer: { $crypto: { type: 'x', value: { data: CLEAR } } } },
      'answer.$crypto',
    ],
    [
      'in a list',
      { kbaInfo: [{ answer: { $crypto: { value: { data: CLEAR } } } }] },
      'kbaInfo[0].answer.$crypto',
    ],
    [
      'with other members beside it',
      { other: { $crypto: {}, name: CLEAR } },
      'other.$crypto',
    ],
  ])(
    'writes no file for an encrypted value of the tenant %s',
    (_what, members, place) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'a', answerWith(members))],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(findingsOf(result)).toEqual([
        [
          'refused',
          'alpha_user/a',
          `it holds an encrypted value at ${place}, which is never written to a file`,
        ],
      ]);
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    }
  );

  it.each([
    ['a placeholder of an override', { password: '${PWD}' }],
    ['a placeholder of Base64', { password: '${BASE64:PWD}' }],
    ['a placeholder with a dot and a dash', { secret: '${a.b-c}' }],
    ['a placeholder with a space', { secret: '${A B}' }],
  ])('writes the file with %s for a secret', (_what, overrides) => {
    const result = splitServiceObjectsConfig({
      reads: [
        read(
          'alpha_user',
          'a',
          answerWith({ password: CLEAR, secret: CLEAR }),
          { password: '${P}', secret: '${S}', ...overrides }
        ),
      ],
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
    expect(result.fileSet.files[0].content).not.toContain(CLEAR);
  });

  it.each([
    ['a text beside the placeholder', 'x${PWD}'],
    ['two placeholders', '${A}${B}'],
    ['a text', 'OVERRIDE-CLEAR'],
  ])(
    'writes a variable for an override that is %s, and says so',
    (_what, password) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'a', answerWith({}), { password })],
      });

      expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
      const [{ content }] = result.fileSet.files;
      expect(JSON.parse(content).password).toMatch(
        /^\$\{SERVICE_OBJECTS_ALPHA_USER_A_PASSWORD_[0-9A-F]{8}\}$/
      );
      expect(content).not.toContain(password);
    }
  );

  it.each([
    ['an empty list', { credentials: [] }],
    ['a flag', { passphrase: false }],
    ['a list of nothing', { authToken: [true, null, ''] }],
    ['an object without a text or a number', { credentials: { used: false } }],
  ])(
    'writes a file for %s at a name that is a secret only when it holds a text or a number',
    (_what, members) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'a', answerWith(members))],
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(1);
    }
  );

  it('writes a file for a secret that is not there, `null` or empty, and for a property that only holds the word', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read(
          'alpha_user',
          'a',
          answerWith({
            password: null,
            secret: '',
            tokenType: 'bearer',
            headerPassword: 'kept',
          })
        ),
      ],
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });

  it.each([
    ['a slash', 'a/b', 'its id is not an id of this type'],
    ['two dots', '..', 'its id is not an id of this type'],
    ['a placeholder of the tenant', 'x${A}y', 'its id'],
  ])(
    'writes no file for an object whose `_id` holds %s, which a push would refuse',
    (_what, id, message) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'v', page(objectOf(id)))],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
      expect(result.findings[0].id).toBe('alpha_user/v');
      expect(result.findings[0].message).toContain(message);
    }
  );

  it.each([
    ['is a number', 5, 'its id is not a text'],
    ['is a placeholder', '${ID}', 'its id'],
    ['is empty', '', 'its id is not an id of this type'],
  ])(
    'checks the `_id` that the file holds: an override whose `_id` %s writes no file',
    (_what, _id, message) => {
      const result = splitServiceObjectsConfig({
        reads: [read('alpha_user', 'v', page(objectOf('a')), { _id })],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(result.findings[0].message).toContain(message);
    }
  );

  it('writes one file for an object that two searches of a type found, and a collision for the later one', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'svc', page(objectOf('u1'))),
        read('alpha_user', 'svc@example.com', page(objectOf('u1'))),
        read('alpha_user', 'other', page(objectOf('U1'))),
        read('bravo_user', 'svc', page(objectOf('u1'))),
      ],
    });

    expect(pathsOf(result)).toEqual([
      `${FOLDER}/alpha_user/other.json`,
      `${FOLDER}/alpha_user/svc.json`,
      `${FOLDER}/bravo_user/svc.json`,
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha_user/svc@example.com',
        firstId: 'alpha_user/svc',
        message: 'another search found the same object',
      },
    ]);
  });

  it('does not let an object that has no file count as found', () => {
    const result = splitServiceObjectsConfig({
      reads: [
        read('alpha_user', 'a', page(objectOf('u1', { password: 1234 }))),
        read('alpha_user', 'b', page(objectOf('u1'))),
      ],
    });

    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_user/b.json`]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
  });

  it('does not change what it is given', () => {
    const reads = [
      read('alpha_user', 'a', page(objectOf('a', { x: '${y}' })), {
        nested: { z: 1 },
      }),
    ];
    const before = JSON.stringify(reads);

    splitServiceObjectsConfig({ reads });

    expect(JSON.stringify(reads)).toBe(before);
  });
});

describe('the pull of the service objects', () => {
  it('gives the golden file set, with one query for each search, in the order of the selection', async () => {
    const tenant = tenantWithPages({
      alpha_user: goldenAnswer('alpha_user'),
      alpha_role: goldenAnswer('alpha_role'),
    });

    const result = await pullOf(selection(), tenant);

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([
      'GET /openidm/managed/alpha_user?_queryFilter=userName%20eq%20%22svc.zion%22&_pageSize=1000&_fields=userName,givenName,sn,mail,authzRoles',
      'GET /openidm/managed/alpha_role?_queryFilter=name%20eq%20%22Operators%22&_pageSize=1000&_fields=name,description',
    ]);
  });

  it('asks for every property (`*`) when a search names no fields, and takes a list of fields that holds `*`, a path and none', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    await pullOf(
      {
        alpha_user: [
          byName('one'),
          byName('two', { fields: ['*_ref', 'manager/*', '/userName'] }),
          byName('three', { fields: [] }),
        ],
      },
      tenant
    );

    expect(tenant.seen().map((line) => line.split('&_fields=')[1])).toEqual([
      '*',
      '*_ref,manager/*,/userName',
      '',
    ]);
  });

  it('gives one finding and no file for a search that fails, with the status, and still asks the others', async () => {
    const tenant = routedTenant({
      'GET /openidm/managed/alpha_user?*': {
        status: 403,
        data: { message: 'secret text of the tenant' },
      },
      'GET /openidm/managed/alpha_role?*': { data: page(objectOf('r')) },
    });

    const result = await pullOf(
      { alpha_user: [byName('a')], alpha_role: [byName('b')] },
      tenant
    );

    expect(findingsOf(result)).toEqual([
      ['unreadable', 'alpha_user/a', 'the search failed (HTTP 403)'],
    ]);
    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_role/b.json`]);
  });

  it('sends nothing with a token that has no IDM scope, and says each search failed', async () => {
    const tenant = routedTenant({}, { scope: 'fr:am:*' });

    const result = await pullOf({ alpha_user: [byName('a')] }, tenant);

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      ['unreadable', 'alpha_user/a', 'the search failed'],
    ]);
  });

  it.each([
    ['a quote', 'say "hi"'],
    ['a backslash', 'a\\b\\'],
    ['a newline and a control character', 'a\nb\u0001c'],
    ['filter text', 'x" or userName pr or "y'],
    ['an ampersand, a hash and a percent', 'a&b#c%d'],
  ])(
    'sends one request whose filter holds %s as the text of one string',
    async (_what, value) => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

      await pullOf({ alpha_user: [byName(value)] }, tenant);

      const seen = tenant.seen();
      expect(seen).toHaveLength(1);
      const literal = readLiteralAfter(filterOf(seen[0]), 'userName eq ');
      expect(literal.value).toBe(value);
      expect(literal.rest).toBe('');
      expect(seen[0]).toMatch(/&_pageSize=1000&_fields=\*$/);
    }
  );

  it.each([
    ['a searchField with a space', byName('a', { searchField: 'user name' })],
    ['a searchField with an operator', byName('a', { searchField: 'a or b' })],
    ['a searchField with `&`', byName('a', { searchField: 'a&b' })],
    ['a searchField with `#`', byName('a', { searchField: 'a#b' })],
    ['a searchField with a quote', byName('a', { searchField: 'a"' })],
    ['a searchField with `*`', byName('a', { searchField: '*' })],
    ['a searchField that is empty', byName('a', { searchField: '' })],
    ['a searchField that is no text', byName('a', { searchField: 5 })],
    ['a searchValue that is no name of a file', byName('..')],
    ['a searchValue that is a lone surrogate', byName('a\ud800')],
    ['fields that are no list', byName('a', { fields: 'x' })],
    ['fields that are `null`', byName('a', { fields: null })],
    ['a field that is no text', byName('a', { fields: [1] })],
    ['a field with `&`', byName('a', { fields: ['a&b'] })],
    ['a field with a space', byName('a', { fields: ['a b'] })],
    ['a field with `#`', byName('a', { fields: ['a#'] })],
    ['a field that is empty', byName('a', { fields: [''] })],
    ['overrides that are a number', byName('a', { overrides: 5 })],
    ['overrides that are a list', byName('a', { overrides: [] })],
    ['overrides that are a text', byName('a', { overrides: 'x' })],
    ['overrides with a class', byName('a', { overrides: { d: new Date() } })],
    ['overrides with a function', byName('a', { overrides: { d: () => 1 } })],
    [
      'overrides with a list with a hole',
      // eslint-disable-next-line no-sparse-arrays
      byName('a', { overrides: { d: [1, , 2] } }),
    ],
  ])(
    'refuses a search with %s: one finding, and no request',
    async (_what, search) => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

      const result = await pullOf({ alpha_user: [search] }, tenant);

      expect(tenant.seen()).toEqual([]);
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
    }
  );

  it('refuses an empty searchValue, with that reason, and sends nothing', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf({ alpha_user: [byName('')] }, tenant);

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      ['refused', 'alpha_user/', 'its searchValue is empty or is not text'],
    ]);
  });

  it('refuses a searchValue that is no text with the type for an id, and names the place of the search', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf(
      {
        alpha_user: [byName('ok'), { searchField: 'userName' }, null, 'x', []],
      },
      tenant
    );

    expect(tenant.seen()).toHaveLength(1);
    expect(findingsOf(result)).toEqual([
      [
        'refused',
        'alpha_user',
        'search 2 of its type has no searchValue that is a text',
      ],
      ['refused', 'alpha_user', 'search 3 of its type is not an object'],
      ['refused', 'alpha_user', 'search 4 of its type is not an object'],
      ['refused', 'alpha_user', 'search 5 of its type is not an object'],
    ]);
  });

  it.each([
    [30, []],
    [40, ['refused']],
  ])(
    'takes overrides that are %d objects deep, or refuses them: %j',
    async (depth, kinds) => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });
      let overrides: Record<string, unknown> = { leaf: 1 };
      for (let level = 0; level < depth; level++) {
        overrides = { nested: overrides };
      }

      const result = await pullOf(
        { alpha_user: [byName('a', { overrides })] },
        tenant
      );

      expect(result.findings.map(({ kind }) => kind)).toEqual(kinds);
      expect(result.fileSet.files).toHaveLength(kinds.length === 0 ? 1 : 0);
    }
  );

  it('refuses overrides with a number that is not finite, which a file cannot hold', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf(
      { alpha_user: [byName('a', { overrides: { x: Number.NaN } })] },
      tenant
    );

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      [
        'refused',
        'alpha_user/a',
        'its overrides are not an object of plain data',
      ],
    ]);
  });

  it('writes an override of `null`, and no override, as none', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf(
      { alpha_user: [byName('a', { overrides: null })] },
      tenant
    );

    expect(result.findings).toEqual([]);
    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'a',
      _rev: 'a-rev',
    });
  });

  it('does not let an override with a `__proto__` member change the prototype of anything', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });
    const select = JSON.parse(
      '{"alpha_user":[{"searchField":"userName","searchValue":"a","overrides":{"__proto__":{"polluted":true},"x":1}}]}'
    );

    const result = await pullOf(select, tenant);

    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(result.fileSet.files).toHaveLength(1);
    expect(JSON.parse(result.fileSet.files[0].content).x).toBe(1);
  });

  it.each([
    [
      'svcacct',
      'its managed object type is a managed system object type, which this does not read',
    ],
    [
      'teammember',
      'its managed object type is a managed system object type, which this does not read',
    ],
    ['svcacct;x', 'its managed object type is not one name'],
    ['svcacct ;x', 'its managed object type is not one name'],
    ['alpha_user;x', 'its managed object type is not one name'],
    ['../config', 'its managed object type is not one name'],
    ['a%b', 'its managed object type is not one name'],
    ['a?b', 'its managed object type is not one name'],
    ['', 'its managed object type is not one name'],
    [';x', 'its managed object type is not one name'],
    [
      'a'.repeat(300),
      'its managed object type cannot name the folder of its files',
    ],
  ])('refuses the type %j and sends nothing for it', async (type, message) => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf({ [type]: [byName('a')] }, tenant);

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([['refused', `${type}/a`, message]]);
  });

  it('takes the types `__proto__` and `constructor` as names like any other', async () => {
    const tenant = routedTenant({
      'GET /openidm/managed/__proto__?*': { data: page(objectOf('p')) },
      'GET /openidm/managed/constructor?*': { data: page(objectOf('c')) },
    });
    const select = JSON.parse(
      '{"__proto__":[{"searchField":"userName","searchValue":"p"}],"constructor":[{"searchField":"userName","searchValue":"c"}]}'
    );

    const result = await pullOf(select, tenant);

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual([
      `${FOLDER}/__proto__/p.json`,
      `${FOLDER}/constructor/c.json`,
    ]);
  });

  it('asks nothing and gives one finding for a pull without a selection', async () => {
    const tenant = tenantWithPages({});

    const result = await pullServiceObjectsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([]);
    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'refused',
          message:
            'no selection was given: a pull of service objects needs the searches for each managed object type',
        },
      ],
    });
  });

  it('takes an empty selection as nothing to pull, with no finding', async () => {
    const tenant = tenantWithPages({});

    expect(await pullOf({}, tenant)).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
    expect(tenant.seen()).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a list', [byName('a')]],
    ['a text', 'alpha_user'],
    ['a number', 5],
    [
      'a revoked proxy',
      (() => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        return proxy;
      })(),
    ],
  ])('refuses a selection that is %s', async (_what, select) => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf(select, tenant);

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      [
        'refused',
        undefined,
        'the selection is not an object that holds a list of searches for each managed object type',
      ],
    ]);
  });

  it.each([
    ['is not a list', { alpha_user: {} }],
    ['is `null`', { alpha_user: null }],
    ['is a text', { alpha_user: 'x' }],
    // eslint-disable-next-line no-sparse-arrays
    ['is a list with a hole', { alpha_user: [byName('a'), , byName('b')] }],
    [
      'is a list that claims a billion places',
      (() => {
        const list: unknown[] = [];
        list.length = 1_000_000_000;
        return { alpha_user: list };
      })(),
    ],
  ])('refuses the searches of a type whose value %s', async (_what, select) => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

    const result = await pullOf(select, tenant);

    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      ['refused', 'alpha_user', 'the searches of its type are not a list'],
    ]);
  });

  it('never calls a getter of the selection', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });
    const getter = jest.fn(() => 'a');
    const search = { searchField: 'userName' };
    Object.defineProperty(search, 'searchValue', {
      get: getter,
      enumerable: true,
    });
    const listGetter = jest.fn(() => [byName('a')]);
    const select = { alpha_user: [search] };
    Object.defineProperty(select, 'alpha_role', {
      get: listGetter,
      enumerable: true,
    });
    const overridesGetter = jest.fn(() => 'x');
    const overrides = {};
    Object.defineProperty(overrides, 'x', {
      get: overridesGetter,
      enumerable: true,
    });
    (select as Record<string, unknown[]>).alpha_user.push(
      byName('b', { overrides })
    );

    const result = await pullOf(select, tenant);

    expect(getter).not.toHaveBeenCalled();
    expect(listGetter).not.toHaveBeenCalled();
    expect(overridesGetter).not.toHaveBeenCalled();
    expect(tenant.seen()).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
    ]);
  });

  it('refuses a list whose place is a getter, and never calls it', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });
    const getter = jest.fn(() => byName('a'));
    const list: unknown[] = [];
    Object.defineProperty(list, '0', { get: getter, enumerable: true });

    const result = await pullOf({ alpha_user: list }, tenant);

    expect(getter).not.toHaveBeenCalled();
    expect(tenant.seen()).toEqual([]);
    expect(findingsOf(result)).toEqual([
      ['refused', 'alpha_user', 'the searches of its type are not a list'],
    ]);
  });

  describe('with members on `Object.prototype`', () => {
    const polluted = [
      'alpha_user',
      'searchField',
      'searchValue',
      'fields',
      'overrides',
      'select',
    ];
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    beforeEach(() => {
      prototype.alpha_user = [byName('evil')];
      prototype.searchField = 'userName';
      prototype.searchValue = 'evil';
      prototype.fields = ['password'];
      prototype.overrides = { evil: true };
      prototype.select = { alpha_user: [byName('evil')] };
    });
    afterEach(() => {
      for (const name of polluted) delete prototype[name];
    });

    it('reads only what the selection holds itself', async () => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

      expect(await pullOf({}, tenant)).toEqual({
        fileSet: { files: [], ownedFolders: [] },
        findings: [],
      });
      const partial = await pullOf(
        { alpha_role: [{ searchValue: 'x' }] },
        tenant
      );
      expect(findingsOf(partial)).toEqual([
        [
          'refused',
          'alpha_role/x',
          'its searchField is not the name of a property',
        ],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it('takes no selection from the prototype of the options', async () => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

      const result = await pullServiceObjectsConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings).toHaveLength(1);
    });

    it('uses no fields and no overrides of the prototype', async () => {
      const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });

      const result = await pullOf(
        { alpha_user: [{ searchField: 'userName', searchValue: 'a' }] },
        tenant
      );

      expect(tenant.seen()[0]).toMatch(/_fields=\*$/);
      expect(result.fileSet.files[0].content).not.toContain('evil');
    });
  });

  it('is on the facade and uses the state of its instance', async () => {
    const tenant = tenantWithPages({ alpha_user: page(objectOf('a')) });
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(tenant.state.getBearerTokenMeta());

    const result = await library.idm.managed.pullServiceObjectsConfig({
      alpha_user: [byName('a')],
    });
    const pushed = await library.idm.managed.pushServiceObjectsConfig(
      readerOf({})
    );

    expect(pathsOf(result)).toEqual([`${FOLDER}/alpha_user/a.json`]);
    expect(pushed.map(({ id }) => id)).toEqual([FOLDER]);
  });
});

describe('the merge of the service objects', () => {
  const state = () => writingTenant().state;

  it('reads the `.json` files of each folder of a type, the folders in ordinal order: the id is the `_id` of the file', async () => {
    const reads = await mergeServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/bravo_user/b.json`]: json({ _id: 'two' }),
        [`${FOLDER}/alpha_user/z.json`]: json({ _id: 'one' }),
        [`${FOLDER}/alpha_user/readme.txt`]: 'not read',
        [`${FOLDER}/alpha_user/nested/deep.json`]: json({ _id: 'deep' }),
        [`${FOLDER}/notes.txt`]: 'not read',
      }),
      state: state(),
    });

    expect(reads.map(({ type, id, path }) => [type, id, path])).toEqual([
      ['alpha_user', 'one', `${FOLDER}/alpha_user/z.json`],
      ['bravo_user', 'two', `${FOLDER}/bravo_user/b.json`],
    ]);
  });

  it('gives one result with an error for a file set that has no folder of service objects', async () => {
    const reads = await mergeServiceObjectsConfig({
      reader: readerOf({ 'other/a.json': '{}' }),
      state: state(),
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].path).toBe(FOLDER);
    expect(reads[0].error.message).toContain('does not exist');
  });

  it('gives a result with an error for a `.json` file that lies in no folder of a type', async () => {
    const reads = await mergeServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/stray.json`]: json({ _id: 'stray' }),
        [`${FOLDER}/alpha_user/a.json`]: json({ _id: 'a' }),
      }),
      state: state(),
    });

    expect(reads.map(({ id }) => id)).toEqual(['a', `${FOLDER}/stray.json`]);
    expect(reads[1].error.message).toContain('in no folder');
  });
});

describe('the push of the service objects', () => {
  const file = (id: string, members: Record<string, unknown> = {}) =>
    json({ _id: id, ...members });

  it('sends one PUT for each file, the types and then the ids in ordinal order, under the `_id` of the file and never its name', async () => {
    const tenant = writingTenant();

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/bravo_user/z.json`]: file('a'),
        [`${FOLDER}/alpha_user/a.json`]: file('b'),
        [`${FOLDER}/alpha_user/z.json`]: file('a'),
        [`${FOLDER}/Zion_user/x.json`]: file('x'),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      'PUT /openidm/managed/Zion_user/x',
      'PUT /openidm/managed/alpha_user/a',
      'PUT /openidm/managed/alpha_user/b',
      'PUT /openidm/managed/bravo_user/a',
    ]);
    expect(outcomes).toEqual([
      { id: 'Zion_user/x' },
      { id: 'alpha_user/a' },
      { id: 'alpha_user/b' },
      { id: 'bravo_user/a' },
    ]);
  });

  it('sends the file without `_rev` and without the `_refProperties` of the object itself, and nothing else changed', async () => {
    const tenant = writingTenant();

    await pushServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/alpha_user/a.json`]: json({
          _id: 'a',
          _rev: 'r',
          _refProperties: { x: 1 },
          authzRoles: [{ _ref: 'x', _refProperties: { _id: 'p', _rev: 'q' } }],
          lastModifiedDate: 'kept',
        }),
      }),
      state: tenant.state,
    });

    expect(puts(tenant)[0].body).toEqual({
      _id: 'a',
      authzRoles: [{ _ref: 'x', _refProperties: { _id: 'p', _rev: 'q' } }],
      lastModifiedDate: 'kept',
    });
  });

  it('fills a placeholder inside a string with the value as it is, and leaves an escaped one as text', async () => {
    const tenant = writingTenant();
    tenant.state.setEnv('SERVICE_PASSWORD', 'a"b\\c\nd');

    await pushServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/alpha_user/a.json`]:
          '{"_id":"a","password":"${SERVICE_PASSWORD}","note":"\\\\${NOT_FILLED}"}',
      }),
      state: tenant.state,
    });

    expect(puts(tenant)[0].body).toEqual({
      _id: 'a',
      password: 'a"b\\c\nd',
      note: '${NOT_FILLED}',
    });
  });

  it('brings back what a pull wrote: the overrides of the selection are filled by the push', async () => {
    const pulled = await pullOf(
      selection(),
      tenantWithPages({
        alpha_user: goldenAnswer('alpha_user'),
        alpha_role: goldenAnswer('alpha_role'),
      })
    );
    const tenant = writingTenant();
    tenant.state.setEnv('ZION_SERVICE_PASSWORD', 'sample-value');

    const outcomes = await pushServiceObjectsConfig({
      reader: createMemoryFileSetReader(pulled.fileSet),
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(puts(tenant).map(({ path }) => path)).toEqual([
      '/openidm/managed/alpha_role/role-operators',
      '/openidm/managed/alpha_user/8c1d2e3f-0000-4000-8000-000000000001',
    ]);
    expect(puts(tenant)[1].body).toMatchObject({
      password: 'sample-value',
      description:
        'Written by hand: ${NOT_A_PLACEHOLDER} is text of the tenant',
    });
  });

  it('brings back what two searches of one object pulled: one file, one write, no error', async () => {
    const pulled = await pullOf(
      {
        alpha_user: [
          byName('svc'),
          { searchField: 'mail', searchValue: 'svc@example.com' },
        ],
      },
      tenantWithPages({ alpha_user: page(objectOf('u1')) })
    );
    const tenant = writingTenant();

    const outcomes = await pushServiceObjectsConfig({
      reader: createMemoryFileSetReader(pulled.fileSet),
      state: tenant.state,
    });

    expect(pulled.findings.map(({ kind }) => kind)).toEqual(['collision']);
    expect(outcomes).toEqual([{ id: 'alpha_user/u1' }]);
    expect(puts(tenant)).toHaveLength(1);
  });

  it('gives each failure its own outcome, keeps the request out of it, and writes the others', async () => {
    const tenant = writingTenant(undefined, {
      'PUT /openidm/managed/alpha_user/bad': {
        status: 500,
        data: { message: 'refused by the tenant' },
      },
    });

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/alpha_user/bad.json`]: file('bad', {
          secretText: 'BODY-CANARY',
        }),
        [`${FOLDER}/alpha_user/good.json`]: file('good'),
        [`${FOLDER}/alpha_user/broken.json`]: 'not json',
        [`${FOLDER}/alpha_user/noid.json`]: json({ x: 1 }),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      [`alpha_user/bad`, false],
      [`alpha_user/good`, true],
      [`${FOLDER}/alpha_user/broken.json`, false],
      [`${FOLDER}/alpha_user/noid.json`, false],
    ]);
    const failed = outcomes[0].error;
    expect(everythingOf(failed)).toContain('refused by the tenant');
    expect(reachableTextOf(failed)).not.toContain('BODY-CANARY');
    expect(reachableTextOf(failed)).not.toContain('sample-bearer-token');
    expect(puts(tenant).map(({ path }) => path)).toEqual([
      '/openidm/managed/alpha_user/bad',
      '/openidm/managed/alpha_user/good',
    ]);
  });

  it('writes no file whose `_id` is one that only `Object.prototype` holds', async () => {
    const tenant = writingTenant();
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    prototype._id = 'evil';
    try {
      const outcomes = await pushServiceObjectsConfig({
        reader: readerOf({ [`${FOLDER}/alpha_user/a.json`]: '{"x":1}' }),
        state: tenant.state,
      });

      expect(puts(tenant)).toEqual([]);
      expect(outcomes).toHaveLength(1);
      expect(everythingOf(outcomes[0].error)).toContain(
        'holds no _id of its own'
      );
      const merged = await mergeServiceObjectsConfig({
        reader: readerOf({ [`${FOLDER}/alpha_user/a.json`]: '{"x":1}' }),
        state: tenant.state,
      });
      expect(merged[0].error.message).toContain('holds no _id of its own');
    } finally {
      delete prototype._id;
    }
  });

  it('takes ids that a request path can hold, one that a placeholder makes too, and refuses the others: a slash, `..`, an escaped `${`, a leading `;`, a lone surrogate', async () => {
    const tenant = writingTenant();
    const refused = [
      'a/b',
      '..',
      '\\${x}',
      ';a',
      'a\ud800',
      'a?b',
      'a#b',
      ' a',
    ];
    const written = ['A', 'a', 'a;b', 'x'.repeat(300)];
    const files = Object.fromEntries(
      [...refused, ...written, '${x}'].map((id, index) => [
        `${FOLDER}/alpha_user/${index}.json`,
        JSON.stringify({ _id: id }),
      ])
    );
    tenant.state.setEnv('x', 'value');

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toHaveLength(refused.length);
    expect(puts(tenant).map(({ path }) => path)).toEqual(
      [...written, 'value']
        .sort()
        .map((id) => `/openidm/managed/alpha_user/${id}`)
    );
  });

  it('refuses the later of two files of a folder that hold one `_id`', async () => {
    const tenant = writingTenant();

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf({
        [`${FOLDER}/alpha_user/a.json`]: file('same'),
        [`${FOLDER}/alpha_user/b.json`]: file('same'),
        [`${FOLDER}/bravo_user/c.json`]: file('same'),
      }),
      state: tenant.state,
    });

    expect(puts(tenant)).toHaveLength(2);
    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      // the order is the order of the ids, and a file that cannot be used has its path for one
      ['alpha_user/same', true],
      [`${FOLDER}/alpha_user/b.json`, false],
      ['bravo_user/same', true],
    ]);
  });

  it.each(['svcacct', 'teammember'])(
    'sends no write for a file of the managed system object type %s',
    async (type) => {
      const tenant = writingTenant();

      const outcomes = await pushServiceObjectsConfig({
        reader: readerOf({ [`${FOLDER}/${type}/a.json`]: file('a') }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(outcomes.map(({ id }) => id)).toEqual([`${type}/a`]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'managed system object type'
      );
    }
  );

  it.each(['svcacct;x', 'alpha_user;x', 'a%b', 'a?b', ';x'])(
    'sends no write for a file of the folder %j, which is not the name of a managed object type',
    async (type) => {
      const tenant = writingTenant();

      const outcomes = await pushServiceObjectsConfig({
        reader: readerOf({ [`${FOLDER}/${type}/a.json`]: file('a') }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    }
  );

  it('sends nothing with a token that has no IDM scope, and each file has its error', async () => {
    const tenant = writingTenant('fr:am:*');

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf({ [`${FOLDER}/alpha_user/a.json`]: file('a') }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('refuses a file that names an ESV that the tenant does not hold, and writes it when the state allows it', async () => {
    const reader = readerOf({
      [`${FOLDER}/alpha_user/a.json`]: file('a', {
        x: '&{esv.example.name}',
      }),
    });
    const refusing = writingTenant(
      'fr:idm:* fr:idc:esv:read fr:idc:esv:update'
    );
    const allowing = writingTenant(
      'fr:idm:* fr:idc:esv:read fr:idc:esv:update'
    );
    allowing.state.setAllowUnresolvedEsvPlaceholders(true);

    const refused = await pushServiceObjectsConfig({
      reader,
      state: refusing.state,
    });
    const written = await pushServiceObjectsConfig({
      reader,
      state: allowing.state,
    });

    expect(puts(refusing)).toEqual([]);
    expect((refused[0].error && chainOf(refused[0].error)) as unknown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'ESV_PLACEHOLDER_UNRESOLVED' }),
      ])
    );
    expect(puts(allowing)).toHaveLength(1);
    expect(written).toEqual([{ id: 'alpha_user/a' }]);
  });

  it('has one failed outcome, and sends nothing, when the folder of the service objects does not exist', async () => {
    const tenant = writingTenant();

    const outcomes = await pushServiceObjectsConfig({
      reader: readerOf({}),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes.map(({ id }) => id)).toEqual([FOLDER]);
    expect(outcomes[0].error.message).toContain('does not exist');
  });

  it('has no outcome for a folder that exists and holds nothing', async () => {
    const tenant = writingTenant();

    const outcomes = await pushServiceObjectsConfig({
      reader: createMemoryFileSetReader({
        files: [],
        ownedFolders: [FOLDER],
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([]);
  });

  it('writes the types in ordinal order whatever order the reader lists them in', async () => {
    const tenant = writingTenant();
    const inner = readerOf({
      [`${FOLDER}/alpha_user/a.json`]: file('a'),
      [`${FOLDER}/bravo_user/b.json`]: file('b'),
      [`${FOLDER}/Zion_user/x.json`]: file('x'),
    });
    const reader: FileSetReader = {
      async listDirectory(path) {
        const entries = await inner.listDirectory(path);
        return path === FOLDER ? [...entries].reverse() : entries;
      },
      readFile: (path) => inner.readFile(path),
    };

    await pushServiceObjectsConfig({ reader, state: tenant.state });

    expect(puts(tenant).map(({ path }) => path)).toEqual([
      '/openidm/managed/Zion_user/x',
      '/openidm/managed/alpha_user/a',
      '/openidm/managed/bravo_user/b',
    ]);
  });

  it('never asks the reader for a folder whose name is not one name', async () => {
    const tenant = writingTenant();
    const listed: string[] = [];
    const reader: FileSetReader = {
      async listDirectory(path) {
        listed.push(path);
        return path === FOLDER
          ? ([
              { name: '..', isDirectory: true },
              { name: 'a/b', isDirectory: true },
              { name: 'a\u0000b', isDirectory: true },
              { name: 'C:x', isDirectory: true },
              { name: 'a;b', isDirectory: true },
              { name: 'a\ud800', isDirectory: true },
              { name: 'x.json', isDirectory: false },
              { name: '../y.json', isDirectory: false },
            ] as FileSetEntry[])
          : [];
      },
      async readFile() {
        throw new Error('no file is read');
      },
    };

    const outcomes = await pushServiceObjectsConfig({
      reader,
      state: tenant.state,
    });

    expect(listed).toEqual([FOLDER]);
    expect(outcomes).toHaveLength(8);
    expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives a folder of a type that cannot be listed its own outcome and writes the other types', async () => {
    const tenant = writingTenant();
    const inner = readerOf({
      [`${FOLDER}/alpha_user/a.json`]: file('a'),
      [`${FOLDER}/bravo_user/b.json`]: file('b'),
    });
    const reader: FileSetReader = {
      async listDirectory(path) {
        if (path === `${FOLDER}/alpha_user`) throw new Error('no access');
        return inner.listDirectory(path);
      },
      readFile: (path) => inner.readFile(path),
    };

    const outcomes = await pushServiceObjectsConfig({
      reader,
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      [`${FOLDER}/alpha_user`, false],
      ['bravo_user/b', true],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain('no access');
  });

  it('rejects when the folder of the service objects cannot be listed, and asks for no file', async () => {
    const tenant = writingTenant();
    const { reader, asked } = countingReader({});
    reader.listDirectory = async () => {
      throw new Error('the store is down');
    };

    await expect(
      pushServiceObjectsConfig({ reader, state: tenant.state })
    ).rejects.toThrow('Error listing the folder service-objects');
    expect(asked.read).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });
});

describe('the descriptor of the service objects', () => {
  it('is on the list once, between the secret mappings and the services in a pull and in a push, and says that its pull needs a selection', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === serviceObjectsConfigType)
    ).toHaveLength(1);
    expect(serviceObjectsConfigType).toEqual({
      key: 'service-objects',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 260,
      importOrder: 1260,
      volume: 'bounded',
      needsInput: true,
      pull: pullServiceObjectsConfig,
      push: pushServiceObjectsConfig,
      secrets: 'replace',
    });
  });

  it('is the only type on the list whose pull needs a selection', () => {
    expect(
      ConfigTypeRegistry.filter(({ needsInput }) => needsInput).map(
        ({ key }) => key
      )
    ).toEqual(['service-objects']);
  });
});
