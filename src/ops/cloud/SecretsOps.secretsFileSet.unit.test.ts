/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/SecretsOps.secretsFileSet
 *
 * What is true of the ESV secrets as a file set, and of nothing else: the pure split and merge.
 *
 * - The split gives one file for each secret, `esvs/secrets/<name>.json`, with `_id`, `description`, `encoding` and
 *   `useInPlaceholders` as the tenant has them, and either `versions` (each with `version`, `status` and `valueBase64`) or, when
 *   only the active version is taken, `valueBase64`. Every `valueBase64` is a placeholder (`${ESV_<ID>_<n>}`, `${ESV_<ID>}`): a
 *   file never holds a value. The versions that are destroyed are left out; the others are numbered from the oldest (`1`) to the
 *   newest, and the version that the tenant has active comes last.
 *   The golden folder is what a split must give for four sample secrets, byte for byte; its files were made by a script that does
 *   not use the code under test.
 * - What the tenant answers is read as the data of its own members only. What cannot be written is a finding and never a file.
 * - The merge reads the `.json` files of the folder, fills their placeholders, and gives each secret with its versions in the
 *   order of their numbers. A file that cannot be used is a result of its own, and no message holds a value of it.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { frodo } from '../../lib/FrodoLib';
import {
  importSpecifiersOf,
  NODE_IO_MODULES,
} from '../../test/exportFileFormat/importsOf';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  countingReader,
  everythingOf,
  facadePaths,
  filesBelow,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import { createMemoryFileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import { type ObjectSelector, type PullFinding } from '../OpsTypes';
import { mergeSecretsConfig, splitSecretsConfig } from './SecretsOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/secrets', import.meta.url)
);
const FOLDER = 'esvs/secrets';

/** A value that no file, no finding and no error may hold, and its base64. */
const CLEAR = 'sample-clear-value';
const CLEAR_B64 = Buffer.from(CLEAR).toString('base64');

type Entry = Record<string, unknown>;

/** The answer of the list of the secrets, as the tenant gives it. */
const page = (result: unknown, more: Entry = {}): Entry => ({
  result,
  resultCount: Array.isArray(result) ? result.length : 0,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
  ...more,
});

/** One secret as an entry of the list. */
const secret = (id: unknown, more: Entry = {}): Entry => ({
  _id: id,
  description: 'a sample description',
  encoding: 'generic',
  useInPlaceholders: true,
  activeVersion: '1',
  loadedVersion: '1',
  loaded: true,
  lastChangeDate: '2026-01-02T03:04:05.123456Z',
  lastChangedBy: 'sample-service-account',
  ...more,
});

/** One version as an entry of the answer for the versions of a secret. */
const version = (
  number: unknown,
  status: unknown = 'ENABLED',
  more: Entry = {}
): Entry => ({
  version: number,
  status,
  createDate: '2026-01-02T03:04:05.123456Z',
  loaded: false,
  ...more,
});

/** Split secrets, each of which has one version unless `versions` says other. */
const split = (
  secrets: unknown[],
  versions: Record<string, unknown> = {},
  more: { activeOnly?: boolean; select?: ObjectSelector } = {}
) =>
  splitSecretsConfig({
    secrets: page(secrets),
    versions: new Map(
      secrets.flatMap((entry) => {
        const id = (entry as Entry | null)?.['_id'];
        return typeof id === 'string'
          ? [[id, Object.hasOwn(versions, id) ? versions[id] : [version('1')]]]
          : [];
      })
    ),
    ...more,
  });

const goldenEntities = (): {
  secrets: Entry & { result: Entry[] };
  versions: Record<string, Entry[]>;
} => JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

/** What the golden folder was made from. */
const goldenInput = () => {
  const { secrets, versions } = goldenEntities();
  return { secrets, versions: new Map(Object.entries(versions)) };
};

const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

const kindsOf = (findings: PullFinding[]): [string, string | undefined][] =>
  findings.map(({ kind, id }) => [kind, id]);

const contentOf = (
  fileSet: { files: { path: string; content: string }[] },
  id: string
): Entry =>
  JSON.parse(
    fileSet.files.find((file) => file.path === `${FOLDER}/${id}.json`)
      ?.content as string
  );

/** A list or an object that is a revoked `Proxy`: every read of it throws. */
const revoked = <T>(target: object): T => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy as T;
};

/** Set a member of `Object.prototype` for the length of a test, and take it off again. */
async function withPollutedPrototype(
  members: Entry,
  work: () => unknown | Promise<unknown>
): Promise<void> {
  for (const [name, value] of Object.entries(members)) {
    Object.defineProperty(Object.prototype, name, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  try {
    await work();
  } finally {
    for (const name of Object.keys(members)) {
      delete (Object.prototype as Entry)[name];
    }
  }
}

describe('splitSecretsConfig', () => {
  describe('the file set', () => {
    it('gives the golden file set, byte for byte: one file for each secret, placeholders in the place of the values, and the folder `esvs/secrets` owned', () => {
      const result = splitSecretsConfig(goldenInput());

      expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
      expect(result.findings).toEqual([]);
    });

    it('takes `_id`, `description`, `encoding` and `useInPlaceholders` of a secret, and `status` of a version, and drops every other member', () => {
      const { fileSet } = split(
        [
          secret('esv-zion-more', {
            _rev: '7',
            activeValue: CLEAR,
            value: CLEAR,
            valueBase64: CLEAR_B64,
            versions: [{ valueBase64: CLEAR_B64 }],
            secret: CLEAR,
          }),
        ],
        {
          'esv-zion-more': [
            version('1', 'ENABLED', { value: CLEAR, valueBase64: CLEAR_B64 }),
          ],
        }
      );

      expect(contentOf(fileSet, 'esv-zion-more')).toEqual({
        _id: 'esv-zion-more',
        description: 'a sample description',
        encoding: 'generic',
        useInPlaceholders: true,
        versions: [
          {
            status: 'ENABLED',
            valueBase64: '${ESV_ZION_MORE_1}',
            version: '1',
          },
        ],
      });
    });

    it('never holds a value: no file and no finding has a value of an entry or of a version, clear or in base64', () => {
      const input = goldenInput();
      const results = [
        splitSecretsConfig(input),
        splitSecretsConfig({ ...input, activeOnly: true }),
        split(
          [
            secret('esv-a', { description: { nested: CLEAR } }),
            secret('esv-b', { activeValue: CLEAR, value: CLEAR }),
            secret('esv-c'),
            secret('esv-d'),
          ],
          {
            'esv-b': [version('1', { nested: CLEAR })],
            'esv-c': [version(CLEAR)],
            'esv-d': CLEAR,
          }
        ),
      ];

      const everything = JSON.stringify(results);
      for (const spelling of [
        CLEAR,
        CLEAR_B64,
        // what the golden entities hold
        'sample-clear-value-encoded',
        'c2FtcGxlLWNsZWFyLXZhbHVlLWVuY29kZWQ=',
        'sample-clear-value-four',
      ]) {
        expect(everything).not.toContain(spelling);
      }
    });

    it('gives `valueBase64` and no versions when only the active version is taken, and needs no answer for the versions', () => {
      const { secrets } = goldenEntities();

      const { fileSet, findings } = splitSecretsConfig({
        secrets,
        activeOnly: true,
      });

      expect(findings).toEqual([]);
      expect(fileSet.ownedFolders).toEqual([FOLDER]);
      expect(contentOf(fileSet, 'esv-zion-hmac-key')).toEqual({
        _id: 'esv-zion-hmac-key',
        description: '',
        encoding: 'base64hmac',
        useInPlaceholders: true,
        valueBase64: '${ESV_ZION_HMAC_KEY}',
      });
      expect(contentOf(fileSet, 'esv-zion-no-description')).toEqual({
        _id: 'esv-zion-no-description',
        encoding: 'generic',
        useInPlaceholders: true,
        valueBase64: '${ESV_ZION_NO_DESCRIPTION}',
      });
    });

    it('leaves out a description, an encoding and `useInPlaceholders` that the entry does not have', () => {
      const { fileSet, findings } = split([
        { _id: 'esv-a', activeVersion: '1' },
        {
          _id: 'esv-b',
          activeVersion: '1',
          description: null,
          encoding: null,
          useInPlaceholders: null,
        },
      ]);

      expect(findings).toEqual([]);
      for (const id of ['esv-a', 'esv-b']) {
        expect(Object.keys(contentOf(fileSet, id)).sort()).toEqual([
          '_id',
          'versions',
        ]);
      }
    });

    it('escapes every `${` of a description and of a status, so that a push reads them as text', () => {
      const { fileSet } = split(
        [secret('esv-a', { description: 'a ${NAME} and a lone ${' })],
        { 'esv-a': [version('1', '${OTHER}')] }
      );

      const { content } = fileSet.files[0];
      expect(content).toContain(
        '"description": "a \\\\${NAME} and a lone \\\\${"'
      );
      expect(content).toContain('"status": "\\\\${OTHER}"');
      // the one placeholder that is not escaped is the one of the value
      expect(content.match(/(?<!\\)\$\{/g)).toHaveLength(1);
    });

    it('owns the folder when there is no secret, and gives the same set for the same answer in any order', () => {
      expect(splitSecretsConfig({ secrets: page([]) })).toEqual({
        fileSet: { files: [], ownedFolders: [FOLDER] },
        findings: [],
      });
      const ids = ['esv-b', 'esv-a-2', 'esv-a'];
      const forwards = split(ids.map((id) => secret(id)));
      const backwards = split([...ids].reverse().map((id) => secret(id)));
      expect(backwards).toEqual(forwards);
      expect(pathsOf(forwards.fileSet)).toEqual(
        ['esv-a-2', 'esv-a', 'esv-b'].map((id) => `${FOLDER}/${id}.json`)
      );
    });

    it('does not change what it is given', () => {
      const input = goldenInput();
      const before = JSON.stringify([input.secrets, [...input.versions]]);

      splitSecretsConfig(input);

      expect(JSON.stringify([input.secrets, [...input.versions]])).toBe(before);
    });
  });

  describe('the numbers of the versions', () => {
    // the status says which version of the tenant a file number stands for
    const versionsOf = (numbers: string[], destroyed: string[] = []) =>
      numbers.map((number) =>
        version(
          number,
          destroyed.includes(number) ? 'DESTROYED' : `tenant-${number}`
        )
      );

    it.each<[string, string[], string | undefined, string[], string[]]>([
      [
        'newest first, the active version the newest',
        ['4', '3', '2', '1'],
        '4',
        ['1', '2', '3', '4'],
        [],
      ],
      ['oldest first', ['1', '2', '3'], '3', ['1', '2', '3'], []],
      [
        'the active version not the newest',
        ['3', '2', '1'],
        '2',
        ['1', '3', '2'],
        [],
      ],
      [
        'the active version the oldest',
        ['3', '2', '1'],
        '1',
        ['2', '3', '1'],
        [],
      ],
      [
        'numbers of two digits, which are compared as numbers',
        ['10', '9', '2', '1'],
        '2',
        ['1', '9', '10', '2'],
        [],
      ],
      [
        'destroyed versions, which leave no gap in the numbers',
        ['4', '3', '2', '1'],
        '4',
        ['1', '4'],
        ['3', '2'],
      ],
    ])(
      'numbers the versions from the oldest to the newest, the active one last: %s',
      (_, numbers, activeVersion, expected, destroyed) => {
        const { fileSet, findings } = split(
          [secret('esv-a', { activeVersion })],
          { 'esv-a': versionsOf(numbers, destroyed) }
        );

        expect(findings).toEqual([]);
        expect(contentOf(fileSet, 'esv-a').versions).toEqual(
          expected.map((number, index) => ({
            status: `tenant-${number}`,
            valueBase64: `\${ESV_A_${index + 1}}`,
            version: String(index + 1),
          }))
        );
      }
    );
  });

  describe('a secret whose tenant names no active version among the versions that are not destroyed', () => {
    const notice = {
      kind: 'notice',
      id: 'esv-a',
      message:
        'the tenant names no active version among the versions that are not destroyed, so the newest version that is not disabled is numbered last',
    };
    // [tenant number, status], newest first as the tenant answers; the file is read back by the statuses
    it.each<[string, string | undefined, [string, string][], string[]]>([
      [
        'there is none, and the newest is enabled',
        undefined,
        [
          ['3', 'ENABLED'],
          ['2', 'DISABLED'],
          ['1', 'ENABLED'],
        ],
        ['1', '2', '3'],
      ],
      [
        'there is none, and the newest is disabled',
        undefined,
        [
          ['3', 'DISABLED'],
          ['2', 'ENABLED'],
          ['1', 'ENABLED'],
        ],
        ['1', '3', '2'],
      ],
      [
        'it is none of the versions, and the two newest are disabled',
        '9',
        [
          ['3', 'DISABLED'],
          ['2', 'DISABLED'],
          ['1', 'ENABLED'],
        ],
        ['2', '3', '1'],
      ],
      [
        'it is destroyed, and the newest is disabled',
        '4',
        [
          ['4', 'DESTROYED'],
          ['3', 'DISABLED'],
          ['2', 'ENABLED'],
          ['1', 'DISABLED'],
        ],
        ['1', '3', '2'],
      ],
    ])(
      'numbers the newest version that is not disabled last, and says so, when %s',
      (_, activeVersion, tenant, expected) => {
        const { fileSet, findings } = split(
          [secret('esv-a', { activeVersion })],
          {
            'esv-a': tenant.map(([number, status]) =>
              version(number, status, {})
            ),
          }
        );

        const statusOf = new Map(tenant);
        expect(contentOf(fileSet, 'esv-a').versions).toEqual(
          expected.map((number, index) => ({
            status: statusOf.get(number),
            valueBase64: `\${ESV_A_${index + 1}}`,
            version: String(index + 1),
          }))
        );
        expect(findings).toEqual([notice]);
        // a notice says nothing is missing: the folder is owned
        expect(fileSet.ownedFolders).toEqual([FOLDER]);
      }
    );

    it('is a finding and no file when every version that is not destroyed is disabled', () => {
      const { fileSet, findings } = split(
        [secret('esv-a', { activeVersion: undefined }), secret('esv-b')],
        { 'esv-a': [version('2', 'DISABLED'), version('1', 'DISABLED')] }
      );

      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/esv-b.json`]);
      expect(fileSet.ownedFolders).toEqual([]);
      expect(findings).toEqual([
        {
          kind: 'refused',
          id: 'esv-a',
          message:
            'the tenant names no active version, and every version that is not destroyed is disabled',
        },
      ]);
    });

    it('keeps the version that the tenant has active last when it is disabled, with no finding', () => {
      const { fileSet, findings } = split(
        [secret('esv-a', { activeVersion: '2' })],
        { 'esv-a': [version('2', 'DISABLED'), version('1', 'ENABLED')] }
      );

      expect(findings).toEqual([]);
      expect(contentOf(fileSet, 'esv-a').versions).toEqual([
        { status: 'ENABLED', valueBase64: '${ESV_A_1}', version: '1' },
        { status: 'DISABLED', valueBase64: '${ESV_A_2}', version: '2' },
      ]);
    });
  });

  describe('a secret with no version to write', () => {
    it.each([
      ['every version is destroyed', [version('1', 'DESTROYED')]],
      ['the list is empty', []],
    ])(
      'is a finding and no file when %s, and the folder is not owned',
      (_, versions) => {
        const { fileSet, findings } = split(
          [secret('esv-a'), secret('esv-b')],
          { 'esv-a': versions }
        );

        expect(pathsOf(fileSet)).toEqual([`${FOLDER}/esv-b.json`]);
        expect(fileSet.ownedFolders).toEqual([]);
        expect(findings).toEqual([
          {
            kind: 'refused',
            id: 'esv-a',
            message: 'it has no version that is not destroyed',
          },
        ]);
      }
    );
  });

  describe('the answer of the versions of a secret', () => {
    const hole = (): unknown[] => {
      const list: unknown[] = [];
      list[1] = version('2');
      return list;
    };
    const badEntries: [string, () => unknown][] = [
      ['a list that is null', () => null],
      ['an object', () => ({ 0: version('1'), length: 1 })],
      ['a text', () => '1'],
      ['a revoked Proxy', () => revoked([])],
      ['a list with a hole', hole],
      ['an entry that is null', () => [null]],
      ['an entry that is a list', () => [[version('1')]]],
      ['an entry without a number', () => [{ status: 'ENABLED' }]],
      ['a number that is not digits', () => [version('1a')]],
      ['a number that is negative', () => [version(-1)]],
      ['a number that is not safe', () => [version('99999999999999999999')]],
      ['a status that is no text', () => [version('1', 7)]],
      ['an entry that is a revoked Proxy', () => [revoked(version('1'))]],
      [
        'a number that is a getter that throws',
        () => [
          Object.defineProperty({ status: 'ENABLED' }, 'version', {
            enumerable: true,
            get() {
              throw new Error('canary: the number of a version');
            },
          }),
        ],
      ],
    ];

    it.each(badEntries)(
      'is one finding for that secret alone, and no file for it, when it is %s',
      (_, make) => {
        const { fileSet, findings } = split(
          [secret('esv-a'), secret('esv-b')],
          { 'esv-b': make() }
        );

        expect(pathsOf(fileSet)).toEqual([`${FOLDER}/esv-a.json`]);
        expect(fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(findings)).toEqual([['unreadable', 'esv-b']]);
        expect(JSON.stringify(findings)).not.toContain('canary');
      }
    );

    it('is a finding for a secret for which there is none', () => {
      const { fileSet, findings } = splitSecretsConfig({
        secrets: page([secret('esv-a'), secret('esv-b')]),
        versions: new Map([['esv-a', [version('1')]]]),
      });

      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/esv-a.json`]);
      expect(findings).toEqual([
        {
          kind: 'unreadable',
          id: 'esv-b',
          message: 'its versions could not be read',
        },
      ]);
    });

    it('is a finding for each secret when no answer at all is given', () => {
      const { fileSet, findings } = splitSecretsConfig({
        secrets: page([secret('esv-a'), secret('esv-b')]),
      });

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(kindsOf(findings)).toEqual([
        ['unreadable', 'esv-a'],
        ['unreadable', 'esv-b'],
      ]);
    });

    it('is a finding when two versions have one number', () => {
      const { fileSet, findings } = split([secret('esv-a')], {
        'esv-a': [version('1'), version('1', 'DISABLED')],
      });

      expect(fileSet.files).toEqual([]);
      expect(findings).toEqual([
        {
          kind: 'refused',
          id: 'esv-a',
          message: 'two of its versions have the same number',
        },
      ]);
    });
  });

  describe('the answer of the list', () => {
    it.each<[string, () => unknown]>([
      ['null', () => null],
      ['a text', () => 'esv-a'],
      ['a number', () => 7],
      ['nothing', () => undefined],
      ['a list, which is no page', () => [secret('esv-a')]],
      ['an object without a result', () => ({})],
      ['a result that is an object', () => ({ result: { length: 0 } })],
      ['a result that is a text', () => ({ result: 'esv-a' })],
      ['a revoked Proxy', () => revoked({ result: [] })],
      ['a result that is a revoked Proxy', () => ({ result: revoked([]) })],
    ])('is an error and never an empty set when it is %s', (_, make) => {
      expect(() => splitSecretsConfig({ secrets: make() })).toThrow(FrodoError);
    });

    it('takes no list from `Object.prototype`', async () => {
      await withPollutedPrototype({ result: [secret('esv-polluted')] }, () => {
        expect(() => splitSecretsConfig({ secrets: {} })).toThrow(FrodoError);
      });
    });

    it.each([
      { remainingPagedResults: 1 },
      { pagedResultsCookie: 'sample-cookie' },
    ])(
      'owns no folder and gives one `unreadable` finding first when the answer says %j',
      (more) => {
        const result = splitSecretsConfig({
          secrets: page([secret('esv-a'), secret('esv-b/c')], more),
          versions: new Map([['esv-a', [version('1')]]]),
        });

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-a.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(result.findings)).toEqual([
          ['unreadable', undefined],
          ['refused', 'esv-b/c'],
        ]);
      }
    );

    it('counts the places of the list that hold no entry, and does not walk a list that claims a billion of them', () => {
      const sparse: unknown[] = [secret('esv-a')];
      sparse[3] = secret('esv-b');
      const huge: unknown[] = [secret('esv-a')];
      huge.length = 2 ** 32 - 1;
      const versions = new Map([
        ['esv-a', [version('1')]],
        ['esv-b', [version('1')]],
      ]);

      const some = splitSecretsConfig({ secrets: page(sparse), versions });
      const many = splitSecretsConfig({ secrets: page(huge), versions });

      expect(pathsOf(some.fileSet)).toHaveLength(2);
      expect(some.fileSet.ownedFolders).toEqual([]);
      expect(some.findings).toEqual([
        {
          kind: 'unreadable',
          message: '2 places of the list hold no entry that can be read',
        },
      ]);
      expect(many.findings).toEqual([
        {
          kind: 'unreadable',
          message: `${2 ** 32 - 2} places of the list hold no entry that can be read`,
        },
      ]);
    });

    it.each<[string, () => unknown]>([
      ['null', () => null],
      ['a list', () => [secret('esv-x')]],
      ['a number', () => 5],
      ['a text', () => 'esv-x'],
      ['a revoked Proxy', () => revoked(secret('esv-x'))],
      [
        'an object whose members cannot be read',
        () =>
          new Proxy(secret('esv-x'), {
            getOwnPropertyDescriptor() {
              throw new Error('canary: the member of the entry');
            },
          }),
      ],
      [
        'an object whose id is a getter that throws',
        () =>
          Object.defineProperty({}, '_id', {
            enumerable: true,
            get() {
              throw new Error('canary: the id of the entry');
            },
          }),
      ],
      [
        'an object whose id does not show',
        () => Object.defineProperty({}, '_id', { value: 'esv-hidden' }),
      ],
      ['an object with no id', () => ({ description: 'x' })],
      ['an object whose id is a number', () => secret(5)],
      ['an object whose id is empty', () => secret('')],
    ])(
      'gives one `unreadable` finding, no file and no owned folder for an entry that is %s, and the others are written',
      (_, make) => {
        const result = splitSecretsConfig({
          secrets: page([secret('esv-a'), make(), secret('esv-b')]),
          versions: new Map([
            ['esv-a', [version('1')]],
            ['esv-b', [version('1')]],
          ]),
        });

        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/esv-a.json`,
          `${FOLDER}/esv-b.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(result.findings)).toEqual([['unreadable', undefined]]);
        expect(JSON.stringify(result)).not.toContain('canary');
        expect(JSON.stringify(result)).not.toContain('esv-hidden');
      }
    );

    it('takes nothing from `Object.prototype`: no id, no member, no version, and not the choice of the active versions only', async () => {
      await withPollutedPrototype(
        {
          _id: 'esv-polluted',
          description: 'polluted',
          encoding: 'polluted',
          useInPlaceholders: false,
          activeVersion: '1',
          version: '1',
          status: 'polluted',
          activeOnly: true,
          prune: true,
          versions: [version('1')],
          valueBase64: 'polluted',
        },
        () => {
          const result = splitSecretsConfig({
            secrets: page([{}, { _id: 'esv-own' }]),
            versions: new Map([
              [
                'esv-own',
                [
                  { version: '2', status: 'ENABLED' },
                  { version: '1', status: 'ENABLED' },
                ],
              ],
            ]),
          });

          expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-own.json`]);
          // the entry names no active version of its own, so the newest comes last and the split says so
          expect(kindsOf(result.findings)).toEqual([
            ['unreadable', undefined],
            ['notice', 'esv-own'],
          ]);
          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'esv-own',
            versions: [
              {
                status: 'ENABLED',
                valueBase64: '${ESV_OWN_1}',
                version: '1',
              },
              {
                status: 'ENABLED',
                valueBase64: '${ESV_OWN_2}',
                version: '2',
              },
            ],
          });
          expect(JSON.stringify(result)).not.toContain('polluted');
        }
      );
    });

    it('takes a version that has no own number or status for one that cannot be read, whatever `Object.prototype` holds', async () => {
      await withPollutedPrototype({ version: '1', status: 'ENABLED' }, () => {
        const { fileSet, findings } = split([secret('esv-a')], {
          'esv-a': [{}],
        });

        expect(fileSet.files).toEqual([]);
        expect(kindsOf(findings)).toEqual([['unreadable', 'esv-a']]);
      });
    });
  });

  describe('an id that is not one name, or whose placeholder is not one', () => {
    it.each([
      ['a slash', 'esv-a/b'],
      ['a path that leaves the folder', '../esv-a'],
      ['a dot dot', '..'],
      ['a dot', '.'],
      ['a backslash', 'esv-a\\b'],
      ['a question mark', 'esv-a?b'],
      ['a percent sign', 'esv-a%2Fb'],
      ['a placeholder opener', 'esv-${ESV_X}'],
      ['a control character', 'esv-a\u0001b'],
      ['a line end', 'esv-a\nb'],
      ['a blank at the end', 'esv-a '],
      ['a dot inside', 'esv.x'],
      ['a colon', 'base64:x'],
      ['a blank', 'esv x'],
      ['a letter that is not ASCII', 'esv-é'],
      ['a change of the direction of the text', 'esv-a\u202eb'],
    ])(
      'is refused for %s: no file, no owned folder, no message with the id, and the others are written',
      (_, id) => {
        const result = split([secret('esv-ok'), secret(id)]);

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-ok.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(result.findings)).toEqual([['refused', id]]);
        if (id.length > 2) {
          expect(result.findings[0].message).not.toContain(id);
        }
      }
    );

    it('refuses an id that is not one name with the message of the engine, not with one about its placeholder', () => {
      const { findings } = split([secret('../esv-a')]);

      expect(findings).toEqual([
        {
          kind: 'refused',
          id: '../esv-a',
          message: expect.stringMatching(
            /^its id is not an id of this type: it is not one name \(/
          ),
        },
      ]);
    });

    it('refuses the id that sorts later of two ids whose placeholder is one, in any order of the answer', () => {
      const ids = ['esv-a', 'esv-A', 'esv-b-c', 'esv-b_c'];
      const forwards = split(ids.map((id) => secret(id)));
      const backwards = split([...ids].reverse().map((id) => secret(id)));

      expect(pathsOf(forwards.fileSet)).toEqual([
        `${FOLDER}/esv-A.json`,
        `${FOLDER}/esv-b-c.json`,
      ]);
      expect(forwards.fileSet.ownedFolders).toEqual([]);
      expect(forwards.findings).toEqual([
        {
          kind: 'collision',
          id: 'esv-a',
          firstId: 'esv-A',
          message: 'its placeholder is the placeholder of another secret',
        },
        {
          kind: 'collision',
          id: 'esv-b_c',
          firstId: 'esv-b-c',
          message: 'its placeholder is the placeholder of another secret',
        },
      ]);
      expect(backwards).toEqual(forwards);
    });

    it('takes an id that the answer holds twice for one secret held twice, and writes the first', () => {
      const { fileSet, findings } = split([
        secret('esv-a', { description: 'the first' }),
        secret('esv-a', { description: 'the second' }),
      ]);

      expect(fileSet.files).toHaveLength(1);
      expect(fileSet.files[0].content).toContain('the first');
      expect(fileSet.ownedFolders).toEqual([]);
      expect(kindsOf(findings)).toEqual([['collision', 'esv-a']]);
    });

    it('shortens the name of the file of a long id and ends it with a checksum of the whole id, and keeps the id', () => {
      const long = `esv-${'a'.repeat(296)}`;
      const other = `esv-${'a'.repeat(295)}b`;

      const { fileSet, findings } = split([secret(long), secret(other)]);

      expect(findings).toEqual([]);
      expect(fileSet.files).toHaveLength(2);
      for (const { path } of fileSet.files) {
        expect(path).toMatch(/^esvs\/secrets\/esv-a+~[0-9a-f]+\.json$/);
      }
      expect(
        fileSet.files.map(({ content }) => JSON.parse(content)._id).sort()
      ).toEqual([other, long].sort());
      expect(new Set(pathsOf(fileSet)).size).toBe(2);
    });

    it('takes `__proto__`, `constructor` and `toString` for names like any other', () => {
      const before = Object.getOwnPropertyNames(Object.prototype);
      const ids = ['__proto__', 'constructor', 'toString'];

      const { fileSet, findings } = split(ids.map((id) => secret(id)));

      expect(findings).toEqual([]);
      expect(pathsOf(fileSet)).toEqual(ids.map((id) => `${FOLDER}/${id}.json`));
      expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
    });
  });

  describe('a member that is not of its type', () => {
    it.each([
      ['description', 5, 'its description is not a text'],
      ['encoding', {}, 'its encoding is not a text'],
      [
        'useInPlaceholders',
        'true',
        'its useInPlaceholders is not true or false',
      ],
    ])(
      'refuses a secret whose %s is %j: no file for it, and the others are written',
      (member, value, message) => {
        const result = split([
          secret('esv-a'),
          secret('esv-b', { [member]: value }),
        ]);

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-a.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([
          { kind: 'refused', id: 'esv-b', message },
        ]);
      }
    );

    it('refuses a secret whose description is a getter, and gives no text of what it throws', () => {
      const result = split([
        Object.defineProperty({ _id: 'esv-a' }, 'description', {
          enumerable: true,
          get() {
            throw new Error('canary: the description');
          },
        }),
      ]);

      expect(result.fileSet.files).toEqual([]);
      expect(kindsOf(result.findings)).toEqual([['refused', 'esv-a']]);
      expect(JSON.stringify(result)).not.toContain('canary');
    });
  });

  describe('a selection', () => {
    it('gives the file of the selected secret only, owns no folder, and needs the versions of that secret only', () => {
      const { fileSet, findings } = splitSecretsConfig({
        secrets: page([secret('esv-a'), secret('esv-b'), secret('esv-c')]),
        versions: new Map([['esv-b', [version('1')]]]),
        select: { id: 'esv-b' },
      });

      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/esv-b.json`]);
      expect(fileSet.ownedFolders).toEqual([]);
      expect(findings).toEqual([]);
    });

    it('keeps only the findings about the selected secret, and the collisions with it', () => {
      const entries = [secret('esv-A'), secret('esv-a'), secret('esv-z/y')];
      const versions = new Map([['esv-A', [version('1')]]]);

      const lower = splitSecretsConfig({
        secrets: page(entries),
        versions,
        select: { id: 'esv-a' },
      });
      const upper = splitSecretsConfig({
        secrets: page(entries),
        versions,
        select: { id: 'esv-A' },
      });

      expect(lower.fileSet.files).toEqual([]);
      expect(kindsOf(lower.findings)).toEqual([['collision', 'esv-a']]);
      expect(pathsOf(upper.fileSet)).toEqual([`${FOLDER}/esv-A.json`]);
      expect(kindsOf(upper.findings)).toEqual([['collision', 'esv-a']]);
    });

    it('says so when the list holds no secret with the id', () => {
      const { fileSet, findings } = split(
        [secret('esv-a')],
        {},
        {
          select: { id: 'esv-nowhere' },
        }
      );

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(findings).toEqual([
        {
          kind: 'unreadable',
          id: 'esv-nowhere',
          message: 'the list holds no secret with this id',
        },
      ]);
    });

    it.each<[string, unknown]>([
      ['a name', { name: 'esv-a' }],
      ['a list', ['esv-a']],
      ['two members', { id: 'esv-a', name: 'x' }],
      ['an empty id', { id: '' }],
      ['a revoked Proxy', revoked({ id: 'esv-a' })],
    ])(
      'that is refused (%s) is the whole answer: one finding and no file',
      (_, select) => {
        const result = splitSecretsConfig({
          secrets: page([secret('esv-a')]),
          select: select as ObjectSelector,
        });

        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
        expect(kindsOf(result.findings)).toEqual([['refused', undefined]]);
      }
    );
  });

  it('puts the findings that name no id first and the others in the order of their ids', () => {
    const { findings } = split(
      [
        secret('esv-z', { description: 1 }),
        secret('esv-b/c'),
        null as unknown as Entry,
        secret('esv-a'),
      ],
      { 'esv-a': [] }
    );

    expect(kindsOf(findings)).toEqual([
      ['unreadable', undefined],
      ['refused', 'esv-a'],
      ['refused', 'esv-b/c'],
      ['refused', 'esv-z'],
    ]);
  });
});

describe('mergeSecretsConfig', () => {
  const tenant = (): RoutedTenant => routedTenant({});

  const fileOf = (members: Entry): string =>
    `${JSON.stringify(members, null, 2)}\n`;

  /** The file of a secret with versions, as a pull writes it. */
  const file = (id: string, more: Entry = {}): string =>
    fileOf({
      _id: id,
      description: 'a sample description',
      encoding: 'generic',
      useInPlaceholders: true,
      versions: [
        {
          status: 'ENABLED',
          valueBase64: `\${${id.toUpperCase().replaceAll('-', '_')}_1}`,
          version: '1',
        },
      ],
      ...more,
    });

  it('reads the `.json` files of the folder in the order of their paths, fills the placeholders and gives the versions in the order of their numbers', async () => {
    const { state } = tenant();
    state.setEnv('ESV_A_1', 'first');
    state.setEnv('ESV_A_2', 'second');
    state.setEnv('ESV_A_10', 'tenth');
    state.setEnv('ESV_B_1', 'b value');
    const { reader, asked } = countingReader({
      [`${FOLDER}/b.json`]: file('esv-b'),
      [`${FOLDER}/a.json`]: file('esv-a', {
        versions: [
          { version: '10', valueBase64: '${ESV_A_10}', status: 'ENABLED' },
          { version: '2', valueBase64: '${ESV_A_2}', status: 'DISABLED' },
          { version: 1, valueBase64: '${ESV_A_1}' },
        ],
      }),
      [`${FOLDER}/c.JSON`]: file('esv-c'),
      [`${FOLDER}/notes.txt`]: 'not a secret',
      'other/d.json': file('esv-d'),
      [`${FOLDER}/sub/e.json`]: file('esv-e'),
    });

    const reads = await mergeSecretsConfig({ reader, state });

    expect(reads).toEqual([
      {
        id: 'esv-a',
        path: `${FOLDER}/a.json`,
        object: {
          _id: 'esv-a',
          description: 'a sample description',
          encoding: 'generic',
          useInPlaceholders: true,
          versions: [
            { version: '1', valueBase64: 'first' },
            { version: '2', valueBase64: 'second' },
            { version: '10', valueBase64: 'tenth' },
          ],
        },
      },
      {
        id: 'esv-b',
        path: `${FOLDER}/b.json`,
        object: {
          _id: 'esv-b',
          description: 'a sample description',
          encoding: 'generic',
          useInPlaceholders: true,
          versions: [{ version: '1', valueBase64: 'b value' }],
        },
      },
    ]);
    expect(asked.listed).toEqual([FOLDER]);
    expect(asked.read).toEqual([`${FOLDER}/a.json`, `${FOLDER}/b.json`]);
  });

  it('takes `valueBase64` in the place of `versions`, as the one version, and gives no member that a secret does not have', async () => {
    const { state } = tenant();
    state.setEnv('ESV_A', 'the active value');

    const reads = await mergeSecretsConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: fileOf({
          _id: 'esv-a',
          valueBase64: '${ESV_A}',
          versions: 'not even a list',
          activeValue: 'x',
          activeVersion: '7',
        }),
      }),
      state,
    });

    expect(reads[0].object).toEqual({
      _id: 'esv-a',
      versions: [{ version: '1', valueBase64: 'the active value' }],
    });
  });

  it('puts a value into the version byte for byte, and no value adds a member', async () => {
    const { state } = tenant();
    const value =
      'a "quote", a \\ backslash,\n a newline,\t{"_id":"esv-evil"}","x":"y ${NOT_A_NAME} $& $1 é€';
    state.setEnv('ESV_A', value);
    state.setEnv('ESV_B_1', value);

    const reads = await mergeSecretsConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: fileOf({ _id: 'esv-a', valueBase64: '${ESV_A}' }),
        [`${FOLDER}/b.json`]: fileOf({
          _id: 'esv-b',
          versions: [{ version: '1', valueBase64: '${ESV_B_1}' }],
        }),
      }),
      state,
    });

    for (const [read, id] of [
      [reads[0], 'esv-a'],
      [reads[1], 'esv-b'],
    ] as const) {
      expect(read.object).toEqual({
        _id: id,
        versions: [{ version: '1', valueBase64: value }],
      });
    }
  });

  it('fails only the file whose placeholder has no value, and reads the others', async () => {
    const { state } = tenant();
    state.setEnv('ESV_B_1', 'b value');

    const reads = await mergeSecretsConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a'),
        [`${FOLDER}/b.json`]: file('esv-b'),
      }),
      state,
    });

    expect(reads.map(({ id }) => id)).toEqual([`${FOLDER}/a.json`, 'esv-b']);
    expect(reads[0].error).toBeInstanceOf(FrodoError);
    expect(reads[0].object).toBeUndefined();
    expect(reads[1].error).toBeUndefined();
  });

  it('takes the id that the file holds and never the name of the file, selects by it, and refuses the later of two files with one id', async () => {
    const { state } = tenant();
    state.setEnv('ESV_REAL_1', 'x');
    state.setEnv('ESV_B_1', 'x');
    const reader = readerOf({
      [`${FOLDER}/esv-other.json`]: file('esv-real'),
      [`${FOLDER}/z.json`]: file('esv-real'),
      [`${FOLDER}/esv-b.json`]: file('esv-b'),
    });

    const all = await mergeSecretsConfig({ reader, state });
    const chosen = await mergeSecretsConfig({
      reader,
      state,
      select: { id: 'esv-b' },
    });

    expect(all.map(({ id, path }) => [id, path])).toEqual([
      ['esv-b', `${FOLDER}/esv-b.json`],
      ['esv-real', `${FOLDER}/esv-other.json`],
      [`${FOLDER}/z.json`, `${FOLDER}/z.json`],
    ]);
    expect(all[2].error?.message).toContain(`${FOLDER}/esv-other.json`);
    expect(chosen.map(({ id }) => id)).toEqual(['esv-b']);
  });

  describe('a file that cannot be used', () => {
    const versions = (...entries: unknown[]): Entry => ({
      _id: 'esv-a',
      versions: entries,
    });
    const refused: [string, Entry, string][] = [
      ['no _id', { valueBase64: 'x' }, 'holds no _id'],
      [
        'a description that is a number',
        { _id: 'esv-a', description: 5, valueBase64: 'x' },
        'holds a description that is not a text',
      ],
      [
        'a description that is null',
        { _id: 'esv-a', description: null, valueBase64: 'x' },
        'holds a description that is not a text',
      ],
      [
        'an encoding that is a list',
        { _id: 'esv-a', encoding: ['pem'], valueBase64: 'x' },
        'holds an encoding that is not a text',
      ],
      [
        'a useInPlaceholders that is a text',
        { _id: 'esv-a', useInPlaceholders: 'false', valueBase64: 'x' },
        'holds a useInPlaceholders that is not true or false',
      ],
      [
        'neither a valueBase64 nor versions',
        { _id: 'esv-a' },
        'holds neither a valueBase64 nor versions',
      ],
      [
        'a valueBase64 that is a number',
        { _id: 'esv-a', valueBase64: 7 },
        'holds a valueBase64 that is not a text',
      ],
      [
        'a valueBase64 that is null, also when it has versions',
        {
          _id: 'esv-a',
          valueBase64: null,
          versions: [{ version: '1', valueBase64: 'x' }],
        },
        'holds a valueBase64 that is not a text',
      ],
      [
        'an empty valueBase64',
        { _id: 'esv-a', valueBase64: '' },
        'holds an empty valueBase64',
      ],
      [
        'versions that are an object',
        { _id: 'esv-a', versions: {} },
        'holds versions that are not a list',
      ],
      ['an empty list of versions', versions(), 'holds no version'],
      [
        'a version that is null',
        versions(null),
        'holds a version that is not an object',
      ],
      [
        'a version that is a list',
        versions(['1', 'x']),
        'holds a version that is not an object',
      ],
      [
        'a version without a number',
        versions({ valueBase64: 'x' }),
        'holds a version whose number is not a number',
      ],
      [
        'a version whose number is not digits',
        versions({ version: 'one', valueBase64: 'x' }),
        'holds a version whose number is not a number',
      ],
      [
        'a version whose number is a fraction',
        versions({ version: 1.5, valueBase64: 'x' }),
        'holds a version whose number is not a number',
      ],
      [
        'two versions with one number',
        versions(
          { version: '1', valueBase64: 'x' },
          { version: 1, valueBase64: 'y' }
        ),
        'holds two versions with the same number',
      ],
      [
        'a version without a valueBase64',
        versions({ version: '1' }),
        'holds a version whose valueBase64 is not a text',
      ],
      [
        'a version with an empty valueBase64',
        versions({ version: '1', valueBase64: '' }),
        'holds a version with an empty valueBase64',
      ],
    ];

    it.each(refused)(
      'is refused when it holds %s, with its path and what is wrong',
      async (_, members, what) => {
        const { state } = tenant();

        const reads = await mergeSecretsConfig({
          reader: readerOf({ [`${FOLDER}/a.json`]: fileOf(members) }),
          state,
        });

        expect(reads).toHaveLength(1);
        expect(reads[0].id).toBe(`${FOLDER}/a.json`);
        expect(reads[0].object).toBeUndefined();
        expect(reads[0].error?.message).toContain(`${FOLDER}/a.json`);
        expect(reads[0].error?.message).toContain(what);
      }
    );

    it('says nothing of the values that the placeholders were filled with', async () => {
      const { state } = tenant();
      state.setEnv('ESV_SECRET', CLEAR);
      state.setEnv('ESV_EMPTY', '');
      const reader = readerOf({
        [`${FOLDER}/a.json`]: fileOf({
          _id: 'esv-a',
          versions: [{ version: '${ESV_SECRET}', valueBase64: 'x' }],
        }),
        [`${FOLDER}/b.json`]: fileOf({
          _id: 'esv-b',
          description: ['${ESV_SECRET}'],
          valueBase64: '${ESV_SECRET}',
        }),
        [`${FOLDER}/d.json`]: fileOf({
          _id: 'esv-d',
          valueBase64: ['${ESV_SECRET}'],
        }),
        [`${FOLDER}/e.json`]: fileOf({
          _id: 'esv-e',
          versions: [{ version: '1', valueBase64: { v: '${ESV_SECRET}' } }],
        }),
        [`${FOLDER}/c.json`]: fileOf({
          _id: 'esv-c',
          versions: [
            { version: '1', valueBase64: '${ESV_SECRET}' },
            { version: '2', valueBase64: '${ESV_EMPTY}' },
          ],
        }),
      });

      const reads = await mergeSecretsConfig({ reader, state });

      expect(reads.every(({ error }) => error !== undefined)).toBe(true);
      expect(reads[2].error?.message).toContain('empty valueBase64');
      for (const spelling of [CLEAR, CLEAR_B64]) {
        expect(everythingOf(reads)).not.toContain(spelling);
        expect(inspect(reads, { depth: null })).not.toContain(spelling);
      }
    });

    it('takes no member from `Object.prototype`', async () => {
      const { state } = tenant();

      await withPollutedPrototype(
        {
          _id: 'esv-polluted',
          valueBase64: 'polluted',
          versions: [{ version: '1', valueBase64: 'polluted' }],
        },
        async () => {
          const reads = await mergeSecretsConfig({
            reader: readerOf({
              [`${FOLDER}/a.json`]: JSON.stringify({
                versions: [{ version: '1', valueBase64: 'x' }],
              }),
              [`${FOLDER}/b.json`]: JSON.stringify({ _id: 'esv-b' }),
            }),
            state,
          });

          expect(reads.map(({ id }) => id)).toEqual([
            `${FOLDER}/a.json`,
            `${FOLDER}/b.json`,
          ]);
          expect(reads[0].error?.message).toContain('holds no _id');
          expect(reads[1].error?.message).toContain(
            'holds neither a valueBase64 nor versions'
          );
        }
      );
    });

    it('takes no number or value of a version from `Object.prototype`', async () => {
      const { state } = tenant();

      await withPollutedPrototype(
        { version: '1', valueBase64: 'polluted' },
        async () => {
          const reads = await mergeSecretsConfig({
            reader: readerOf({
              [`${FOLDER}/a.json`]: JSON.stringify({
                _id: 'esv-a',
                versions: [{}],
              }),
            }),
            state,
          });

          expect(reads[0].error?.message).toContain(
            'holds a version whose number is not a number'
          );
        }
      );
    });

    it('is refused for an id that is not one name, and the error names the path and never the id', async () => {
      const { state } = tenant();

      const reads = await mergeSecretsConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: fileOf({ _id: '../esv-x', valueBase64: 'x' }),
          [`${FOLDER}/b.json`]: fileOf({
            _id: 'esv-${ESV_X}',
            valueBase64: 'x',
          }),
        }),
        state,
      });

      expect(reads.map(({ id }) => id)).toEqual([
        `${FOLDER}/a.json`,
        `${FOLDER}/b.json`,
      ]);
      expect(reachableTextOf(reads)).not.toContain('../esv-x');
    });
  });

  it('gives no result for a folder that does not exist, and fails when the reader cannot list it', async () => {
    const { state } = tenant();

    expect(await mergeSecretsConfig({ reader: readerOf({}), state })).toEqual(
      []
    );
    await expect(
      mergeSecretsConfig({
        reader: {
          async listDirectory() {
            throw new Error('canary: the listing failed');
          },
          async readFile() {
            return undefined;
          },
        },
        state,
      })
    ).rejects.toThrow(FrodoError);
  });

  describe.each(['state', 'environment'] as const)(
    'a file that is not JSON once its placeholders are filled, with the values in the %s',
    (mode) => {
      let restore: () => void = () => undefined;
      afterEach(() => restore());

      it.each(textsThatFailAfterTheFill('"_id":"esv-a",'))(
        'fails only the file that is $name, and shows no part of the value',
        async ({ text }) => {
          const { state } = tenant();
          restore = holdFillValues(state, mode);

          const reads = await mergeSecretsConfig({
            reader: readerOf({ [`${FOLDER}/a.json`]: text }),
            state,
          });

          expect(reads[0].error).toBeInstanceOf(FrodoError);
          expect(everythingOf(reads[0].error)).not.toContain(FILL_SECRET_START);
          expect(everythingOf(reads[0].error)).not.toContain(FILL_SECRET);
        }
      );
    }
  );
});

describe('a split and then a merge', () => {
  const tenant = (): RoutedTenant => routedTenant({});

  it('gives the golden secrets back: each version is filled from the name that its file holds, in the order of the numbers', async () => {
    const { state } = tenant();
    const files = filesBelow(join(GOLDEN, 'files'));
    const names = Object.values(files).flatMap((content) =>
      [...content.matchAll(/(?<!\\)\$\{([A-Z0-9_]+)\}/g)].map((m) => m[1])
    );
    for (const name of names) state.setEnv(name, `value of ${name}`);
    state.setEnv('MATRIX_KEY', 'must not be used');

    const reads = await mergeSecretsConfig({
      reader: createMemoryFileSetReader(
        splitSecretsConfig(goldenInput()).fileSet
      ),
      state,
    });

    expect(reads.map(({ id }) => id)).toEqual([
      'esv-matrix-api-key',
      'esv-matrix-signing-pem',
      'esv-zion-hmac-key',
      'esv-zion-no-description',
    ]);
    expect(reads[0].object?.description).toBe(
      'The API key of the matrix proxy: ${MATRIX_KEY} is not a placeholder here'
    );
    expect(reads[0].object?.versions).toEqual(
      [1, 2, 3].map((n) => ({
        version: String(n),
        valueBase64: `value of ESV_MATRIX_API_KEY_${n}`,
      }))
    );
  });

  it.each(ROUND_TRIP_TEXTS)(
    'gives a description back as it was: $name',
    async ({ text, state: values }) => {
      const { state } = tenant();
      for (const [name, value] of Object.entries(values ?? {})) {
        state.setEnv(name, value);
      }
      state.setEnv('ESV_A_1', 'a value');

      const { fileSet } = split([secret('esv-a', { description: text })]);
      const [read] = await mergeSecretsConfig({
        reader: createMemoryFileSetReader(fileSet),
        state,
      });

      expect(read.object?.description).toBe(text);
    }
  );
});

describe('the module', () => {
  it('keeps the split and the merge off the facade', () => {
    expect(
      facadePaths(frodo).filter((path) =>
        /(split|merge)SecretsConfig/.test(path)
      )
    ).toEqual([]);
  });

  it('imports no module of the file system, the machine or other processes', () => {
    expect(
      importSpecifiersOf('src/ops/cloud/SecretsOps.ts').filter((specifier) =>
        NODE_IO_MODULES.includes(specifier)
      )
    ).toEqual([]);
  });
});
