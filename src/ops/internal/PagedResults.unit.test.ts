import { FrodoError } from '../FrodoError';
import { assertCookieMovedOn } from './PagedResults';

/**
 * assertCookieMovedOn: a read that follows the paged results cookie stops when the answer carries the cookie that its request
 * carried, with an error that says what happened and never holds the cookie.
 */
describe('assertCookieMovedOn', () => {
  test('the first request has no cookie: nothing to compare', () => {
    expect(() =>
      assertCookieMovedOn({ sent: undefined, received: 'c1' })
    ).not.toThrow();
    expect(() =>
      assertCookieMovedOn({ sent: null, received: null })
    ).not.toThrow();
  });

  test('the answer carries another cookie, or none: the read goes on or ends', () => {
    expect(() =>
      assertCookieMovedOn({ sent: 'c1', received: 'c2' })
    ).not.toThrow();
    expect(() =>
      assertCookieMovedOn({ sent: 'c1', received: null })
    ).not.toThrow();
  });

  test('the answer carries the cookie of the request: a FrodoError that does not hold the cookie', () => {
    let error: unknown;
    try {
      assertCookieMovedOn({ sent: 'secret-cookie', received: 'secret-cookie' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toContain(
      'same paged results cookie'
    );
    expect((error as FrodoError).getCombinedMessage()).not.toContain(
      'secret-cookie'
    );
  });
});
