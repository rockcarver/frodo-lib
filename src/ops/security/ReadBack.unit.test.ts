/**
 * Run tests
 *
 *        npm run test:only ReadBack.unit
 *
 * The read-back that follows a write: where the object that was read differs
 * from the object that was expected. Pure: no request, no tenant.
 */
import {
  SECURITY_READBACK_MAX_DEPTH,
  SECURITY_READBACK_MAX_PATHS,
  SECURITY_STORED_OBJECT_REVISION,
  securityReadBackDifferences,
  securityStoredObjectDifferences,
} from './ReadBack';

const none = { paths: [], total: 0 };
const only = (...paths: string[]) => ({ paths, total: paths.length });

/** The authentication settings of a realm, with a secret reference that must come back as it went. */
const settings = () => ({
  trees: { authenticationTreeCookieHttpOnly: true, other: 'kept' },
  security: {
    sharedSecret: { $string: '&{am.authentication.shared.secret}' },
    keyAlias: 'alias-one',
  },
  accountlockout: { loginFailureCount: 5, lockoutDuration: [1, 2, 3] },
});

describe('an object that was read back as expected', () => {
  it('has no difference', () => {
    expect(securityReadBackDifferences(settings(), settings())).toEqual(none);
  });

  it('has none for scalars, lists and the empty object', () => {
    expect(securityReadBackDifferences(true, true)).toEqual(none);
    expect(securityReadBackDifferences(null, null)).toEqual(none);
    expect(securityReadBackDifferences('a', 'a')).toEqual(none);
    expect(securityReadBackDifferences([], [])).toEqual(none);
    expect(securityReadBackDifferences({}, {})).toEqual(none);
    expect(securityReadBackDifferences(Number.NaN, Number.NaN)).toEqual(none);
  });

  it('does not depend on the order of the members of an object', () => {
    const reordered = {
      accountlockout: { lockoutDuration: [1, 2, 3], loginFailureCount: 5 },
      security: {
        keyAlias: 'alias-one',
        sharedSecret: { $string: '&{am.authentication.shared.secret}' },
      },
      trees: { other: 'kept', authenticationTreeCookieHttpOnly: true },
    };
    expect(securityReadBackDifferences(settings(), reordered)).toEqual(none);
  });

  it('counts a member that is undefined as no member, as JSON does', () => {
    expect(
      securityReadBackDifferences({ a: 1, b: undefined }, { a: 1 })
    ).toEqual(none);
    expect(
      securityReadBackDifferences({ a: 1 }, { a: 1, b: undefined })
    ).toEqual(none);
  });

  it('changes neither value', () => {
    const expected = settings();
    const actual = settings();
    actual.trees.other = 'changed';
    securityReadBackDifferences(expected, actual);
    expect(expected).toEqual(settings());
    expect(actual.trees.other).toBe('changed');
  });
});

describe('an object that was read back with a difference', () => {
  it('lists the written path when the write was ignored', () => {
    const actual = settings();
    actual.trees.authenticationTreeCookieHttpOnly = false;
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only('trees.authenticationTreeCookieHttpOnly')
    );
  });

  it('lists a path that was not written and changed', () => {
    const actual = settings();
    actual.accountlockout.loginFailureCount = 6;
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only('accountlockout.loginFailureCount')
    );
  });

  it('lists a member that the platform added', () => {
    const actual = { ...settings(), added: { nested: 1 } };
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only('added')
    );
  });

  it('lists a member that the platform dropped, a secret reference included', () => {
    const actual = settings() as Record<string, any>;
    delete actual.security.sharedSecret;
    delete actual.trees;
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only('security.sharedSecret', 'trees')
    );
  });

  it('lists a secret reference that came back as another value, once', () => {
    const actual = settings();
    actual.security.sharedSecret = { $string: 'x' } as never;
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only('security.sharedSecret.$string')
    );
  });

  it('lists every path that differs, in a fixed order, with the total', () => {
    const actual = settings() as Record<string, any>;
    actual.trees.other = 'changed';
    actual.security.keyAlias = 'alias-two';
    actual.accountlockout.loginFailureCount = 6;
    actual.zzz = 1;
    actual.aaa = 2;
    expect(securityReadBackDifferences(settings(), actual)).toEqual(
      only(
        'aaa',
        'accountlockout.loginFailureCount',
        'security.keyAlias',
        'trees.other',
        'zzz'
      )
    );
  });

  it('lists a value of another type, for each pair of types', () => {
    const cases: [string, unknown, unknown][] = [
      ['a text for a number', 5, '5'],
      ['a number for a boolean', true, 1],
      ['null for an object', { a: 1 }, null],
      ['an object for null', null, { a: 1 }],
      ['a list for an object', { a: 1 }, [1]],
      ['an object for a list', [1], { a: 1 }],
      ['a text for a list', ['a'], 'a'],
      ['null for a text', 'a', null],
    ];
    for (const [, expected, actual] of cases)
      expect(
        securityReadBackDifferences({ field: expected }, { field: actual })
      ).toEqual(only('field'));
  });

  it('lists the whole object as `.` when the values are not alike at the root', () => {
    expect(securityReadBackDifferences({ a: 1 }, null)).toEqual(only('.'));
    expect(securityReadBackDifferences('a', 'b')).toEqual(only('.'));
    expect(securityReadBackDifferences(undefined, {})).toEqual(only('.'));
  });

  describe('a member named like a member of every object', () => {
    const plain = { a: 1 };
    const withProto = () => JSON.parse('{"a":1,"__proto__":{}}');

    it('lists a member named __proto__ that one side has and the other has not, even when it is empty', () => {
      expect(securityReadBackDifferences(plain, withProto())).toEqual(
        only('__proto__')
      );
      expect(securityReadBackDifferences(withProto(), plain)).toEqual(
        only('__proto__')
      );
    });

    it('lists a nested member named __proto__ with the path to it', () => {
      expect(
        securityReadBackDifferences(
          { outer: { a: 1 } },
          JSON.parse('{"outer":{"a":1,"__proto__":{}}}')
        )
      ).toEqual(only('outer.__proto__'));
    });

    it('has no difference when both sides have the member with the same value, and lists a value that differs', () => {
      expect(securityReadBackDifferences(withProto(), withProto())).toEqual(
        none
      );
      expect(
        securityReadBackDifferences(
          withProto(),
          JSON.parse('{"a":1,"__proto__":{"x":1}}')
        )
      ).toEqual(only('__proto__.x'));
    });

    it.each(['constructor', 'toString', 'hasOwnProperty', 'valueOf'])(
      'lists a member named %s that only one side has',
      (name) => {
        expect(
          securityReadBackDifferences(plain, { a: 1, [name]: 'x' })
        ).toEqual(only(name));
        expect(
          securityReadBackDifferences({ a: 1, [name]: 'x' }, plain)
        ).toEqual(only(name));
      }
    );
  });

  it('treats null as a value and undefined as none', () => {
    expect(securityReadBackDifferences({ a: null }, {})).toEqual(only('a'));
    expect(securityReadBackDifferences({ a: null }, { a: undefined })).toEqual(
      only('a')
    );
  });

  it('compares a list by item, so its order and length count', () => {
    expect(
      securityReadBackDifferences({ l: [1, 2, 3] }, { l: [1, 3, 2] })
    ).toEqual(only('l[1]', 'l[2]'));
    expect(
      securityReadBackDifferences({ l: [1, 2, 3] }, { l: [1, 2] })
    ).toEqual(only('l[2]'));
    expect(securityReadBackDifferences({ l: [1] }, { l: [1, 2, 3] })).toEqual(
      only('l[1]', 'l[2]')
    );
    expect(
      securityReadBackDifferences(
        { l: [{ a: 1 }, { a: 2 }] },
        { l: [{ a: 1 }, { a: 3 }] }
      )
    ).toEqual(only('l[1].a'));
    expect(securityReadBackDifferences([1, 2], [1, 3])).toEqual(only('[1]'));
  });

  it('writes the path of a nested name with dots and of a list item with brackets', () => {
    expect(
      securityReadBackDifferences(
        { a: { b: [{ c: 1 }] } },
        { a: { b: [{ c: 2 }] } }
      )
    ).toEqual(only('a.b[0].c'));
  });

  it('never holds a value, only paths', () => {
    const secret = 'placeholder-secret-value-0009';
    const actual = {
      ...settings(),
      security: { sharedSecret: secret, keyAlias: `${secret}-alias` },
    };
    const answer = securityReadBackDifferences(settings(), actual);
    expect(answer.total).toBeGreaterThan(0);
    expect(JSON.stringify(answer)).not.toContain('placeholder');
    expect(JSON.stringify(answer)).not.toContain('alias-one');
  });

  it('cuts and masks a name the way a report cuts a text', () => {
    const name = `https://user:placeholder-password-0010@a/${'x'.repeat(5000)}`;
    const answer = securityReadBackDifferences({}, { [name]: 1 });
    expect(answer.total).toBe(1);
    expect(answer.paths[0]).not.toContain('placeholder-password');
    expect(answer.paths[0].length).toBeLessThan(4200);
  });

  it('lists at most the limit of paths and still counts every difference', () => {
    const actual: Record<string, number> = {};
    const expected: Record<string, number> = {};
    for (let index = 0; index < SECURITY_READBACK_MAX_PATHS + 50; index++) {
      expected[`k${String(index).padStart(4, '0')}`] = 1;
      actual[`k${String(index).padStart(4, '0')}`] = 2;
    }
    const answer = securityReadBackDifferences(expected, actual);
    expect(answer.total).toBe(SECURITY_READBACK_MAX_PATHS + 50);
    expect(answer.paths).toHaveLength(SECURITY_READBACK_MAX_PATHS);
    expect(answer.paths[0]).toBe('k0000');
    expect(answer.paths.at(-1)).toBe(
      `k${String(SECURITY_READBACK_MAX_PATHS - 1).padStart(4, '0')}`
    );
  });

  describe('a nesting that is deeper than the walk', () => {
    const nested = (levels: number, leaf: unknown): unknown => {
      let value: unknown = leaf;
      for (let level = 0; level < levels; level++) value = { n: value };
      return value;
    };
    const levels = SECURITY_READBACK_MAX_DEPTH + 10;

    it('is the same when the data is the same', () => {
      expect(
        securityReadBackDifferences(nested(levels, 1), nested(levels, 1))
      ).toEqual(none);
    });

    it('differs, at the path where the walk stopped, when the data differs', () => {
      const answer = securityReadBackDifferences(
        nested(levels, 1),
        nested(levels, 2)
      );
      expect(answer.total).toBe(1);
      expect(answer.paths[0].startsWith('n.n.n')).toBe(true);
      expect(answer.paths[0].split('.')).toHaveLength(
        SECURITY_READBACK_MAX_DEPTH + 1
      );
    });

    it('gives the same answer for data nested 20000 levels deep on every version of Node: the same, or one difference at the leaf', () => {
      expect(
        securityReadBackDifferences(nested(20000, 1), nested(20000, 1))
      ).toEqual(none);
      const other = securityReadBackDifferences(
        nested(20000, 1),
        nested(20000, 2)
      );
      expect(other.total).toBe(1);
      expect(other.paths[0].split('.')).toHaveLength(
        SECURITY_READBACK_MAX_DEPTH + 1
      );
    });

    it('fails closed for data with more levels than any answer has: one difference, the same on every version of Node', () => {
      for (const right of [1, 2]) {
        const answer = securityReadBackDifferences(
          nested(200000, 1),
          nested(200000, right)
        );
        expect(answer.total).toBe(1);
        expect(answer.paths[0].split('.')).toHaveLength(
          SECURITY_READBACK_MAX_DEPTH + 1
        );
      }
    });

    it('counts a member that is undefined as no member below the walk, as above it', () => {
      expect(
        securityReadBackDifferences(
          nested(levels, { a: 1, b: undefined }),
          nested(levels, { a: 1 })
        )
      ).toEqual(none);
      expect(
        securityReadBackDifferences(
          nested(levels, { a: 1, b: 2 }),
          nested(levels, { a: 1 })
        ).total
      ).toBe(1);
    });

    it('tells a list of another length, a member of another name and another type below the walk', () => {
      for (const [left, right] of [
        [[1, 2], [1]],
        [[1, undefined], [1]],
        [[1], [1, undefined]],
        [{ a: 1 }, { b: 1 }],
        [{ a: 1 }, { a: 1, b: 2 }],
        [{ a: [] }, { a: {} }],
        [{ a: {} }, { a: [] }],
        [{ a: [] }, { a: { length: 0 } }],
        [{ a: { length: 0 } }, { a: [] }],
        [{ a: null }, { a: 0 }],
      ])
        expect(
          securityReadBackDifferences(
            nested(levels, left),
            nested(levels, right)
          ).total
        ).toBe(1);
    });

    it('differs, and does not throw, when the data has a cycle', () => {
      const left: Record<string, unknown> = {};
      left.n = left;
      const right: Record<string, unknown> = {};
      right.n = right;
      expect(securityReadBackDifferences(left, right).total).toBe(1);
    });
  });
});

describe('a stored object, whose top-level revision is not compared', () => {
  const stored = () => ({ _rev: '1', ...settings() });

  it('names the revision member, once, and leaves out nothing else', () => {
    expect(SECURITY_STORED_OBJECT_REVISION).toBe('_rev');
  });

  it('has no difference when only the revision of the object changed, in either direction', () => {
    const bumped = { ...stored(), _rev: '2' };
    expect(securityStoredObjectDifferences(stored(), bumped)).toEqual(none);
    expect(securityStoredObjectDifferences(bumped, stored())).toEqual(none);
  });

  it('has none when only one side has a revision', () => {
    expect(securityStoredObjectDifferences(settings(), stored())).toEqual(none);
    expect(securityStoredObjectDifferences(stored(), settings())).toEqual(none);
  });

  it('still tells every other difference of an object whose revision changed', () => {
    const changed = {
      ...stored(),
      _rev: '2',
      trees: { authenticationTreeCookieHttpOnly: false, other: 'kept' },
    };
    expect(securityStoredObjectDifferences(stored(), changed)).toEqual(
      only('trees.authenticationTreeCookieHttpOnly')
    );
  });

  it('counts a member `_rev` anywhere else as data', () => {
    const deeper = { ...stored(), trees: { ...stored().trees, _rev: 'x' } };
    expect(securityStoredObjectDifferences(stored(), deeper)).toEqual(
      only('trees._rev')
    );
    const inList = { list: [{ _rev: '1' }] };
    expect(
      securityStoredObjectDifferences(inList, { list: [{ _rev: '2' }] })
    ).toEqual(only('list[0]._rev'));
  });

  it('counts a member whose name is a revision of another spelling', () => {
    expect(securityStoredObjectDifferences({ rev: 1 }, { rev: 2 })).toEqual(
      only('rev')
    );
    expect(securityStoredObjectDifferences({ _Rev: 1 }, { _Rev: 2 })).toEqual(
      only('_Rev')
    );
  });

  it('compares what is not an object as the plain comparison does', () => {
    expect(securityStoredObjectDifferences(true, true)).toEqual(none);
    expect(securityStoredObjectDifferences(true, false)).toEqual(only('.'));
    expect(securityStoredObjectDifferences([1], [2])).toEqual(only('[0]'));
    expect(securityStoredObjectDifferences({ a: 1 }, null)).toEqual(only('.'));
  });

  it('keeps a member named `__proto__` as data on both sides', () => {
    const parsed = (text: string) => JSON.parse(text) as unknown;
    expect(
      securityStoredObjectDifferences(
        parsed('{"a":1,"__proto__":{"x":1}}'),
        parsed('{"a":1,"__proto__":{"x":2}}')
      )
    ).toEqual(only('__proto__.x'));
    expect(
      securityStoredObjectDifferences(
        parsed('{"a":1,"__proto__":{"x":1}}'),
        parsed('{"a":1}')
      )
    ).toEqual(only('__proto__'));
  });

  it('does not change the objects that it is given', () => {
    const left = stored();
    const right = { ...stored(), _rev: '2' };
    securityStoredObjectDifferences(left, right);
    expect(left).toEqual(stored());
    expect(right).toEqual({ ...stored(), _rev: '2' });
  });
});
