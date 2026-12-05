/**
 * The helpers that the reads and the callers of the answer "This operation is not available in PingOne Advanced
 * Identity Cloud." share: the wrapper that puts the code on the error, the skip, the check of a page and the check
 * of an object.
 *
 * Run with:
 *
 *        npm run test:only src/ops/internal/OperationNotAvailable.unit
 *
 * Unit test: no recording and no tenant is needed. All values are made up.
 */
import { AxiosError } from 'axios';
import State from '../../shared/State';
import { isOperationNotAvailable } from '../../utils/OperationNotAvailableUtils';
import { FrodoError } from '../FrodoError';
import {
  itemsOfPage,
  noteSkipped,
  objectOfAnswer,
  skipWhenNotAvailable,
  wrapFailure,
} from './OperationNotAvailable';

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/thing';

function answer(status: number, data: object | null): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST'
  );
  error.config = { url: URL, method: 'get' } as AxiosError['config'];
  error.response = { status, data } as AxiosError['response'];
  return error;
}

const refused = () => answer(403, { code: 403, message: TEXT });

describe('wrapFailure', () => {
  test('1: the refusal gets the code on the wrapper, and stays the cause', () => {
    const cause = refused();
    const error = wrapFailure('Error reading things', cause);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading things');
    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(error.originalErrors[0]).toBe(cause);
    expect(error.isHttpError).toBe(true);
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(TEXT);
  });

  test.each([
    ['a 403 with another text', answer(403, { message: 'Forbidden' })],
    ['a 500 with the text', answer(500, { message: TEXT })],
    ['a 404', answer(404, { message: 'Not Found' })],
    ['a plain error', new Error('boom')],
  ])('2: %s gets no code', (_name, cause) => {
    const error = wrapFailure('Error reading things', cause);
    expect(error.code).toBeUndefined();
    expect(error.originalErrors[0]).toBe(cause);
  });

  test('3: an error that wraps the refusal gets the code too', () => {
    const inner = wrapFailure('inner', refused());
    const outer = wrapFailure('outer', inner);
    expect(outer.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(outer.originalErrors[0]).toBe(inner);
  });

  test('3b: an error that wraps the error of a read reads like it: the answer of the request is copied (a FrodoError copies it only from the request itself)', () => {
    const cause = answer(403, {
      code: 403,
      reason: 'Forbidden',
      message: TEXT,
      detail: 'the detail',
    });
    const inner = wrapFailure('inner', cause);
    // the plain constructor copies nothing from a FrodoError
    expect(new FrodoError('plain', inner).httpStatus).toBeNull();

    const outer = wrapFailure('outer', inner);

    expect(outer.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(outer.originalErrors[0]).toBe(inner);
    expect(outer.isHttpError).toBe(true);
    expect(outer.httpStatus).toBe(403);
    expect(outer.httpMessage).toBe(TEXT);
    expect(outer.httpDetail).toBe('the detail');
    expect(outer.httpErrorReason).toBe('Forbidden');
    expect(outer.httpCode).toBe(inner.httpCode);
    // once more
    const top = wrapFailure('top', outer);
    expect(top.httpStatus).toBe(403);
    expect(top.httpMessage).toBe(TEXT);
  });

  test('3c: a list of failures copies the answer of its first failure', () => {
    const all = [
      wrapFailure('a', answer(403, { message: TEXT, detail: 'first' })),
      wrapFailure('b', answer(403, { message: TEXT, detail: 'second' })),
    ];
    const error = wrapFailure('all', all);
    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(error.isHttpError).toBe(true);
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(TEXT);
    // the first one, not the last
    expect(error.httpDetail).toBe('first');
  });

  test('3d: nothing is copied when the failure is not the refusal, or when the coded error has no answer of a request', () => {
    // not the refusal: the plain wrapper, as the constructor builds it
    const other = wrapFailure(
      'inner',
      answer(500, { message: 'Server Error' })
    );
    const wrapped = wrapFailure('outer', other);
    expect(wrapped.code).toBeUndefined();
    expect(wrapped.isHttpError).toBe(false);
    expect(wrapped.httpStatus).toBeNull();
    expect(wrapped.httpMessage).toBeNull();
    // the code without a request behind it
    const bare = new FrodoError('bare', null, 'OPERATION_NOT_AVAILABLE');
    const over = wrapFailure('over', bare);
    expect(over.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(over.isHttpError).toBe(false);
    expect(over.httpStatus).toBeNull();
    expect(over.httpMessage).toBeNull();
  });

  test('4: a list of failures gets the code only when every failure is the refusal', () => {
    const all = [wrapFailure('a', refused()), wrapFailure('b', refused())];
    expect(wrapFailure('all', all).code).toBe('OPERATION_NOT_AVAILABLE');
    expect(wrapFailure('all', all).originalErrors).toEqual(all);
    const mixed = [wrapFailure('a', refused()), new Error('boom')];
    expect(wrapFailure('mixed', mixed).code).toBeUndefined();
    expect(wrapFailure('mixed', mixed).originalErrors).toEqual(mixed);
    // the first failure is the raw answer, another is a 500: the wrapper is no answer to skip, by its copy of the first or otherwise
    const rawMixed = [refused(), answer(500, { message: 'Server Error' })];
    const wrapper = wrapFailure('raw mixed', rawMixed);
    expect(wrapper.code).toBeUndefined();
    expect(wrapper.httpStatus).toBe(403);
    expect(isOperationNotAvailable(wrapper)).toBe(false);
  });
});

describe('noteSkipped and skipWhenNotAvailable', () => {
  const lines: string[] = [];
  const state = State({});
  beforeEach(() => {
    lines.length = 0;
    state.setDebugHandler((message) => lines.push(String(message)));
  });
  afterEach(() => state.setDebugHandler(undefined));

  test('5: the line names the caller, what is skipped and the request', () => {
    noteSkipped({
      error: wrapFailure('x', refused()),
      caller: 'SomeOps.someFunction',
      what: 'reading the things',
      state,
    });
    expect(lines).toEqual([
      `SomeOps.someFunction: skipped reading the things, it is not available in PingOne Advanced Identity Cloud [GET ${URL}]`,
    ]);
  });

  test('6: the line has no request when the error carries none', () => {
    noteSkipped({
      error: new FrodoError('x', null, 'OPERATION_NOT_AVAILABLE'),
      caller: 'SomeOps.someFunction',
      what: 'reading the things',
      state,
    });
    expect(lines).toEqual([
      'SomeOps.someFunction: skipped reading the things, it is not available in PingOne Advanced Identity Cloud',
    ]);
  });

  test('7: a skip needs no debug handler', async () => {
    state.setDebugHandler(undefined);
    await expect(
      skipWhenNotAvailable({
        run: async () => {
          throw wrapFailure('x', refused());
        },
        fallback: [] as string[],
        caller: 'SomeOps.someFunction',
        what: 'reading the things',
        state,
      })
    ).resolves.toEqual([]);
  });

  test('8: what the operation answers is returned as it is, and nothing is written', async () => {
    const answered = ['a', 'b'];
    await expect(
      skipWhenNotAvailable({
        run: async () => answered,
        fallback: [] as string[],
        caller: 'SomeOps.someFunction',
        what: 'reading the things',
        state,
      })
    ).resolves.toBe(answered);
    expect(lines).toEqual([]);
  });

  test('9: the refusal answers the fallback and writes one line', async () => {
    const fallback = ['none'];
    await expect(
      skipWhenNotAvailable({
        run: async () => {
          throw wrapFailure('x', refused());
        },
        fallback,
        caller: 'SomeOps.someFunction',
        what: 'reading the things',
        state,
      })
    ).resolves.toBe(fallback);
    expect(lines).toHaveLength(1);
  });

  test.each([
    ['a 403 with another text', answer(403, { message: 'Forbidden' })],
    ['a 500 with the text', answer(500, { message: TEXT })],
    ['a 404 with the text', answer(404, { message: TEXT })],
    ['a plain error', new Error('boom')],
    [
      'an aggregate of the refusal and another failure',
      new FrodoError('mixed', [wrapFailure('a', refused()), new Error('b')]),
    ],
  ])('10: %s is thrown as it is, and nothing is written', async (_n, error) => {
    await expect(
      skipWhenNotAvailable({
        run: async () => {
          throw error;
        },
        fallback: [] as string[],
        caller: 'SomeOps.someFunction',
        what: 'reading the things',
        state,
      })
    ).rejects.toBe(error);
    expect(lines).toEqual([]);
  });
});

function thrown(call: () => unknown): FrodoError {
  try {
    call();
  } catch (error) {
    return error as FrodoError;
  }
  throw new Error('expected a throw');
}

describe('itemsOfPage', () => {
  const page = (extra: object = {}) => ({
    result: [{ _id: 'a' }, { _id: 'b' }],
    resultCount: 2,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
    ...extra,
  });

  test('11: the items of a page, the same objects', () => {
    const answered = page();
    expect(itemsOfPage(answered, 'things')).toBe(answered.result);
  });

  test('12: a list answer without paging fields is a page (the next descendents of a collection)', () => {
    expect(itemsOfPage({ result: [{ _id: 'a' }] }, 'things')).toEqual([
      { _id: 'a' },
    ]);
  });

  test.each([
    ['resultCount 0', { result: [], resultCount: 0 }],
    ['no resultCount', { result: [] }],
    ['a resultCount that says 5', { result: [], resultCount: 5 }],
    [
      'the paging fields of a complete page',
      { result: [], pagedResultsCookie: null, remainingPagedResults: -1 },
    ],
    ['an empty cookie', { result: [], pagedResultsCookie: '' }],
    ['no remaining results', { result: [], remainingPagedResults: 0 }],
  ])('13: an empty page is believed (%s)', (_name, answered) => {
    expect(itemsOfPage(answered, 'things')).toEqual([]);
  });

  test.each([
    ['an empty object', {}],
    ['an empty text', ''],
    ['an html page', '<html><body>Sign in</body></html>'],
    ['a result that is null', { result: null }],
    ['a result that is an object', { result: {} }],
    ['a result that is a text', { result: 'x' }],
    ['a result that is a number', { result: 0 }],
    ['an array as the body', [{ _id: 'a' }]],
    ['results in the plural', { results: [] }],
    ['null', null],
    ['undefined', undefined],
    ['a number', 200],
  ])('14: %s is not a page', (_name, answered) => {
    const error = thrown(() => itemsOfPage(answered, 'saml2 entity providers'));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'The answer is not a page of saml2 entity providers'
    );
    expect(error.code).toBeUndefined();
    expect(error.originalErrors).toEqual([]);
    expect(error.isHttpError).toBe(false);
  });

  test.each([
    ['a paged results cookie', page({ pagedResultsCookie: 'abc' })],
    ['more results remaining', page({ remainingPagedResults: 3 })],
    ['more results remaining, as a text', page({ remainingPagedResults: '3' })],
    [
      'a cookie and more results',
      page({ pagedResultsCookie: 'abc', remainingPagedResults: 3 }),
    ],
    [
      'a cookie on an empty page',
      { result: [], resultCount: 0, pagedResultsCookie: 'abc' },
    ],
  ])('15: a page with %s is cut', (_name, answered) => {
    const error = thrown(() => itemsOfPage(answered, 'things'));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toContain('a page of things that was cut');
    expect(error.code).toBeUndefined();
    expect(error.originalErrors).toEqual([]);
  });

  test('16: the cookie itself is never in the message', () => {
    const error = thrown(() =>
      itemsOfPage(page({ pagedResultsCookie: 'a-secret-cookie' }), 'things')
    );
    expect(error.message).not.toContain('a-secret-cookie');
  });

  test.each([
    ['remaining -1', { remainingPagedResults: -1 }],
    ['remaining 0', { remainingPagedResults: 0 }],
    ['remaining null', { remainingPagedResults: null }],
    ['remaining that is not a number', { remainingPagedResults: 'x' }],
    ['no cookie', { pagedResultsCookie: undefined }],
  ])('17: a page with %s is complete', (_name, extra) => {
    expect(itemsOfPage(page(extra), 'things')).toHaveLength(2);
  });
});

describe('objectOfAnswer', () => {
  test('18: an object is returned as it is', () => {
    const answered = { _id: 'x' };
    expect(objectOfAnswer(answered, 'the thing')).toBe(answered);
    expect(objectOfAnswer({}, 'the thing')).toEqual({});
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty text', ''],
    ['an html page', '<html></html>'],
    ['a list', []],
    ['a number', 1],
    ['true', true],
  ])('19: %s is not an object', (_name, answered) => {
    const error = thrown(() =>
      objectOfAnswer(answered, 'authentication settings')
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'The answer is not an object of authentication settings'
    );
    expect(error.code).toBeUndefined();
    expect(error.originalErrors).toEqual([]);
  });
});
