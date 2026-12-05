/**
 * The one recogniser of the answer "This operation is not available in PingOne Advanced Identity Cloud." (HTTP 403):
 * what it recognises, what it does not, and how deep it looks.
 *
 * Run with:
 *
 *        npm run test:only src/utils/OperationNotAvailableUtils.unit
 *
 * Unit test: no recording and no tenant is needed. All values are made up.
 */
import { AxiosError } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import { InsufficientScopeError } from '../ops/RequiredScopesOps';
import {
  findFailedRequest,
  isOperationNotAvailable,
  OPERATION_NOT_AVAILABLE_MESSAGE,
} from './OperationNotAvailableUtils';

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/thing';

/** The answer of the server, as the api layer raises it: an AxiosError that carries the response. */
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

/** What a function of the ops layer throws for the refusal: the code on the error, the answer as its cause. */
const coded = (message = 'Error reading things') =>
  new FrodoError(message, refused(), 'OPERATION_NOT_AVAILABLE');

describe('the text of the answer', () => {
  test('1: is the one that the platform writes, with the final dot', () => {
    expect(OPERATION_NOT_AVAILABLE_MESSAGE).toBe(TEXT);
  });
});

describe('isOperationNotAvailable: the first level', () => {
  test('2: a raw 403 with the exact text is the answer', () => {
    expect(isOperationNotAvailable(refused())).toBe(true);
  });

  test('3: a FrodoError that copied the 403 and the text from its immediate cause is the answer', () => {
    const error = new FrodoError('Error reading things', refused());
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(TEXT);
    expect(error.code).toBeUndefined();
    expect(isOperationNotAvailable(error)).toBe(true);
  });

  test('4: a FrodoError with the code is the answer', () => {
    expect(isOperationNotAvailable(coded())).toBe(true);
  });

  test.each([
    [
      'a 403 with another text',
      answer(403, { code: 403, message: 'Forbidden' }),
    ],
    [
      'a 403 with the text but no final dot',
      answer(403, { code: 403, message: TEXT.replace(/\.$/, '') }),
    ],
    [
      'a 403 with the text in another case',
      answer(403, { code: 403, message: TEXT.toUpperCase() }),
    ],
    ['a 403 without a message', answer(403, { code: 403 })],
    ['a 403 without a body', answer(403, null)],
    ['a 400 with the text', answer(400, { code: 400, message: TEXT })],
    ['a 401 with the text', answer(401, { code: 401, message: TEXT })],
    ['a 404 with the text', answer(404, { code: 404, message: TEXT })],
    ['a 500 with the text', answer(500, { code: 500, message: TEXT })],
    ['a 200 with the text', answer(200, { code: 200, message: TEXT })],
    [
      'a 403 whose text is in the reason and not in the message',
      answer(403, { code: 403, reason: TEXT }),
    ],
  ])('5: %s is not the answer', (_name, error) => {
    expect(isOperationNotAvailable(error)).toBe(false);
    // and no FrodoError that copies it is
    expect(isOperationNotAvailable(new FrodoError('wrapped', error))).toBe(
      false
    );
  });

  test('6: a network error is not the answer', () => {
    const error = new AxiosError('connect ECONNRESET', 'ECONNRESET');
    error.config = { url: URL, method: 'get' } as AxiosError['config'];
    expect(isOperationNotAvailable(error)).toBe(false);
    expect(isOperationNotAvailable(new FrodoError('wrapped', error))).toBe(
      false
    );
  });

  test('7: a credential that lacks a scope is not the answer, however it is wrapped', () => {
    const scope = new InsufficientScopeError(
      'the credential lacks a scope',
      null,
      'INSUFFICIENT_SCOPE'
    );
    expect(isOperationNotAvailable(scope)).toBe(false);
    expect(
      isOperationNotAvailable(
        new FrodoError('wrapped', scope, 'INSUFFICIENT_SCOPE')
      )
    ).toBe(false);
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['a text', TEXT],
    ['a number', 403],
    ['a plain Error', new Error(TEXT)],
    ['an empty object', {}],
  ])('8: %s is not the answer', (_name, value) => {
    expect(isOperationNotAvailable(value)).toBe(false);
  });

  test('9: another code of the library is not the answer', () => {
    expect(
      isOperationNotAvailable(
        new FrodoError('x', null, 'CIMD_PROFILES_NOT_AVAILABLE')
      )
    ).toBe(false);
    expect(
      isOperationNotAvailable(new FrodoError('x', null, 'INSUFFICIENT_SCOPE'))
    ).toBe(false);
  });

  test('10: the code of an object that is not a FrodoError does not count', () => {
    expect(
      isOperationNotAvailable(
        Object.assign(new Error('forged'), { code: 'OPERATION_NOT_AVAILABLE' })
      )
    ).toBe(false);
    expect(
      isOperationNotAvailable({
        name: 'AxiosError',
        code: 'OPERATION_NOT_AVAILABLE',
      })
    ).toBe(false);
  });
});

describe('isOperationNotAvailable: the chain', () => {
  test('11: an error that wraps the coded error is the answer, however deep', () => {
    let error: FrodoError = coded();
    for (let depth = 0; depth < 6; depth++) {
      error = new FrodoError(`layer ${depth}`, error);
      expect(error.code).toBeUndefined();
      expect(isOperationNotAvailable(error)).toBe(true);
    }
  });

  test('12: an error that wraps the raw answer more than once is not recognised below the first level (nothing wider than the first level of getResult)', () => {
    const inner = new FrodoError('layer 1', refused());
    expect(inner.httpStatus).toBe(403);
    const outer = new FrodoError('layer 2', inner);
    expect(outer.httpStatus).toBeNull();
    expect(isOperationNotAvailable(inner)).toBe(true);
    expect(isOperationNotAvailable(outer)).toBe(false);
  });

  test('13: an aggregate is the answer only when every error in it has the code', () => {
    expect(
      isOperationNotAvailable(new FrodoError('all', [coded(), coded()]))
    ).toBe(true);
    // one of the failures is another one: it must not be skipped with the others
    expect(
      isOperationNotAvailable(
        new FrodoError('mixed', [coded(), new Error('boom')])
      )
    ).toBe(false);
    expect(
      isOperationNotAvailable(
        new FrodoError('mixed', [new Error('boom'), coded()])
      )
    ).toBe(false);
    expect(
      isOperationNotAvailable(
        new FrodoError('mixed', [coded(), answer(500, { message: TEXT })])
      )
    ).toBe(false);
  });

  test('14: a FrodoError that wraps more than one error is not the answer by the copy of its first cause: a raw answer below the first level does not count, only the code', () => {
    // the FrodoError copies the answer of its first cause only, so for an aggregate the copy says nothing about the others
    const two = new FrodoError('x', [refused(), refused()]);
    expect(two.httpStatus).toBe(403);
    expect(two.httpMessage).toBe(TEXT);
    expect(isOperationNotAvailable(two)).toBe(false);
    // the first cause is the answer, another failure is wrapped with it: it must not be skipped
    const mixed: [string, Error[]][] = [
      ['a 500', [refused(), answer(500, { message: 'Server Error' })]],
      ['a 500 with the text', [refused(), answer(500, { message: TEXT })]],
      ['another 403', [refused(), answer(403, { message: 'Forbidden' })]],
      ['a plain error', [refused(), new Error('boom')]],
      ['the coded answer', [refused(), coded()]],
      ['the code first', [coded(), refused()]],
    ];
    for (const [, causes] of mixed) {
      expect(isOperationNotAvailable(new FrodoError('x', causes))).toBe(false);
    }
    // a raw answer that is not the first cause does not count either
    expect(
      isOperationNotAvailable(
        new FrodoError('x', [new Error('first'), refused()])
      )
    ).toBe(false);
  });

  test('14b: one cause that is the raw answer counts by the copy, as a list of one or as the cause itself', () => {
    expect(isOperationNotAvailable(new FrodoError('x', refused()))).toBe(true);
    expect(isOperationNotAvailable(new FrodoError('x', [refused()]))).toBe(
      true
    );
    expect(
      isOperationNotAvailable(
        new FrodoError('x', [answer(500, { message: TEXT })])
      )
    ).toBe(false);
  });

  test('15: an empty list of causes is not the answer', () => {
    // (the constructor of FrodoError itself cannot be given an empty list, so the shape is built by hand)
    expect(
      isOperationNotAvailable(
        Object.assign(new Error('x'), {
          name: 'FrodoError',
          originalErrors: [],
        })
      )
    ).toBe(false);
  });

  test('16: an error that is its own cause does not loop', () => {
    const error = new FrodoError('x', coded());
    error.originalErrors.push(error);
    expect(isOperationNotAvailable(error)).toBe(false);
  });

  test('16b: an error that two wrappers share is looked at once for each of them: a diamond is recognised', () => {
    const shared = coded();
    const diamond = new FrodoError('top', [
      new FrodoError('left', shared),
      new FrodoError('right', shared),
    ]);
    expect(isOperationNotAvailable(diamond)).toBe(true);
    // the same coded error twice in one list
    expect(isOperationNotAvailable(new FrodoError('x', [shared, shared]))).toBe(
      true
    );
    // the shared cause is a wrapper without the code of its own (it is looked at, not recognised at once)
    const wrapper = new FrodoError('wrapper', coded());
    expect(wrapper.code).toBeUndefined();
    expect(
      isOperationNotAvailable(
        new FrodoError('top', [
          new FrodoError('left', wrapper),
          new FrodoError('right', wrapper),
        ])
      )
    ).toBe(true);
    expect(
      isOperationNotAvailable(new FrodoError('x', [wrapper, wrapper, wrapper]))
    ).toBe(true);
    // a shared cause that is another failure is still another failure
    const boom = new Error('boom');
    expect(
      isOperationNotAvailable(
        new FrodoError('top', [
          new FrodoError('left', boom),
          new FrodoError('right', boom),
        ])
      )
    ).toBe(false);
    // a coded cause and another failure that share a wrapper
    expect(
      isOperationNotAvailable(
        new FrodoError('top', [
          new FrodoError('left', shared),
          new FrodoError('right', [shared, boom]),
        ])
      )
    ).toBe(false);
  });

  test('16c: a loop is not followed, also when the coded error is shared inside it', () => {
    const shared = coded();
    const left = new FrodoError('left', shared);
    const right = new FrodoError('right', [shared, left]);
    left.originalErrors.push(right);
    expect(isOperationNotAvailable(left)).toBe(false);
    expect(isOperationNotAvailable(right)).toBe(false);
  });

  test('17: a plain error that wraps the coded one in originalErrors is not asked: the chain holds FrodoErrors', () => {
    // an error that is not a FrodoError may carry originalErrors (an aggregate of another library); the code is what counts
    const wrapper = Object.assign(new Error('wrapper'), {
      originalErrors: [coded()],
    });
    expect(isOperationNotAvailable(wrapper)).toBe(true);
  });
});

describe('findFailedRequest', () => {
  test('18: names the request of the error, or of the first nested error that has one', () => {
    expect(findFailedRequest(refused())).toBe(`GET ${URL}`);
    expect(findFailedRequest(coded())).toBe(`GET ${URL}`);
    expect(
      findFailedRequest(new FrodoError('x', [new Error('a'), refused()]))
    ).toBe(`GET ${URL}`);
  });

  test('19: answers nothing for an error without a request', () => {
    expect(findFailedRequest(new Error('x'))).toBeUndefined();
    expect(findFailedRequest(null)).toBeUndefined();
    expect(findFailedRequest('x')).toBeUndefined();
  });

  test('20: the method is upper-cased and defaults to GET', () => {
    const error = new AxiosError('x');
    error.config = { url: URL, method: 'post' } as AxiosError['config'];
    expect(findFailedRequest(error)).toBe(`POST ${URL}`);
    error.config = { url: URL } as AxiosError['config'];
    expect(findFailedRequest(error)).toBe(`GET ${URL}`);
  });
});
