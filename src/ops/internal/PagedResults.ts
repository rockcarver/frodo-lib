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
const CUT_PAGE =
  'The answer says that more results remain and carries no paged results cookie to ask for them';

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
    // a last page that says that more results remain is cut, and a caller that believed it would work on a short list
    const remaining = ownValue(page, 'remainingPagedResults');
    if (!cookie && typeof remaining === 'number' && remaining > 0)
      return { refusal: CUT_PAGE };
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
 * carries a cookie that an earlier request carried, when the last page says that more results remain, and when the list has
 * more than `maxPages` pages. An id that an earlier page listed is kept once. The ids are not checked beyond being text that
 * is not empty: what an id may hold is decided by the request that uses it.
 * @param {object} params structured and named parameters
 * @param {(pageCookie?: string) => Promise<unknown>} params.readPage reads one page; it gets the cookie of the page before, or none for the first
 * @param {number} params.maxPages the most pages that are followed
 * @param {number} params.pageSize the number of ids that one request asks for, for the sentence that says what the bound is in ids; it is not sent
 * @returns {Promise<string[]>} the ids, in the order of the pages, each once
 */
export async function readEveryId({
  readPage: requestPage,
  maxPages = MAX_PAGES_OF_AN_ID_READ,
  pageSize,
}: {
  readPage: (pageCookie?: string) => Promise<unknown>;
  maxPages?: number;
  pageSize?: number;
}): Promise<string[]> {
  const ids = new Set<string>();
  const cookies = new Set<string>();
  let sent: string | undefined;
  let pages = 0;
  do {
    if (pages >= maxPages)
      throw new FrodoError(
        `The list has more than ${maxPages} pages${
          pageSize ? ` of ${pageSize} ids (${maxPages * pageSize} ids)` : ''
        }, so every id cannot be read`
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

/** The most failures that `deleteEveryId` keeps. Each one holds the error of a request, which is about 15 KB. */
export const MAX_LISTED_FAILURES = 100;

/**
 * Delete the objects of a list of ids, one after the other, and tell what happened. A delete that fails does not stop the
 * others: every id is tried. The errors of the first `maxListed` failures are kept, in the order of the list; a failure after
 * them is counted and its error is let go at once, so that a tenant that refuses every delete of a long list cannot use up
 * the memory of the process with one error of a request for each object. When more objects failed than are listed, one last
 * error says how many are not listed and the totals of failed and deleted objects, so that the caller still reports what was
 * deleted.
 * @param {object} params structured and named parameters
 * @param {string[]} params.ids the ids of the objects to delete
 * @param {(id: string) => Promise<unknown>} params.deleteOne deletes one object; it rejects when the delete fails
 * @param {number} params.maxListed the most failures that are listed
 * @returns {Promise<{ deleted: number; failed: number; causes: Error[] }>} the number of objects that were deleted and that failed, and the errors of the failures that are listed (and the last error that counts the rest)
 */
export async function deleteEveryId({
  ids,
  deleteOne,
  maxListed = MAX_LISTED_FAILURES,
}: {
  ids: string[];
  deleteOne: (id: string) => Promise<unknown>;
  maxListed?: number;
}): Promise<{ deleted: number; failed: number; causes: Error[] }> {
  let deleted = 0;
  let failed = 0;
  const causes: Error[] = [];
  for (const id of ids) {
    try {
      await deleteOne(id);
      deleted++;
    } catch (error) {
      failed++;
      if (causes.length < maxListed) causes.push(error as Error);
    }
  }
  if (failed > causes.length) {
    causes.push(
      new FrodoError(
        `Only the first ${maxListed} failures are listed. Failed objects not listed: ${failed - causes.length}. In all: ${failed} failed, ${deleted} deleted.`
      )
    );
  }
  return { deleted, failed, causes };
}
