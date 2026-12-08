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

describe('which values are secrets', () => {
  const NAMES = ['key', 'secret', 'password', 'sharedKey', 'clientSecret'];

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
    ['a list', [CLEAR]],
    ['an object that is not an encrypted value', { policy: 'x' }],
  ])('leaves %s at the member password as it is', (_words, value) => {
    const { data, replaced } = walk({ password: value });

    expect(data).toEqual({ password: value });
    expect(replaced).toEqual([]);
  });

  it('leaves a member that is absent absent, and a text at a member that is not called like a secret as it is', () => {
    const { data, replaced } = walk({
      headerPassword: 'password',
      privateKey: CLEAR,
      token: CLEAR,
      apiKeyName: CLEAR,
    });

    expect(data).toEqual({
      headerPassword: 'password',
      privateKey: CLEAR,
      token: CLEAR,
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

  it('replaces an encrypted value in the closed shape at a member that is not called like a secret, and only one in that shape', () => {
    const open = { $crypto: { type: 'x', value: { data: 'd' }, extra: 1 } };
    const { data, replaced } = walk({
      token: crypto(),
      // not the closed shape: a member too many, no data, a data that is not a text, a type with a space
      loose: open,
      noData: { $crypto: { type: 'x', value: { iv: 'i' } } },
      numberData: { $crypto: { type: 'x', value: { data: 5 } } },
      emptyData: { $crypto: { type: 'x', value: { data: '' } } },
      badType: { $crypto: { type: 'a b', value: { data: 'd' } } },
      nestedValue: {
        $crypto: { type: 'x', value: { data: 'd', n: { a: 1 } } },
      },
      twoMembers: { ...crypto(), other: 1 },
    });

    expect(replaced.map(({ path }) => path)).toEqual([['token']]);
    expect(data.token).toBe('&{esv.connector.zion.token}');
    expect(data.loose).toBe(open);
    expect(data.numberData).toEqual({
      $crypto: { type: 'x', value: { data: 5 } },
    });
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

  it('counts the names of the five members only below it, tells the place from there, and still finds an encrypted value anywhere', () => {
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

    for (const name of [
      'replaceSecrets',
      'createReferenceNamer',
      'replaceSecretsAfterOverrides',
      'replacedSecretNotice',
      'ESV_NAME_LIMIT',
    ]) {
      expect(paths).not.toContain(name);
    }
  });
});
