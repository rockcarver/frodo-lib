/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/TelemetryOps.telemetrySelect
 *
 * The selection of one exporter in the pull and the push of the telemetry file set (`{ id }`, the one member that the exporters
 * take). A pull sends the same one request, keeps the file and the findings of the exporter that has the id (in either category,
 * unless a category is given) and owns no folder; a push reads every file and writes only the one that was selected. A refused
 * selection is one finding of a pull and a throw of a push, before any request and any read. A selection counts only when the
 * options hold it themselves, and nothing that `Object.prototype` holds is taken for one. What a pull and a push do without a
 * selection is pinned in `FileSetSelect.defaults.telemetry.unit.test.ts`.
 *
 * Hermetic: made-up exporters of the sample data, a tenant that is an axios adapter, readers over memory; no tenant, no
 * recording.
 */
import { frodo, FrodoLib } from '../../lib/FrodoLib';
import { routedTenant } from '../../test/utils/AgentFamilyKit';
import {
  countingReader,
  esvListRoutes,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { type ObjectSelector } from '../OpsTypes';
import {
  mergeTelemetryConfig,
  pullTelemetryConfig,
  pushTelemetryConfig,
  splitTelemetryConfig,
} from './TelemetryOps';

afterEach(restoreAdapter);

const LIST = 'GET /environment/telemetry';
const SCOPE = 'fr:idc:telemetry:read';
const CLEAR = 'sample-clear-value';

const otlp = (id: unknown, more: Record<string, unknown> = {}) => ({
  id,
  type: 'HTTP',
  endpoint: 'https://siem.zion.example.com:4317',
  headers: {},
  ...more,
});
const splunk = (id: unknown, more: Record<string, unknown> = {}) => ({
  id,
  endpoint: 'https://splunk.matrix.example.com:8088',
  token: '',
  ...more,
});

const answer = () => ({
  otlp: [otlp('zion-a'), otlp('zion-b'), otlp('both'), otlp('a/b'), null],
  splunk: [splunk('matrix'), splunk('both'), splunk('t', { token: CLEAR })],
});

const tenantOf = (data: unknown = answer(), scope = SCOPE) =>
  routedTenant(
    {
      [LIST]: { data },
      'PUT /environment/telemetry/*': ({ body }) => ({ data: body }),
      ...(esvListRoutes([]) as never),
    },
    { scope }
  );

const file = (value: unknown): string => JSON.stringify(value);
const FILES = (): Record<string, string> => ({
  'telemetry/otlp/a.json': file(otlp('zion-a')),
  'telemetry/otlp/b.json': file(otlp('zion-b')),
  'telemetry/otlp/both.json': file(otlp('both')),
  'telemetry/splunk/both.json': file(splunk('both')),
  'telemetry/splunk/m.json': file(splunk('matrix')),
});

const pathsOf = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map(({ path }) => path);
const findingsOf = (result: {
  findings: { kind: string; id?: string }[];
}): [string, string | undefined][] =>
  result.findings.map(({ kind, id }) => [kind, id]);
const sentTo = (tenant: ReturnType<typeof tenantOf>) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(({ path }) => path.replace('/environment/telemetry/', ''));

/** Run with `Object.prototype` changed, and put it back. */
async function withPrototype(
  values: Record<string, unknown>,
  run: () => unknown
): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(Object.prototype, name, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  try {
    await run();
  } finally {
    for (const name of Object.keys(values)) {
      delete (Object.prototype as Record<string, unknown>)[name];
    }
  }
}

/** What is not a selection of one exporter. */
const REFUSED: [string, () => unknown][] = [
  ['null', () => null],
  ['a text', () => `zion-a ${CLEAR}`],
  ['an empty object', () => ({})],
  ['a name', () => ({ name: 'zion-a' })],
  ['prefixes', () => ({ prefixes: ['zion'] })],
  ['an id and a name', () => ({ id: 'zion-a', name: 'x' })],
  ['an empty id', () => ({ id: '' })],
  ['an id that is no text', () => ({ id: 5 })],
  ['an id that is undefined', () => ({ id: undefined })],
  ['a member that no selection has', () => ({ id: 'zion-a', other: CLEAR })],
  [
    'a getter',
    () => Object.defineProperty({}, 'id', { enumerable: true, get: () => 'a' }),
  ],
  [
    'a member that does not show',
    () => Object.defineProperty({}, 'id', { value: 'zion-a' }),
  ],
  ['an inherited id', () => Object.create({ id: 'zion-a' })],
  [
    'a revoked proxy',
    () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    },
  ],
];

describe('a pull of one exporter', () => {
  it('sends the one request, writes the file of the exporter, owns no folder and keeps no finding of another', async () => {
    const tenant = tenantOf();

    const result = await pullTelemetryConfig({
      select: { id: 'zion-b' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST]);
    expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-b.json']);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('owns no folder although every exporter of the answer can be written', () => {
    const result = splitTelemetryConfig({
      telemetry: { otlp: [otlp('a'), otlp('b')], splunk: [] },
      select: { id: 'a' },
    });

    expect(pathsOf(result)).toEqual(['telemetry/otlp/a.json']);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('writes the exporter of the id in each category, or in the one that is given', () => {
    const select = { id: 'both' };

    expect(
      pathsOf(splitTelemetryConfig({ telemetry: answer(), select }))
    ).toEqual(['telemetry/otlp/both.json', 'telemetry/splunk/both.json']);
    expect(
      pathsOf(
        splitTelemetryConfig({
          telemetry: answer(),
          category: 'splunk',
          select,
        })
      )
    ).toEqual(['telemetry/splunk/both.json']);
  });

  it.each<[string, 'otlp' | 'splunk' | undefined, string]>([
    ['no category', undefined, 'gone'],
    ['a category', 'splunk', 'splunk/gone'],
  ])(
    'gives one `unreadable` finding with the id when no exporter has it (%s)',
    (_name, category, id) => {
      const result = splitTelemetryConfig({
        telemetry: answer(),
        category,
        select: { id: 'gone' },
      });

      expect(result.findings).toEqual([
        { kind: 'unreadable', id, message: 'no exporter has this id' },
      ]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    }
  );

  it('keeps the finding of the selected exporter when it cannot be written, with no other', () => {
    expect(
      findingsOf(
        splitTelemetryConfig({ telemetry: answer(), select: { id: 't' } })
      )
    ).toEqual([['refused', 'splunk/t']]);
    const collision = splitTelemetryConfig({
      telemetry: { otlp: [otlp('a'), otlp('A')], splunk: [] },
      select: { id: 'a' },
    });
    expect(findingsOf(collision)).toEqual([['collision', 'otlp/a']]);
    expect(pathsOf(collision)).toEqual([]);
  });

  it('keeps the finding about a category that cannot be read, also when the exporter is found in the other', () => {
    const result = splitTelemetryConfig({
      telemetry: { otlp: {}, splunk: [splunk('matrix')] },
      select: { id: 'matrix' },
    });

    expect(findingsOf(result)).toEqual([['unreadable', 'otlp']]);
    expect(pathsOf(result)).toEqual(['telemetry/splunk/matrix.json']);
  });

  it('finds an exporter whose id is `__proto__`, and gives no category notice for a selection', () => {
    const result = splitTelemetryConfig({
      telemetry: { otlp: [otlp('__proto__')], splunk: [], zeta: [] },
      select: { id: '__proto__' },
    });

    expect(pathsOf(result)).toEqual(['telemetry/otlp/__proto__.json']);
    expect(result.findings).toEqual([]);
  });

  it.each(REFUSED)(
    'gives one `refused` finding without an id for a selection that is %s, and sends no request',
    async (_name, select) => {
      const tenant = tenantOf();

      const result = await pullTelemetryConfig({
        select: select() as ObjectSelector,
        state: tenant.state,
      });

      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
      expect(result.findings[0]).not.toHaveProperty('id');
      expect(JSON.stringify(result)).not.toContain(CLEAR);
      expect(tenant.seen()).toEqual([]);
    }
  );
});

describe('a push of one exporter', () => {
  it('writes the selected exporter only, with no outcome and no check of the ESVs for another', async () => {
    const tenant = tenantOf(answer(), `${SCOPE} fr:idc:esv:read`);

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        ...FILES(),
        'telemetry/otlp/esv.json': file(
          otlp('zion-esv', { endpoint: 'https://&{esv.gone.host}' })
        ),
      }),
      select: { id: 'zion-b' },
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'otlp/zion-b' }]);
    expect(tenant.seen()).toEqual(['PUT /environment/telemetry/otlp/zion-b']);
  });

  it('writes the exporter of the id in each category, or in the one that is given', async () => {
    const tenant = tenantOf();
    await pushTelemetryConfig({
      reader: readerOf(FILES()),
      select: { id: 'both' },
      state: tenant.state,
    });
    expect(sentTo(tenant)).toEqual(['otlp/both', 'splunk/both']);

    const one = tenantOf();
    await pushTelemetryConfig({
      reader: readerOf(FILES()),
      category: 'splunk',
      select: { id: 'both' },
      state: one.state,
    });
    expect(sentTo(one)).toEqual(['splunk/both']);
  });

  it('reads and fills every file, and leaves a file that cannot be used as `skipped` when the exporter is found', async () => {
    const tenant = tenantOf();
    const files = {
      ...FILES(),
      'telemetry/otlp/bad.json': '{ not json',
      'telemetry/zfoo/x.json': file(otlp('x')),
    };
    const { reader, asked } = countingReader(files);

    const outcomes = await pushTelemetryConfig({
      reader,
      select: { id: 'zion-a' },
      state: tenant.state,
    });

    expect(asked.read).toHaveLength(6);
    expect(outcomes).toEqual([
      { id: 'otlp/zion-a' },
      { id: 'telemetry/otlp/bad.json', skipped: expect.any(String) },
      { id: 'telemetry/zfoo', skipped: expect.any(String) },
    ]);
    expect(sentTo(tenant)).toEqual(['otlp/zion-a']);
  });

  it('fails a file that cannot be used, and adds no other outcome, when no file holds the exporter', async () => {
    const tenant = tenantOf();

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({ ...FILES(), 'telemetry/otlp/bad.json': '[]' }),
      select: { id: 'gone' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['telemetry/otlp/bad.json', true],
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it.each<[string, 'otlp' | undefined, string]>([
    ['no category', undefined, 'gone'],
    ['a category', 'otlp', 'otlp/gone'],
  ])(
    'has one outcome with an error whose id is the selected id when no file holds it (%s)',
    async (_name, category, id) => {
      const tenant = tenantOf();

      const outcomes = await pushTelemetryConfig({
        reader: readerOf(FILES()),
        category,
        select: { id: 'gone' },
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(id);
      expect(outcomes[0].error?.message).toBe(
        'No file of the folder telemetry holds the exporter that was selected.'
      );
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('fails the later of two files that hold the selected id', async () => {
    const tenant = tenantOf();

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json': file(otlp('dup')),
        'telemetry/otlp/b.json': file(otlp('dup')),
      }),
      select: { id: 'dup' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['otlp/dup', false],
      ['telemetry/otlp/b.json', true],
    ]);
    expect(sentTo(tenant)).toEqual(['otlp/dup']);
  });

  it.each(REFUSED)(
    'throws for a selection that is %s before a file is listed or read, with nothing of it in the message',
    async (_name, select) => {
      const tenant = tenantOf();
      const { reader, asked } = countingReader(FILES());

      const failure = await pushTelemetryConfig({
        reader,
        select: select() as ObjectSelector,
        state: tenant.state,
      }).catch((error) => error);

      expect(failure).toBeInstanceOf(Error);
      expect(reachableTextOf(failure)).not.toContain(CLEAR);
      expect(asked).toEqual({ read: [], listed: [] });
      expect(tenant.seen()).toEqual([]);
    }
  );
});

describe('a selection that only the prototype holds', () => {
  const PROTOTYPE = {
    select: { id: 'zion-a' },
    selector: { id: 'zion-a' },
    refused: { fileSet: { files: [], ownedFolders: [] }, findings: [] },
    refusal: 'sample refusal',
    id: 'zion-a',
    name: 'zion-a',
    prefixes: ['zion'],
    object: { id: 'zion-inherited' },
    error: new Error('sample'),
    skipped: 'sample skip',
    selected: true,
    path: 'telemetry/otlp/inherited.json',
  };

  it('is none for the split, the pull and the push: every exporter is read, written and sent', async () => {
    await withPrototype(PROTOTYPE, async () => {
      const split = splitTelemetryConfig({
        telemetry: { otlp: [otlp('zion-a'), otlp('zion-b')], splunk: [] },
      });
      expect(pathsOf(split)).toEqual([
        'telemetry/otlp/zion-a.json',
        'telemetry/otlp/zion-b.json',
      ]);
      expect(split.fileSet.ownedFolders).toHaveLength(2);

      const pulling = tenantOf({ otlp: [otlp('zion-b')], splunk: [] });
      const pulled = await pullTelemetryConfig({ state: pulling.state });
      expect(pathsOf(pulled)).toEqual(['telemetry/otlp/zion-b.json']);

      const merged = await mergeTelemetryConfig({
        reader: readerOf(FILES()),
        state: tenantOf().state,
      });
      expect(merged.map(({ id }) => id)).toHaveLength(5);

      const pushing = tenantOf();
      const outcomes = await pushTelemetryConfig({
        reader: readerOf(FILES()),
        state: pushing.state,
      });
      expect(outcomes.map((outcome) => Object.keys(outcome))).toEqual(
        Array(5).fill(['id'])
      );
      expect(sentTo(pushing)).toHaveLength(5);
    });
  });

  it('is none for a selection that is given, and the outcomes hold only their own members', async () => {
    await withPrototype(PROTOTYPE, async () => {
      const tenant = tenantOf();

      const outcomes = await pushTelemetryConfig({
        reader: readerOf({ ...FILES(), 'telemetry/otlp/bad.json': '[]' }),
        select: { id: 'zion-b' },
        state: tenant.state,
      });

      expect(outcomes.map((outcome) => Object.keys(outcome))).toEqual([
        ['id'],
        ['id', 'skipped'],
      ]);
      expect(sentTo(tenant)).toEqual(['otlp/zion-b']);
    });
  });
});

describe('the methods of the facade', () => {
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('take the category and the selection, and the push the reader first', () => {
    expect(helpOf('pullTelemetryConfig')?.params.map((p) => p.name)).toEqual([
      'category',
      'select',
    ]);
    expect(helpOf('pushTelemetryConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'category',
      'select',
    ]);
    expect(typeof frodo.cloud.telemetry.pullTelemetryConfig).toBe('function');
  });

  it('pass the selection on', async () => {
    const tenant = tenantOf();
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );

    const pulled = await library.cloud.telemetry.pullTelemetryConfig(null, {
      id: 'matrix',
    });
    const outcomes = await library.cloud.telemetry.pushTelemetryConfig(
      readerOf(FILES()),
      'otlp',
      { id: 'zion-b' }
    );

    expect(pathsOf(pulled)).toEqual(['telemetry/splunk/matrix.json']);
    expect(outcomes).toEqual([{ id: 'otlp/zion-b' }]);
  });
});
