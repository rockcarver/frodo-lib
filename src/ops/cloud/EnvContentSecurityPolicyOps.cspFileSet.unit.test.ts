/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/EnvContentSecurityPolicyOps.cspFileSet
 *
 * What is true of the content security policies of Cloud (the enforced policy and the report-only policy, read and written
 * through the API of the environment) as a file set, and of nothing else. The type is a singleton with a twist, so it has no
 * row in the shared suite of the types that have one object (`ConfigTypeRegistry.singletons.unit.test.ts`):
 *
 * - One file, `csp/csp.json`, holds two objects, `enforced` and `report-only`, that hold no `_id`. A pull makes two requests
 *   (the enforced policy first), a push two writes (the enforced policy first) with an outcome for each, and the file is taken
 *   as it is when it is a JSON object: there is no id to compare.
 * - A pull takes overrides, which are merged into the two policies after the escaping of `${`, by the rule of the command
 *   line (an object key by key, the lists by position, anything else replaces), so that a placeholder in an override stays a
 *   placeholder. A push takes the name of one policy, and then writes that one only.
 * - A policy that the file lacks, or that is not a JSON object, fails on its own and the other one is written. A file that is
 *   not a JSON object is one failed outcome with its path, and nothing is sent.
 * - The scope that the API checks is `fr:idc:content-security-policy:*`, not the one of the IDM, and a token of another scope
 *   sends nothing.
 * - The pull sends the requests of `readEnforcedContentSecurityPolicy` and `readReportOnlyContentSecurityPolicy`, and the
 *   push the PUTs of `updateEnforcedContentSecurityPolicy` and `updateReportOnlyContentSecurityPolicy` after the command line has
 *   read the file; the bytes of the file are what the command line wrote.
 * - The methods of the facade (`frodo.cloud.env`) use the state of their instance, the push takes the reader and the name of
 *   a policy and no result callback, and the descriptor says what the type is: Cloud only, at the seventh place of a pull and
 *   the eighth of a push.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { type ContentSecurityPolicy } from '../../api/cloud/EnvContentSecurityPolicyApi';
import { FrodoLib } from '../../lib/FrodoLib';
import { resolveCapabilityMeta } from '../../mcp/CapabilityMetadata';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  answer,
  axiosTenant,
  chainOf,
  countingReader,
  everythingOf,
  FILL_SECRET_START,
  holdFillValues,
  HOST,
  newState,
  notOneJsonValue,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  seen,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import { sourceText } from '../../test/utils/SourceText';
import { readJsonFile, saveJsonToFile } from '../../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../../utils/FileSetUtils';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { FrodoError } from '../FrodoError';
import {
  cspConfigType,
  mergeCspConfig,
  pullCspConfig,
  pushCspConfig,
  readEnforcedContentSecurityPolicy,
  readReportOnlyContentSecurityPolicy,
  splitCspConfig,
  updateEnforcedContentSecurityPolicy,
  updateReportOnlyContentSecurityPolicy,
} from './EnvContentSecurityPolicyOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(new URL('../../test/golden/csp', import.meta.url));
const PATH = 'csp/csp.json';
const SCOPE = 'fr:idc:content-security-policy:*';
const BASE =
  'https://openam-matrix.example.com/environment/content-security-policy';
const ENFORCED_URL = `${BASE}/enforced`;
const REPORT_ONLY_URL = `${BASE}/report-only`;

type Pair = {
  enforced: ContentSecurityPolicy;
  'report-only': ContentSecurityPolicy;
};

/** The two policies as the tenant has them: the entity of the golden folder. */
const answered = (): Pair =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the split of `entity.json` gives. */
const goldenText = (): string =>
  readFileSync(join(GOLDEN, 'files', PATH), 'utf8');

/** A state whose token has the scope of the API of the policies. */
const state = () => newState({ scope: SCOPE });

/** The answers of the tenant to the two reads of a pull. */
const answerWithPair = (pair: Pair) =>
  answer({ data: pair.enforced }, { data: pair['report-only'] });

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** The verb and the url of each request that was made. */
const linesOf = (requests: Parameters<typeof seen>[0]): string[] =>
  seen(requests).map(({ method, url }) => `${method} ${url}`);

/** What the command line wrote: `lodashMerge` of the overrides into the pair, then `saveJsonToFile(csp, path, false, true)`. */
function writtenByTheCommandLine(
  pair: object,
  overrides?: Record<string, unknown>
): string {
  const merged = JSON.parse(JSON.stringify(pair));
  if (overrides) oldLodashMerge(merged, overrides);
  const folder = mkdtempSync(join(tmpdir(), 'csp-file-set-'));
  try {
    const file = join(folder, PATH);
    saveJsonToFile({
      data: merged,
      filename: file,
      includeMeta: false,
      keepRev: true,
      state: newState(),
    });
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The merge of the overrides that the command line had: a copy of its rule, to compare the new rule with. */
function oldLodashMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>
): Record<string, unknown> {
  const isPlain = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  for (const key of Object.keys(source)) {
    const s = source[key];
    const t = target[key];
    if ((isPlain(s) && isPlain(t)) || (Array.isArray(s) && Array.isArray(t))) {
      oldLodashMerge(
        t as Record<string, unknown>,
        s as Record<string, unknown>
      );
    } else {
      target[key] = s;
    }
  }
  return target;
}

describe('splitCspConfig', () => {
  it('gives the golden file set, byte for byte: one file, `csp/csp.json`, and the folder `csp` owned', () => {
    const set = splitCspConfig(answered());

    expect(goldenDifferences(set, GOLDEN)).toEqual([]);
    expect(set.files.map((file) => file.path)).toEqual([PATH]);
    expect(set.ownedFolders).toEqual(['csp']);
  });

  it('holds both policies under their names, the keys in order at every depth, and no `_id`', () => {
    const written = JSON.parse(splitCspConfig(answered()).files[0].content);

    expect(Object.keys(written)).toEqual(['enforced', 'report-only']);
    expect(Object.keys(written.enforced)).toEqual(['active', 'directives']);
    expect(Object.keys(written.enforced.directives)).toEqual([
      'default-src',
      'img-src',
      'upgrade-insecure-requests',
    ]);
    expect(JSON.stringify(written)).not.toContain('_id');
  });

  it('escapes every `${` of a text, writes the text that is not ASCII as it is, and ends with one newline', () => {
    const { content } = splitCspConfig(answered()).files[0];

    expect(content).toContain('https://images-\\\\${sampleHost}.example.com');
    expect(content).not.toMatch(/[^\\]\$\{/);
    expect(content).toContain('réception');
    expect(content).not.toMatch(/\\u[0-9a-f]{4}/);
    expect(content.endsWith('}\n')).toBe(true);
  });

  it('keeps `_rev` and leaves out the modified properties, as the file of the command line did', () => {
    const pair = answered();
    Object.assign(pair.enforced, {
      _rev: '1-sample',
      lastModifiedBy: 'sample-admin',
      directives: {
        ...pair.enforced.directives,
        deep: { modifiedDate: '2026-01-01T00:00:00.000Z', keep: true },
      },
    });

    const written = JSON.parse(splitCspConfig(pair).files[0].content);

    expect(written.enforced._rev).toBe('1-sample');
    expect(written.enforced.lastModifiedBy).toBeUndefined();
    expect(written.enforced.directives.deep).toEqual({ keep: true });
  });

  it('gives the bytes that `saveJsonToFile` gives with `_rev` kept, for policies without a `${`', () => {
    const pair = JSON.parse(
      JSON.stringify(answered()).replace(/\$\{([^}]*)\}/g, '$1')
    );

    expect(splitCspConfig(pair).files[0].content).toBe(
      writtenByTheCommandLine(pair)
    );
  });

  it('gives a file that is a fixed point: the file, read and split again, is the file', () => {
    const read = JSON.parse(goldenText().replaceAll('\\\\${', '${'));

    expect(splitCspConfig(read).files).toEqual([
      { path: PATH, content: goldenText() },
    ]);
  });

  it('splits what the tenant answers as it is, also when an answer is not an object', () => {
    const odd = splitCspConfig({
      enforced: null,
      'report-only': 'text',
    } as never);

    expect(JSON.parse(odd.files[0].content)).toEqual({
      enforced: null,
      'report-only': 'text',
    });
  });

  it('does not change what it is given, and shares nothing with it', () => {
    const pair = answered();
    const overrides = { enforced: { active: true } };
    const before = JSON.stringify([pair, overrides]);

    const set = splitCspConfig(pair, overrides);
    (pair.enforced.directives['default-src'] as string[]).push('changed');

    expect(JSON.stringify([answered(), overrides])).toBe(before);
    expect(set.files[0].content).not.toContain('changed');
  });

  describe('the overrides', () => {
    const OVERRIDES = {
      enforced: { active: { $bool: '${CSP_ENFORCED}' } },
      'report-only': {
        directives: {
          'script-src': ["'none'"],
          'frame-ancestors': [
            "'self'",
            'https://one.example.com',
            'https://two.example.com',
          ],
        },
      },
    };

    it('merge into the policies after the escaping, and a placeholder in an override stays a placeholder', () => {
      const written = JSON.parse(
        splitCspConfig(answered(), OVERRIDES).files[0].content
      );

      expect(written.enforced.active).toEqual({ $bool: '${CSP_ENFORCED}' });
      // the `${` of a policy is escaped, and the one of an override is not
      expect(splitCspConfig(answered(), OVERRIDES).files[0].content).toContain(
        '"$bool": "${CSP_ENFORCED}"'
      );
      expect(splitCspConfig(answered(), OVERRIDES).files[0].content).toContain(
        'https://images-\\\\${sampleHost}.example.com'
      );
    });

    it('merge the lists of the two by position, and never shorten one', () => {
      const written = JSON.parse(
        splitCspConfig(answered(), OVERRIDES).files[0].content
      );

      // the policy has three sources, the override one: the first is replaced and the others stay
      expect(written['report-only'].directives['script-src']).toEqual([
        "'none'",
        "'unsafe-eval'",
        "'unsafe-inline'",
      ]);
      // the policy has one source, the override three: the list grows
      expect(written['report-only'].directives['frame-ancestors']).toEqual([
        "'self'",
        'https://one.example.com',
        'https://two.example.com',
      ]);
    });

    it('replace what a policy has when it is not an object or a list that meets one, and an object meets a scalar', () => {
      const written = JSON.parse(
        splitCspConfig(answered(), {
          enforced: {
            active: { nested: true },
            directives: { 'default-src': 'none', 'img-src': null },
          },
          'report-only': 'replaced',
        }).files[0].content
      );

      expect(written.enforced.active).toEqual({ nested: true });
      expect(written.enforced.directives['default-src']).toBe('none');
      expect(written.enforced.directives['img-src']).toBeNull();
      expect(written['report-only']).toBe('replaced');
    });

    it.each([
      ['an object into an object', { enforced: { active: true } }],
      [
        'a list into a list',
        { enforced: { directives: { 'img-src': ['x'] } } },
      ],
      ['a scalar over an object', { enforced: 'x' }],
      ['an object over a scalar', { enforced: { active: { a: { b: 1 } } } }],
      ['a new key', { added: { is: 'new' } }],
      ['an empty object', {}],
    ])(
      'give the bytes that the command line wrote for the same overrides: %s',
      (_name, overrides) => {
        const pair = JSON.parse(
          JSON.stringify(answered()).replace(/\$\{([^}]*)\}/g, '$1')
        );

        expect(splitCspConfig(pair, overrides).files[0].content).toBe(
          writtenByTheCommandLine(pair, overrides)
        );
      }
    );

    it.each([
      ['a list', []],
      ['a text', 'enforced'],
      ['a number', 5],
      ['null', null],
    ])('are refused when they are %s, and nothing is merged', (_name, bad) => {
      expect(() => splitCspConfig(answered(), bad as never)).toThrow(
        FrodoError
      );
    });
  });
});

describe('mergeCspConfig', () => {
  it('gives the object of the file with the escaped `${` as text: no `_id` is needed and none is added', async () => {
    const merged = await mergeCspConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: state(),
    });

    expect(merged).toEqual(answered());
    expect(Object.keys(merged)).not.toContain('_id');
  });

  it('asks for the one file and lists nothing', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'csp/other.json': '{"enforced":{}}',
    });

    await mergeCspConfig({ reader, state: state() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
  });

  it('fills a placeholder that the state has a value for, and fails for one that has none, without showing a value', async () => {
    const withValue = state();
    withValue.setEnv('CSP_ENFORCED', 'true');
    const text = '{"enforced":{"active":{"$bool":"${CSP_ENFORCED}"}}}';

    expect(
      await mergeCspConfig({
        reader: readerOf({ [PATH]: text }),
        state: withValue,
      })
    ).toEqual({ enforced: { active: { $bool: 'true' } } });
    const error = await mergeCspConfig({
      reader: readerOf({ [PATH]: text }),
      state: state(),
    }).catch((e) => e);
    expect(error).toBeInstanceOf(FrodoError);
    expect(messagesOf(error)).toContain('CSP_ENFORCED');
  });

  it.each([
    ['is not there', undefined],
    ['is not JSON', '{"enforced":'],
    ['holds a list', '[]'],
    ['holds a text', '"enforced"'],
    ['holds `null`', 'null'],
    ['holds a number', '5'],
  ])('rejects for a file that %s', async (_name, text) => {
    const files = text === undefined ? {} : { [PATH]: text };

    await expect(
      mergeCspConfig({ reader: readerOf(files), state: state() })
    ).rejects.toBeInstanceOf(FrodoError);
  });
});

describe.each(['state', 'environment'] as const)(
  'a file of the policies that is not JSON once its placeholders are filled, with the values in the %s',
  (mode) => {
    // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
    // is the one after the fill: a value of the state or of the process would reach the error, its causes and its stack
    let restore: () => void = () => undefined;
    afterEach(() => restore());
    const holding = () => {
      const given = state();
      restore = holdFillValues(given, mode);
      return given;
    };

    it.each(textsThatFailAfterTheFill(''))(
      'is refused by the merge, which names the file and shows no part of the value, for a file that is $name',
      async ({ text }) => {
        const error = await mergeCspConfig({
          reader: readerOf({ [PATH]: text }),
          state: holding(),
        }).catch((e) => e);

        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(notOneJsonValue(PATH));
        expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
        expect(chainOf(error).some((e) => e instanceof SyntaxError)).toBe(
          false
        );
      }
    );

    it.each(textsThatFailAfterTheFill(''))(
      'is one outcome with the path of the file and no request, and no part of the value, for a file that is $name',
      async ({ text }) => {
        const requests = answer({ data: {} });

        const outcomes = await pushCspConfig({
          reader: readerOf({ [PATH]: text }),
          state: holding(),
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(PATH);
        expect(requests).toHaveLength(0);
        expect(everythingOf(outcomes[0].error)).not.toContain(
          FILL_SECRET_START
        );
        expect(
          chainOf(outcomes[0].error).some((e) => e instanceof SyntaxError)
        ).toBe(false);
      }
    );
  }
);

describe('pullCspConfig', () => {
  it('reads the enforced policy and then the report-only policy, one GET each, the requests that the two reads make', async () => {
    const reference = answerWithPair(answered());
    await readEnforcedContentSecurityPolicy({ state: state() });
    await readReportOnlyContentSecurityPolicy({ state: state() });
    const expected = seen(reference);

    const requests = answerWithPair(answered());
    await pullCspConfig({ state: state() });

    expect(seen(requests)).toEqual(expected);
    expect(linesOf(requests)).toEqual([
      `GET ${ENFORCED_URL}`,
      `GET ${REPORT_ONLY_URL}`,
    ]);
    expect(seen(requests).every(({ data }) => data === undefined)).toBe(true);
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    answerWithPair(answered());

    const result = await pullCspConfig({ state: state() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('gives the same file set twice for the same answers', async () => {
    answerWithPair(answered());
    const first = await pullCspConfig({ state: state() });
    answerWithPair(answered());

    expect(await pullCspConfig({ state: state() })).toEqual(first);
  });

  it('merges the overrides into what it read, after the escaping', async () => {
    answerWithPair(answered());

    const { fileSet } = await pullCspConfig({
      overrides: { enforced: { active: { $bool: '${CSP_ENFORCED}' } } },
      state: state(),
    });

    expect(fileSet.files[0].content).toContain('"$bool": "${CSP_ENFORCED}"');
    expect(fileSet.files[0].content).toContain('\\\\${sampleHost}');
  });

  it('reads the policies as they are: a value that the state holds is not put back as a placeholder', async () => {
    const s = state();
    s.setEnv('SAMPLE_WORD', 'réception');
    answerWithPair(answered());

    const { fileSet } = await pullCspConfig({ state: s });

    expect(fileSet.files[0].content).toContain('réception');
    expect(fileSet.files[0].content).not.toContain('SAMPLE_WORD');
  });

  it('refuses overrides that are not a JSON object before it sends a request', async () => {
    const requests = answerWithPair(answered());

    await expect(
      pullCspConfig({ overrides: [] as never, state: state() })
    ).rejects.toBeInstanceOf(FrodoError);

    expect(requests).toHaveLength(0);
  });

  it.each([
    [
      'the enforced policy',
      [{ status: 500, data: { code: 500 } }],
      1,
      'Error reading enforced content security policy',
    ],
    [
      'the report-only policy',
      [
        { data: { active: true, directives: {} } },
        { status: 500, data: { code: 500 } },
      ],
      2,
      'Error reading report-only content security policy',
    ],
  ])(
    'rejects with the error of the read and gives no partial file set when it cannot read %s',
    async (_name, answers, count, message) => {
      const requests = answer(...answers);

      const error = await pullCspConfig({ state: state() }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(message);
      expect(
        chainOf(error).some(
          (cause) =>
            (cause as { response?: { status?: number } }).response?.status ===
            500
        )
      ).toBe(true);
      expect(seen(requests)).toHaveLength(count);
    }
  );

  it('needs the scope of the API of the policies: a token of another scope sends nothing, and the pull rejects', async () => {
    const tenant = axiosTenant({ scope: SCOPE });
    tenant.answer({ data: answered().enforced });

    await expect(
      pullCspConfig({ state: newState({ scope: 'fr:idm:*' }) })
    ).rejects.toBeInstanceOf(FrodoError);

    expect(tenant.seen()).toEqual([]);
  });
});

describe('pushCspConfig', () => {
  const golden = () => readerOf({ [PATH]: goldenText() });
  /** What a push sends for the golden file: the policies with their escaped `${` as text. */
  const bodies = (requests: Parameters<typeof seen>[0]) =>
    seen(requests).map(({ data }) => JSON.parse(String(data)));

  it('writes the enforced policy and then the report-only policy, one PUT each, and gives one outcome each, in that order', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushCspConfig({ reader: golden(), state: state() });

    expect(outcomes).toEqual([{ id: 'enforced' }, { id: 'report-only' }]);
    expect(linesOf(requests)).toEqual([
      `PUT ${ENFORCED_URL}`,
      `PUT ${REPORT_ONLY_URL}`,
    ]);
  });

  it('sends each policy of the file as the body: the golden file with its escaped `${` as text, nothing else of the file', async () => {
    const requests = answer({ data: {} });

    await pushCspConfig({ reader: golden(), state: state() });

    expect(bodies(requests)).toEqual([
      answered().enforced,
      answered()['report-only'],
    ]);
  });

  it('sends the requests that the two updates make after the command line has read the file', async () => {
    const s = state();
    const read = readJsonFile({
      filePath: join(GOLDEN, 'files', PATH),
      state: s,
    }) as Pair;
    const reference = answer({ data: {} });
    await updateEnforcedContentSecurityPolicy({
      policy: read.enforced,
      state: s,
    });
    await updateReportOnlyContentSecurityPolicy({
      policy: read['report-only'],
      state: s,
    });
    const expected = seen(reference);

    const requests = answer({ data: {} });
    await pushCspConfig({ reader: golden(), state: state() });

    expect(seen(requests)).toEqual(expected);
  });

  it.each([
    ['enforced', [`PUT ${ENFORCED_URL}`]],
    ['report-only', [`PUT ${REPORT_ONLY_URL}`]],
  ] as const)(
    'writes the policy %s alone when it is named, and gives one outcome',
    async (policy, expected) => {
      const requests = answer({ data: {} });

      const outcomes = await pushCspConfig({
        reader: golden(),
        policy,
        state: state(),
      });

      expect(outcomes).toEqual([{ id: policy }]);
      expect(linesOf(requests)).toEqual(expected);
    }
  );

  it.each(['', 'ENFORCED', 'report_only', 'both', 'constructor'])(
    'refuses the policy name %j before it reads or sends anything',
    async (policy) => {
      const requests = answer({ data: {} });
      const { reader, asked } = countingReader({ [PATH]: goldenText() });

      await expect(
        pushCspConfig({ reader, policy: policy as never, state: state() })
      ).rejects.toBeInstanceOf(FrodoError);

      expect(requests).toHaveLength(0);
      expect(asked).toEqual({ read: [], listed: [] });
    }
  );

  it('asks for the one file, and takes the file as it is when it holds a JSON object: other keys are sent nowhere', async () => {
    const { reader, asked } = countingReader({
      [PATH]: JSON.stringify({
        _id: 'whatever',
        extra: { is: 'ignored' },
        enforced: { active: false, directives: {} },
        'report-only': { active: true, directives: {} },
      }),
      'csp/other.json': '{}',
    });
    const requests = answer({ data: {} });

    const outcomes = await pushCspConfig({ reader, state: state() });

    expect(outcomes).toEqual([{ id: 'enforced' }, { id: 'report-only' }]);
    expect(asked).toEqual({ read: [PATH], listed: [] });
    expect(bodies(requests)).toEqual([
      { active: false, directives: {} },
      { active: true, directives: {} },
    ]);
  });

  it.each([
    [
      'holds no `enforced`',
      { 'report-only': { active: true, directives: {} } },
      'enforced',
    ],
    [
      'holds an `enforced` that is a list',
      { enforced: [], 'report-only': { active: true } },
      'enforced',
    ],
    [
      'holds an `enforced` that is a text',
      { enforced: 'x', 'report-only': { active: true } },
      'enforced',
    ],
    [
      'holds an `enforced` that is null',
      { enforced: null, 'report-only': { active: true } },
      'enforced',
    ],
  ])(
    'fails the policy that the file lacks and writes the other, when the file %s',
    async (_name, file, failing) => {
      const requests = answer({ data: {} });

      const outcomes = await pushCspConfig({
        reader: readerOf({ [PATH]: JSON.stringify(file) }),
        state: state(),
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'enforced',
        'report-only',
      ]);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(messagesOf(outcomes[0].error)).toContain(
        `holds no policy named ${failing}`
      );
      expect(outcomes[1].error).toBeUndefined();
      expect(linesOf(requests)).toEqual([`PUT ${REPORT_ONLY_URL}`]);
    }
  );

  it('fails both policies, and sends nothing, when the file holds neither', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushCspConfig({
      reader: readerOf({ [PATH]: '{}' }),
      state: state(),
    });

    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'enforced',
      'report-only',
    ]);
    expect(
      outcomes.every((outcome) => outcome.error instanceof FrodoError)
    ).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('does not look at a policy that is not named: a lacking policy is no failure when the other one is asked for', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushCspConfig({
      reader: readerOf({ [PATH]: '{"report-only":{"active":true}}' }),
      policy: 'report-only',
      state: state(),
    });

    expect(outcomes).toEqual([{ id: 'report-only' }]);
    expect(linesOf(requests)).toEqual([`PUT ${REPORT_ONLY_URL}`]);
  });

  describe('a file that cannot be used', () => {
    it.each([
      ['is not there', undefined],
      ['is not JSON', '{"enforced":'],
      ['holds a list', '[{"enforced":{}}]'],
      ['holds a text', '"enforced"'],
      ['holds `null`', 'null'],
    ])(
      'is one outcome with the path of the file and no request, when it %s',
      async (_name, text) => {
        const requests = answer({ data: {} });

        const outcomes = await pushCspConfig({
          reader: readerOf(text === undefined ? {} : { [PATH]: text }),
          state: state(),
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(PATH);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(requests).toHaveLength(0);
      }
    );

    it('is the outcome of a placeholder that has no value, which it names, and no request', async () => {
      const requests = answer({ data: {} });

      const outcomes = await pushCspConfig({
        reader: readerOf({
          [PATH]: '{"enforced":{"active":{"$bool":"${CSP_ENFORCED}"}}}',
        }),
        state: state(),
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([PATH]);
      expect(messagesOf(outcomes[0].error)).toContain('CSP_ENFORCED');
      expect(requests).toHaveLength(0);
    });

    it('is the outcome of a file that the reader cannot read, with the cause', async () => {
      const requests = answer({ data: {} });
      const reader = {
        listDirectory: async () => undefined,
        readFile: async () => {
          throw new Error('sample read failure');
        },
      };

      const outcomes = await pushCspConfig({ reader, state: state() });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([PATH]);
      expect(messagesOf(outcomes[0].error)).toContain('sample read failure');
      expect(requests).toHaveLength(0);
    });

    it('never shows the value of a placeholder that the state holds, in an outcome that fails', async () => {
      const s = state();
      s.setEnv('CSP_VALUE', 'zz-sentinel-9f3a');

      const outcomes = await pushCspConfig({
        reader: readerOf({ [PATH]: '{"enforced":"${CSP_VALUE}"}' }),
        state: s,
      });

      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(everythingOf(outcomes[0].error)).not.toContain('zz-sentinel-9f3a');
    });
  });

  it('is the error of the outcome of the policy that the tenant refuses, with the status in its causes, and the other is still written', async () => {
    const requests = answer(
      { status: 400, data: { code: 400, message: 'sample refusal' } },
      { data: {} }
    );

    const outcomes = await pushCspConfig({ reader: golden(), state: state() });

    expect(linesOf(requests)).toEqual([
      `PUT ${ENFORCED_URL}`,
      `PUT ${REPORT_ONLY_URL}`,
    ]);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'enforced',
      'report-only',
    ]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(
      chainOf(outcomes[0].error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 400
      )
    ).toBe(true);
    expect(messagesOf(outcomes[0].error)).toContain('enforced');
    expect(outcomes[1].error).toBeUndefined();
  });

  it('takes the reader and the name of a policy and nothing else: a callback that is handed to it is never called', async () => {
    const callback = jest.fn();
    answer({ data: {} });

    const outcomes = await pushCspConfig({
      reader: golden(),
      resultCallback: callback,
      state: state(),
    } as never);

    expect(outcomes).toHaveLength(2);
    expect(callback).not.toHaveBeenCalled();
  });

  it('needs the scope of the API of the policies: a token of another scope sends nothing, and both policies fail', async () => {
    const tenant = axiosTenant({ scope: SCOPE });
    tenant.answer({ data: {} });

    const outcomes = await pushCspConfig({
      reader: golden(),
      state: newState({ scope: 'fr:idm:*' }),
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'enforced',
      'report-only',
    ]);
    expect(
      outcomes.every((outcome) => outcome.error instanceof FrodoError)
    ).toBe(true);
  });

  it('pushes what a pull gave, with the overrides filled by the state', async () => {
    const s = state();
    s.setEnv('CSP_ENFORCED', 'true');
    answerWithPair(answered());
    const { fileSet } = await pullCspConfig({
      overrides: { enforced: { active: { $bool: '${CSP_ENFORCED}' } } },
      state: s,
    });
    const requests = answer({ data: {} });

    await pushCspConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: s,
    });

    expect(bodies(requests)[0].active).toEqual({ $bool: 'true' });
    expect(bodies(requests)[0].directives).toEqual(
      answered().enforced.directives
    );
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  // the policies of the tenant go through the pull, the file and the push: what the tenant is sent is what it had, whether or
  // not a complete `${NAME}` is in the text, in the line or anywhere in the file
  it.each(ROUND_TRIP_TEXTS)(
    'sends the text back as it was: $name',
    async ({ text, state: values }) => {
      const s = state();
      for (const [name, value] of Object.entries(values ?? {})) {
        s.setEnv(name, value);
      }
      const pair = {
        enforced: { active: true, directives: { 'report-uri': text } },
        'report-only': { active: false, directives: { 'default-src': [text] } },
      } as unknown as Pair;
      answerWithPair(JSON.parse(JSON.stringify(pair)));
      const { fileSet } = await pullCspConfig({ state: s });
      const requests = answer({ data: {} });

      const outcomes = await pushCspConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: s,
      });

      expect(outcomes).toEqual([{ id: 'enforced' }, { id: 'report-only' }]);
      // the update of a policy does not fill a `${NAME}` that the state holds once more, so the text is the text it was
      const expected = text;
      const sent = seen(requests).map(({ data }) => JSON.parse(String(data)));
      expect(sent[0].directives['report-uri']).toBe(expected);
      expect(sent[1].directives['default-src']).toEqual([expected]);
    }
  );
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = (host = HOST) => {
    const library = FrodoLib({ host, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: SCOPE,
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance and the overrides it is given: two GETs, the golden file set, no findings', async () => {
    const requests = answerWithPair(answered());

    const result = await instance().cloud.env.pullCspConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(linesOf(requests)).toEqual([
      `GET ${ENFORCED_URL}`,
      `GET ${REPORT_ONLY_URL}`,
    ]);
    answerWithPair(answered());
    const withOverrides = await instance().cloud.env.pullCspConfig({
      enforced: { active: true },
    });
    // the enforced policy that the tenant answered is not active, and the override makes it so
    expect(
      JSON.parse(withOverrides.fileSet.files[0].content).enforced.active
    ).toBe(true);
    expect(JSON.parse(result.fileSet.files[0].content).enforced.active).toBe(
      false
    );
  });

  it('pushes with the state of the instance and the name of the policy it is given', async () => {
    const requests = answer({ data: {} });

    const both = await instance().cloud.env.pushCspConfig(
      readerOf({ [PATH]: goldenText() })
    );
    const one = await instance().cloud.env.pushCspConfig(
      readerOf({ [PATH]: goldenText() }),
      'report-only'
    );

    expect(both.map((outcome) => outcome.id)).toEqual([
      'enforced',
      'report-only',
    ]);
    expect(one.map((outcome) => outcome.id)).toEqual(['report-only']);
    expect(linesOf(requests)).toEqual([
      `PUT ${ENFORCED_URL}`,
      `PUT ${REPORT_ONLY_URL}`,
      `PUT ${REPORT_ONLY_URL}`,
    ]);
  });

  it('keeps the state of each instance: two instances with two hosts send to their own', async () => {
    const requests = answerWithPair(answered());
    const first = instance();
    const second = instance('https://openam-zion.example.com/am');

    await first.cloud.env.pullCspConfig();
    await second.cloud.env.pullCspConfig();

    expect(linesOf(requests)).toEqual([
      `GET ${ENFORCED_URL}`,
      `GET ${REPORT_ONLY_URL}`,
      `GET ${ENFORCED_URL.replace('openam-matrix', 'openam-zion')}`,
      `GET ${REPORT_ONLY_URL.replace('openam-matrix', 'openam-zion')}`,
    ]);
  });

  it('has the signatures that say what the methods take: the overrides, and the reader and the name of a policy, and no result callback', () => {
    expect(helpOf('pullCspConfig')?.signature).toBe(
      'pullCspConfig(overrides?: Record<string, unknown>): Promise<PullResult>'
    );
    // the help keeps the signature as it is written in the source, which breaks a long one into lines
    expect(
      helpOf('pushCspConfig')
        ?.signature.replace(/\(\s+/, '(')
        .replace(/\s+\)/, ')')
    ).toBe(
      "pushCspConfig(reader: FileSetReader, policy?: 'enforced' | 'report-only'): Promise<PushOutcome[]>"
    );
    expect(helpOf('pushCspConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'policy',
    ]);
    expect(helpOf('pushCspConfig')?.signature).not.toContain('resultCallback');
  });

  it('has each of the two methods once on the facade and once in the generated help', () => {
    const names = Object.keys(instance().cloud.env).filter((name) =>
      /^(pull|push)CspConfig$/.test(name)
    );

    expect(names.sort()).toEqual(['pullCspConfig', 'pushCspConfig']);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)CspConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
  });

  it('has no word of the command line in its help: no option, no command', () => {
    for (const name of ['pullCspConfig', 'pushCspConfig']) {
      const doc = JSON.stringify(helpOf(name));

      expect(doc).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each(['cloud.env.pullCspConfig', 'cloud.env.pushCspConfig'])(
    'is left out of MCP for now: %s has an entry that excludes it',
    (id) => {
      expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
    }
  );
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(cspConfigType.pull).toBe(pullCspConfig);
    expect(cspConfigType.push).toBe(pushCspConfig);
  });

  it('says what the type is: Cloud only, the places in the lists of the full pull and push, and no volume', () => {
    expect(cspConfigType).toEqual({
      key: 'csp',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 70,
      importOrder: 80,
      pull: pullCspConfig,
      push: pushCspConfig,
      secrets: 'pending',
    });
    expect(Object.keys(cspConfigType)).not.toContain('volume');
  });
});

describe('the module stays as the pattern says', () => {
  const block = (): string => {
    const text = sourceText('ops/cloud/EnvContentSecurityPolicyOps.ts');
    const start = text.indexOf(
      '// ── The content security policies as a file set '
    );
    return text.slice(start);
  };

  it('has a block for the file set that takes no result callback, prints nothing and reads no file', () => {
    expect(block().length).toBeGreaterThan(1000);
    expect(block()).not.toMatch(
      /resultCallback|leftOutCallback|printMessage|verboseMessage|console\.|from 'fs'|from 'node:/
    );
  });
});
