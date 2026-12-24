/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/SecretsOps.secretsSelect
 *
 * The selection of one secret, `{ id }`, in a pull and a push of the file set of the ESV secrets: the pull reads the versions of
 * the selected secret only, the push uses the file that holds that `_id` and nothing else, and a selection that is refused, or
 * that no secret or file matches, is said and sends no write.
 *
 * Hermetic: made-up secrets, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { FrodoLib } from '../../lib/FrodoLib';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import {
  countingReader,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { FrodoError } from '../FrodoError';
import { type ObjectSelector } from '../OpsTypes';
import { pullSecretsConfig, pushSecretsConfig } from './SecretsOps';

afterEach(restoreAdapter);

const LIST = 'GET /environment/secrets';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';
const VERSIONS = (id: string) => `GET /environment/secrets/${id}/versions`;

const entry = (id: string) => ({
  _id: id,
  activeVersion: '1',
  description: 'a sample description',
  encoding: 'generic',
  useInPlaceholders: true,
  // as a tenant answers for a secret that is not loaded
  loadedVersion: '',
  loaded: false,
});

/** A tenant that holds `esv-a` and `esv-b`, one version each, and answers every write. */
const tenantOfTwo = (): RoutedTenant =>
  routedTenant(
    {
      [LIST]: {
        data: {
          result: [entry('esv-a'), entry('esv-b'), entry('esv-é')],
          pagedResultsCookie: null,
        },
      },
      'GET /environment/secrets/*': {
        data: [{ version: '1', status: 'ENABLED' }],
      },
      'GET /environment/secrets/esv-a': { data: entry('esv-a') },
      'GET /environment/secrets/esv-b': { data: entry('esv-b') },
      'PUT /environment/secrets/*': { data: { activeVersion: '1' } },
      'POST /environment/secrets/*': { data: { version: '2' } },
    },
    { scope: SCOPE }
  );

const file = (id: string, more: Record<string, unknown> = {}): string =>
  `${JSON.stringify({
    _id: id,
    description: 'a sample description',
    encoding: 'generic',
    useInPlaceholders: true,
    valueBase64: 'a plain value',
    ...more,
  })}\n`;

/** The files of the set; their names say nothing about the secrets that they hold. */
const FILES = {
  'esvs/secrets/one.json': file('esv-a'),
  'esvs/secrets/two.json': file('esv-b'),
  'esvs/secrets/three.json': file('esv-new'),
};

/** The selections that are refused. */
const REFUSED: [string, unknown][] = [
  ['an empty object', {}],
  ['an empty id', { id: '' }],
  ['a name', { name: 'esv-a' }],
  ['prefixes', { prefixes: ['esv-'] }],
  ['an id and a name', { id: 'esv-a', name: 'esv-a' }],
  ['an id that is no text', { id: 5 }],
  [
    'a getter',
    Object.defineProperty({}, 'id', {
      enumerable: true,
      get: () => {
        throw new Error('read');
      },
    }),
  ],
  [
    'a revoked proxy',
    (() => {
      const { proxy, revoke } = Proxy.revocable({ id: 'esv-a' }, {});
      revoke();
      return proxy;
    })(),
  ],
  ['a text', 'esv-a'],
];

describe('pullSecretsConfig with a selection', () => {
  it('reads the list and the versions of the selected secret only, writes its file and owns no folder', async () => {
    const tenant = tenantOfTwo();

    const { fileSet, findings } = await pullSecretsConfig({
      select: { id: 'esv-b' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST, VERSIONS('esv-b')]);
    expect(findings).toEqual([]);
    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'esvs/secrets/esv-b.json',
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('reads the list only with the active version alone', async () => {
    const tenant = tenantOfTwo();

    const { fileSet } = await pullSecretsConfig({
      select: { id: 'esv-a' },
      activeOnly: true,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST]);
    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'esvs/secrets/esv-a.json',
    ]);
  });

  it('says that the list holds no secret with the id, and reads no versions', async () => {
    const tenant = tenantOfTwo();

    const { fileSet, findings } = await pullSecretsConfig({
      select: { id: 'esv-none' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST]);
    expect(findings).toEqual([
      {
        kind: 'unreadable',
        id: 'esv-none',
        message: 'the list holds no secret with this id',
      },
    ]);
    expect(fileSet.files).toEqual([]);
  });

  it('keeps the findings about the selected secret only', async () => {
    const tenant = tenantOfTwo();

    const { findings } = await pullSecretsConfig({
      select: { id: 'esv-é' },
      state: tenant.state,
    });

    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'esv-é'],
    ]);
  });

  it.each(REFUSED)(
    'gives one refused finding and sends nothing for %s',
    async (_title, select) => {
      const tenant = tenantOfTwo();

      const { fileSet, findings } = await pullSecretsConfig({
        select: select as ObjectSelector,
        state: tenant.state,
      });

      expect(findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('does not take a selection from Object.prototype', async () => {
    const tenant = tenantOfTwo();
    const prototype = Object.prototype as { select?: unknown };
    prototype.select = { id: 'esv-a' };
    try {
      await pullSecretsConfig({ state: tenant.state });
    } finally {
      delete prototype.select;
    }

    expect(tenant.seen()).toContain(VERSIONS('esv-b'));
  });
});

describe('pushSecretsConfig with a selection', () => {
  const push = (
    tenant: RoutedTenant,
    select: unknown,
    files: Record<string, string> = FILES
  ) =>
    pushSecretsConfig({
      reader: readerOf(files),
      select: select as ObjectSelector,
      state: tenant.state,
    });

  it('writes the secret of the file that holds the id, whatever the file is called, and no other', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(tenant, { id: 'esv-b' });

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['esv-b', false],
    ]);
    expect(tenant.seen()).toEqual([
      LIST,
      'GET /environment/secrets/esv-b',
      'POST /environment/secrets/esv-b/versions?_action=create',
    ]);
  });

  it('creates the selected secret when the tenant does not hold it', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(tenant, { id: 'esv-new' });

    expect(outcomes).toEqual([{ id: 'esv-new', created: true, changed: true }]);
    expect(tenant.seen()).toEqual([LIST, 'PUT /environment/secrets/esv-new']);
  });

  it('neither checks nor writes another secret, also one that names a missing ESV', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(
      tenant,
      { id: 'esv-new' },
      {
        ...FILES,
        'esvs/secrets/other.json': file('esv-other', {
          description: '&{esv.example.name}',
        }),
      }
    );

    expect(outcomes).toEqual([{ id: 'esv-new', created: true, changed: true }]);
    expect(tenant.seen()).not.toContain('GET /environment/variables');
  });

  it('leaves a file that cannot be used alone when the selected secret is in another file', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(
      tenant,
      { id: 'esv-a' },
      { ...FILES, 'esvs/secrets/zz-broken.json': '{' }
    );

    expect(outcomes.map(({ id, skipped }) => [id, Boolean(skipped)])).toEqual([
      ['esv-a', false],
      ['esvs/secrets/zz-broken.json', true],
    ]);
    expect(outcomes.filter(({ error }) => error)).toEqual([]);
  });

  it('gives the selected secret its own outcome when a file that is left alone sorts before it', async () => {
    const tenant = tenantOfTwo();

    // the outcome of a file that cannot be used has its path for an id, which sorts before the id of this secret
    const outcomes = await push(
      tenant,
      { id: 'zion' },
      {
        'esvs/secrets/broken.json': '{',
        'esvs/secrets/zion.json': file('zion'),
      }
    );

    expect(
      outcomes.map(
        ({ id, error, skipped, created }: Record<string, unknown>) => [
          id,
          Boolean(error),
          Boolean(skipped),
          created,
        ]
      )
    ).toEqual([
      ['esvs/secrets/broken.json', false, true, undefined],
      ['zion', false, false, true],
    ]);
  });

  it('reads the selection once: what it says later changes nothing', async () => {
    const tenant = tenantOfTwo();
    // the selection answers another id after the first two questions, which are one reading of it
    let asked = 0;
    const select = new Proxy(
      { id: 'esv-none' },
      {
        getOwnPropertyDescriptor: (target, key) =>
          key === 'id'
            ? {
                configurable: true,
                enumerable: true,
                writable: true,
                value: ++asked > 2 ? 'esv-a' : 'esv-none',
              }
            : Reflect.getOwnPropertyDescriptor(target, key),
        get: (target, key) =>
          key === 'id' && asked > 2 ? 'esv-a' : Reflect.get(target, key),
      }
    );

    const outcomes = await push(tenant, select);

    expect(outcomes.map(({ id }) => id)).toEqual(['esv-none']);
    expect(tenant.seen()).toEqual([]);
  });

  it('says that no file holds the selected secret, and sends nothing', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(tenant, { id: 'esv-none' });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('esv-none');
    expect(outcomes[0].error?.message).toBe(
      'No file of the folder esvs/secrets holds the secret that was selected.'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('gives the error of the selected file and sends nothing when the file of the selected secret cannot be used', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await push(
      tenant,
      { id: 'esv-a' },
      {
        'esvs/secrets/a.json': file('esv-a', { valueBase64: '' }),
        'esvs/secrets/b.json': file('esv-b'),
      }
    );

    expect(
      outcomes.map(({ id, error, skipped }) => [
        id,
        Boolean(error),
        Boolean(skipped),
      ])
    ).toEqual([['esvs/secrets/a.json', true, false]]);
    expect(tenant.seen()).toEqual([]);
  });

  it.each(REFUSED)(
    'throws before it lists or reads a file, and sends nothing, for %s',
    async (_title, select) => {
      const tenant = tenantOfTwo();
      const { reader, asked } = countingReader(FILES);

      await expect(
        pushSecretsConfig({
          reader,
          select: select as ObjectSelector,
          state: tenant.state,
        })
      ).rejects.toBeInstanceOf(FrodoError);
      expect(asked).toEqual({ read: [], listed: [] });
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('does not take a selection from Object.prototype', async () => {
    const tenant = tenantOfTwo();
    const prototype = Object.prototype as { select?: unknown };
    prototype.select = { id: 'esv-a' };
    try {
      const outcomes = await pushSecretsConfig({
        reader: readerOf(FILES),
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(3);
    } finally {
      delete prototype.select;
    }
  });
});

describe('a selection and two files whose ids make one placeholder', () => {
  const files = {
    'esvs/secrets/a.json': file('esv-new_x'),
    'esvs/secrets/b.json': file('esv-new-x'),
  };

  it('refuses the selected secret when the other id sorts first, and sends nothing', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await pushSecretsConfig({
      reader: readerOf(files),
      select: { id: 'esv-new_x' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['esvs/secrets/a.json', true],
    ]);
    expect(outcomes[0].error?.originalErrors[0].message).toBe(
      'The file esvs/secrets/a.json holds an _id whose placeholder is the placeholder of the secret of the file esvs/secrets/b.json.'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('writes the selected secret when its id sorts first', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await pushSecretsConfig({
      reader: readerOf(files),
      select: { id: 'esv-new-x' },
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'esv-new-x', created: true, changed: true },
    ]);
    expect(tenant.seen()).toEqual([LIST, 'PUT /environment/secrets/esv-new-x']);
  });

  it('asks the reader once for the folder and once for each file', async () => {
    const tenant = tenantOfTwo();
    const { reader, asked } = countingReader(FILES);

    await pushSecretsConfig({
      reader,
      select: { id: 'esv-new' },
      state: tenant.state,
    });

    expect(asked.listed).toEqual(['esvs/secrets']);
    expect(asked.read).toEqual(Object.keys(FILES).sort());
  });
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state and the tenant of the test. */
  const instance = (tenant: RoutedTenant) => {
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(tenant.state.getBearerTokenMeta());
    return library;
  };

  it('pull with the selection and the flag for the active version, in that order', async () => {
    const tenant = tenantOfTwo();

    const { fileSet } = await instance(tenant).cloud.secret.pullSecretsConfig(
      { id: 'esv-a' },
      true
    );

    expect(tenant.seen()).toEqual([LIST]);
    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'esvs/secrets/esv-a.json',
    ]);
  });

  it('pull every secret with its versions when nothing is given', async () => {
    const tenant = tenantOfTwo();

    await instance(tenant).cloud.secret.pullSecretsConfig();

    expect(tenant.seen()).toEqual([LIST, VERSIONS('esv-a'), VERSIONS('esv-b')]);
  });

  it('push the reader, the selection and prune, in that order, and find what a prune would delete', async () => {
    const tenant = tenantOfTwo();
    tenant.route({
      'GET /environment/secrets/esv-a/versions': {
        data: [
          { version: '2', status: 'ENABLED' },
          { version: '1', status: 'ENABLED' },
        ],
      },
      'DELETE /environment/secrets/esv-a/versions/2': {
        data: { version: '2', status: 'DESTROYED' },
      },
    });
    const library = instance(tenant);

    const found = await library.cloud.secret.findSecretsConfigVersionsToPrune(
      readerOf(FILES),
      { id: 'esv-a' }
    );
    const outcomes = await library.cloud.secret.pushSecretsConfig(
      readerOf(FILES),
      { id: 'esv-a' },
      true
    );

    expect(found.plan.map(({ secretId }) => secretId)).toEqual(['esv-a']);
    expect(outcomes.map(({ id }) => id)).toEqual(['esv-a']);
    expect(tenant.seen()).toContain(
      'DELETE /environment/secrets/esv-a/versions/2'
    );
  });

  it('push the reader and the selection', async () => {
    const tenant = tenantOfTwo();

    const outcomes = await instance(tenant).cloud.secret.pushSecretsConfig(
      readerOf(FILES),
      { id: 'esv-new' }
    );

    expect(outcomes).toEqual([{ id: 'esv-new', created: true, changed: true }]);
  });
});
