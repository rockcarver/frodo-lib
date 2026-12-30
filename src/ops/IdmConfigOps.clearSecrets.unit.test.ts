/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.clearSecrets
 *
 * The rule that keeps a secret that is in the clear out of the file of a pull (secrets are never exported in the clear), for
 * the config entities that can hold one: the connector servers, `provisioner.openicf.connectorinfoprovider`, and the IDM
 * authentication configuration, `authentication`. The rule is the one for the secrets of every configuration type (core record
 * 0032, `utils/secrets/PullRule.ts`); these tests give it the same rows for both of these types:
 *
 * - A member whose name is that of a secret (`key`, `secret`, `password`, `token` and the others, in any case, with or without
 *   `_` and `-`), at any depth, is written as it is when it holds nothing, a boolean, a reference (`&{name}`) or an encrypted
 *   value in the closed shape that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ..., ... } } }`). Every text
 *   below it gets a variable and a `notice` finding; a number there gives no file and a `refused` finding, because no variable
 *   can stand for it.
 * - A reference with a default (`&{name|default}`) is a value in the clear. The one exception is the stock default of a
 *   ForgeOps deployment, `&{rs.client.secret|password}`.
 * - The connector servers also have four lists (`remoteConnectorServers`, `remoteConnectorClients` and the two groups) that
 *   have to be lists of objects when they are there: a secret cannot be told in anything else.
 * - A finding and a file never hold a value, and the pull of each type throws nothing for a secret, so that no error and no
 *   output can carry it: the proofs look for it in the result, the handlers of the state, the console and the streams, with the
 *   verbose, debug and curlirize switches of the state on.
 *
 * The rows for the key of an entry of `remoteConnectorServers` stay in `IdmConfigOps.connectorServersFileSet.unit.test.ts`.
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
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
 * What a replaced secret is: one file that holds a variable, a notice for each variable and nothing else, and no value anywhere
 * in the result.
 * @param {PullResult} result the result of a split or a pull
 * @param {string} id the id of the entity
 * @returns {PullFinding[]} the findings
 */
function expectReplaced(result: PullResult, id = CONNECTOR_ID): PullFinding[] {
  expect(result.fileSet.files).toHaveLength(1);
  expect(result.findings.length).toBeGreaterThan(0);
  const variables = variablesOf(result);
  expect(result.findings).toHaveLength(variables.length);
  for (const [index, finding] of result.findings.entries()) {
    expect(finding.kind).toBe('notice');
    expect(finding.id).toBe(id);
    expect(finding.message).toContain(`\${${variables[index]}}`);
  }
  expect(everythingOf(result)).not.toContain(CLEAR);
  return result.findings;
}

/** The variables that the file of a result names, in the order of the file. */
const variablesOf = (result: PullResult): string[] =>
  [
    ...((result.fileSet.files[0]?.content as string) ?? '').matchAll(
      /(?<!\\)\$\{([A-Z0-9_]+)\}/g
    ),
  ].map(([, name]) => name);

/**
 * What an accepted entity is: one file and no finding.
 * @param {PullResult} result the result of a split or a pull
 */
function expectAccepted(result: PullResult): void {
  expect(result.findings).toEqual([]);
  expect(result.fileSet.files).toHaveLength(1);
}

/** The words of a notice for the variable that stands at a place. */
const noticeAt = (place: string) => `The value of ${place} is not written:`;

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

// ── T-B: the twelve names, at any depth, in both entities ──────────────────────────────────────────────────────────────

/** What a member of that name holds in the clear: every text of it gets a variable. */
const TEXT_VALUES: [string, unknown][] = [
  ['a text', CLEAR],
  ['a list', [CLEAR]],
  ['an object that is not an encrypted value', { other: CLEAR }],
];

/** What a member of that name may hold: nothing, a boolean, a reference and an encrypted value. */
const KEPT_VALUES: [string, unknown][] = [
  ['`null`', null],
  ['an empty text', ''],
  ['`false`', false],
  ['a reference', '&{esv.some.secret}'],
  ['the stock reference of ForgeOps', STOCK],
  ['an encrypted value', REAL_ENVELOPE],
];

/** The places of the IDM authentication configuration where a member can be. */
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

const ENTITIES: [
  string,
  (entity: unknown) => PullResult,
  typeof PLACES,
  string,
][] = [
  ['the connector servers', splitConnector, PLACES, CONNECTOR_ID],
  [
    'the IDM authentication configuration',
    splitAuthentication,
    AUTH_PLACES,
    AUTHENTICATION_ID,
  ],
];

describe.each(ENTITIES)(
  '%s: a member that holds a secret by its name',
  (_entity, split, places, id) => {
    describe.each(
      NAMES.flatMap(([name, spellings]) =>
        spellings.map((spelling): [string, string] => [name, spelling])
      )
    )('%s written as `%s`', (_name, spelling) => {
      it.each(
        places.map((place): [string, (typeof places)[number]] => [
          place.where,
          place,
        ])
      )(
        'gets a variable for every text, is refused for a number and is written as it is for nothing, a boolean, a reference or an encrypted value, in %s',
        (_where, place) => {
          for (const [, value] of TEXT_VALUES) {
            const result = split(place.build({ [spelling]: value }));
            expectReplaced(result, id);
          }
          expectRefused(split(place.build({ [spelling]: 40291377 })), id);
          for (const [what, value] of KEPT_VALUES) {
            const result = split(place.build({ [spelling]: value }));
            expect({ what, findings: result.findings }).toEqual({
              what,
              findings: [],
            });
            expect(result.fileSet.files).toHaveLength(1);
          }
        }
      );
    });

    it.each(
      places.map((place): [string, (typeof places)[number]] => [
        place.where,
        place,
      ])
    )(
      'is named by its place in the notice, for a member in %s',
      (_where, place) => {
        const [finding] = expectReplaced(
          split(place.build({ password: CLEAR })),
          id
        );

        expect(finding.message).toContain(noticeAt(`${place.path}password`));
      }
    );
  }
);

describe('a member that holds a secret by its name, and what is none', () => {
  it('is left alone when it is `undefined`: a member with no value is not written', () => {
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
    ['a flag below another secret', { credentials: { password: false } }],
  ])(
    'is written as it is when it holds %s, in both entities',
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
    ['a number', { passphrase: 40291377 }],
    ['a number in a list', { jwtKey: [40291377] }],
    ['a number in an object', { credentials: { pin: 40291377 } }],
  ])('is refused when it holds %s, in both entities', (_what, members) => {
    expectRefused(
      splitConnector(connector({ remoteConnectorServers: [members] }))
    );
    expectRefused(
      splitAuthentication(authentication({ rsFilter: members })),
      AUTHENTICATION_ID
    );
  });

  it('is written in a server entry made from the template of IDM, whose proxy has no password, as the tenant has it', () => {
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
});

// ── T-D: a reference ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('a reference to a secret', () => {
  it.each(
    NAMES.map(([name, spellings]): [string, string] => [name, spellings[0]])
  )(
    'with a default is a value in the clear, which gets a variable, for `%s`',
    (_name, spelling) => {
      for (const text of [
        `&{esv.a|${CLEAR}}`,
        '&{esv.a|}',
        `&{|${CLEAR}}`,
        `&{esv.a|${CLEAR}|${CLEAR}}`,
        `&{rs.client.secret|${CLEAR}}`,
        '&{rs.client.secret|Password}',
        `${STOCK}x`,
      ]) {
        expectReplaced(
          splitConnector(
            connector({
              remoteConnectorServers: [{ name: 'a', [spelling]: text }],
            })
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
    ['the stock default of a ForgeOps deployment', STOCK],
  ])('is written as it is when it is %s, in both entities', (_what, text) => {
    for (const [, split, , id] of ENTITIES) {
      const result = split(
        id === CONNECTOR_ID
          ? connector({ remoteConnectorServers: [{ key: text }] })
          : authentication({ rsFilter: { clientSecret: text } })
      );
      expectAccepted(result);
      expect(result.fileSet.files[0].content).toContain(text);
    }
  });
});

// ── T-E: a member called `$crypto` ────────────────────────────────────────────────────────────────────────────────────

describe.each(ENTITIES)(
  '%s: a member called `$crypto`',
  (_entity, split, places, id) => {
    /** The entity with the given members at its top. */
    const entity = (members: Record<string, unknown>) =>
      places.find(({ path }) => path === '').build(members);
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
        'a clear password beside a closed encrypted value',
        { foo: { $crypto: REAL_ENVELOPE.$crypto, other: { password: CLEAR } } },
        'foo.other.password',
      ],
    ])(
      'is walked like any member, so that %s gets a variable',
      (_what, members, path) => {
        const [finding] = expectReplaced(split(entity(members)), id);

        expect(finding.message).toContain(noticeAt(path));
      }
    );

    it('is not looked into when it is a closed encrypted value: its legacy member `key` is a text of the value', () => {
      const hash = {
        $crypto: {
          type: 'salted-hash',
          value: { algorithm: 'SHA-256', data: 'd', key: 'legacy-alias' },
        },
      };

      expectAccepted(
        split(
          entity({
            credentials: LEGACY,
            list: [{ other: LEGACY }, LEGACY, hash],
            deep: { a: { b: LEGACY } },
          })
        )
      );
    });
  }
);

describe('a closed encrypted value in the lists of the connector servers', () => {
  it.each(LISTS)('is not looked into when it is an entry of %s', (list) => {
    expectAccepted(
      splitConnector(
        connector({
          [list]: [
            {
              $crypto: {
                type: 'x-simple-encryption',
                value: { data: 'd', key: 'legacy-alias' },
              },
            },
          ],
        })
      )
    );
  });
});

// ── T-F: a walk that cannot be fooled ────────────────────────────────────────────────────────────────────────────────

describe('the walk over an entity', () => {
  it('shows no value when an entity is deeper than the file can be written', () => {
    let inner: Record<string, unknown> = { password: CLEAR };
    for (let level = 0; level < 20000; level += 1) inner = { a: inner };

    let outcome: unknown;
    try {
      outcome = splitConnector(connector({ deep: inner })).findings;
    } catch (error) {
      outcome = (error as Error).message;
    }

    expect(String(JSON.stringify(outcome))).not.toContain(CLEAR);
  });

  it('writes no file for an entity that holds itself, and shows no value', () => {
    const cycle: Record<string, unknown> = connector({ name: 'loop' });
    cycle.self = cycle;
    cycle.nested = { back: cycle, key: CLEAR };

    // the file is JSON, and a cycle is not: the one that stops is the writing of the file
    expect(() => splitConnector(cycle)).toThrow(TypeError);
  });

  it('writes nothing of a member that is named `__proto__`, as JSON makes it an own member like any other', () => {
    for (const text of [
      `{"_id":"${CONNECTOR_ID}","remoteConnectorServers":[{"name":"n","__proto__":{"key":"${CLEAR}"}}]}`,
      `{"_id":"x","__proto__":{"password":"${CLEAR}"}}`,
    ]) {
      const result = splitConnector(JSON.parse(text));

      expect(everythingOf(result)).not.toContain(CLEAR);
    }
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

    expect(splitConnector(forward)).toEqual(splitConnector(backward));
    expectReplaced(splitConnector(forward));
  });

  it('goes into a list of any length: a secret in the last of 10,000 entries gets a variable', () => {
    const entries = Array.from({ length: 10000 }, (_, index) => ({
      name: `rcs-${index}`,
    }));
    entries.push({ name: 'last', key: CLEAR } as never);

    const [finding] = expectReplaced(
      splitConnector(connector({ remoteConnectorServers: entries }))
    );

    expect(finding.message).toContain(
      noticeAt('remoteConnectorServers[10000].key')
    );
  });

  it('does not change the entity it is given: the walk reads and writes nothing', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
      }
      return value;
    };
    const given = deepFreeze(
      connector({
        remoteConnectorServers: [{ name: 'a', key: CLEAR }],
        rsFilter: { list: [{ password: CLEAR }] },
      })
    );
    const before = JSON.stringify(given);

    splitConnector(given);

    expect(JSON.stringify(given)).toBe(before);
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
    const result = splitConnector([{ password: CLEAR }]);

    expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
    expect(everythingOf(result)).not.toContain(CLEAR);
  });
});

// ── T-G: the pulls ────────────────────────────────────────────────────────────────────────────────────────────────────

describe.each([
  [
    'the connector servers',
    pullConnectorServersConfig,
    connector,
    CONNECTOR_ID,
    'cloud',
    (library: ReturnType<typeof FrodoLib>) =>
      library.idm.config.pullConnectorServersConfig(),
    [
      { remoteConnectorServers: [{ name: 'a', key: CLEAR }] },
      { remoteConnectorClients: [{ name: 'a', clientSecret: CLEAR }] },
      {
        remoteConnectorServersGroups: [
          { name: 'g', serversList: [{ name: 'a', password: CLEAR }] },
        ],
      },
    ],
  ],
  [
    'the IDM authentication configuration',
    pullIdmAuthenticationConfig,
    authentication,
    AUTHENTICATION_ID,
    'forgeops',
    (library: ReturnType<typeof FrodoLib>) =>
      library.idm.config.pullIdmAuthenticationConfig(),
    [
      { rsFilter: { clientSecret: CLEAR } },
      { rsFilter: { staticUserMapping: [{ subject: 'a', password: CLEAR }] } },
      { key: CLEAR },
      { rsFilter: { clientSecret: `&{rs.client.secret|${CLEAR}}` } },
    ],
  ],
] as const)(
  'the pull of %s when the tenant answers with a secret in the clear',
  (_entity, pull, build, id, deploymentType, facade, answers) => {
    const answered = (members: Record<string, unknown>) =>
      build(members) as IdObjectSkeletonInterface;

    it.each(answers.map((members, index) => [index, members] as const))(
      'writes a variable, sends one request and shows the value nowhere (%s)',
      async (_index, members) => {
        const state = newState();
        const heard = listen(state);
        const requests = answer({ data: answered(members) });
        let result: PullResult;
        try {
          result = await pull({ state });
        } finally {
          heard.restore();
        }

        expect(seen(requests)).toHaveLength(1);
        expectReplaced(result, id);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
        expect(heard.text()).not.toContain(CLEAR);
      }
    );

    it('does the same through the facade of an instance of the library, with the switches of the state on', async () => {
      const library = FrodoLib({ host: HOST, deploymentType });
      library.state.setBearerTokenMeta({
        access_token: 'sample-bearer-token',
        token_type: 'Bearer',
        scope: 'fr:idm:*',
        expires_in: 3600,
        expires: Date.now() + 60 * 60 * 1000,
      } as never);
      const heard = listen(library.state);
      const requests = answer({ data: answered(answers[0]) });
      let result: PullResult;
      try {
        result = await facade(library);
      } finally {
        heard.restore();
      }

      expect(seen(requests)).toHaveLength(1);
      expectReplaced(result, id);
      expect(heard.text()).not.toContain(CLEAR);
    });
  }
);

describe('the pull of the connector servers when a list is not a list', () => {
  it('writes no file, gives one finding, sends one request and shows the value nowhere', async () => {
    const state = newState();
    const heard = listen(state);
    const requests = answer({
      data: connector({
        remoteConnectorClientsGroups: { rcs: { key: CLEAR } },
      }) as IdObjectSkeletonInterface,
    });
    let result: PullResult;
    try {
      result = await pullConnectorServersConfig({ state });
    } finally {
      heard.restore();
    }

    expect(seen(requests)).toHaveLength(1);
    expectRefused(result);
    expect(heard.text()).not.toContain(CLEAR);
  });
});

describe('the pull of the IDM authentication configuration of a stock deployment of ForgeOps', () => {
  it('writes the file as the tenant answers it', async () => {
    answer({
      data: authentication({
        rsFilter: { clientSecret: STOCK, clientId: 'idm' },
      }) as IdObjectSkeletonInterface,
    });

    const result = await pullIdmAuthenticationConfig({ state: newState() });

    expectAccepted(result);
    expect(result.fileSet.files[0].content).toContain(
      `"clientSecret": "${STOCK}"`
    );
  });
});

describe('the help of the two pulls', () => {
  it.each(['pullConnectorServersConfig', 'pullIdmAuthenticationConfig'])(
    'says that %s writes a variable for a secret and gives no file when none can stand for it',
    (name) => {
      const text =
        getHelpMetadata().find((doc) => doc.methodName === name)?.description ??
        '';

      expect(text).toContain('writes a variable');
      expect(text).toContain('A secret that no variable can stand for');
    }
  );
});
