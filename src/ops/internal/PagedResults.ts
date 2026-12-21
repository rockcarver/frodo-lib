import { FrodoError } from '../FrodoError';

/**
 * A read that follows the paged results cookie ends with an error when the answer carries the cookie that its
 * request carried: the server does not move on, and the next request would be the same one, without end.
 * The message says what happened and never holds the cookie.
 */
export function assertCookieMovedOn({
  sent,
  received,
}: {
  sent?: string;
  received?: string;
}) {
  if (sent && received === sent) {
    throw new FrodoError(
      'The answer carries the same paged results cookie as the request, so the next page cannot be read'
    );
  }
}

/**
 * The most pages that `readEveryId` follows. A server that keeps answering a new cookie fails the read instead of holding
 * it for ever. With the page size of a managed object query (1,000) it is one million ids.
 */
export const MAX_PAGES_OF_AN_ID_READ = 1000;

/** What `readEveryId` says when the answer is not a page that it can read: a fixed sentence, never what the answer holds. */
const NOT_A_PAGE = 'The answer is not a page of objects';
const NO_OWN_ID = 'An object of the answer has no id of its own';
const BAD_COOKIE = 'The answer carries a paged results cookie that is not text';

/** The value of an own data member of an object, or `undefined`: an inherited member, a getter and a missing member are none. */
function ownValue(holder: object, name: string | number): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

/**
 * The ids and the cookie of one answer, or the sentence that says why the answer cannot be read. Everything is read as an own
 * data member of what the answer holds, so that a member that a prototype supplies, a getter, a hole in a list and a revoked
 * `Proxy` (which throws on every read) cannot give an id: such an answer is not a page, and nothing that it holds is thrown or
 * kept, because it can hold anything.
 */
function idsOfAnswer(
  page: unknown
): { ids: string[]; cookie?: string } | { refusal: string } {
  try {
    if (typeof page !== 'object' || page === null)
      return { refusal: NOT_A_PAGE };
    const list = ownValue(page, 'result');
    if (!Array.isArray(list)) return { refusal: NOT_A_PAGE };
    // a cookie that a prototype supplies is none (the server sent none), but a getter is a cookie that cannot be read
    const held = Object.getOwnPropertyDescriptor(page, 'pagedResultsCookie');
    if (held && !('value' in held)) return { refusal: BAD_COOKIE };
    const cookie: unknown = held?.value;
    if (cookie !== undefined && cookie !== null && typeof cookie !== 'string')
      return { refusal: BAD_COOKIE };
    const ids: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const object = ownValue(list, i);
      if (typeof object !== 'object' || object === null)
        return { refusal: NO_OWN_ID };
      const id = ownValue(object, '_id');
      if (typeof id !== 'string' || id === '') return { refusal: NO_OWN_ID };
      ids.push(id);
    }
    return {
      ids,
      cookie: typeof cookie === 'string' && cookie ? cookie : undefined,
    };
  } catch {
    return { refusal: NOT_A_PAGE };
  }
}

/**
 * Read the id of every object that a paged query matches, and only then return them: the caller changes the objects after
 * the last page was read, never between two pages. A server whose paged results cookie is a position in the list (not a key)
 * moves the next page forward by as many objects as were deleted, and a caller that deletes a page before it asks for the
 * next one leaves objects behind without a word. This function does not depend on what the cookie is.
 *
 * The read fails, and the caller has no id at all, when a page request fails (the error of the request is thrown as it
 * is), when an answer is not a page, holds an object that has no id of its own or a cookie that is not text, when an answer
 * carries a cookie that an earlier request carried, and when the list has more than `maxPages` pages. An id that an earlier
 * page listed is kept once. The ids are not checked beyond being text that is not empty: what an id may hold is decided by
 * the request that uses it.
 * @param {object} params structured and named parameters
 * @param {(pageCookie?: string) => Promise<unknown>} params.readPage reads one page; it gets the cookie of the page before, or none for the first
 * @param {number} params.maxPages the most pages that are followed
 * @returns {Promise<string[]>} the ids, in the order of the pages, each once
 */
export async function readEveryId({
  readPage: requestPage,
  maxPages = MAX_PAGES_OF_AN_ID_READ,
}: {
  readPage: (pageCookie?: string) => Promise<unknown>;
  maxPages?: number;
}): Promise<string[]> {
  const ids = new Set<string>();
  const cookies = new Set<string>();
  let sent: string | undefined;
  let pages = 0;
  do {
    if (pages >= maxPages)
      throw new FrodoError(
        `The list has more than ${maxPages} pages, so every id cannot be read`
      );
    const answer = idsOfAnswer(await requestPage(sent));
    pages++;
    if ('refusal' in answer) throw new FrodoError(answer.refusal);
    for (const id of answer.ids) ids.add(id);
    assertCookieMovedOn({ sent, received: answer.cookie });
    if (answer.cookie) {
      if (cookies.has(answer.cookie))
        throw new FrodoError(
          'The answer carries a paged results cookie that an earlier answer carried, so the next page cannot be read'
        );
      cookies.add(answer.cookie);
    }
    sent = answer.cookie;
  } while (sent);
  return [...ids];
}
