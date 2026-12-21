import { inspect } from 'util';
import v8 from 'v8';
import vm from 'vm';
import { jest } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import StateImpl from '../shared/State';
import { FrodoError } from './FrodoError';

/**
 * deleteManagedObjects and deleteManagedSystemObjects: a delete-all reads the id of every matching object before it deletes
 * any (lib#1206).
 *
 * The functions used to delete the objects of a page before they asked for the next page. A server whose paged results
 * cookie is a position in the list moves the list forward by as many objects as were deleted, so the next page skipped that
 * many objects and the call returned the number it had deleted, a success that left objects behind. The fix does not depend on
 * what the cookie is, so every test that matters runs against two servers: one whose cookie is a position (the one that
 * skipped) and one whose cookie is a key.
 *
 * Mocked unit test: the HTTP client of BaseApi is replaced by a fake IDM that keeps a list of objects, answers a query with
 * a page and a cookie, and really removes an object that a request deletes. The api layer and the ops layer under test are
 * the real ones, so the requests are the ones that a tenant would get. There are no recordings and no network.
 */

type Call = { method: string; url: string };
type Row = { _id: string; userName: string };

const calls: Call[] = [];

/**
 * A full collection of the garbage on demand, so that a test can count which errors are still held at a moment of the run,
 * whatever the speed of the machine. The flag makes the function `gc` exist in a context that is made after it.
 */
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc') as () => void;

/** One weak reference to each error that the fake made for a failed delete: what a weak reference still reaches is held. */
const failedDeletes: WeakRef<AxiosError>[] = [];
const heldFailedDeletes = () =>
  failedDeletes.filter((reference) => reference.deref() !== undefined).length;

/** The text that a failed request carries in its headers: no error and no message may show it. */
const SAMPLE_TOKEN = 'zz-sample-credential-4711';

/** A failed request the way axios makes it: the request that failed is on the error, with a sample token in its headers. */
function failure(status: number, call: Call): AxiosError {
  const config = {
    url: call.url,
    method: call.method.toLowerCase(),
    headers: new AxiosHeaders({ Authorization: `Bearer ${SAMPLE_TOKEN}` }),
  };
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
    config as never,
    { headers: config.headers },
    {
      status,
      statusText: 'sample status',
      headers: {},
      config: config as never,
      data: { code: status, message: 'sample failure' },
    }
  );
  if (call.method === 'DELETE') failedDeletes.push(new WeakRef(error));
  return error;
}

/**
 * A fake IDM. `cookie` says what its paged results cookie is: `position` is the offset in the list of the objects that
 * match NOW (so the list moves when an object is deleted), `key` is the last id that the page held.
 */
/** The bound of the read is 1000 pages: a read that asks for more has no bound. */
const MOST_QUERIES = 1005;

class FakeIdm {
  objects: Row[] = [];
  cookie: 'position' | 'key' = 'position';
  /** an answer that carries a cookie also when the page is the last one and full */
  cookieOnFullLastPage = false;
  /** a query for which this says so gets HTTP 500; the argument is the number of the query, from 1 */
  failQuery: (n: number) => boolean = () => false;
  /** a delete of an id that this says so gets HTTP 500 */
  failDelete: (id: string) => boolean = () => false;
  /** replaces the answer of a query (a hostile answer, a cookie that does not move); the argument is the number of the query */
  answerQuery?: (n: number, cookieSent: string | null) => unknown;
  /** runs before a delete is answered: a test looks at what the call holds at that moment */
  beforeDelete?: (id: string) => Promise<void>;
  queries = 0;

  matching(filter: string): Row[] {
    const prefix = /^userName sw "(.*)"$/.exec(filter)?.[1];
    const all = [...this.objects].sort((a, b) => (a._id < b._id ? -1 : 1));
    if (filter === 'true') return all;
    if (prefix === undefined) throw new Error('the fake knows no such filter');
    return all.filter((row) => row.userName.startsWith(prefix));
  }

  get(call: Call): unknown {
    const url = new URL(call.url);
    this.queries++;
    // a read that does not stop must fail a test, not use up the memory of the test process and kill it
    if (this.queries > MOST_QUERIES)
      throw new Error('the read asks for more pages than it may');
    if (this.failQuery(this.queries)) throw failure(500, call);
    const sent = url.searchParams.get('_pagedResultsCookie');
    if (this.answerQuery) return this.answerQuery(this.queries, sent);
    const size = Number(url.searchParams.get('_pageSize'));
    const fields = url.searchParams.get('_fields');
    if (fields !== '_id')
      throw new Error('the delete-all reads the ids and nothing else');
    const matching = this.matching(url.searchParams.get('_queryFilter'));
    let start = 0;
    if (sent !== null) {
      const decoded = Buffer.from(sent, 'base64').toString('utf8');
      start =
        this.cookie === 'position'
          ? Number(decoded)
          : matching.findIndex((row) => row._id > decoded);
      if (start < 0) start = matching.length;
    }
    const page = matching.slice(start, start + size);
    const more =
      start + size < matching.length ||
      (this.cookieOnFullLastPage && page.length === size);
    const next = more
      ? Buffer.from(
          this.cookie === 'position'
            ? String(start + size)
            : page[page.length - 1]._id
        ).toString('base64')
      : null;
    return {
      result: page.map((row) => ({ _id: row._id })),
      resultCount: page.length,
      pagedResultsCookie: next,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    };
  }

  async delete(call: Call): Promise<unknown> {
    const id = decodeURIComponent(new URL(call.url).pathname.split('/').pop());
    await this.beforeDelete?.(id);
    if (this.failDelete(id)) throw failure(500, call);
    const at = this.objects.findIndex((row) => row._id === id);
    if (at < 0) throw failure(404, call);
    this.objects.splice(at, 1);
    return { _id: id };
  }
}

let idm = new FakeIdm();

function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      const call = { method, url };
      calls.push(call);
      if (method === 'GET') return { data: idm.get(call) };
      if (method === 'DELETE') return { data: await idm.delete(call) };
      throw new Error(`the fake IDM has no ${method}`);
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

const actualBaseApi = await import('../api/BaseApi');
jest.unstable_mockModule('../api/BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
}));

const ops = await import('./ManagedObjectOps');
const systemOps = await import('./ManagedSystemObjectOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');
state.setRealm('alpha');

const PAGE_SIZE = 1000;

type Subject = {
  name: string;
  type: string;
  call: (filter?: string) => Promise<number>;
  /** the name that the error of one failed delete carries */
  failedDelete: (id: string) => string;
};

const subjects: Subject[] = [
  {
    name: 'deleteManagedObjects',
    type: 'alpha_user',
    call: (filter = 'true') =>
      ops.deleteManagedObjects({ type: 'alpha_user', filter, state }),
    failedDelete: (id) => `Error deleting managed alpha_user object (${id})`,
  },
  {
    name: 'deleteManagedSystemObjects',
    type: 'svcacct',
    call: (filter = 'true') =>
      systemOps.deleteManagedSystemObjects({ type: 'svcacct', filter, state }),
    failedDelete: (id) => `Error deleting managed svcacct object (${id})`,
  },
];

/** n objects with the ids u0000, u0001, ...; the user name starts with `doomed` for the ones that `doomed` says so */
function objectsOf(n: number, doomed: (i: number) => boolean = () => true) {
  return Array.from({ length: n }, (_, i) => ({
    _id: `u${String(i).padStart(5, '0')}`,
    userName: `${doomed(i) ? 'doomed' : 'kept'}-${i}`,
  }));
}

const queriesOf = () => calls.filter((call) => call.method === 'GET');
const deletesOf = () => calls.filter((call) => call.method === 'DELETE');
const cookiesOf = () =>
  queriesOf().map((call) =>
    new URL(call.url).searchParams.get('_pagedResultsCookie')
  );

/** The error that a call rejects with. */
async function failureOf(call: () => Promise<unknown>): Promise<FrodoError> {
  const error = await call().then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(FrodoError);
  return error as FrodoError;
}

/**
 * The bearer token of the request that failed shows nowhere that an error is written: not in its message, in its text, in
 * its JSON, and not in what `inspect` prints. (The causes are the errors of the requests, as they always were: the library
 * writes an error without the headers of its request.)
 */
function expectNoRequestIn(error: FrodoError) {
  for (const shown of [
    error.message,
    error.toString(),
    error.getCombinedMessage(),
    JSON.stringify(error),
    inspect(error, { depth: 10 }),
  ]) {
    expect(shown).not.toContain(SAMPLE_TOKEN);
  }
}

beforeEach(() => {
  calls.length = 0;
  idm = new FakeIdm();
});

describe.each(subjects)('$name', (subject) => {
  describe.each([['position'], ['key']] as const)(
    'against a server whose paged results cookie is a %s',
    (cookie) => {
      beforeEach(() => {
        idm.cookie = cookie;
      });

      test('a delete-all of 2,500 objects deletes all 2,500 (three pages)', async () => {
        idm.objects = objectsOf(2500);

        await expect(subject.call()).resolves.toBe(2500);

        expect(idm.objects).toEqual([]);
        expect(queriesOf()).toHaveLength(3);
        expect(deletesOf()).toHaveLength(2500);
        expect(cookiesOf()[0]).toBeNull();
        expect(cookiesOf()[1]).not.toBeNull();
        expect(cookiesOf()[2]).not.toBeNull();
        for (const query of queriesOf()) {
          const params = new URL(query.url).searchParams;
          expect(params.get('_fields')).toBe('_id');
          expect(params.get('_pageSize')).toBe(String(PAGE_SIZE));
        }
      });

      test('every page is read before the first object is deleted', async () => {
        idm.objects = objectsOf(2500);

        await subject.call();

        const lastQuery = calls.map((c) => c.method).lastIndexOf('GET');
        const firstDelete = calls.findIndex((c) => c.method === 'DELETE');
        expect(lastQuery).toBeGreaterThanOrEqual(0);
        expect(firstDelete).toBeGreaterThan(lastQuery);
      });

      test('a set of exactly one page is one query and every object deleted', async () => {
        idm.objects = objectsOf(PAGE_SIZE);

        await expect(subject.call()).resolves.toBe(PAGE_SIZE);

        expect(idm.objects).toEqual([]);
        expect(queriesOf()).toHaveLength(1);
      });

      test('a set of exactly one page whose answer still carries a cookie is two queries, the second one empty', async () => {
        idm.objects = objectsOf(PAGE_SIZE);
        idm.cookieOnFullLastPage = true;

        await expect(subject.call()).resolves.toBe(PAGE_SIZE);

        expect(idm.objects).toEqual([]);
        expect(queriesOf()).toHaveLength(2);
      });

      test('a set that is one object longer than a page is two queries and every object deleted', async () => {
        idm.objects = objectsOf(PAGE_SIZE + 1);

        await expect(subject.call()).resolves.toBe(PAGE_SIZE + 1);

        expect(idm.objects).toEqual([]);
        expect(queriesOf()).toHaveLength(2);
      });

      test('an empty set is one query, no delete and a count of 0', async () => {
        await expect(subject.call()).resolves.toBe(0);

        expect(queriesOf()).toHaveLength(1);
        expect(deletesOf()).toEqual([]);
      });

      test('the filter is evaluated on the read: the objects that it does not match stay, and no delete carries it', async () => {
        idm.objects = objectsOf(3000, (i) => i % 6 !== 0);

        await expect(subject.call('userName sw "doomed"')).resolves.toBe(2500);

        expect(idm.objects).toHaveLength(500);
        expect(
          idm.objects.every((row) => row.userName.startsWith('kept'))
        ).toBe(true);
        for (const query of queriesOf()) {
          expect(new URL(query.url).searchParams.get('_queryFilter')).toBe(
            'userName sw "doomed"'
          );
        }
        for (const request of deletesOf()) {
          expect(request.url).not.toContain('userName');
          expect(request.url).not.toContain('doomed');
        }
      });

      test('a page that cannot be read (the second one) deletes nothing: zero delete requests, an error, every object still there', async () => {
        idm.objects = objectsOf(2500);
        idm.failQuery = (n) => n === 2;

        const error = await failureOf(() => subject.call());

        expect(deletesOf()).toEqual([]);
        expect(idm.objects).toHaveLength(2500);
        expect(queriesOf()).toHaveLength(2);
        expect(error.message).toBe(
          `Error deleting "${subject.type}" objects matching filter "true". Successfully deleted 0 objects.`
        );
        expect(error.originalErrors).toHaveLength(1);
        expect(error.httpStatus).toBe(500);
        expectNoRequestIn(error);
      });

      test('a first page that cannot be read deletes nothing', async () => {
        idm.objects = objectsOf(10);
        idm.failQuery = () => true;

        const error = await failureOf(() => subject.call());

        expect(deletesOf()).toEqual([]);
        expect(idm.objects).toHaveLength(10);
        expect(queriesOf()).toHaveLength(1);
        expect(error.message).toContain('Successfully deleted 0 objects.');
        expectNoRequestIn(error);
      });

      test('a delete that fails for one object does not stop the others: every other object is deleted, the error says how many, and holds one cause', async () => {
        idm.objects = objectsOf(2500);
        idm.failDelete = (id) => id === 'u01500';

        const error = await failureOf(() => subject.call());

        expect(idm.objects.map((row) => row._id)).toEqual(['u01500']);
        expect(deletesOf()).toHaveLength(2500);
        expect(error.message).toBe(
          `Error deleting "${subject.type}" objects matching filter "true". Successfully deleted 2499 objects.`
        );
        expect(error.originalErrors).toHaveLength(1);
        expect(error.originalErrors[0].message).toBe(
          subject.failedDelete('u01500')
        );
        expectNoRequestIn(error);
      });

      test('deletes that fail for several objects, the first of a page and the last of the set among them, are one cause each', async () => {
        idm.objects = objectsOf(2500);
        const failing = new Set(['u00000', 'u01000', 'u02499']);
        idm.failDelete = (id) => failing.has(id);

        const error = await failureOf(() => subject.call());

        expect(idm.objects.map((row) => row._id)).toEqual([...failing]);
        expect(error.message).toContain('Successfully deleted 2497 objects.');
        expect(error.originalErrors.map((e) => e.message)).toEqual(
          [...failing].map((id) => subject.failedDelete(id))
        );
      });
    }
  );

  describe('deletes that fail for many objects', () => {
    /** The text that the last cause of a call has, when more objects failed than the call lists. */
    const countedLast = (listed: number, failed: number, deleted: number) =>
      `Only the first 100 failures are listed. Failed objects not listed: ${failed - listed}. In all: ${failed} failed, ${deleted} deleted.`;

    test('every delete fails (2,500 objects): every delete is tried, the first 100 causes are listed, one last error counts the rest, and the message says what was deleted', async () => {
      idm.objects = objectsOf(2500);
      idm.failDelete = () => true;

      const error = await failureOf(() => subject.call());

      expect(deletesOf()).toHaveLength(2500);
      expect(idm.objects).toHaveLength(2500);
      expect(error.message).toBe(
        `Error deleting "${subject.type}" objects matching filter "true". Successfully deleted 0 objects.`
      );
      expect(error.originalErrors).toHaveLength(101);
      expect(error.originalErrors.slice(0, 100).map((e) => e.message)).toEqual(
        objectsOf(100).map((row) => subject.failedDelete(row._id))
      );
      const last = error.originalErrors[100];
      expect(last).toBeInstanceOf(FrodoError);
      expect(last.message).toBe(countedLast(100, 2500, 0));
      expect((last as FrodoError).originalErrors).toEqual([]);
      expectNoRequestIn(error);
    });

    test('the errors of the failures that are not listed are not held while the call goes on: at the last delete only the 100 listed ones are alive', async () => {
      idm.objects = objectsOf(2500);
      idm.failDelete = () => true;
      let held = -1;
      idm.beforeDelete = async (id) => {
        if (id !== 'u02499') return;
        // let the jobs of the call end, so that nothing is kept for the current job, then collect what nothing holds
        await new Promise((resolve) => setImmediate(resolve));
        collectGarbage();
        held = heldFailedDeletes();
      };

      await failureOf(() => subject.call());

      expect(held).toBe(100);
    });

    test('exactly 100 failures are all listed, and no error counts the rest', async () => {
      idm.objects = objectsOf(2500);
      idm.failDelete = (id) => id < 'u00100';

      const error = await failureOf(() => subject.call());

      expect(error.message).toContain('Successfully deleted 2400 objects.');
      expect(error.originalErrors.map((e) => e.message)).toEqual(
        objectsOf(100).map((row) => subject.failedDelete(row._id))
      );
      expect(idm.objects).toHaveLength(100);
    });

    test('101 failures are 100 listed and one error that counts the 1 that is not', async () => {
      idm.objects = objectsOf(2500);
      idm.failDelete = (id) => id < 'u00101';

      const error = await failureOf(() => subject.call());

      expect(error.message).toContain('Successfully deleted 2399 objects.');
      expect(error.originalErrors).toHaveLength(101);
      expect(error.originalErrors[100].message).toBe(
        countedLast(100, 101, 2399)
      );
      expect(deletesOf()).toHaveLength(2500);
    });

    test('150 failures among the objects that are deleted: the deleted ones are counted, the failures at the end of the list are counted too', async () => {
      idm.objects = objectsOf(2500);
      idm.failDelete = (id) => id >= 'u02350';

      const error = await failureOf(() => subject.call());

      expect(error.message).toContain('Successfully deleted 2350 objects.');
      expect(error.originalErrors).toHaveLength(101);
      expect(error.originalErrors[0].message).toBe(
        subject.failedDelete('u02350')
      );
      expect(error.originalErrors[100].message).toBe(
        countedLast(100, 150, 2350)
      );
    });
  });

  describe('an answer that cannot be trusted deletes nothing', () => {
    beforeEach(() => {
      idm.objects = objectsOf(5);
    });

    test.each([
      [
        'a result that is not a list',
        { result: 'x', pagedResultsCookie: null },
      ],
      ['no result', { pagedResultsCookie: null }],
      ['nothing at all', null],
      [
        'an object without an id of its own',
        { result: [{ _id: 'u00000' }, { userName: 'no-id' }] },
      ],
      [
        'an object whose id only its prototype holds',
        { result: [{ _id: 'u00000' }, Object.create({ _id: 'u00001' })] },
      ],
      ['an id that is not text', { result: [{ _id: 'u00000' }, { _id: 7 }] }],
      [
        'a cookie that is not text',
        { result: [{ _id: 'u00000' }], pagedResultsCookie: 7 },
      ],
    ])('%s', async (_, answer) => {
      idm.answerQuery = () => answer;

      const error = await failureOf(() => subject.call());

      expect(error.message).toContain('Successfully deleted 0 objects.');
      expect(error.originalErrors).toHaveLength(1);
      expect(error.originalErrors[0]).toBeInstanceOf(FrodoError);
      expect(deletesOf()).toEqual([]);
      expect(idm.objects).toHaveLength(5);
    });

    test('a list with a hole in it', async () => {
      const result: unknown[] = [{ _id: 'u00000' }, { _id: 'u00001' }];
      result.length = 3;
      idm.answerQuery = () => ({ result, pagedResultsCookie: null });

      const error = await failureOf(() => subject.call());

      expect(error.message).toContain('Successfully deleted 0 objects.');
      expect(deletesOf()).toEqual([]);
    });

    test('a cookie that does not move: the read ends after the second query with an error, and nothing is deleted', async () => {
      idm.answerQuery = () => ({
        result: [{ _id: 'u00000' }],
        pagedResultsCookie: 'stuck',
      });

      const error = await failureOf(() => subject.call());

      expect(queriesOf()).toHaveLength(2);
      expect(error.originalErrors).toHaveLength(1);
      expect(error.originalErrors[0].message).toContain(
        'same paged results cookie'
      );
      expect(deletesOf()).toEqual([]);
    });

    test('two cookies that take turns: the read ends at the first one that comes back, and nothing is deleted', async () => {
      idm.answerQuery = (n) => ({
        result: [{ _id: `u0000${n}` }],
        pagedResultsCookie: n % 2 ? 'odd' : 'even',
      });

      const error = await failureOf(() => subject.call());

      expect(queriesOf()).toHaveLength(3);
      expect(error.originalErrors).toHaveLength(1);
      expect(deletesOf()).toEqual([]);
    });

    test('a server that answers a new cookie for ever: the read ends after a bounded number of queries, and nothing is deleted', async () => {
      idm.answerQuery = (n) => ({
        result: [{ _id: `u${n}` }],
        pagedResultsCookie: `cookie-${n}`,
      });

      const error = await failureOf(() => subject.call());

      expect(queriesOf()).toHaveLength(1000);
      expect(error.originalErrors).toHaveLength(1);
      expect(error.originalErrors[0].message).toBe(
        'The list has more than 1000 pages of 1000 ids (1000000 ids), so every id cannot be read'
      );
      expect(deletesOf()).toEqual([]);
    });
  });
});
