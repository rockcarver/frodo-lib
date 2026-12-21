/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/SecretReferences.memberNames
 *
 * The names of the members that a file-set pull looks at for a secret (`SECRET_MEMBER_NAMES` of `SecretReferences.ts`): the five
 * that were always looked at (`key`, `secret`, `password`, `sharedKey`, `clientSecret`) and the seven that were added to them
 * (`apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, `token`). The list is read by two
 * walks: the one that replaces a secret by a reference (the connector definitions and the remote proxies) and the one that
 * refuses a secret in the clear (the connector servers and the IDM authentication configuration). The tests pin
 *
 * - the list itself, and that a name is taken whole and never by a part of it;
 * - a table for the walk that makes references: every name, in every spelling, in every place, with every shape of value, and
 *   the expectation is one table for all twelve names, so that the seven new names behave exactly as the five old ones;
 * - the input that a tenant never sends but a caller can give (an inherited member, a member that is not enumerable, an own
 *   member called `__proto__`, a symbol, a getter that throws, a revoked proxy, a list with another iterator, a list with holes
 *   or of the longest length, a member that is not a text, a name that is written twice in other letters), for the new names
 *   and the old ones alike, in the walks that they are read by;
 * - the probe that found the gap: fourteen members that look like secrets, seven of them recognised before and seven not;
 * - the effect on the one name that a public value may also carry, `token`.
 *
 * Hermetic: made-up objects, no tenant, no file, no recording. The secrets in the tests are made-up marker texts.
 */
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from '@jest/globals';
import { type IdObjectSkeletonInterface } from '../../api/ApiTypes';
import { splitConnectorDefinitionsConfig } from '../ConnectorOps';
import {
  splitConnectorServersConfig,
  splitIdmAuthenticationConfig,
} from '../IdmConfigOps';
import { type PullResult } from '../OpsTypes';
import {
  createReferenceNamer,
  isSecretMemberName,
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
const NAMES = [...OLD_NAMES, ...NEW_NAMES];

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

/** Names that only hold one of the twelve, or are another word: they are taken whole, so they are none of them. */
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
  'refreshToken',
  'idToken',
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
  it('are these twelve, in the form that a name is compared in', () => {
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
      ].sort()
    );
    for (const name of SECRET_MEMBER_NAMES) {
      expect(name).toBe(name.toLowerCase().replace(/[_-]/g, ''));
    }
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
    'leaves a clear text at the member `%s`, a name that is none of the twelve, as it is, in every place',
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
      'writes a clear value at the member %s, which is none of the twelve names, as the tenant has it',
      (name) => {
        const result = split({ holder: { [name]: 'a-public-value' } });

        expect(isWritten(result)).toBe(true);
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
