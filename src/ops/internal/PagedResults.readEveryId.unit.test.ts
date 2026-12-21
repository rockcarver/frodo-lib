import v8 from 'v8';
import vm from 'vm';
import { jest } from '@jest/globals';
import { failedRequest } from '../../test/utils/ErrorWrapping';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { FrodoError } from '../FrodoError';
import {
  deleteEveryId,
  MAX_LISTED_FAILURES,
  MAX_PAGES_OF_AN_ID_READ,
  readEveryId,
} from './PagedResults';

/**
 * readEveryId: the id of every object that a paged query matches is read before the caller changes any object.
 *
 * A caller that deletes the objects of a page before it asks for the next page leaves objects behind when the paged results
 * cookie of the server is a position in the list, because the list moves forward by as many objects as were deleted. The
 * read of every id first does not depend on what the cookie is. These tests pin what the read does with the pages (all of
 * them, in order, each id once, a bound on the pages, a cookie that comes back), with a page that cannot be read (nothing is
 * given back, and the error of the request is thrown as it is) and with an answer that a caller controls beyond its data (a
 * member that only a prototype holds, a getter, a hole in a list, a revoked Proxy): such an answer is not a page, and the
 * error says so in a fixed sentence that holds nothing of the answer.
 */

/** A full collection of the garbage on demand: the flag makes the function `gc` exist in a context that is made after it. */
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc') as () => void;

type Page = { result: unknown[]; pagedResultsCookie?: unknown };

/** A page of objects with the given ids, and the cookie that asks for the next page. */
function page(ids: string[], cookie?: string | null): Page {
  return { result: ids.map((_id) => ({ _id })), pagedResultsCookie: cookie };
}

/** Whether a scripted answer is an error to throw: a revoked Proxy throws when it is asked, and is an answer. */
function isError(answer: unknown): answer is Error {
  try {
    return answer instanceof Error;
  } catch {
    return false;
  }
}

/** A reader that answers request k with script[k - 1], and records the cookie of each request. */
function scripted(script: unknown[]) {
  const cookies: (string | undefined)[] = [];
  const read = jest.fn(async (cookie?: string): Promise<unknown> => {
    cookies.push(cookie);
    const answer = script[cookies.length - 1];
    if (isError(answer)) throw answer;
    return answer;
  });
  return { read, cookies };
}

/** What a call rejects with. */
async function failureOf(call: () => Promise<unknown>): Promise<unknown> {
  return call().then(
    () => {
      throw new Error('the read did not fail');
    },
    (error: unknown) => error
  );
}

describe('readEveryId: the pages', () => {
  test('one page without a cookie is one request, and its ids in order', async () => {
    const { read, cookies } = scripted([page(['a', 'b', 'c'])]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(cookies).toEqual([undefined]);
  });

  test('three pages: every id in the order of the pages, each request carrying the cookie of the page before', async () => {
    const { read, cookies } = scripted([
      page(['a', 'b'], 'c1'),
      page(['c', 'd'], 'c2'),
      page(['e']),
    ]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(cookies).toEqual([undefined, 'c1', 'c2']);
  });

  test('an empty list is one request and no id', async () => {
    const { read } = scripted([page([])]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['null', null],
    ['an empty text', ''],
    ['left out', undefined],
  ])('a cookie that is %s ends the read', async (_, cookie) => {
    const { read } = scripted([page(['a'], cookie as string)]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual(['a']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('a full last page with a cookie, followed by an empty page, is two requests', async () => {
    const { read, cookies } = scripted([page(['a', 'b'], 'c1'), page([])]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual(['a', 'b']);
    expect(cookies).toEqual([undefined, 'c1']);
  });

  test('an id that two pages list is kept once, at its first place', async () => {
    const { read } = scripted([page(['a', 'b'], 'c1'), page(['b', 'c', 'a'])]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  test('an id that leaves the route of a request is an id: what an id may hold is the business of the request that uses it', async () => {
    const { read } = scripted([page(['../x', 'a/b', 'a b'])]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual([
      '../x',
      'a/b',
      'a b',
    ]);
  });
});

describe('readEveryId: the bound on the pages', () => {
  test('a list of exactly the most pages is read', async () => {
    const answers = [page(['a'], 'c1'), page(['b'], 'c2'), page(['c'])];
    const { read } = scripted(answers);

    await expect(readEveryId({ readPage: read, maxPages: 3 })).resolves.toEqual(
      ['a', 'b', 'c']
    );
    expect(read).toHaveBeenCalledTimes(3);
  });

  test('a list of one page more fails before that page is asked for', async () => {
    const answers = [page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], 'c3')];
    const { read } = scripted(answers);

    const error = await failureOf(() =>
      readEveryId({ readPage: read, maxPages: 3 })
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toBe(
      'The list has more than 3 pages, so every id cannot be read'
    );
    expect(read).toHaveBeenCalledTimes(3);
  });

  test('the bound of a call that gives none is MAX_PAGES_OF_AN_ID_READ: a server that answers a new cookie for ever fails the read', async () => {
    let requests = 0;
    const read = jest.fn(async () => {
      requests++;
      // a read without a bound fails this test here, and does not use up the memory of the test process
      if (requests > MAX_PAGES_OF_AN_ID_READ + 5)
        throw new Error('the read does not stop');
      return page([`id-${requests}`], `cookie-${requests}`);
    });

    const error = await failureOf(() => readEveryId({ readPage: read }));

    expect(MAX_PAGES_OF_AN_ID_READ).toBe(1000);
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toBe(
      `The list has more than ${MAX_PAGES_OF_AN_ID_READ} pages, so every id cannot be read`
    );
    expect(read).toHaveBeenCalledTimes(MAX_PAGES_OF_AN_ID_READ);
  });
});

describe('readEveryId: the sentence of the bound', () => {
  test('says how many ids the bound is when the call gives the page size', async () => {
    const { read } = scripted([page(['a'], 'c1'), page(['b'], 'c2')]);

    const error = await failureOf(() =>
      readEveryId({ readPage: read, maxPages: 2, pageSize: 50 })
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toBe(
      'The list has more than 2 pages of 50 ids (100 ids), so every id cannot be read'
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('says the pages only when the call gives no page size', async () => {
    const { read } = scripted([page(['a'], 'c1'), page(['b'], 'c2')]);

    const error = await failureOf(() =>
      readEveryId({ readPage: read, maxPages: 2 })
    );

    expect((error as FrodoError).message).toBe(
      'The list has more than 2 pages, so every id cannot be read'
    );
  });
});

describe('readEveryId: a cookie that comes back', () => {
  test('the answer carries the cookie of its request: the read fails after two requests, with a sentence that holds no cookie', async () => {
    const { read } = scripted([
      page(['a'], 'secret-cookie'),
      page(['b'], 'secret-cookie'),
    ]);

    const error = await failureOf(() => readEveryId({ readPage: read }));

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toContain(
      'same paged results cookie'
    );
    expect((error as FrodoError).getCombinedMessage()).not.toContain(
      'secret-cookie'
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('two cookies that take turns fail the read at the first one that comes back, not never', async () => {
    const { read, cookies } = scripted([
      page(['a'], 'secret-1'),
      page(['b'], 'secret-2'),
      page(['c'], 'secret-1'),
      page(['d'], 'secret-2'),
    ]);

    const error = await failureOf(() => readEveryId({ readPage: read }));

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toBe(
      'The answer carries a paged results cookie that an earlier answer carried, so the next page cannot be read'
    );
    expect((error as FrodoError).getCombinedMessage()).not.toContain('secret-');
    expect(cookies).toEqual([undefined, 'secret-1', 'secret-2']);
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe('readEveryId: a page that cannot be read', () => {
  test('the error of the request is thrown as it is, and nothing after it is asked for', async () => {
    const cause = failedRequest(500);
    const { read, cookies } = scripted([page(['a', 'b'], 'c1'), cause]);

    const error = await failureOf(() => readEveryId({ readPage: read }));

    expect(error).toBe(cause);
    expect(cookies).toEqual([undefined, 'c1']);
  });

  test('a first page that cannot be read is one request', async () => {
    const cause = failedRequest(500);
    const { read } = scripted([cause]);

    expect(await failureOf(() => readEveryId({ readPage: read }))).toBe(cause);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

/** An element of `result` or a page that a caller controls beyond its data. */
const throwing = (): never => {
  throw new Error(CALLER_SECRET);
};

/** Objects whose id is not an own text. */
const withoutOwnId: [string, () => unknown][] = [
  ['an object without an _id', () => ({})],
  [
    'an object whose _id only its prototype holds',
    () => Object.create({ _id: 'inherited' }),
  ],
  [
    'an object whose _id is a getter that throws',
    () => Object.defineProperty({}, '_id', { get: throwing, enumerable: true }),
  ],
  [
    'an object whose _id is a getter that answers text',
    () =>
      Object.defineProperty({}, '_id', {
        get: () => 'from-a-getter',
        enumerable: true,
      }),
  ],
  ['an object whose _id is empty', () => ({ _id: '' })],
  ['an object whose _id is a number', () => ({ _id: 5 })],
  ['an object whose _id is null', () => ({ _id: null })],
  ['an object whose _id is a list', () => ({ _id: [CALLER_SECRET] })],
  ['an object whose _id is an object', () => ({ _id: { _id: CALLER_SECRET } })],
  ['a revoked Proxy', () => revoked({ _id: 'x' })],
  [
    'a Proxy whose getOwnPropertyDescriptor trap throws',
    () => new Proxy({ _id: 'x' }, { getOwnPropertyDescriptor: throwing }),
  ],
  ['null', () => null],
  ['a text', () => CALLER_SECRET],
  ['a number', () => 5],
];

/** A list of three objects whose second place is a hole. */
function withAHole(): unknown[] {
  const list: unknown[] = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
  delete list[1];
  return list;
}

/** Answers that are not a page. */
const notAPage: [string, () => unknown][] = [
  ['null', () => null],
  ['undefined', () => undefined],
  ['a text', () => CALLER_SECRET],
  ['a number', () => 5],
  ['a list', () => [{ _id: 'a' }]],
  ['an object without a result', () => ({ pagedResultsCookie: null })],
  ['a result that is a text', () => ({ result: CALLER_SECRET })],
  ['a result that is null', () => ({ result: null })],
  [
    'a result that is an object',
    () => ({ result: { 0: { _id: 'a' }, length: 1 } }),
  ],
  [
    'a result that only the prototype holds',
    () => Object.create({ result: [{ _id: 'a' }] }),
  ],
  [
    'a result that is a getter that throws',
    () => Object.defineProperty({}, 'result', { get: throwing }),
  ],
  [
    'a result that is a revoked Proxy',
    () => ({ result: revoked([{ _id: 'a' }]) }),
  ],
  [
    'a result that is a Proxy of a list whose length throws',
    () => ({
      result: new Proxy([{ _id: 'a' }], { get: throwing }),
    }),
  ],
  [
    'a result that is a Proxy of a list whose getOwnPropertyDescriptor throws',
    () => ({
      result: new Proxy([{ _id: 'a' }], { getOwnPropertyDescriptor: throwing }),
    }),
  ],
  [
    'a Proxy as the page whose getOwnPropertyDescriptor trap throws',
    () => new Proxy({ result: [] }, { getOwnPropertyDescriptor: throwing }),
  ],
  // a list with a hole holds an object that cannot be read, so it is not read
  ['a list with a hole between two objects', () => ({ result: withAHole() })],
  ['a list that has only holes', () => ({ result: new Array(3) })],
];

/** The sentences that say why an answer cannot be read. */
const FIXED_SENTENCES = [
  'The answer is not a page of objects',
  'An object of the answer has no id of its own',
  'The answer carries a paged results cookie that is not text',
  'The answer says that more results remain and carries no paged results cookie to ask for them',
];

/** The error is one of the fixed sentences, wraps nothing, and holds nothing that the answer held. */
function expectFixedRefusal(error: unknown) {
  expect(error).toBeInstanceOf(FrodoError);
  expect(FIXED_SENTENCES).toContain((error as FrodoError).message);
  expect((error as FrodoError).originalErrors).toEqual([]);
  expect((error as FrodoError).getCombinedMessage()).not.toContain(
    CALLER_SECRET
  );
  expect(JSON.stringify(error)).not.toContain(CALLER_SECRET);
}

describe('readEveryId: a last page that says that more results remain', () => {
  test.each([
    ['5', 5],
    ['1', 1],
    ['a very large number', Number.MAX_SAFE_INTEGER],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])(
    'a page without a cookie that says %s results remain is cut: the read fails and gives no id',
    async (_, remaining) => {
      const { read } = scripted([
        { ...page(['a'], null), remainingPagedResults: remaining },
        page(['must-not-be-asked-for']),
      ]);

      const error = await failureOf(() => readEveryId({ readPage: read }));

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(FIXED_SENTENCES[3]);
      expect((error as FrodoError).originalErrors).toEqual([]);
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    ['0', 0],
    ['-1 (what IDM answers when it does not count)', -1],
    ['NaN', Number.NaN],
    ['text', '5'],
    ['null', null],
    ['an object', { remaining: 5 }],
  ])(
    'a page without a cookie that says %s is the last page',
    async (_, remaining) => {
      const { read } = scripted([
        { ...page(['a'], null), remainingPagedResults: remaining },
      ]);

      await expect(readEveryId({ readPage: read })).resolves.toEqual(['a']);
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test('a page that has a cookie and says that more results remain is not the last page: the read goes on', async () => {
    const { read } = scripted([
      { ...page(['a'], 'c1'), remainingPagedResults: 5 },
      page(['b']),
    ]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual(['a', 'b']);
  });

  test('a getter or a prototype that says that more results remain says nothing: only an own member counts', async () => {
    const withGetter = page(['a'], null);
    Object.defineProperty(withGetter, 'remainingPagedResults', {
      get: () => 5,
    });
    const inherited = Object.assign(
      Object.create({ remainingPagedResults: 5 }),
      page(['b'], null)
    );
    const { read } = scripted([withGetter]);
    const second = scripted([inherited]);

    await expect(readEveryId({ readPage: read })).resolves.toEqual(['a']);
    await expect(readEveryId({ readPage: second.read })).resolves.toEqual([
      'b',
    ]);
  });
});

describe('readEveryId: an answer that a caller controls beyond its data is not a page', () => {
  test.each(notAPage)('%s', async (_, make) => {
    const { read } = scripted([make(), page(['must-not-be-asked-for'])]);

    expectFixedRefusal(await failureOf(() => readEveryId({ readPage: read })));
    // the read stops at the answer that it cannot read
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('a revoked Proxy as the page cannot even be awaited: the read fails, whatever the language throws, and gives no id', async () => {
    const { read } = scripted([
      revoked({ result: [{ _id: 'a' }] }),
      page(['must-not-be-asked-for']),
    ]);

    await expect(readEveryId({ readPage: read })).rejects.toBeDefined();
    expect(read).toHaveBeenCalledTimes(1);
  });

  test.each(withoutOwnId)(
    'an element of the result that is %s has no id of its own, and gives none',
    async (_, make) => {
      const { read } = scripted([
        { result: [{ _id: 'good' }, make()] },
        page(['must-not-be-asked-for']),
      ]);

      expectFixedRefusal(
        await failureOf(() => readEveryId({ readPage: read }))
      );
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    ['a number', 5],
    ['zero', 0],
    ['false', false],
    ['true', true],
    ['a list', ['c1']],
    ['an object', { cookie: 'c1' }],
  ])(
    'a cookie that is %s is not text: the read fails and does not end as if there were no next page',
    async (_, cookie) => {
      const { read } = scripted([
        page(['a'], cookie as never),
        page(['must-not-be-asked-for']),
      ]);

      const error = await failureOf(() => readEveryId({ readPage: read }));

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(FIXED_SENTENCES[2]);
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    ['a getter that throws', { get: throwing }],
    ['a getter that answers text', { get: () => 'c1' }],
  ])(
    'a cookie that is %s cannot be read: the read fails and does not end as if there were no next page',
    async (_, accessor) => {
      const answer = { result: [{ _id: 'a' }] };
      Object.defineProperty(answer, 'pagedResultsCookie', accessor);
      const { read } = scripted([answer, page(['must-not-be-asked-for'])]);

      const error = await failureOf(() => readEveryId({ readPage: read }));

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(FIXED_SENTENCES[2]);
      expect((error as FrodoError).getCombinedMessage()).not.toContain(
        CALLER_SECRET
      );
      expect(read).toHaveBeenCalledTimes(1);
    }
  );

  test('a polluted prototype gives neither a cookie nor an id nor a result: only own members count', async () => {
    const pollute = (name: string, value: unknown) =>
      Object.defineProperty(Object.prototype, name, {
        value,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    const { read, cookies } = scripted([
      { result: [{ _id: 'a' }] },
      page(['must-not-be-asked-for']),
    ]);
    pollute('pagedResultsCookie', 'inherited-cookie');
    try {
      await expect(readEveryId({ readPage: read })).resolves.toEqual(['a']);
    } finally {
      delete (Object.prototype as Record<string, unknown>).pagedResultsCookie;
    }
    expect(cookies).toEqual([undefined]);

    const second = scripted([{ result: [{}] }]);
    pollute('_id', 'inherited-id');
    try {
      expectFixedRefusal(
        await failureOf(() => readEveryId({ readPage: second.read }))
      );
    } finally {
      delete (Object.prototype as Record<string, unknown>)._id;
    }

    const third = scripted([{}]);
    pollute('result', [{ _id: 'inherited-result' }]);
    try {
      expectFixedRefusal(
        await failureOf(() => readEveryId({ readPage: third.read }))
      );
    } finally {
      delete (Object.prototype as Record<string, unknown>).result;
    }
  });
});

/** A delete that fails with an error of its own for each id in `failing`, and records what it was asked. */
function deleter(failing: (id: string) => boolean) {
  const asked: string[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  const deleteOne = jest.fn(async (id: string) => {
    asked.push(id);
    inFlight++;
    mostInFlight = Math.max(mostInFlight, inFlight);
    await Promise.resolve();
    inFlight--;
    if (failing(id)) throw new Error(`failed ${id}`);
  });
  return { deleteOne, asked, mostInFlight: () => mostInFlight };
}

const idsUpTo = (n: number) =>
  Array.from({ length: n }, (_, i) => `id${String(i).padStart(5, '0')}`);

describe('deleteEveryId', () => {
  test('no id is no request and nothing deleted or failed', async () => {
    const { deleteOne } = deleter(() => false);

    await expect(deleteEveryId({ ids: [], deleteOne })).resolves.toEqual({
      deleted: 0,
      failed: 0,
      causes: [],
    });
    expect(deleteOne).not.toHaveBeenCalled();
  });

  test('every id is deleted, one after the other, in the order of the list', async () => {
    const { deleteOne, asked, mostInFlight } = deleter(() => false);
    const ids = idsUpTo(25);

    await expect(deleteEveryId({ ids, deleteOne })).resolves.toEqual({
      deleted: 25,
      failed: 0,
      causes: [],
    });
    expect(asked).toEqual(ids);
    expect(mostInFlight()).toBe(1);
  });

  test('a delete that fails does not stop the others: every id is tried, and the failed ones are counted', async () => {
    const { deleteOne, asked } = deleter(
      (id) => id === 'id00002' || id === 'id00007'
    );
    const ids = idsUpTo(10);

    const result = await deleteEveryId({ ids, deleteOne });

    expect(asked).toEqual(ids);
    expect(result.deleted).toBe(8);
    expect(result.failed).toBe(2);
    expect(result.causes.map((cause) => cause.message)).toEqual([
      'failed id00002',
      'failed id00007',
    ]);
  });

  test('the bound of a call that gives none is MAX_LISTED_FAILURES', () => {
    expect(MAX_LISTED_FAILURES).toBe(100);
  });

  test('exactly as many failures as the bound are all listed, and no error counts the rest', async () => {
    const { deleteOne } = deleter((id) => id < 'id00003');

    const result = await deleteEveryId({
      ids: idsUpTo(10),
      deleteOne,
      maxListed: 3,
    });

    expect(result.deleted).toBe(7);
    expect(result.failed).toBe(3);
    expect(result.causes.map((cause) => cause.message)).toEqual([
      'failed id00000',
      'failed id00001',
      'failed id00002',
    ]);
  });

  test('one failure more than the bound: the first ones are listed, and one last error says how many are not and the totals', async () => {
    const { deleteOne, asked } = deleter((id) => id < 'id00004');
    const ids = idsUpTo(10);

    const result = await deleteEveryId({ ids, deleteOne, maxListed: 3 });

    expect(asked).toEqual(ids);
    expect(result.deleted).toBe(6);
    expect(result.failed).toBe(4);
    expect(result.causes).toHaveLength(4);
    expect(result.causes.slice(0, 3).map((cause) => cause.message)).toEqual([
      'failed id00000',
      'failed id00001',
      'failed id00002',
    ]);
    const last = result.causes[3];
    expect(last).toBeInstanceOf(FrodoError);
    expect(last.message).toBe(
      'Only the first 3 failures are listed. Failed objects not listed: 1. In all: 4 failed, 6 deleted.'
    );
    expect((last as FrodoError).originalErrors).toEqual([]);
  });

  test('every delete fails: the default bound lists 100 and counts the rest', async () => {
    const { deleteOne, asked } = deleter(() => true);
    const ids = idsUpTo(2500);

    const result = await deleteEveryId({ ids, deleteOne });

    expect(asked).toHaveLength(2500);
    expect(result.deleted).toBe(0);
    expect(result.failed).toBe(2500);
    expect(result.causes).toHaveLength(101);
    expect(result.causes[100].message).toBe(
      'Only the first 100 failures are listed. Failed objects not listed: 2400. In all: 2500 failed, 0 deleted.'
    );
  });

  test('a failure that is not listed is let go as soon as it is counted: at the last delete only the listed errors are alive', async () => {
    const made: WeakRef<Error>[] = [];
    let held = -1;
    const ids = idsUpTo(1000);
    const deleteOne = async (id: string) => {
      if (id === ids[ids.length - 1]) {
        // let the jobs end, so that nothing is kept for the current job, then collect what nothing holds
        await new Promise((resolve) => setImmediate(resolve));
        collectGarbage();
        held = made.filter((reference) => reference.deref()).length;
      }
      const error = new Error(`failed ${id}`);
      made.push(new WeakRef(error));
      throw error;
    };

    const result = await deleteEveryId({ ids, deleteOne, maxListed: 20 });

    expect(result.failed).toBe(1000);
    expect(held).toBe(20);
  });
});
