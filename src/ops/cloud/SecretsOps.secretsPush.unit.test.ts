/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/SecretsOps.secretsPush
 *
 * The pull and the push of the ESV secrets as a file set: what they ask of the tenant, what they write, and what they give back.
 *
 * - A pull reads the list of the secrets once and the versions of each secret once, and never a value.
 * - A push creates a secret that the tenant does not hold with the first version of its file and writes every other version as a
 *   new version, in the order of the numbers. It never deletes a version or a secret. A file that cannot be used sends nothing.
 * - No value, and nothing that a tenant answers to a request that carried one, reaches an outcome, an error, a finding, a file
 *   or a message.
 *
 * The tenant is made up and keeps its secrets in memory; it answers a value that is the newest one already with the number of
 * that version, as a tenant does. No tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { type StubAnswer } from '../../test/utils/StubAdapter';
import { FrodoError } from '../FrodoError';
import {
  findSecretsConfigVersionsToPrune,
  pruneVersionsOfSecret,
  pullSecretsConfig,
  pushSecretsConfig,
} from './SecretsOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/secrets', import.meta.url)
);
const LIST = 'GET /environment/secrets';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';

const b64 = (text: string): string => Buffer.from(text).toString('base64');

type Version = {
  version: string;
  status: string;
  loaded?: boolean;
  valueBase64?: string;
};

type Held = {
  description?: string;
  encoding?: string;
  useInPlaceholders?: boolean;
  activeVersion?: string;
  loadedVersion?: string;
  versions: Version[];
};

type Route = (request: {
  method: string;
  path: string;
  body: unknown;
}) => StubAnswer;

/**
 * A tenant that keeps its secrets: the list, one secret, its versions, the creation of a secret and of a version. A value that is
 * the newest one already makes no new version.
 * @param {Record<string, Held>} initial the secrets that the tenant has
 * @param {Record<string, Route | StubAnswer>} override routes that answer instead, by `VERB path`
 * @returns the tenant and the secrets that it keeps
 */
function secretsTenant(
  initial: Record<string, Held> = {},
  override: Record<string, Route | StubAnswer> = {},
  listMore: Record<string, unknown> = {}
): { tenant: RoutedTenant; held: Record<string, Held> } {
  const held: Record<string, Held> = JSON.parse(JSON.stringify(initial));
  const entry = (id: string) => ({
    _id: id,
    description: held[id].description,
    encoding: held[id].encoding,
    useInPlaceholders: held[id].useInPlaceholders,
    activeVersion: held[id].activeVersion,
    // as a tenant answers: a secret that is not loaded has an empty text and `loaded` false
    loadedVersion: held[id].loadedVersion ?? '',
    loaded: Boolean(held[id].loadedVersion),
  });
  const list = (result: unknown) => ({
    result,
    resultCount: (result as unknown[]).length,
    pagedResultsCookie: null,
    totalPagedResults: -1,
    remainingPagedResults: -1,
    ...listMore,
  });
  const notFound = { status: 404, data: { code: 404, message: 'not found' } };
  const route: Route = ({ method, path, body }) => {
    if (path === '/environment/variables') return { data: list([]) };
    if (path === '/environment/secrets') {
      return { data: list(Object.keys(held).map(entry)) };
    }
    const [, id, rest = ''] =
      /^\/environment\/secrets\/([^/?]+)(.*)$/.exec(path) ?? [];
    if (id === undefined) return notFound;
    const secret = held[id];
    if (method === 'PUT' && rest === '') {
      if (secret) return { status: 400, data: { message: 'already exists' } };
      const { valueBase64, description, encoding, useInPlaceholders } =
        body as Record<string, string & boolean>;
      held[id] = {
        description,
        encoding,
        useInPlaceholders,
        activeVersion: '1',
        versions: [{ version: '1', status: 'ENABLED', valueBase64 }],
      };
      return { data: entry(id) };
    }
    if (!secret) return notFound;
    if (method === 'GET' && rest === '') return { data: entry(id) };
    const [, number] = /^\/versions\/([^/?]+)$/.exec(rest) ?? [];
    if (method === 'DELETE' && number !== undefined) {
      const found = secret.versions.find(({ version }) => version === number);
      if (!found) return notFound;
      found.status = 'DESTROYED';
      return { data: { version: number, status: 'DESTROYED' } };
    }
    if (method === 'GET' && rest === '/versions') {
      return {
        data: [...secret.versions]
          .reverse()
          .map(({ version, status, loaded }) => ({
            version,
            status,
            loaded: loaded === true,
          })),
      };
    }
    if (method === 'POST' && rest === '/versions?_action=create') {
      const { valueBase64 } = body as { valueBase64: string };
      const newest = secret.versions[secret.versions.length - 1];
      if (newest?.valueBase64 === valueBase64) {
        return { data: { version: newest.version, status: 'ENABLED' } };
      }
      const version = String(Number(newest?.version ?? 0) + 1);
      secret.versions.push({ version, status: 'ENABLED', valueBase64 });
      secret.activeVersion = version;
      return { data: { version, status: 'ENABLED' } };
    }
    return notFound;
  };
  const tenant = routedTenant(
    {
      'GET *': route,
      'PUT *': route,
      'POST *': route,
      'DELETE *': route,
      ...override,
    },
    { scope: SCOPE }
  );
  return { tenant, held };
}

/** The file of one secret, with a version for each value, or one `valueBase64` when a single text is given. */
function fileOf(
  id: unknown,
  values: string[] | string,
  more: Record<string, unknown> = {}
): string {
  return `${JSON.stringify({
    _id: id,
    description: 'a sample description',
    encoding: 'generic',
    useInPlaceholders: true,
    ...(Array.isArray(values)
      ? {
          versions: values.map((value, index) => ({
            status: 'ENABLED',
            valueBase64: value,
            version: String(index + 1),
          })),
        }
      : { valueBase64: values }),
    ...more,
  })}\n`;
}

const filesOf = (
  ...files: [name: string, content: string][]
): Record<string, string> =>
  Object.fromEntries(
    files.map(([name, content]) => [`esvs/secrets/${name}.json`, content])
  );

const push = (tenant: RoutedTenant, files: Record<string, string>) =>
  pushSecretsConfig({ reader: readerOf(files), state: tenant.state });

/** What the outcomes of a push say, with the error as a flag. */
const told = (outcomes: Awaited<ReturnType<typeof push>>) =>
  outcomes.map(({ error, ...rest }) => ({ ...rest, failed: Boolean(error) }));

/** The requests that change the tenant. */
const writes = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method !== 'GET');

/** A secret that the tenant has, with one version for each value. */
const heldSecret = (values: string[], more: Partial<Held> = {}): Held => ({
  description: 'kept by the tenant',
  encoding: 'generic',
  useInPlaceholders: true,
  activeVersion: String(values.length),
  versions: values.map((value, index) => ({
    version: String(index + 1),
    status: 'ENABLED',
    valueBase64: b64(value),
  })),
  ...more,
});

/** The secrets and versions of the golden entities, as the fake tenant answers them. */
function goldenTenant(): RoutedTenant {
  const entities = JSON.parse(
    readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
  ) as {
    secrets: { result: Record<string, unknown>[] };
    versions: Record<string, unknown[]>;
  };
  return routedTenant(
    {
      [LIST]: { data: entities.secrets },
      ...Object.fromEntries(
        Object.entries(entities.versions).map(([id, versions]) => [
          `GET /environment/secrets/${id}/versions`,
          { data: versions },
        ])
      ),
    },
    { scope: SCOPE }
  );
}

describe('pullSecretsConfig: what it asks of the tenant and what it gives', () => {
  it('reads the list once and then the versions of each secret once, in the order of the ids, and gives the golden files', async () => {
    const tenant = goldenTenant();

    const { fileSet, findings } = await pullSecretsConfig({
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-matrix-api-key/versions',
      'GET /environment/secrets/esv-matrix-signing-pem/versions',
      'GET /environment/secrets/esv-zion-hmac-key/versions',
      'GET /environment/secrets/esv-zion-no-description/versions',
    ]);
    expect(findings).toEqual([]);
    expect(goldenDifferences(fileSet, GOLDEN)).toEqual([]);
  });

  it('reads the list only when the active version alone is taken, and every file holds one placeholder', async () => {
    const tenant = goldenTenant();

    const { fileSet, findings } = await pullSecretsConfig({
      activeOnly: true,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST]);
    expect(findings).toEqual([]);
    expect(
      fileSet.files.map(
        ({ content }) => JSON.parse(String(content)).valueBase64
      )
    ).toEqual([
      '${ESV_MATRIX_API_KEY}',
      '${ESV_MATRIX_SIGNING_PEM}',
      '${ESV_ZION_HMAC_KEY}',
      '${ESV_ZION_NO_DESCRIPTION}',
    ]);
    expect(fileSet.files.map(({ content }) => content).join('')).not.toContain(
      'versions'
    );
  });

  it('gives a finding for a secret whose versions cannot be read, and the files of the others, and owns no folder', async () => {
    const { tenant } = secretsTenant(
      {
        'esv-a': heldSecret(['one']),
        'esv-b': heldSecret(['one']),
      },
      {
        'GET /environment/secrets/esv-a/versions': {
          status: 500,
          data: { message: 'broken' },
        },
      }
    );

    const { fileSet, findings } = await pullSecretsConfig({
      state: tenant.state,
    });

    expect(findings).toEqual([
      {
        kind: 'unreadable',
        id: 'esv-a',
        message: 'its versions could not be read',
      },
    ]);
    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'esvs/secrets/esv-b.json',
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('asks for the versions of an id once, and not at all for an id that cannot be put into the path of a request', async () => {
    const entry = (id: string) => ({ _id: id, activeVersion: '1' });
    const tenant = routedTenant(
      {
        [LIST]: {
          data: {
            result: [
              entry('esv-ok'),
              entry('esv-ok'),
              entry('../x'),
              entry('esv/y'),
              entry('esv-${Z}'),
              null,
              { activeVersion: '1' },
              { _id: 7 },
            ],
            pagedResultsCookie: null,
          },
        },
        'GET /environment/secrets/esv-ok/versions': {
          data: [{ version: '1', status: 'ENABLED' }],
        },
      },
      { scope: SCOPE }
    );

    const { findings } = await pullSecretsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-ok/versions',
    ]);
    expect(findings.length).toBeGreaterThan(0);
  });

  it('says that the list is cut and owns no folder', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': heldSecret(['one']) },
      {},
      { remainingPagedResults: 3 }
    );

    const { fileSet, findings } = await pullSecretsConfig({
      state: tenant.state,
    });

    expect(findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    expect(fileSet.files).toHaveLength(1);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it.each([
    ['holds no result', {}],
    ['holds a result that is no list', { result: 'none' }],
    ['is no object', 'a page'],
  ])(
    'is an error, with no other request, when the answer of the list %s',
    async (_title, data) => {
      const tenant = routedTenant({ [LIST]: { data } }, { scope: SCOPE });

      await expect(pullSecretsConfig({ state: tenant.state })).rejects.toThrow(
        'Error reading secrets: the answer of the tenant holds no list'
      );
      expect(tenant.seen()).toEqual([LIST]);
    }
  );

  it('is an error that holds no request when the list cannot be read', async () => {
    const tenant = routedTenant(
      { [LIST]: { status: 500, data: { message: 'broken' } } },
      { scope: SCOPE }
    );

    const error = await pullSecretsConfig({ state: tenant.state }).catch(
      (thrown) => thrown
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading secrets');
    expect(reachableTextOf(error)).not.toContain('sample-bearer-token');
  });

  it('does not take activeOnly from Object.prototype', async () => {
    const { tenant } = secretsTenant({ 'esv-a': heldSecret(['one']) });
    (Object.prototype as { activeOnly?: boolean }).activeOnly = true;
    try {
      await pullSecretsConfig({ state: tenant.state });
    } finally {
      delete (Object.prototype as { activeOnly?: boolean }).activeOnly;
    }

    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-a/versions',
    ]);
  });

  it('keeps no value that the answers hold in a file or a finding', async () => {
    const sentinel = 'sentinel-pull-value-3b1f';
    const tenant = routedTenant(
      {
        [LIST]: {
          data: {
            result: [
              {
                _id: 'esv-a',
                activeVersion: '1',
                activeValue: sentinel,
                value: sentinel,
                valueBase64: b64(sentinel),
              },
            ],
            pagedResultsCookie: null,
          },
        },
        'GET /environment/secrets/esv-a/versions': {
          data: [
            {
              version: '1',
              status: 'ENABLED',
              value: sentinel,
              valueBase64: b64(sentinel),
            },
          ],
        },
      },
      { scope: SCOPE }
    );

    const result = await pullSecretsConfig({ state: tenant.state });

    const text = reachableTextOf(result);
    expect(text).not.toContain(sentinel);
    expect(text).not.toContain(b64(sentinel));
  });
});

describe('pushSecretsConfig: what it writes', () => {
  it('creates a secret that the tenant does not hold with the first version and writes each further version in number order', async () => {
    const { tenant, held } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(['esv-a', fileOf('esv-a', ['one', 'two', 'three'])])
    );

    expect(tenant.requests()).toEqual([
      { method: 'GET', path: '/environment/secrets', body: undefined },
      {
        method: 'PUT',
        path: '/environment/secrets/esv-a',
        body: {
          valueBase64: b64('one'),
          description: 'a sample description',
          encoding: 'generic',
          useInPlaceholders: true,
        },
      },
      { method: 'GET', path: '/environment/secrets/esv-a', body: undefined },
      {
        method: 'POST',
        path: '/environment/secrets/esv-a/versions?_action=create',
        body: { valueBase64: b64('two') },
      },
      { method: 'GET', path: '/environment/secrets/esv-a', body: undefined },
      {
        method: 'POST',
        path: '/environment/secrets/esv-a/versions?_action=create',
        body: { valueBase64: b64('three') },
      },
    ]);
    expect(told(outcomes)).toEqual([
      {
        id: 'esv-a',
        created: true,
        versions: [
          { version: '2', unchanged: false },
          { version: '3', unchanged: false },
        ],
        changed: true,
        failed: false,
      },
    ]);
    // the last version that was written is the active one, and it is the last of the file
    expect(held['esv-a'].activeVersion).toBe('3');
  });

  it('writes each version of a secret that the tenant holds as a new version, and never its description, flags or status', async () => {
    const { tenant } = secretsTenant({ 'esv-a': heldSecret(['old']) });

    const outcomes = await push(
      tenant,
      filesOf([
        'esv-a',
        fileOf('esv-a', ['one', 'two'], {
          description: 'another description',
          useInPlaceholders: false,
          encoding: 'pem',
        }),
      ])
    );

    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-a',
      'POST /environment/secrets/esv-a/versions?_action=create',
      'GET /environment/secrets/esv-a',
      'POST /environment/secrets/esv-a/versions?_action=create',
    ]);
    // the encoding of the secret of the tenant is used, not that of the file; nothing but the value is sent
    expect(writes(tenant).map(({ body }) => body)).toEqual([
      { valueBase64: b64('one') },
      { valueBase64: b64('two') },
    ]);
    expect(told(outcomes)).toEqual([
      {
        id: 'esv-a',
        versions: [
          { version: '2', unchanged: false },
          { version: '3', unchanged: false },
        ],
        changed: true,
        failed: false,
      },
    ]);
  });

  it('writes the versions in the order of their numbers, whatever order the file holds them in', async () => {
    const { tenant } = secretsTenant({ 'esv-a': heldSecret(['old']) });
    const version = (number: string, value: string) => ({
      status: 'ENABLED',
      valueBase64: value,
      version: number,
    });

    await push(
      tenant,
      filesOf([
        'esv-a',
        fileOf('esv-a', [], {
          versions: [
            version('10', 'ten'),
            version('9', 'nine'),
            version('2', 'two'),
            version('1', 'one'),
          ],
        }),
      ])
    );

    expect(
      writes(tenant).map(
        ({ body }) => (body as { valueBase64: string }).valueBase64
      )
    ).toEqual([b64('one'), b64('two'), b64('nine'), b64('ten')]);
  });

  it.each([
    ['a file with one version', ['one']],
    ['a file with the active version only', 'one'],
  ])(
    'makes no new version the second time for %s',
    async (_title, values: string[] | string) => {
      const { tenant } = secretsTenant();
      const files = filesOf(['esv-a', fileOf('esv-a', values)]);
      const first = await push(tenant, files);

      const second = await push(tenant, files);

      expect(told(first)).toEqual([
        { id: 'esv-a', created: true, changed: true, failed: false },
      ]);
      expect(told(second)).toEqual([
        {
          id: 'esv-a',
          versions: [{ version: '1', unchanged: true }],
          changed: false,
          failed: false,
        },
      ]);
    }
  );

  it('writes every version of a file with several versions again, and the tenant makes new versions for them', async () => {
    const { tenant, held } = secretsTenant();
    const files = filesOf(['esv-a', fileOf('esv-a', ['one', 'two'])]);
    await push(tenant, files);

    const second = await push(tenant, files);

    expect(told(second)).toEqual([
      {
        id: 'esv-a',
        versions: [
          { version: '3', unchanged: false },
          { version: '4', unchanged: false },
        ],
        changed: true,
        failed: false,
      },
    ]);
    expect(held['esv-a'].versions).toHaveLength(4);
  });

  it('writes the secrets in the order of their ids, whatever the files are called, and never deletes', async () => {
    const { tenant } = secretsTenant({ 'esv-b': heldSecret(['old']) });

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-b', 'two')], ['z', fileOf('esv-a', 'one')])
    );

    expect(outcomes.map(({ id }) => id)).toEqual(['esv-a', 'esv-b']);
    expect(tenant.seen()).toEqual([
      LIST,
      'PUT /environment/secrets/esv-a',
      'GET /environment/secrets/esv-b',
      'POST /environment/secrets/esv-b/versions?_action=create',
    ]);
    expect(tenant.requests().some(({ method }) => method === 'DELETE')).toBe(
      false
    );
  });

  it('goes on with the other secrets when one fails, and its outcome says what was done for it before', async () => {
    const { tenant } = secretsTenant(
      {},
      {
        'POST /environment/secrets/esv-a/versions?_action=create': {
          status: 500,
          data: { message: 'broken' },
        },
      }
    );

    const outcomes = await push(
      tenant,
      filesOf(
        ['esv-a', fileOf('esv-a', ['one', 'two', 'three'])],
        ['esv-b', fileOf('esv-b', ['one'])]
      )
    );

    expect(told(outcomes)).toEqual([
      { id: 'esv-a', created: true, failed: true },
      { id: 'esv-b', created: true, changed: true, failed: false },
    ]);
    expect(outcomes[0].error?.message).toBe('Error processing esv-a');
    // the third version is not sent after the second failed
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual([
      'PUT /environment/secrets/esv-a',
      'POST /environment/secrets/esv-a/versions?_action=create',
      'PUT /environment/secrets/esv-b',
    ]);
  });

  it.each<[string, Record<string, string>]>([
    [
      'neither a valueBase64 nor versions',
      filesOf(['a', fileOf('esv-a', '', { valueBase64: undefined })]),
    ],
    ['an empty valueBase64', filesOf(['a', fileOf('esv-a', '')])],
    ['no version', filesOf(['a', fileOf('esv-a', [])])],
    ['an empty value in a version', filesOf(['a', fileOf('esv-a', [''])])],
    [
      'a version number that is no number',
      filesOf([
        'a',
        fileOf('esv-a', [], {
          versions: [{ version: 'x', valueBase64: 'one' }],
        }),
      ]),
    ],
    [
      'two versions with one number',
      filesOf([
        'a',
        fileOf('esv-a', [], {
          versions: [
            { version: '1', valueBase64: 'one' },
            { version: '1', valueBase64: 'two' },
          ],
        }),
      ]),
    ],
    [
      'a useInPlaceholders that is not true or false',
      filesOf(['a', fileOf('esv-a', 'one', { useInPlaceholders: 'yes' })]),
    ],
    [
      'a description that is not a text',
      filesOf(['a', fileOf('esv-a', 'one', { description: 5 })]),
    ],
    [
      'an encoding that is not a text',
      filesOf(['a', fileOf('esv-a', 'one', { encoding: 5 })]),
    ],
    ['an _id that is not a text', filesOf(['a', fileOf(5, 'one')])],
    ['an _id that is a path', filesOf(['a', fileOf('../x', 'one')])],
    ['an _id with a placeholder', filesOf(['a', fileOf('esv-${X}', 'one')])],
    ['no _id', filesOf(['a', fileOf(undefined, 'one')])],
    [
      'a placeholder that has no value',
      filesOf(['a', fileOf('esv-a', '${ESV_NO_VALUE}')]),
    ],
    ['text that is not JSON', filesOf(['a', '{'])],
  ])(
    'sends nothing, not even a read, when the only file holds %s',
    async (_title, files) => {
      const { tenant } = secretsTenant();

      const outcomes = await push(tenant, files);

      expect(told(outcomes)).toEqual([
        { id: 'esvs/secrets/a.json', failed: true },
      ]);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('writes nothing for a file that cannot be used and writes the other files, the later of two with one id included in the refusals', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(
        ['a', fileOf('esv-a', 'one')],
        ['b', fileOf('esv-a', 'two')],
        ['c', fileOf('esv-c', '')]
      )
    );

    expect(told(outcomes)).toEqual([
      { id: 'esv-a', created: true, changed: true, failed: false },
      { id: 'esvs/secrets/b.json', failed: true },
      { id: 'esvs/secrets/c.json', failed: true },
    ]);
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['PUT /environment/secrets/esv-a']);
  });

  it.each<[string, Record<string, string>]>([
    ['no folder', {}],
    [
      'no file in the folder that ends with .json',
      { 'esvs/secrets/a.JSON': '{}' },
    ],
  ])(
    'gives no outcome and asks nothing of the tenant when there is %s',
    async (_title, files) => {
      const { tenant } = secretsTenant();

      expect(await push(tenant, files)).toEqual([]);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it.each([
    [
      'cannot be read',
      { status: 500, data: { message: 'broken' } },
      'Error reading secrets',
    ],
    [
      'holds no list',
      { data: { result: {} } },
      'Error reading secrets: the answer of the tenant holds no list',
    ],
  ])(
    'writes nothing and rejects when the list of the secrets %s',
    async (_title, answer, message) => {
      const { tenant } = secretsTenant({}, { [LIST]: answer as StubAnswer });

      const error = await push(
        tenant,
        filesOf(['a', fileOf('esv-a', 'one')])
      ).catch((thrown) => thrown);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(message);
      expect(reachableTextOf(error)).not.toContain('sample-bearer-token');
      expect(tenant.seen()).toEqual([LIST]);
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['says that more remain', { remainingPagedResults: 1 }],
    ['carries a cookie', { pagedResultsCookie: 'next' }],
  ])(
    'does not write a secret that a list that %s does not hold, and writes one that it holds',
    async (_title, more) => {
      const { tenant } = secretsTenant(
        { 'esv-b': heldSecret(['old']) },
        {},
        more
      );

      const outcomes = await push(
        tenant,
        filesOf(['a', fileOf('esv-a', 'one')], ['b', fileOf('esv-b', 'two')])
      );

      expect(told(outcomes).map(({ id, failed }) => [id, failed])).toEqual([
        ['esv-a', true],
        ['esv-b', false],
      ]);
      expect(outcomes[0].error?.originalErrors[0].message).toContain('is cut');
      expect(
        writes(tenant).map(({ method, path }) => `${method} ${path}`)
      ).toEqual(['POST /environment/secrets/esv-b/versions?_action=create']);
    }
  );

  it('does not write a secret that a list with an entry that cannot be read does not hold', async () => {
    const sparse: unknown[] = [];
    sparse.length = 2;
    const { tenant } = secretsTenant(
      {},
      { [LIST]: { data: { result: sparse, pagedResultsCookie: null } } }
    );

    const outcomes = await push(tenant, filesOf(['a', fileOf('esv-a', 'one')]));

    expect(told(outcomes)).toEqual([{ id: 'esv-a', failed: true }]);
    expect(writes(tenant)).toEqual([]);
  });

  it('sends no member that only Object.prototype holds', async () => {
    const { tenant } = secretsTenant();
    const prototype = Object.prototype as Record<string, unknown>;
    prototype.description = 'polluted description';
    prototype.encoding = 'pem';
    prototype.useInPlaceholders = false;
    try {
      await push(tenant, {
        'esvs/secrets/a.json': `${JSON.stringify({
          _id: 'esv-a',
          valueBase64: 'one',
        })}\n`,
      });
    } finally {
      delete prototype.description;
      delete prototype.encoding;
      delete prototype.useInPlaceholders;
    }

    expect(writes(tenant).map(({ body }) => body)).toEqual([
      {
        valueBase64: b64('one'),
        encoding: 'generic',
        useInPlaceholders: true,
      },
    ]);
  });

  it('fills the placeholders with the values of the state, and a value arrives byte for byte', async () => {
    const value =
      'a "quote", a \\ backslash,\na newline and {"json": "text"} ${X}';
    const { tenant } = secretsTenant();
    tenant.state.setEnv('ESV_A', value);

    await push(tenant, filesOf(['a', fileOf('esv-a', '${ESV_A}')]));

    const [{ body }] = writes(tenant);
    expect(
      Buffer.from(
        (body as { valueBase64: string }).valueBase64,
        'base64'
      ).toString('utf8')
    ).toBe(value);
    expect(Object.keys(body as object)).toEqual([
      'valueBase64',
      'description',
      'encoding',
      'useInPlaceholders',
    ]);
  });
});

describe('pushSecretsConfig: the ESVs that a secret names', () => {
  const MISSING = '&{esv.example.name}';
  const esvReads = (tenant: RoutedTenant) =>
    tenant.seen().filter((line) => line === 'GET /environment/variables');

  it('does not create a secret whose description names an ESV that the tenant does not hold', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', 'one', { description: MISSING })])
    );

    expect(outcomes[0].error?.originalErrors[0]).toMatchObject({
      code: 'ESV_PLACEHOLDER_UNRESOLVED',
    });
    expect(writes(tenant)).toEqual([]);
  });

  it('writes a secret that the tenant holds whose description names one, because the description is not sent', async () => {
    const { tenant } = secretsTenant({ 'esv-a': heldSecret(['old']) });

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', 'one', { description: MISSING })])
    );

    expect(told(outcomes)[0].failed).toBe(false);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('never reads a value for the ESVs that it names', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(
        ['a', fileOf('esv-a', MISSING, { description: 'plain' })],
        ['b', fileOf('esv-b', [MISSING], { description: 'plain' })]
      )
    );

    expect(told(outcomes).map(({ failed }) => failed)).toEqual([false, false]);
    expect(esvReads(tenant)).toEqual([]);
    expect(writes(tenant)).toHaveLength(2);
  });

  it('counts the secrets of the files as held, so that one may name another', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(
        ['a', fileOf('esv-a', 'one', { description: '&{esv.z}' })],
        ['z', fileOf('esv-z', 'one')]
      )
    );

    expect(told(outcomes).map(({ failed }) => failed)).toEqual([false, false]);
    expect(writes(tenant)).toHaveLength(2);
  });

  it('names nothing of a description that a placeholder of the file builds', async () => {
    const value = 'sentinel-name-part-77aa';
    const { tenant } = secretsTenant();
    tenant.state.setEnv('PART', value);

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', 'one', { description: '&{esv.${PART}}' })])
    );

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(reachableTextOf(outcomes)).not.toContain(value);
  });
});

describe('pushSecretsConfig: a write that fails after another one of the secret', () => {
  const create = 'POST /environment/secrets/esv-a/versions?_action=create';
  /** The message of the error below the error of the outcome. */
  const said = (outcomes: Awaited<ReturnType<typeof push>>) =>
    outcomes[0].error?.originalErrors[0].message;
  /** A tenant whose write of a version fails for one value. */
  const failsFor = (value: string, initial: Record<string, Held>) => {
    let number = 1;
    return secretsTenant(initial, {
      [create]: ({ body }) =>
        (body as { valueBase64: string }).valueBase64 === b64(value)
          ? { status: 500, data: {} }
          : { data: { version: String((number += 1)), status: 'ENABLED' } },
    });
  };

  it.each<[string, Record<string, Held>, object]>([
    [
      'the tenant holds',
      { 'esv-a': heldSecret(['old']) },
      {
        versions: [
          { version: '2', unchanged: false },
          { version: '3', unchanged: false },
        ],
      },
    ],
    [
      'the push creates',
      {},
      { created: true, versions: [{ version: '2', unchanged: false }] },
    ],
  ])(
    'says that a secret that %s was partly written and what was written, and a push again ends with the last version',
    async (_title, initial, written) => {
      const { tenant, held } = failsFor('three', initial);
      const files = filesOf(['a', fileOf('esv-a', ['one', 'two', 'three'])]);

      const outcomes = await push(tenant, files);

      expect(told(outcomes)).toEqual([
        { id: 'esv-a', ...written, failed: true },
      ]);
      expect(said(outcomes)).toBe(
        'The secret was partly written: a version of the file that is not its last one can be the active version now. Run the push again.'
      );
      expect(reachableTextOf(outcomes)).not.toContain(b64('three'));

      tenant.route({ [create]: undefined });
      const again = await push(tenant, files);

      expect(again.filter(({ error }) => error)).toEqual([]);
      const { versions } = held['esv-a'];
      expect(versions[versions.length - 1].valueBase64).toBe(b64('three'));
    }
  );

  it('says partly written when the first version after the creation of a secret fails', async () => {
    const { tenant } = failsFor('two', {});

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', ['one', 'two'])])
    );

    expect(told(outcomes)).toEqual([
      { id: 'esv-a', created: true, failed: true },
    ]);
    expect(said(outcomes)).toContain('partly written');
  });

  it.each<[string, Record<string, Held>, Record<string, StubAnswer>]>([
    [
      'the first version of a secret that the tenant holds',
      { 'esv-a': heldSecret(['old']) },
      { [create]: { status: 500, data: {} } },
    ],
    [
      'the creation of a secret',
      {},
      { 'PUT /environment/secrets/esv-a': { status: 500, data: {} } },
    ],
  ])(
    'does not say partly written when %s fails',
    async (_title, initial, override) => {
      const { tenant } = secretsTenant(initial, override);

      const outcomes = await push(
        tenant,
        filesOf(['a', fileOf('esv-a', ['one', 'two'])])
      );

      expect(told(outcomes)).toEqual([{ id: 'esv-a', failed: true }]);
      expect(reachableTextOf(outcomes)).not.toContain('partly written');
    }
  );
});

describe('pushSecretsConfig: what an outcome says, and what is held for the ESV check', () => {
  it('says that the second version of a new secret is unchanged when it is the value of the first', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', ['one', 'one'])])
    );

    expect(outcomes[0].versions).toEqual([{ version: '1', unchanged: true }]);
  });

  it('says that a new secret changed also when the tenant names no active version in its answer', async () => {
    const { tenant } = secretsTenant(
      {},
      { 'PUT /environment/secrets/esv-a': { data: {} } }
    );

    const outcomes = await push(tenant, filesOf(['a', fileOf('esv-a', 'one')]));

    expect(outcomes[0].changed).toBe(true);
  });

  it('stops counting the secrets of the files as held when the push is over', async () => {
    const { tenant } = secretsTenant(
      {},
      { 'PUT /environment/secrets/esv-z': { status: 500, data: {} } }
    );
    await push(tenant, filesOf(['z', fileOf('esv-z', 'one')]));

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a', 'one', { description: '&{esv.z}' })])
    );

    expect(outcomes[0].error?.originalErrors[0]).toMatchObject({
      code: 'ESV_PLACEHOLDER_UNRESOLVED',
    });
  });
});

describe('pushSecretsConfig: an id that a pull would not give back', () => {
  it.each(['esv-ü', 'esv.dot', 'esv a'])(
    'sends nothing for the id %s, whose placeholder is not made of capital letters, digits and underscores',
    async (id) => {
      const { tenant } = secretsTenant();

      const outcomes = await push(tenant, filesOf(['a', fileOf(id, 'one')]));

      expect(told(outcomes)).toEqual([
        { id: 'esvs/secrets/a.json', failed: true },
      ]);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('refuses the later of two files whose ids make one placeholder: the id that sorts first keeps it', async () => {
    const { tenant } = secretsTenant();

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a_b', 'one')], ['b', fileOf('esv-a-b', 'one')])
    );

    expect(told(outcomes).map(({ id, failed }) => [id, failed])).toEqual([
      ['esv-a-b', false],
      ['esvs/secrets/a.json', true],
    ]);
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['PUT /environment/secrets/esv-a-b']);
  });

  it('does not create a secret whose placeholder another secret of the tenant has, and writes one that the tenant holds', async () => {
    const { tenant } = secretsTenant({
      'esv-a-b': heldSecret(['old']),
      'esv-c-d': heldSecret(['old']),
      'esv-c_d': heldSecret(['old']),
    });

    const outcomes = await push(
      tenant,
      filesOf(['a', fileOf('esv-a_b', 'one')], ['c', fileOf('esv-c_d', 'one')])
    );

    expect(told(outcomes).map(({ id, failed }) => [id, failed])).toEqual([
      ['esv-a_b', true],
      ['esv-c_d', false],
    ]);
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['POST /environment/secrets/esv-c_d/versions?_action=create']);
  });
});

describe('what a tenant answers to a request that carries a value never reaches a caller', () => {
  const PLAIN = 'sentinel-value-9f3a';
  const ENCODED = b64(PLAIN);

  /** An answer that holds the value, plain and encoded, in every place where a server says why it refused. */
  const echo = ({ body }: { body: unknown }): StubAnswer => {
    const { valueBase64 } = body as { valueBase64: string };
    const said = `refused ${valueBase64} ${Buffer.from(valueBase64, 'base64')}`;
    return {
      status: 400,
      headers: { 'x-echo': valueBase64, 'x-forgerock-transactionid': 't-1' },
      data: {
        code: 400,
        message: said,
        reason: said,
        detail: { valueBase64, said },
        error: said,
        error_description: said,
        echo: body,
      },
    };
  };

  it.each<[string, Record<string, Held>, string]>([
    ['the creation of a secret', {}, 'PUT /environment/secrets/esv-a'],
    [
      'the creation of a version',
      { 'esv-a': heldSecret(['old']) },
      'POST /environment/secrets/esv-a/versions?_action=create',
    ],
  ])(
    'when %s is refused: not in the outcome, its errors, or a message, and the status stays',
    async (_title, initial, route) => {
      const { tenant } = secretsTenant(initial, { [route]: echo });
      const heard: string[] = [];
      tenant.state.setPrintHandler((message) => heard.push(String(message)));
      tenant.state.setDebugHandler((message) => heard.push(String(message)));
      tenant.state.setVerboseHandler((message) => heard.push(String(message)));
      tenant.state.setEnv('ESV_A', PLAIN);

      const outcomes = await push(
        tenant,
        filesOf(['a', fileOf('esv-a', '${ESV_A}')])
      );

      // the control: the answer does hold the value
      expect(echo({ body: { valueBase64: ENCODED } }).data).toEqual(
        expect.objectContaining({ message: expect.stringContaining(PLAIN) })
      );
      const [{ error }] = outcomes;
      expect(error).toBeInstanceOf(FrodoError);
      const text = [
        reachableTextOf(outcomes),
        everythingOf(error),
        String(error),
        heard.join('\n'),
      ].join('\n');
      expect(text).not.toContain(PLAIN);
      expect(text).not.toContain(ENCODED);
      expect(text).not.toContain('sample-bearer-token');
      expect(text).toContain('400');
      expect(text).toContain('t-1');
    }
  );
});

/**
 * A secret with a destroyed version, a disabled one, two old enabled ones, an enabled one that is loaded, and the active one.
 */
const oldVersions = (): Held => ({
  description: 'kept by the tenant',
  encoding: 'generic',
  useInPlaceholders: true,
  activeVersion: '6',
  loadedVersion: '5',
  versions: [
    { version: '1', status: 'DESTROYED' },
    { version: '2', status: 'DISABLED' },
    { version: '3', status: 'ENABLED', valueBase64: b64('three') },
    { version: '4', status: 'ENABLED', valueBase64: b64('four') },
    {
      version: '5',
      status: 'ENABLED',
      loaded: true,
      valueBase64: b64('five'),
    },
    { version: '6', status: 'ENABLED', valueBase64: b64('six') },
  ],
});

describe('pushSecretsConfig with prune', () => {
  /** A push with the options given, which ask for a prune unless they say otherwise. */
  const pruned = (
    tenant: RoutedTenant,
    files: Record<string, string>,
    options: object = { prune: true }
  ) =>
    pushSecretsConfig({
      ...options,
      reader: readerOf(files),
      state: tenant.state,
    });
  const lines = (tenant: RoutedTenant) =>
    tenant
      .requests()
      .filter(({ method }) => method !== 'GET')
      .map(({ method, path }) => `${method} ${path}`);

  it('deletes the old versions of a secret before it writes one: not the active one, the disabled one or the destroyed one', async () => {
    const { tenant } = secretsTenant({ 'esv-a': oldVersions() });

    const outcomes = await pruned(
      tenant,
      filesOf(['a', fileOf('esv-a', 'seven')])
    );

    // the versions are asked for newest first, and deleted in that order
    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-a',
      'GET /environment/secrets/esv-a/versions',
      'DELETE /environment/secrets/esv-a/versions/4',
      'DELETE /environment/secrets/esv-a/versions/3',
      'GET /environment/secrets/esv-a',
      'POST /environment/secrets/esv-a/versions?_action=create',
    ]);
    expect(told(outcomes)).toEqual([
      {
        id: 'esv-a',
        pruned: ['4', '3'],
        versions: [{ version: '7', unchanged: false }],
        changed: true,
        failed: false,
      },
    ]);
  });

  it('prunes each secret before its own versions, and nothing of a secret that the tenant does not hold or of a file that cannot be used', async () => {
    const { tenant } = secretsTenant({
      'esv-a': oldVersions(),
      'esv-c': oldVersions(),
    });

    const outcomes = await pruned(
      tenant,
      filesOf(
        ['a', fileOf('esv-a', 'seven')],
        ['b', fileOf('esv-new', 'one')],
        ['c', fileOf('esv-c', '')]
      )
    );

    expect(lines(tenant)).toEqual([
      'DELETE /environment/secrets/esv-a/versions/4',
      'DELETE /environment/secrets/esv-a/versions/3',
      'POST /environment/secrets/esv-a/versions?_action=create',
      'PUT /environment/secrets/esv-new',
    ]);
    expect(told(outcomes).map(({ id, pruned }) => [id, pruned])).toEqual([
      ['esv-a', ['4', '3']],
      ['esv-new', undefined],
      ['esvs/secrets/c.json', undefined],
    ]);
  });

  it('writes nothing for a secret whose delete fails, says what was deleted before, and goes on with the others', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions(), 'esv-b': heldSecret(['old']) },
      {
        'DELETE /environment/secrets/esv-a/versions/3': {
          status: 500,
          data: { message: 'broken' },
        },
      }
    );

    const outcomes = await pruned(
      tenant,
      filesOf(['a', fileOf('esv-a', 'seven')], ['b', fileOf('esv-b', 'two')])
    );

    expect(told(outcomes)).toEqual([
      { id: 'esv-a', pruned: ['4'], failed: true },
      {
        id: 'esv-b',
        pruned: [],
        versions: [{ version: '2', unchanged: false }],
        changed: true,
        failed: false,
      },
    ]);
    expect(lines(tenant)).toEqual([
      'DELETE /environment/secrets/esv-a/versions/4',
      'DELETE /environment/secrets/esv-a/versions/3',
      'POST /environment/secrets/esv-b/versions?_action=create',
    ]);
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
  });

  const deletes = (tenant: RoutedTenant) =>
    tenant.seen().filter((line) => line.startsWith('DELETE'));
  /** What the prune of one secret deletes, the disabled versions kept, on the same secret. */
  const pruneOfOne = async (keepLoaded: boolean) => {
    const { tenant } = secretsTenant({ 'esv-a': oldVersions() });
    await pruneVersionsOfSecret({
      secretId: 'esv-a',
      keepLoaded,
      keepDeactivated: true,
      state: tenant.state,
    });
    return deletes(tenant);
  };

  it('deletes exactly what the prune of one secret deletes when it keeps the disabled and the loaded versions', async () => {
    const expected = await pruneOfOne(true);
    const { tenant } = secretsTenant({ 'esv-a': oldVersions() });

    await pruned(tenant, filesOf(['a', fileOf('esv-a', 'seven')]));

    expect(expected.length).toBeGreaterThan(0);
    expect(deletes(tenant)).toEqual(expected);
  });

  it('keeps a loaded version that is not the active one, which the prune of one secret deletes unless it is told to keep it', async () => {
    // the command calls the prune of one secret with keepLoaded false
    const command = await pruneOfOne(false);
    const { tenant, held } = secretsTenant({ 'esv-a': oldVersions() });

    await pruned(tenant, filesOf(['a', fileOf('esv-a', 'seven')]));

    expect(command).toContain('DELETE /environment/secrets/esv-a/versions/5');
    expect(deletes(tenant)).not.toContain(
      'DELETE /environment/secrets/esv-a/versions/5'
    );
    expect(held['esv-a'].versions[4].status).toBe('ENABLED');
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['its entry says so', {}, { loaded: true }],
    [
      'its entry says so and the secret names none',
      { loadedVersion: '' },
      { loaded: true },
    ],
    [
      'its entry says so in a text',
      { loadedVersion: '', loaded: false },
      { loaded: 'true' },
    ],
    ['the read of the secret names it', { loadedVersion: '4' }, {}],
    ['the read of the secret names it as a number', { loadedVersion: 4 }, {}],
  ])(
    'neither lists nor deletes a version that is loaded because %s',
    async (_title, secret, entry) => {
      const { tenant } = secretsTenant(
        { 'esv-a': oldVersions() },
        {
          'GET /environment/secrets/esv-a': {
            data: {
              _id: 'esv-a',
              encoding: 'generic',
              activeVersion: '6',
              ...secret,
            },
          },
          'GET /environment/secrets/esv-a/versions': {
            data: [
              { version: '6', status: 'ENABLED' },
              { version: '4', status: 'ENABLED', ...entry },
              { version: '3', status: 'ENABLED' },
            ],
          },
        }
      );
      const files = filesOf(['a', fileOf('esv-a', 'seven')]);

      const found = await findSecretsConfigVersionsToPrune({
        reader: readerOf(files),
        state: tenant.state,
      });
      const outcomes = await pruned(tenant, files);

      expect(found.keepLoaded).toBe(true);
      expect(found.plan[0].versions.map(({ version }) => version)).toEqual([
        '3',
      ]);
      expect(outcomes[0].pruned).toEqual(['3']);
    }
  );

  const versionsOfA = 'GET /environment/secrets/esv-a/versions';

  it.each<[string, Record<string, StubAnswer>]>([
    [
      'the secret cannot be read',
      { 'GET /environment/secrets/esv-a': { status: 500, data: {} } },
    ],
    [
      'its versions cannot be read',
      { [versionsOfA]: { status: 500, data: {} } },
    ],
    [
      'its versions come as a page of a list that is cut',
      {
        [versionsOfA]: {
          data: {
            result: [
              { version: '6', status: 'ENABLED' },
              { version: '5', status: 'ENABLED' },
              { version: '3', status: 'ENABLED' },
            ],
            pagedResultsCookie: 'next',
          },
        },
      },
    ],
    [
      'the answer for its versions holds no list',
      { [versionsOfA]: { data: {} } },
    ],
    [
      'the list of its versions holds an entry that cannot be read',
      {
        [versionsOfA]: {
          data: [
            { version: '6', status: 'ENABLED' },
            { version: '5', status: 'ENABLED' },
            { version: '3', status: 'ENABLED' },
            null,
          ],
        },
      },
    ],
    ...[
      ['a text', 'two'],
      ['a number', 2],
      ['an entry without a version', { status: 'ENABLED' }],
      ['an entry without a status', { version: '2' }],
      ['the number of another', { version: '3', status: 'ENABLED' }],
    ].map(([what, entry]): [string, Record<string, StubAnswer>] => [
      `its versions hold ${what}`,
      {
        [versionsOfA]: {
          data: [
            // the active version is there, so that only the check of the entry can refuse the list
            { version: '6', status: 'ENABLED' },
            { version: '5', status: 'ENABLED' },
            { version: '4', status: 'ENABLED' },
            { version: '3', status: 'ENABLED' },
            entry,
          ],
        },
      },
    ]),
    ...[
      ['names no active version', {}],
      ['names an active version that is a number', { activeVersion: 5 }],
      ['names an active version that it does not have', { activeVersion: '9' }],
      ['names a destroyed version as active', { activeVersion: '1' }],
    ].map(([what, more]): [string, Record<string, StubAnswer>] => [
      `the read of the secret ${what}`,
      {
        'GET /environment/secrets/esv-a': {
          data: {
            _id: 'esv-a',
            encoding: 'generic',
            loadedVersion: '5',
            loaded: true,
            ...(more as Record<string, unknown>),
          },
        },
      },
    ]),
  ])(
    'deletes and writes nothing for a secret when %s, and the preview lists nothing for it',
    async (_title, override) => {
      const { tenant } = secretsTenant(
        { 'esv-a': oldVersions(), 'esv-b': oldVersions() },
        override
      );
      const files = filesOf(
        ['a', fileOf('esv-a', 'seven')],
        ['b', fileOf('esv-b', 'seven')]
      );

      const found = await findSecretsConfigVersionsToPrune({
        reader: readerOf(files),
        state: tenant.state,
      });
      const outcomes = await pruned(tenant, files);

      expect(found.plan.map(({ secretId }) => secretId)).toEqual(['esv-b']);
      expect(found.outcomes[0].error?.message).toBe('Error processing esv-a');
      expect(told(outcomes)[0]).toEqual({
        id: 'esv-a',
        pruned: [],
        failed: true,
      });
      expect(lines(tenant)).toEqual([
        'DELETE /environment/secrets/esv-b/versions/4',
        'DELETE /environment/secrets/esv-b/versions/3',
        'POST /environment/secrets/esv-b/versions?_action=create',
      ]);
      expect(reachableTextOf([outcomes, found])).not.toContain(
        'sample-bearer-token'
      );
    }
  );

  it('deletes and writes nothing when the list of the secrets cannot be read', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions() },
      { [LIST]: { status: 500, data: {} } }
    );

    await expect(
      pruned(tenant, filesOf(['a', fileOf('esv-a', 'seven')]))
    ).rejects.toThrow('Error reading secrets');
    expect(tenant.seen()).toEqual([LIST]);
  });

  it('deletes nothing for a secret that a cut list of secrets does not hold, and prunes one that it holds', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions(), 'esv-b': oldVersions() },
      {
        [LIST]: {
          data: {
            result: [{ _id: 'esv-b', activeVersion: '6' }],
            remainingPagedResults: 1,
          },
        },
      }
    );
    const files = filesOf(
      ['a', fileOf('esv-a', 'seven')],
      ['b', fileOf('esv-b', 'seven')]
    );

    const found = await findSecretsConfigVersionsToPrune({
      reader: readerOf(files),
      state: tenant.state,
    });
    const outcomes = await pruned(tenant, files);

    expect(found.plan.map(({ secretId }) => secretId)).toEqual(['esv-b']);
    expect(told(outcomes).map(({ id, pruned }) => [id, pruned])).toEqual([
      ['esv-a', undefined],
      ['esv-b', ['4', '3']],
    ]);
    expect(lines(tenant)).toEqual([
      'DELETE /environment/secrets/esv-b/versions/4',
      'DELETE /environment/secrets/esv-b/versions/3',
      'POST /environment/secrets/esv-b/versions?_action=create',
    ]);
  });

  it('lists and deletes by the number, status and loaded state only, whatever else an entry holds', async () => {
    const sentinel = 'sentinel-version-member-55d0';
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions() },
      {
        [versionsOfA]: {
          data: [
            {
              version: '6',
              status: 'ENABLED',
              valueBase64: b64(sentinel),
              value: sentinel,
            },
            { version: '5', status: 'ENABLED' },
            {
              version: 4,
              status: 'ENABLED',
              valueBase64: b64(sentinel),
              createDate: sentinel,
            },
          ],
        },
      }
    );
    const files = filesOf(['a', fileOf('esv-a', 'seven')]);

    const found = await findSecretsConfigVersionsToPrune({
      reader: readerOf(files),
      state: tenant.state,
    });
    const outcomes = await pruned(tenant, files);

    expect(found.plan).toEqual([
      {
        secretId: 'esv-a',
        versions: [{ version: '4', status: 'ENABLED', loaded: false }],
      },
    ]);
    expect(outcomes[0].pruned).toEqual(['4']);
    const text = reachableTextOf([found, outcomes]);
    expect(text).not.toContain(sentinel);
    expect(text).not.toContain(b64(sentinel));
  });

  it('does not count a version as deleted that the tenant answers it cannot delete there, and goes on', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions() },
      {
        'DELETE /environment/secrets/esv-a/versions/4': {
          status: 403,
          data: {
            code: 403,
            message:
              'This operation is not available in PingOne Advanced Identity Cloud.',
          },
        },
      }
    );

    const outcomes = await pruned(
      tenant,
      filesOf(['a', fileOf('esv-a', 'seven')])
    );

    expect(told(outcomes)).toEqual([
      {
        id: 'esv-a',
        pruned: ['3'],
        versions: [{ version: '7', unchanged: false }],
        changed: true,
        failed: false,
      },
    ]);
    expect(lines(tenant)).toEqual([
      'DELETE /environment/secrets/esv-a/versions/4',
      'DELETE /environment/secrets/esv-a/versions/3',
      'POST /environment/secrets/esv-a/versions?_action=create',
    ]);
  });

  it.each<[string, object]>([
    ['left out', {}],
    ['undefined', { prune: undefined }],
    ['false', { prune: false }],
    ['a text', { prune: 'true' }],
    ['a number', { prune: 1 }],
  ])('deletes nothing when prune is %s', async (_title, options) => {
    const { tenant } = secretsTenant({ 'esv-a': oldVersions() });

    await pruned(tenant, filesOf(['a', fileOf('esv-a', 'seven')]), options);

    expect(lines(tenant)).toEqual([
      'POST /environment/secrets/esv-a/versions?_action=create',
    ]);
  });

  it('does not take prune from Object.prototype', async () => {
    const { tenant } = secretsTenant({ 'esv-a': oldVersions() });
    const prototype = Object.prototype as { prune?: boolean };
    prototype.prune = true;
    try {
      await push(tenant, filesOf(['a', fileOf('esv-a', 'seven')]));
    } finally {
      delete prototype.prune;
    }

    expect(lines(tenant)).toEqual([
      'POST /environment/secrets/esv-a/versions?_action=create',
    ]);
  });
});

describe('a prune and what the read of a secret says of the loaded version', () => {
  /** The versions of the secret, none of them flagged as loaded: 6 is active, 2 disabled, 1 destroyed. */
  const unflagged = ['6', '5', '4', '3', '2', '1'].map((version) => ({
    version,
    status:
      version === '2' ? 'DISABLED' : version === '1' ? 'DESTROYED' : 'ENABLED',
  }));

  /** The preview and then the push with prune of a secret whose read holds the members given. */
  const prune = async (
    members: Record<string, unknown>,
    versions: Record<string, unknown>[] = unflagged
  ) => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions() },
      {
        'GET /environment/secrets/esv-a': {
          data: {
            _id: 'esv-a',
            encoding: 'generic',
            activeVersion: '6',
            ...members,
          },
        },
        'GET /environment/secrets/esv-a/versions': { data: versions },
      }
    );
    const files = filesOf(['a', fileOf('esv-a', 'seven')]);
    const found = await findSecretsConfigVersionsToPrune({
      reader: readerOf(files),
      state: tenant.state,
    });
    const outcomes = await pushSecretsConfig({
      reader: readerOf(files),
      prune: true,
      state: tenant.state,
    });
    return {
      planned: found.plan.flatMap((entry) =>
        entry.versions.map(({ version }) => version)
      ),
      found,
      outcomes,
      tenant,
    };
  };

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      'an empty text and loaded false, as the tenant answers for a secret that was never loaded',
      { loadedVersion: '', loaded: false },
      ['5', '4', '3'],
    ],
    ['a version', { loadedVersion: '4', loaded: true }, ['5', '3']],
    ['a version as a number', { loadedVersion: 4 }, ['5', '3']],
    ['a version with a leading zero', { loadedVersion: '05' }, ['4', '3']],
    ['a destroyed version', { loadedVersion: '1' }, ['5', '4', '3']],
    ['the active version', { loadedVersion: '6' }, ['5', '4', '3']],
  ])(
    'lists and deletes the old versions but the loaded one when the read says %s',
    async (_title, members, deleted) => {
      const { planned, outcomes } = await prune(members);

      expect(planned).toEqual(deleted);
      expect(outcomes[0].pruned).toEqual(deleted);
      expect(outcomes[0].error).toBeUndefined();
    }
  );

  /** The same versions, the entry of one of them holding the given `loaded`. */
  const flagged = (version: string, loaded: unknown) =>
    unflagged.map((entry) =>
      entry.version === version ? { ...entry, loaded } : entry
    );

  it.each<[string, Record<string, unknown>]>([
    ['nothing of a loaded version', {}],
    ['a null loadedVersion', { loadedVersion: null, loaded: false }],
    ['an empty loadedVersion alone', { loadedVersion: '' }],
    [
      'an empty loadedVersion and that it is loaded',
      { loadedVersion: '', loaded: true },
    ],
  ])(
    'keeps the version whose entry says it is loaded when the read says %s',
    async (_title, members) => {
      const { planned, outcomes } = await prune(members, flagged('4', true));

      expect(planned).toEqual(['5', '3']);
      expect(outcomes[0].pruned).toEqual(['5', '3']);
    }
  );

  it.each<[string, unknown]>([
    ['false as a text', 'false'],
    ['true as a text', 'true'],
    ['the number 1', 1],
    ['false', false],
  ])(
    'deletes nothing when the read names none and an entry holds %s for loaded',
    async (_title, loaded) => {
      const { planned, tenant } = await prune({}, flagged('4', loaded));

      expect(planned).toEqual([]);
      expect(writes(tenant)).toEqual([]);
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['a version with a blank after it', { loadedVersion: '4 ' }],
    ['a version with a blank before it', { loadedVersion: ' 4' }],
    ['a blank', { loadedVersion: ' ' }],
    ['a text that is no number', { loadedVersion: 'v4' }],
    ['a number with a point', { loadedVersion: '4.0' }],
    ['a number that is not whole', { loadedVersion: 4.5 }],
    ['a negative number', { loadedVersion: -1 }],
    ['true', { loadedVersion: true }],
    ['false', { loadedVersion: false }],
    ['an object', { loadedVersion: { version: '4' } }],
    ['a list', { loadedVersion: ['4'] }],
    ['a version that the list does not hold', { loadedVersion: '9' }],
    ['a number that the list does not hold', { loadedVersion: 0 }],
    ['nothing of a loaded version', {}],
    ['only that it is not loaded', { loaded: false }],
    ['that it is loaded and no version', { loaded: true }],
    ['a null version', { loadedVersion: null }],
    [
      'a null version and that it is not loaded',
      { loadedVersion: null, loaded: false },
    ],
    ['an empty version alone', { loadedVersion: '' }],
    [
      'an empty version and that it is loaded',
      { loadedVersion: '', loaded: true },
    ],
    [
      'an empty version and false as a text',
      { loadedVersion: '', loaded: 'false' },
    ],
  ])(
    'lists, deletes and writes nothing when the read says %s',
    async (_title, members) => {
      const { found, planned, outcomes, tenant } = await prune(members);

      expect(planned).toEqual([]);
      expect(found.outcomes[0].error?.message).toBe('Error processing esv-a');
      expect(everythingOf(outcomes[0].error)).toContain(
        'do not say which of its versions is loaded'
      );
      expect(told(outcomes)).toEqual([
        { id: 'esv-a', pruned: [], failed: true },
      ]);
      expect(writes(tenant)).toEqual([]);
    }
  );
});

describe('findSecretsConfigVersionsToPrune', () => {
  const find = (
    tenant: RoutedTenant,
    files: Record<string, string>,
    select?: { id: string }
  ) =>
    findSecretsConfigVersionsToPrune({
      reader: readerOf(files),
      select,
      state: tenant.state,
    });
  const FILES = filesOf(
    ['a', fileOf('esv-a', 'seven')],
    ['b', fileOf('esv-new', 'one')],
    ['c', fileOf('esv-c', '')],
    ['d', fileOf('esv-d', 'two')]
  );
  const tenantOfTheFiles = () =>
    secretsTenant({
      'esv-a': oldVersions(),
      'esv-d': heldSecret(['one']),
    });

  it('lists what the push would delete, and sends only reads', async () => {
    const { tenant } = tenantOfTheFiles();

    const found = await find(tenant, FILES);

    expect(writes(tenant)).toEqual([]);
    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-a',
      'GET /environment/secrets/esv-a/versions',
      'GET /environment/secrets/esv-d',
      'GET /environment/secrets/esv-d/versions',
    ]);
    expect(found.keepLoaded).toBe(true);
    expect(found.keepDeactivated).toBe(true);
    expect(
      found.plan.map(({ secretId, versions }) => [
        secretId,
        versions.map(({ version }) => version),
      ])
    ).toEqual([
      ['esv-a', ['4', '3']],
      ['esv-d', []],
    ]);
    expect(found.outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual(
      [
        ['esv-a', false],
        ['esv-d', false],
        ['esv-new', false],
        ['esvs/secrets/c.json', true],
      ]
    );
  });

  it('lists exactly what the push with prune then deletes', async () => {
    const { tenant } = tenantOfTheFiles();
    const found = await find(tenant, FILES);
    const planned = found.plan.flatMap(({ secretId, versions }) =>
      versions.map(
        ({ version }) =>
          `DELETE /environment/secrets/${secretId}/versions/${version}`
      )
    );

    await pushSecretsConfig({
      reader: readerOf(FILES),
      prune: true,
      state: tenant.state,
    });

    expect(tenant.seen().filter((line) => line.startsWith('DELETE'))).toEqual(
      planned
    );
    expect(planned.length).toBeGreaterThan(0);
  });

  it('looks at the selected secret only', async () => {
    const { tenant } = tenantOfTheFiles();

    const found = await find(tenant, FILES, { id: 'esv-d' });

    expect(found.plan.map(({ secretId }) => secretId)).toEqual(['esv-d']);
    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-d',
      'GET /environment/secrets/esv-d/versions',
    ]);
  });

  it('gives the outcome that no file holds the selection, and sends nothing', async () => {
    const { tenant } = tenantOfTheFiles();

    const found = await find(tenant, filesOf(['a', fileOf('esv-a', 'seven')]), {
      id: 'esv-none',
    });

    expect(found.plan).toEqual([]);
    expect(found.outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual(
      [['esv-none', true]]
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('asks nothing of the tenant when no file can be used', async () => {
    const { tenant } = tenantOfTheFiles();

    const found = await find(tenant, filesOf(['a', fileOf('esv-a', '')]));

    expect(found.outcomes).toHaveLength(1);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives the error of a secret whose versions cannot be read, without the request, and goes on', async () => {
    const { tenant } = secretsTenant(
      { 'esv-a': oldVersions(), 'esv-d': heldSecret(['one']) },
      {
        'GET /environment/secrets/esv-a/versions': {
          status: 500,
          data: { message: 'broken' },
        },
      }
    );

    const found = await find(tenant, FILES);

    expect(found.plan.map(({ secretId }) => secretId)).toEqual(['esv-d']);
    expect(found.outcomes[0].error?.message).toBe('Error processing esv-a');
    expect(reachableTextOf(found)).not.toContain('sample-bearer-token');
  });

  it('cannot tell of a secret that a cut list does not hold', async () => {
    const { tenant } = secretsTenant({}, {}, { remainingPagedResults: 2 });

    const found = await find(tenant, filesOf(['a', fileOf('esv-a', 'seven')]));

    expect(found.plan).toEqual([]);
    expect(found.outcomes[0].error?.originalErrors[0].message).toContain(
      'is cut'
    );
  });
});
