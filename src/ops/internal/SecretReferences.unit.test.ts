/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/SecretReferences
 *
 * The secrets of an object that a pull turns into references (`src/ops/internal/SecretReferences.ts`), for the connector
 * definitions and the remote proxies: which values are secrets, which stay as they are, how the name of a reference is made (the
 * segments, a repeated name, a name that is too long), and the sentence that says what was replaced and never holds a value.
 * The checksums of the tables were made by an independent implementation (Python, `hashlib`: the SHA-256 of the text as UTF-16
 * little-endian, the first characters in hexadecimal), as the record of the names that do not fit in a file name asks for.
 *
 * Hermetic: made-up objects, no tenant, no file, no recording. The secrets in the tests are made-up marker texts.
 */
import { describe, expect, it } from '@jest/globals';
import { FrodoLib } from '../../lib/FrodoLib';
import { facadePaths } from '../../test/utils/FileSetTestKit';
import {
  createReferenceNamer,
  describePlace,
  ESV_NAME_LIMIT,
  isEncryptedValue,
  replacedSecretNotice,
  replaceSecrets,
  replaceSecretsAfterOverrides,
} from './SecretReferences';

/** A secret in the clear that the tests look for in everything that a pull says. */
const CLEAR = 'canary-clear-b3-6a2f90';

/** An encrypted value in the closed shape that IDM writes, with a marker for its data. */
const crypto = (data = 'canary-cipher-b3-71c0de') => ({
  $crypto: {
    type: 'x-simple-encryption',
    value: {
      cipher: 'AES/CBC/PKCS5Padding',
      data,
      iv: 'iv',
      keySize: 16,
      mac: 'mac',
      purpose: 'idm.config.encryption',
      salt: 'salt',
      stableId: 'openidm-sym-default',
    },
  },
});

/** Replace the secrets of an object that has these members, as a connector would, and give what the walk gave. */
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

/** The names of the members that hold a secret: the five that were always looked at, and the seven that were added to them. */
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

describe('which values are secrets', () => {
  it.each(NAMES)(
    'replaces a text in the clear at the member %s, and says what it was replaced by',
    (name) => {
      const { data, replaced } = walk({ [name]: CLEAR, other: 'x' });

      const reference = `&{esv.connector.zion.${name.toLowerCase()}}`;
      expect(data).toEqual({ [name]: reference, other: 'x' });
      expect(replaced).toEqual([{ path: [name], reference }]);
    }
  );

  it.each(NAMES)(
    'replaces a reference with a default at the member %s: the default is a value in the clear',
    (name) => {
      const { data } = walk({ [name]: `&{esv.zion.secret|${CLEAR}}` });

      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(data[name]).toBe(`&{esv.connector.zion.${name.toLowerCase()}}`);
    }
  );

  it.each(NAMES)(
    'replaces an encrypted value in the closed shape at the member %s',
    (name) => {
      const { data } = walk({ [name]: crypto() });

      expect(JSON.stringify(data)).not.toContain('canary-cipher');
      expect(data[name]).toBe(`&{esv.connector.zion.${name.toLowerCase()}}`);
    }
  );

  it.each([
    ['a reference without a default', '&{esv.zion.secret}'],
    ['a reference with a dot, a hyphen and an underscore', '&{a.b-c_d}'],
    ['null', null],
    ['an empty text', ''],
    ['a number', 7],
    ['a boolean', false],
    ['an empty list', []],
    ['an empty object', {}],
    ['a list of values that are no secrets', ['&{a}', null, '', 7, true]],
    ['an object of values that are no secrets', { a: '&{a}', b: null, c: 0 }],
  ])('leaves %s at the member password as it is', (_words, value) => {
    const { data, replaced } = walk({ password: value });

    expect(data).toEqual({ password: value });
    expect(replaced).toEqual([]);
  });

  it('leaves a member that is absent absent, and a text at a member that is not called like a secret as it is', () => {
    const { data, replaced } = walk({
      headerPassword: 'password',
      privateKeyId: CLEAR,
      tokenEndpoint: CLEAR,
      apiKeyName: CLEAR,
    });

    expect(data).toEqual({
      headerPassword: 'password',
      privateKeyId: CLEAR,
      tokenEndpoint: CLEAR,
      apiKeyName: CLEAR,
    });
    expect(replaced).toEqual([]);
  });

  it('takes the name of a member in any case and with or without an underscore or a hyphen', () => {
    const { data } = walk({
      Client_Secret: CLEAR,
      'shared-key': CLEAR,
      PASSWORD: CLEAR,
      k_e_y: CLEAR,
    });

    expect(JSON.stringify(data)).not.toContain(CLEAR);
    expect(data).toEqual({
      Client_Secret: '&{esv.connector.zion.client.secret}',
      'shared-key': '&{esv.connector.zion.shared.key}',
      PASSWORD: '&{esv.connector.zion.password}',
      k_e_y: '&{esv.connector.zion.k.e.y}',
    });
  });

  it('replaces an object that has $crypto as a member at a member that is not called like a secret, in the closed shape or not, and leaves what has no such member', () => {
    const { data, replaced } = walk({
      credential: crypto(),
      // not the closed shape: a member too many, no data, a data that is not a text, a type with a space
      loose: { $crypto: { type: 'x', value: { data: CLEAR }, extra: 1 } },
      noData: { $crypto: { type: 'x', value: { iv: CLEAR } } },
      numberData: { $crypto: { type: 'x', value: { data: 5, iv: CLEAR } } },
      emptyData: { $crypto: { type: 'x', value: { data: '', iv: CLEAR } } },
      badType: { $crypto: { type: 'a b', value: { data: CLEAR } } },
      nestedValue: {
        $crypto: { type: 'x', value: { data: CLEAR, n: { a: 1 } } },
      },
      twoMembers: { ...crypto(), other: 1 },
      // the envelope is not the only member, and it is not an object
      text: { $crypto: CLEAR, other: 1 },
      empty: { $crypto: null },
      // what has no $crypto member of its own stays: a member that is called nearly so, and one that holds the envelope below it
      nearly: { crypto: CLEAR, $cryptos: CLEAR },
    });

    expect(replaced.map(({ path }) => path.join('.'))).toEqual([
      'badType',
      'credential',
      'empty',
      'emptyData',
      'loose',
      'nestedValue',
      'noData',
      'numberData',
      'text',
      'twoMembers',
    ]);
    expect(replaced.map(({ path }) => path.join('.'))).not.toContain('nearly');
    expect(data.nearly).toEqual({ crypto: CLEAR, $cryptos: CLEAR });
    expect(data.credential).toBe('&{esv.connector.zion.credential}');
    expect(
      JSON.stringify([data.credential, data.loose, data.noData])
    ).not.toContain(CLEAR);
    for (const name of [
      'loose',
      'noData',
      'numberData',
      'emptyData',
      'badType',
      'nestedValue',
      'twoMembers',
      'text',
      'empty',
    ]) {
      expect(data[name]).toBe(`&{esv.connector.zion.${name.toLowerCase()}}`);
    }
  });

  it('walks into an object that is not an encrypted value, and replaces the secrets in it', () => {
    const { data, replaced } = walk({
      $crypto: { type: 'x', value: { data: 'd' }, password: CLEAR },
    });

    expect(replaced.map(({ path }) => path)).toEqual([['$crypto', 'password']]);
    expect(JSON.stringify(data)).not.toContain(CLEAR);
  });

  it('finds a secret at any depth, in an object and in a list, and names the place of an entry of a list by its number', () => {
    const { data, replaced } = walk({
      a: { b: [{ c: 1 }, { password: CLEAR }, [{ key: CLEAR }]] },
    });

    expect(replaced).toEqual([
      {
        path: ['a', 'b', 1, 'password'],
        reference: '&{esv.connector.zion.a.b.1.password}',
      },
      {
        path: ['a', 'b', 2, 0, 'key'],
        reference: '&{esv.connector.zion.a.b.2.0.key}',
      },
    ]);
    expect(JSON.stringify(data)).not.toContain(CLEAR);
  });

  it('finds an encrypted value in a list of values, and leaves a text in a list as it is: an entry of a list has no member name', () => {
    const { data, replaced } = walk({ secrets: [CLEAR, crypto()] });

    expect(data).toEqual({
      secrets: [CLEAR, '&{esv.connector.zion.secrets.1}'],
    });
    expect(replaced).toHaveLength(1);
  });

  it('is not stopped by a value that holds itself, and by a very deep one', () => {
    const loop: Record<string, unknown> = { password: CLEAR };
    loop.self = loop;
    expect(walk(loop).replaced).toHaveLength(1);

    let deep: Record<string, unknown> = { password: CLEAR };
    for (let level = 0; level < 20000; level += 1) deep = { next: deep };
    const { replaced } = walk(deep);
    expect(replaced).toHaveLength(1);
    expect(replaced[0].path).toHaveLength(20001);
  });

  it('does nothing for something that is not an object, and changes nothing else of the object', () => {
    expect(
      replaceSecrets({
        data: null as never,
        typeWord: 'connector',
        objectName: 'zion',
        namer: createReferenceNamer(),
      })
    ).toEqual([]);

    const keep = { a: [1, { b: null }], c: 'text', d: { e: true } };
    const { data, replaced } = walk(structuredClone(keep));
    expect(data).toEqual(keep);
    expect(replaced).toEqual([]);
  });

  it('walks in the order of the names of the members, whatever order the object has them in', () => {
    const one = walk({ b: { password: CLEAR }, a: { password: CLEAR } });
    const two = walk({ a: { password: CLEAR }, b: { password: CLEAR } });

    expect(one.replaced.map(({ path }) => path)).toEqual([
      ['a', 'password'],
      ['b', 'password'],
    ]);
    expect(two.replaced).toEqual(one.replaced);
  });
});

describe('a member that is called like a secret and holds more than a text', () => {
  it.each(NAMES)(
    'replaces every text of a list at the member %s, and names the place of each by its number',
    (name) => {
      const { data, replaced } = walk({ [name]: [CLEAR, '&{esv.a}', CLEAR] });

      const base = `esv.connector.zion.${name.toLowerCase()}`;
      expect(data).toEqual({
        [name]: [`&{${base}.0}`, '&{esv.a}', `&{${base}.2}`],
      });
      expect(replaced.map(({ path }) => path)).toEqual([
        [name, 0],
        [name, 2],
      ]);
      expect(JSON.stringify([data, replaced])).not.toContain(CLEAR);
    }
  );

  it.each(NAMES)(
    'replaces every text of an object at the member %s, whatever the member of the text is called',
    (name) => {
      const { data, replaced } = walk({
        [name]: {
          value: CLEAR,
          clear: CLEAR,
          nested: [{ any: CLEAR }],
          kept: '',
        },
      });

      const base = `esv.connector.zion.${name.toLowerCase()}`;
      expect(data).toEqual({
        [name]: {
          value: `&{${base}.value}`,
          clear: `&{${base}.clear}`,
          nested: [{ any: `&{${base}.nested.0.any}` }],
          kept: '',
        },
      });
      expect(replaced).toHaveLength(3);
      expect(JSON.stringify([data, replaced])).not.toContain(CLEAR);
    }
  );

  it('replaces a reference with a default in a list or an object below the member, and leaves a reference without one, null, an empty text, a number and a boolean', () => {
    const { data, replaced } = walk({
      password: [
        `&{esv.a|${CLEAR}}`,
        '&{esv.b}',
        null,
        '',
        7,
        false,
        { c: `&{esv.c|${CLEAR}}`, d: null },
      ],
    });

    expect(data).toEqual({
      password: [
        '&{esv.connector.zion.password.0}',
        '&{esv.b}',
        null,
        '',
        7,
        false,
        { c: '&{esv.connector.zion.password.6.c}', d: null },
      ],
    });
    expect(replaced).toHaveLength(2);
    expect(JSON.stringify(data)).not.toContain(CLEAR);
  });

  it.each([
    ['an extra member beside $crypto', { ...crypto(), extra: CLEAR }],
    [
      'an extra member in $crypto',
      { $crypto: { ...crypto().$crypto, extra: CLEAR } },
    ],
    [
      'a member of the value that is a list',
      { $crypto: { type: 'x', value: { data: 'd', list: [CLEAR] } } },
    ],
    [
      'a member of the value that is an object',
      { $crypto: { type: 'x', value: { data: 'd', nested: { a: CLEAR } } } },
    ],
    [
      'a member of the value that is a boolean or null',
      {
        $crypto: {
          type: 'x',
          value: { data: 'd', a: true, b: null },
          c: CLEAR,
        },
      },
    ],
    [
      'a type that is not a type',
      { $crypto: { type: 'a b', value: { data: 'd', clear: CLEAR } } },
    ],
    [
      'an empty data',
      { $crypto: { type: 'x', value: { data: '', clear: CLEAR } } },
    ],
    ['no value', { $crypto: { type: 'x', clear: CLEAR } }],
    ['a $crypto that is a text', { $crypto: CLEAR }],
  ])(
    'replaces an object with $crypto in it as a whole, with %s: what else it holds is not told from a secret',
    (_words, value) => {
      const { data, replaced } = walk({ password: value });

      expect(data).toEqual({ password: '&{esv.connector.zion.password}' });
      expect(replaced).toEqual([
        { path: ['password'], reference: '&{esv.connector.zion.password}' },
      ]);
      expect(JSON.stringify([data, replaced])).not.toContain(CLEAR);
    }
  );

  it('replaces an object with $crypto in it below the member, and names its place', () => {
    const { data, replaced } = walk({
      key: [{ ...crypto(), extra: CLEAR }, { inner: { $crypto: CLEAR } }],
    });

    expect(data).toEqual({
      key: [
        '&{esv.connector.zion.key.0}',
        { inner: '&{esv.connector.zion.key.1.inner}' },
      ],
    });
    expect(replaced.map(({ path }) => path)).toEqual([
      ['key', 0],
      ['key', 1, 'inner'],
    ]);
  });

  it.each([
    ['one member beside the envelope', { $crypto: crypto().$crypto, other: 1 }],
    [
      'a member beside the data of the envelope',
      { $crypto: { type: 'x', value: { data: CLEAR }, extra: 1 } },
    ],
    [
      'a boolean beside the data of the envelope',
      { $crypto: { type: 'x', value: { data: CLEAR, ok: true } } },
    ],
    ['an envelope that is a text', { $crypto: CLEAR }],
  ])(
    'replaces an object with $crypto in it that stands below no member that is called like a secret, whatever it holds: %s',
    (_title, envelope) => {
      const { data, replaced } = walk({
        credential: envelope,
        list: [envelope],
        deeper: { inner: { x: envelope } },
      });

      expect(JSON.stringify(data)).not.toContain(CLEAR);
      expect(data).toEqual({
        credential: '&{esv.connector.zion.credential}',
        list: ['&{esv.connector.zion.list.0}'],
        deeper: { inner: { x: '&{esv.connector.zion.deeper.inner.x}' } },
      });
      expect(replaced).toHaveLength(3);
    }
  );

  it.each([
    [
      'an object met outside a secret first',
      (v: unknown) => ({ other: v, password: v }),
    ],
    [
      'an object met below the secret first',
      (v: unknown) => ({ password: v, zother: v }),
    ],
    [
      'an object met outside a secret, and below one that stands in a list',
      (v: unknown) => ({ other: v, list: [{ key: v }] }),
    ],
    [
      'an object met outside a secret, and in a list below one',
      (v: unknown) => ({ other: v, password: [v] }),
    ],
    [
      'an object met twice outside a secret and once below one',
      (v: unknown) => ({ a: v, b: v, c: { secret: v } }),
    ],
  ])(
    'replaces the secrets of a value that is reached twice, once below a member that is called like a secret and once not, whichever is first: %s',
    (_title, build) => {
      // the same object and the same list, put in twice, as a program that builds an object can
      const object = { x: CLEAR, deeper: { y: CLEAR } };
      const list = [CLEAR, { z: CLEAR }];

      for (const shared of [object, list]) {
        const data = build(shared);
        const { replaced } = walk(data);

        expect(JSON.stringify(data)).not.toContain(CLEAR);
        expect(replaced.length).toBeGreaterThan(0);
      }
    }
  );

  it('walks a value that is reached twice again only when the second way makes it a secret, and so ends for a value that holds itself in both ways', () => {
    const loop: Record<string, unknown> = { text: CLEAR };
    loop.self = loop;
    const { data, replaced } = walk({ other: loop, password: loop });

    expect(JSON.stringify({ ...(loop as object), self: 0 })).not.toContain(
      CLEAR
    );
    expect((data as Record<string, unknown>).other).toBe(loop);
    expect(replaced).toHaveLength(1);
  });

  it('does it for a list or an object that holds itself, and ends', () => {
    const loop: Record<string, unknown> = { text: CLEAR };
    loop.self = loop;
    const { replaced } = walk({ password: loop });

    expect(loop.text).toBe('&{esv.connector.zion.password.text}');
    expect(replaced).toHaveLength(1);
  });

  it('counts the names only below the member that holds the properties, when it is told, and then replaces everything below a name', () => {
    const { data, replaced } = walk(
      {
        password: [CLEAR],
        objectClasses: { password: { type: 'string' } },
        configurationProperties: {
          password: [CLEAR],
          clientSecret: { clear: CLEAR },
        },
      },
      { namedMembersBelow: 'configurationProperties' }
    );

    expect(data).toEqual({
      password: [CLEAR],
      objectClasses: { password: { type: 'string' } },
      configurationProperties: {
        password: ['&{esv.connector.zion.password.0}'],
        clientSecret: { clear: '&{esv.connector.zion.clientsecret.clear}' },
      },
    });
    expect(replaced.map(({ path }) => path)).toEqual([
      ['configurationProperties', 'clientSecret', 'clear'],
      ['configurationProperties', 'password', 0],
    ]);
  });
});

describe('what a reference is', () => {
  it.each([
    ['a reference before text', '&{esv.a}my-real-password'],
    ['text before a reference', 'my-real-password&{esv.a}'],
    [
      'a text in the middle of two references',
      '&{esv.a}my-real-password&{esv.b}',
    ],
    ['an empty reference', '&{}'],
    ['a name with a blank at its ends', '&{ esv.a }'],
    ['a name with a blank in it', '&{esv a}'],
    ['a name with a bar, which is a default', '&{esv.a|password}'],
    ['a name with a brace', '&{esv.{a}}'],
    ['a reference with a newline after it', '&{esv.a}\n'],
    ['text that starts with the characters of a reference', '&{esv.a'],
  ])(
    'is not %s: the text is a secret in the clear and is replaced',
    (_words, text) => {
      const { data, replaced } = walk({ password: text });

      expect(data).toEqual({ password: '&{esv.connector.zion.password}' });
      expect(replaced).toHaveLength(1);
    }
  );

  it.each([
    ['letters and digits', '&{esv.a1}'],
    ['a hyphen, an underscore and a dot', '&{a-b_c.d}'],
    ['a single character', '&{a}'],
    ['upper case', '&{ESV.A}'],
  ])('is %s: the text stays as it is', (_words, text) => {
    const { data, replaced } = walk({ password: text });

    expect(data).toEqual({ password: text });
    expect(replaced).toEqual([]);
  });
});

describe('the members below the one that holds the properties of an object', () => {
  const connector = () => ({
    configurationProperties: {
      clientSecret: CLEAR,
      nested: { password: CLEAR },
      encrypted: crypto(),
    },
    // the schema of an object type has a member called password that holds an object, and a member that is called like a secret
    // and holds a text is not a property of the connector
    objectTypes: {
      account: { properties: { password: { type: 'string' } } },
    },
    key: 'not-a-property-of-the-connector',
  });

  it('counts the names of the members that hold a secret only below it, tells the place from there, and still finds an encrypted value anywhere', () => {
    const { data, replaced } = walk(
      { ...connector(), elsewhere: { deeper: crypto() } },
      { namedMembersBelow: 'configurationProperties' }
    );

    expect(replaced.map(({ path, reference }) => [path, reference])).toEqual([
      [
        ['configurationProperties', 'clientSecret'],
        '&{esv.connector.zion.clientsecret}',
      ],
      [
        ['configurationProperties', 'encrypted'],
        '&{esv.connector.zion.encrypted}',
      ],
      [
        ['configurationProperties', 'nested', 'password'],
        '&{esv.connector.zion.nested.password}',
      ],
      // outside the properties only an encrypted value counts, and its whole place is the name
      [['elsewhere', 'deeper'], '&{esv.connector.zion.elsewhere.deeper}'],
    ]);
    expect((data as ReturnType<typeof connector>).key).toBe(
      'not-a-property-of-the-connector'
    );
    expect(
      (data as ReturnType<typeof connector>).objectTypes.account.properties
        .password
    ).toEqual({ type: 'string' });
  });

  it('counts the names everywhere when it is not told', () => {
    const { replaced } = walk(connector());

    expect(replaced.map(({ path }) => path.join('.'))).toContain('key');
  });
});

describe('the name of a reference', () => {
  const nameOf = (
    objectName: string,
    path: (string | number)[],
    typeWord = 'connector'
  ) =>
    replaceSecrets({
      data: path.reduceRight<Record<string, unknown>>(
        (inner, member) => ({ [String(member)]: inner }),
        { password: CLEAR }
      ),
      typeWord,
      objectName,
      namer: createReferenceNamer(),
    })[0].reference;

  it.each([
    [
      'the type word of a connector',
      'zion',
      [],
      'connector',
      'esv.connector.zion.password',
    ],
    [
      'the type word of a remote proxy, two words',
      'zion',
      [],
      'remote.proxy',
      'esv.remote.proxy.zion.password',
    ],
    [
      'upper case lowered, not a break',
      'Zion',
      ['clientSecret'],
      'connector',
      'esv.connector.zion.clientsecret.password',
    ],
    [
      'a hyphen is a break',
      'zion-proxy',
      [],
      'remote.proxy',
      'esv.remote.proxy.zion.proxy.password',
    ],
    [
      'an underscore, a dot and a blank are breaks',
      'a_b.c d',
      [],
      'connector',
      'esv.connector.a.b.c.d.password',
    ],
    [
      'a run of other characters is one break, and the ends are dropped',
      '--a///b--',
      [],
      'connector',
      'esv.connector.a.b.password',
    ],
    [
      'a dot at the start, at the end and doubled in the name of the object leaves no empty segment',
      '.hidden',
      [],
      'connector',
      'esv.connector.hidden.password',
    ],
    [
      'a doubled dot in the name of the object',
      'x..y',
      [],
      'connector',
      'esv.connector.x.y.password',
    ],
    [
      'a dot at the end of the name of the object',
      'a.',
      [],
      'connector',
      'esv.connector.a.password',
    ],
    [
      'a dot at the start, at the end and doubled in the name of a member',
      'zion',
      ['.m..n.'],
      'connector',
      'esv.connector.zion.m.n.password',
    ],
    [
      'a letter with an accent is a break',
      'caféx',
      [],
      'connector',
      'esv.connector.caf.x.password',
    ],
    [
      'the digits stay',
      'zion2',
      ['v1'],
      'connector',
      'esv.connector.zion2.v1.password',
    ],
    [
      'a name that holds no letter and no digit leaves no segment',
      '---',
      [],
      'connector',
      'esv.connector.password',
    ],
  ])('%s', (_words, objectName, path, typeWord, expected) => {
    expect(nameOf(objectName, path, typeWord)).toBe(`&{${expected}}`);
  });

  it('only ever has lower case letters, digits and dots between the braces, whatever the names are', () => {
    const reference = nameOf('A é / \\ ? # % * "', [
      'Weird Name!',
      3,
      '\u0001‮',
    ]);

    expect(reference).toMatch(/^&\{esv(\.[a-z0-9]+)+\}$/);
  });

  describe('a name that another secret of the pull has', () => {
    it('gives the later of two members that make one name a segment of the checksum of its original text', () => {
      // `a-b` sorts before `a.b`: the first keeps the name
      const { replaced } = walk(
        {
          configurationProperties: {
            'a.b': { key: CLEAR },
            'a-b': { key: CLEAR },
          },
        },
        { namedMembersBelow: 'configurationProperties' }
      );

      expect(replaced.map(({ reference }) => reference)).toEqual([
        '&{esv.connector.zion.a.b.key}',
        '&{esv.connector.zion.a.b.key.612699bb}',
      ]);
    });

    it('gives the later of two objects that make one name the checksum too: Zion and zion are two connectors', () => {
      const namer = createReferenceNamer();
      const make = (objectName: string) =>
        replaceSecrets({
          data: { configurationProperties: { clientSecret: CLEAR } },
          typeWord: 'connector',
          objectName,
          namer,
          namedMembersBelow: 'configurationProperties',
        })[0].reference;

      expect(make('Zion')).toBe('&{esv.connector.zion.clientsecret}');
      expect(make('zion')).toBe('&{esv.connector.zion.clientsecret.afa30c47}');
      // a third object with another name has its own name
      expect(make('zion-2')).toBe('&{esv.connector.zion.2.clientsecret}');
    });

    it('does not repeat a name that the first checksum made, and gives the whole SHA-256 for the second try', () => {
      // a checksum function that gives the same 8 characters for every text makes two checksums meet
      const meet = createReferenceNamer({
        checksum: (_text, length) => 'f'.repeat(length),
      });

      expect(meet.nameOf('esv.a', 'one')).toBe('esv.a');
      expect(meet.nameOf('esv.a', 'two')).toBe('esv.a.ffffffff');
      expect(meet.nameOf('esv.a', 'three')).toBe(`esv.a.${'f'.repeat(64)}`);
    });

    it('fails closed when even that is taken, and never gives one name to two secrets', () => {
      const meet = createReferenceNamer({
        checksum: (_text, length) => 'f'.repeat(length),
      });
      meet.nameOf('esv.a', 'one');
      meet.nameOf('esv.a', 'two');
      meet.nameOf('esv.a', 'three');

      expect(() => meet.nameOf('esv.a', 'four')).toThrow(
        'Two secrets of one pull would share the name of one reference'
      );
    });
  });

  describe('a name that is longer than the limit', () => {
    const named = (length: number) => {
      // `esv.connector.` is 14 characters, `.password` is 9
      const object = 'x'.repeat(length - 14 - 9);
      return replaceSecrets({
        data: { password: CLEAR },
        typeWord: 'connector',
        objectName: object,
        namer: createReferenceNamer(),
      })[0].reference.slice(2, -1);
    };

    it('keeps a name of exactly the limit, and cuts one that is a character longer', () => {
      expect(ESV_NAME_LIMIT).toBe(100);
      expect(named(100)).toHaveLength(100);
      expect(named(100)).toBe(`esv.connector.${'x'.repeat(77)}.password`);

      const cut = named(101);
      expect(cut).toHaveLength(100);
      // the start of the name (91 characters), a dot, and the checksum of the complete name: the SHA-256 of the 101 characters, first 8
      expect(cut).toBe(`esv.connector.${'x'.repeat(77)}.8220b51b`);
    });

    it('gives two names that start alike and differ at the end their own cut names', () => {
      const make = (end: string) =>
        replaceSecrets({
          data: { password: CLEAR },
          typeWord: 'connector',
          objectName: `${'y'.repeat(120)}${end}`,
          namer: createReferenceNamer(),
        })[0].reference;

      const one = make('-one');
      const two = make('-two');
      expect(one).not.toBe(two);
      expect(one).toMatch(/^&\{esv\.connector\.y+\.[0-9a-f]{8}\}$/);
      expect(one.slice(2, -1)).toHaveLength(100);
      expect(two.slice(2, -1)).toHaveLength(100);
    });

    it('does not end the start of a cut name with a dot', () => {
      // the cut falls on the dot between two segments: the dot goes, and the one before the checksum stays
      const object = `${'x'.repeat(76)}-zzzzzzzzzz`;
      const reference = replaceSecrets({
        data: { password: CLEAR },
        typeWord: 'connector',
        objectName: object,
        namer: createReferenceNamer(),
      })[0].reference;

      expect(reference).not.toContain('..');
      expect(reference.slice(2, -1)).toHaveLength(
        'esv.connector.'.length + 76 + 1 + 8
      );
    });
  });
});

describe('the sentence that says what was replaced', () => {
  it('names the place and the reference, tells that an ESV must hold the value before a push, and holds no value', () => {
    const text = replacedSecretNotice({
      path: ['configurationProperties', 'clientSecret'],
      reference: '&{esv.connector.zion.clientsecret}',
    });

    expect(text).toBe(
      'The value of configurationProperties.clientSecret is not written: the file has the reference &{esv.connector.zion.clientsecret} in its place. An ESV with that name must hold the value before a push, which writes the reference as it is.'
    );
  });

  it('names an entry of a list in square brackets, and writes a control character and a long place as a message shows a name', () => {
    expect(describePlace(['a', 'b', 2, 'c'])).toBe('a.b[2].c');
    expect(describePlace(['a\u0001b', '\ud800'])).toBe('a\\u0001b.\\ud800');
    const long = describePlace(['x'.repeat(300)]);
    expect(long).toHaveLength(103);
    expect(long.endsWith('...')).toBe(true);
  });

  it.each([
    ['a left to right embedding', '\u202a'],
    ['a right to left embedding', '\u202b'],
    ['a pop directional formatting', '\u202c'],
    ['a left to right override', '\u202d'],
    ['a right to left override', '\u202e'],
    ['a left to right isolate', '\u2066'],
    ['a right to left isolate', '\u2067'],
    ['a first strong isolate', '\u2068'],
    ['a pop directional isolate', '\u2069'],
    ['a left to right mark', '\u200e'],
    ['a right to left mark', '\u200f'],
    ['an arabic letter mark', '\u061c'],
    ['a zero width space', '\u200b'],
    ['a zero width non-joiner', '\u200c'],
    ['a zero width joiner', '\u200d'],
    ['a word joiner', '\u2060'],
    ['a byte order mark', '\ufeff'],
    ['a soft hyphen', '\u00ad'],
    ['a line separator', '\u2028'],
    ['a paragraph separator', '\u2029'],
    ['a next line', '\u0085'],
    ['a line feed', '\n'],
    ['a carriage return', '\r'],
  ])(
    'writes %s in the name of a member as an escape, so that it cannot change how the line reads or hide text',
    (_title, character) => {
      const code = character.codePointAt(0) as number;
      const escape = `\\u${code.toString(16).padStart(4, '0')}`;

      const place = describePlace(['a', `x${character}y`, 2, `${character}z`]);

      expect(place).toBe(`a.x${escape}y[2].${escape}z`);
      expect(place).not.toContain(character);
      expect(
        replacedSecretNotice({
          path: ['a', `x${character}y`],
          reference: '&{esv.connector.zion.a}',
        })
      ).not.toContain(character);
    }
  );

  it('writes a format character above the basic plane as an escape with braces, and leaves printable text as it is', () => {
    // a tag character, which is invisible
    const tag = String.fromCodePoint(0xe0041);
    expect(describePlace([`x${tag}y`])).toBe('x\\u{e0041}y');
    expect(describePlace(['ünï', 'cödé', '日本語', 'a b-c_d', '\u00a0'])).toBe(
      'ünï.cödé.日本語.a b-c_d.\u00a0'
    );
  });

  it('writes the escapes of a hidden character before it cuts a long place, so that a character that was cut cannot stay', () => {
    const place = describePlace([`${'x'.repeat(98)}\u202e${'y'.repeat(50)}`]);

    expect(place).not.toContain('\u202e');
    expect(place.endsWith('...')).toBe(true);
  });

  it('is made for each replaced secret by the step of a pull, in the order of the walk, and holds no secret, no cipher and no id', () => {
    const step = replaceSecretsAfterOverrides({
      typeWord: 'connector',
      nameOf: (id) => id.slice('provisioner.openicf/'.length),
      namedMembersBelow: 'configurationProperties',
    });
    const data = {
      _id: 'provisioner.openicf/zion',
      configurationProperties: {
        clientSecret: CLEAR,
        credentials: crypto(),
        reference: '&{esv.zion.kept}',
        password: null,
      },
    };

    const notices = step({ id: 'provisioner.openicf/zion', data });

    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain('configurationProperties.clientSecret');
    expect(notices[0]).toContain('&{esv.connector.zion.clientsecret}');
    expect(notices[1]).toContain('configurationProperties.credentials');
    const all = notices.join('\n');
    expect(all).not.toContain(CLEAR);
    expect(all).not.toContain('canary-cipher');
    expect(all).not.toContain('provisioner.openicf');
    expect(data.configurationProperties.reference).toBe('&{esv.zion.kept}');
    // the step is the last word on what the file holds
    expect(JSON.stringify(data)).not.toContain(CLEAR);
  });

  it('gives no sentence for an object that holds no secret', () => {
    const step = replaceSecretsAfterOverrides({
      typeWord: 'remote.proxy',
      nameOf: (id) => id,
    });

    expect(
      step({
        id: 'zion',
        data: { clientSecret: '&{esv.zion.secret}', password: null, a: '' },
      })
    ).toEqual([]);
  });

  it('keeps one namer for the whole pull: a step that is made for one pull never repeats a name in it', () => {
    const step = replaceSecretsAfterOverrides({
      typeWord: 'connector',
      nameOf: (id) => id,
    });

    const first = step({ id: 'Zion', data: { clientSecret: CLEAR } });
    const second = step({ id: 'zion', data: { clientSecret: CLEAR } });
    // another pull starts over
    const other = replaceSecretsAfterOverrides({
      typeWord: 'connector',
      nameOf: (id) => id,
    })({ id: 'zion', data: { clientSecret: CLEAR } });

    expect(first[0]).toContain('&{esv.connector.zion.clientsecret}');
    expect(second[0]).toContain('&{esv.connector.zion.clientsecret.d2a2b228}');
    expect(other[0]).toContain('&{esv.connector.zion.clientsecret}');
  });
});

describe('the encrypted value of the closed shape', () => {
  it('is the shape that the connector servers use: an object with `$crypto` alone, with a type and a value that holds a data', () => {
    expect(isEncryptedValue(crypto())).toBe(true);
    expect(
      isEncryptedValue({ $crypto: { type: 'x', value: { data: 'd' } } })
    ).toBe(true);
    for (const value of [
      null,
      undefined,
      'text',
      7,
      [],
      {},
      { $crypto: 'x' },
      { $crypto: { type: 'x' } },
      { $crypto: { value: { data: 'd' } } },
      { $crypto: { type: 'x', value: 'd' } },
      { $crypto: { type: 'x', value: { data: 'd', n: null } } },
    ]) {
      expect(isEncryptedValue(value)).toBe(false);
    }
  });
});

describe('the facade', () => {
  it('has none of the functions of the helper: they are internal', () => {
    const paths = facadePaths(FrodoLib()).join('\n');

    // `replaceSecrets` is public as `frodo.utils.secrets.replaceSecrets` (see `utils/secrets`)
    for (const name of [
      'createReferenceNamer',
      'replaceSecretsAfterOverrides',
      'replacedSecretNotice',
      'ESV_NAME_LIMIT',
    ]) {
      expect(paths).not.toContain(name);
    }
  });
});
