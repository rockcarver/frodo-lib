/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.clearSecrets
 *
 * The rule that keeps a secret that is in the clear out of the file of a pull (secrets are never exported in the clear), for
 * the config entities that can hold one: the connector servers, `provisioner.openicf.connectorinfoprovider`, and the IDM
 * authentication configuration, `authentication`. The rule is one walk over the whole entity, in the pure split of each
 * type, and these tests give it the same rows for both:
 *
 * - A member whose name is `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`,
 *   `keyStorePassword`, `ldapPassword`, `privateKey` or `token` (in any case, with or without `_` and `-`), at any depth,
 *   has to be absent, a reference to a secret (`&{name}`) or an encrypted value in the closed shape that IDM writes
 *   (`{ "$crypto": { "type": ..., "value": { "data": ..., ... } } }`). The walk never goes into an accepted
 *   value, and it does not go into an encrypted value of that closed shape wherever it stands; a member called `$crypto`
 *   that is not of that shape is walked like any other, so that a secret in it is refused.
 * - The connector servers also have four lists (`remoteConnectorServers`, `remoteConnectorClients` and the two groups) that
 *   have to be lists of objects when they are there: a secret cannot be looked for in anything else.
 * - A reference with a default (`&{name|default}`) is refused, because the default is a value that is in the clear. The one
 *   exception is the stock default of a ForgeOps deployment, `&{rs.client.secret|password}`, which the IDM authentication
 *   configuration accepts and the connector servers do not.
 * - A refusal is one finding of the kind `refused` that holds the id of the entity and a message that names the first place,
 *   in the order of the walk, and counts the others; no file and no owned folder. The message never holds a value; the names
 *   in it are text of the tenant and are escaped and cut. A walk that cannot be fooled by depth or by a cycle.
 * - The pull of each type puts the finding in its result and throws nothing, so that no error and no output can carry the
 *   value: the proofs look for it in the result, the handlers of the state, the console and the streams, with the verbose,
 *   debug and curlirize switches of the state on.
 *
 * The rows for the key of an entry of `remoteConnectorServers`, and the words of its message, that the first rule had, stay in
 * `IdmConfigOps.connectorServersFileSet.unit.test.ts`. Hermetic: made-up data, no tenant, no recording. The sample host is
 * `https://openam-matrix.example.com/am`.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { type State } from '../shared/State';
import {
  answer,
  HOST,
  newState,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { getHelpMetadata } from '../utils/HelpUtils';
import {
  pullConnectorServersConfig,
  pullIdmAuthenticationConfig,
  splitConnectorServersConfig,
  splitIdmAuthenticationConfig,
} from './IdmConfigOps';
import { type PullFinding, type PullResult } from './OpsTypes';

afterEach(restoreAdapter);

/** A secret in the clear, which no result, error, message or output may ever show. */
const CLEAR = 'canary-secret-in-the-clear-that-must-never-be-shown-4711';

const CONNECTOR_ID = 'provisioner.openicf.connectorinfoprovider';
const AUTHENTICATION_ID = 'authentication';

/** The reference with a default that a stock deployment of ForgeOps has for the secret of the resource server. */
const STOCK = '&{rs.client.secret|password}';

/** The words that end every message of a refusal for the connector servers, after the place. */
const NEITHER =
  'a value that is neither a reference to a secret (&{name}) nor an encrypted value ({ "$crypto": ... })';

const LISTS = [
  'remoteConnectorServers',
  'remoteConnectorClients',
  'remoteConnectorServersGroups',
  'remoteConnectorClientsGroups',
] as const;

/** The encrypted value as IDM writes it (the members of `value` are the ones of a real answer, with made-up texts). */
const REAL_VALUE = {
  stableId: 'openidm-sym-default',
  salt: 'fake-salt-not-a-real-value',
  purpose: 'idm.config.encryption',
  mac: 'fake-mac-not-a-real-value',
  keySize: 16,
  iv: 'fake-iv-not-a-real-value',
  data: 'fake-data-not-a-real-value',
  cipher: 'AES/CBC/PKCS5Padding',
};
const REAL_ENVELOPE = {
  $crypto: { type: 'x-simple-encryption', value: REAL_VALUE },
};

/** An entity of the connector servers with the given members. */
const connector = (members: Record<string, unknown> = {}) => ({
  _id: CONNECTOR_ID,
  connectorsLocation: 'connectors',
  ...members,
});

/** An entity of the IDM authentication configuration with the given members. */
const authentication = (members: Record<string, unknown> = {}) => ({
  _id: AUTHENTICATION_ID,
  ...members,
});

/** The split of the IDM authentication configuration, for an entity that is made up and so not typed. */
const splitAuthentication = (entity: unknown): PullResult =>
  splitIdmAuthenticationConfig(entity as IdObjectSkeletonInterface);

/** The split of the connector servers, for an entity that is made up and so not typed. */
const splitConnector = (entity: unknown): PullResult =>
  splitConnectorServersConfig(entity as IdObjectSkeletonInterface);

/** Everything that a result holds, also what is not enumerable. */
const everythingOf = (value: unknown): string =>
  inspect(value, { depth: null, showHidden: true });

/**
 * What a refusal is: no file, no owned folder, one finding of the kind `refused` that holds the id and a message and nothing
 * else, and no value anywhere in the result.
 * @param {PullResult} result the result of a split or a pull
 * @param {string} id the id of the entity
 * @returns {PullFinding} the finding
 */
function expectRefused(result: PullResult, id = CONNECTOR_ID): PullFinding {
  expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  expect(result.findings).toHaveLength(1);
  const [finding] = result.findings;
  expect(finding.kind).toBe('refused');
  expect(finding.id).toBe(id);
  expect(Object.keys(finding).sort()).toEqual(['id', 'kind', 'message']);
  expect(everythingOf(result)).not.toContain(CLEAR);
  return finding;
}

/**
 * What an accepted entity is: one file and no finding.
 * @param {PullResult} result the result of a split or a pull
 */
function expectAccepted(result: PullResult): void {
  expect(result.findings).toEqual([]);
  expect(result.fileSet.files).toHaveLength(1);
}

/**
 * Whether a split refuses an entity, without the expectations, for a loop that collects what went wrong.
 * @param {PullResult} result the result of a split
 * @returns {boolean} true if there is no file and one finding of the kind `refused`
 */
const isRefused = (result: PullResult): boolean =>
  result.fileSet.files.length === 0 &&
  result.fileSet.ownedFolders.length === 0 &&
  result.findings.length === 1 &&
  result.findings[0].kind === 'refused' &&
  !everythingOf(result).includes(CLEAR);

/**
 * Every place that a value could reach a person or a log from: a state whose handlers (print, error, verbose, debug,
 * curlirize and the three of the progress indicators) keep what they are given, and the console and the streams of the process.
 * The switches of the state for verbose, debug and curlirize output are on.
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
  state.setCreateProgressHandler((...parts) => {
    keep(...parts);
    return 'progress-id';
  });
  state.setUpdateProgressHandler(keep);
  state.setStopProgressHandler(keep);
  state.setVerbose(true);
  state.setDebug(true);
  state.setCurlirize(true);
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

// ── The places and the values that the rows below use ─────────────────────────────────────────────────────────────────

/**
 * The places of the connector servers where a member can be: the entry of each of the four lists, an entry of the list of
 * servers of a group, the top of the entity and six levels below it. Each builds an entity that holds the given members in
 * the place, and says how the place is told in a message.
 */
const PLACES: {
  where: string;
  build: (members: Record<string, unknown>) => unknown;
  path: string;
}[] = [
  ...LISTS.map((list) => ({
    where: `an entry of ${list}`,
    build: (members: Record<string, unknown>) =>
      connector({ [list]: [{ name: 'one', ...members }] }),
    path: `${list}[0].`,
  })),
  {
    where: 'an entry of the list of servers of a group',
    build: (members) =>
      connector({
        remoteConnectorServersGroups: [
          { name: 'group', serversList: [{ name: 'one' }, members] },
        ],
      }),
    path: 'remoteConnectorServersGroups[0].serversList[1].',
  },
  {
    where: 'the top of the entity',
    build: (members) => connector(members),
    path: '',
  },
  {
    where: 'six levels below the top of the entity',
    build: (members) =>
      connector({ a: { b: { c: { d: { e: { f: members } } } } } }),
    path: 'a.b.c.d.e.f.',
  },
];

/**
 * The twelve names that mark a secret, with the spellings that mean them: the five that were always looked at, then the seven
 * added to them.
 */
const NAMES: [string, string[]][] = [
  ['key', ['key', 'Key', 'KEY', 'k_e_y', '-key-']],
  ['secret', ['secret', 'Secret', 'SECRET', 'se_cret', 'secret-']],
  ['password', ['password', 'Password', 'PASSWORD', 'pass_word', 'pass-word']],
  [
    'sharedKey',
    ['sharedKey', 'sharedkey', 'SHAREDKEY', 'shared_key', 'shared-key'],
  ],
  [
    'clientSecret',
    [
      'clientSecret',
      'clientsecret',
      'Client_Secret',
      'client-secret',
      'CLIENT_SECRET',
    ],
  ],
  ['apiKey', ['apiKey', 'apikey', 'API_KEY', 'api-key', 'APIKEY']],
  [
    'accessToken',
    [
      'accessToken',
      'access_token',
      'ACCESS-TOKEN',
      'accesstoken',
      'ACCESSTOKEN',
    ],
  ],
  [
    'bindPassword',
    [
      'bindPassword',
      'bind_password',
      'BIND-PASSWORD',
      'bindpassword',
      'BINDPASSWORD',
    ],
  ],
  [
    'keyStorePassword',
    [
      'keyStorePassword',
      'key_store_password',
      'KEY-STORE-PASSWORD',
      'keystorepassword',
      'KEYSTOREPASSWORD',
    ],
  ],
  [
    'ldapPassword',
    [
      'ldapPassword',
      'ldap_password',
      'LDAP-PASSWORD',
      'ldappassword',
      'LDAPPASSWORD',
    ],
  ],
  [
    'privateKey',
    ['privateKey', 'private_key', 'PRIVATE-KEY', 'privatekey', 'PRIVATEKEY'],
  ],
  ['token', ['token', 'Token', 'TOKEN', 'to_ken', 'token-']],
];

/** What a member of that name may not hold: a value that is in the clear, or cannot be told from one. */
const CLEAR_VALUES: [string, unknown][] = [
  ['a text', CLEAR],
  ['a number', 40291377],
  ['a list', [CLEAR]],
  ['`false`', false],
  ['an object that is not an encrypted value', { other: CLEAR }],
];

/** What a member of that name may hold: nothing (`null` and an empty text are no secret), a reference and an encrypted value. */
const KEPT_VALUES: [string, unknown][] = [
  ['`null`', null],
  ['an empty text', ''],
  ['a reference', '&{esv.some.secret}'],
  ['an encrypted value', REAL_ENVELOPE],
];

// ── T-A: the four lists are lists of objects ──────────────────────────────────────────────────────────────────────────

describe('the lists of the connector servers', () => {
  describe.each(LISTS)('%s', (list) => {
    it.each([
      ['an object', {}],
      ['an object that holds a secret', { rcs: { key: CLEAR } }],
      ['a text', 'x'],
      ['a number', 5],
      ['`true`', true],
      ['`null`', null],
    ])('is refused, with no file, when it is %s', (_what, value) => {
      const finding = expectRefused(
        splitConnector(connector({ [list]: value }))
      );

      expect(finding.message).toBe(
        `The member "${list}" is not a list, so no file was written for the connector servers: a secret in the clear cannot be ruled out.`
      );
    });

    it.each([
      ['`null`', null],
      ['a number', 5],
      ['a text', 'x'],
      ['a list of texts', ['key']],
      ['a list that holds an object with a secret', [{ key: CLEAR }]],
    ])(
      'is refused, with no file, when an entry of it is %s: it is not an object that can be looked into',
      (_what, entry) => {
        const finding = expectRefused(
          splitConnector(connector({ [list]: [{ name: 'fine' }, entry] }))
        );

        expect(finding.message).toBe(
          `The member "${list}[1]" is not an object, so no file was written for the connector servers: a secret in the clear cannot be ruled out.`
        );
      }
    );

    it.each([
      ['not there', undefined],
      ['empty', []],
      ['a list of objects', [{ name: 'a' }, {}, { name: 'b', host: 'h' }]],
    ])('is accepted when it is %s', (_what, value) => {
      expectAccepted(splitConnector(connector({ [list]: value })));
    });
  });

  it('does not look at a member of another entity that has the name of a list: only the connector servers have them', () => {
    // the rule of the IDM authentication configuration has its own rows; here the lists are the ones of this type only
    expectAccepted(
      splitConnector(
        connector({
          other: { remoteConnectorServers: 'x', remoteConnectorClients: null },
        })
      )
    );
  });

  it('does not take a list that the entity inherits for a list that it has: the lists are own members', () => {
    const inherited = Object.create({ remoteConnectorServers: 'x' });
    Object.assign(inherited, { _id: CONNECTOR_ID });

    expectAccepted(splitConnector(inherited));
  });
});

// ── T-B: the twelve names, at any depth ────────────────────────────────────────────────────────────────────────────────

describe('a member that holds a secret by its name', () => {
  describe.each(
    NAMES.flatMap(([name, spellings]) =>
      spellings.map((spelling): [string, string] => [name, spelling])
    )
  )('%s written as `%s`', (_name, spelling) => {
    it.each(
      PLACES.map((place): [string, (typeof PLACES)[number]] => [
        place.where,
        place,
      ])
    )(
      'is refused when it holds anything but nothing, a reference or an encrypted value, in %s, and is accepted when it holds one of those',
      (_where, place) => {
        const wrong = CLEAR_VALUES.filter(
          ([, value]) =>
            !isRefused(splitConnector(place.build({ [spelling]: value })))
        ).map(([what]) => what);
        const kept = KEPT_VALUES.filter(([, value]) => {
          const result = splitConnector(place.build({ [spelling]: value }));
          return (
            result.findings.length !== 0 || result.fileSet.files.length !== 1
          );
        }).map(([what]) => what);

        expect({ notRefused: wrong, notAccepted: kept }).toEqual({
          notRefused: [],
          notAccepted: [],
        });
      }
    );
  });

  it('is accepted when it is `undefined`: a member with no value is not written', () => {
    expectAccepted(
      splitConnector(
        connector({ remoteConnectorServers: [{ key: undefined }] })
      )
    );
  });

  it.each([
    ['an empty list', { credentials: [] }],
    ['a flag', { passphrase: false }],
    ['a list of nothing', { authToken: [true, null, ''] }],
    ['an object without a text or a number', { credentials: { used: false } }],
    ['a list of encrypted values', { credentials: [REAL_ENVELOPE] }],
  ])(
    'is accepted when it holds %s at a name that is a secret only when it holds a text or a number, in both entities',
    (_what, members) => {
      expectAccepted(
        splitConnector(connector({ remoteConnectorServers: [members] }))
      );
      expectAccepted(
        splitAuthentication(authentication({ rsFilter: members }))
      );
    }
  );

  it.each([
    ['a text', { refreshToken: CLEAR }],
    ['a text in a list', { credentials: [CLEAR] }],
    ['a number', { passphrase: 40291377 }],
    ['a number in a list', { jwtKey: [40291377] }],
    ['a number in an object', { credentials: { pin: 40291377 } }],
    [
      'a secret of the first names below it',
      { credentials: { password: false } },
    ],
  ])(
    'is refused when it holds %s at such a name, in both entities',
    (_what, members) => {
      expectRefused(
        splitConnector(connector({ remoteConnectorServers: [members] }))
      );
      expectRefused(
        splitAuthentication(authentication({ rsFilter: members })),
        AUTHENTICATION_ID
      );
    }
  );

  it('is accepted in a server entry made from the template of IDM, whose proxy has no password, and the file holds the entry as the tenant has it', () => {
    // the members that `createConnectorServerCoreConfig` answers for `remoteConnectorServer`, with a host, a name and an
    // encrypted key put in
    const entry = {
      displayName: '',
      proxyPassword: null,
      proxyHost: null,
      enabled: true,
      usessl: false,
      proxyPort: 8080,
      port: 8759,
      name: 'matrix-rcs',
      host: 'rcs.matrix.example.com',
      proxyUser: null,
      housekeepingInterval: 20,
      connectionGroupCheckInterval: 60,
      pingPongInterval: 60,
      key: REAL_ENVELOPE,
      webSocketConnections: 2,
    };

    const result = splitConnector(
      connector({ remoteConnectorServers: [entry] })
    );

    expectAccepted(result);
    expect(
      JSON.parse(result.fileSet.files[0].content).remoteConnectorServers
    ).toEqual([entry]);
  });

  it.each(
    PLACES.map((place): [string, (typeof PLACES)[number]] => [
      place.where,
      place,
    ])
  )(
    'is told by its place in the message, for a member in %s',
    (_where, place) => {
      const finding = expectRefused(
        splitConnector(place.build({ password: CLEAR }))
      );

      expect(finding.message).toBe(
        `The member "${place.path}password" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
      );
    }
  );

  it('is told by its place in the message, and its value is not', () => {
    const finding = expectRefused(
      splitConnector(
        connector({
          remoteConnectorClients: [
            { name: 'c', clientId: 'x' },
            { key: CLEAR },
          ],
        })
      )
    );

    expect(finding.message).toBe(
      `The member "remoteConnectorClients[1].key" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
    );
  });

  it.each([
    ['a member whose name only holds a name of a secret', { keyAlias: CLEAR }],
    ['a policy of passwords', { passwordPolicy: { minLength: 8 } }],
    ['an address', { tokenIntrospectUrl: 'https://am.example.com/introspect' }],
    ['the plural of a name', { keys: ['a', 'b'], secrets: ['c'] }],
    ['a member that is named `key`', { name: 'key' }],
    ['a member that talks about a key', { description: 'the key' }],
    ['a name of a secret as the text of a member', { kind: 'password' }],
  ])(
    'is not taken for one: %s is written as the tenant has it',
    (_what, members) => {
      for (const place of PLACES) {
        expectAccepted(splitConnector(place.build(members)));
      }
    }
  );

  it('is refused when it is not directly in the entry but below it', () => {
    expectRefused(
      splitConnector(
        connector({
          remoteConnectorServers: [
            { name: 'one', options: { tls: { password: CLEAR } } },
          ],
        })
      )
    );
  });

  it('is refused in a list of lists, a place that has no name of a member', () => {
    expectRefused(
      splitConnector(
        connector({
          a: [[{ clientSecret: CLEAR }]],
          remoteConnectorServers: [],
        })
      )
    );
  });

  it('is not looked for in an encrypted value that stands in a member of another name: the legacy member `key` of its value is not a key', () => {
    expectAccepted(
      splitConnector(
        connector({
          remoteConnectorServers: [
            {
              name: 'a',
              credentials: {
                $crypto: {
                  type: 'x-simple-encryption',
                  value: {
                    cipher: 'c',
                    data: 'd',
                    iv: 'i',
                    key: 'legacy-text',
                  },
                },
              },
            },
          ],
        })
      )
    );
  });

  it('is not looked for in the value of another secret: one refused member is one place, and the value is not walked', () => {
    const finding = expectRefused(
      splitConnector(
        connector({ remoteConnectorServers: [{ key: { password: CLEAR } }] })
      )
    );

    expect(finding.message).not.toContain('more place');
  });
});

// ── T-C: the encrypted value ──────────────────────────────────────────────────────────────────────────────────────────

describe('an encrypted value', () => {
  /** An entity whose one server holds the given value as its key. */
  const withKey = (key: unknown) =>
    splitConnector(
      connector({ remoteConnectorServers: [{ name: 'one', key }] })
    );

  const envelope = (type: unknown, value: unknown) => ({
    $crypto: { type, value },
  });

  it.each([
    [
      'as IDM writes it, with the eight members of a real answer',
      REAL_ENVELOPE,
    ],
    [
      'a hash with an algorithm and the data',
      envelope('salted-hash', { algorithm: 'SHA-256', data: 'fake-hash' }),
    ],
    [
      'a legacy one, whose value holds a member `key` (the walk does not go into it)',
      envelope('x-simple-encryption', {
        cipher: 'c',
        data: 'd',
        iv: 'i',
        key: 'a-legacy-member-that-is-text',
      }),
    ],
    [
      'a type of letters, digits, dots, hyphens and underscores',
      envelope('x.simple_enc-1', { data: 'd' }),
    ],
    [
      'a number among the texts of the value',
      envelope('x', { data: 'd', keySize: 1.5 }),
    ],
  ])('is written as the tenant has it when it is %s', (_what, key) => {
    const result = withKey(key);

    expectAccepted(result);
    expect(
      JSON.parse(result.fileSet.files[0].content).remoteConnectorServers[0].key
    ).toEqual(key);
  });

  it('is not looked into beyond its shape: a text in `data` and a type that is a name are a cipher and a type, or not, and the two cannot be told apart', () => {
    expectAccepted(
      withKey(envelope('x-simple-encryption', { data: 'clear?' }))
    );
    expectAccepted(withKey(envelope('a-name-that-is-a-text', { data: 'd' })));
  });

  it.each([
    [
      'another member beside `$crypto`: a text',
      { ...REAL_ENVELOPE, password: CLEAR },
    ],
    [
      'another member beside `$crypto`: a number',
      { ...REAL_ENVELOPE, extra: 1 },
    ],
    [
      'another member beside `$crypto`: `key`',
      { ...REAL_ENVELOPE, key: CLEAR },
    ],
    [
      'another member beside `type` and `value`: a text',
      { $crypto: { ...REAL_ENVELOPE.$crypto, password: CLEAR } },
    ],
    [
      'another member beside `type` and `value`: a number',
      { $crypto: { ...REAL_ENVELOPE.$crypto, extra: 1 } },
    ],
    [
      'another member beside `type` and `value`: `key`',
      { $crypto: { ...REAL_ENVELOPE.$crypto, key: CLEAR } },
    ],
    [
      '`$crypto` that holds `$crypto`',
      { $crypto: { $crypto: REAL_ENVELOPE.$crypto } },
    ],
    ['`$crypto` that holds a text', { $crypto: CLEAR }],
    ['`$crypto` that holds `null`', { $crypto: null }],
    ['`$crypto` that holds a list', { $crypto: [CLEAR] }],
    ['`$crypto` that holds a number', { $crypto: 5 }],
    ['`$crypto` that holds nothing', { $crypto: {} }],
    ['nothing in `$crypto` but a type', { $crypto: { type: 'x' } }],
    [
      'nothing in `$crypto` but a value',
      { $crypto: { value: { data: CLEAR } } },
    ],
    [
      'a member in the value that is an object',
      envelope('x', { data: 'd', nested: { clear: CLEAR } }),
    ],
    [
      'a member in the value that is a list',
      envelope('x', { data: 'd', list: [CLEAR] }),
    ],
    [
      'a member in the value that is `true`',
      envelope('x', { data: 'd', flag: true }),
    ],
    [
      'a member in the value that is `null`',
      envelope('x', { data: 'd', nothing: null }),
    ],
    [
      'a member in the value that is `undefined`',
      envelope('x', { data: 'd', nothing: undefined }),
    ],
    ['a value without `data`', envelope('x', { cipher: 'c', iv: CLEAR })],
    ['a value whose `data` is empty', envelope('x', { data: '' })],
    ['a value whose `data` is a number', envelope('x', { data: 5 })],
    ['a value whose `data` is `null`', envelope('x', { data: null })],
    ['a value whose `data` is a list', envelope('x', { data: [CLEAR] })],
    [
      'a value whose `data` is inherited and not its own',
      envelope(
        'x',
        Object.assign(Object.create({ data: CLEAR }), { cipher: 'c' })
      ),
    ],
    [
      'a type that is inherited and not its own, beside another member',
      {
        $crypto: Object.assign(Object.create({ type: 'x' }), {
          extra: CLEAR,
          value: { data: 'd' },
        }),
      },
    ],
    [
      'a value that is inherited and not its own, beside another member',
      {
        $crypto: Object.assign(Object.create({ value: { data: 'd' } }), {
          type: 'x',
          extra: CLEAR,
        }),
      },
    ],
    ['a value that is a text', envelope('x', CLEAR)],
    ['a value that is a list', envelope('x', [CLEAR])],
    ['a value that is an empty list', envelope('x', [])],
    ['a value that is `null`', envelope('x', null)],
    ['a value that is a number', envelope('x', 5)],
    ['a type with a space', envelope('x y', { data: CLEAR })],
    ['a type with `=`', envelope('x=y', { data: CLEAR })],
    ['a type with `/`', envelope('x/y', { data: CLEAR })],
    ['a type with a newline at the end', envelope('x\n', { data: CLEAR })],
    ['an empty type', envelope('', { data: CLEAR })],
    ['a type that is a number', envelope(5, { data: CLEAR })],
    ['a type that is `null`', envelope(null, { data: CLEAR })],
  ])('is refused when it is %s', (_what, key) => {
    expectRefused(withKey(key));
  });
});

// ── T-D: a reference ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('a reference to a secret', () => {
  it.each(
    NAMES.map(([name, spellings]): [string, string] => [name, spellings[0]])
  )(
    'is refused with a default, for `%s`: the default is a value that is in the clear',
    (_name, spelling) => {
      for (const text of [
        `&{esv.a|${CLEAR}}`,
        '&{esv.a|}',
        `&{|${CLEAR}}`,
        `&{esv.a|${CLEAR}|${CLEAR}}`,
      ]) {
        expectRefused(
          splitConnector(
            connector({ remoteConnectorServers: [{ [spelling]: text }] })
          )
        );
      }
    }
  );

  it.each([
    [
      'a name of letters, digits, dots, hyphens and underscores',
      '&{a.b-c_d.Z9}',
    ],
    ['a short name', '&{a}'],
  ])('is accepted when it is %s', (_what, text) => {
    expectAccepted(
      splitConnector(connector({ remoteConnectorServers: [{ key: text }] }))
    );
  });

  it.each(
    NAMES.flatMap(([, spellings]) => spellings.map((spelling) => [spelling]))
  )(
    'is refused as `%s` in every place of the connector servers when it is the stock default of ForgeOps: only the IDM authentication configuration accepts it',
    (spelling) => {
      for (const place of PLACES) {
        expectRefused(
          splitConnector(
            place.build({ [spelling]: '&{rs.client.secret|password}' })
          )
        );
      }
    }
  );

  it('is not the stock default of a ForgeOps deployment in the connector servers: that default is accepted for the IDM authentication configuration only', () => {
    expectRefused(
      splitConnector(
        connector({
          remoteConnectorServers: [{ key: '&{rs.client.secret|password}' }],
        })
      )
    );
    expectRefused(
      splitConnector(
        connector({ other: { clientSecret: '&{rs.client.secret|password}' } })
      )
    );
  });
});

// ── T-E: the message of a refusal ─────────────────────────────────────────────────────────────────────────────────────

describe('the message of a refusal', () => {
  /** The message of the refusal of an entity that holds the given members. */
  const messageOf = (members: Record<string, unknown>): string =>
    expectRefused(splitConnector(connector(members))).message;

  /** An entry of `remoteConnectorServers` with a name and a key. */
  const server = (name: unknown, key: unknown = CLEAR) => ({ name, key });

  it('says what the first of the old rule said for a key of a server, word for word: this is the text that a caller may match', () => {
    expect(messageOf({ remoteConnectorServers: [server('matrix-rcs')] })).toBe(
      'The entry "matrix-rcs" of remoteConnectorServers holds a key that is neither a reference to a secret (&{name}) nor an encrypted value ({ "$crypto": ... }), so no file was written for the connector servers: a key is never written in the clear.'
    );
  });

  it.each([
    [1, 'and 1 more entry, hold'],
    [2, 'and 2 more entries, hold'],
  ])(
    'counts the other keys of servers as the old rule did: %s more',
    (others, words) => {
      const servers = Array.from({ length: others + 1 }, (_, index) =>
        server(`rcs-${index}`)
      );

      expect(messageOf({ remoteConnectorServers: servers })).toBe(
        `The entry "rcs-0" of remoteConnectorServers, ${words} a key that is neither a reference to a secret (&{name}) nor an encrypted value ({ "$crypto": ... }), so no file was written for the connector servers: a key is never written in the clear.`
      );
    }
  );

  it('says a member that is not a key of a server as a place, with the same refusal', () => {
    expect(
      messageOf({ remoteConnectorServers: [{ name: 'a', Key: CLEAR }] })
    ).toBe(
      `The member "remoteConnectorServers[0].Key" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
    );
    expect(messageOf({ rsFilter: { clientSecret: CLEAR } })).toBe(
      `The member "rsFilter.clientSecret" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
    );
  });

  it('says a list that is not a list, and an entry that is not an object, in their own words', () => {
    expect(messageOf({ remoteConnectorClients: 'x' })).toBe(
      'The member "remoteConnectorClients" is not a list, so no file was written for the connector servers: a secret in the clear cannot be ruled out.'
    );
    expect(
      messageOf({ remoteConnectorClientsGroups: [{ name: 'g' }, 5] })
    ).toBe(
      'The member "remoteConnectorClientsGroups[1]" is not an object, so no file was written for the connector servers: a secret in the clear cannot be ruled out.'
    );
  });

  it.each([
    [1, ' 1 more place is refused as well.'],
    [2, ' 2 more places are refused as well.'],
    [3, ' 3 more places are refused as well.'],
  ])(
    'counts the other places when the first is not a key of a server: %s more',
    (others, words) => {
      const members: Record<string, unknown> = {
        rsFilter: { password: CLEAR },
      };
      for (let index = 0; index < others; index += 1) {
        members[`other${index}`] = { secret: CLEAR };
      }

      expect(messageOf(members)).toBe(
        `The member "rsFilter.password" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.${words}`
      );
    }
  );

  it('does not say the keys of servers when one of the others is somewhere else: then the first is a place too', () => {
    expect(
      messageOf({
        remoteConnectorServers: [server('rcs-a')],
        remoteConnectorClients: [{ password: CLEAR }],
      })
    ).toBe(
      `The member "remoteConnectorServers[0].key" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear. 1 more place is refused as well.`
    );
  });

  it('names the first place in the order of the walk, which goes into a member before it goes to the next one', () => {
    expect(
      messageOf({ a: { password: CLEAR }, key: CLEAR }).startsWith(
        'The member "a.password" holds'
      )
    ).toBe(true);
    expect(
      messageOf({ key: CLEAR, a: { password: CLEAR } }).startsWith(
        'The member "key" holds'
      )
    ).toBe(true);
    expect(
      messageOf({
        remoteConnectorClients: [{ key: CLEAR }],
        remoteConnectorServers: [{ key: CLEAR }],
      }).startsWith('The member "remoteConnectorClients[0].key" holds')
    ).toBe(true);
  });

  it('names a place of a list that is not a list before the secrets that follow it, and does not go into it', () => {
    const message = messageOf({
      remoteConnectorServers: { rcs: { key: CLEAR } },
      rsFilter: { clientSecret: CLEAR },
    });

    expect(message).toBe(
      'The member "remoteConnectorServers" is not a list, so no file was written for the connector servers: a secret in the clear cannot be ruled out. 1 more place is refused as well.'
    );
  });

  it('does not count a place twice: a refused member is not walked', () => {
    const message = messageOf({
      rsFilter: { password: { secret: CLEAR, key: CLEAR } },
    });

    expect(message).not.toContain('more place');
  });

  describe('writes the names that came from the tenant safely', () => {
    /** The place of a refusal for a `password` below a member of the entity that has this name. */
    function placeOf(name: string): string {
      const message = messageOf({ [name]: { password: CLEAR } });
      const start = 'The member ';
      return message.slice(
        message.indexOf(start) + start.length,
        message.lastIndexOf(' holds ')
      );
    }

    it.each([
      ['a plain name', 'secrets', 'secrets'],
      ['a quote', 'a"b', 'a\\"b'],
      ['a backslash', 'a\\b', 'a\\\\b'],
      ['a control character', 'a\u0007b', 'a\\u{7}b'],
      ['a line separator', 'a\u2028b', 'a\\u{2028}b'],
      ['a paragraph separator', 'a\u2029b', 'a\\u{2029}b'],
      ['a bidirectional control', 'a\u202eb', 'a\\u{202e}b'],
      ['a zero-width space', 'a\u200bb', 'a\\u{200b}b'],
      ['a lone high surrogate', 'a\ud800b', 'a\\u{d800}b'],
      ['a lone low surrogate', 'a\udc00b', 'a\\u{dc00}b'],
      ['a character of the private use area', 'a\ue000b', 'a\\u{e000}b'],
      ['a letter outside the first plane', 'a😀b', 'a😀b'],
      ['a letter that is not ASCII', 'Passwort – 東京', 'Passwort – 東京'],
    ])('escapes %s in the name of a member', (_what, name, shown) => {
      expect(placeOf(name)).toBe(`"${shown}.password"`);
    });

    it.each([
      ['63 characters', 'x'.repeat(63), `"${'x'.repeat(63)}.password"`],
      [
        'exactly 64 characters, which are not cut',
        'x'.repeat(64),
        `"${'x'.repeat(64)}.password"`,
      ],
      [
        '65 characters, cut at 64 with a mark',
        'x'.repeat(65),
        `"${'x'.repeat(64)}....password"`,
      ],
      [
        '200 characters, cut at 64',
        'x'.repeat(200),
        `"${'x'.repeat(64)}....password"`,
      ],
      [
        '64 letters outside the first plane, which are counted as letters',
        '😀'.repeat(64),
        `"${'😀'.repeat(64)}.password"`,
      ],
      [
        '65 letters outside the first plane, cut at 64 letters',
        '😀'.repeat(65),
        `"${'😀'.repeat(64)}....password"`,
      ],
    ])(
      'cuts the name of a member at 64 characters: %s',
      (_what, name, expected) => {
        expect(placeOf(name)).toBe(expected);
      }
    );

    it('cuts the whole place at 128 characters, with a mark inside the quotes', () => {
      const names = Array.from({ length: 10 }, (_, index) =>
        String.fromCharCode(97 + index).repeat(19)
      );
      let members: Record<string, unknown> = { password: CLEAR };
      for (const name of [...names].reverse()) members = { [name]: members };
      const full = `${names.join('.')}.password`;

      expect(full.length).toBeGreaterThan(128);
      expect(placeOf('start')).toBe('"start.password"');
      expect(messageOf(members)).toContain(`"${full.slice(0, 128)}..."`);
    });

    it('tells a place of exactly 128 characters whole', () => {
      const names = ['a'.repeat(59), 'b'.repeat(59)];
      const full = `${names.join('.')}.password`;
      expect(full.length).toBe(128);
      const members = { [names[0]]: { [names[1]]: { password: CLEAR } } };

      expect(messageOf(members)).toContain(`"${full}"`);
    });

    it('is not fooled by a name that looks like the end of a place: a name is one piece of the place', () => {
      const message = messageOf({ 'a" holds ': { password: CLEAR } });

      expect(
        message.startsWith('The member "a\\" holds .password" holds ')
      ).toBe(true);
    });

    it('holds no character that ends a line or changes the direction of a terminal, whatever the names are', () => {
      const message = messageOf({
        [`a\u202e\u0007\u2028${'x'.repeat(100)}`]: { password: CLEAR },
      });

      expect(message).not.toMatch(
        /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/
      );
      expect(message.length).toBeLessThan(400);
    });

    it('shows a name that is the text of the secret itself: a name is text of the tenant, as the name of an entry is', () => {
      // the one row where the text is allowed in a message: it is the name of a member, never the value of one
      const finding = splitConnector(
        connector({ [CLEAR]: { password: 'x' } })
      ).findings;

      expect(finding).toHaveLength(1);
      expect(finding[0].message).toContain(CLEAR);
    });
  });

  it('holds no word of a command line, whatever the place is', () => {
    const messages = [
      messageOf({ remoteConnectorServers: [server('a')] }),
      messageOf({ rsFilter: { password: CLEAR } }),
      messageOf({ remoteConnectorServers: 'x' }),
      messageOf({ remoteConnectorServers: [5] }),
      messageOf({ rsFilter: { password: CLEAR }, other: { key: CLEAR } }),
    ];

    for (const message of messages) {
      expect(message).not.toMatch(/--|command|option|FRODO_|\.md\b|\bcli\b/i);
      expect(message).not.toContain(CLEAR);
    }
  });

  it('is one finding and a message that stays short when 5,000 places are refused', () => {
    const servers = Array.from({ length: 5000 }, (_, index) =>
      server(`rcs-${index}`)
    );

    const result = splitConnector(
      connector({ remoteConnectorServers: servers })
    );
    const finding = expectRefused(result);

    expect(finding.message).toContain('and 4999 more entries, hold');
    expect(finding.message.length).toBeLessThan(400);
  });

  it('does not change the entity it is given, also when it refuses it: the walk reads and writes nothing', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
      }
      return value;
    };
    const refused = deepFreeze(
      connector({
        remoteConnectorServers: [server('a'), 5],
        rsFilter: { list: [{ password: CLEAR }] },
      })
    );
    const before = JSON.stringify(refused);

    expectRefused(splitConnector(refused));

    expect(JSON.stringify(refused)).toBe(before);
  });
});

// ── T-F: a walk that cannot be fooled ────────────────────────────────────────────────────────────────────────────────

describe('the walk over an entity', () => {
  it('goes 20,000 levels down to a secret without a call stack that is used up: it does not recurse', () => {
    let inner: Record<string, unknown> = { password: CLEAR };
    for (let level = 0; level < 20000; level += 1) inner = { a: inner };

    const result = splitConnector(connector({ deep: inner }));

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].message.length).toBeLessThan(400);
    expect(result.findings[0].message).not.toContain(CLEAR);
  });

  it('ends on an entity that holds itself, and refuses it when it holds a secret in the clear', () => {
    const cycle: Record<string, unknown> = connector({ name: 'loop' });
    cycle.self = cycle;
    cycle.nested = { back: cycle, key: CLEAR };

    expectRefused(splitConnector(cycle));
  });

  it('ends on an entity that holds itself and no secret: the walk leaves it to the file to say that it cannot be written', () => {
    const cycle: Record<string, unknown> = connector({ name: 'loop' });
    cycle.self = cycle;

    // the file is JSON, and a cycle is not: the one that stops is the writing of the file, after the walk has ended
    expect(() => splitConnector(cycle)).toThrow(TypeError);
  });

  it('goes into a member that is named `__proto__` as the tenant sent it: JSON makes it an own member like any other', () => {
    const entity = JSON.parse(
      `{"_id":"${CONNECTOR_ID}","remoteConnectorServers":[{"name":"n","__proto__":{"key":"${CLEAR}"}}]}`
    );

    expectRefused(splitConnector(entity));
    expectRefused(
      splitConnector(
        JSON.parse(`{"_id":"x","__proto__":{"password":"${CLEAR}"}}`)
      )
    );
  });

  it('does not read a member that an entry only inherits', () => {
    const entry = Object.create({ key: CLEAR });
    entry.name = 'inheriting';

    expectAccepted(
      splitConnector(connector({ remoteConnectorServers: [entry] }))
    );
  });

  it('does not depend on the order of the members of the entity', () => {
    const forward = { _id: CONNECTOR_ID, rsFilter: { password: CLEAR }, a: 1 };
    const backward = { a: 1, rsFilter: { password: CLEAR }, _id: CONNECTOR_ID };

    expect(splitConnector(forward).findings).toEqual(
      splitConnector(backward).findings
    );
    expectRefused(splitConnector(forward));
  });

  it('goes into a list of any length: a secret in the last of 10,000 entries is found', () => {
    const entries = Array.from({ length: 10000 }, (_, index) => ({
      name: `rcs-${index}`,
    }));
    entries.push({ name: 'last', key: CLEAR } as never);

    const finding = expectRefused(
      splitConnector(connector({ remoteConnectorServers: entries }))
    );

    expect(finding.message).toContain('"last"');
  });

  it.each([
    ['null', null],
    ['a text', 'text'],
    ['a number', 5],
    ['a list that holds no object', []],
  ])('has nothing to look at in an answer that is %s', (_what, answered) => {
    expect(splitConnector(answered).findings).toEqual([]);
  });

  it('looks into a list that is the whole answer, which holds no list of the connector servers', () => {
    expectRefused(splitConnector([{ password: CLEAR }]));
  });
});

// ── T-G: the pull ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe('the pull of the connector servers when the tenant answers with a secret in the clear', () => {
  const entityWith = (members: Record<string, unknown>) =>
    connector(members) as IdObjectSkeletonInterface;

  it.each([
    [
      'a key of a server',
      { remoteConnectorServers: [{ name: 'a', key: CLEAR }] },
    ],
    [
      'a secret of a client',
      { remoteConnectorClients: [{ name: 'a', clientSecret: CLEAR }] },
    ],
    [
      'a password in a group',
      {
        remoteConnectorServersGroups: [
          { name: 'g', serversList: [{ name: 'a', password: CLEAR }] },
        ],
      },
    ],
    [
      'a list that is not a list',
      { remoteConnectorClientsGroups: { rcs: { key: CLEAR } } },
    ],
  ])(
    'writes no file for %s, gives one finding, sends one request and shows the value nowhere',
    async (_what, members) => {
      const state = newState();
      const heard = listen(state);
      const requests = answer({ data: entityWith(members) });
      let result: PullResult;
      try {
        result = await pullConnectorServersConfig({ state });
      } finally {
        heard.restore();
      }

      expect(seen(requests)).toHaveLength(1);
      expectRefused(result);
      expect(JSON.stringify(result)).not.toContain(CLEAR);
      expect(heard.text()).not.toContain(CLEAR);
    }
  );

  it('does the same through the facade of an instance of the library, with the switches of the state on', async () => {
    const library = FrodoLib({ host: HOST, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const heard = listen(library.state);
    const requests = answer({
      data: entityWith({ remoteConnectorClients: [{ secret: CLEAR }] }),
    });
    let result: PullResult;
    try {
      result = await library.idm.config.pullConnectorServersConfig();
    } finally {
      heard.restore();
    }

    expect(seen(requests)).toHaveLength(1);
    expectRefused(result);
    expect(heard.text()).not.toContain(CLEAR);
  });

  it('does not throw, so that no error can carry the value', async () => {
    answer({
      data: entityWith({ remoteConnectorServers: [{ password: CLEAR }] }),
    });

    await expect(
      pullConnectorServersConfig({ state: newState() })
    ).resolves.toBeDefined();
  });
});

// ── The IDM authentication configuration ──────────────────────────────────────────────────────────────────────────────

describe('the IDM authentication configuration', () => {
  /** The places of the entity where a member can be: the top, the filter of the resource server, a mapping in a list, a list in a list and six levels down. */
  const AUTH_PLACES: {
    where: string;
    build: (members: Record<string, unknown>) => unknown;
    path: string;
  }[] = [
    {
      where: 'the top of the entity',
      build: (members) => authentication(members),
      path: '',
    },
    {
      where: 'the filter of the resource server',
      build: (members) => authentication({ rsFilter: members }),
      path: 'rsFilter.',
    },
    {
      where: 'an entry of a list of mappings',
      build: (members) =>
        authentication({
          rsFilter: { staticUserMapping: [{ subject: 'a' }, members] },
        }),
      path: 'rsFilter.staticUserMapping[1].',
    },
    {
      where: 'a list in a list',
      build: (members) => authentication({ a: [[members]] }),
      path: 'a[0][0].',
    },
    {
      where: 'six levels below the top of the entity',
      build: (members) =>
        authentication({ a: { b: { c: { d: { e: { f: members } } } } } }),
      path: 'a.b.c.d.e.f.',
    },
  ];

  describe.each(
    NAMES.flatMap(([name, spellings]) =>
      spellings.map((spelling): [string, string] => [name, spelling])
    )
  )('%s written as `%s`', (_name, spelling) => {
    it.each(
      AUTH_PLACES.map((place): [string, (typeof AUTH_PLACES)[number]] => [
        place.where,
        place,
      ])
    )(
      'is refused when it holds anything but nothing, a reference or an encrypted value, in %s, and is accepted when it holds one of those',
      (_where, place) => {
        const wrong = CLEAR_VALUES.filter(
          ([, value]) =>
            !isRefused(splitAuthentication(place.build({ [spelling]: value })))
        ).map(([what]) => what);
        const kept = KEPT_VALUES.filter(([, value]) => {
          const result = splitAuthentication(
            place.build({ [spelling]: value })
          );
          return (
            result.findings.length !== 0 || result.fileSet.files.length !== 1
          );
        }).map(([what]) => what);

        expect({ notRefused: wrong, notAccepted: kept }).toEqual({
          notRefused: [],
          notAccepted: [],
        });
      }
    );
  });

  it('is accepted when the secret of the resource server is not there, as the Cloud answers: 25 of the recorded answers have none', () => {
    expectAccepted(
      splitAuthentication(authentication({ rsFilter: { clientId: 'idm' } }))
    );
    expectAccepted(
      splitAuthentication(
        authentication({ rsFilter: { clientSecret: undefined } })
      )
    );
  });

  it.each(
    AUTH_PLACES.map((place): [string, (typeof AUTH_PLACES)[number]] => [
      place.where,
      place,
    ])
  )('tells the place in the message, for a member in %s', (_where, place) => {
    const finding = expectRefused(
      splitAuthentication(place.build({ password: CLEAR })),
      AUTHENTICATION_ID
    );

    expect(finding.message).toBe(
      `The member "${place.path}password" holds ${NEITHER}, so no file was written for the IDM authentication configuration: a secret is never written in the clear.`
    );
  });

  it('says the secret of the resource server, word for word', () => {
    const finding = expectRefused(
      splitAuthentication(
        authentication({ rsFilter: { clientSecret: CLEAR } })
      ),
      AUTHENTICATION_ID
    );

    expect(finding.message).toBe(
      `The member "rsFilter.clientSecret" holds ${NEITHER}, so no file was written for the IDM authentication configuration: a secret is never written in the clear.`
    );
  });

  it('counts the other places, as the connector servers do, and never says the entry of a server: this type has none', () => {
    const finding = expectRefused(
      splitAuthentication(
        authentication({
          remoteConnectorServers: [{ name: 'a', key: CLEAR }],
          rsFilter: { clientSecret: CLEAR },
        })
      ),
      AUTHENTICATION_ID
    );

    expect(finding.message).toBe(
      `The member "remoteConnectorServers[0].key" holds ${NEITHER}, so no file was written for the IDM authentication configuration: a secret is never written in the clear. 1 more place is refused as well.`
    );
  });

  it('does not look at the four lists of the connector servers: they are members of another entity, and a secret is looked for in them by its name only', () => {
    expectAccepted(
      splitAuthentication(
        authentication({
          remoteConnectorServers: 'x',
          remoteConnectorClients: [null, 5, ['key']],
          remoteConnectorServersGroups: {},
          remoteConnectorClientsGroups: null,
        })
      )
    );
  });

  describe('the stock reference of ForgeOps, `&{rs.client.secret|password}`', () => {
    it.each(
      AUTH_PLACES.map((place): [string, (typeof AUTH_PLACES)[number]] => [
        place.where,
        place,
      ])
    )(
      'is accepted for every secret of this entity, as the tenant answers it: in %s',
      (_where, place) => {
        for (const [, spellings] of NAMES) {
          const result = splitAuthentication(
            place.build({ [spellings[0]]: STOCK })
          );
          expectAccepted(result);
          expect(result.fileSet.files[0].content).toContain(STOCK);
        }
      }
    );

    it.each([
      ['another default', '&{rs.client.secret|Password}'],
      ['another plain word as the default', '&{rs.client.secret|changeit}'],
      ['a default with a space after it', '&{rs.client.secret|password }'],
      ['a default that has more in it', '&{rs.client.secret|passwords}'],
      ['two defaults', '&{rs.client.secret|password|password}'],
      ['another name', '&{other.secret|password}'],
      ['a name in another case', '&{RS.client.secret|password}'],
      ['a space before it', ` ${STOCK}`],
      ['a space after it', `${STOCK} `],
      ['a newline after it', `${STOCK}\n`],
      ['text before it', `x${STOCK}`],
      ['text after it', `${STOCK}x`],
      ['an empty default', '&{rs.client.secret|}'],
      ['a default that is a clear text', `&{rs.client.secret|${CLEAR}}`],
      ['the default without the reference', 'password'],
    ])('is not accepted with %s: only that text is', (_what, text) => {
      expectRefused(
        splitAuthentication(
          authentication({ rsFilter: { clientSecret: text } })
        ),
        AUTHENTICATION_ID
      );
    });

    it('is accepted for the IDM authentication configuration and not for the connector servers', () => {
      expectAccepted(
        splitAuthentication(
          authentication({ rsFilter: { clientSecret: STOCK } })
        )
      );
      expectRefused(
        splitConnector(connector({ remoteConnectorServers: [{ key: STOCK }] }))
      );
    });
  });

  it('goes 20,000 levels down to a secret, and ends on an entity that holds itself', () => {
    let inner: Record<string, unknown> = { password: CLEAR };
    for (let level = 0; level < 20000; level += 1) inner = { a: inner };
    const cycle: Record<string, unknown> = authentication({ name: 'loop' });
    cycle.self = cycle;
    cycle.nested = { back: cycle, clientSecret: CLEAR };

    expect(
      splitAuthentication(authentication({ deep: inner })).findings
    ).toHaveLength(1);
    expectRefused(splitAuthentication(cycle), AUTHENTICATION_ID);
  });

  it('writes no file and owns no folder when it refuses, so that a consumer that removes what a file set owns removes nothing', () => {
    const { fileSet } = splitAuthentication(
      authentication({ rsFilter: { clientSecret: CLEAR } })
    );

    expect(fileSet.files).toEqual([]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  describe('the pull, when the tenant answers with a secret in the clear', () => {
    const entityWith = (members: Record<string, unknown>) =>
      authentication(members) as IdObjectSkeletonInterface;

    it.each([
      [
        'the secret of the resource server',
        { rsFilter: { clientSecret: CLEAR } },
      ],
      [
        'a password in a mapping',
        {
          rsFilter: { staticUserMapping: [{ subject: 'a', password: CLEAR }] },
        },
      ],
      ['a key at the top', { key: CLEAR }],
      [
        'a reference with a default that is a text',
        { rsFilter: { clientSecret: `&{rs.client.secret|${CLEAR}}` } },
      ],
    ])(
      'writes no file for %s, gives one finding, sends one request and shows the value nowhere',
      async (_what, members) => {
        const state = newState();
        const heard = listen(state);
        const requests = answer({ data: entityWith(members) });
        let result: PullResult;
        try {
          result = await pullIdmAuthenticationConfig({ state });
        } finally {
          heard.restore();
        }

        expect(seen(requests)).toHaveLength(1);
        expectRefused(result, AUTHENTICATION_ID);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
        expect(heard.text()).not.toContain(CLEAR);
      }
    );

    it('does the same through the facade of an instance of the library, with the switches of the state on', async () => {
      const library = FrodoLib({ host: HOST, deploymentType: 'forgeops' });
      library.state.setBearerTokenMeta({
        access_token: 'sample-bearer-token',
        token_type: 'Bearer',
        scope: 'fr:idm:*',
        expires_in: 3600,
        expires: Date.now() + 60 * 60 * 1000,
      } as never);
      const heard = listen(library.state);
      const requests = answer({
        data: entityWith({ rsFilter: { clientSecret: CLEAR } }),
      });
      let result: PullResult;
      try {
        result = await library.idm.config.pullIdmAuthenticationConfig();
      } finally {
        heard.restore();
      }

      expect(seen(requests)).toHaveLength(1);
      expectRefused(result, AUTHENTICATION_ID);
      expect(heard.text()).not.toContain(CLEAR);
    });

    it('does not throw, so that no error can carry the value', async () => {
      answer({ data: entityWith({ rsFilter: { clientSecret: CLEAR } }) });

      await expect(
        pullIdmAuthenticationConfig({ state: newState() })
      ).resolves.toBeDefined();
    });

    it('writes the file for the stock deployment of ForgeOps, as it answers', async () => {
      answer({
        data: entityWith({
          rsFilter: { clientSecret: STOCK, clientId: 'idm' },
        }),
      });

      const result = await pullIdmAuthenticationConfig({ state: newState() });

      expectAccepted(result);
      expect(result.fileSet.files[0].content).toContain(
        `"clientSecret": "${STOCK}"`
      );
    });
  });
});

// ── A `$crypto` member that is not a closed encrypted value is not a hiding place ─────────────────────────────────────────

describe.each([
  [
    'the connector servers',
    (members: Record<string, unknown>) => splitConnector(connector(members)),
    CONNECTOR_ID,
    'the connector servers',
  ],
  [
    'the IDM authentication configuration',
    (members: Record<string, unknown>) =>
      splitAuthentication(authentication(members)),
    AUTHENTICATION_ID,
    'the IDM authentication configuration',
  ],
])('%s: a member called `$crypto`', (_entity, split, id, subject) => {
  /** The legacy encrypted value, whose `value` holds a member `key` that is a text: it is closed, so it is not looked into. */
  const LEGACY = {
    $crypto: {
      type: 'x-simple-encryption',
      value: { cipher: 'c', data: 'd', iv: 'i', key: 'legacy-alias' },
    },
  };

  it.each([
    [
      'a clear key in the `$crypto` of a member of another name',
      { foo: { $crypto: { key: CLEAR } } },
      'foo.$crypto.key',
    ],
    [
      'a clear password deep in such a `$crypto`',
      { foo: { $crypto: { a: { b: { password: CLEAR } } } } },
      'foo.$crypto.a.b.password',
    ],
    [
      'a `$crypto` at the top of the entity',
      { $crypto: { secret: CLEAR } },
      '$crypto.secret',
    ],
    [
      'a `$crypto` in an entry of a list',
      { foo: [{ $crypto: { secret: CLEAR } }] },
      'foo[0].$crypto.secret',
    ],
    [
      'a `$crypto` that is a list',
      { foo: { $crypto: [{ password: CLEAR }] } },
      'foo.$crypto[0].password',
    ],
    [
      'a `$crypto` that has a type and a value, and a clear shared key in an object of the value',
      {
        foo: {
          $crypto: {
            type: 'x',
            value: { data: 'd', nested: { sharedKey: CLEAR } },
          },
        },
      },
      'foo.$crypto.value.nested.sharedKey',
    ],
    [
      'a `$crypto` that is a text, with a clear secret beside it',
      { foo: { $crypto: 'text', secret: CLEAR } },
      'foo.secret',
    ],
    [
      'a clear password beside a closed encrypted value, which is not hidden by it',
      { foo: { $crypto: REAL_ENVELOPE.$crypto, other: { password: CLEAR } } },
      'foo.other.password',
    ],
    [
      'a clear key in a `$crypto` below a list in a list',
      { a: [[{ $crypto: { key: CLEAR } }]] },
      'a[0][0].$crypto.key',
    ],
  ])(
    'is walked like any member, so that %s is refused',
    (_what, members, path) => {
      const finding = expectRefused(split(members), id);

      expect(finding.message).toBe(
        `The member "${path}" holds ${NEITHER}, so no file was written for ${subject}: a secret is never written in the clear.`
      );
    }
  );

  it('is not walked into when it is the value of a secret that is refused: that is one place, as for any value of a secret', () => {
    const finding = expectRefused(
      split({ key: { $crypto: { password: CLEAR } } }),
      id
    );

    expect(finding.message).toBe(
      `The member "key" holds ${NEITHER}, so no file was written for ${subject}: a secret is never written in the clear.`
    );
  });

  it('is not looked into when it is a closed encrypted value in a member of another name: its legacy member `key` is a text of the value', () => {
    const result = split({
      credentials: LEGACY,
      list: [{ other: LEGACY }, LEGACY],
      deep: { a: { b: LEGACY } },
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });

  it('is not looked into either when the closed encrypted value is of another type than the usual one: a text member `key` in its `value` is a text of the value', () => {
    const hash = {
      $crypto: {
        type: 'salted-hash',
        value: { algorithm: 'SHA-256', data: 'd', key: 'legacy-alias' },
      },
    };
    const result = split({
      credentials: hash,
      list: [{ other: hash }, hash],
      deep: { a: { b: hash } },
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });

  it('is told as one place when several of them hold a clear secret, the first in the order of the entity', () => {
    const finding = expectRefused(
      split({
        first: { $crypto: { key: CLEAR } },
        second: { $crypto: { password: CLEAR } },
      }),
      id
    );

    expect(finding.message).toBe(
      `The member "first.$crypto.key" holds ${NEITHER}, so no file was written for ${subject}: a secret is never written in the clear. 1 more place is refused as well.`
    );
  });
});

describe('a closed encrypted value in the connector servers', () => {
  const closed = (type: string) => ({
    $crypto: {
      type,
      value: { cipher: 'c', data: 'd', iv: 'i', key: 'legacy-alias' },
    },
  });

  it.each(
    LISTS.flatMap((list) =>
      ['x-simple-encryption', 'salted-hash'].map((type): [string, string] => [
        list,
        type,
      ])
    )
  )(
    'is not looked into when it is an entry of %s, whatever its type (%s): its text member `key` is a text of the value',
    (list, type) => {
      const result = splitConnector(connector({ [list]: [closed(type)] }));

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(1);
    }
  );

  it('is not looked into when it is an entry among others, and the others are looked at', () => {
    const finding = expectRefused(
      splitConnector(
        connector({
          remoteConnectorClients: [
            closed('x-simple-encryption'),
            { name: 'c', secret: CLEAR },
          ],
        })
      )
    );

    expect(finding.message).toBe(
      `The member "remoteConnectorClients[1].secret" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
    );
  });
});

describe('a member called `$crypto` in the connector servers', () => {
  it.each([
    [
      'an entry of the list of clients',
      {
        remoteConnectorClients: [
          { name: 'c', foo: { $crypto: { key: CLEAR } } },
        ],
      },
      'remoteConnectorClients[0].foo.$crypto.key',
    ],
    [
      'an entry of the list of servers, beside its key',
      {
        remoteConnectorServers: [
          { name: 'a', key: '&{esv.a}', $crypto: { key: CLEAR } },
        ],
      },
      'remoteConnectorServers[0].$crypto.key',
    ],
  ])('holds a clear secret in %s that is refused', (_what, members, path) => {
    const finding = expectRefused(splitConnector(connector(members)));

    expect(finding.message).toBe(
      `The member "${path}" holds ${NEITHER}, so no file was written for the connector servers: a secret is never written in the clear.`
    );
  });
});

describe('the help of the pull of the connector servers', () => {
  it('says when the key of a server is named by the name of its entry, and that a place is named by its path otherwise', () => {
    const text =
      getHelpMetadata().find(
        (doc) => doc.methodName === 'pullConnectorServersConfig'
      )?.description ?? '';

    expect(text).toContain(
      'when every place is the `key` of an entry of `remoteConnectorServers`, the first is named by the `name` of its entry'
    );
    expect(text).toContain('otherwise the first place is named by its path');
  });
});

describe('the help of the two pulls', () => {
  it.each(['pullConnectorServersConfig', 'pullIdmAuthenticationConfig'])(
    'says that %s refuses a member with one of the names that is not a secret, and what to do about it',
    (name) => {
      const text =
        getHelpMetadata().find((doc) => doc.methodName === name)?.description ??
        '';

      expect(text).toContain('is not a secret');
      expect(text).not.toContain('any other place by its path');
      expect(text).toContain(
        'a reference cannot stand in for an object or a list'
      );
      expect(text).toContain(
        'renamed or moved in the configuration of the tenant'
      );
    }
  );
});
