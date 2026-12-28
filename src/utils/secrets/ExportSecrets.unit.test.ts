/**
 * Run tests
 *
 *        npm run test:only ExportSecrets.unit
 *
 * The secrets of a classic export are encrypted with a key and opened again, each only where an export writes it. Every value
 * is made up, `CANARY` is the value that must not stand in an encrypted export, and the keys are made up too.
 */
import { createDecipheriv, scryptSync } from 'node:crypto';
import { type Reading } from './ExportSecretPlace';
import {
  createOpener,
  createSealer,
  openExportSecrets,
  sealExportSecrets,
} from './ExportSecrets';
import { UNOPENED_SECRET } from './FrodoSecret';

const CANARY = 'zion-canary-value';
const KEY = 'zion-export-key';
const PEM = `-----BEGIN PRIVATE KEY-----\n${'MIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6AgEAAkEA'}\n-----END PRIVATE KEY-----`;

const sealer = () => createSealer(KEY);
const opener = () => createOpener([KEY]);
const meta = { exportDate: '2026-12-26T00:00:00.000Z' };

type Entry = { $frodoSecret: Record<string, unknown> };

const sealed = <T>(data: T) => sealExportSecrets(data, sealer).data;

const opened = <T>(data: T, reading?: Reading) => {
  const result = openExportSecrets(data, opener, reading);
  if ('malformed' in result) throw new Error('malformed');
  if ('refused' in result) {
    throw new Error(`refused: ${result.why} ${result.refused.join('.')}`);
  }
  return result;
};

/** The entry of one secret, as an export of one object holds it. */
const entryOf = (value: unknown = CANARY) =>
  sealed({ password: value }).password as unknown as Entry;

const isEntry = (value: unknown) =>
  expect(value).toEqual({
    $frodoSecret: expect.objectContaining({ version: 2 }),
  });

describe('the entry of an encrypted value', () => {
  test('it holds its version, algorithm, key id and value, and nothing of the secret', () => {
    const data = {
      meta,
      application: { zion: { _id: 'zion', clientSecret: CANARY } },
    };
    const before = JSON.stringify(data);
    const result = sealExportSecrets(data, sealer);
    const entry = result.data.application.zion.clientSecret as unknown as Entry;
    expect(entry).toEqual({
      $frodoSecret: {
        version: 2,
        algorithm: 'scrypt-aes-256-gcm',
        keyId: expect.stringMatching(/^[0-9a-f]{8}$/),
        value: expect.any(String),
      },
    });
    expect(result.counts).toEqual(new Map([['application', 1]]));
    expect(JSON.stringify(result.data)).not.toContain(CANARY);
    // what was given is not changed
    expect(JSON.stringify(data)).toBe(before);
    // opening gives the export back as it was, byte for byte
    const open = opened(result.data);
    expect(open.opened).toBe(1);
    expect(open.unopened).toEqual([]);
    expect(JSON.stringify(open.data)).toBe(before);
  });

  test('the value is AES-256-GCM with a key that scrypt derives, bound to its place', () => {
    const data = sealed({ meta, idm: { zion: { password: CANARY } } });
    const entry = (data.idm.zion.password as unknown as Entry).$frodoSecret;
    const bytes = Buffer.from(entry.value as string, 'base64');
    const key = scryptSync(KEY, bytes.subarray(0, 16), 32);
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      bytes.subarray(16, 28),
      { authTagLength: 16 }
    );
    decipher.setAAD(
      Buffer.from(
        'frodo-export-secret|2|scrypt-aes-256-gcm|["idm","zion",null,null,"password"]'
      )
    );
    decipher.setAuthTag(bytes.subarray(28, 44));
    const plain = Buffer.concat([
      decipher.update(bytes.subarray(44)),
      decipher.final(),
    ]).toString('utf8');
    expect(JSON.parse(plain)).toBe(CANARY);
    expect(entry.keyId).toBe(
      scryptSync(KEY, 'frodo-export-secret key id', 4).toString('hex')
    );
  });

  test('every value gets its own initialization vector, also the same value again', () => {
    const one = createSealer(KEY);
    const [first, second] = [1, 2].map(() =>
      Buffer.from(
        (one.seal(CANARY, 'password') as unknown as Entry).$frodoSecret
          .value as string,
        'base64'
      )
    );
    // one salt and so one AES key for one sealer: the initialization vector must never repeat
    expect(first.subarray(0, 16)).toEqual(second.subarray(0, 16));
    expect(first.subarray(16, 28)).not.toEqual(second.subarray(16, 28));
  });

  test('encrypting an encrypted export changes nothing', () => {
    const data = sealed({
      meta,
      idm: { zion: { password: CANARY, secret: { value: CANARY } } },
    });
    const again = sealExportSecrets(data, () => {
      throw new Error('no key is needed');
    });
    expect(again.data).toBe(data);
  });

  test('an export without secrets is handed back, and no key is asked for', () => {
    const data = {
      meta,
      idm: {
        zion: {
          password: '&{esv.zion.password}',
          clientSecret: '${ZION_SECRET}',
          secret: '',
          apiKey: null as null,
          credential: {
            $crypto: {
              type: 'x-simple-encryption',
              value: { data: 'bWFkZS11cA==' },
            },
          },
          passwordSet: true,
          rsFilter: { clientSecret: '&{rs.client.secret|password}' },
        },
      },
    };
    const result = sealExportSecrets(data, () => {
      throw new Error('no key is needed');
    });
    expect(result.data).toBe(data);
    expect(result.counts.size).toBe(0);
  });
});

describe('what no variable can stand for is encrypted whole', () => {
  const roundTrip = (value: unknown, path: (data: any) => unknown) => {
    const data = { meta, script: { zion: value } };
    const result = sealed(data);
    isEntry(path(result.script.zion));
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(JSON.stringify(opened(result).data)).toBe(JSON.stringify(data));
    return path(result.script.zion) as Entry;
  };

  test('the lines of a script with a password in an address: the list is one value', () => {
    const entry = roundTrip(
      {
        script: [
          'var a = 1;',
          `var u = "https://zion:${CANARY}@zion.example";`,
        ],
      },
      (script) => script.script
    );
    expect(entry.$frodoSecret.list).toBe(true);
  });

  test('the lines of a private key', () => {
    roundTrip(
      { script: [...PEM.split('\n'), `// ${CANARY}`] },
      (script) => script.script
    );
  });

  test('a text of a script that holds a private key', () => {
    roundTrip(
      { script: `var key = ${JSON.stringify(PEM + CANARY)};` },
      (script) => script.script
    );
  });

  test('a number at a secret place', () => {
    const data = { meta, script: { zion: { password: 1234567 } } };
    const result = sealed(data);
    isEntry(result.script.zion.password);
    expect(opened(result).data).toEqual(data);
  });

  test('a key set that cannot be split', () => {
    roundTrip({ jwkSet: { D: CANARY, keys: 'zion' } }, (zion) => zion.jwkSet);
  });
});

describe('an export is walked object by object', () => {
  test('the values of ESV secrets and variables are left as they are', () => {
    const data = {
      meta,
      secret: {
        'esv-zion-password': { _id: 'esv-zion-password', activeValue: 'x' },
      },
      variable: { 'esv-zion-token': { valueBase64: 'eA==', token: 'x' } },
    };
    expect(sealed(data)).toBe(data);
  });

  test('an id that is called like a secret is no name of a secret', () => {
    const data = {
      meta,
      script: {
        password: { _id: 'password', name: 'secret', script: ['var a;'] },
      },
      idm: { secret: { _id: 'secret', enabled: true, name: 'zion' } },
    };
    expect(sealed(data)).toBe(data);
  });

  test.each([
    [
      'a section that is no map of objects',
      { zion: { host: 'zion', password: CANARY } },
      (data: any) => data.zion.password,
    ],
    [
      'such a section beside a member of the same name at the top',
      { password: 'zion-decoy', zion: { password: CANARY } },
      (data: any) => data.zion.password,
    ],
    [
      'a section of the settings of one server',
      {
        'amconfig.header.encryption': {
          'am.encryption.pwd': CANARY,
          'am.encryption.class': 'zion',
        },
      },
      (data: any) => data['amconfig.header.encryption']['am.encryption.pwd'],
    ],
    [
      'a section that is a list',
      { zion: [{ password: CANARY }] },
      (data: any) => data.zion[0].password,
    ],
    [
      'a category of telemetry exporters that is no list',
      { telemetry: { otlp: { headers: { Authorization: CANARY } } } },
      (data: any) => data.telemetry.otlp.headers.Authorization,
    ],
  ])('the secret of %s is encrypted where it stands', (_n, section, at) => {
    const data = { meta, ...section };
    const result = sealed(data);
    isEntry(at(result));
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(JSON.stringify(opened(result).data)).toBe(JSON.stringify(data));
  });

  test('every header of a telemetry exporter is a secret', () => {
    const data = {
      meta,
      telemetry: {
        otlp: [
          {
            id: 'zion',
            endpoint: 'https://zion.example',
            headers: { 'x-team': CANARY, 'x-ref': '${ZION_HEADER}' },
          },
        ],
        splunk: [{ id: 'zion', token: CANARY }],
      },
    };
    const result = sealed(data);
    isEntry(result.telemetry.otlp[0].headers['x-team']);
    isEntry(result.telemetry.splunk[0].token);
    expect(result.telemetry.otlp[0].headers['x-ref']).toBe('${ZION_HEADER}');
    expect(opened(result).data).toEqual(data);
  });

  test('a full export is walked section by section', () => {
    const data = {
      meta,
      global: {
        authentication: { security: { sharedSecret: CANARY } },
        secret: { zion: { activeValue: CANARY } },
        server: {
          server: {
            zion: { properties: { security: { 'am.encryption.pwd': CANARY } } },
          },
          defaultProperties: {
            general: { fileBasedTrustManagerPassword: CANARY },
          },
        },
        sync: { mappings: [{ name: 'zion', password: CANARY }] },
        telemetry: { otlp: [{ id: 'z', headers: { a: CANARY } }] },
        authenticationTreesConfiguration: { zion: { password: CANARY } },
      },
      realm: {
        secret: {
          trees: {
            zion: {
              tree: { _id: 'zion' },
              nodes: { a: { _id: 'a', apiKey: CANARY } },
              innerNodes: { b: { _id: 'b', clientSecret: CANARY } },
              themes: [{ name: 'zion', password: 'left' }],
            },
          },
          saml: {
            hosted: { zion: { secret: CANARY } },
            metadata: { zion: ['<xml/>'] },
          },
          agent: { zion: { userpassword: CANARY } },
        },
      },
    };
    const result = sealed(data);
    const left = JSON.parse(JSON.stringify(result));
    // only what is not encrypted by design still holds the value
    expect(left.global.secret.zion.activeValue).toBe(CANARY);
    delete left.global.secret;
    expect(JSON.stringify(left)).not.toContain(CANARY);
    expect(left.realm.secret.trees.zion.themes[0].password).toBe('left');
    expect(JSON.stringify(opened(result).data)).toBe(JSON.stringify(data));
  });

  test('the realms of an export of realms are objects, not documents', () => {
    const data = { meta, realm: { zion: { _id: 'zion', name: 'secret' } } };
    expect(sealed(data)).toBe(data);
  });

  test.each(['secret', 'theme', 'variable', 'metadata', 'emailTemplate'])(
    'one object with a member called `%s` keeps no secret of it in the clear',
    (name) => {
      const data = { [name]: { password: CANARY }, config: { a: 'b' } };
      const result = sealed(data);
      expect(JSON.stringify(result)).not.toContain(CANARY);
      expect(opened(result).data).toEqual(data);
    }
  );

  test('one object with a member that a document would read as an id', () => {
    const data = { config: { password: { value: CANARY } } };
    const result = sealed(data);
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(opened(result).data).toEqual(data);
  });

  test('a document without its metadata is sealed as a document', () => {
    const client = { _id: 'zion', userpassword: CANARY };
    const data = { application: { zion: client } };
    const result = sealed(data);
    // so an import, which reads a document, opens it
    expect(opened(result, 'document').data).toEqual(data);
    expect(opened(result).data).toEqual(data);
  });

  test('one object, without the metadata of an export', () => {
    const data = { _id: 'zion', apiKey: CANARY, secret: 'x' };
    const result = sealed(data);
    isEntry(result.apiKey);
    isEntry(result.secret);
    expect(opened(result).data).toEqual(data);
  });

  test('an object that the export holds twice is encrypted in both places', () => {
    const node = { _id: 'a', apiKey: CANARY };
    const data = { meta, nodes: { a: node, b: node } };
    const result = sealed(data);
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(node.apiKey).toBe(CANARY);
  });
});

describe('what cannot be opened', () => {
  const data = () =>
    sealed({ meta, idm: { zion: { password: CANARY, host: 'zion' } } });

  test.each([
    ['there is no key', () => createOpener([]), 'no key'],
    ['the key is another', () => createOpener(['matrix-key']), 'other key'],
  ])('%s', (_name, open, why) => {
    const result = openExportSecrets(data(), open);
    expect(result).toEqual({
      data: {
        meta,
        idm: { zion: { password: UNOPENED_SECRET, host: 'zion' } },
      },
      opened: 0,
      unopened: [{ path: ['idm', 'zion', 'password'], why }],
    });
  });

  test('the key is one of several', () => {
    const result = openExportSecrets(data(), () =>
      createOpener(['matrix-key', KEY])
    );
    expect(result).toMatchObject({ opened: 1 });
  });

  test.each([
    [
      'the value was changed',
      (entry: Record<string, unknown>) => {
        const bytes = Buffer.from(entry.value as string, 'base64');
        bytes[bytes.length - 1] ^= 1;
        entry.value = bytes.toString('base64');
      },
      'altered',
    ],
    [
      'the value was cut',
      (entry: Record<string, unknown>) => {
        entry.value = (entry.value as string).slice(0, 40);
      },
      'altered',
    ],
    [
      'the version is newer',
      (entry: Record<string, unknown>) => {
        entry.version = 3;
        entry.other = 'x';
      },
      'newer version',
    ],
    [
      'the version is that of an earlier prerelease',
      (entry: Record<string, unknown>) => {
        entry.version = 1;
      },
      'earlier version',
    ],
    [
      'the algorithm is another',
      (entry: Record<string, unknown>) => {
        entry.algorithm = 'other';
      },
      'newer version',
    ],
  ])('%s', (_name, change, why) => {
    const changed = data();
    change((changed.idm.zion.password as unknown as Entry).$frodoSecret);
    const result = openExportSecrets(changed, opener);
    expect(result).toMatchObject(
      why === 'altered'
        ? { refused: ['idm', 'zion', 'password'], why }
        : { unopened: [{ why }] }
    );
    expect(JSON.stringify(result)).not.toContain(CANARY);
  });

  test.each([
    ['the list flag of a list is dropped', ['a', 'b'].map((l) => l + CANARY)],
    ['a value that is no list says that it is one', CANARY],
  ])('%s', (_name, value) => {
    const entry = entryOf(value);
    if (Array.isArray(value)) delete entry.$frodoSecret.list;
    else entry.$frodoSecret.list = true;
    expect(openExportSecrets({ password: entry }, opener)).toEqual({
      refused: ['password'],
      why: 'altered',
    });
  });

  test('a list is stood for by a list of one', () => {
    const lines = sealed({
      meta,
      script: { zion: { script: [`//zion:${CANARY}@zion`, 'a'] } },
    });
    lines.script.zion.script = sealed({
      meta,
      script: {
        zion: { script: [`https://zion:${CANARY}@zion.example`, 'a'] },
      },
    }).script.zion.script;
    expect(openExportSecrets(lines, () => createOpener([]))).toMatchObject({
      data: { script: { zion: { script: [UNOPENED_SECRET] } } },
    });
  });

  test('an entry inside a JSON text, where no export writes one', () => {
    const entry = data().idm.zion.password;
    const result = openExportSecrets(
      { meta, idm: { zion: JSON.stringify({ password: entry }) } },
      opener
    );
    expect(result).toEqual({
      refused: ['idm', 'zion', 'password'],
      why: 'misplaced',
    });
  });

  test.each([
    ['a member beside it', { $frodoSecret: { version: 1 }, other: 1 }],
    ['no version', { $frodoSecret: { value: 'eA==' } }],
    ['a text', { $frodoSecret: CANARY }],
    [
      'a member that no entry has',
      {
        $frodoSecret: {
          version: 1,
          algorithm: 'scrypt-aes-256-gcm',
          keyId: '00000000',
          value: 'eA==',
          extra: 1,
        },
      },
    ],
  ])('%s is no entry', (_name, value) => {
    expect(
      openExportSecrets({ idm: { zion: { password: value } } }, opener)
    ).toEqual({ malformed: ['idm', 'zion', 'password'] });
  });

  test('a member beside an entry that is right in itself makes it none', () => {
    const entry = entryOf();
    expect(openExportSecrets({ password: entry }, opener)).toMatchObject({
      opened: 1,
    });
    expect(
      openExportSecrets({ password: { ...entry, other: 1 } }, opener)
    ).toEqual({ malformed: ['password'] });
  });

  test('data without entries is handed back, and no key is asked for', () => {
    const data = { idm: { zion: { password: CANARY } } };
    const result = openExportSecrets(data, () => {
      throw new Error('no key is needed');
    });
    expect('data' in result && result.data).toBe(data);
  });
});

describe('an entry is opened only where an export would have written it', () => {
  const client = { _id: 'zion', _type: { _id: 'OAuth2Client' } };
  const exported = (): any =>
    sealed({
      meta,
      application: {
        zion: { ...client, userpassword: CANARY, note: 'x' },
        matrix: { _id: 'matrix', _type: { _id: 'OAuth2Client' } },
      },
    });

  test.each([
    [
      'another member',
      (data: any, entry: Entry) => (data.application.zion.clientSecret = entry),
      ['application', 'zion', 'clientSecret'],
    ],
    [
      'a deeper place in the same object',
      (data: any, entry: Entry) =>
        (data.application.zion.inner = { userpassword: entry }),
      ['application', 'zion', 'inner', 'userpassword'],
    ],
    [
      'another object of the same kind',
      (data: any, entry: Entry) =>
        (data.application.matrix.userpassword = entry),
      ['application', 'matrix', 'userpassword'],
    ],
    [
      'the same member of another kind of object',
      (data: any, entry: Entry) =>
        (data.agent = { zion: { ...client, userpassword: entry } }),
      ['agent', 'zion', 'userpassword'],
    ],
    [
      'a configuration object of IDM',
      (data: any, entry: Entry) =>
        (data.idm = {
          'zion/matrix': { _id: 'zion/matrix', userpassword: entry },
        }),
      ['idm', 'zion/matrix', 'userpassword'],
    ],
    [
      'an object that is told to have the id, under another one',
      (data: any, entry: Entry) =>
        (data.application.matrix = { ...client, userpassword: entry }),
      ['application', 'matrix', 'userpassword'],
    ],
    [
      'the object under another id than its own',
      (data: any, entry: Entry) =>
        (data.application.zion = {
          ...client,
          _id: 'matrix',
          userpassword: entry,
        }),
      ['application', 'zion', 'userpassword'],
    ],
    [
      'the object with another type',
      (data: any, entry: Entry) =>
        (data.application.zion = {
          ...client,
          _type: { _id: 'WebAgent' },
          userpassword: entry,
        }),
      ['application', 'zion', 'userpassword'],
    ],
  ])('refuses a copy at %s', (_name, copy, refused) => {
    const data = exported();
    const entry = data.application.zion.userpassword;
    delete data.application.zion.userpassword;
    copy(data, entry);
    const result = openExportSecrets(data, opener, 'document');
    expect(result).toEqual({ refused, why: 'altered' });
  });

  test.each([
    [
      'a section that an export encrypts nothing of',
      (entry: Entry) => ({ theme: { zion: { userpassword: entry } } }),
      ['theme', 'zion', 'userpassword'],
    ],
    [
      'the metadata',
      (entry: Entry) => ({ meta: { userpassword: entry } }),
      ['meta', 'userpassword'],
    ],
  ])('refuses an entry in %s', (_name, data, refused) => {
    const entry = exported().application.zion.userpassword;
    expect(
      openExportSecrets({ meta, ...data(entry) }, opener, 'document')
    ).toEqual({ refused, why: 'misplaced' });
  });

  test('refuses an entry where the rule of an export would write none', () => {
    // an entry that says the right place, for a member that no export encrypts
    const entry = createSealer(KEY).seal(
      CANARY,
      JSON.stringify(['idm', 'zion', 'zion', null, 'description'])
    );
    const data = { meta, idm: { zion: { _id: 'zion', description: entry } } };
    expect(openExportSecrets(data, opener)).toEqual({
      refused: ['idm', 'zion', 'description'],
      why: 'misplaced',
    });
  });

  test('opens in another realm, and in an export that holds the object alone', () => {
    const data = sealed({
      meta,
      global: {},
      realm: {
        alpha: {
          application: { zion: { ...client, userpassword: CANARY } },
        },
      },
    }) as any;
    const entry = data.realm.alpha.application.zion;
    for (const moved of [
      { meta, global: {}, realm: { bravo: { application: { zion: entry } } } },
      // a file of its own, also without the metadata
      { meta, application: { zion: entry } },
      { application: { zion: entry } },
      { global: { application: { zion: entry } } },
    ]) {
      expect(JSON.stringify(opened(moved, 'document').data)).toContain(CANARY);
    }
  });

  test('a host is not part of the place', () => {
    const data = sealed({
      meta,
      idm: { zion: { _id: 'zion', host: 'zion.example', password: CANARY } },
    });
    data.idm.zion.host = 'matrix.example';
    expect(opened(data).data.idm.zion.password).toBe(CANARY);
  });

  test('an entry of a list is told by its id, not by where it stands', () => {
    const data = sealed({
      meta,
      idm: {
        zion: {
          _id: 'zion',
          handlers: [
            { name: 'a', password: `${CANARY}-a` },
            { name: 'b', password: `${CANARY}-b` },
          ],
        },
      },
    }) as any;
    const [a, b] = data.idm.zion.handlers;
    data.idm.zion.handlers = [b, { name: 'c' }, a];
    expect(opened(data).data.idm.zion.handlers).toEqual([
      { name: 'b', password: `${CANARY}-b` },
      { name: 'c' },
      { name: 'a', password: `${CANARY}-a` },
    ]);
    // the secret of one entry does not open in another
    data.idm.zion.handlers = [{ ...b, password: a.password }];
    expect(openExportSecrets(data, opener)).toEqual({
      refused: ['idm', 'zion', 'handlers', 0, 'password'],
      why: 'altered',
    });
  });

  test.each([
    ['nothing tells them apart', {}, {}],
    ['both have the same name', { name: 'a' }, { name: 'a' }],
  ])(
    'entries of a list are told by where they stand when %s',
    (_name, first, second) => {
      const data = sealed({
        meta,
        idm: {
          zion: {
            handlers: [
              { ...first, password: `${CANARY}-1` },
              { ...second, password: `${CANARY}-2` },
            ],
          },
        },
      }) as any;
      expect(opened(data).opened).toBe(2);
      data.idm.zion.handlers.reverse();
      expect(openExportSecrets(data, opener)).toMatchObject({
        why: 'altered',
      });
    }
  );

  test('a secret that a list would tell its entry by names nothing', () => {
    const data = {
      meta,
      idm: {
        zion: {
          list: [{ key: `${CANARY}-1` }, { key: `${CANARY}-2` }],
        },
      },
    };
    const result = sealed(data);
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(opened(result).data).toEqual(data);
  });

  test('a section whose members all are secrets opens, although they are all objects then', () => {
    const data = {
      meta,
      'amconfig.header.encryption': {
        'am.encryption.pwd': CANARY,
        sharedSecret: CANARY,
      },
    };
    const result = sealed(data);
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(opened(result).data).toEqual(data);
  });

  const managed = {
    name: 'alpha_zion',
    schema: {
      properties: { apiKey: { type: 'string', default: CANARY } },
    },
  };

  test('a managed object opens in a file of its own and in the configuration', () => {
    const whole = sealed({
      meta,
      idm: {
        managed: { _id: 'managed', objects: [{ name: 'other' }, managed] },
      },
    }) as any;
    const alone = whole.idm.managed.objects[1];
    expect(opened(alone, { section: '' }).data).toEqual(managed);
    const single = sealed(managed) as any;
    expect(
      opened(
        { idm: { managed: { _id: 'managed', objects: [single] } } },
        'document'
      ).data
    ).toEqual({
      idm: { managed: { _id: 'managed', objects: [managed] } },
    });
    // another managed object does not take it
    expect(
      openExportSecrets({ ...alone, name: 'alpha_matrix' }, opener, {
        section: '',
      })
    ).toMatchObject({ why: 'altered' });
  });

  test('a managed object definition with a member `meta` of its own is no document', () => {
    const own = { ...managed, meta: { property: '_meta' } };
    const data = sealed(own) as any;
    expect(JSON.stringify(data)).not.toContain(CANARY);
    expect(opened(data, { section: '' }).data).toEqual(own);
    expect(opened(data).data).toEqual(own);
  });

  test.each([
    [
      'a managed object definition',
      (object: object) => ({
        idm: { managed: { _id: 'managed', objects: [object] } },
      }),
      managed,
    ],
    [
      'a legacy mapping',
      (object: object) => ({ sync: { mappings: [object] } }),
      { name: 'zion', password: CANARY },
    ],
    [
      'a mapping',
      (object: object) => ({ mapping: { 'mapping/zion': object } }),
      { _id: 'mapping/zion', name: 'zion', password: CANARY },
    ],
  ])('%s is told by its name, whatever id is added', (_n, held, object) => {
    const data = sealed({ meta, ...held(object) });
    const renamed = JSON.parse(
      JSON.stringify(data).replace(
        /"name":"(alpha_)?zion"/,
        `"_id":"${(object as any)._id ?? (object as any).name}","name":"matrix"`
      )
    );
    expect(JSON.stringify(renamed)).toContain('"name":"matrix"');
    expect(openExportSecrets(renamed, opener, 'document')).toMatchObject({
      why: 'altered',
    });
  });

  test.each([
    [
      'a legacy mapping, in the sync configuration and in a mapping export',
      (mapping: object) => ({
        idm: { sync: { _id: 'sync', mappings: [mapping] } },
      }),
      (mapping: object) => ({ sync: { id: 'sync', mappings: [mapping] } }),
      { name: 'zion', properties: [], password: CANARY },
    ],
    [
      'a mapping, as a configuration object and beside a connector',
      (mapping: object) => ({ idm: { 'mapping/zion': mapping } }),
      (mapping: object) => ({ mapping: { zion: mapping } }),
      { _id: 'mapping/zion', name: 'zion', password: CANARY },
    ],
    [
      'a connector, as a configuration object and in a connector export',
      (connector: object) => ({
        idm: { 'provisioner.openicf/zion': connector },
      }),
      (connector: object) => ({ connector: { zion: connector } }),
      {
        _id: 'provisioner.openicf/zion',
        configurationProperties: { password: CANARY },
      },
    ],
    [
      'a node, in an export of one journey and of many',
      (node: object) => ({ tree: { _id: 'zion' }, nodes: { a: node } }),
      (node: object) => ({ trees: { matrix: { nodes: { a: node } } } }),
      { _id: 'a', _type: { _id: 'zion' }, apiKey: CANARY },
    ],
    [
      'a social provider, in a journey export and in a provider export',
      (idp: object) => ({ socialIdentityProviders: { zion: idp } }),
      (idp: object) => ({ idp: { zion: idp } }),
      { _id: 'zion', clientSecret: CANARY },
    ],
  ])('%s', (_name, one: any, other: any, object) => {
    for (const [from, to] of [
      [one, other],
      [other, one],
    ]) {
      const data = sealed({ meta, ...from(object) }) as any;
      expect(JSON.stringify(data)).not.toContain(CANARY);
      // the object with its entry, as the export holds it
      const find = (value: any): any =>
        value && typeof value === 'object'
          ? value.password?.$frodoSecret ||
            value.apiKey?.$frodoSecret ||
            value.clientSecret?.$frodoSecret ||
            value.configurationProperties
            ? value
            : Object.values(value).map(find).find(Boolean)
          : undefined;
      expect(opened({ meta, ...to(find(data)) }, 'document').data).toEqual({
        meta,
        ...to(object),
      });
    }
  });

  test('an exporter of telemetry is told by its id, in its category', () => {
    const data = sealed({
      meta,
      telemetry: {
        otlp: [
          { id: 'a', headers: { x: `${CANARY}-a` } },
          { id: 'b', headers: { x: `${CANARY}-b` } },
        ],
      },
    }) as any;
    data.telemetry.otlp.reverse();
    expect(opened(data).opened).toBe(2);
    expect(
      openExportSecrets(
        { meta, telemetry: { splunk: data.telemetry.otlp } },
        opener
      )
    ).toMatchObject({ why: 'altered' });
  });

  test('keys are derived for no more salts than the bound', () => {
    const data = sealed({ meta, idm: { zion: { password: CANARY } } }) as any;
    const other = sealed({ meta, idm: { matrix: { password: CANARY } } });
    data.idm.matrix = other.idm.matrix;
    expect(opened(data).opened).toBe(2);
    expect(openExportSecrets(data, () => createOpener([KEY], 1))).toEqual({
      refused: ['idm', 'matrix', 'password'],
      why: 'too many salts',
    });
  });
});
