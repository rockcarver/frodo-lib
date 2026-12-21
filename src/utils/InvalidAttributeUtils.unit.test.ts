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
 * Pure function: no recordings, no tenant.
 */
import { readValidAttributesToRepair } from './InvalidAttributeUtils';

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
