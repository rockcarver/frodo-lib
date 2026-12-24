/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/SecretReferences.memberNames
 *
 * The names of the members that a file-set pull looks at for a secret (`SECRET_MEMBER_NAMES` of `SecretReferences.ts`): the five
 * that were always looked at (`key`, `secret`, `password`, `sharedKey`, `clientSecret`), the seven that were added to them
 * (`apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, `token`) and the names that were
 * added after them: the confidential properties of connectors, a password of a key and of a trust store (see
 * `CONFIDENTIAL_NAMES`). The list is read by two walks: the one that replaces a secret by a reference (the connector definitions and the remote proxies) and the one that
 * refuses a secret in the clear (the connector servers and the IDM authentication configuration). The tests pin
 *
 * - the list itself, and that a name is taken whole and never by a part of it;
 * - a table for the walk that makes references: every name, in every spelling, in every place, with every shape of value, and
 *   the expectation is one table for all names, so that each added name behaves exactly as the five old ones;
 * - the input that a tenant never sends but a caller can give (an inherited member, a member that is not enumerable, an own
 *   member called `__proto__`, a symbol, a getter that throws, a revoked proxy, a list with another iterator, a list with holes
 *   or of the longest length, an entry of a list that is not enumerable, is a getter, is inherited or is served by a proxy that
 *   leaves it out of its keys, a list at the bound of one million places and one over it, a member that is not a text, a name
 *   that is written twice in other letters), for the new names and the old ones alike, in the walks that they are read by;
 * - the places of the entries of a list, which both walks take from one function (`entryPlacesOf`);
 * - the probe that found the gap: fourteen members that look like secrets, seven of them recognised before and seven not;
 * - the effect on the one name that a public value may also carry, `token`.
 *
 * Hermetic: made-up objects, no tenant, no file, no recording. The secrets in the tests are made-up marker texts.
 */
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from '@jest/globals';
import { type IdObjectSkeletonInterface } from '../../api/ApiTypes';
import {
  ADDED_SECRET_MEMBER_NAMES,
  isSensitiveFieldName,
} from '../../utils/SensitiveDataUtils';
import { splitConnectorDefinitionsConfig } from '../ConnectorOps';
import {
  splitConnectorServersConfig,
  splitIdmAuthenticationConfig,
} from '../IdmConfigOps';
import { type PullResult } from '../OpsTypes';
import {
  createReferenceNamer,
  createSecretMemberTest,
  entryPlacesOf,
  isListIndexName,
  isSecretMemberName,
  LIST_BY_PLACE_BOUND,
  replaceSecrets,
  SECRET_MEMBER_NAMES,
} from './SecretReferences';

/** A secret in the clear that the tests look for in everything that a walk gives. */
const CLEAR = 'canary-clear-secnames-5d1c20';
const CIPHER = 'canary-cipher-secnames-9e44b1';

/** The names that were always looked at, and the names that were added. */
const OLD_NAMES = ['key', 'secret', 'password', 'sharedKey', 'clientSecret'];
const NEW_NAMES = [
  'apiKey',
  'accessToken',
  'bindPassword',
  'keyStorePassword',
  'ldapPassword',
  'privateKey',
  'token',
];
/**
 * The names of the confidential properties of IDM connectors (the properties that the connector reference types as guarded
 * strings), a password of a proxy, a trust store and a key, and `secretKey`.
 */
const CONFIDENTIAL_NAMES = [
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
  'oauthClientSecret',
  'oauthRefreshToken',
  'adminApiKey',
  'aicClientPrivateKey',
  'jwtKey',
  'jwtPem',
  'toolsInventoryUrl',
];
const NAMES = [...OLD_NAMES, ...NEW_NAMES, ...CONFIDENTIAL_NAMES];

/**
 * The spellings of a name that are the same name: as it is written, lower case, upper case, with an underscore or a hyphen
 * between its words, with letters that alternate in case, and with a stray underscore or hyphen at both ends.
 * @param {string} name the name
 * @returns {string[]} the spellings, each once
 */
function spellingsOf(name: string): string[] {
  const words = name.split(/(?=[A-Z])/).map((word) => word.toLowerCase());
  const alternating = [...name.toLowerCase()]
    .map((letter, place) => (place % 2 === 0 ? letter.toUpperCase() : letter))
    .join('');
  return [
    ...new Set([
      name,
      name.toLowerCase(),
      name.toUpperCase(),
      words.join('_'),
      words.join('-').toUpperCase(),
      alternating,
      `_${name}-`,
    ]),
  ];
}

/** Every name in every spelling, as the rows of a table. */
const SPELLINGS: [string, string][] = NAMES.flatMap((name) =>
  spellingsOf(name).map((spelling): [string, string] => [name, spelling])
);

/** Names that only hold one of the names, or are another word: they are taken whole, so they are none of them. */
const NOT_NAMES = [
  'headerPassword',
  'myApiKeyId',
  'tokenEndpoint',
  'tokenType',
  'keyStoreType',
  'privateKeyId',
  'keyStore',
  'keyAlias',
  'keys',
  'secrets',
  'passwords',
  'apiKeys',
  'accessTokens',
  'tokens',
  'idToken',
  'refreshTokenEndpoint',
  'proxyHost',
  'proxyUsername',
  'trustStorePath',
  'trustStoreType',
  'keyPasswordPolicy',
  'secretKeyAlias',
  'secretId',
  'secretIdIdentifier',
  'integrationKey',
  'accessKey',
  'accessKeyId',
  'keyColumn',
  'passwordColumn',
  'passwordAttribute',
  'passwordHashAlgorithm',
  'credentialsType',
  'credentialsExpiration',
  'useDefaultCredentialsProvider',
  'keyCredentials',
  'passwordCredentials',
  'allowCredentials',
  'userCredential',
  'customConfiguration',
  'jwtAlgorithm',
  'jwtClaims',
  'jwtCert',
  'x509certificate',
  'authTokenUrl',
  'toolsInventoryFilePath',
  'apiKeyName',
  'passwordPolicy',
  'bindPasswordEnabled',
  'clientSecretExpiry',
  'sharedKeys',
];

/** An encrypted value in the closed shape that IDM writes. */
const crypto = () => ({
  $crypto: {
    type: 'x-simple-encryption',
    value: {
      cipher: 'AES/CBC/PKCS5Padding',
      data: CIPHER,
      iv: 'iv',
      keySize: 16,
      mac: 'mac',
      purpose: 'idm.config.encryption',
      salt: 'salt',
      stableId: 'openidm-sym-default',
    },
  },
});

type Path = (string | number)[];

/**
 * The reference that a secret at a place gets, made here and not with the code of the module: `esv.connector.zion`, then the
 * segments of every member of the place (lower case letters and digits).
 * @param {Path} place the place that the name of the reference is made from
 * @returns {string} the reference
 */
const referenceAt = (place: Path): string =>
  `&{${[
    'esv',
    'connector',
    'zion',
    ...place.flatMap((member) =>
      String(member)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((segment) => segment !== '')
    ),
  ].join('.')}}`;

/** Replace the secrets of an object, as a pull does, and give what the walk gave. */
function walk(
  data: Record<string, unknown>,
  options: Partial<Parameters<typeof replaceSecrets>[0]> = {}
) {
  const replaced = replaceSecrets({
    data,
    typeWord: 'connector',
    objectName: 'zion',
    namer: createReferenceNamer(),
    ...options,
  });
  return { data, replaced };
}

describe('the names of the members that hold a secret', () => {
  it('are these, in the form that a name is compared in', () => {
    expect([...SECRET_MEMBER_NAMES].sort()).toEqual(
      [
        'key',
        'secret',
        'password',
        'sharedkey',
        'clientsecret',
        'apikey',
        'accesstoken',
        'bindpassword',
        'keystorepassword',
        'ldappassword',
        'privatekey',
        'token',
        'proxypassword',
        'httpproxypassword',
        'truststorepassword',
        'alternatekeystorepassword',
        'clientcertpassword',
        'domainconnectpassword',
        'keypassword',
        'passphrase',
        'credentials',
        'customsensitiveconfiguration',
        'secretkey',
        'secretaccesskey',
        'refreshtoken',
        'authtoken',
        'bearertoken',
        'oauthclientsecret',
        'oauthrefreshtoken',
        'adminapikey',
        'aicclientprivatekey',
        'jwtkey',
        'jwtpem',
        'toolsinventoryurl',
      ].sort()
    );
    for (const name of SECRET_MEMBER_NAMES) {
      expect(name).toBe(name.toLowerCase().replace(/[_-]/g, ''));
    }
  });

  it('are secrets only when the value holds a text or a number for every name after the first twelve, and for no other', () => {
    expect([...ADDED_SECRET_MEMBER_NAMES].sort()).toEqual(
      CONFIDENTIAL_NAMES.map((name) => name.toLowerCase()).sort()
    );
  });

  it.each(CONFIDENTIAL_NAMES)(
    'take a flag, an empty list and nothing at `%s` for no secret, and a text and a number for one',
    (name) => {
      const isSecret = createSecretMemberTest((text) => text !== '');

      for (const value of [false, true, null, '', [], {}, [false, '']]) {
        expect(isSecret(name, value)).toBe(false);
      }
      for (const value of [CLEAR, 0, 7, [7], { a: [{ b: CLEAR }] }]) {
        expect(isSecret(name, value)).toBe(true);
      }
    }
  );

  it('are asked of each object of a chain once, whatever its depth, when every member of it has such a name', () => {
    const depth = 100000;
    let reads = 0;
    const chain: object[] = [];
    let value: unknown = true;
    for (let level = 0; level < depth; level += 1) {
      const child = value;
      value = Object.defineProperty({}, 'credentials', {
        enumerable: true,
        get: () => {
          reads += 1;
          return child;
        },
      });
      chain.push(value as object);
    }
    const isSecret = createSecretMemberTest((text) => text !== '');

    // from the top down, as a walk asks
    const secret = chain
      .reverse()
      .filter((level) => isSecret('credentials', level));

    expect(secret).toHaveLength(0);
    expect(reads).toBe(depth);
  });

  it('are all hidden by the output of a request, except `key`, which is hidden by its place only', () => {
    expect(
      [...SECRET_MEMBER_NAMES].filter((name) => !isSensitiveFieldName(name))
    ).toEqual(['key']);
  });

  it.each(SPELLINGS)(
    'include %s, written as `%s`: a name is taken in any case and with or without an underscore or a hyphen',
    (_name, spelling) => {
      expect(isSecretMemberName(spelling)).toBe(true);
    }
  );

  it.each(NOT_NAMES)(
    'do not include `%s`: a name that only holds one of them, or another word, is no secret by its name',
    (name) => {
      expect(isSecretMemberName(name)).toBe(false);
    }
  );

  it.each([
    ['an empty name', ''],
    ['a blank', ' '],
    ['a name with a blank in it', 'api key'],
    ['a name with a dot in it', 'api.key'],
    ['a name with a blank around it', ' apiKey'],
    ['a name with a control character at its end', 'apiKey\u0000'],
    ['a name with a zero width space in it', 'api\u200bKey'],
    ['a name in full width letters', 'ａｐｉＫｅｙ'],
    ['a name with a dotted capital i', 'APİKEY'],
    ['a name with a dotless i', 'apıkey'],
    ['the number of an entry of a list', '0'],
  ])(
    'do not include %s: only an underscore and a hyphen are taken out, and no other letter is read as a letter of a name',
    (_what, name) => {
      expect(isSecretMemberName(name)).toBe(false);
    }
  );
});

/** Where the names count: in a whole object (a remote proxy), and below the properties of a connector. */
const MODES: {
  where: string;
  wrap: (members: Record<string, unknown>) => Record<string, unknown>;
  options: Partial<Parameters<typeof replaceSecrets>[0]>;
  above: Path;
}[] = [
  {
    where: 'a whole object, as a remote proxy is walked',
    wrap: (members) => members,
    options: {},
    above: [],
  },
  {
    where: 'the properties of a connector, as a connector definition is walked',
    wrap: (members) => ({ configurationProperties: members }),
    options: { namedMembersBelow: 'configurationProperties' },
    above: ['configurationProperties'],
  },
];

/** Where a member stands: at the top, two and three levels down, in a list and in a list of lists. */
const PLACES: {
  where: string;
  build: (member: Record<string, unknown>) => Record<string, unknown>;
  path: Path;
}[] = [
  { where: 'the top', build: (member) => member, path: [] },
  { where: 'two levels down', build: (member) => ({ a: member }), path: ['a'] },
  {
    where: 'three levels down',
    build: (member) => ({ a: { b: member } }),
    path: ['a', 'b'],
  },
  {
    where: 'an entry of a list',
    build: (member) => ({ items: [member] }),
    path: ['items', 0],
  },
  {
    where: 'an entry of a list in a list',
    build: (member) => ({ items: [[member]] }),
    path: ['items', 0, 0],
  },
];

/**
 * What a member that holds a secret may hold, and what the walk makes of it. `expected` is the value after the walk, given the
 * place of the member in the words of the reference; `replaced` is the places that the walk tells about.
 */
const VALUES: {
  what: string;
  value: () => unknown;
  expected: (place: Path) => unknown;
  replaced: (place: Path) => Path[];
}[] = [
  {
    what: 'a text',
    value: () => CLEAR,
    expected: (place) => referenceAt(place),
    replaced: (place) => [place],
  },
  {
    what: 'an empty text',
    value: () => '',
    expected: () => '',
    replaced: () => [],
  },
  {
    what: 'a reference',
    value: () => '&{esv.zion.x}',
    expected: () => '&{esv.zion.x}',
    replaced: () => [],
  },
  {
    what: 'a reference with a default',
    value: () => `&{esv.zion.x|${CLEAR}}`,
    expected: (place) => referenceAt(place),
    replaced: (place) => [place],
  },
  {
    what: 'an encrypted value',
    value: crypto,
    expected: (place) => referenceAt(place),
    replaced: (place) => [place],
  },
  {
    what: 'a number',
    value: () => 7,
    expected: () => 7,
    replaced: () => [],
  },
  {
    what: 'null',
    value: () => null,
    expected: () => null,
    replaced: () => [],
  },
  {
    what: 'false',
    value: () => false,
    expected: () => false,
    replaced: () => [],
  },
  {
    what: 'a list of texts, an empty text and references',
    value: () => [CLEAR, '', '&{esv.zion.x}', `&{esv.zion.x|${CLEAR}}`],
    expected: (place) => [
      referenceAt([...place, 0]),
      '',
      '&{esv.zion.x}',
      referenceAt([...place, 3]),
    ],
    replaced: (place) => [
      [...place, 0],
      [...place, 3],
    ],
  },
  {
    what: 'an object that holds a text and a number',
    value: () => ({ inner: CLEAR, count: 2 }),
    expected: (place) => ({
      count: 2,
      inner: referenceAt([...place, 'inner']),
    }),
    replaced: (place) => [[...place, 'inner']],
  },
];

describe('the walk that makes references', () => {
  describe.each(SPELLINGS)('%s written as `%s`', (_name, spelling) => {
    it.each(
      MODES.map((mode): [string, (typeof MODES)[number]] => [mode.where, mode])
    )(
      'does what it does for every other name: it replaces a clear text, a reference with a default and an encrypted value, and leaves the rest, in %s',
      (_where, mode) => {
        const wrong: string[] = [];
        for (const place of PLACES) {
          for (const value of VALUES) {
            // a member of the same name outside the properties of a connector is not looked at when only the properties count
            const outside =
              mode.above.length > 0 ? { [spelling]: CLEAR } : undefined;
            const data = {
              ...outside,
              ...mode.wrap(place.build({ [spelling]: value.value() })),
            };
            const { replaced } = walk(data, mode.options);
            const at: Path = [...mode.above, ...place.path, spelling];
            // the name of a reference is made from the place below the properties of a connector
            const named = at.slice(mode.above.length);
            const expected = {
              ...outside,
              ...mode.wrap(place.build({ [spelling]: value.expected(named) })),
            };
            const paths = replaced.map((one) => one.path);
            const expectedPaths = value.replaced(at).map((path) => path);
            const references = replaced.map((one) => one.reference);
            const expectedReferences = value
              .replaced(at)
              .map((path) => referenceAt(path.slice(mode.above.length)));
            if (
              !isDeepStrictEqual(data, expected) ||
              !isDeepStrictEqual(paths, expectedPaths) ||
              !isDeepStrictEqual(references, expectedReferences) ||
              JSON.stringify(data).includes(CLEAR) !==
                (outside !== undefined) ||
              JSON.stringify(data).includes(CIPHER)
            ) {
              wrong.push(`${place.where}: ${value.what}`);
            }
          }
        }
        expect(wrong).toEqual([]);
      }
    );
  });

  it.each(NOT_NAMES)(
    'leaves a clear text at the member `%s`, a name that is none of the list, as it is, in every place',
    (name) => {
      for (const mode of MODES) {
        for (const place of PLACES) {
          const data = mode.wrap(place.build({ [name]: CLEAR }));
          const { replaced } = walk(data, mode.options);

          expect(replaced).toEqual([]);
          expect(data).toEqual(mode.wrap(place.build({ [name]: CLEAR })));
        }
      }
    }
  );

  it('gives a repeated name in other letters its own reference, in the order of the names, and leaves none of them in the clear', () => {
    const { data, replaced } = walk({
      apiKey: CLEAR,
      APIKEY: CLEAR,
      api_key: CLEAR,
      'Api-Key': CLEAR,
      token: CLEAR,
      Token: CLEAR,
    });

    expect(JSON.stringify(data)).not.toContain(CLEAR);
    // the order of the UTF-16 code units of the names, whatever order the object has them in
    expect(replaced.map(({ path }) => path)).toEqual([
      ['APIKEY'],
      ['Api-Key'],
      ['Token'],
      ['apiKey'],
      ['api_key'],
      ['token'],
    ]);
    const references = replaced.map(({ reference }) => reference);
    expect(new Set(references).size).toBe(6);
    for (const reference of references) {
      expect(reference).toMatch(
        /^&\{esv\.connector\.zion\.(api\.key|apikey|token)(\.[0-9a-f]{8})?\}$/
      );
    }
  });
});

/** The largest length that a list can have. */
const LONGEST_LIST = 4294967295;

/**
 * A list with holes: the entries at the given places, and nothing else.
 * @param {Record<number, unknown>} entries the entries, by place
 * @param {number} length Optional. The length of the list. Default: one more than the last place
 * @returns {unknown[]} the list
 */
function sparse(entries: Record<number, unknown>, length?: number): unknown[] {
  const list: unknown[] = [];
  for (const [place, entry] of Object.entries(entries)) {
    list[Number(place)] = entry;
  }
  if (length !== undefined) list.length = length;
  return list;
}

/** The places of what a walk replaced, as texts in order, so that a test does not depend on the order of the names. */
const placesOf = (replaced: { path: Path }[]): string[] =>
  replaced.map(({ path }) => path.join('.')).sort();

/**
 * A proxy over a list of three holes that serves three entries, the second the one given, through its `get` trap alone, so that
 * the target has no entry and the proxy has no `has` trap.
 * @param {unknown} entry the second entry
 * @param {boolean} named Optional. Whether the proxy also names the three places as properties of its own that are enumerable
 * (`ownKeys` and `getOwnPropertyDescriptor`). Default: false
 * @returns {unknown[]} the list
 */
function servedList(entry: unknown, named = false): unknown[] {
  const served: Record<string, unknown> = {
    0: { other: 1 },
    1: entry,
    2: { other: 2 },
  };
  const isServed = (key: string | symbol): key is string =>
    typeof key === 'string' && Object.hasOwn(served, key);
  const target: unknown[] = [];
  target.length = 3;
  return new Proxy(target, {
    get: (self, key, receiver) =>
      isServed(key) ? served[key] : Reflect.get(self, key, receiver),
    ...(named
      ? {
          ownKeys: (self) => [...Reflect.ownKeys(self), '0', '1', '2'],
          getOwnPropertyDescriptor: (self, key) =>
            isServed(key)
              ? {
                  value: served[key],
                  enumerable: true,
                  configurable: true,
                  writable: true,
                }
              : Reflect.getOwnPropertyDescriptor(self, key),
        }
      : {}),
  });
}

/**
 * A list of three entries in which the second is the one given, held in a way that a file holds it (`JSON.stringify` reads it
 * with the ordinary read of a property) and that the names of the own properties of the list do not show, or show differently.
 * The other two entries are plain objects with a number and no text, so that nothing in them is a secret even below a member that
 * holds one.
 */
const HOSTILE_LISTS: [string, (entry: unknown) => unknown[]][] = [
  [
    'an entry that is not enumerable',
    (entry) => {
      const list = [{ other: 1 }, undefined, { other: 2 }];
      Object.defineProperty(list, 1, {
        value: entry,
        enumerable: false,
        writable: true,
        configurable: true,
      });
      return list;
    },
  ],
  [
    'an entry that is a getter',
    (entry) => {
      const list = [{ other: 1 }, undefined, { other: 2 }];
      Object.defineProperty(list, 1, {
        get: () => entry,
        enumerable: true,
        configurable: true,
      });
      return list;
    },
  ],
  [
    'an entry that the list inherits through its prototype, where it has a hole',
    (entry) => {
      const prototype = Object.create(Array.prototype);
      prototype[1] = entry;
      const list = [{ other: 1 }, , { other: 2 }]; // eslint-disable-line no-sparse-arrays
      return Object.setPrototypeOf(list, prototype);
    },
  ],
  [
    'an entry that a proxy serves and leaves out of the names of its keys',
    (entry) =>
      new Proxy([{ other: 1 }, entry, { other: 2 }], {
        ownKeys: (target) =>
          Reflect.ownKeys(target).filter((key) => key !== '1'),
      }),
  ],
  [
    'an entry that a proxy serves while its has trap says that it has no entry at any place',
    (entry) =>
      new Proxy([{ other: 1 }, entry, { other: 2 }], { has: () => false }),
  ],
  [
    'an entry that a proxy serves while its has trap says that it has no entry at that place',
    (entry) =>
      new Proxy([{ other: 1 }, entry, { other: 2 }], {
        has: (target, key) => key !== '1' && Reflect.has(target, key),
      }),
  ],
  [
    'an entry that a proxy serves from an empty target, with no has trap',
    (entry) => servedList(entry, false),
  ],
  [
    'an entry that a proxy serves from an empty target and also names as a property of its own that is enumerable',
    (entry) => servedList(entry, true),
  ],
  [
    'an iterator of its own that yields nothing',
    (entry) =>
      Object.defineProperty(
        [{ other: 1 }, entry, { other: 2 }],
        Symbol.iterator,
        { value: function* () {}, enumerable: false }
      ),
  ],
];

/**
 * A list that is the given length and has the entries at the given places, and inherits one more entry at the given place
 * through its prototype.
 * @param {Record<number, unknown>} entries the entries of its own, by place
 * @param {number} length the length of the list
 * @param {number} place the place of the entry that it inherits
 * @param {unknown} entry the entry that it inherits
 * @returns {unknown[]} the list
 */
function sparseWithInherited(
  entries: Record<number, unknown>,
  length: number,
  place: number,
  entry: unknown
): unknown[] {
  const prototype = Object.create(Array.prototype);
  prototype[place] = entry;
  return Object.setPrototypeOf(sparse(entries, length), prototype);
}

describe('input that a tenant never sends and a caller can give, in the walk that makes references', () => {
  it.each(NAMES)(
    'does not read the member %s that an object only inherits, at the top or below',
    (name) => {
      const inherited = Object.create({ [name]: CLEAR });
      const { data, replaced } = walk({
        top: inherited,
        list: [Object.create({ [name]: CLEAR })],
      });

      expect(replaced).toEqual([]);
      expect(Object.keys(data.top as object)).toEqual([]);
      expect((data.top as Record<string, unknown>)[name]).toBe(CLEAR);
    }
  );

  it.each(NAMES)(
    'does not read a member %s that is not enumerable, or a member that is a symbol with that name',
    (name) => {
      const hidden: Record<string | symbol, unknown> = {
        [Symbol(name)]: CLEAR,
        other: 1,
      };
      Object.defineProperty(hidden, name, { value: CLEAR, enumerable: false });
      const { replaced } = walk({ hidden });

      expect(replaced).toEqual([]);
      expect(Object.getOwnPropertyDescriptor(hidden, name)?.value).toBe(CLEAR);
    }
  );

  it.each(NAMES)(
    'fails and writes nothing more when the member %s is a getter that throws: the walk is not told the reason as a finding',
    (name) => {
      const object: Record<string, unknown> = {};
      Object.defineProperty(object, name, {
        enumerable: true,
        get() {
          throw new Error('getter failed');
        },
      });

      expect(() => walk(object)).toThrow('getter failed');
    }
  );

  it.each(NAMES)(
    'fails when the value of the member %s is a revoked proxy, and when a revoked proxy stands beside it',
    (name) => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();

      expect(() => walk({ [name]: proxy })).toThrow(TypeError);
      expect(() => walk({ beside: proxy, [name]: CLEAR })).toThrow(TypeError);
      expect(() => walk(proxy as Record<string, unknown>)).toThrow(TypeError);
    }
  );

  it.each(NAMES)(
    'replaces every text of a list that has holes at the member %s, and goes on with the members after it',
    (name) => {
      const list = sparse({ 2: CLEAR, 4: { inner: CLEAR } });
      const { data, replaced } = walk({
        [name]: list,
        zlast: { [name]: CLEAR },
      });

      const base = referenceAt([name]).slice(0, -1);
      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(replaced.map(({ path }) => path)).toEqual([
        [name, 2],
        [name, 4, 'inner'],
        ['zlast', name],
      ]);
      expect(list[2]).toBe(`${base}.2}`);
      expect(Object.keys(list)).toEqual(['2', '4']);
    }
  );

  it.each(NAMES)(
    'finds the member %s that stands after a list that has holes, and in an entry of it',
    (name) => {
      // a text in a list that is no member of a secret is no secret
      const list = sparse({ 1: { [name]: CLEAR }, 3: ['a-public-text'] });
      const { data, replaced } = walk({ '0holes': list, [name]: CLEAR });

      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(replaced.map(({ path }) => path)).toEqual([
        ['0holes', 1, name],
        [name],
      ]);
    }
  );

  it.each(NAMES)(
    'does not read the entries of a list through its iterator, which a list can replace with one that yields nothing: below the member %s and beside it',
    (name) => {
      const quiet = (list: unknown[]): unknown[] =>
        Object.defineProperty(list, Symbol.iterator, {
          value: function* () {},
          enumerable: false,
        });
      const below = quiet([CLEAR, { inner: CLEAR }]);
      const beside = quiet([{ [name]: CLEAR }]);
      const { data, replaced } = walk({ [name]: below, beside });

      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(placesOf(replaced)).toEqual(
        [`${name}.0`, `${name}.1.inner`, `beside.0.${name}`].sort()
      );
    }
  );

  it.each(NAMES)(
    'walks a list that is 4294967295 long and holds a few entries with no step for the holes: below the member %s and beside it',
    (name) => {
      const below = sparse(
        { 3: CLEAR, 4294967294: { inner: CLEAR } },
        LONGEST_LIST
      );
      const beside = sparse({ 7: { [name]: CLEAR } }, LONGEST_LIST);
      const { replaced } = walk({ [name]: below, beside });

      expect(placesOf(replaced)).toEqual(
        [`${name}.3`, `${name}.4294967294.inner`, `beside.7.${name}`].sort()
      );
      expect(below[3]).toBe(referenceAt([name, 3]));
      expect((below[4294967294] as Record<string, unknown>).inner).toBe(
        referenceAt([name, 4294967294, 'inner'])
      );
      expect((beside[7] as Record<string, unknown>)[name]).toBe(
        referenceAt(['beside', 7, name])
      );
      expect(Object.keys(below)).toEqual(['3', '4294967294']);
      expect(below.length).toBe(LONGEST_LIST);
    }
  );

  it.each([
    ['at the start', { 1: CLEAR, 2: CLEAR }, 3],
    ['in the middle', { 0: CLEAR, 2: CLEAR }, 3],
    ['at the end', { 0: CLEAR, 1: CLEAR }, 3],
    ['everywhere between the entries', { 2: CLEAR, 5: CLEAR, 9: CLEAR }, 12],
    ['and no entry', {}, 5],
  ] as [string, Record<number, unknown>, number][])(
    'replaces every text of a list that has a hole %s below a member that holds a secret, and goes on with the members after it',
    (_where, entries, length) => {
      const wrong: string[] = [];
      for (const name of NAMES) {
        const list = sparse({ ...entries }, length);
        const { replaced } = walk({ [name]: list, zlast: { [name]: CLEAR } });
        const expected = [
          ...Object.keys(entries).map((place) => [name, Number(place)]),
          ['zlast', name],
        ];
        if (
          !isDeepStrictEqual(
            replaced.map(({ path }) => path),
            expected
          ) ||
          !isDeepStrictEqual(Object.keys(list), Object.keys(entries)) ||
          list.length !== length
        ) {
          wrong.push(name);
        }
      }
      expect(wrong).toEqual([]);
    }
  );

  it.each(NAMES)(
    'walks a list that has no holes in the order of its places and treats every shape of value as it does at any other place: below the member %s and beside it',
    (name) => {
      const items = Array.from({ length: 1000 }, (_, place) => ({
        [name]: VALUES[place % VALUES.length].value(),
      }));
      const { data, replaced } = walk({
        items,
        [name]: Array.from({ length: 1000 }, () => CLEAR),
      });

      const expectedItems = Array.from({ length: 1000 }, (_, place) => ({
        [name]: VALUES[place % VALUES.length].expected(['items', place, name]),
      }));
      const expectedPaths = [
        ...expectedItems.flatMap((_, place) =>
          VALUES[place % VALUES.length].replaced(['items', place, name])
        ),
        ...Array.from({ length: 1000 }, (_, place): Path => [name, place]),
      ];
      // the members of the object are walked in the order of their names, `items` and then the name or the name and then `items`
      const itemsFirst = 'items' < name;
      const expectedAll = itemsFirst
        ? expectedPaths
        : [...expectedPaths.slice(-1000), ...expectedPaths.slice(0, -1000)];
      expect(isDeepStrictEqual(data.items, expectedItems)).toBe(true);
      expect(replaced.map(({ path }) => path)).toEqual(expectedAll);
    }
  );

  it.each(NAMES)(
    'walks the entries of a list and nothing else that it has, and an entry that is not enumerable as well, because a file holds it: below the member %s',
    (name) => {
      const list = [CLEAR, CLEAR] as unknown[] & Record<string, unknown>;
      // what is not the place of an entry is not an entry, and a file holds none of it
      list.extra = CLEAR;
      list['01'] = CLEAR;
      list['-1'] = CLEAR;
      list['4294967295'] = CLEAR;
      Object.defineProperty(list, 2, {
        value: CLEAR,
        enumerable: false,
        writable: true,
        configurable: true,
      });
      const { replaced } = walk({ [name]: list });

      expect(replaced.map(({ path }) => path)).toEqual([
        [name, 0],
        [name, 1],
        [name, 2],
      ]);
      expect(list[2]).toBe(referenceAt([name, 2]));
      expect(JSON.stringify(list)).not.toContain(CLEAR);
      expect([list.extra, list['01'], list['-1'], list['4294967295']]).toEqual([
        CLEAR,
        CLEAR,
        CLEAR,
        CLEAR,
      ]);
    }
  );

  it.each(NAMES)(
    'reads an own member that is called __proto__ like any other member, and replaces the secret in it: below %s',
    (name) => {
      const data = JSON.parse(
        `{"holder":{"__proto__":{"${name}":"${CLEAR}"}}}`
      ) as Record<string, unknown>;
      const { replaced } = walk(data);

      expect(replaced.map(({ path }) => path)).toEqual([
        ['holder', '__proto__', name],
      ]);
      expect(JSON.stringify(data)).not.toContain(CLEAR);
    }
  );

  it.each(NAMES)(
    'counts the member %s only below the member of the properties that stands at the top, and not below another member that has the same name',
    (name) => {
      const data = {
        configurationProperties: { [name]: CLEAR },
        other: { configurationProperties: { [name]: CLEAR } },
      };
      const { replaced } = walk(data, {
        namedMembersBelow: 'configurationProperties',
      });

      expect(replaced.map(({ path }) => path)).toEqual([
        ['configurationProperties', name],
      ]);
      expect(data.other.configurationProperties[name]).toBe(CLEAR);
    }
  );

  it.each(NAMES)(
    'takes the members of an object below the member %s that are numbers or look like them as members like the others, and replaces their texts',
    (name) => {
      const { data, replaced } = walk({
        [name]: { 0: CLEAR, 12: CLEAR, '-1': CLEAR },
      });

      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(replaced.map(({ path }) => path)).toEqual([
        [name, '-1'],
        [name, '0'],
        [name, '12'],
      ]);
    }
  );

  it('does not take the number of an entry of a list, or a member that is a number, for the name of a secret', () => {
    const { data, replaced } = walk({ 0: CLEAR, list: [CLEAR, CLEAR] });

    expect(replaced).toEqual([]);
    expect(data).toEqual({ 0: CLEAR, list: [CLEAR, CLEAR] });
  });
});

describe('the places of the entries of a list', () => {
  it('has a bound of one million, below which a list is read place by place', () => {
    expect(LIST_BY_PLACE_BOUND).toBe(1000000);
  });

  it.each([
    ['0', true],
    ['1', true],
    ['12', true],
    ['2147483648', true],
    ['4294967294', true],
    ['', false],
    ['01', false],
    ['00', false],
    ['-1', false],
    ['+1', false],
    ['1.5', false],
    ['1e3', false],
    ['0x1', false],
    [' 1', false],
    ['1 ', false],
    ['4294967295', false],
    ['4294967296', false],
    ['99999999999', false],
    ['Infinity', false],
    ['NaN', false],
    ['\u0663', false],
    ['\uff11', false],
  ])('takes %j for the name of an index: %s', (name, expected) => {
    expect(isListIndexName(name)).toBe(expected);
  });

  it.each([
    ['an empty list', [], []],
    ['a list with no holes', ['a', 'b', 'c'], [0, 1, 2]],
    ['a list of undefined, which are entries', [undefined, undefined], [0, 1]],
    ['a hole at the start', sparse({ 1: 'a', 2: 'b' }), [1, 2]],
    ['a hole in the middle', sparse({ 0: 'a', 2: 'b' }), [0, 2]],
    ['a hole at the end', sparse({ 0: 'a', 1: 'b' }, 3), [0, 1]],
    ['nothing but holes', sparse({}, 5), []],
    [
      'the places in the order of their numbers',
      sparse({ 10: 1, 9: 1, 2: 1 }),
      [2, 9, 10],
    ],
  ] as [string, unknown[], number[]][])(
    'gives the places of %s',
    (_what, list, expected) => {
      expect(entryPlacesOf(list)).toEqual(expected);
    }
  );

  it('gives an entry that is an own property, is not enumerable, is a getter, is inherited or is served by a proxy, and not a hole', () => {
    const wrong: string[] = [];
    for (const [what, make] of HOSTILE_LISTS) {
      if (!isDeepStrictEqual(entryPlacesOf(make({})), [0, 1, 2])) {
        wrong.push(what);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('gives the places up to the bound by asking the list place by place, to the last place that fits below it', () => {
    const list = sparse({ 0: 'a', 999999: 'b' }, LIST_BY_PLACE_BOUND);

    expect(entryPlacesOf(list)).toEqual([0, 999999]);
    expect(
      entryPlacesOf(
        sparseWithInherited({ 3: 'a' }, LIST_BY_PLACE_BOUND, 999999, 'b')
      )
    ).toEqual([3, 999999]);
  });

  it('gives the places of a list that is longer than the bound by the names of its own properties, in the order of their numbers', () => {
    const list = sparse(
      { 1000000: 'a', 3: 'b', 20: 'c', 100: 'd' },
      LIST_BY_PLACE_BOUND + 1
    ) as unknown[] & Record<string, unknown>;
    list.extra = 'e';
    list['01'] = 'e';
    list['1.5'] = 'e';
    list['1e3'] = 'e';
    list['4294967295'] = 'e';
    Object.defineProperty(list, 7, { value: 'f', enumerable: false });

    expect(entryPlacesOf(list)).toEqual([3, 7, 20, 100, 1000000]);
    // an entry that such a list only inherits is no place of it: no time or memory goes to a length that nothing holds
    expect(
      entryPlacesOf(
        sparseWithInherited({ 3: 'a' }, LIST_BY_PLACE_BOUND + 1, 1000000, 'b')
      )
    ).toEqual([3]);
  });

  it('gives the places of a list of the longest length that holds one entry at once, with nothing allocated for its length', () => {
    const list = sparse({ 3: 'a', 4294967294: 'b' }, LONGEST_LIST);

    expect(entryPlacesOf(list)).toEqual([3, 4294967294]);
  });

  it('gives the places of a proxy that says a length and names its keys in another order: in the order of their numbers, below the bound and above it', () => {
    const wrong: string[] = [];
    for (const length of [undefined, 2000000]) {
      const list = new Proxy(['a', 'b', 'c'], {
        get: (target, key, receiver) =>
          key === 'length' && length !== undefined
            ? length
            : Reflect.get(target, key, receiver),
        ownKeys: (target) => Reflect.ownKeys(target).reverse(),
      });
      if (!isDeepStrictEqual(entryPlacesOf(list), [0, 1, 2])) {
        wrong.push(String(length));
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each([
    ['has no has trap', undefined, [1, 4]],
    ['has a has trap that says no', () => false, [1, 4]],
    // the list itself says that it has an entry at every place: a place that reads `undefined` holds no secret
    ['has a has trap that says yes', () => true, [0, 1, 2, 3, 4, 5]],
  ] as [string, (() => boolean) | undefined, number[]][])(
    'gives the places of a list with two entries and four holes that %s, a proxy over it',
    (_what, has, expected) => {
      const list = new Proxy(sparse({ 1: 'a', 4: 'b' }, 6), has ? { has } : {});

      expect(entryPlacesOf(list)).toEqual(expected);
    }
  );

  it('gives the place of an entry that a proxy serves while its has trap says no, and not the place of a hole', () => {
    expect(entryPlacesOf(servedList('x'))).toEqual([0, 1, 2]);
    expect(
      entryPlacesOf(new Proxy(['a', undefined, 'c'], { has: () => false }))
    ).toEqual([0, 2]);
  });

  it('lets the error of a trap come out, for the question whether the list has an entry and for the read: no place is given and no file is written', () => {
    const hasThrows = new Proxy(['a', 'b'], {
      has: () => {
        throw new Error('has failed');
      },
    });
    const getThrows = new Proxy(['a', 'b'], {
      has: () => false,
      get: (target, key, receiver) => {
        if (key === '0') throw new Error('get failed');
        return Reflect.get(target, key, receiver);
      },
    });

    expect(() => entryPlacesOf(hasThrows)).toThrow('has failed');
    expect(() => entryPlacesOf(getThrows)).toThrow('get failed');
  });

  it('takes a length of 1n, which a proxy can say, as the length 1, where `JSON.stringify` of the same list throws', () => {
    const list = new Proxy(['a', 'b', 'c'], {
      get: (target, key, receiver) =>
        key === 'length' ? 1n : Reflect.get(target, key, receiver),
    });

    expect(entryPlacesOf(list)).toEqual([0]);
    expect(() => JSON.stringify(list)).toThrow(TypeError);
  });

  it('gives the place of an own entry that is a getter, enumerable or not, in a list that is longer than the bound', () => {
    const list = sparse({ 3: 'a' }, LIST_BY_PLACE_BOUND + 1);
    Object.defineProperty(list, 5, {
      get: () => 'b',
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(list, 7, {
      get: () => 'c',
      enumerable: false,
      configurable: true,
    });

    expect(entryPlacesOf(list)).toEqual([3, 5, 7]);
  });

  it.each([
    [NaN, []],
    [-1, []],
    [0, []],
    ['', []],
    ['x', []],
    [null, []],
    [undefined, []],
    ['2', [0, 1]],
    [2.5, [0, 1]],
    [3.9, [0, 1, 2]],
    [Infinity, [0, 1, 2]],
  ] as [unknown, number[]][])(
    'takes a length of %p, which a proxy can say, as `JSON.stringify` does: the places %j of three entries',
    (length, expected) => {
      const list = new Proxy(['a', 'b', 'c'], {
        get: (target, key, receiver) =>
          key === 'length' ? length : Reflect.get(target, key, receiver),
      });

      expect(entryPlacesOf(list)).toEqual(expected);
    }
  );
});

describe.each(HOSTILE_LISTS)(
  'a list that has %s, in the walk that makes references',
  (_what, make) => {
    it.each(NAMES)(
      'is walked as the file holds it, below the member %s and beside it',
      (name) => {
        const below = make({ inner: CLEAR });
        const beside = make({ [name]: CLEAR });
        const { data, replaced } = walk({ [name]: below, beside });

        expect(JSON.stringify(data)).not.toContain(CLEAR);
        expect(placesOf(replaced)).toEqual(
          [`${name}.1.inner`, `beside.1.${name}`].sort()
        );
      }
    );

    it.each(NAMES)(
      'gives no reference for an entry with no secret in it, and goes on with the member %s after the list',
      (name) => {
        const { replaced } = walk({
          list: make({ other: 'a-public-text' }),
          zlast: { [name]: CLEAR },
        });

        expect(replaced.map(({ path }) => path)).toEqual([['zlast', name]]);
      }
    );
  }
);

describe('a list in the walk that makes references, by its length', () => {
  it.each([
    ['exactly at the bound', LIST_BY_PLACE_BOUND, 999999],
    ['one over the bound', LIST_BY_PLACE_BOUND + 1, 1000000],
  ])(
    'walks an entry at the last place of a list that is %s, for every name, and the entries before it in the order of their places',
    (_where, length, last) => {
      const wrong: string[] = [];
      for (const name of NAMES) {
        const list = sparse(
          {
            0: { [name]: CLEAR },
            12: { [name]: CLEAR },
            [last]: { [name]: CLEAR },
          },
          length
        );
        const { replaced } = walk({ list });
        if (
          !isDeepStrictEqual(
            replaced.map(({ path }) => path),
            [
              ['list', 0, name],
              ['list', 12, name],
              ['list', last, name],
            ]
          ) ||
          JSON.stringify({ at: list[last] as object }).includes(CLEAR)
        ) {
          wrong.push(name);
        }
      }
      expect(wrong).toEqual([]);
    }
  );

  it('walks an entry that a list of exactly the bound inherits, and not one that a list of one more inherits: the bound is where the rule changes', () => {
    const wrong: string[] = [];
    for (const name of NAMES) {
      const at = sparseWithInherited(
        { 3: { [name]: CLEAR } },
        LIST_BY_PLACE_BOUND,
        999999,
        { [name]: CLEAR }
      );
      const over = sparseWithInherited(
        { 3: { [name]: CLEAR } },
        LIST_BY_PLACE_BOUND + 1,
        1000000,
        { [name]: CLEAR }
      );
      const walkedAt = walk({ at }).replaced.map(({ path }) => path.join('.'));
      const walkedOver = walk({ over }).replaced.map(({ path }) =>
        path.join('.')
      );
      if (
        !isDeepStrictEqual(walkedAt, [`at.3.${name}`, `at.999999.${name}`]) ||
        !isDeepStrictEqual(walkedOver, [`over.3.${name}`])
      ) {
        wrong.push(name);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(NAMES)(
    'walks a proxy list that says a length over the bound and names its keys in reverse, in the order of the places: below the member %s',
    (name) => {
      const entries = [0, 1, 2].map(() => ({ inner: CLEAR }));
      const list = new Proxy(entries, {
        get: (target, key, receiver) =>
          key === 'length' ? 2000000 : Reflect.get(target, key, receiver),
        ownKeys: (target) => Reflect.ownKeys(target).reverse(),
      });
      const { replaced } = walk({ [name]: list });

      expect(replaced.map(({ path }) => path)).toEqual([
        [name, 0, 'inner'],
        [name, 1, 'inner'],
        [name, 2, 'inner'],
      ]);
    }
  );

  it.each(NAMES)(
    'walks an own entry that is a getter, enumerable or not, in a list over the bound: below the member %s',
    (name) => {
      const list = sparse({}, LIST_BY_PLACE_BOUND + 1);
      Object.defineProperty(list, 5, {
        get: () => ({ inner: CLEAR }),
        enumerable: true,
        configurable: true,
      });
      Object.defineProperty(list, 7, {
        get: () => ({ inner: CLEAR }),
        enumerable: false,
        configurable: true,
      });
      const { replaced } = walk({ [name]: list });

      expect(replaced.map(({ path }) => path)).toEqual([
        [name, 5, 'inner'],
        [name, 7, 'inner'],
      ]);
    }
  );

  it.each(NAMES)(
    'does not walk the properties of a list over the bound that are not the name of an index, as the file holds none of them: below the member %s',
    (name) => {
      const list = sparse(
        { 3: { inner: CLEAR } },
        LIST_BY_PLACE_BOUND + 1
      ) as unknown[] & Record<string, unknown>;
      for (const other of [
        'extra',
        '01',
        '-1',
        '1.5',
        '1e3',
        ' 1',
        '4294967295',
      ]) {
        list[other] = { inner: CLEAR };
      }
      const { replaced } = walk({ [name]: list });

      expect(replaced.map(({ path }) => path)).toEqual([[name, 3, 'inner']]);
      expect((list.extra as Record<string, unknown>).inner).toBe(CLEAR);
    }
  );
});

/** The connector servers with the given members, for an entity that is made up and so not typed. */
const connectorServers = (members: Record<string, unknown>): PullResult =>
  splitConnectorServersConfig({
    _id: 'provisioner.openicf.connectorinfoprovider',
    connectorsLocation: 'connectors',
    ...members,
  } as IdObjectSkeletonInterface);

/** The IDM authentication configuration with the given members, for an entity that is made up and so not typed. */
const authentication = (members: Record<string, unknown>): PullResult =>
  splitIdmAuthenticationConfig({
    _id: 'authentication',
    ...members,
  } as IdObjectSkeletonInterface);

const isRefused = (result: PullResult): boolean =>
  result.fileSet.files.length === 0 &&
  result.findings.length === 1 &&
  result.findings[0].kind === 'refused';

const isWritten = (result: PullResult): boolean =>
  result.fileSet.files.length === 1 && result.findings.length === 0;

const WALKS: [string, (members: Record<string, unknown>) => PullResult][] = [
  ['the connector servers', connectorServers],
  ['the IDM authentication configuration', authentication],
];

describe.each(WALKS)(
  'input that a tenant never sends and a caller can give, in the walk that refuses a clear secret of %s',
  (_entity, split) => {
    it.each(NAMES)(
      'does not read the member %s that an object only inherits',
      (name) => {
        const result = split({ holder: Object.create({ [name]: CLEAR }) });

        expect(isWritten(result)).toBe(true);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NAMES)(
      'does not read a member that is a symbol with the name %s',
      (name) => {
        const result = split({ other: { [Symbol(name)]: CLEAR } });

        expect(isWritten(result)).toBe(true);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NAMES)(
      'does not read the member %s that is not enumerable: the file does not hold it',
      (name) => {
        const holder: Record<string, unknown> = {};
        Object.defineProperty(holder, name, {
          value: CLEAR,
          enumerable: false,
        });
        const result = split({ holder });

        expect(isWritten(result)).toBe(true);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NAMES)(
      'reads an own member that is called __proto__ like any other member, and refuses a clear value of the member %s in it',
      (name) => {
        const result = split(
          JSON.parse(`{"holder":{"__proto__":{"${name}":"${CLEAR}"}}}`)
        );

        expect(isRefused(result)).toBe(true);
        expect(result.findings[0].message).toContain(
          `holder.__proto__.${name}`
        );
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NAMES)(
      'refuses a clear value of the member %s in a list that is 4294967295 long and holds one entry, without a step for the holes',
      (name) => {
        // only the refusal is looked at: a file for such a list is a text that no engine can make, which is not a matter of the walk
        const result = split({
          holder: sparse({ 7: { [name]: CLEAR } }, LONGEST_LIST),
        });

        expect(isRefused(result)).toBe(true);
        expect(result.findings[0].message).toContain(`holder[7].${name}`);
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NAMES)(
      'fails when the member %s is a getter that throws',
      (name) => {
        const holder: Record<string, unknown> = {};
        Object.defineProperty(holder, name, {
          enumerable: true,
          get() {
            throw new Error('getter failed');
          },
        });

        expect(() => split({ holder })).toThrow('getter failed');
      }
    );

    it.each(NAMES)(
      'fails when the value of the member %s is a revoked proxy',
      (name) => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();

        expect(() => split({ holder: { [name]: proxy } })).toThrow(TypeError);
      }
    );

    it.each(NAMES)(
      'refuses a clear value of the member %s in the entry of a list that has holes, and takes the holes for no entry',
      (name) => {
        const refused = split({ holder: sparse({ 1: { [name]: CLEAR } }) });
        const written = split({ holder: sparse({ 1: { other: CLEAR } }) });

        expect(isRefused(refused)).toBe(true);
        expect(JSON.stringify(refused)).not.toContain(CLEAR);
        expect(isWritten(written)).toBe(true);
      }
    );

    describe.each(HOSTILE_LISTS)('a list that has %s', (_what, make) => {
      it.each(NAMES)(
        'is read as the file holds it: a clear value of the member %s in it is refused',
        (name) => {
          const result = split({ holder: make({ [name]: CLEAR }) });

          expect(isRefused(result)).toBe(true);
          expect(result.findings[0].message).toContain(`holder[1].${name}`);
          expect(JSON.stringify(result)).not.toContain(CLEAR);
        }
      );

      it('is written when no entry of it holds a member that is called like a secret', () => {
        const result = split({ holder: make({ other: CLEAR }) });

        expect(isWritten(result)).toBe(true);
      });
    });

    it.each(NAMES)(
      'refuses a clear value of the member %s in an entry that a list inherits, or has, at the last place that is read place by place, and at the last place of a list over the bound',
      (name) => {
        const entry = (): Record<string, unknown> => ({ [name]: CLEAR });
        const lists = [
          [
            sparse({ 0: { other: 'a' }, 999999: entry() }, LIST_BY_PLACE_BOUND),
            'holder[999999]',
          ],
          [
            sparseWithInherited({}, LIST_BY_PLACE_BOUND, 999999, entry()),
            'holder[999999]',
          ],
          [
            sparse({ 0: { other: 'a' }, 1000000: entry() }, 1000001),
            'holder[1000000]',
          ],
        ] as [unknown[], string][];
        for (const [list, place] of lists) {
          const result = split({ holder: list });

          expect(isRefused(result)).toBe(true);
          expect(result.findings[0].message).toContain(`${place}.${name}`);
          expect(JSON.stringify(result)).not.toContain(CLEAR);
        }
      }
    );

    it.each(NAMES)(
      'refuses a clear value of the member %s that a proxy list gives with a length over the bound and its keys in reverse',
      (name) => {
        const list = new Proxy([{ other: 'a' }, { [name]: CLEAR }], {
          get: (target, key, receiver) =>
            key === 'length' ? 2000000 : Reflect.get(target, key, receiver),
          ownKeys: (target) => Reflect.ownKeys(target).reverse(),
        });
        const result = split({ holder: list });

        expect(isRefused(result)).toBe(true);
        expect(result.findings[0].message).toContain(`holder[1].${name}`);
      }
    );

    it.each(NAMES)(
      'goes on looking at the other members of a list, as before, so that a clear value of the member %s in one of them is refused',
      (name) => {
        const list = [{ other: 'a' }] as unknown[] & Record<string, unknown>;
        list.extra = { [name]: CLEAR };
        const result = split({ holder: list });

        expect(isRefused(result)).toBe(true);
        expect(result.findings[0].message).toContain(`holder.extra.${name}`);
      }
    );

    it.each(NAMES)(
      'refuses the member %s once for each place when the name is written twice in other letters, and counts them',
      (name) => {
        const result = split({
          holder: {
            [name]: CLEAR,
            [name.toUpperCase()]: CLEAR,
            [`_${name}`]: CLEAR,
          },
        });

        expect(isRefused(result)).toBe(true);
        expect(result.findings[0].message).toContain(
          '2 more places are refused as well.'
        );
        expect(JSON.stringify(result)).not.toContain(CLEAR);
      }
    );

    it.each(NOT_NAMES)(
      'writes a clear value at the member %s, which is none of the names, as the tenant has it',
      (name) => {
        const result = split({ holder: { [name]: 'a-public-value' } });

        expect(isWritten(result)).toBe(true);
      }
    );
  }
);

/** Proxy lists with a trap that throws, on the question whether the list has an entry and on the read. */
const THROWING_LISTS: [string, () => unknown[], string][] = [
  [
    'has trap',
    () =>
      new Proxy([{ other: 1 }], {
        has: () => {
          throw new Error('has failed');
        },
      }),
    'has failed',
  ],
  [
    'get trap, for a place that the has trap says is empty',
    () =>
      new Proxy([{ other: 1 }], {
        has: () => false,
        get: (target, key, receiver) => {
          if (key === '0') throw new Error('get failed');
          return Reflect.get(target, key, receiver);
        },
      }),
    'get failed',
  ],
];

describe.each(THROWING_LISTS)(
  'a proxy list whose %s throws',
  (_what, make, message) => {
    it('makes the walk that makes references fail with the error of the trap, as a getter that throws does, and the secret after it is not replaced because no result is given', () => {
      const data: Record<string, unknown> = {
        list: make(),
        zlast: { password: CLEAR },
      };

      expect(() => walk(data)).toThrow(message);
      expect((data.zlast as Record<string, unknown>).password).toBe(CLEAR);
    });

    it.each(WALKS)(
      'makes the walk that refuses a clear secret of %s fail with the error of the trap, so that no file is written and no refusal is turned into a write',
      (_entity, split) => {
        expect(() => split({ holder: make() })).toThrow(message);
        expect(() =>
          split({ holder: make(), other: { password: CLEAR } })
        ).toThrow(message);
      }
    );
  }
);

describe('the list of the connector servers', () => {
  it('has an entry that is not an object refused once for each entry, in the order of the entries', () => {
    const result = connectorServers({
      remoteConnectorServers: ['one', { name: 'two' }, 'three', 'four'],
    });

    expect(isRefused(result)).toBe(true);
    expect(result.findings[0].message).toContain(
      'The member "remoteConnectorServers[0]" is not an object'
    );
    expect(result.findings[0].message).toContain(
      '2 more places are refused as well.'
    );
  });

  it('has an entry that is a list refused as an entry that is not an object, once, without looking into it, so that the count of the other places does not depend on what it holds', () => {
    const result = connectorServers({
      remoteConnectorServers: [
        [{ password: CLEAR }],
        'text-one',
        { name: 'three' },
        'text-two',
      ],
    });
    const same = connectorServers({
      remoteConnectorServers: [
        ['nothing'],
        'text-one',
        { name: 'three' },
        'text-two',
      ],
    });

    expect(isRefused(result)).toBe(true);
    expect(result.findings[0].message).toContain(
      'The member "remoteConnectorServers[0]" is not an object'
    );
    expect(result.findings[0].message).toContain(
      '2 more places are refused as well.'
    );
    expect(result.findings[0].message).toBe(same.findings[0].message);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
  });

  it('has a list that is not a list refused, and an entry of a list that has holes taken for no entry', () => {
    expect(
      isRefused(connectorServers({ remoteConnectorClients: 'not-a-list' }))
    ).toBe(true);
    expect(
      isWritten(
        connectorServers({
          remoteConnectorClients: sparse({ 2: { name: 'one' } }, 5),
        })
      )
    ).toBe(true);
  });
});

describe.each(HOSTILE_LISTS)(
  'a list of the connector servers that has %s',
  (_what, make) => {
    it.each(NAMES)(
      'is refused, by the entry that holds a clear key, when the entry holds a clear value of the member %s',
      (name) => {
        const clear = connectorServers({
          remoteConnectorServers: make({ name: 'rcs-one', [name]: CLEAR }),
        });
        const written = connectorServers({
          remoteConnectorServers: make({ name: 'rcs-one', other: CLEAR }),
        });

        expect(isRefused(clear)).toBe(true);
        expect(clear.findings[0].message).toContain('remoteConnectorServers');
        expect(JSON.stringify(clear)).not.toContain(CLEAR);
        expect(isWritten(written)).toBe(true);
      }
    );
  }
);

/**
 * The probe that found the gap, as made-up members of a connector: fourteen members that look like secrets, with a value in the
 * clear. Seven are the five names, in other letters and at other depths (they were recognised before the seven were added), seven
 * are the names that were added, the last of them below another member.
 */
const probe = (): Record<string, unknown> => ({
  key: `${CLEAR}-1`,
  Secret: `${CLEAR}-2`,
  pass_word: `${CLEAR}-3`,
  vault: { sharedKey: `${CLEAR}-4`, deeper: { 'client-secret': `${CLEAR}-5` } },
  list: [{ PASSWORD: `${CLEAR}-6` }],
  SHARED_KEY: `${CLEAR}-7`,
  apiKey: `${CLEAR}-8`,
  accessToken: `${CLEAR}-9`,
  bindPassword: `${CLEAR}-10`,
  keyStorePassword: `${CLEAR}-11`,
  ldapPassword: `${CLEAR}-12`,
  privateKey: `${CLEAR}-13`,
  oauth: { token: `${CLEAR}-14` },
});

describe('the probe of the issue: fourteen members that look like secrets', () => {
  it('has all fourteen replaced by a reference in a connector definition, and the files and the findings hold none of the values', () => {
    const result = splitConnectorDefinitionsConfig([
      {
        _id: 'provisioner.openicf/zion',
        _rev: '1',
        enabled: true,
        configurationProperties: probe(),
      },
    ]);

    expect(result.findings).toHaveLength(14);
    expect(result.findings.every(({ kind }) => kind === 'notice')).toBe(true);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
    const data = JSON.parse(result.fileSet.files[0].content);
    expect(
      JSON.stringify(data.configurationProperties).match(/&\{esv\.[^}]+\}/g)
    ).toHaveLength(14);
  });

  it.each(WALKS)(
    'has %s refused, with the first place named and thirteen more counted, and no value in the result',
    (_entity, split) => {
      const result = split({ holder: probe() });

      expect(isRefused(result)).toBe(true);
      expect(result.findings[0].message).toContain(
        '13 more places are refused as well.'
      );
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    }
  );
});

describe('the member token', () => {
  it('is replaced by a reference when it holds a text below the properties of a connector, at the top of them and below another member', () => {
    const result = splitConnectorDefinitionsConfig([
      {
        _id: 'provisioner.openicf/zion',
        _rev: '1',
        enabled: true,
        configurationProperties: { token: CLEAR, oauth: { token: CLEAR } },
      },
    ]);

    const data = JSON.parse(result.fileSet.files[0].content);
    expect(data.configurationProperties).toEqual({
      oauth: { token: '&{esv.connector.zion.oauth.token}' },
      token: '&{esv.connector.zion.token}',
    });
    expect(result.findings).toHaveLength(2);
  });

  it('is left as the tenant has it when it stands in the connector outside its properties: the schema of a property and a member of the connector are not looked at', () => {
    const result = splitConnectorDefinitionsConfig([
      {
        _id: 'provisioner.openicf/zion',
        _rev: '1',
        enabled: true,
        configurationProperties: {},
        token: CLEAR,
        objectTypes: {
          __ACCOUNT__: { properties: { token: { type: 'string' } } },
        },
      },
    ]);

    const data = JSON.parse(result.fileSet.files[0].content);
    expect(data.token).toBe(CLEAR);
    expect(data.objectTypes.__ACCOUNT__.properties.token).toEqual({
      type: 'string',
    });
    expect(result.findings).toEqual([]);
  });

  it.each(WALKS)(
    'is refused by %s when it holds a text or an object that is not an encrypted value, and written when it holds a reference',
    (_entity, split) => {
      expect(isRefused(split({ token: CLEAR }))).toBe(true);
      expect(isRefused(split({ holder: { token: { lifespan: 60 } } }))).toBe(
        true
      );
      expect(isWritten(split({ holder: { token: '&{esv.zion.token}' } }))).toBe(
        true
      );
      expect(isWritten(split({ holder: { token: crypto() } }))).toBe(true);
      expect(isWritten(split({ holder: { tokenEndpoint: CLEAR } }))).toBe(true);
    }
  );
});

describe('a chain of members that are secrets only when they hold a text or a number', () => {
  it.each(WALKS)(
    'are walked through %s at a cost that grows with the depth of a chain and not with its square',
    (_entity, split) => {
      const depth = 2000;
      let reads = 0;
      let value: unknown = true;
      for (let level = 0; level < depth; level += 1) {
        const child = value;
        value = Object.defineProperty({}, 'credentials', {
          enumerable: true,
          get: () => {
            reads += 1;
            return child;
          },
        });
      }

      split({ holder: value });

      // the walk, the test of the names and the writing of the file each read a member a fixed number of times
      expect(reads).toBeLessThan(10 * depth);
    }
  );
});
