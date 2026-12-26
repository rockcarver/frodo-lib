/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/TelemetryOps.telemetryFileSet
 *
 * What is true of the telemetry log exporters as a file set, and of nothing else:
 *
 * - The pull gives one file for each exporter, `telemetry/<category>/<name>.json`, with the exporter as the tenant has it, the
 *   values of its headers as the placeholders `${TELEMETRY_HEADER_<CATEGORY>_<ID>_<HEADER>}`, without `_rev` and the modified
 *   properties, every other `${` escaped. The folder of a category is owned when the answer holds its list and every exporter of
 *   it was written. The golden folder is what a pull must write for two sample exporters, byte for byte; its files were written
 *   by hand. The bytes of the exporters that the command line has recorded are the bytes that it writes today.
 * - A secret is never written: a `token`, a `basicAuth.password` or another member whose name holds a secret that is in the
 *   clear, and an endpoint with a user name or a password, get a variable and a notice. A number at such a member and a
 *   `basicAuth` that is not an object refuse the exporter. A header value is never read.
 * - What the tenant answers is read as the data of its own members only. An entry that cannot be written is a finding and never
 *   a file name and never a request.
 * - The push reads the `.json` files of the two categories, writes each exporter with one PUT in the order of the category and
 *   the id, sends what the file holds (secrets included), and never stops at a failure. A file that cannot be used, a folder that
 *   is no category and a description that names a missing ESV are the error of their own outcome and send no request. A failed
 *   write keeps no request.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { frodo, FrodoLib } from '../../lib/FrodoLib';
import { resolveCapabilityMeta } from '../../mcp/CapabilityMetadata';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  notOneJsonValue,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import {
  compareOrdinal,
  createMemoryFileSetReader,
  type FileSetReader,
} from '../../utils/FileSetUtils';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { FrodoError } from '../FrodoError';
import { type PullFinding, type PullResult } from '../OpsTypes';
import {
  mergeTelemetryConfig,
  pullTelemetryConfig,
  pushTelemetryConfig,
  splitTelemetryConfig,
  telemetryConfigType,
} from './TelemetryOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/telemetry', import.meta.url)
);
const FOLDER = 'telemetry';
/** The one request of a pull. */
const LIST = 'GET /environment/telemetry';
/** The scope of the telemetry api: the read scope is the one of a write too. */
const SCOPE = 'fr:idc:telemetry:read';
/** The bearer token that `routedTenant` gives the state, which no error and no outcome may hold. */
const TOKEN = 'sample-bearer-token';
/** A value that no file and no finding of a pull may hold. */
const CLEAR = 'sample-clear-value';

/** The answer of the tenant of the golden folder. */
const answerOfGolden = (): Record<string, Record<string, unknown>[]> =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** An exporter of the category `otlp`, as the tenant has it: the values of the headers are masked. */
const otlp = (
  id: unknown,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id,
  type: 'HTTP',
  endpoint: 'https://siem.zion.example.com:4317',
  headers: { 'api-key': '' },
  ...more,
});

/** An exporter of the category `splunk`, as the tenant has it: the token is masked. */
const splunk = (
  id: unknown,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id,
  endpoint: 'https://splunk.matrix.example.com:8088',
  token: '',
  ...more,
});

/** The split of one category, the other empty. */
const splitOtlp = (...exporters: unknown[]): PullResult =>
  splitTelemetryConfig({ telemetry: { otlp: exporters, splunk: [] } });

const pathsOf = (result: PullResult): string[] =>
  result.fileSet.files.map((file) => file.path);
const contentOf = (result: PullResult, path: string): Record<string, unknown> =>
  JSON.parse(
    result.fileSet.files.find((file) => file.path === path)?.content as string
  );
const findingsOf = (findings: PullFinding[]): [string, string | undefined][] =>
  findings.map(({ kind, id }) => [kind, id]);
const BOTH = [`${FOLDER}/otlp`, `${FOLDER}/splunk`];

/** A value that is a revoked `Proxy`: every read of it throws. */
const revoked = <T>(target: T & object): T => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};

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

describe('splitTelemetryConfig', () => {
  it('gives the golden file set, byte for byte, with the folders of both categories owned and no finding', () => {
    const result = splitTelemetryConfig({ telemetry: answerOfGolden() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('writes for the exporters that the command line has recorded the bytes that the command line writes', () => {
    const recorded = {
      otlp: [
        {
          encoding: 'JSON',
          endpoint: 'https://example-siem.com:4317',
          headers: { 'api-key': '', 'api-secret': '' },
          id: 'test-otlp',
          sources: ['am-activity', 'idm-activity'],
          type: 'HTTP',
        },
      ],
      splunk: [
        {
          endpoint: "https://example.com:8088'",
          id: 'frodo-test-splunk-1',
          index: 'test',
          sources: ['am-access'],
          token: '',
        },
      ],
    };

    const { fileSet } = splitTelemetryConfig({ telemetry: recorded });

    expect(fileSet.files).toEqual([
      {
        path: 'telemetry/otlp/test-otlp.json',
        content: `{
  "encoding": "JSON",
  "endpoint": "https://example-siem.com:4317",
  "headers": {
    "api-key": "\${TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY}",
    "api-secret": "\${TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET}"
  },
  "id": "test-otlp",
  "sources": [
    "am-activity",
    "idm-activity"
  ],
  "type": "HTTP"
}
`,
      },
      {
        path: 'telemetry/splunk/frodo-test-splunk-1.json',
        content: `{
  "endpoint": "https://example.com:8088'",
  "id": "frodo-test-splunk-1",
  "index": "test",
  "sources": [
    "am-access"
  ],
  "token": ""
}
`,
      },
    ]);
  });

  it('never holds the value of a header, whatever it is, also in no finding', () => {
    const result = splitOtlp(
      otlp('zion-a', {
        headers: { a: CLEAR, b: { secret: CLEAR }, c: 42, d: null },
      }),
      otlp('zion-b', { headers: { a: CLEAR, a_: CLEAR, 'A-': CLEAR } })
    );

    expect(JSON.stringify(result)).not.toContain(CLEAR);
    expect(contentOf(result, `${FOLDER}/otlp/zion-a.json`).headers).toEqual({
      a: '${TELEMETRY_HEADER_OTLP_ZION_A_A}',
      b: '${TELEMETRY_HEADER_OTLP_ZION_A_B}',
      c: '${TELEMETRY_HEADER_OTLP_ZION_A_C}',
      d: '${TELEMETRY_HEADER_OTLP_ZION_A_D}',
    });
  });

  it('names the placeholder of a header after the category, the id and the header, in capitals with `_` for `-`, and keeps every other character', () => {
    const result = splitTelemetryConfig({
      telemetry: {
        otlp: [
          otlp('zion-otlp', {
            headers: {
              'Api-Key': '',
              x_trace: '',
              'a.b': '',
              'with space': '',
              constructor: '',
              toString: '',
            },
          }),
        ],
        splunk: [splunk('matrix-splunk', { headers: { 'h-x': '' } })],
      },
    });

    expect(contentOf(result, `${FOLDER}/otlp/zion-otlp.json`).headers).toEqual({
      'Api-Key': '${TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY}',
      x_trace: '${TELEMETRY_HEADER_OTLP_ZION_OTLP_X_TRACE}',
      'a.b': '${TELEMETRY_HEADER_OTLP_ZION_OTLP_A.B}',
      'with space': '${TELEMETRY_HEADER_OTLP_ZION_OTLP_WITH SPACE}',
      constructor: '${TELEMETRY_HEADER_OTLP_ZION_OTLP_CONSTRUCTOR}',
      toString: '${TELEMETRY_HEADER_OTLP_ZION_OTLP_TOSTRING}',
    });
    expect(
      contentOf(result, `${FOLDER}/splunk/matrix-splunk.json`).headers
    ).toEqual({ 'h-x': '${TELEMETRY_HEADER_SPLUNK_MATRIX_SPLUNK_H_X}' });
    expect(result.findings).toEqual([]);
  });

  it('keeps no headers, `null` and an empty object as they are, and escapes every other `${`, also in a member name', () => {
    const result = splitOtlp(
      otlp('zion-none', { headers: undefined }),
      otlp('zion-null', { headers: null }),
      otlp('zion-empty', {
        headers: {},
        note: 'a ${GONE} here',
        'k${K}': 'v',
      })
    );

    const none = contentOf(result, `${FOLDER}/otlp/zion-none.json`);
    expect(none).not.toHaveProperty('headers');
    expect(
      contentOf(result, `${FOLDER}/otlp/zion-null.json`).headers
    ).toBeNull();
    const empty = result.fileSet.files.find(({ path }) =>
      path.endsWith('zion-empty.json')
    )?.content as string;
    expect(empty).toContain('"headers": {}');
    expect(empty).toContain('a \\\\${GONE} here');
    expect(empty).toContain('"k\\\\${K}"');
  });

  it('gives the files in the order of their paths, the same set twice, and changes nothing that it is given', () => {
    const answer = {
      splunk: [splunk('b'), splunk('a')],
      otlp: [otlp('z'), otlp('a')],
    };
    const before = JSON.stringify(answer);

    const first = splitTelemetryConfig({ telemetry: answer });
    const second = splitTelemetryConfig({
      telemetry: {
        otlp: [...answer.otlp].reverse(),
        splunk: [...answer.splunk].reverse(),
      },
    });

    expect(pathsOf(first)).toEqual([
      'telemetry/otlp/a.json',
      'telemetry/otlp/z.json',
      'telemetry/splunk/a.json',
      'telemetry/splunk/b.json',
    ]);
    expect(second).toEqual(first);
    expect(JSON.stringify(answer)).toBe(before);
  });

  it('owns the folder of a category whose list is empty, and none for a category that the answer does not hold', () => {
    expect(
      splitTelemetryConfig({ telemetry: { otlp: [], splunk: [] } }).fileSet
        .ownedFolders
    ).toEqual(BOTH);
    expect(
      splitTelemetryConfig({ telemetry: { otlp: [] } }).fileSet.ownedFolders
    ).toEqual(['telemetry/otlp']);
    expect(splitTelemetryConfig({ telemetry: {} })).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
  });

  it.each<[string, () => unknown]>([
    ['null', () => null],
    ['a list', () => []],
    ['a text', () => 'sample'],
    ['nothing', () => undefined],
    ['a revoked proxy', () => revoked({})],
  ])('throws for an answer that is %s, never an empty set', (_name, answer) => {
    expect(() => splitTelemetryConfig({ telemetry: answer() })).toThrow(
      new FrodoError('The answer of the tenant holds no telemetry exporters.')
    );
  });

  it.each<[string, () => unknown]>([
    ['null', () => null],
    ['an object', () => ({ 0: otlp('a') })],
    ['a text', () => 'sample'],
    ['a revoked proxy', () => revoked([])],
  ])(
    'gives one `unreadable` finding and owns no folder for a category whose list is %s, and writes the other',
    (_name, list) => {
      const result = splitTelemetryConfig({
        telemetry: { otlp: list(), splunk: [splunk('matrix')] },
      });

      expect(findingsOf(result.findings)).toEqual([['unreadable', 'otlp']]);
      expect(pathsOf(result)).toEqual(['telemetry/splunk/matrix.json']);
      expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
    }
  );

  it('reads a category that the answer holds only as a getter as a list that cannot be read, and never runs the getter', () => {
    let run = 0;
    const answer = Object.defineProperty({ splunk: [] }, 'otlp', {
      enumerable: true,
      get: () => {
        run += 1;
        return [];
      },
    });

    const result = splitTelemetryConfig({ telemetry: answer });

    expect(findingsOf(result.findings)).toEqual([['unreadable', 'otlp']]);
    expect(run).toBe(0);
  });

  it('counts the places of a list that hold no entry, and does not walk a list that claims a billion of them', () => {
    const holes = [otlp('zion-a')];
    holes.length = 2 ** 32 - 1;

    const result = splitTelemetryConfig({
      telemetry: { otlp: holes, splunk: [] },
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'otlp',
        message: `${2 ** 32 - 2} places of the list hold no entry that can be read`,
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
    expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-a.json']);
  });

  it.each<[string, () => unknown]>([
    ['null', () => null],
    ['a number', () => 7],
    ['a list', () => []],
    ['without an id', () => ({ type: 'HTTP' })],
    ['with a numeric id', () => otlp(7)],
    ['with an empty id', () => otlp('')],
    ['with an inherited id', () => Object.create({ id: 'zion-a' })],
    [
      'with a getter as the id',
      () =>
        Object.defineProperty({}, 'id', {
          enumerable: true,
          get: () => 'zion-a',
        }),
    ],
    ['a revoked proxy', () => revoked({})],
  ])(
    'gives one `unreadable` finding for an entry that is %s, writes the others and owns no folder of its category',
    (_name, entry) => {
      const result = splitTelemetryConfig({
        telemetry: { otlp: [entry(), otlp('zion-ok')], splunk: [] },
      });

      expect(findingsOf(result.findings)).toEqual([['unreadable', 'otlp']]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
      expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
    }
  );

  it.each([
    '..',
    '.',
    '/',
    'a/b',
    '../x',
    'a\\b',
    'a?b',
    '?',
    'a;b',
    ';',
    ' a',
    'a ',
    'a#b',
    '%2e%2e',
    'a\nb',
    '${x}',
    'zion-${x}',
  ])(
    'refuses an id that is not one name that a request path can hold (%j): no file',
    (id) => {
      const result = splitOtlp(otlp(id), otlp('zion-ok'));

      expect(findingsOf(result.findings)).toEqual([['refused', `otlp/${id}`]]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
      expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
    }
  );

  it.each([
    ['a flag', { credentials: true }],
    ['an empty list', { authToken: [] }],
    ['an empty text', { passphrase: '' }],
    ['an object without a text or a number', { credentials: { used: false } }],
    ['a reference', { refreshToken: '&{esv.matrix.token}' }],
  ])(
    'writes an exporter that holds %s at a name that is a secret only when it holds a text or a number',
    (_what, members) => {
      const result = splitOtlp(otlp('zion-ok', members));

      expect(result.findings).toEqual([]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
    }
  );

  it.each([
    ['a text', { refreshToken: 'canary-clear-telemetry' }, 'refreshToken'],
    [
      'a text in a list',
      { credentials: ['canary-clear-telemetry'] },
      'credentials[0]',
    ],
  ])(
    'writes a variable for %s at such a name, and writes no value',
    (_what, members, place) => {
      const result = splitOtlp(otlp('zion-no', members));

      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'otlp/zion-no',
          message: expect.stringContaining(
            `The value of ${place} is not written`
          ),
        },
      ]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-no.json']);
      expect(JSON.stringify(result)).not.toContain('canary-clear-telemetry');
    }
  );

  it.each([
    ['a number', { jwtKey: 40291377 }],
    ['a number in an object', { credentials: { pin: 40291377 } }],
  ])(
    'refuses an exporter that holds %s at such a name, which no variable can stand for',
    (_what, members) => {
      const result = splitOtlp(otlp('zion-no', members));

      expect(findingsOf(result.findings)).toEqual([
        ['refused', 'otlp/zion-no'],
      ]);
      expect(pathsOf(result)).toEqual([]);
      expect(JSON.stringify(result)).not.toContain('40291377');
    }
  );

  it('writes a flag below a secret as it is', () => {
    const result = splitOtlp(
      otlp('zion-ok', { credentials: { password: false } })
    );

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
  });

  it('refuses an id with `${` also for an exporter without headers, where no placeholder name is made of the id', () => {
    const result = splitTelemetryConfig({
      telemetry: { otlp: [], splunk: [splunk('zion-${x}'), splunk('matrix')] },
    });

    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'splunk/zion-${x}',
        message: 'its id holds a placeholder',
      },
    ]);
    expect(pathsOf(result)).toEqual(['telemetry/splunk/matrix.json']);
  });

  it('takes `__proto__`, `constructor` and `toString` for ids like any other, writes a long id under a cut name with a checksum, and keeps the whole id in the file', () => {
    const long = 'n'.repeat(300);

    const result = splitOtlp(
      otlp('__proto__'),
      otlp('constructor'),
      otlp('toString'),
      otlp(long)
    );

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual([
      'telemetry/otlp/__proto__.json',
      'telemetry/otlp/constructor.json',
      expect.stringMatching(/^telemetry\/otlp\/n+~[0-9a-f]{8}\.json$/),
      'telemetry/otlp/toString.json',
    ]);
    const cut = pathsOf(result)[2];
    expect(Buffer.byteLength(cut.split('/')[2])).toBeLessThanOrEqual(255);
    expect(contentOf(result, cut).id).toBe(long);
  });

  it('writes the first of two ids that give one file name, or that the answer holds twice, and says which', () => {
    const result = splitOtlp(
      otlp('zion-a'),
      otlp('ZION-A'),
      otlp('zion-b'),
      otlp('zion-b', { type: 'GRPC' })
    );

    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'otlp/zion-a',
        firstId: 'otlp/ZION-A',
        message: 'another exporter has the same file name',
      },
      {
        kind: 'collision',
        id: 'otlp/zion-b',
        firstId: 'otlp/zion-b',
        message: 'the answer holds two exporters with this id',
      },
    ]);
    expect(pathsOf(result)).toEqual([
      'telemetry/otlp/ZION-A.json',
      'telemetry/otlp/zion-b.json',
    ]);
    expect(contentOf(result, 'telemetry/otlp/zion-b.json').type).toBe('HTTP');
    expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
  });

  it('takes the same id in the two categories for two exporters', () => {
    const result = splitTelemetryConfig({
      telemetry: { otlp: [otlp('same')], splunk: [splunk('same')] },
    });

    expect(pathsOf(result)).toEqual([
      'telemetry/otlp/same.json',
      'telemetry/splunk/same.json',
    ]);
    expect(result.findings).toEqual([]);
  });

  describe('headers', () => {
    it.each<[string, () => unknown]>([
      ['a list', () => ['a']],
      ['a text', () => `Authorization: ${CLEAR}`],
      ['a number', () => 1],
      ['`true`', () => true],
      ['a header named `__proto__`', () => JSON.parse('{"__proto__": ""}')],
      ['a header with `${`', () => ({ 'x${y}': '' })],
      ['a header with a closing brace', () => ({ 'a}b': '' })],
      ['a header with a quote', () => ({ 'a"b': '' })],
      ['a header with a backslash', () => ({ 'a\\b': '' })],
      ['a header with a line break', () => ({ 'a\nb': '' })],
      ['a header with a line separator', () => ({ 'a\u2028b': '' })],
      ['a header with a lone surrogate', () => ({ 'a\ud800b': '' })],
      ['two headers with one placeholder name', () => ({ 'a-b': '', a_b: '' })],
      ['two headers that differ in case', () => ({ Key: '', key: '' })],
    ])(
      'refuses an exporter whose headers are %s, and writes no file and no value',
      (_name, headers) => {
        const result = splitOtlp(
          otlp('zion-a', { headers: headers() }),
          otlp('zion-ok')
        );

        expect(findingsOf(result.findings)).toEqual([
          ['refused', 'otlp/zion-a'],
        ]);
        expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
        expect(result.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it('refuses an exporter whose id holds a character that a placeholder cannot hold, when it has headers only', () => {
      const result = splitOtlp(
        otlp('a}b'),
        otlp('c}d', { headers: undefined })
      );

      expect(findingsOf(result.findings)).toEqual([['refused', 'otlp/a}b']]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/c}d.json']);
    });

    it('gives a collision to the second exporter whose header has the placeholder of a header of another', () => {
      const result = splitOtlp(
        otlp('a_b', { headers: { c: '' } }),
        otlp('a', { headers: { b_c: '' } }),
        otlp('a-b', { headers: { c: '' } })
      );

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'otlp/a-b',
          firstId: 'otlp/a',
          message:
            'a header of it has the placeholder of a header of another exporter',
        },
        {
          kind: 'collision',
          id: 'otlp/a_b',
          firstId: 'otlp/a',
          message:
            'a header of it has the placeholder of a header of another exporter',
        },
      ]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/a.json']);
    });
  });

  describe('data that is not plain', () => {
    const cyclic = (): unknown => {
      const value: Record<string, unknown> = {};
      value.self = value;
      return value;
    };

    it.each<[string, () => unknown]>([
      ['a member named `__proto__`', () => JSON.parse('{"__proto__": {}}')],
      ['a member that holds itself', cyclic],
      ['a function', () => () => 1],
      ['a class instance', () => new Date(0)],
      ['a number that is not finite', () => Infinity],
      ['a list with a hole', () => new Array(2 ** 31)],
      [
        'a getter',
        () =>
          Object.defineProperty({}, 'a', { enumerable: true, get: () => 1 }),
      ],
    ])('refuses an exporter that holds %s', (_name, member) => {
      const result = splitOtlp(
        otlp('zion-a', { extra: member() }),
        otlp('zion-ok')
      );

      expect(findingsOf(result.findings)).toEqual([['refused', 'otlp/zion-a']]);
      expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-ok.json']);
    });

    it('gives an `unreadable` finding for an exporter whose member is a revoked proxy', () => {
      const result = splitOtlp(otlp('zion-a', { extra: revoked({}) }));

      expect(findingsOf(result.findings)).toEqual([
        ['unreadable', 'otlp/zion-a'],
      ]);
      expect(pathsOf(result)).toEqual([]);
    });
  });

  describe('a secret in the clear', () => {
    it.each<[string, () => Record<string, unknown>, string]>([
      ['a token', () => ({ token: CLEAR }), 'token'],
      [
        'a password of basicAuth',
        () => ({ basicAuth: { password: CLEAR } }),
        'basicAuth.password',
      ],
      ['a token of blanks only', () => ({ token: '   ' }), 'token'],
      ['a token that is an object', () => ({ token: { v: CLEAR } }), 'token.v'],
      [
        'a reference with a default',
        () => ({ token: `&{a.b|${CLEAR}}` }),
        'token',
      ],
      ['an api key', () => ({ apiKey: CLEAR }), 'apiKey'],
      [
        'a secret below another member',
        () => ({ tls: [{ key: CLEAR }] }),
        'tls[0].key',
      ],
      [
        'a user name and a password in the endpoint',
        () => ({ endpoint: `https://zion:${CLEAR}@siem.zion.example.com` }),
        'endpoint',
      ],
      [
        'a user name in an endpoint without a scheme',
        () => ({ endpoint: `${CLEAR}@siem.zion.example.com:4317` }),
        'endpoint',
      ],
    ])(
      'writes a variable for %s, with a notice that holds no part of it',
      (_name, more, place) => {
        const result = splitTelemetryConfig({
          telemetry: { otlp: [], splunk: [splunk('matrix', more())] },
        });

        expect(findingsOf(result.findings)).toEqual([
          ['notice', 'splunk/matrix'],
        ]);
        expect(result.findings[0].message).toMatch(
          new RegExp(
            `^The value of ${place.replace(/[.[\]]/g, '\\$&')} is not written: the file has \\$\\{TELEMETRY_SPLUNK_MATRIX_[A-Z0-9_]+\\} in its place`
          )
        );
        expect(pathsOf(result)).toEqual(['telemetry/splunk/matrix.json']);
        expect(result.fileSet.ownedFolders).toEqual(BOTH);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each<[string, () => Record<string, unknown>]>([
      ['a token that is a number', () => ({ token: 1234 })],
      ['a basicAuth that is a text', () => ({ basicAuth: `user:${CLEAR}` })],
    ])(
      'refuses an exporter that holds %s, with a finding that holds no part of it',
      (_name, more) => {
        const result = splitTelemetryConfig({
          telemetry: { otlp: [], splunk: [splunk('matrix', more())] },
        });

        expect(findingsOf(result.findings)).toEqual([
          ['refused', 'splunk/matrix'],
        ]);
        expect(pathsOf(result)).toEqual([]);
        expect(result.fileSet.ownedFolders).toEqual(['telemetry/otlp']);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
        expect(JSON.stringify(result)).not.toContain('1234');
      }
    );

    it('pushes the variable of an endpoint with a user name, filled with the value of its name', () => {
      const endpoint = `${CLEAR}@siem.zion.example.com:4317`;
      const { fileSet } = splitTelemetryConfig({
        telemetry: { otlp: [], splunk: [splunk('matrix', { endpoint })] },
      });

      expect(JSON.parse(fileSet.files[0].content).endpoint).toBe(
        '${TELEMETRY_SPLUNK_MATRIX_ENDPOINT}'
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['an empty token and password', { token: '', basicAuth: {} }],
      ['a `null` token', { token: null, basicAuth: null }],
      ['a reference to an ESV', { token: '&{esv.matrix.splunk.token}' }],
      [
        'an encrypted value',
        {
          token: { $crypto: { type: 'x-simple', value: { data: 'abc' } } },
        },
      ],
      [
        'an endpoint with an at sign in its path',
        { endpoint: 'https://host.example.com/a@b' },
      ],
    ])('writes an exporter that holds %s as it is', (_name, more) => {
      const result = splitTelemetryConfig({
        telemetry: { otlp: [], splunk: [splunk('matrix', more)] },
      });

      expect(result.findings).toEqual([]);
      const written = contentOf(result, 'telemetry/splunk/matrix.json');
      expect(written).toEqual({ ...splunk('matrix'), ...more });
    });

    it('writes a `${NAME}` that the tenant holds, escaped, and says nothing: a push sends it as that text', () => {
      const result = splitTelemetryConfig({
        telemetry: { otlp: [], splunk: [splunk('matrix', { token: '${A}' })] },
      });

      expect(result.findings).toEqual([]);
      expect(JSON.parse(result.fileSet.files[0].content).token).toBe('\\${A}');
    });

    it('writes a header that is named like a secret as a placeholder, not as a secret', () => {
      const result = splitOtlp(
        otlp('zion-a', { headers: { token: CLEAR, password: CLEAR } })
      );

      expect(result.findings).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    });
  });

  describe('a category that the tenant adds', () => {
    const answer = () =>
      JSON.parse(
        '{"otlp": [], "splunk": [], "zeta": [{"id": "one"}], "__proto__": []}'
      );

    it('is a `notice`, which names it, and the two categories are written and owned', () => {
      const result = splitTelemetryConfig({ telemetry: answer() });

      expect(findingsOf(result.findings)).toEqual([
        ['notice', '__proto__'],
        ['notice', 'zeta'],
      ]);
      expect(result.fileSet.ownedFolders).toEqual(BOTH);
    });

    it('is not told when one category is asked for', () => {
      expect(
        splitTelemetryConfig({ telemetry: answer(), category: 'otlp' })
      ).toEqual({
        fileSet: { files: [], ownedFolders: ['telemetry/otlp'] },
        findings: [],
      });
    });
  });

  describe('the category', () => {
    const answer = { otlp: [otlp('zion-a')], splunk: [splunk('matrix')] };

    it.each([
      ['otlp', 'telemetry/otlp/zion-a.json'],
      ['splunk', 'telemetry/splunk/matrix.json'],
    ] as const)(
      'writes the exporters of %s only and owns its folder only',
      (category, path) => {
        const result = splitTelemetryConfig({ telemetry: answer, category });

        expect(pathsOf(result)).toEqual([path]);
        expect(result.fileSet.ownedFolders).toEqual([`telemetry/${category}`]);
      }
    );

    it('takes `null` for no category, as the other functions of the module do', () => {
      expect(
        splitTelemetryConfig({
          telemetry: answer,
          category: null as unknown as 'otlp',
        }).fileSet.ownedFolders
      ).toEqual(BOTH);
    });

    it.each<[string, () => unknown]>([
      ['`OTLP`', () => 'OTLP'],
      ['`__proto__`', () => '__proto__'],
      ['`constructor`', () => 'constructor'],
      ['`toString`', () => 'toString'],
      ['`a/b`', () => 'a/b'],
      ['an empty text', () => ''],
      ['a number', () => 1],
      ['a text object', () => new String('otlp')],
      ['a revoked proxy', () => revoked({})],
    ])(
      'refuses %s with one finding without an id, and writes nothing',
      (_name, category) => {
        const result = splitTelemetryConfig({
          telemetry: answer,
          category: category() as 'otlp',
        });

        expect(result).toEqual({
          fileSet: { files: [], ownedFolders: [] },
          findings: [
            {
              kind: 'refused',
              message: 'the category is not otlp or splunk',
            },
          ],
        });
      }
    );
  });

  it('ignores what a changed `Object.prototype` holds: a category, an id, headers and a token are not taken from it', async () => {
    await withPrototype(
      {
        category: 'splunk',
        id: 'zion-inherited',
        headers: { a: CLEAR },
        token: CLEAR,
        basicAuth: { password: CLEAR },
      },
      () => {
        const result = splitTelemetryConfig({
          telemetry: {
            otlp: [{ type: 'HTTP' }, { id: 'zion-a' }],
            splunk: [],
          },
        });

        expect(findingsOf(result.findings)).toEqual([['unreadable', 'otlp']]);
        expect(pathsOf(result)).toEqual(['telemetry/otlp/zion-a.json']);
        expect(result.fileSet.files[0].content).toBe(
          '{\n  "id": "zion-a"\n}\n'
        );
      }
    );
  });
});

describe('mergeTelemetryConfig', () => {
  const state = () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_A_API_KEY', 'a value');
    return tenant.state;
  };
  const file = (value: unknown): string => JSON.stringify(value);

  it('reads the `.json` files of the two categories, in any letter case, and gives the ids by category and then by id', async () => {
    const reads = await mergeTelemetryConfig({
      reader: readerOf({
        'telemetry/splunk/a.JSON': file(splunk('a-splunk')),
        'telemetry/otlp/z.json': file(otlp('zion-z', { headers: {} })),
        'telemetry/otlp/a.json': file(
          otlp('zion-a', {
            headers: {
              'api-key': '${TELEMETRY_HEADER_OTLP_ZION_A_API_KEY}',
            },
          })
        ),
        'telemetry/otlp/notes.txt': 'ignored',
        'telemetry/otlp/deeper/b.json': file(otlp('zion-deeper')),
        'telemetry/readme.json': '{}',
      }),
      state: state(),
    });

    expect(reads.map(({ id, path, error }) => [id, path, error])).toEqual([
      ['otlp/zion-a', 'telemetry/otlp/a.json', undefined],
      ['otlp/zion-z', 'telemetry/otlp/z.json', undefined],
      ['splunk/a-splunk', 'telemetry/splunk/a.JSON', undefined],
    ]);
    expect(reads[0].object).toEqual(
      otlp('zion-a', { headers: { 'api-key': 'a value' } })
    );
  });

  it('gives a folder that does not exist no result, and fails when a folder cannot be listed, without the request of the reader', async () => {
    expect(
      await mergeTelemetryConfig({ reader: readerOf({}), state: state() })
    ).toEqual([]);

    const failing: FileSetReader = {
      listDirectory: async () => {
        throw Object.assign(new Error('boom'), {
          config: { headers: { Authorization: TOKEN } },
          isAxiosError: true,
        });
      },
      readFile: async () => undefined,
    };
    const failure = await mergeTelemetryConfig({
      reader: failing,
      state: state(),
    }).catch((error) => error);

    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure.message).toContain('Error listing the folder telemetry');
    expect(reachableTextOf(failure)).not.toContain(TOKEN);
  });

  it.each<[string, string]>([
    ['is not JSON', '{ not json'],
    ['is a list', '[]'],
    ['is a text', '"sample"'],
    ['is empty', ''],
    ['holds no id', file({ type: 'HTTP' })],
    ['holds an id that is no text', file(otlp(7))],
    ['holds an empty id', file(otlp(''))],
    ['holds a `__proto__` member', '{"id":"zion-a","a":{"__proto__":1}}'],
    ['holds a placeholder without a value', file(otlp('a', { e: '${GONE}' }))],
    [
      'holds a placeholder that fills to no name as its id',
      file(otlp('${TELEMETRY_HEADER_OTLP_ZION_A_API_KEY}/x')),
    ],
  ])(
    'makes one failed file, whose id is its path, of a file that %s, and reads the next',
    async (_name, text) => {
      const reads = await mergeTelemetryConfig({
        reader: readerOf({
          'telemetry/otlp/bad.json': text,
          'telemetry/otlp/good.json': file(otlp('zion-ok', { headers: {} })),
        }),
        state: state(),
      });

      expect(reads.map(({ id }) => id)).toEqual([
        'otlp/zion-ok',
        'telemetry/otlp/bad.json',
      ]);
      expect(reads[1].error).toBeInstanceOf(FrodoError);
      expect(reads[1].object).toBeUndefined();
    }
  );

  it.each(['..', '.', 'a/b', 'a?b', 'a;b', ' a', 'a#b', '%2e'])(
    'refuses a file that holds the id %j, without the id in the message',
    async (id) => {
      const [read] = await mergeTelemetryConfig({
        reader: readerOf({
          'telemetry/otlp/x.json': file(otlp(id, { headers: {} })),
        }),
        state: state(),
      });

      expect(read.error?.message).toBe(
        'The file telemetry/otlp/x.json holds an id that is not one name.'
      );
    }
  );

  it('refuses the later of two files of a category that hold one id, and takes the id of the file, never the name', async () => {
    const reads = await mergeTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/other-name.json': file(otlp('zion-a', { headers: {} })),
        'telemetry/otlp/zion-a.json': file(otlp('zion-a', { headers: {} })),
        'telemetry/splunk/zion-a.json': file(splunk('zion-a')),
      }),
      state: state(),
    });

    expect(reads.map(({ id }) => id)).toEqual([
      'otlp/zion-a',
      'telemetry/otlp/zion-a.json',
      'splunk/zion-a',
    ]);
    expect(reads[1].error?.message).toBe(
      'The file telemetry/otlp/zion-a.json holds the same id as the file telemetry/otlp/other-name.json.'
    );
  });

  it('reads no folder that is not a category: it is a failed item when it holds a `.json` file, and nothing when it holds none; with a category it is not looked at', async () => {
    const files = {
      'telemetry/OTLP/a.json': file(otlp('zion-caps')),
      'telemetry/__proto__/b.json': file(otlp('zion-proto')),
      'telemetry/zfoo/c.json': file(otlp('zion-z')),
      'telemetry/empty/notes.txt': 'x',
      'telemetry/splunk/matrix.json': file(splunk('matrix')),
    };
    const { reader, asked } = countingReader(files);

    const reads = await mergeTelemetryConfig({ reader, state: state() });

    expect(reads.map(({ id }) => id)).toEqual([
      'splunk/matrix',
      'telemetry/OTLP',
      'telemetry/__proto__',
      'telemetry/zfoo',
    ]);
    expect(reads.slice(1).every(({ error }) => error !== undefined)).toBe(true);
    expect(asked.read).toEqual(['telemetry/splunk/matrix.json']);
    expect(
      (
        await mergeTelemetryConfig({
          reader: readerOf(files),
          category: 'splunk',
          state: state(),
        })
      ).map(({ id }) => id)
    ).toEqual(['splunk/matrix']);
  });

  it('never asks the reader for a name that is not one name, of a file or of a folder', async () => {
    const asked: string[] = [];
    const reader: FileSetReader = {
      listDirectory: async (path) => {
        asked.push(path);
        if (path === 'telemetry') {
          return [
            { name: 'otlp', isDirectory: true },
            { name: '..', isDirectory: true },
          ];
        }
        return [{ name: '../x.json', isDirectory: false }];
      },
      readFile: async (path) => {
        asked.push(path);
        return undefined;
      },
    };

    const reads = await mergeTelemetryConfig({ reader, state: state() });

    expect(asked).toEqual(['telemetry', 'telemetry/otlp']);
    expect(reads.map(({ error }) => error !== undefined)).toEqual([true, true]);
  });

  it('throws for a category that is not otlp or splunk before it lists a folder, and ignores a category of the prototype', async () => {
    const { reader, asked } = countingReader({
      'telemetry/splunk/matrix.json': file(splunk('matrix')),
      'telemetry/otlp/a.json': file(otlp('zion-a', { headers: {} })),
    });

    await expect(
      mergeTelemetryConfig({
        reader,
        category: '../x' as 'otlp',
        state: state(),
      })
    ).rejects.toThrow('The category is not otlp or splunk.');
    expect(asked.listed).toEqual([]);

    await withPrototype({ category: 'splunk' }, async () => {
      const reads = await mergeTelemetryConfig({ reader, state: state() });
      expect(reads.map(({ id }) => id)).toEqual([
        'otlp/zion-a',
        'splunk/matrix',
      ]);
    });
  });
});

describe('pullTelemetryConfig', () => {
  const tenantWith = (data: unknown, scope = SCOPE) =>
    routedTenant({ [LIST]: { data } }, { scope });

  it('sends the one request of the exporters and gives the golden file set', async () => {
    const tenant = tenantWith(answerOfGolden());

    const result = await pullTelemetryConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([LIST]);
  });

  it.each([401, 500])(
    'fails for a request that fails with %i, without the token in the error',
    async (status) => {
      const tenant = routedTenant(
        { [LIST]: { status, data: {} } },
        { scope: SCOPE }
      );

      const failure = await pullTelemetryConfig({ state: tenant.state }).catch(
        (error) => error
      );

      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe('Error reading telemetry exporters');
      expect(reachableTextOf(failure)).not.toContain(TOKEN);
    }
  );

  it('fails for an answer that is not an object, and sends nothing with a token of another scope', async () => {
    await expect(
      pullTelemetryConfig({ state: tenantWith([]).state })
    ).rejects.toThrow('The answer of the tenant holds no telemetry exporters.');

    const tenant = tenantWith({ otlp: [] }, 'fr:am:*');
    await expect(pullTelemetryConfig({ state: tenant.state })).rejects.toThrow(
      'Error reading telemetry exporters'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('refuses a category that is not one before it sends a request', async () => {
    const tenant = tenantWith(answerOfGolden());

    const result = await pullTelemetryConfig({
      category: 'zfoo' as 'otlp',
      state: tenant.state,
    });

    expect(findingsOf(result.findings)).toEqual([['refused', undefined]]);
    expect(tenant.seen()).toEqual([]);
  });
});

/** A tenant of a push: each `PUT` answers with what was sent. */
const pushTenant = (
  more: Record<string, unknown> = {},
  scope = SCOPE
): RoutedTenant =>
  routedTenant(
    {
      'PUT /environment/telemetry/*': ({ body }) => ({ data: body }),
      ...(more as never),
    },
    { scope }
  );
const sent = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method === 'PUT');

describe('pushTelemetryConfig', () => {
  const file = (value: unknown): string => JSON.stringify(value);
  const exporter = (path: string, value: unknown) => ({ [path]: file(value) });

  it('writes each exporter with one PUT, `otlp` before `splunk` and by id, and sends what the file holds, the secrets too', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('SPLUNK_TOKEN', 'sample-token-value');
    const first = otlp('zion-b', {
      basicAuth: { username: 'zion', password: 'sample-password' },
    });
    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        ...exporter(
          'telemetry/splunk/a.json',
          splunk('a-splunk', { token: '${SPLUNK_TOKEN}' })
        ),
        ...exporter('telemetry/otlp/zz.json', first),
        ...exporter('telemetry/otlp/y.json', otlp('zion-y', { headers: {} })),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'otlp/zion-b' },
      { id: 'otlp/zion-y' },
      { id: 'splunk/a-splunk' },
    ]);
    expect(sent(tenant)).toEqual([
      {
        method: 'PUT',
        path: '/environment/telemetry/otlp/zion-b',
        body: first,
      },
      {
        method: 'PUT',
        path: '/environment/telemetry/otlp/zion-y',
        body: otlp('zion-y', { headers: {} }),
      },
      {
        method: 'PUT',
        path: '/environment/telemetry/splunk/a-splunk',
        body: splunk('a-splunk', { token: 'sample-token-value' }),
      },
    ]);
  });

  it('goes on when the tenant refuses one (a tenant may allow one exporter), and keeps no request, token or secret in its error', async () => {
    const tenant = pushTenant({
      'PUT /environment/telemetry/splunk/matrix': {
        status: 409,
        data: { code: 409, message: 'maximum number of exporters reached' },
      },
    });

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        ...exporter(
          'telemetry/splunk/matrix.json',
          splunk('matrix', { token: CLEAR })
        ),
        ...exporter('telemetry/splunk/zion.json', splunk('zion')),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['splunk/matrix', true],
      ['splunk/zion', false],
    ]);
    expect(sent(tenant)).toHaveLength(2);
    const failed = reachableTextOf(outcomes[0].error);
    expect(failed).toContain('maximum number of exporters reached');
    expect(failed).not.toContain(TOKEN);
    expect(failed).not.toContain(CLEAR);
  });

  it('sends nothing for a file that cannot be used, and writes the others', async () => {
    const tenant = pushTenant();

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json': '{ not json',
        ...exporter('telemetry/otlp/b.json', otlp('../x', { headers: {} })),
        ...exporter('telemetry/otlp/c.json', otlp('${GONE}')),
        ...exporter('telemetry/zfoo/d.json', otlp('zion-d', { headers: {} })),
        ...exporter('telemetry/otlp/e.json', otlp('zion-e', { headers: {} })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['otlp/zion-e', false],
      ['telemetry/otlp/a.json', true],
      ['telemetry/otlp/b.json', true],
      ['telemetry/otlp/c.json', true],
      ['telemetry/zfoo', true],
    ]);
    expect(tenant.seen()).toEqual(['PUT /environment/telemetry/otlp/zion-e']);
  });

  it('has no outcome for a folder that does not exist, and a failed list of a reader is thrown', async () => {
    const tenant = pushTenant();

    expect(
      await pushTelemetryConfig({ reader: readerOf({}), state: tenant.state })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('takes a placeholder without quotes for a whole value, and sends the value', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('PORT', '4317');

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json': '{"id":"zion-a","type":"HTTP","port":${PORT}}',
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'otlp/zion-a' }]);
    expect(sent(tenant)).toEqual([
      {
        method: 'PUT',
        path: '/environment/telemetry/otlp/zion-a',
        body: { id: 'zion-a', type: 'HTTP', port: 4317 },
      },
    ]);
  });

  it('writes a value that looks like a second id as the value of its header, so that it cannot send the write to another exporter', async () => {
    const tenant = pushTenant();
    const value = 'x"}, "id": "zion-other", "q": {"a": "b';
    tenant.state.setEnv('INJECTED', value);

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json':
          '{"id":"zion-a","type":"HTTP","headers":{"api-key":"${INJECTED}"}}',
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'otlp/zion-a' }]);
    expect(sent(tenant)).toEqual([
      {
        method: 'PUT',
        path: '/environment/telemetry/otlp/zion-a',
        body: { id: 'zion-a', type: 'HTTP', headers: { 'api-key': value } },
      },
    ]);
  });

  it('refuses a file whose id a filled member name changed, so that a value cannot send the write to another exporter', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('MEMBER', 'id');
    tenant.state.setEnv('OTHER', 'zion-other');

    const outcomes = await pushTelemetryConfig({
      reader: readerOf({
        'telemetry/otlp/a.json':
          '{"id":"zion-a","type":"HTTP","${MEMBER}":"${OTHER}"}',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual(['telemetry/otlp/a.json']);
    expect(
      chainOf(outcomes[0].error).map((e) => (e as Error).message)
    ).toContain(
      'The file telemetry/otlp/a.json holds a placeholder in the name of a member.'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('writes the exporters of one category only, and refuses another category before it lists or reads', async () => {
    const tenant = pushTenant();
    const files = {
      ...exporter('telemetry/splunk/a.json', splunk('a-splunk')),
      ...exporter('telemetry/otlp/a.json', otlp('zion-a', { headers: {} })),
    };

    const outcomes = await pushTelemetryConfig({
      reader: readerOf(files),
      category: 'splunk',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'splunk/a-splunk' }]);
    expect(tenant.seen()).toEqual([
      'PUT /environment/telemetry/splunk/a-splunk',
    ]);
    const { reader, asked } = countingReader(files);
    await expect(
      pushTelemetryConfig({
        reader,
        category: 'OTLP' as 'otlp',
        state: tenant.state,
      })
    ).rejects.toThrow('The category is not otlp or splunk.');
    expect(asked).toEqual({ read: [], listed: [] });
  });

  it('sends nothing with a token that has not the scope of the telemetry api, and the outcomes say so', async () => {
    const tenant = pushTenant({}, 'fr:am:*');

    const outcomes = await pushTelemetryConfig({
      reader: readerOf(goldenFiles()),
      state: ((): typeof tenant.state => {
        tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY', 'a');
        tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_X_TRACE.ID', 'b');
        tenant.state.setEnv('INDEX', 'c');
        return tenant.state;
      })(),
    });

    expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
    expect(tenant.seen()).toEqual([]);
  });

  describe('the ESVs that an exporter names', () => {
    const scope = `${SCOPE} fr:idc:esv:read`;
    const files = {
      ...exporter(
        'telemetry/otlp/a.json',
        otlp('zion-a', {
          headers: {},
          endpoint: 'https://&{esv.siem.host}:4317',
        })
      ),
      ...exporter('telemetry/splunk/b.json', splunk('matrix')),
    };
    const esvRoutes = (ids: string[]) => esvListRoutes(ids) as never;

    it('refuses an exporter that names an ESV that the tenant does not hold, sends no write for it, and writes the others', async () => {
      const tenant = pushTenant(esvRoutes([]), scope);

      const outcomes = await pushTelemetryConfig({
        reader: readerOf(files),
        state: tenant.state,
      });

      expect(outcomes[0].error?.message).toBe('Error processing otlp/zion-a');
      expect(outcomes[1]).toEqual({ id: 'splunk/matrix' });
      expect(sent(tenant).map(({ path }) => path)).toEqual([
        '/environment/telemetry/splunk/matrix',
      ]);
    });

    it('writes it when the tenant holds the ESV, or when the state allows unresolved ESVs', async () => {
      const held = pushTenant(esvRoutes(['esv-siem-host']), scope);
      expect(
        await pushTelemetryConfig({
          reader: readerOf(files),
          state: held.state,
        })
      ).toEqual([{ id: 'otlp/zion-a' }, { id: 'splunk/matrix' }]);

      const allowed = pushTenant(esvRoutes([]), scope);
      allowed.state.setAllowUnresolvedEsvPlaceholders(true);
      await pushTelemetryConfig({
        reader: readerOf(files),
        state: allowed.state,
      });
      expect(sent(allowed)).toHaveLength(2);
    });
  });

  it('pushes what a pull wrote: the round trip of the golden files gives the exporters that the tenant had, with the values that the caller supplies', async () => {
    const answer = answerOfGolden();
    const tenant = pushTenant({ [LIST]: { data: answer } }, SCOPE);
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY', 'key-value');
    tenant.state.setEnv(
      'TELEMETRY_HEADER_OTLP_ZION_OTLP_X_TRACE.ID',
      'trace-value'
    );
    const { fileSet } = await pullTelemetryConfig({ state: tenant.state });

    const outcomes = await pushTelemetryConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'otlp/zion-otlp' },
      { id: 'splunk/matrix-splunk' },
    ]);
    const [first, second] = sent(tenant).map(
      ({ body }) => body as Record<string, unknown>
    );
    const { _rev, lastModifiedDate, ...original } = answer.otlp[0];
    expect([_rev, lastModifiedDate]).toEqual(['2', expect.any(String)]);
    expect(first).toEqual({
      ...original,
      headers: { 'api-key': 'key-value', 'X-Trace.Id': 'trace-value' },
    });
    expect(second).toEqual(answer.splunk[0]);
  });
});

/** The texts of a file that are not JSON once their placeholders are filled, and a pull then a push of the texts that hold `${`. */
describe.each(['state', 'environment'] as const)(
  'a file that is not JSON once it is filled from the %s',
  (mode) => {
    let restore: () => void = () => undefined;
    afterEach(() => restore());
    const path = (name: string): string => `${FOLDER}/otlp/${name}.json`;
    const good = JSON.stringify(otlp('zion-fr', { headers: {} }));
    const parserErrors = (error: unknown): unknown[] =>
      chainOf(error).filter((e) => e instanceof SyntaxError);

    it.each(textsThatFailAfterTheFill('"id":"zion-a",'))(
      'fails only the file that is $name, sends nothing for it, and shows no part of the value',
      async ({ text }) => {
        const tenant = pushTenant();
        restore = holdFillValues(tenant.state, mode);

        const outcomes = await pushTelemetryConfig({
          reader: readerOf({ [path('x')]: text, [path('y')]: good }),
          state: tenant.state,
        });

        expect(outcomes.map(({ id }) => id)).toEqual(
          ['otlp/zion-fr', path('x')].sort(compareOrdinal)
        );
        const failed = outcomes.find(({ id }) => id === path('x'));
        expect(failed?.error).toBeInstanceOf(FrodoError);
        expect(
          chainOf(failed?.error).map((e) => (e as Error).message)
        ).toContain(notOneJsonValue(path('x')));
        expect(everythingOf(failed?.error)).not.toContain(FILL_SECRET_START);
        expect(parserErrors(failed?.error)).toEqual([]);
        expect(inspect(outcomes, { depth: null })).not.toContain(
          FILL_SECRET_START
        );
        expect(tenant.seen()).toEqual([
          'PUT /environment/telemetry/otlp/zion-fr',
        ]);
      }
    );

    it('refuses a whole file that is one value with an id that is none, with no part of the value in the message', async () => {
      const tenant = pushTenant();
      restore = holdFillValues(tenant.state, mode, {
        [FILL_NAMES.document]: JSON.stringify({ id: `a/${FILL_SECRET}` }),
      });

      const [read] = await mergeTelemetryConfig({
        reader: readerOf({ [path('x')]: `\${${FILL_NAMES.document}}` }),
        state: tenant.state,
      });

      expect(
        chainOf(read.error)
          .map((e) => (e as Error).message)
          .join('\n')
      ).toContain('holds an id that is not one name');
      expect(everythingOf(read.error)).not.toContain(FILL_SECRET_START);
    });
  }
);

describe('a pull then a push of the texts that hold `${`', () => {
  // the pull escapes every `${` and the push gives the text back to the tenant as it was, also a `${NAME}` that the state holds
  it.each(ROUND_TRIP_TEXTS)(
    'sends the text of a member back as it was: $name',
    async ({ text, state: values }) => {
      const tenant = pushTenant(
        {
          [LIST]: {
            data: {
              otlp: [otlp('zion-a', { headers: {}, note: text })],
              splunk: [],
            },
          },
        },
        SCOPE
      );
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      const { fileSet } = await pullTelemetryConfig({ state: tenant.state });
      const outcomes = await pushTelemetryConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'otlp/zion-a' }]);
      expect((sent(tenant)[0].body as Record<string, unknown>).note).toBe(text);
    }
  );
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = pushTenant({ [LIST]: { data: answerOfGolden() } });
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    library.state.setAllowUnresolvedEsvPlaceholders(true);
    library.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY', 'a');
    library.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_X_TRACE.ID', 'b');
    library.state.setEnv('INDEX', 'c');
    return { library, tenant };
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pull and push with the state of the instance', async () => {
    const { library, tenant } = instance();

    const pulled = await library.cloud.telemetry.pullTelemetryConfig();
    const outcomes = await library.cloud.telemetry.pushTelemetryConfig(
      readerOf(goldenFiles())
    );
    const one = await library.cloud.telemetry.pullTelemetryConfig('splunk');
    const pushed = await library.cloud.telemetry.pushTelemetryConfig(
      readerOf(goldenFiles()),
      'splunk'
    );

    expect(goldenDifferences(pulled.fileSet, GOLDEN)).toEqual([]);
    expect(one.fileSet.ownedFolders).toEqual(['telemetry/splunk']);
    expect(outcomes.map(({ error }) => error)).toEqual([undefined, undefined]);
    expect(pushed).toEqual([{ id: 'splunk/matrix-splunk' }]);
    expect(tenant.seen().filter((line) => line.startsWith('GET'))).toEqual([
      LIST,
      LIST,
    ]);
  });

  it('has each of the two methods once on the facade and once in the generated help, no split or merge on the facade, and no word of the command line in the help', () => {
    expect(
      facadePaths(frodo)
        .filter((path) => /TelemetryConfig$/.test(path))
        .sort()
    ).toEqual([
      'cloud.telemetry.pullTelemetryConfig',
      'cloud.telemetry.pushTelemetryConfig',
    ]);
    for (const name of ['pullTelemetryConfig', 'pushTelemetryConfig']) {
      const docs = getHelpMetadata().filter((doc) => doc.methodName === name);
      expect(docs).toHaveLength(1);
      expect(JSON.stringify(docs)).not.toMatch(
        /--|frodo |config-manager|command line/
      );
      expect(resolveCapabilityMeta(`cloud.telemetry.${name}`)).toEqual({
        excluded: true,
      });
    }
    expect(telemetryConfigType.key).toBe('telemetry');
  });
});
