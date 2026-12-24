/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.connectorServersFileSet
 *
 * What is true of the connector servers (the config entity `provisioner.openicf.connectorinfoprovider`) as a file set, and of
 * nothing else. What every type of its shape has to do (the golden folder, the bytes against the command line, the refusals
 * of the merge, the requests, the outcomes, a file that names another id, the round trip of the texts that hold `${`) is in
 * the shared suite, `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The type owns the folder `sync/rcs` and nothing above it: `sync/connectors` and `sync/mappings` belong to other types,
 *   so a consumer that cleans what a file set owns must never be told it owns `sync`. The merge asks for the one file.
 * - The entity is one object whose lists (`remoteConnectorServers`, `remoteConnectorClients` and their groups) are arrays
 *   inside it: the order of an array is kept, and the keys of an entry are sorted.
 * - A pull never writes the key of a connector server in the clear (the shared secret of the remote connector server; secrets
 *   are never exported in the clear): a key that is absent, a reference to a secret (`&{...}`) or an encrypted value (`{ "$crypto": ... }`) is written as
 *   the tenant has it; any other value makes the pull write no file for the entity and give one refused finding that names
 *   the entry and never holds the value. The split reports the same, so that the pull can turn it into the finding. The value
 *   is in no result, error, message or output, and the proofs look for it everywhere. The rows here are the key of an entry
 *   of `remoteConnectorServers` and the words that the message has for it; the same rule looks at the whole entity, at every
 *   depth and for four more names, and at the shape of the four lists, and the rows for that are in
 *   `IdmConfigOps.clearSecrets.unit.test.ts`.
 * - The pull sends the one request of `readConfigEntity`, and reads the entity as it is (an export would put `${NAME}` back for
 *   a value of the state). The push sends the one PUT of `importConfigEntities` after the command line has read the file with
 *   `readJsonFile`; it does not look at the key: a file that a person wrote can hold a clear key to be set.
 * - The methods of the facade use the state of their instance, and the descriptor says what the type is.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { type State } from '../shared/State';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  countingReader,
  HOST,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { readJsonFile } from '../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  connectorServersConfigType,
  exportConfigEntity,
  importConfigEntities,
  mergeConnectorServersConfig,
  pullConnectorServersConfig,
  pushConnectorServersConfig,
  readConfigEntity,
  splitConnectorServersConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/connector-servers', import.meta.url)
);
const PATH = 'sync/rcs/provisioner.openicf.connectorinfoprovider.json';
const GOLDEN_FILE = join(GOLDEN, 'files', PATH);
const ID = 'provisioner.openicf.connectorinfoprovider';
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';

/** A key in the clear, which no result, error, message or output may ever show. */
const CLEAR_KEY = 'canary-key-in-the-clear-that-must-never-be-shown-4711';

/** The entity as the tenant has it: a revision, a date of the last change, three servers with three kinds of key. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

/** An entity that holds the given entries of `remoteConnectorServers`. */
const entityWith = (servers: unknown[]): IdObjectSkeletonInterface => ({
  _id: ID,
  connectorsLocation: 'connectors',
  remoteConnectorServers: servers,
});

/** An entry of `remoteConnectorServers` with a name and a key (no key at all when it is `undefined`). */
const serverWith = (name: unknown, key?: unknown) => ({
  name,
  host: 'rcs.example.com',
  port: 8759,
  useSSL: true,
  ...(key === undefined ? {} : { key }),
});

/**
 * Every place that a value could reach a person or a log from: a state whose handlers (print, error, verbose, debug,
 * curlirize and the three of the progress indicators) keep what they are given, and the console and the streams of the process.
 * @param {State} state the state to listen to
 * @returns {{ text: () => string; restore: () => void }} what was heard, and the call that stops listening
 */
function listen(state: State) {
  const heard: string[] = [];
  const keep = (...parts: unknown[]): void => {
    heard.push(parts.map((part) => inspect(part, { depth: null })).join(' '));
  };
  state.setPrintHandler(keep);
  state.setErrorHandler(keep);
  state.setVerboseHandler(keep);
  state.setDebugHandler(keep);
  state.setCurlirizeHandler(keep);
  // the handler that creates an indicator gives back the id of the indicator, a text
  state.setCreateProgressHandler((...parts) => {
    keep(...parts);
    return 'progress-id';
  });
  state.setUpdateProgressHandler(keep);
  state.setStopProgressHandler(keep);
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (name) => jest.spyOn(console, name).mockImplementation(keep)
  );
  const write = (chunk: unknown) => {
    keep(chunk);
    return true;
  };
  spies.push(
    jest.spyOn(process.stdout, 'write').mockImplementation(write) as never,
    jest.spyOn(process.stderr, 'write').mockImplementation(write) as never
  );
  return {
    text: () => heard.join('\n'),
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

describe('splitConnectorServersConfig', () => {
  it('owns the folder `sync/rcs` and no other: `sync` would let a clean remove the connectors and the mappings', () => {
    const { fileSet, findings } = splitConnectorServersConfig(entity());

    expect(fileSet.ownedFolders).toEqual(['sync/rcs']);
    expect(fileSet.files.map((file) => file.path)).toEqual([PATH]);
    expect(findings).toEqual([]);
  });

  it('keeps the order of the arrays of the entity and sorts the keys of an entry', () => {
    const written = JSON.parse(
      splitConnectorServersConfig(entity()).fileSet.files[0].content
    );

    // the entity lists the servers in the order of the tenant, not in the alphabetical order, and the file keeps it
    expect(
      written.remoteConnectorServers.map(
        (server: { name: string }) => server.name
      )
    ).toEqual(['Connecteur Matrix – 東京', 'rcs-two', 'rcs-three']);
    expect(Object.keys(written.remoteConnectorServers[0])).toEqual(
      Object.keys(written.remoteConnectorServers[0]).sort()
    );
    // the servers of a group too
    expect(
      written.remoteConnectorServersGroups[0].serversList.map(
        (server: { name: string }) => server.name
      )
    ).toEqual(['rcs-two', 'Connecteur Matrix – 東京']);
  });

  it('writes a reference to a secret and an encrypted key as the tenant has them: nothing is escaped, nothing is clear', () => {
    const { content } = splitConnectorServersConfig(entity()).fileSet.files[0];

    expect(content).toContain('"key": "&{esv.rcs.two.key}"');
    expect(content).not.toContain('\\&{');
    expect(content).toContain('"$crypto": {');
    expect(content).toContain('"data": "fake-data-not-a-real-value"');
  });

  it('does not change the entity it is given, also when it refuses it, and does not need to write to it', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
      }
      return value;
    };
    const clear = deepFreeze(entityWith([serverWith('rcs-one', CLEAR_KEY)]));
    const fine = deepFreeze(entity());
    const before = JSON.stringify([clear, fine]);

    splitConnectorServersConfig(clear);
    splitConnectorServersConfig(fine);

    expect(JSON.stringify([clear, fine])).toBe(before);
  });

  it.each([
    ['null', null],
    ['a text', 'text'],
    ['a list', []],
    ['an entity without servers', { _id: ID }],
  ])(
    'splits what the tenant answered as it is when it is %s: there is no key to look at, and nothing is refused',
    (_what, answered) => {
      const { fileSet, findings } = splitConnectorServersConfig(
        answered as never
      );

      expect(findings).toEqual([]);
      expect(fileSet.files).toHaveLength(1);
      expect(fileSet.ownedFolders).toEqual(['sync/rcs']);
    }
  );

  it.each([
    ['servers that are not a list', { _id: ID, remoteConnectorServers: 'x' }],
    [
      'entries that are not objects',
      { _id: ID, remoteConnectorServers: [null, 5, 'x', ['key']] },
    ],
  ])(
    'refuses what the tenant answered when it is %s: a key cannot be looked for in it, so nothing is written',
    (_what, answered) => {
      const { fileSet, findings } = splitConnectorServersConfig(
        answered as never
      );

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(findings).toHaveLength(1);
      expect(findings[0].kind).toBe('refused');
      expect(findings[0].id).toBe(ID);
    }
  );
});

describe('the key of a connector server', () => {
  describe('is written as the tenant has it when it is', () => {
    it.each([
      ['absent', serverWith('rcs-one')],
      ['`null`: there is no key', serverWith('rcs-one', null)],
      ['an empty text: there is no key', serverWith('rcs-one', '')],
      ['a reference to a secret', serverWith('rcs-one', '&{esv.rcs.one.key}')],
      [
        'a reference with dots and dashes in its name',
        serverWith('rcs-one', '&{esv.Rcs-one_key.v2}'),
      ],
      [
        'a reference with every character that a name may have',
        serverWith('rcs-one', '&{a.b-c_d.Z9}'),
      ],
      [
        'an encrypted value, as IDM writes it: the sole key `$crypto`, a type and an object that is the value',
        serverWith('rcs-one', {
          $crypto: {
            type: 'x-simple-encryption',
            value: {
              cipher: 'AES/CBC/PKCS5Padding',
              data: 'fake-data-not-a-real-value',
            },
          },
        }),
      ],
    ])('%s', (_what, server) => {
      const { fileSet, findings } = splitConnectorServersConfig(
        entityWith([server])
      );

      expect(findings).toEqual([]);
      expect(
        JSON.parse(fileSet.files[0].content).remoteConnectorServers
      ).toEqual([JSON.parse(JSON.stringify(server))]);
    });
  });

  describe('is refused, with no file and one finding that names the entry and never the value, when it is', () => {
    const CLEAR_VALUES: [string, unknown, string][] = [
      ['a text', CLEAR_KEY, CLEAR_KEY],
      ['a number', 40291377, '40291377'],
      ['a list that holds a text', [CLEAR_KEY], CLEAR_KEY],
      [
        'an object that is not an encrypted value',
        { secret: CLEAR_KEY },
        CLEAR_KEY,
      ],
      [
        'an encrypted value with another key beside it',
        { $crypto: { type: 'x', value: {} }, clear: CLEAR_KEY },
        CLEAR_KEY,
      ],
      ['`$crypto` that holds a text', { $crypto: CLEAR_KEY }, CLEAR_KEY],
      ['`$crypto` that holds `null`', { $crypto: null }, ''],
      ['`$crypto` that holds a list', { $crypto: [CLEAR_KEY] }, CLEAR_KEY],
      ['`$crypto` that holds a number', { $crypto: 40291377 }, '40291377'],
      [
        '`$crypto` with a value that is a text and no type',
        { $crypto: { value: CLEAR_KEY } },
        CLEAR_KEY,
      ],
      [
        '`$crypto` that is a list that has the members of an envelope (not what a tenant answers, but a list is not an object of the shape)',
        {
          $crypto: Object.assign([], {
            type: 'x-simple-encryption',
            value: { data: CLEAR_KEY },
          }),
        },
        CLEAR_KEY,
      ],
      ['`$crypto` that holds nothing', { $crypto: {} }, ''],
      [
        '`$crypto` with a type and no value',
        { $crypto: { type: 'x-simple-encryption' } },
        '',
      ],
      [
        '`$crypto` with a type and a value that is a text',
        { $crypto: { type: 'x-simple-encryption', value: CLEAR_KEY } },
        CLEAR_KEY,
      ],
      [
        '`$crypto` with a type and a value that is a list',
        { $crypto: { type: 'x-simple-encryption', value: [CLEAR_KEY] } },
        CLEAR_KEY,
      ],
      [
        '`$crypto` with a type and a value that is `null`',
        { $crypto: { type: 'x-simple-encryption', value: null } },
        '',
      ],
      [
        '`$crypto` with an empty type',
        { $crypto: { type: '', value: { data: CLEAR_KEY } } },
        CLEAR_KEY,
      ],
      [
        '`$crypto` with a type that is not a text',
        { $crypto: { type: 5, value: { data: CLEAR_KEY } } },
        CLEAR_KEY,
      ],
      [
        '`$crypto` with a value and no type',
        { $crypto: { value: { data: CLEAR_KEY } } },
        CLEAR_KEY,
      ],
      [
        'a reference with text before it',
        `${CLEAR_KEY}&{esv.rcs.key}`,
        CLEAR_KEY,
      ],
      [
        'a reference with text after it',
        `&{esv.rcs.key}${CLEAR_KEY}`,
        CLEAR_KEY,
      ],
      [
        'a reference whose default is a text (the default is in the clear)',
        `&{esv.rcs.key|${CLEAR_KEY}}`,
        CLEAR_KEY,
      ],
      ['a placeholder of a file (`${NAME}`)', `\${${CLEAR_KEY}}`, CLEAR_KEY],
      ['an empty reference', '&{}', ''],
      [
        'a reference with a newline in its name',
        `&{esv.\n${CLEAR_KEY}}`,
        CLEAR_KEY,
      ],
      ['a reference with a space in its name', `&{my ${CLEAR_KEY}}`, CLEAR_KEY],
      ['a reference with a bar in its name', `&{a|${CLEAR_KEY}}`, CLEAR_KEY],
      ['a reference with a brace in its name', `&{a{${CLEAR_KEY}}}`, CLEAR_KEY],
      ['a reference with a space before it', ` &{a-${CLEAR_KEY}}x`, CLEAR_KEY],
      ['a reference with a space before it and nothing else', ' &{a}', ''],
      ['a reference with a newline after it', '&{a}\n', ''],
      ['a reference with a letter that is not ASCII', '&{esv.é}', ''],
      ['`false`', false, ''],
    ];

    it.each(CLEAR_VALUES)('%s', (_what, key, needle) => {
      const { fileSet, findings } = splitConnectorServersConfig(
        entityWith([serverWith('rcs-one', key)])
      );

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(findings).toHaveLength(1);
      expect(findings[0].kind).toBe('refused');
      expect(findings[0].id).toBe(ID);
      expect(findings[0].message).toContain('"rcs-one"');
      expect(findings[0].message).toContain('remoteConnectorServers');
      expect(findings[0].message).not.toMatch(/canary/);
      expect(Object.keys(findings[0]).sort()).toEqual([
        'id',
        'kind',
        'message',
      ]);
      // nothing of what the tenant answered is in the result
      if (needle !== '') {
        expect(inspect({ fileSet, findings }, { depth: null })).not.toContain(
          needle
        );
      }
    });

    it('and owns no folder, so that a consumer that removes what a file set owns removes nothing', () => {
      const { fileSet } = splitConnectorServersConfig(
        entityWith([serverWith('rcs-one', CLEAR_KEY)])
      );

      expect(fileSet.ownedFolders).toEqual([]);
      expect(fileSet.files).toEqual([]);
    });

    it('for the whole entity when only one of two entries holds it: no half file, and the entry with the reference is not named', () => {
      const { fileSet, findings } = splitConnectorServersConfig(
        entityWith([
          serverWith('rcs-fine', '&{esv.rcs.fine.key}'),
          serverWith('rcs-clear', CLEAR_KEY),
        ])
      );

      expect(fileSet.files).toEqual([]);
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('"rcs-clear"');
      expect(findings[0].message).not.toContain('rcs-fine');
      expect(inspect({ fileSet, findings }, { depth: null })).not.toContain(
        CLEAR_KEY
      );
    });

    it('with one finding for the entity when several entries hold it: the first is named and the others are counted', () => {
      const { findings } = splitConnectorServersConfig(
        entityWith([
          serverWith('rcs-fine', '&{esv.rcs.fine.key}'),
          serverWith('rcs-clear-a', CLEAR_KEY),
          serverWith('rcs-clear-b', CLEAR_KEY),
          serverWith('rcs-clear-c', 'another clear key'),
        ])
      );

      expect(findings).toHaveLength(1);
      expect(findings[0].message).toContain('"rcs-clear-a"');
      expect(findings[0].message).toContain('2 more');
      expect(findings[0].message).not.toContain('rcs-clear-b');
      expect(findings[0].message).not.toContain('another clear key');
    });

    it.each([
      [
        'one more entry',
        [serverWith('rcs-a', CLEAR_KEY), serverWith('rcs-b', CLEAR_KEY)],
        'The entry "rcs-a" of remoteConnectorServers, and 1 more entry, hold a key',
      ],
      [
        'two more entries',
        [
          serverWith('rcs-a', CLEAR_KEY),
          serverWith('rcs-b', CLEAR_KEY),
          serverWith('rcs-c', CLEAR_KEY),
        ],
        'The entry "rcs-a" of remoteConnectorServers, and 2 more entries, hold a key',
      ],
      [
        'no other entry',
        [serverWith('rcs-a', CLEAR_KEY)],
        'The entry "rcs-a" of remoteConnectorServers holds a key',
      ],
    ])(
      'and says it with the right words for %s',
      (_what, servers, expected) => {
        const { findings } = splitConnectorServersConfig(entityWith(servers));

        expect(findings[0].message.startsWith(expected)).toBe(true);
      }
    );

    it('and writes the line and paragraph separators of a name as escapes: they end a line in a log and are not in the message as they are', () => {
      const { findings } = splitConnectorServersConfig(
        entityWith([serverWith('a\u2028b\u2029c', CLEAR_KEY)])
      );

      const { message } = findings[0];
      expect(message).not.toContain('\u2028');
      expect(message).not.toContain('\u2029');
      expect(message).toContain('"a\\u{2028}b\\u{2029}c"');
    });

    describe('and writes the name of the entry, as the message has it', () => {
      /** The words that name an entry in the message of a refusal, for an entity whose one entry has this name and a clear key. */
      const entryOf = (name: unknown, others: unknown[] = []): string => {
        const { findings } = splitConnectorServersConfig(
          entityWith([...others, serverWith(name, CLEAR_KEY)])
        );
        const { message } = findings[0];
        // the name is told, the key never
        expect(message).not.toContain(CLEAR_KEY);
        const start = 'The entry ';
        const end = ' of remoteConnectorServers';
        return message.slice(
          message.indexOf(start) + start.length,
          message.indexOf(end)
        );
      };

      it.each([
        ['a plain name', 'rcs-one', '"rcs-one"'],
        ['text that is not ASCII', 'Connecteur – 東京', '"Connecteur – 東京"'],
        ['a letter outside the first plane', 'a😀b', '"a😀b"'],
        ['a quote, which is escaped', 'a"b', '"a\\"b"'],
        ['a backslash, which is escaped', 'a\\b', '"a\\\\b"'],
        ['a control character', 'a\u0007b', '"a\\u{7}b"'],
        ['a lone high surrogate', 'a\ud800b', '"a\\u{d800}b"'],
        ['a lone low surrogate', 'a\udc00b', '"a\\u{dc00}b"'],
        ['a character of the private use area', 'a\ue000b', '"a\\u{e000}b"'],
        ['a zero-width space', 'a\u200bb', '"a\\u{200b}b"'],
      ])('%s', (_what, name, expected) => {
        expect(entryOf(name)).toBe(expected);
      });

      it.each([
        ['63 characters', 'x'.repeat(63), `"${'x'.repeat(63)}"`],
        [
          'exactly 64 characters, which are not cut',
          'x'.repeat(64),
          `"${'x'.repeat(64)}"`,
        ],
        [
          '65 characters, cut at 64 with the mark inside the quotes',
          'x'.repeat(65),
          `"${'x'.repeat(64)}..."`,
        ],
        [
          '200 characters, cut at 64',
          'x'.repeat(200),
          `"${'x'.repeat(64)}..."`,
        ],
        [
          '64 letters outside the first plane, which are counted as letters and not cut',
          '😀'.repeat(64),
          `"${'😀'.repeat(64)}"`,
        ],
        [
          '65 letters outside the first plane, cut at 64 letters',
          '😀'.repeat(65),
          `"${'😀'.repeat(64)}..."`,
        ],
      ])('is cut at 64 characters: %s', (_what, name, expected) => {
        expect(entryOf(name)).toBe(expected);
      });

      it.each([
        ['an empty name', '', 'number 1'],
        ['a name that is a number', 42, 'number 1'],
        ['a name that is `null`', null, 'number 1'],
        ['a name that is an object', { clear: CLEAR_KEY }, 'number 1'],
      ])(
        'tells an entry by its position when it has %s',
        (_what, name, expected) => {
          expect(entryOf(name)).toBe(expected);
        }
      );

      it('counts the position of an entry that has no name from 1 in the list', () => {
        expect(entryOf('', [serverWith('rcs-a'), serverWith('rcs-b')])).toBe(
          'number 3'
        );
      });
    });

    it('and names an entry that has no name by its position, not by anything it holds', () => {
      const { findings } = splitConnectorServersConfig(
        entityWith([serverWith('rcs-fine'), serverWith(undefined, CLEAR_KEY)])
      );

      expect(findings[0].message).toContain('number 2');
      expect(findings[0].message).not.toContain(CLEAR_KEY);
    });

    it('and writes the name of the entry safely: a control character, a bidirectional control or a very long name is not in the message as it is', () => {
      const evil = `a‮b\u0007c​d${'x'.repeat(200)}`;

      const { findings } = splitConnectorServersConfig(
        entityWith([serverWith(evil, CLEAR_KEY)])
      );

      const { message } = findings[0];
      expect(message).not.toMatch(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/);
      expect(message).toContain('\\u{202e}');
      expect(message).toContain('\\u{7}');
      expect(message.length).toBeLessThan(400);
    });
  });
});

describe('mergeConnectorServersConfig', () => {
  it('gives what an import takes: the entity under its id, with its `${` as text again and no `_rev`', async () => {
    const merged = await mergeConnectorServersConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual([ID]);
    expect(merged.idm[ID]._rev).toBeUndefined();
    expect(JSON.stringify(merged.idm[ID])).toContain(
      'keep ${notAPlaceholder} as text'
    );
  });

  it('asks for the one file and lists nothing: it never reads `sync/connectors` or `sync/mappings`', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'sync/connectors/provisioner.openicf-ldap.json': '{"_id":"x"}',
      'sync/mappings/mapping.json': '{"_id":"y"}',
    });

    await mergeConnectorServersConfig({ reader, state: newState() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
  });

  it.each([
    ['access', 'access'],
    ['the id of a connector', 'provisioner.openicf/ldap'],
  ])(
    'refuses a file that holds the id of another entity (%s) and sends nothing',
    async (_what, foreign) => {
      const requests = answer({ data: {} });

      const outcomes = await pushConnectorServersConfig({
        reader: readerOf({
          [PATH]: JSON.stringify({ _id: foreign, remoteConnectorServers: [] }),
        }),
        state: newState(),
      });

      expect(requests).toHaveLength(0);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(PATH);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    }
  );
});

describe('pullConnectorServersConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: ID, state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullConnectorServersConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/provisioner.openicf.connectorinfoprovider`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: `${CONFIG_URL}/${ID}`, data: undefined }]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('SERVER_HOST', 'rcs-two.example.com');
    // an export would write `${SERVER_HOST}` for that host: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: ID, state })).idm[ID]
      )
    ).toContain('${SERVER_HOST}');

    answer({ data: entity() });
    const { fileSet } = await pullConnectorServersConfig({ state });

    expect(fileSet.files[0].content).toContain('"host": "rcs-two.example.com"');
    expect(fileSet.files[0].content).not.toContain('SERVER_HOST');
  });

  it('gives the golden file set, and no findings, for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    const result = await pullConnectorServersConfig({ state: newState() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullConnectorServersConfig({
      state: newState(),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(`Error reading config entity ${ID}`);
    expect(error.originalErrors).toHaveLength(1);
  });

  describe('when the tenant answers with a key in the clear', () => {
    const answeredWith = (...servers: unknown[]) =>
      answer({ data: { ...entity(), remoteConnectorServers: servers } });

    it('writes no file, gives one refused finding that names the entity and the entry, and sends one request', async () => {
      const requests = answeredWith(
        serverWith('rcs-fine', '&{esv.rcs.fine.key}'),
        serverWith('rcs-clear', CLEAR_KEY)
      );

      const result = await pullConnectorServersConfig({ state: newState() });

      expect(seen(requests)).toHaveLength(1);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: ID,
          message: expect.stringContaining('"rcs-clear"'),
        },
      ]);
    });

    it('shows the value nowhere: not in the result, not in what the state prints, debugs or reports, not on the console or the streams', async () => {
      const state = newState();
      const heard = listen(state);
      answeredWith(serverWith('rcs-clear', CLEAR_KEY));
      let result;
      try {
        result = await pullConnectorServersConfig({ state });
      } finally {
        heard.restore();
      }

      expect(result.findings).toHaveLength(1);
      expect(inspect(result, { depth: null, showHidden: true })).not.toContain(
        CLEAR_KEY
      );
      expect(JSON.stringify(result)).not.toContain(CLEAR_KEY);
      expect(heard.text()).not.toContain(CLEAR_KEY);
    });

    it('is the same through the facade of an instance of the library', async () => {
      const library = FrodoLib({ host: HOST, deploymentType: 'cloud' });
      library.state.setBearerTokenMeta({
        access_token: 'sample-bearer-token',
        token_type: 'Bearer',
        scope: 'fr:idm:*',
        expires_in: 3600,
        expires: Date.now() + 60 * 60 * 1000,
      } as never);
      answeredWith(serverWith('rcs-clear', CLEAR_KEY));

      const result = await library.idm.config.pullConnectorServersConfig();

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
      expect(JSON.stringify(result)).not.toContain(CLEAR_KEY);
    });

    it('does not throw, so that no error can carry the value', async () => {
      answeredWith(serverWith('rcs-clear', CLEAR_KEY));

      await expect(
        pullConnectorServersConfig({ state: newState() })
      ).resolves.toBeDefined();
    });
  });

  it('gives a file set for an entity whose keys are references and encrypted values, with no finding', async () => {
    answer({ data: entity() });

    const result = await pullConnectorServersConfig({ state: newState() });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });
});

/**
 * A state for the push of the golden file, which names an ESV placeholder (`&{esv.rcs.two.key}`) that the made-up tenant of these
 * tests does not hold: the push refuses such a file unless the state allows it, and the rows here are about the requests that the
 * push sends, not about the check of the ESVs (which `FileSetPushes.esvGuard.unit.test.ts` covers for this type and every other).
 * @returns {State} a state that allows unresolved ESV placeholders
 */
function allowingState(): State {
  const state = newState();
  state.setAllowUnresolvedEsvPlaceholders(true);
  return state;
}

describe('pushConnectorServersConfig', () => {
  it('sends the same requests as `importConfigEntities` after the command line has read the file', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: ID } });
    await importConfigEntities({
      importData: { idm: { [fromFile._id]: fromFile } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: ID } });
    await pushConnectorServersConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: allowingState(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: `${CONFIG_URL}/${ID}` },
    ]);
  });

  it('sends the references and the encrypted key as they are, and nothing clear is added', async () => {
    const requests = answer({ data: { _id: ID } });

    const outcomes = await pushConnectorServersConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: allowingState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent.remoteConnectorServers[1].key).toBe('&{esv.rcs.two.key}');
    expect(sent.remoteConnectorServers[0].key.$crypto.type).toBe(
      'x-simple-encryption'
    );
    expect(sent.remoteConnectorServers[2].key).toBeUndefined();
  });

  it('pushes a file that holds a key in the clear as it is: the push does not look at the key, which is how a person sets one', async () => {
    const requests = answer({ data: { _id: ID } });
    const text = JSON.stringify({
      _id: ID,
      remoteConnectorServers: [serverWith('rcs-one', CLEAR_KEY)],
    });

    const outcomes = await pushConnectorServersConfig({
      reader: readerOf({ [PATH]: text }),
      state: allowingState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    expect(
      JSON.parse(String(seen(requests)[0].data)).remoteConnectorServers[0].key
    ).toBe(CLEAR_KEY);
  });

  it('pushes what a pull gave: the entity without the revision and the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet } = await pullConnectorServersConfig({
      state: allowingState(),
    });
    const requests = answer({ data: {} });

    await pushConnectorServersConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: allowingState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBeUndefined();
    expect(sent.lastChanged).toBeUndefined();
    expect(sent.remoteConnectorServers[0].modifiedDate).toBeUndefined();
    expect(sent.remoteConnectorServers[0].name).toBe(
      'Connecteur Matrix – 東京'
    );
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'sync/rcs/other.json': '{"_id":"access"}',
    });
    const requests = answer({ data: {} });

    await pushConnectorServersConfig({ reader, state: allowingState() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
    expect(requests).toHaveLength(1);
  });
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = () => {
    const library = FrodoLib({ host: HOST, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, and the golden file set with no findings', async () => {
    const requests = answer({ data: entity() });

    const result = await instance().idm.config.pullConnectorServersConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/${ID}` },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: ID } });
    const library = instance();
    // the golden file names an ESV that the made-up tenant does not hold (see `allowingState`)
    library.state.setAllowUnresolvedEsvPlaceholders(true);

    const outcomes = await library.idm.config.pushConnectorServersConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: ID }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushConnectorServersConfig.length).toBe(1);
    expect(
      helpOf('pushConnectorServersConfig')?.params.map((p) => p.name)
    ).toEqual(['reader']);
    expect(helpOf('pushConnectorServersConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullConnectorServersConfig')?.params).toEqual([]);
  });

  it('says in the help that a pull refuses a key in the clear, and never the value of one', () => {
    const text = helpOf('pullConnectorServersConfig')?.description ?? '';

    expect(text).toContain('key');
    expect(text).toContain('refused');
    expect(text).not.toMatch(/--|command line option/);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(connectorServersConfigType.pull).toBe(pullConnectorServersConfig);
    expect(connectorServersConfigType.push).toBe(pushConnectorServersConfig);
  });
});
