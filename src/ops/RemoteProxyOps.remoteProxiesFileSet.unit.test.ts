/**
 * Run tests
 *
 *        npm run test:only -- src/ops/RemoteProxyOps.remoteProxiesFileSet
 *
 * What is true of the remote proxies as a file set, and of nothing else:
 *
 * - The pull gives one file for each remote proxy, `remote-proxies/<name>.json` (`_rev` kept, the modified properties left out,
 *   the keys in order, every `${` escaped), and owns the folder `remote-proxies` unless a proxy of the tenant could not be written.
 *   The golden folder is what a pull must write for three sample proxies, byte for byte; its files were derived by a script that
 *   does not use the code under test.
 * - A secret is never written in the clear and never makes the pull refuse the proxy: a text that is not empty and not a
 *   reference at one of the member names that hold a secret at any depth, a reference with a default, and an encrypted
 *   value of the closed shape at any depth are replaced by a reference to an ESV, `&{esv.remote.proxy.<name>.<place>}`, and
 *   each reference is one `notice` finding of the proxy that never holds the value. A reference without a default, `null`, an
 *   empty text and a member that is absent stay and make no finding. A proxy whose receiving tenant is addressed with a
 *   written-out host is kept as it is and gets one `notice`.
 * - A name that a remote proxy cannot have is a `refused` finding, the proxy is not written, and the pull owns no folder.
 * - The pull sends the one request of `readRemoteProxies`.
 * - The push reads the files in the order of their paths and writes each proxy with `updateRemoteProxy`: one
 *   `PUT config/external.idm/<name>` in the order of the ids, with no read first and no delete. Each file is checked on its own
 *   (the name, the type of authentication, the address), and a file that does not pass is the error of its own outcome and sends
 *   no request while the others are written. A failed write keeps no request.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frodo, FrodoLib } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  mergeRemoteProxiesConfig,
  pullRemoteProxiesConfig,
  pushRemoteProxiesConfig,
  readRemoteProxies,
  remoteProxiesConfigType,
  splitRemoteProxiesConfig,
  updateRemoteProxy,
} from './RemoteProxyOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/remote-proxies', import.meta.url)
);
const FOLDER = 'remote-proxies';
/** The one request of a pull: the config entities whose id starts with `external.idm/`. */
const LIST_URL =
  "GET /openidm/config?_queryFilter=_id%20sw%20'external.idm%2F'";
const PUT = 'PUT /openidm/config/external.idm';

/** The secrets of the golden proxies, which no file and no finding may hold. */
const CLEAR = 'sample-clear-secret-matrix';
const CIPHER = 'c2FtcGxlLWNpcGhlci1kYXRhLXByb3h5';

/** The proxies as the tenant answers: the entities of the golden folder. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/**
 * The ESVs that the golden files and the tests of the push name, which a push asks the tenant for before it writes a proxy that
 * names one (the lists of the ESVs are read once).
 */
const ESV_IDS = [
  'esv-remote-proxy-matrix-password',
  'esv-remote-proxy-zion-clientsecret',
  'esv-remote-proxy-zion-password',
  'esv-trinity-proxy-secret',
  'esv-trinity-proxy-token',
  'esv-trinity-proxy-url',
  'esv-zion-proxy-host',
  'esv-zion-proxy-secret',
  'esv-zion-proxy-token',
  'esv-zion-proxy-url',
];
const ESV_READS = ['GET /environment/variables', 'GET /environment/secrets'];

/** A bearer proxy as the tenant has it, with the members given. */
const proxy = (
  name: string,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: `external.idm/${name}`,
  _rev: '-1',
  authType: 'bearer',
  clientId: 'zion-proxy',
  clientSecret: '&{esv.zion.proxy.secret}',
  enabled: true,
  instanceUrl: '&{esv.zion.proxy.url}',
  tokenEndpoint: '&{esv.zion.proxy.token}',
  ...more,
});

/** An encrypted value of the closed shape that IDM writes. */
const encrypted = (data = CIPHER) => ({
  $crypto: {
    type: 'x-simple-encryption',
    value: {
      cipher: 'AES/CBC/PKCS5Padding',
      data,
      iv: 'c2FtcGxlLWl2',
      keySize: 16,
      mac: 'c2FtcGxlLW1hYw==',
      purpose: 'idm.config.encryption',
      salt: 'c2FtcGxlLXNhbHQ=',
      stableId: 'openidm-sym-default',
    },
  },
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The sentence of a notice for a secret. */
const noticeOf = (place: string, reference: string): string =>
  `The value of ${place} is not written: the file has the reference ${reference} in its place. An ESV with that name must hold the value before a push, which writes the reference as it is.`;

/** The sentence of a notice for a written-out host. */
const hostNoticeOf = (members: string): string =>
  `The host of ${members} is written out in the file, so the file goes to that host on every tenant that it is pushed to. A reference to an ESV in the place of the host, as in https://&{esv.<name>}/openidm/, lets each tenant supply its own.`;

describe('splitRemoteProxiesConfig', () => {
  it('gives the golden file set, byte for byte: one file for each proxy, the secrets replaced, and the folder `remote-proxies` owned', () => {
    const result = splitRemoteProxiesConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('says in one `notice` finding of the proxy for each reference that it made, and one for a written-out host: the place and the reference, never the value', () => {
    const { findings } = splitRemoteProxiesConfig(entities());

    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'external.idm/matrix',
        message: noticeOf('password', '&{esv.remote.proxy.matrix.password}'),
      },
      {
        kind: 'notice',
        id: 'external.idm/matrix',
        message: hostNoticeOf('instanceUrl'),
      },
      {
        kind: 'notice',
        id: 'external.idm/zion',
        message: noticeOf(
          'clientSecret',
          '&{esv.remote.proxy.zion.clientsecret}'
        ),
      },
    ]);
  });

  it('never writes a secret in the clear: no file and no finding holds the text, the encrypted data or a piece of it', () => {
    const result = splitRemoteProxiesConfig(entities());

    const everything = JSON.stringify(result);
    expect(everything).not.toContain(CLEAR);
    expect(everything).not.toContain(CIPHER);
    expect(everything).not.toContain('$crypto');
    // the reference that was already there stays
    expect(everything).toContain('&{esv.trinity.proxy.secret}');
  });

  it.each([
    'key',
    'secret',
    'password',
    'sharedKey',
    'clientSecret',
    'apiKey',
    'accessToken',
    'bindPassword',
    'keyStorePassword',
    'ldapPassword',
    'privateKey',
    'token',
  ])(
    'replaces the member %s, at the top and deeper, whether it holds a text, a reference with a default or an encrypted value',
    (name) => {
      const word = name.toLowerCase();
      for (const value of [
        CLEAR,
        `&{esv.zion.${word}|${CLEAR}}`,
        encrypted(),
      ]) {
        const { fileSet, findings } = splitRemoteProxiesConfig([
          proxy('zion', {
            [name]: value,
            nested: { list: [{ [name]: value }] },
          }),
        ]);

        const data = JSON.parse(fileSet.files[0].content);
        expect(data[name]).toBe(`&{esv.remote.proxy.zion.${word}}`);
        expect(data.nested.list[0][name]).toBe(
          `&{esv.remote.proxy.zion.nested.list.0.${word}}`
        );
        expect(JSON.stringify(fileSet)).not.toContain(CLEAR);
        expect(JSON.stringify(fileSet)).not.toContain(CIPHER);
        // one for the member at the top and one for the member deeper
        expect(findings.filter(({ kind }) => kind === 'notice')).toHaveLength(
          2
        );
      }
    }
  );

  it('leaves a reference without a default, null, an empty text, a boolean and a member that is absent as they are, and says nothing', () => {
    const members = {
      clientSecret: '&{esv.zion.secret}',
      password: null,
      key: '',
      sharedKey: false,
    };
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('zion', members),
    ]);

    expect(findings).toEqual([]);
    expect(JSON.parse(fileSet.files[0].content)).toMatchObject(members);
  });

  it('gives the proxy no file when a member that is called like a secret holds a number, which no variable can stand for', () => {
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('zion', { secret: 7 }),
    ]);

    expect(fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(findings).toEqual([
      {
        kind: 'refused',
        id: 'external.idm/zion',
        message:
          'No file is written for it: the value of secret is a number, and a variable cannot stand for a secret that is a number.',
      },
    ]);
  });

  it.each([
    ['a list of texts', [CLEAR], ['&{esv.remote.proxy.zion.clientsecret.0}']],
    [
      'an object that holds a text',
      { value: CLEAR },
      { value: '&{esv.remote.proxy.zion.clientsecret.value}' },
    ],
    [
      'a list of objects that hold a text',
      [{ clear: CLEAR }],
      [{ clear: '&{esv.remote.proxy.zion.clientsecret.0.clear}' }],
    ],
    [
      'an envelope of encryption with a member beside it',
      { ...encrypted(), clear: CLEAR },
      '&{esv.remote.proxy.zion.clientsecret}',
    ],
    [
      'an envelope of encryption with a member too many',
      { $crypto: { ...encrypted().$crypto, clear: CLEAR } },
      '&{esv.remote.proxy.zion.clientsecret}',
    ],
    [
      'an envelope of encryption with a value that holds a list',
      { $crypto: { type: 'x', value: { data: 'd', clear: [CLEAR] } } },
      '&{esv.remote.proxy.zion.clientsecret}',
    ],
  ])(
    'never leaves a clear text in a member that is called like a secret and holds %s: every text in it is replaced',
    (_words, value, expected) => {
      const { fileSet, findings } = splitRemoteProxiesConfig([
        proxy('zion', { clientSecret: value }),
      ]);

      expect(JSON.parse(fileSet.files[0].content).clientSecret).toEqual(
        expected
      );
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every(({ kind }) => kind === 'notice')).toBe(true);
      expect(JSON.stringify({ fileSet, findings })).not.toContain(CLEAR);
    }
  );

  it('finds an object that has $crypto as a member at any depth and under any name, in the closed shape or not', () => {
    const open = { $crypto: { type: 'x', value: { data: 'd' }, extra: 1 } };
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('zion', {
        nested: { deeper: [{ credential: encrypted() }] },
        loose: open,
      }),
    ]);

    expect(findings.map(({ message }) => message)).toEqual([
      noticeOf('loose', '&{esv.remote.proxy.zion.loose}'),
      noticeOf(
        'nested.deeper[0].credential',
        '&{esv.remote.proxy.zion.nested.deeper.0.credential}'
      ),
    ]);
    const data = JSON.parse(fileSet.files[0].content);
    expect(data.nested.deeper[0].credential).toBe(
      '&{esv.remote.proxy.zion.nested.deeper.0.credential}'
    );
    // not the closed shape (a member too many): it is the envelope of IDM all the same, and nothing of it stays
    expect(data.loose).toBe('&{esv.remote.proxy.zion.loose}');
  });

  it('gives two secrets that would have one name two names: the later one has the checksum of its original text, whatever order the tenant answered in', () => {
    const entries = [
      proxy('zion-eu', { clientSecret: CLEAR }),
      proxy('zion.eu', { clientSecret: CLEAR }),
    ];

    for (const answered of [entries, [...entries].reverse()]) {
      const { fileSet } = splitRemoteProxiesConfig(answered);

      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/zion-eu.json`,
        `${FOLDER}/zion.eu.json`,
      ]);
      expect(
        fileSet.files.map((f) => JSON.parse(f.content).clientSecret)
      ).toEqual([
        '&{esv.remote.proxy.zion.eu.clientsecret}',
        // the SHA-256 of ["remote.proxy","zion.eu","clientSecret"] as UTF-16, first 8 characters
        '&{esv.remote.proxy.zion.eu.clientsecret.1c375e8f}',
      ]);
    }
  });

  it('cuts a reference that is longer than 100 characters and ends it with the checksum of the whole name', () => {
    const { fileSet } = splitRemoteProxiesConfig([
      proxy('x'.repeat(100), { clientSecret: CLEAR }),
    ]);

    const reference = JSON.parse(fileSet.files[0].content).clientSecret;
    expect(reference).toBe(`&{esv.remote.proxy.${'x'.repeat(74)}.ab5acd47}`);
    expect(reference.slice(2, -1)).toHaveLength(100);
  });

  describe('the address of the receiving tenant', () => {
    const noticesOf = (more: Record<string, unknown>) =>
      splitRemoteProxiesConfig([proxy('zion', more)]).findings.map(
        ({ message }) => message
      );

    it('has one notice for a proxy whose `instanceUrl` or `tokenEndpoint` has the host written out, naming the members and no value', () => {
      expect(
        noticesOf({ instanceUrl: 'https://matrix.example.com/openidm/' })
      ).toEqual([hostNoticeOf('instanceUrl')]);
      expect(
        noticesOf({
          tokenEndpoint: 'https://matrix.example.com/am/oauth2/access_token',
        })
      ).toEqual([hostNoticeOf('tokenEndpoint')]);
      expect(
        noticesOf({
          instanceUrl: 'https://matrix.example.com/openidm/',
          tokenEndpoint: 'https://matrix.example.com/am/oauth2/access_token',
        })
      ).toEqual([hostNoticeOf('instanceUrl and tokenEndpoint')]);
    });

    it('has none when the host is a reference to an ESV, whole or in the host part, and the proxy is kept as it is either way', () => {
      expect(
        noticesOf({
          instanceUrl: 'https://&{esv.zion.host}/openidm/',
          tokenEndpoint: '&{esv.zion.token}',
        })
      ).toEqual([]);
      const { fileSet } = splitRemoteProxiesConfig([
        proxy('zion', { instanceUrl: 'https://matrix.example.com/openidm/' }),
      ]);
      expect(JSON.parse(fileSet.files[0].content).instanceUrl).toBe(
        'https://matrix.example.com/openidm/'
      );
    });
  });

  it('refuses a name that a remote proxy cannot have, writes the others and owns no folder, with no id in the message', () => {
    const bad = ['bad name', 'x:y', '-x', '.x', 'x'.repeat(101), 'a~b', 'é'];
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('zion'),
      ...bad.map((name) => proxy(name)),
    ]);

    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/zion.json`]);
    expect(findings.map(({ kind }) => kind)).toEqual(bad.map(() => 'refused'));
    for (const finding of findings) {
      expect(finding.message).toBe(
        'its name is not a name that a remote proxy can have'
      );
    }
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('gives the findings in the order of the ids, the refused names among the findings of the engine', () => {
    const { findings } = splitRemoteProxiesConfig([
      proxy('zion'),
      proxy('Zion'),
      proxy('x:y'),
      proxy('bad name'),
      { name: 'no id' },
    ]);

    // the entry without an id first, then the others by id
    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', undefined],
      ['refused', 'external.idm/bad name'],
      ['refused', 'external.idm/x:y'],
      ['collision', 'external.idm/zion'],
    ]);
  });

  it('owns no folder when a proxy could not be written for any reason: no id, a collision, an id that is not one name; and still owns it for a notice or an entry of another type', () => {
    for (const bad of [
      { name: 'no id' },
      proxy('Zion'),
      proxy('a/b'),
      proxy('${X}'),
    ]) {
      const { fileSet, findings } = splitRemoteProxiesConfig([
        proxy('zion'),
        bad,
      ]);

      expect(findings.length).toBeGreaterThan(0);
      expect(fileSet.ownedFolders).toEqual([]);
    }
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('zion', { password: CLEAR }),
      { _id: 'external.idm.other/x' },
    ]);
    expect(findings.map(({ kind }) => kind).sort()).toEqual([
      'not-of-type',
      'notice',
    ]);
    expect(fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('gives the folder of two names that differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitRemoteProxiesConfig([
      proxy('Zion'),
      proxy('zion'),
    ]);

    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/Zion.json`]);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'external.idm/zion',
        firstId: 'external.idm/Zion',
        message: 'another object has the same file name',
      },
    ]);
  });

  it('keeps `_rev`, leaves out the modified properties at every depth, writes the keys in order and escapes every `${`', () => {
    const { fileSet } = splitRemoteProxiesConfig([
      proxy('zion', {
        note: 'cost ${X}',
        lastChangedBy: 'someone',
        nested: { createdBy: 'someone', b: 1, a: 2 },
      }),
    ]);

    expect(fileSet.files[0].content).toBe(
      jsonText({
        _id: 'external.idm/zion',
        _rev: '-1',
        authType: 'bearer',
        clientId: 'zion-proxy',
        clientSecret: '&{esv.zion.proxy.secret}',
        enabled: true,
        instanceUrl: '&{esv.zion.proxy.url}',
        nested: { a: 2, b: 1 },
        note: 'cost \\${X}',
        tokenEndpoint: '&{esv.zion.proxy.token}',
      })
    );
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` with its `_rev` and no envelope', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-proxies-'));
    try {
      const state = routedTenant({}).state;
      const source = proxy('zion', { lastChanged: 'x' });
      saveJsonToFile({
        data: source,
        filename: join(directory, 'zion.json'),
        includeMeta: false,
        keepRev: true,
        state,
      });

      const { fileSet } = splitRemoteProxiesConfig([source]);

      expect(fileSet.files).toEqual([
        {
          path: `${FOLDER}/zion.json`,
          content: readFileSync(join(directory, 'zion.json'), 'utf8'),
        },
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('does not change what it is given, and owns the folder, empty, when the tenant has no proxy', () => {
    const given = entities();
    const copy = structuredClone(given);

    splitRemoteProxiesConfig(given);

    expect(given).toEqual(copy);
    expect(splitRemoteProxiesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullRemoteProxiesConfig', () => {
  it('sends the one request of `readRemoteProxies`, the list of the config entities, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readRemoteProxies({ state: reference.state });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullRemoteProxiesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, with the notices and nothing else', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullRemoteProxiesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'notice',
      'notice',
      'notice',
    ]);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
    expect(JSON.stringify(result)).not.toContain(CIPHER);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(
      pullRemoteProxiesConfig({ state: tenant.state })
    ).rejects.toThrow('Error reading remote proxies');
  });

  it.each([
    ['an object that holds no result', {}],
    ['a list', []],
    ['a text', '<html>bad gateway</html>'],
    ['a result that is not a list', { result: {} }],
  ])(
    'rejects for an answer that is %s and not a page of a list: no file set is made for it, as one that owns the folder and holds nothing would let a cleaning consumer remove every proxy',
    async (_name, data) => {
      const tenant = routedTenant({ [LIST_URL]: { data } });

      const rejection = await pullRemoteProxiesConfig({
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the remote proxies: the answer of the tenant holds no list'
      );
    }
  );
});

describe('mergeRemoteProxiesConfig', () => {
  it('reads the files in the order of their paths, with the id that the file holds and never the name of the file, and fills the placeholders', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('HOST', 'zion.example.com');

    const reads = await mergeRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/b.json`]: jsonText(proxy('renamed')),
        [`${FOLDER}/a.json`]: jsonText(
          proxy('zion', { instanceUrl: 'https://${HOST}/openidm/' })
        ),
      }),
      state: tenant.state,
    });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      ['external.idm/zion', `${FOLDER}/a.json`],
      ['external.idm/renamed', `${FOLDER}/b.json`],
    ]);
    expect((reads[0].object as { instanceUrl: string }).instanceUrl).toBe(
      'https://zion.example.com/openidm/'
    );
  });

  it('lists the one folder and reads the `.json` files of it, and nothing else', async () => {
    const { reader, asked } = countingReader({
      [`${FOLDER}/a.json`]: jsonText(proxy('a')),
      [`${FOLDER}/notes.txt`]: 'not read',
      'sync/connectors/c.json': '{}',
    });

    await mergeRemoteProxiesConfig({ reader, state: routedTenant({}).state });

    expect(asked.listed).toEqual([FOLDER]);
    expect(asked.read).toEqual([`${FOLDER}/a.json`]);
  });

  it('refuses a file whose id is not an id of a remote proxy, with the path in the message and no id', async () => {
    const reads = await mergeRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/1.json`]: jsonText({ _id: 'endpoint/zion' }),
        [`${FOLDER}/2.json`]: jsonText({ _id: 'external.idm/a/b' }),
        [`${FOLDER}/3.json`]: jsonText({ _id: 'external.idm/${X}' }),
        [`${FOLDER}/4.json`]: jsonText({ name: 'no id' }),
        [`${FOLDER}/5.json`]: jsonText(proxy('same')),
        [`${FOLDER}/6.json`]: jsonText(proxy('same')),
      }),
      state: routedTenant({}).state,
    });

    expect(reads.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      false,
      true,
    ]);
    for (const read of reads.filter(({ error }) => error)) {
      expect(read.id).toBe(read.path);
      expect(everythingOf(read.error)).not.toMatch(
        /endpoint|idm\/a|\$\{X\}|no id/
      );
    }
    expect(reads[5].error?.message).toContain(`${FOLDER}/5.json`);
  });
});

describe('pushRemoteProxiesConfig', () => {
  const routes = { ...esvListRoutes(ESV_IDS), 'PUT *': { data: {} } };
  /** A tenant that holds the ESVs of the files and whose token reads them. */
  const tenantOf = (answers: Record<string, unknown> = routes) =>
    routedTenant(answers as typeof routes, { scope: SCOPE_WITH_ESV_READ });
  /** The requests that write, and the lines that say so. */
  const puts = (tenant: ReturnType<typeof routedTenant>) =>
    tenant.requests().filter(({ method }) => method === 'PUT');
  const putLines = (tenant: ReturnType<typeof routedTenant>) =>
    tenant.seen().filter((line) => line.startsWith('PUT '));
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('sends the update request of each proxy of the golden folder, in the order of the ids, with the file as the body: the requests of `updateRemoteProxy`, and no read of a configuration before', async () => {
    const reference = routedTenant(routes);
    for (const file of Object.values(goldenFiles())) {
      const data = JSON.parse(file);
      await updateRemoteProxy({
        proxyId: data._id.split('/')[1],
        proxyData: data,
        state: reference.state,
      });
    }
    const tenant = tenantOf();

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'external.idm/matrix' },
      { id: 'external.idm/trinity' },
      { id: 'external.idm/zion' },
    ]);
    // the proxies of the golden folder name ESVs, so the lists of the ESVs are read once, before the first write
    expect(tenant.seen()).toEqual([
      ...ESV_READS,
      `${PUT}/matrix`,
      `${PUT}/trinity`,
      `${PUT}/zion`,
    ]);
    expect(puts(tenant)).toEqual(reference.requests());
    expect(puts(tenant).map(bodyOf)).toEqual(
      Object.values(goldenFiles()).map((file) => JSON.parse(file))
    );
  });

  it('writes a reference, a text and an encrypted value as the file holds them, with no request more than the lists of the ESVs that the reference names, and nothing refused', async () => {
    const tenant = tenantOf();
    const members = {
      clientSecret: encrypted(),
      password: '&{esv.remote.proxy.zion.password}',
      key: 'a text',
      secret: `&{esv.zion.secret|${CLEAR}}`,
    };

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/zion.json`]: jsonText(proxy('zion', members)),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'external.idm/zion' }]);
    expect(tenant.seen()).toEqual([...ESV_READS, `${PUT}/zion`]);
    expect(bodyOf(puts(tenant)[0])).toMatchObject(members);
  });

  it('checks each file on its own and sends no request for one that does not pass, while the others are written: the type of authentication, a missing member, an address with no trailing slash', async () => {
    const tenant = tenantOf();

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: jsonText(proxy('a', { authType: 'digest' })),
        [`${FOLDER}/b.json`]: jsonText(proxy('b')),
        [`${FOLDER}/c.json`]: jsonText(proxy('c', { clientId: undefined })),
        [`${FOLDER}/d.json`]: jsonText(
          proxy('d', { instanceUrl: 'https://zion.example.com/openidm' })
        ),
        [`${FOLDER}/e.json`]: jsonText(proxy('e')),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['external.idm/a', true],
      ['external.idm/b', false],
      ['external.idm/c', true],
      ['external.idm/d', true],
      ['external.idm/e', false],
    ]);
    expect(putLines(tenant)).toEqual([`${PUT}/b`, `${PUT}/e`]);
  });

  it('refuses a name that a remote proxy cannot have before any request: the name is part of the request path, and IDM cannot read such an entity back', async () => {
    const tenant = tenantOf();

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: jsonText(proxy('bad name')),
        [`${FOLDER}/b.json`]: jsonText(proxy('x:y')),
        [`${FOLDER}/c.json`]: jsonText(proxy('zion')),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      false,
    ]);
    expect(outcomes[0].error?.message).toBe(
      'Error processing external.idm/bad name'
    );
    expect(everythingOf(outcomes[0].error)).toContain('is not allowed');
    expect(putLines(tenant)).toEqual([`${PUT}/zion`]);
  });

  it('fills the placeholders of the file with the values of the state', async () => {
    const tenant = tenantOf();
    tenant.state.setEnv('HOST', 'zion.example.com');

    await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/zion.json`]: jsonText(
          proxy('zion', { instanceUrl: 'https://${HOST}/openidm/' })
        ),
      }),
      state: tenant.state,
    });

    expect(bodyOf(puts(tenant)[0]).instanceUrl).toBe(
      'https://zion.example.com/openidm/'
    );
  });

  it('gives one outcome for each file; a file that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = tenantOf();

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/b.json`]: jsonText(proxy('zion')),
        [`${FOLDER}/a.json`]: '{ not json',
        [`${FOLDER}/c.json`]: jsonText({ _id: 'endpoint/zion' }),
        [`${FOLDER}/d.json`]: jsonText({ _id: 'external.idm/${X}' }),
        [`${FOLDER}/e.json`]: jsonText(proxy('e', { a: '${NOT_SET}' })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['external.idm/zion', false],
      [`${FOLDER}/a.json`, true],
      [`${FOLDER}/c.json`, true],
      [`${FOLDER}/d.json`, true],
      [`${FOLDER}/e.json`, true],
    ]);
    expect(putLines(tenant)).toEqual([`${PUT}/zion`]);
  });

  it('is the error of the outcome of a proxy that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = tenantOf({
      ...routes,
      [`${PUT}/abc`]: { status: 500, data: { message: 'broken' } },
    });

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf({
        [`${FOLDER}/abc.json`]: jsonText(proxy('abc')),
        [`${FOLDER}/zed.json`]: jsonText(proxy('zed')),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'external.idm/zed' });
  });

  it('sends nothing when the token has not the scope of IDM, and every outcome is an error', async () => {
    const tenant = routedTenant(routes, { scope: 'fr:am:*' });

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives nothing for a file set that has no folder of proxies, and rejects when the reader cannot list the folder', async () => {
    const tenant = tenantOf();

    expect(
      await pushRemoteProxiesConfig({
        reader: readerOf({}),
        state: tenant.state,
      })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    await expect(
      pushRemoteProxiesConfig({
        reader: {
          listDirectory: async () => {
            throw new Error('gone');
          },
          readFile: async () => undefined,
        },
        state: tenant.state,
      })
    ).rejects.toThrow(`Error listing the folder ${FOLDER}`);
  });
});

describe('a pull then a push', () => {
  it('sends the reference where the secret was, and the secret never: the file that a pull wrote is what a push reads', async () => {
    const pulled = splitRemoteProxiesConfig(entities());
    const tenant = routedTenant(
      { ...esvListRoutes(ESV_IDS), 'PUT *': { data: {} } },
      { scope: SCOPE_WITH_ESV_READ }
    );

    const outcomes = await pushRemoteProxiesConfig({
      reader: readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const bodies = tenant
      .requests()
      .filter(({ method }) => method === 'PUT')
      .map((request) => request.body);
    expect(JSON.stringify(bodies)).not.toContain(CLEAR);
    expect(JSON.stringify(bodies)).not.toContain(CIPHER);
    expect(bodies[0]).toMatchObject({
      password: '&{esv.remote.proxy.matrix.password}',
    });
    expect(bodies[2]).toMatchObject({
      clientSecret: '&{esv.remote.proxy.zion.clientsecret}',
    });
  });
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = routedTenant(
      {
        [LIST_URL]: { data: { result: entities() } },
        ...esvListRoutes(ESV_IDS),
        'PUT *': { data: {} },
      },
      { scope: SCOPE_WITH_ESV_READ }
    );
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    return { library, tenant };
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, the golden file set', async () => {
    const { library, tenant } = instance();

    const result = await library.idm.remoteProxy.pullRemoteProxiesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the update request of each proxy', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.idm.remoteProxy.pushRemoteProxiesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(tenant.seen()).toEqual([
      ...ESV_READS,
      `${PUT}/matrix`,
      `${PUT}/trinity`,
      `${PUT}/zion`,
    ]);
  });

  it('takes the reader and a selection: the push has no result callback, in the code and in the generated help', () => {
    expect(
      instance().library.idm.remoteProxy.pushRemoteProxiesConfig.length
    ).toBe(2);
    expect(
      helpOf('pushRemoteProxiesConfig')?.params.map((p) => p.name)
    ).toEqual(['reader', 'select']);
    expect(helpOf('pushRemoteProxiesConfig')?.signature).toBe(
      'pushRemoteProxiesConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(
      helpOf('pullRemoteProxiesConfig')?.params.map((p) => p.name)
    ).toEqual(['select']);
    expect(helpOf('pullRemoteProxiesConfig')?.signature).toBe(
      'pullRemoteProxiesConfig(select?: ObjectSelector): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, no split or merge on the facade, and no word of the command line in the help', () => {
    const names = facadePaths(frodo).filter((path) =>
      /RemoteProxiesConfig$/.test(path)
    );

    expect(names.sort()).toEqual([
      'idm.remoteProxy.pullRemoteProxiesConfig',
      'idm.remoteProxy.pushRemoteProxiesConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)RemoteProxiesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of ['pullRemoteProxiesConfig', 'pushRemoteProxiesConfig']) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'idm.remoteProxy.pullRemoteProxiesConfig',
    'idm.remoteProxy.pushRemoteProxiesConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud only, and bounded', () => {
    expect(remoteProxiesConfigType).toEqual({
      key: 'remote-proxies',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 200,
      importOrder: 180,
      volume: 'bounded',
      pull: pullRemoteProxiesConfig,
      push: pushRemoteProxiesConfig,
      secrets: 'replace',
    });
  });
});
