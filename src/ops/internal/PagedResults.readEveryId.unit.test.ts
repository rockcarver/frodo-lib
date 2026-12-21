import { jest } from '@jest/globals';
import { failedRequest } from '../../test/utils/ErrorWrapping';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { FrodoError } from '../FrodoError';
import { MAX_PAGES_OF_AN_ID_READ, readEveryId } from './PagedResults';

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

/** The three sentences that say why an answer cannot be read. */
const FIXED_SENTENCES = [
  'The answer is not a page of objects',
  'An object of the answer has no id of its own',
  'The answer carries a paged results cookie that is not text',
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
