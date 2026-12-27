/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConnectorOps.connectorDefinitionsFileSet
 *
 * What is true of the connector definitions as a file set, and of nothing else:
 *
 * - The pull gives one file for each connector definition, `sync/connectors/<name>.json` (`_rev` kept, the modified properties
 *   left out, the keys in order, every `${` escaped), and owns the folder `sync/connectors`. The golden folder is what a pull must
 *   write for two sample connectors, byte for byte; its files were derived by a script that does not use the code under test.
 * - A secret is never written in the clear and never makes the pull refuse the connector: a text that is not empty and not a
 *   reference at one of the member names that hold a secret below `configurationProperties`, a reference with a default, and
 *   an encrypted value of the closed shape at any depth are replaced by a reference to an ESV,
 *   `&{esv.connector.<name>.<place>}`, and each reference is one `notice` finding of the connector that never holds the
 *   value. A reference without a default, `null`, an empty text and a member that is absent stay as they are and make no
 *   finding.
 * - The pull sends the one request of `readConnectors`, the list of the config entities whose id starts with
 *   `provisioner.openicf`; the entity of the connector servers is not a connector definition and is not read as one.
 * - The push reads the files in the order of their paths and writes each connector with one `PUT config/provisioner.openicf/<name>`
 *   in the order of the ids, with no read first and no delete. A reference, a text and an encrypted value are written as the file
 *   holds them. A file that cannot be used, or holds the id of something else, is the error of its own outcome and sends no
 *   request; a failed write keeps no request.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording; the one folder that is written is a temporary folder
 * that the test removes. The sample host is `https://openam-matrix.example.com/am`.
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
import {
  connectorDefinitionsConfigType,
  mergeConnectorDefinitionsConfig,
  pullConnectorDefinitionsConfig,
  pushConnectorDefinitionsConfig,
  readConnectors,
  splitConnectorDefinitionsConfig,
  updateConnector,
} from './ConnectorOps';
import { FrodoError } from './FrodoError';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/connector-definitions', import.meta.url)
);
const FOLDER = 'sync/connectors';
/** The one request of a pull: the config entities whose id starts with `provisioner.openicf`. */
const LIST_URL =
  "GET /openidm/config?_queryFilter=_id%20sw%20'provisioner.openicf'";
const PUT = 'PUT /openidm/config/provisioner.openicf';

/** The secrets of the golden connector, which no file and no finding may hold. */
const CLEAR = 'sample-clear-secret-zion';
const CIPHER = 'c2FtcGxlLWNpcGhlci1kYXRhLXppb24=';

/**
 * The ESVs that the golden files and the tests of the push name, which a push asks the tenant for before it writes a connector that
 * names one (the lists of the ESVs are read once).
 */
const ESV_IDS = [
  'esv-connector-zion-clientsecret',
  'esv-connector-zion-password',
  'esv-zion-shared-key',
];
const ESV_READS = ['GET /environment/variables', 'GET /environment/secrets'];

/** The connectors as the tenant answers: the entities of the golden folder. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A connector as the tenant has it, with the properties given. */
const connector = (
  name: string,
  properties: Record<string, unknown> = {},
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: `provisioner.openicf/${name}`,
  _rev: '-1',
  enabled: true,
  configurationProperties: {
    serverUrl: 'https://zion.example.com',
    ...properties,
  },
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

/** The paths of the files of a file set, in order. */
const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The one file of a set that holds one connector, as data. */
const dataOf = (fileSet: { files: { content: string }[] }) =>
  JSON.parse(fileSet.files[0].content);

/** The sentence of a notice for a secret. */
const noticeOf = (place: string, reference: string): string =>
  `The value of ${place} is not written: the file has the reference ${reference} in its place. An ESV with that name must hold the value before a push, which writes the reference as it is.`;

describe('splitConnectorDefinitionsConfig', () => {
  it('gives the golden file set, byte for byte: one file for each connector, the secrets replaced, and the folder `sync/connectors` owned', () => {
    const result = splitConnectorDefinitionsConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('says in one `notice` finding of the connector for each reference that it made: where the value was and the reference, never the value', () => {
    const { findings } = splitConnectorDefinitionsConfig(entities());

    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'provisioner.openicf/zion',
        message: noticeOf(
          'configurationProperties.clientSecret',
          '&{esv.connector.zion.clientsecret}'
        ),
      },
      {
        kind: 'notice',
        id: 'provisioner.openicf/zion',
        message: noticeOf(
          'configurationProperties.password',
          '&{esv.connector.zion.password}'
        ),
      },
    ]);
  });

  it('never writes a secret in the clear: no file and no finding holds the text, the encrypted data or a piece of it', () => {
    const result = splitConnectorDefinitionsConfig(entities());

    const everything = JSON.stringify(result);
    expect(everything).not.toContain(CLEAR);
    expect(everything).not.toContain(CIPHER);
    expect(everything).not.toContain('$crypto');
    // the reference that was already there stays, and so do the members that hold no secret
    const text = result.fileSet.files.map((file) => file.content).join('');
    expect(text).toContain('&{esv.zion.shared.key}');
    expect(text).toContain('"proxyPassword": null');
    expect(text).toContain('"headerPassword": "password"');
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
    'proxyPassword',
    'httpProxyPassword',
    'trustStorePassword',
    'alternateKeyStorePassword',
    'clientCertPassword',
    'domainConnectPassword',
    'keyPassword',
    'passphrase',
    'credentials',
    'customSensitiveConfiguration',
    'secretKey',
    'secretAccessKey',
    'refreshToken',
    'authToken',
    'bearerToken',
    'OAuthClientSecret',
    'OAuthRefreshToken',
    'adminApiKey',
    'aicClientPrivateKey',
    'jwtKey',
    'jwtPem',
    'toolsInventoryUrl',
  ])(
    'replaces the member %s below the properties, whether it holds a text, a reference with a default or an encrypted value',
    (name) => {
      const word = name.toLowerCase();
      for (const value of [
        CLEAR,
        `&{esv.zion.${word}|${CLEAR}}`,
        encrypted(),
      ]) {
        const { fileSet, findings } = splitConnectorDefinitionsConfig([
          connector('zion', { [name]: value }),
        ]);

        expect(dataOf(fileSet).configurationProperties[name]).toBe(
          `&{esv.connector.zion.${word}}`
        );
        expect(JSON.stringify(fileSet)).not.toContain(CLEAR);
        expect(JSON.stringify(fileSet)).not.toContain(CIPHER);
        expect(findings).toHaveLength(1);
        expect(findings[0].kind).toBe('notice');
      }
    }
  );

  it('takes the names in any case and with or without an underscore or a hyphen, and no other name', () => {
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('zion', {
        Client_Secret: CLEAR,
        'shared-key': CLEAR,
        PASSWORD: CLEAR,
        API_KEY: CLEAR,
        'access-token': CLEAR,
        Token: CLEAR,
        headerPassword: CLEAR,
        tokenEndpoint: CLEAR,
        privateKeyId: CLEAR,
      }),
    ]);

    expect(findings).toHaveLength(6);
    // a name that only holds one of the names is not one of them: nothing is guessed from a part of a name
    expect(dataOf(fileSet).configurationProperties).toMatchObject({
      headerPassword: CLEAR,
      tokenEndpoint: CLEAR,
      privateKeyId: CLEAR,
    });
  });

  it('leaves a reference without a default, null, an empty text, a boolean and a member that is absent as they are, and says nothing', () => {
    const properties = {
      password: '&{esv.zion.password}',
      key: null,
      secret: '',
      clientSecret: false,
    };
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('zion', properties),
    ]);

    expect(findings).toEqual([]);
    expect(dataOf(fileSet).configurationProperties).toEqual({
      ...properties,
      serverUrl: 'https://zion.example.com',
    });
  });

  it.each([
    ['a list of texts', [CLEAR], ['&{esv.connector.zion.password.0}']],
    [
      'an object that holds a text',
      { value: CLEAR },
      { value: '&{esv.connector.zion.password.value}' },
    ],
    [
      'a list of objects that hold a text',
      [{ clear: CLEAR }],
      [{ clear: '&{esv.connector.zion.password.0.clear}' }],
    ],
    [
      'an envelope of encryption with a member beside it',
      { ...encrypted(), clear: CLEAR },
      '&{esv.connector.zion.password}',
    ],
    [
      'an envelope of encryption with a member too many',
      { $crypto: { ...encrypted().$crypto, clear: CLEAR } },
      '&{esv.connector.zion.password}',
    ],
    [
      'an envelope of encryption with a value that holds a list',
      { $crypto: { type: 'x', value: { data: 'd', clear: [CLEAR] } } },
      '&{esv.connector.zion.password}',
    ],
  ])(
    'never leaves a clear text in a member that is called like a secret and holds %s: every text in it is replaced',
    (_words, value, expected) => {
      const { fileSet, findings } = splitConnectorDefinitionsConfig([
        connector('zion', { password: value }),
      ]);

      expect(dataOf(fileSet).configurationProperties.password).toEqual(
        expected
      );
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every(({ kind }) => kind === 'notice')).toBe(true);
      expect(JSON.stringify({ fileSet, findings })).not.toContain(CLEAR);
    }
  );

  it('finds an object that has $crypto as a member at any depth and under any name, in the closed shape or not', () => {
    const open = { $crypto: { type: 'x', value: { data: 'd' }, extra: 1 } };
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector(
        'zion',
        { nested: { deeper: [{ credential: encrypted() }] }, loose: open },
        { topLevel: encrypted('Zm9v') }
      ),
    ]);

    expect(findings.map(({ message }) => message)).toEqual([
      noticeOf('configurationProperties.loose', '&{esv.connector.zion.loose}'),
      noticeOf(
        'configurationProperties.nested.deeper[0].credential',
        '&{esv.connector.zion.nested.deeper.0.credential}'
      ),
      noticeOf('topLevel', '&{esv.connector.zion.toplevel}'),
    ]);
    const data = dataOf(fileSet);
    expect(data.configurationProperties.nested.deeper[0].credential).toBe(
      '&{esv.connector.zion.nested.deeper.0.credential}'
    );
    expect(data.topLevel).toBe('&{esv.connector.zion.toplevel}');
    // not the closed shape (a member too many): it is the envelope of IDM all the same, and nothing of it stays
    expect(data.configurationProperties.loose).toBe(
      '&{esv.connector.zion.loose}'
    );
  });

  it('gives the connector no file when a member that is called like a secret holds a number, which no variable can stand for', () => {
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('zion', { sharedKey: 7 }),
    ]);

    expect(fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(findings).toEqual([
      {
        kind: 'refused',
        id: 'provisioner.openicf/zion',
        message:
          'No file is written for it: the value of configurationProperties.sharedKey is a number, and a variable cannot stand for a secret that is a number.',
      },
    ]);
  });

  it('counts the names of the references only below the properties of the connector: the schema of a property that is called password is no secret, and a member of the connector itself gets a variable', () => {
    const schema = {
      __ACCOUNT__: {
        properties: { password: { nativeName: 'password', type: 'string' } },
      },
    };
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector(
        'zion',
        {},
        { objectTypes: schema, password: 'not-a-property' }
      ),
    ]);

    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'provisioner.openicf/zion',
        message:
          'The value of password is not written: the file has ${CONNECTOR_DEFINITIONS_ZION_PASSWORD} in its place, and a push fills it from the variable of that name.',
      },
    ]);
    expect(dataOf(fileSet)).toMatchObject({
      objectTypes: schema,
      password: '${CONNECTOR_DEFINITIONS_ZION_PASSWORD}',
    });
  });

  it('writes the reference of a member that holds the secret of a name with a break in it with the words of the name: lower case letters and digits between dots', () => {
    const { fileSet } = splitConnectorDefinitionsConfig([
      connector('Zion_EU-2', { password: CLEAR }),
    ]);

    expect(dataOf(fileSet).configurationProperties.password).toBe(
      '&{esv.connector.zion.eu.2.password}'
    );
  });

  it('gives two secrets that would have one name two names: the later one has the checksum of its original text, whatever order the tenant answered in', () => {
    const entries = [
      connector('zion-eu', { clientSecret: CLEAR }),
      connector('zion.eu', { clientSecret: CLEAR }),
    ];

    for (const answered of [entries, [...entries].reverse()]) {
      const { fileSet, findings } = splitConnectorDefinitionsConfig(answered);

      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/zion-eu.json`,
        `${FOLDER}/zion.eu.json`,
      ]);
      expect(
        fileSet.files.map(
          (file) =>
            JSON.parse(file.content).configurationProperties.clientSecret
        )
      ).toEqual([
        '&{esv.connector.zion.eu.clientsecret}',
        // the SHA-256 of ["connector","zion.eu","configurationProperties","clientSecret"] as UTF-16, first 8 characters
        '&{esv.connector.zion.eu.clientsecret.0334c4f4}',
      ]);
      expect(findings).toHaveLength(2);
    }
  });

  it('cuts a reference that is longer than 100 characters and ends it with the checksum of the whole name', () => {
    const { fileSet } = splitConnectorDefinitionsConfig([
      connector('x'.repeat(120), { clientSecret: CLEAR }),
    ]);

    const reference = dataOf(fileSet).configurationProperties.clientSecret;
    expect(reference).toBe(`&{esv.connector.${'x'.repeat(77)}.6f71f8bb}`);
    expect(reference.slice(2, -1)).toHaveLength(100);
  });

  it('keeps `_rev`, leaves out the modified properties at every depth, writes the keys in order and escapes every `${`', () => {
    const { fileSet } = splitConnectorDefinitionsConfig([
      connector(
        'zion',
        { note: 'cost ${X}', lastChangedBy: 'someone' },
        { z: 1, a: 2, lastModifiedDate: 'yesterday', createdBy: 'someone' }
      ),
    ]);

    expect(fileSet.files[0].content).toBe(
      jsonText({
        _id: 'provisioner.openicf/zion',
        _rev: '-1',
        a: 2,
        configurationProperties: {
          note: 'cost \\${X}',
          serverUrl: 'https://zion.example.com',
        },
        enabled: true,
        z: 1,
      })
    );
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` with its `_rev` and no envelope', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-connectors-'));
    try {
      const state = routedTenant({}).state;
      const source = connector('zion', { retries: 3 }, { lastChanged: 'x' });
      saveJsonToFile({
        data: source,
        filename: join(directory, 'zion.json'),
        includeMeta: false,
        keepRev: true,
        state,
      });

      const { fileSet } = splitConnectorDefinitionsConfig([source]);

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

  it('leaves out what is not a connector definition with its reason: the entity of the connector servers is a notice, the others are refused with no id in the message, and the folder is not owned while one could not be written', () => {
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('zion'),
      { _id: 'provisioner.openicf.connectorinfoprovider' },
      connector('a/b'),
      connector('..'),
      connector('${X}'),
      { name: 'no id' },
      'not an object',
    ]);

    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/zion.json`]);
    expect(fileSet.ownedFolders).toEqual([]);
    expect(findings.map(({ kind, id }) => [kind, id]).sort()).toEqual([
      ['not-of-type', 'provisioner.openicf.connectorinfoprovider'],
      ['refused', 'provisioner.openicf/${X}'],
      ['refused', 'provisioner.openicf/..'],
      ['refused', 'provisioner.openicf/a/b'],
      ['unreadable', undefined],
      ['unreadable', undefined],
    ]);
    for (const { message } of findings) {
      expect(message).not.toMatch(/a\/b|\$\{X\}|connectorinfoprovider/);
    }
  });

  it.each([
    ['an entry that is not an object', ['not an object']],
    ['an entry with no id', [{ name: 'no id' }]],
    ['an id that is a number', [{ _id: 7 }]],
    ['an id that is not one name', [connector('a/b')]],
    [
      'two names that make one file name',
      [connector('Zion'), connector('zion')],
    ],
  ])(
    'does not own the folder when it could not write a connector of the tenant: %s, and a caller that cleans an owned folder cannot remove the file of that connector',
    (_words, extra) => {
      const { fileSet, findings } = splitConnectorDefinitionsConfig([
        connector('other'),
        ...extra,
      ]);

      expect(findings.length).toBeGreaterThan(0);
      expect(fileSet.ownedFolders).toEqual([]);
      expect(pathsOf(fileSet)).toContain(`${FOLDER}/other.json`);
    }
  );

  it('still owns the folder when the only thing it left out is the entity of the connector servers, which is no connector', () => {
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('zion'),
      { _id: 'provisioner.openicf.connectorinfoprovider' },
    ]);

    expect(findings.map(({ kind }) => kind)).toEqual(['not-of-type']);
    expect(fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('gives the folder of two names that differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitConnectorDefinitionsConfig([
      connector('Zion', { password: CLEAR }),
      connector('zion', { password: CLEAR }),
    ]);

    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/Zion.json`]);
    expect(fileSet.ownedFolders).toEqual([]);
    expect(findings.filter(({ kind }) => kind === 'collision')).toEqual([
      {
        kind: 'collision',
        id: 'provisioner.openicf/zion',
        firstId: 'provisioner.openicf/Zion',
        message: 'another object has the same file name',
      },
    ]);
  });

  it('does not change what it is given', () => {
    const given = entities();
    const copy = structuredClone(given);

    splitConnectorDefinitionsConfig(given);

    expect(given).toEqual(copy);
  });

  it('owns the folder, empty, when the tenant has no connector', () => {
    expect(splitConnectorDefinitionsConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullConnectorDefinitionsConfig', () => {
  it('sends the one request of `readConnectors`, the list of the config entities, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readConnectors({ state: reference.state });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullConnectorDefinitionsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, with the notices of the references and nothing else', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullConnectorDefinitionsConfig({
      state: tenant.state,
    });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'notice',
      'notice',
    ]);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
    expect(JSON.stringify(result)).not.toContain(CIPHER);
  });

  it('writes the name of a member that holds a hidden character as an escape in the notice for its secret: no override of the direction, no zero width space, no line separator reaches a line of a log', async () => {
    const tenant = routedTenant({
      [LIST_URL]: {
        data: {
          result: [
            {
              _id: 'provisioner.openicf/zion',
              configurationProperties: {
                'x\u202ey\u200bz\u2028w': { password: CLEAR },
              },
            },
          ],
        },
      },
    });

    const result = await pullConnectorDefinitionsConfig({
      state: tenant.state,
    });

    const [notice] = result.findings;
    expect(result.findings).toHaveLength(1);
    expect(notice.message).toContain(
      'The value of configurationProperties.x\\u202ey\\u200bz\\u2028w.password is not written'
    );
    expect(notice.message).not.toMatch(/[\u202e\u200b\u2028]/u);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
  });

  it('leaves the entity of the connector servers out, as `readConnectors` does, and makes no finding for it', async () => {
    const tenant = routedTenant({
      [LIST_URL]: {
        data: {
          result: [
            { _id: 'provisioner.openicf.connectorinfoprovider', a: 1 },
            ...entities(),
          ],
        },
      },
    });

    const result = await pullConnectorDefinitionsConfig({
      state: tenant.state,
    });

    expect(pathsOf(result.fileSet)).toEqual([
      `${FOLDER}/matrix.json`,
      `${FOLDER}/zion.json`,
    ]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'notice',
      'notice',
    ]);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(
      pullConnectorDefinitionsConfig({ state: tenant.state })
    ).rejects.toThrow('Error reading connectors');
  });

  it.each([
    ['an object that holds no result', {}],
    ['a list', []],
    ['a text', '<html>bad gateway</html>'],
    ['a result that is not a list', { result: {} }],
  ])(
    'rejects for an answer that is %s and not a page of a list: no file set is made for it, as one that owns the folder and holds nothing would let a cleaning consumer remove every connector',
    async (_name, data) => {
      const tenant = routedTenant({ [LIST_URL]: { data } });

      const rejection = await pullConnectorDefinitionsConfig({
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading connectors'
      );
    }
  );
});

describe('mergeConnectorDefinitionsConfig', () => {
  it('reads the files in the order of their paths, with the id that the file holds and never the name of the file, and fills the placeholders', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('HOST', 'zion.example.com');

    const reads = await mergeConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/b.json`]: jsonText(connector('renamed')),
        [`${FOLDER}/a.json`]: jsonText(
          connector('zion', { serverUrl: 'https://${HOST}/api' })
        ),
      }),
      state: tenant.state,
    });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      ['provisioner.openicf/zion', `${FOLDER}/a.json`],
      ['provisioner.openicf/renamed', `${FOLDER}/b.json`],
    ]);
    expect(
      (reads[0].object as { configurationProperties: { serverUrl: string } })
        .configurationProperties.serverUrl
    ).toBe('https://zion.example.com/api');
  });

  it('lists the one folder and reads the `.json` files of it, and nothing else', async () => {
    const { reader, asked } = countingReader({
      [`${FOLDER}/a.json`]: jsonText(connector('a')),
      [`${FOLDER}/notes.txt`]: 'not read',
      'sync/mappings/m/m.json': '{}',
    });

    await mergeConnectorDefinitionsConfig({
      reader,
      state: routedTenant({}).state,
    });

    expect(asked.listed).toEqual([FOLDER]);
    expect(asked.read).toEqual([`${FOLDER}/a.json`]);
  });

  it('refuses a file whose id is not an id of a connector definition, with the path in the message and no id', async () => {
    const reads = await mergeConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/1.json`]: jsonText({ _id: 'endpoint/zion' }),
        [`${FOLDER}/2.json`]: jsonText({
          _id: 'provisioner.openicf.connectorinfoprovider',
        }),
        [`${FOLDER}/3.json`]: jsonText({ _id: 'provisioner.openicf/a/b' }),
        [`${FOLDER}/4.json`]: jsonText({ _id: 'provisioner.openicf/..' }),
        [`${FOLDER}/5.json`]: jsonText({ _id: 'provisioner.openicf/${X}' }),
        [`${FOLDER}/6.json`]: jsonText({ name: 'no id' }),
        [`${FOLDER}/7.json`]: jsonText(connector('same')),
        [`${FOLDER}/8.json`]: jsonText(connector('same')),
      }),
      state: routedTenant({}).state,
    });

    expect(reads.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
    ]);
    for (const read of reads.filter(({ error }) => error)) {
      expect(read.id).toBe(read.path);
      // the message names the shape of an id, which holds `..` and the prefix, and never the id that the file holds
      expect(everythingOf(read.error)).not.toMatch(
        /endpoint|connectorinfoprovider|openicf\/a|openicf\/\.\.|\$\{X\}|no id/
      );
    }
    expect(reads[7].error?.message).toContain(`${FOLDER}/7.json`);
  });
});

describe('pushConnectorDefinitionsConfig', () => {
  const routes = { ...esvListRoutes(ESV_IDS), 'PUT *': { data: {} } };
  /** A tenant that holds the ESVs of the files and whose token reads them. */
  const tenantOf = (answers: Record<string, unknown> = routes) =>
    routedTenant(answers as typeof routes, { scope: SCOPE_WITH_ESV_READ });
  /** The requests that write. */
  const puts = (tenant: ReturnType<typeof routedTenant>) =>
    tenant.requests().filter(({ method }) => method === 'PUT');
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('sends the update request of each connector of the golden folder, in the order of the ids, with the file as the body: the requests of `updateConnector`, and no read of a configuration before', async () => {
    const reference = routedTenant(routes);
    for (const file of Object.values(goldenFiles())) {
      const data = JSON.parse(file);
      await updateConnector({
        connectorId: data._id.split('/')[1],
        connectorData: data,
        state: reference.state,
      });
    }
    const tenant = tenantOf();

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'provisioner.openicf/matrix' },
      { id: 'provisioner.openicf/zion' },
    ]);
    // `matrix` names no ESV and is written with no read of the lists; `zion` names three, so the lists are read once, before it
    expect(tenant.seen()).toEqual([
      `${PUT}/matrix`,
      ...ESV_READS,
      `${PUT}/zion`,
    ]);
    expect(puts(tenant)).toEqual(reference.requests());
    expect(puts(tenant).map(bodyOf)).toEqual(
      Object.values(goldenFiles()).map((file) => JSON.parse(file))
    );
  });

  it('writes a reference, a text and an encrypted value as the file holds them, with no request more than the lists of the ESVs that the reference names, and nothing refused', async () => {
    const tenant = tenantOf();
    const properties = {
      password: '&{esv.connector.zion.password}',
      key: 'a text',
      clientSecret: encrypted(),
      secret: `&{esv.zion.secret|${CLEAR}}`,
    };

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/zion.json`]: jsonText(connector('zion', properties)),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'provisioner.openicf/zion' }]);
    expect(tenant.seen()).toEqual([...ESV_READS, `${PUT}/zion`]);
    expect(bodyOf(puts(tenant)[0]).configurationProperties).toEqual({
      ...properties,
      serverUrl: 'https://zion.example.com',
    });
  });

  it('fills the placeholders of the file with the values of the state', async () => {
    const tenant = routedTenant(routes);
    tenant.state.setEnv('HOST', 'zion.example.com');

    await pushConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/zion.json`]: jsonText(
          connector('zion', { serverUrl: 'https://${HOST}/api' })
        ),
      }),
      state: tenant.state,
    });

    expect(
      (
        bodyOf(tenant.requests()[0]).configurationProperties as {
          serverUrl: string;
        }
      ).serverUrl
    ).toBe('https://zion.example.com/api');
  });

  it('gives one outcome for each file; a file that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/b.json`]: jsonText(connector('zion')),
        [`${FOLDER}/a.json`]: '{ not json',
        [`${FOLDER}/c.json`]: jsonText({ _id: 'endpoint/zion' }),
        [`${FOLDER}/d.json`]: jsonText({ _id: 'provisioner.openicf/${X}' }),
        [`${FOLDER}/e.json`]: jsonText(connector('e', { a: '${NOT_SET}' })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['provisioner.openicf/zion', false],
      [`${FOLDER}/a.json`, true],
      [`${FOLDER}/c.json`, true],
      [`${FOLDER}/d.json`, true],
      [`${FOLDER}/e.json`, true],
    ]);
    expect(tenant.seen()).toEqual([`${PUT}/zion`]);
  });

  it('is the error of the outcome of a connector that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      [`${PUT}/abc`]: { status: 500, data: { message: 'broken' } },
      'PUT *': { data: {} },
    });

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf({
        [`${FOLDER}/abc.json`]: jsonText(connector('abc')),
        [`${FOLDER}/zed.json`]: jsonText(connector('zed')),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'provisioner.openicf/zed' });
  });

  it('sends nothing when the token has not the scope of IDM, and every outcome is an error', async () => {
    const tenant = routedTenant(routes, { scope: 'fr:am:*' });

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives nothing for a file set that has no folder of connectors, and sends nothing', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushConnectorDefinitionsConfig({
        reader: readerOf({}),
        state: tenant.state,
      })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    await expect(
      pushConnectorDefinitionsConfig({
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
    const pulled = splitConnectorDefinitionsConfig(entities());
    const tenant = routedTenant(
      { ...esvListRoutes(ESV_IDS), 'PUT *': { data: {} } },
      { scope: SCOPE_WITH_ESV_READ }
    );

    const outcomes = await pushConnectorDefinitionsConfig({
      reader: readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([undefined, undefined]);
    const bodies = tenant
      .requests()
      .filter(({ method }) => method === 'PUT')
      .map((request) => request.body);
    expect(JSON.stringify(bodies)).not.toContain(CLEAR);
    expect(JSON.stringify(bodies)).not.toContain(CIPHER);
    expect(
      (
        bodies[1] as {
          configurationProperties: { password: string; clientSecret: string };
        }
      ).configurationProperties
    ).toMatchObject({
      password: '&{esv.connector.zion.password}',
      clientSecret: '&{esv.connector.zion.clientsecret}',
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

    const result = await library.idm.connector.pullConnectorDefinitionsConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the update request of each connector', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.idm.connector.pushConnectorDefinitionsConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual([undefined, undefined]);
    expect(tenant.seen()).toEqual([
      `${PUT}/matrix`,
      ...ESV_READS,
      `${PUT}/zion`,
    ]);
  });

  it('takes the reader and a selection: the push has no result callback, in the code and in the generated help', () => {
    expect(
      instance().library.idm.connector.pushConnectorDefinitionsConfig.length
    ).toBe(2);
    expect(
      helpOf('pushConnectorDefinitionsConfig')?.params.map((p) => p.name)
    ).toEqual(['reader', 'select']);
    expect(helpOf('pushConnectorDefinitionsConfig')?.signature).toBe(
      'pushConnectorDefinitionsConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(
      helpOf('pullConnectorDefinitionsConfig')?.params.map((p) => p.name)
    ).toEqual(['select']);
    expect(helpOf('pullConnectorDefinitionsConfig')?.signature).toBe(
      'pullConnectorDefinitionsConfig(select?: ObjectSelector): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, no split or merge on the facade, and no word of the command line in the help', () => {
    const names = facadePaths(frodo).filter((path) =>
      /ConnectorDefinitionsConfig$/.test(path)
    );

    expect(names.sort()).toEqual([
      'idm.connector.pullConnectorDefinitionsConfig',
      'idm.connector.pushConnectorDefinitionsConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)ConnectorDefinitionsConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of [
      'pullConnectorDefinitionsConfig',
      'pushConnectorDefinitionsConfig',
    ]) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'idm.connector.pullConnectorDefinitionsConfig',
    'idm.connector.pushConnectorDefinitionsConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud and ForgeOps, bounded, and the connectors come before the mappings', () => {
    expect(connectorDefinitionsConfigType).toEqual({
      key: 'connector-definitions',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 350,
      importOrder: 40,
      volume: 'bounded',
      pull: pullConnectorDefinitionsConfig,
      push: pushConnectorDefinitionsConfig,
      secrets: 'replace',
    });
  });
});
