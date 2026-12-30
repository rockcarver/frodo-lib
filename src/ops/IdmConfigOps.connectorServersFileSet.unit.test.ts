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

  /** The variable of the key of the server `rcsone`, and of a secret below it. */
  const VARIABLE = 'CONNECTOR_SERVERS_REMOTECONNECTORSERVERS_RCSONE_KEY';

  /** The one file and the findings of the split of an entity whose one server holds this key. */
  const splitWithKey = (key: unknown) => {
    const { fileSet, findings } = splitConnectorServersConfig(
      entityWith([serverWith('rcsone', key)])
    );
    return { fileSet, findings, content: fileSet.files[0]?.content };
  };

  describe('gets a variable named after the entry, and is in no file and no finding, when it is', () => {
    const CLEAR_VALUES: [string, unknown][] = [
      ['a text', CLEAR_KEY],
      ['a list that holds a text', [CLEAR_KEY]],
      ['an object that is not an encrypted value', { secret: CLEAR_KEY }],
      [
        'an encrypted value with another key beside it',
        { $crypto: { type: 'x', value: {} }, clear: CLEAR_KEY },
      ],
      ['`$crypto` that holds a text', { $crypto: CLEAR_KEY }],
      ['`$crypto` that holds a list', { $crypto: [CLEAR_KEY] }],
      [
        '`$crypto` with a value that is a text and no type',
        { $crypto: { value: CLEAR_KEY } },
      ],
      [
        '`$crypto` with a type and a value that is a text',
        { $crypto: { type: 'x-simple-encryption', value: CLEAR_KEY } },
      ],
      [
        '`$crypto` with a type and a value that is a list',
        { $crypto: { type: 'x-simple-encryption', value: [CLEAR_KEY] } },
      ],
      [
        '`$crypto` with an empty type',
        { $crypto: { type: '', value: { data: CLEAR_KEY } } },
      ],
      [
        '`$crypto` with a value and no type',
        { $crypto: { value: { data: CLEAR_KEY } } },
      ],
      ['a reference with text before it', `${CLEAR_KEY}&{esv.rcs.key}`],
      ['a reference with text after it', `&{esv.rcs.key}${CLEAR_KEY}`],
      [
        'a reference whose default is a text (the default is in the clear)',
        `&{esv.rcs.key|${CLEAR_KEY}}`,
      ],
      ['a reference with a newline in its name', `&{esv.\n${CLEAR_KEY}}`],
      ['a reference with a space in its name', `&{my ${CLEAR_KEY}}`],
      ['a reference with a bar in its name', `&{a|${CLEAR_KEY}}`],
      ['a reference with a brace in its name', `&{a{${CLEAR_KEY}}}`],
      ['a reference with a space before it', ` &{a-${CLEAR_KEY}}x`],
    ];

    it.each(CLEAR_VALUES)('%s', (_what, key) => {
      const { fileSet, findings, content } = splitWithKey(key);

      expect(fileSet.ownedFolders).toEqual(['sync/rcs']);
      expect(findings.length).toBeGreaterThan(0);
      expect(
        findings.every(({ kind, id }) => kind === 'notice' && id === ID)
      ).toBe(true);
      expect(content).toContain(`\${${VARIABLE}`);
      expect(inspect({ fileSet, findings }, { depth: null })).not.toContain(
        CLEAR_KEY
      );
    });

    it('is named by the name of the entry and never by where it stands, so that a value never goes to another server', () => {
      const variablesOf = (names: string[]) => {
        const { fileSet } = splitConnectorServersConfig(
          entityWith(names.map((name) => serverWith(name, `${name}-clear`)))
        );
        const servers = JSON.parse(fileSet.files[0].content)
          .remoteConnectorServers as { name: string; key: string }[];
        return Object.fromEntries(servers.map(({ name, key }) => [name, key]));
      };

      expect(variablesOf(['rcsa', 'rcsb'])).toEqual({
        rcsa: '${CONNECTOR_SERVERS_REMOTECONNECTORSERVERS_RCSA_KEY}',
        rcsb: '${CONNECTOR_SERVERS_REMOTECONNECTORSERVERS_RCSB_KEY}',
      });
      expect(variablesOf(['rcsb', 'rcsa'])).toEqual(
        variablesOf(['rcsa', 'rcsb'])
      );
    });

    it('gives no file when two entries with one name differ in nothing but their keys: no variable can say which is which', () => {
      const { fileSet, findings } = splitConnectorServersConfig(
        entityWith([
          serverWith('rcsone', CLEAR_KEY),
          serverWith('rcsone', 'another clear key'),
        ])
      );

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(findings[0].message).not.toContain(CLEAR_KEY);
      expect(findings[0].message).not.toContain('another clear key');
    });

    it('writes no character of a name that ends a line or changes the direction of a terminal into a finding', () => {
      const evil = `a\u202eb\u0007c\u200bd\u2028${'x'.repeat(200)}`;

      const { findings } = splitConnectorServersConfig(
        entityWith([serverWith(evil, CLEAR_KEY)])
      );

      for (const { message } of findings) {
        expect(message).not.toMatch(
          /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/
        );
        expect(message.length).toBeLessThan(400);
      }
    });
  });

  it.each([
    ['a number', 40291377],
    ['`$crypto` that holds a number', { $crypto: 40291377 }],
    [
      '`$crypto` with a type that is not a text',
      { $crypto: { type: 5, value: { data: CLEAR_KEY } } },
    ],
  ])(
    'gives no file and no owned folder when it is %s, which no variable can stand for',
    (_what, key) => {
      const { fileSet, findings } = splitWithKey(key);

      expect(fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(findings).toEqual([
        {
          kind: 'refused',
          id: ID,
          message: expect.stringContaining(
            'a variable cannot stand for a secret that is a number'
          ),
        },
      ]);
      expect(JSON.stringify(findings)).not.toContain(CLEAR_KEY);
    }
  );

  it.each([
    ['`false`', false],
    ['`$crypto` that holds `null`', { $crypto: null }],
    ['`$crypto` that holds nothing', { $crypto: {} }],
    [
      '`$crypto` with a type and a value that is `null`',
      { $crypto: { value: null } },
    ],
    ['a placeholder of a file (`${NAME}`) as the tenant holds it', '${NAME}'],
  ])('writes %s, which holds no secret, without a variable', (_what, key) => {
    const { findings, content } = splitWithKey(key);

    expect(findings).toEqual([]);
    expect(content).not.toContain(VARIABLE);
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

    it('writes a variable, gives one notice that names the place, and sends one request', async () => {
      const requests = answeredWith(
        serverWith('rcs-fine', '&{esv.rcs.fine.key}'),
        serverWith('rcs-clear', CLEAR_KEY)
      );

      const result = await pullConnectorServersConfig({ state: newState() });

      expect(seen(requests)).toHaveLength(1);
      expect(result.fileSet.ownedFolders).toEqual(['sync/rcs']);
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: ID,
          message: expect.stringContaining(
            'The value of remoteConnectorServers[1].key is not written'
          ),
        },
      ]);
      expect(JSON.stringify(result)).not.toContain(CLEAR_KEY);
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

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('notice');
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

  it('says in the help that a pull writes a variable for a key in the clear, and never the value of one', () => {
    const text = helpOf('pullConnectorServersConfig')?.description ?? '';

    expect(text).toContain('key');
    expect(text).toContain(
      '${CONNECTOR_SERVERS_REMOTECONNECTORSERVERS_<NAME>_KEY}'
    );
    expect(text).toContain('never the value');
    expect(text).not.toMatch(/--|command line option/);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(connectorServersConfigType.pull).toBe(pullConnectorServersConfig);
    expect(connectorServersConfigType.push).toBe(pushConnectorServersConfig);
  });
});
