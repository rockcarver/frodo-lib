/**
 * Run tests
 *
 *        npm run test:only ReadHash
 *
 * The digests that say what a check read: equal values give equal digests whatever the order of the members, a member
 * that is left out changes nothing, and a value that cannot be read as data gives no digest at all. A unit test.
 */
import {
  SECURITY_READ_COMBINED_KEY,
  SECURITY_READ_MAX_KEYS,
  securityReadHash,
  securityReadMap,
  securityWireHash,
} from './ReadHash';

const HEX = /^[0-9a-f]{16}$/;

describe('the digest of something read', () => {
  it('is 16 hex digits of SHA-256 over the value as JSON with the members in the order of their names', () => {
    // sha256('{"a":[1,"x",null,true],"b":{}}')
    expect(securityReadHash({ b: {}, a: [1, 'x', null, true] })).toBe(
      'b0895d3b959a791b'
    );
    expect(securityReadHash('')).toMatch(HEX);
    expect(securityReadHash(null)).toMatch(HEX);
  });

  it('does not depend on the order of the members, at any depth', () => {
    expect(securityReadHash({ a: { c: 1, b: 2 }, d: 3 })).toBe(
      securityReadHash({ d: 3, a: { b: 2, c: 1 } })
    );
  });

  it('depends on the order of a list, unless the lists are asked for as sets of scalar values', () => {
    expect(securityReadHash(['a', 'b'])).not.toBe(securityReadHash(['b', 'a']));
    expect(securityReadHash(['a', 'b'], { unordered: true })).toBe(
      securityReadHash(['b', 'a'], { unordered: true })
    );
    // a list of objects keeps its order: which one is first can matter
    expect(
      securityReadHash([{ a: 1 }, { a: 2 }], { unordered: true })
    ).not.toBe(securityReadHash([{ a: 2 }, { a: 1 }], { unordered: true }));
  });

  it('tells apart values that are alike as text', () => {
    const values = [1, '1', true, 'true', null, 'null', [], {}, '', [null]];
    expect(new Set(values.map((value) => securityReadHash(value))).size).toBe(
      values.length
    );
  });

  it('leaves out the members that it is told to, of the value itself only', () => {
    const without = ['_rev', '_type'];
    expect(
      securityReadHash(
        { _id: 'n', _rev: '1', _type: { _id: 't' } },
        { without }
      )
    ).toBe(securityReadHash({ _id: 'n' }, { without }));
    expect(securityReadHash({ a: { _rev: '1' } }, { without })).not.toBe(
      securityReadHash({ a: { _rev: '2' } }, { without })
    );
  });

  it('takes no secret into the digest of configuration, and takes it into any other', () => {
    const one = { password: 'planted-one', inner: [{ apiSecret: 'a' }] };
    const two = { password: 'planted-two', inner: [{ apiSecret: 'b' }] };
    expect(securityReadHash(one, { configuration: true })).toBe(
      securityReadHash(two, { configuration: true })
    );
    expect(securityReadHash(one)).not.toBe(securityReadHash(two));
    // an empty text, null and a switch hold nothing secret
    const held = [{ secret: '' }, { secret: null }, { secret: false }, {}].map(
      (value) => securityReadHash(value, { configuration: true })
    );
    expect(new Set(held).size).toBe(held.length);
  });

  it('takes a member that is named `__proto__` for a member like any other', () => {
    const one = JSON.parse('{"__proto__":{"a":1}}');
    const two = JSON.parse('{"__proto__":{"a":2}}');
    expect(securityReadHash(one)).not.toBe(securityReadHash(two));
    expect(securityReadHash(one)).not.toBe(securityReadHash({}));
  });

  it('gives no digest for what it cannot read as data, and never calls a getter', () => {
    let called = 0;
    const getter = Object.defineProperty({}, 'a', {
      enumerable: true,
      get: () => ++called,
    });
    const listGetter = Object.defineProperty([0], 0, {
      enumerable: true,
      get: () => ++called,
    });
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const cycle: Record<string, unknown> = {};
    cycle.again = cycle;
    let deep: unknown = 1;
    for (let level = 0; level < 100; level++) deep = [deep];
    for (const value of [
      getter,
      { inside: getter },
      listGetter,
      new Proxy({}, {}),
      revoked.proxy,
      cycle,
      deep,
      undefined,
      () => 1,
      Symbol('a'),
      BigInt(1),
      new Array(2_000_000),
    ])
      expect(securityReadHash(value)).toBeUndefined();
    expect(called).toBe(0);
  });

  it('reads a member that holds nothing as JSON reads it', () => {
    expect(securityReadHash({ a: undefined, b: () => 1 })).toBe(
      securityReadHash({})
    );
    expect(securityReadHash([undefined])).toBe(securityReadHash([null]));
    // a hole of a list reads as null, as JSON writes it
    expect(securityReadHash(new Array(1))).toBe(securityReadHash([null]));
  });
});

describe('a map of digests', () => {
  it('holds the digests in the order of their keys and leaves out what has none', () => {
    const read = securityReadMap([
      ['b', '2'],
      ['a', '1'],
      ['c', undefined],
    ]);
    expect(Object.entries(read)).toEqual([
      ['a', '1'],
      ['b', '2'],
    ]);
  });

  it('keeps as many keys as the limit, and is one digest of all of them above it', () => {
    const entries = (count: number, last = 'x') =>
      Array.from({ length: count }, (_, index): [string, string] => [
        `node:${index}`,
        index === count - 1 ? last : 'x',
      ]);
    expect(
      Object.keys(securityReadMap(entries(SECURITY_READ_MAX_KEYS)))
    ).toHaveLength(SECURITY_READ_MAX_KEYS);
    const combined = securityReadMap(entries(SECURITY_READ_MAX_KEYS + 1));
    expect(Object.keys(combined)).toEqual([SECURITY_READ_COMBINED_KEY]);
    expect(combined[SECURITY_READ_COMBINED_KEY]).toMatch(HEX);
    expect(
      securityReadMap(entries(SECURITY_READ_MAX_KEYS + 1, 'y'))
    ).not.toEqual(combined);
    expect(
      securityReadMap(entries(SECURITY_READ_MAX_KEYS + 1).reverse())
    ).toEqual(combined);
  });

  it('takes a key for a name, also one that ends like a secret', () => {
    const map = (digest: string) =>
      securityReadMap(
        Array.from(
          { length: SECURITY_READ_MAX_KEYS + 1 },
          (_, index): [string, string] => [
            index === 0 ? 'node:login-password' : `node:${index}`,
            index === 0 ? digest : 'x',
          ]
        )
      );
    expect(map('a')).not.toEqual(map('b'));
  });
});

describe('the digest of a wire', () => {
  it('tells apart the node, the outcome and the node it leads to, and an outcome that is not told apart', () => {
    const wires = [
      securityWireHash('a', 'true', 'b'),
      securityWireHash('a', 'false', 'b'),
      securityWireHash('a', 'true', 'c'),
      securityWireHash('c', 'true', 'b'),
      securityWireHash('a', '', 'b'),
      securityWireHash('a', null, 'b'),
    ];
    expect(new Set(wires).size).toBe(wires.length);
    for (const wire of wires) expect(wire).toMatch(HEX);
  });
});
