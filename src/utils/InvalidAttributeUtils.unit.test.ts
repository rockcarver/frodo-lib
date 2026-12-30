/**
 * Run tests
 *
 *        npm run test:only InvalidAttributeUtils
 *
 * `readValidAttributesToRepair()` decides whether a repair of a refused write may go on: the server answered 400
 * "Invalid attribute specified." and named the attributes it accepts, and the repair removes every other attribute of
 * the object. Only a non-empty array of strings may start it. An empty list names no attribute, so the repair would write
 * the object with nothing of what the caller sent (frodo-lib#1275).
 *
 * `repairKeepsAMember()` and `repairKeepsAMemberOfASection()` decide the next question, before anything is removed: a
 * list that names attributes, but none that the object has, would still write the object with its `_id` and `_type`
 * only. They are given the object and the list and say whether the repair would leave a member other than the reserved
 * ones.
 *
 * Pure functions: no recordings, no tenant.
 */
import {
  readValidAttributesToRepair,
  repairKeepsAMember,
  repairKeepsAMemberOfASection,
  RESERVED_MEMBERS,
} from './InvalidAttributeUtils';

/** The failed response of a write that the server refused, with the list as it is. */
function answer(validAttributes: unknown): unknown {
  return {
    status: 400,
    data: {
      message: 'Invalid attribute specified.',
      detail: { validAttributes },
    },
  };
}

/** A response whose `detail` is the object you give. */
function answerWithDetail(detail: unknown): unknown {
  return {
    status: 400,
    data: { message: 'Invalid attribute specified.', detail },
  };
}

describe('readValidAttributesToRepair(): a list the repair may rely on', () => {
  test('1: a non-empty list of names is given back, as a copy', () => {
    const list = ['_type', 'script', 'clientName'];
    const read = readValidAttributesToRepair(answer(list));

    expect(read).toEqual(['_type', 'script', 'clientName']);
    expect(read).not.toBe(list);
    // a caller adds the system attributes to its copy: the answer of the server stays as it was
    read?.push('_id');
    expect(list).toEqual(['_type', 'script', 'clientName']);
  });

  test('2: a list of one name, and a name that is an empty text', () => {
    expect(readValidAttributesToRepair(answer(['a']))).toEqual(['a']);
    expect(readValidAttributesToRepair(answer(['']))).toEqual(['']);
  });

  test('3: a very long list is given back whole', () => {
    const names = Array.from({ length: 50000 }, (_, i) => `attribute${i}`);
    const read = readValidAttributesToRepair(answer(names));

    expect(read).toHaveLength(50000);
    expect(read?.[0]).toBe('attribute0');
    expect(read?.[49999]).toBe('attribute49999');
  });

  test('4: the list is read once: a list that changes afterwards does not change the copy', () => {
    const list = ['a', 'b'];
    const read = readValidAttributesToRepair(answer(list));
    list.length = 0;

    expect(read).toEqual(['a', 'b']);
  });
});

describe('readValidAttributesToRepair(): no repair', () => {
  test('5: an empty list', () => {
    expect(readValidAttributesToRepair(answer([]))).toBeUndefined();
  });

  test.each([
    ['text', '_type,script'],
    ['an object', { 0: 'a', length: 1 }],
    ['a number', 1],
    ['null', null],
    ['undefined', undefined],
    ['true', true],
  ])('6: a list that is %s is not a list', (_name, value) => {
    expect(readValidAttributesToRepair(answer(value))).toBeUndefined();
  });

  test.each([
    ['a number', ['a', 5]],
    ['null', ['a', null]],
    ['undefined', ['a', undefined]],
    ['an object', ['a', { name: 'b' }]],
    ['an array', ['a', ['b']]],
    ['a boolean', [true]],
    ['a String object', ['a', new String('b')]],
    ['a symbol', ['a', Symbol('b')]],
  ])('7: a member that is %s is not a name', (_name, list) => {
    expect(readValidAttributesToRepair(answer(list))).toBeUndefined();
  });

  test.each([
    ['a missing response', undefined],
    ['a null response', null],
    ['a response that is text', 'Invalid attribute specified.'],
    ['a response without data', { status: 400 }],
    [
      'data that is text',
      { status: 400, data: 'Invalid attribute specified.' },
    ],
    ['data that is null', { status: 400, data: null }],
    ['data without detail', { status: 400, data: { message: 'x' } }],
    ['a null detail', answerWithDetail(null)],
    ['a detail that is text', answerWithDetail('see the log')],
    ['a detail without the list', answerWithDetail({})],
  ])('8: %s', (_name, response) => {
    expect(readValidAttributesToRepair(response)).toBeUndefined();
  });
});

describe('readValidAttributesToRepair(): input that cannot be relied on', () => {
  test('9: a sparse list (a hole at the start, in the middle, at the end, only holes)', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(readValidAttributesToRepair(answer([, 'a']))).toBeUndefined();
    // eslint-disable-next-line no-sparse-arrays
    expect(readValidAttributesToRepair(answer(['a', , 'b']))).toBeUndefined();
    const endsWithHole = ['a', 'b'];
    endsWithHole.length = 3;
    expect(readValidAttributesToRepair(answer(endsWithHole))).toBeUndefined();
    expect(readValidAttributesToRepair(answer(new Array(1)))).toBeUndefined();
  });

  test('10: a sparse list of a huge length ends at the first hole, it is not walked', () => {
    const huge = new Array(4294967295);
    expect(readValidAttributesToRepair(answer(huge))).toBeUndefined();
  });

  test('11: a list that the answer inherits from its prototype is no list', () => {
    const detail = Object.create({ validAttributes: ['_type', 'script'] });
    expect(
      readValidAttributesToRepair(answerWithDetail(detail))
    ).toBeUndefined();
    const data = Object.create({
      detail: { validAttributes: ['_type', 'script'] },
    });
    expect(readValidAttributesToRepair({ status: 400, data })).toBeUndefined();
    const response = Object.create({
      data: { detail: { validAttributes: ['_type', 'script'] } },
    });
    expect(readValidAttributesToRepair(response)).toBeUndefined();
  });

  test('12: a member of the list that the list inherits is no member', () => {
    const list = ['a'];
    list.length = 2;
    Object.setPrototypeOf(list, Object.assign([], { 1: 'b' }));
    expect(readValidAttributesToRepair(answer(list))).toBeUndefined();
  });

  test('13: a getter is never run, and its list is not used', () => {
    let runs = 0;
    const detail = {};
    Object.defineProperty(detail, 'validAttributes', {
      enumerable: true,
      get() {
        runs++;
        return ['_type', 'script'];
      },
    });
    expect(
      readValidAttributesToRepair(answerWithDetail(detail))
    ).toBeUndefined();

    const throwing = {};
    Object.defineProperty(throwing, 'validAttributes', {
      enumerable: true,
      get() {
        runs++;
        throw new Error('getter of the detail');
      },
    });
    expect(
      readValidAttributesToRepair(answerWithDetail(throwing))
    ).toBeUndefined();

    const list = ['a', 'b'];
    Object.defineProperty(list, 1, {
      get() {
        runs++;
        throw new Error('getter of a member');
      },
    });
    expect(readValidAttributesToRepair(answer(list))).toBeUndefined();
    expect(runs).toBe(0);
  });

  test('14: a revoked proxy at any level, as the response, the data, the detail or the list', () => {
    const revoked = (): any => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    };
    const revokedList = (): any => {
      const { proxy, revoke } = Proxy.revocable([], {});
      revoke();
      return proxy;
    };
    expect(readValidAttributesToRepair(revoked())).toBeUndefined();
    expect(
      readValidAttributesToRepair({ status: 400, data: revoked() })
    ).toBeUndefined();
    expect(
      readValidAttributesToRepair(answerWithDetail(revoked()))
    ).toBeUndefined();
    expect(readValidAttributesToRepair(answer(revokedList()))).toBeUndefined();
  });

  test('15: a proxy whose traps throw', () => {
    const trapped = (target: object): any =>
      new Proxy(target, {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
        get() {
          throw new Error('trap');
        },
        has() {
          throw new Error('trap');
        },
      });
    expect(readValidAttributesToRepair(trapped({}))).toBeUndefined();
    expect(
      readValidAttributesToRepair(answerWithDetail(trapped({})))
    ).toBeUndefined();
    expect(readValidAttributesToRepair(answer(trapped([])))).toBeUndefined();
    expect(readValidAttributesToRepair(answer(trapped(['a'])))).toBeUndefined();
  });

  test('16: a list with extra members of its own is read by its indexes only', () => {
    const list: any = ['a', 'b'];
    list.extra = 'c';
    expect(readValidAttributesToRepair(answer(list))).toEqual(['a', 'b']);
  });
});

/** An object that lacks the member: it only has what its prototype has. */
const PROTOTYPE_ONLY = ['toString', 'hasOwnProperty', 'valueOf', '__proto__'];

/** A proxy that was revoked: every read of it throws a `TypeError`. */
function revoked(target: object = {}): any {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

describe('RESERVED_MEMBERS', () => {
  test('17: the id, the type and the revision are the reserved members', () => {
    expect([...RESERVED_MEMBERS]).toEqual(['_id', '_type', '_rev']);
  });
});

describe('repairKeepsAMember(): a repair that leaves a member other than the reserved ones', () => {
  test('18: one listed member that is not reserved is enough, with the system members or without them', () => {
    expect(repairKeepsAMember({ _id: 'a', clientId: 'c' }, ['clientId'])).toBe(
      true
    );
    expect(
      repairKeepsAMember({ _id: 'a', _type: {}, clientId: 'c', other: 1 }, [
        '_id',
        '_type',
        'clientId',
      ])
    ).toBe(true);
    expect(repairKeepsAMember({ clientId: 'c' }, ['clientId'])).toBe(true);
  });

  test('19: every member listed: the repair changes nothing', () => {
    const object = { _id: 'a', clientId: 'c', secret: 's' };
    expect(repairKeepsAMember(object, ['_id', 'clientId', 'secret'])).toBe(
      true
    );
  });

  test.each([
    ['a list of other names', ['other']],
    ['the id only', ['_id']],
    ['the id and the type', ['_id', '_type']],
    ['the id, the type and the revision', ['_id', '_type', '_rev']],
    ['an empty name', ['']],
    ['a name that only the prototype has', PROTOTYPE_ONLY],
    ['a name with another case', ['CLIENTID']],
    ['a name with a blank', ['clientId ']],
    ['no name at all', []],
  ])('20: %s: nothing but reserved members would be left', (_name, list) => {
    const object = {
      _id: 'a',
      _type: { _id: 't' },
      _rev: '1',
      clientId: 'c',
    };
    expect(repairKeepsAMember(object, [...list])).toBe(false);
  });

  test('21: an object that has only reserved members leaves nothing else, whatever the list says', () => {
    expect(
      repairKeepsAMember({ _id: 'a', _type: {}, _rev: '1' }, [
        '_id',
        '_type',
        '_rev',
        'x',
      ])
    ).toBe(false);
    expect(repairKeepsAMember({}, ['x'])).toBe(false);
    expect(repairKeepsAMember([], ['x'])).toBe(false);
  });

  test('22: a name that the object only inherits is not a member', () => {
    const inherited = Object.create({ clientId: 'c', other: 1 });
    inherited._id = 'a';
    expect(repairKeepsAMember(inherited, ['_id', 'clientId', 'other'])).toBe(
      false
    );
    // the prototype methods of every object
    expect(repairKeepsAMember({ _id: 'a' }, ['toString', 'constructor'])).toBe(
      false
    );
  });

  test('23: __proto__ and constructor are names like any other when the object owns them', () => {
    const owns = JSON.parse(
      '{"_id":"a","__proto__":{"x":1},"constructor":"c","other":2}'
    );
    expect(Object.keys(owns)).toEqual([
      '_id',
      '__proto__',
      'constructor',
      'other',
    ]);
    expect(repairKeepsAMember(owns, ['__proto__'])).toBe(true);
    expect(repairKeepsAMember(owns, ['constructor'])).toBe(true);
    expect(repairKeepsAMember(owns, ['_id', 'x'])).toBe(false);
    // not owned: only the prototype has them
    expect(repairKeepsAMember({ _id: 'a' }, ['__proto__', 'constructor'])).toBe(
      false
    );
  });

  test('24: a member that JSON leaves out is no member: undefined, a function, a symbol', () => {
    expect(
      repairKeepsAMember({ _id: 'a', clientId: undefined }, ['clientId'])
    ).toBe(false);
    expect(
      repairKeepsAMember({ _id: 'a', clientId: () => 'c' }, ['clientId'])
    ).toBe(false);
    expect(
      repairKeepsAMember({ _id: 'a', clientId: Symbol('c') }, ['clientId'])
    ).toBe(false);
    // a value that JSON keeps: null, false, 0, an empty text, an empty object, an empty array
    for (const value of [null, false, 0, '', {}, []]) {
      expect(
        repairKeepsAMember({ _id: 'a', clientId: value }, ['clientId'])
      ).toBe(true);
    }
    // one that JSON leaves out does not hide one that it keeps
    expect(
      repairKeepsAMember({ gone: undefined, kept: 1 }, ['gone', 'kept'])
    ).toBe(true);
  });

  test('25: a member that is not enumerable is not sent, so it is no member', () => {
    const object: any = { _id: 'a' };
    Object.defineProperty(object, 'clientId', {
      value: 'c',
      enumerable: false,
    });
    expect(repairKeepsAMember(object, ['clientId'])).toBe(false);
  });

  test('26: a getter is never run; a listed getter is a member, because what it gives is sent', () => {
    let runs = 0;
    const object: any = { _id: 'a' };
    Object.defineProperty(object, 'unlisted', {
      enumerable: true,
      get() {
        runs++;
        throw new Error('getter of a member');
      },
    });
    expect(repairKeepsAMember(object, ['_id'])).toBe(false);
    expect(repairKeepsAMember(object, ['unlisted'])).toBe(true);
    expect(runs).toBe(0);
  });

  test('27: a very long list is read as a whole, also when only the last name matches', () => {
    const names = Array.from({ length: 50000 }, (_, i) => `attribute${i}`);
    expect(repairKeepsAMember({ _id: 'a', last: 1 }, [...names, 'last'])).toBe(
      true
    );
    expect(repairKeepsAMember({ _id: 'a', last: 1 }, names)).toBe(false);
  });

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['text', 'clientId'],
    ['a number', 1],
    ['true', true],
  ])(
    '28: %s is no object to repair: nothing can be relied on',
    (_name, value) => {
      expect(repairKeepsAMember(value, ['clientId', '_id', '0'])).toBe(false);
    }
  );

  test('29: a revoked proxy, or a proxy whose traps throw, is an object that cannot be relied on', () => {
    expect(repairKeepsAMember(revoked(), ['clientId'])).toBe(false);
    for (const trap of ['ownKeys', 'getOwnPropertyDescriptor'] as const) {
      const trapped = new Proxy(
        { _id: 'a', clientId: 'c' },
        {
          [trap]() {
            throw new Error('trap');
          },
        }
      );
      expect(repairKeepsAMember(trapped, ['clientId'])).toBe(false);
    }
  });

  test('30: a sparse object (an array with holes) counts its own members only', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(repairKeepsAMember([, , 'x'], ['2'])).toBe(true);
    expect(repairKeepsAMember(new Array(4294967295), ['0'])).toBe(false);
  });

  test('31: the list is not changed', () => {
    const list = ['clientId'];
    repairKeepsAMember({ clientId: 'c' }, list);
    expect(list).toEqual(['clientId']);
  });
});

describe('repairKeepsAMemberOfASection(): the same question for an object of sections', () => {
  const client = (): any => ({
    _id: 'client',
    _rev: '1',
    _type: { _id: 'OAuth2Client', name: 'OAuth2 Client', collection: true },
    coreOAuth2ClientConfig: { clientName: ['c'], accessTokenLifetime: 1 },
    advancedOAuth2ClientConfig: { grantTypes: ['x'] },
  });

  test('32: a listed attribute of one section is enough', () => {
    expect(repairKeepsAMemberOfASection(client(), ['grantTypes'])).toBe(true);
    expect(repairKeepsAMemberOfASection(client(), ['clientName'])).toBe(true);
    expect(
      repairKeepsAMemberOfASection(client(), [
        '_id',
        'clientName',
        'accessTokenLifetime',
        'grantTypes',
      ])
    ).toBe(true);
  });

  test.each([
    ['a list of other names', ['other']],
    ['the id only', ['_id']],
    ['the id and the type', ['_id', '_type']],
    ['the name and the collection of the type', ['name', 'collection']],
    ['an empty name', ['']],
    ['names that only the prototype has', PROTOTYPE_ONLY],
    [
      'the names of the sections',
      ['coreOAuth2ClientConfig', 'advancedOAuth2ClientConfig'],
    ],
  ])('33: %s: the sections would be left empty', (_name, list) => {
    expect(repairKeepsAMemberOfASection(client(), [...list])).toBe(false);
  });

  test('34: a member of the object that is not a section is sent as it is, so it is a member', () => {
    for (const value of ['text', 1, true, null, false, '']) {
      expect(
        repairKeepsAMemberOfASection({ ...client(), note: value }, ['other'])
      ).toBe(true);
    }
    // a member that JSON leaves out is none
    expect(
      repairKeepsAMemberOfASection({ ...client(), note: undefined }, ['other'])
    ).toBe(false);
  });

  test('35: a section that is an array is a section: its own members are the indexes', () => {
    expect(
      repairKeepsAMemberOfASection({ _id: 'c', list: ['a'] }, ['other'])
    ).toBe(false);
    expect(repairKeepsAMemberOfASection({ _id: 'c', list: ['a'] }, ['0'])).toBe(
      true
    );
  });

  test('36: an object with a getter is one that cannot be relied on, and the getter is never run', () => {
    let runs = 0;
    const object: any = { _id: 'c' };
    Object.defineProperty(object, 'section', {
      enumerable: true,
      get() {
        runs++;
        throw new Error('getter of a section');
      },
    });
    expect(repairKeepsAMemberOfASection(object, ['other'])).toBe(false);
    expect(repairKeepsAMemberOfASection(object, ['section'])).toBe(false);
    expect(runs).toBe(0);
  });

  test('36b: a getter makes the object one that cannot be relied on, also when a section would keep an attribute', () => {
    let runs = 0;
    // a getter that comes first among the members and one that comes last: the order does not matter
    const withGetter = (first: boolean): any => {
      const object: any = {};
      const define = () =>
        Object.defineProperty(object, 'overrideOAuth2ClientConfig', {
          enumerable: true,
          get() {
            runs++;
            return { clientName: ['o'] };
          },
        });
      if (first) define();
      object._id = 'c';
      object.coreOAuth2ClientConfig = { clientName: ['c'] };
      if (!first) define();
      return object;
    };

    // the same object without the getter keeps the attribute
    expect(
      repairKeepsAMemberOfASection(
        { _id: 'c', coreOAuth2ClientConfig: { clientName: ['c'] } },
        ['clientName']
      )
    ).toBe(true);
    for (const first of [true, false]) {
      expect(
        repairKeepsAMemberOfASection(withGetter(first), ['clientName'])
      ).toBe(false);
    }
    expect(runs).toBe(0);
  });

  test('37: a section that cannot be read (a revoked proxy) makes the object one that cannot be relied on', () => {
    expect(
      repairKeepsAMemberOfASection(
        { _id: 'c', section: revoked(), other: { x: 1 } },
        ['x']
      )
    ).toBe(false);
    expect(repairKeepsAMemberOfASection(revoked(), ['x'])).toBe(false);
    expect(repairKeepsAMemberOfASection(undefined, ['x'])).toBe(false);
  });

  test('38: the reserved members of the object are not read, whatever they hold', () => {
    const object: any = { _id: 'c', coreOAuth2ClientConfig: {} };
    Object.defineProperty(object, '_type', {
      enumerable: true,
      get() {
        throw new Error('getter of the type');
      },
    });
    expect(repairKeepsAMemberOfASection(object, ['_id'])).toBe(false);
    expect(repairKeepsAMemberOfASection({ _type: revoked() }, ['_id'])).toBe(
      false
    );
  });

  test('39: __proto__ and constructor attributes of a section count when the section owns them', () => {
    const owns = {
      _id: 'c',
      section: JSON.parse('{"__proto__":1,"constructor":2}'),
    };
    expect(repairKeepsAMemberOfASection(owns, ['__proto__'])).toBe(true);
    expect(repairKeepsAMemberOfASection(owns, ['constructor'])).toBe(true);
    expect(
      repairKeepsAMemberOfASection({ _id: 'c', section: {} }, [
        '__proto__',
        'constructor',
      ])
    ).toBe(false);
  });
});
