import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';
import {
  FOLDINGS,
  NOT_ONE_NAME_MESSAGE,
  SEVEN_SYSTEM_ROLE_IDS,
  spellingsOf,
  SYSTEM_ROLE_REFUSAL,
} from '../test/utils/InternalSystemRoleSpellings';
import { isRequestSegment } from '../utils/RequestPathUtils';

/**
 * InternalRoleApi: the URL of a request, for each of the seven functions.
 *
 * The reads of internal roles follow the paged results cookie to the last page, so the URL that carries a cookie is
 * built in production for the first time. These tests pin it: the first request has no cookie parameter and its URL
 * is the one that was always sent, and a later request carries the cookie percent-encoded, with the characters that
 * a query string cannot hold (`+`, `/`, `=`) encoded, exactly like the managed object API. The other five functions
 * are pinned the same way: method, URL, body and the headers that they ask for.
 * Mocked unit test: the HTTP client of BaseApi is replaced, there are no recordings and no network.
 */

const get = jest.fn<(...args: any[]) => Promise<any>>();
const put = jest.fn<(...args: any[]) => Promise<any>>();
const post = jest.fn<(...args: any[]) => Promise<any>>();
const patch = jest.fn<(...args: any[]) => Promise<any>>();
const del = jest.fn<(...args: any[]) => Promise<any>>();
/** the `requestOverride` of every client that was asked for */
const overrides: unknown[] = [];
const actualBaseApi = await import('./BaseApi');
jest.unstable_mockModule('./BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: ({ requestOverride }: { requestOverride?: unknown }) => {
    overrides.push(requestOverride);
    return { get, put, post, patch, delete: del };
  },
}));

const api = await import('./InternalRoleApi');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');

const BASE = 'https://openam-matrix.example.com/openidm';
const COOKIE = 'a+b/c==';
const ENCODED_COOKIE = 'a%2Bb%2Fc%3D%3D';

/** The URL of the only request that the call under test sent. */
function sentUrl(): string {
  expect(get).toHaveBeenCalledTimes(1);
  return get.mock.calls[0][0];
}

beforeEach(() => {
  overrides.length = 0;
  for (const client of [get, put, post, patch, del]) client.mockReset();
  get.mockResolvedValue({ data: { result: [], pagedResultsCookie: null } });
  for (const client of [put, post, patch, del]) {
    client.mockResolvedValue({ data: { _id: 'role-1' } });
  }
});

describe('queryAllInternalRoles', () => {
  test('the first page has no cookie parameter', async () => {
    await api.queryAllInternalRoles({
      fields: ['name'],
      pageCookie: null,
      state,
    });

    expect(sentUrl()).toBe(
      `${BASE}/internal/role?_queryFilter=true&_pageSize=1000&_fields=name`
    );
  });

  test('a later page carries the cookie percent-encoded, after the fields', async () => {
    await api.queryAllInternalRoles({
      fields: ['name'],
      pageCookie: COOKIE,
      state,
    });

    expect(sentUrl()).toBe(
      `${BASE}/internal/role?_queryFilter=true&_pageSize=1000&_fields=name&_pagedResultsCookie=${ENCODED_COOKIE}`
    );
  });
});

describe('queryInternalRoles', () => {
  test('the first page has no cookie parameter and the filter is encoded', async () => {
    await api.queryInternalRoles({
      filter: 'name sw "a b"',
      fields: ['name'],
      state,
    });

    expect(sentUrl()).toBe(
      `${BASE}/internal/role?_queryFilter=name%20sw%20%22a%20b%22&_pageSize=1000&_fields=name`
    );
  });

  test('a later page carries the cookie percent-encoded, after the fields', async () => {
    await api.queryInternalRoles({
      filter: 'name sw "a b"',
      fields: ['name'],
      pageCookie: COOKIE,
      state,
    });

    expect(sentUrl()).toBe(
      `${BASE}/internal/role?_queryFilter=name%20sw%20%22a%20b%22&_pageSize=1000&_fields=name&_pagedResultsCookie=${ENCODED_COOKIE}`
    );
  });
});

describe('the functions that read, create, write and delete one role', () => {
  test('getInternalRole sends one GET for the role, with the fields', async () => {
    await api.getInternalRole({
      id: 'role-1',
      fields: ['name', 'privileges'],
      state,
    });

    expect(sentUrl()).toBe(
      `${BASE}/internal/role/role-1?_fields=name,privileges`
    );
  });

  test('createInternalRole sends one POST of the data to the create action', async () => {
    const data = { _id: 'role-1', name: 'a' };

    await api.createInternalRole({ ioData: data, state });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      `${BASE}/internal/role?_action=create`,
      data
    );
  });

  test('putInternalRole sends one PUT of the data to the role, without a header unless it must not overwrite', async () => {
    const data = { _id: 'role-1', name: 'a' };

    await api.putInternalRole({ id: 'role-1', ioData: data, state });
    await api.putInternalRole({
      id: 'role-2',
      ioData: data,
      failIfExists: true,
      state,
    });

    expect(put.mock.calls).toEqual([
      [`${BASE}/internal/role/role-1`, data],
      [`${BASE}/internal/role/role-2`, data],
    ]);
    expect(overrides).toEqual([{}, { headers: { 'If-None-Match': '*' } }]);
  });

  test('patchInternalRole sends one PATCH of the operations to the role, with the revision when it has one', async () => {
    const operations = [
      { operation: 'replace' as const, field: '/name', value: 'b' },
    ];

    await api.patchInternalRole({ id: 'role-1', operations, state });
    await api.patchInternalRole({ id: 'role-2', operations, rev: '7', state });

    expect(patch.mock.calls).toEqual([
      [`${BASE}/internal/role/role-1`, operations],
      [`${BASE}/internal/role/role-2`, operations],
    ]);
    expect(overrides).toEqual([{}, { headers: { 'If-Match': '7' } }]);
  });

  test('deleteInternalRole sends one DELETE for the role', async () => {
    await api.deleteInternalRole({ id: 'role-1', state });

    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith(`${BASE}/internal/role/role-1`);
  });
});

/**
 * The guards of the internal system roles. The seven roles that the platform defines itself (`openidm-admin`,
 * `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and
 * `platform-provisioning`) are read, listed and deleted by `InternalSystemRoleApi` only, and nothing writes them. Every
 * function of this module that takes a role id (5), as the id of a request path or as the `_id` of a write, refuses the id of one
 * with a plain Error that points at the system module, before any request; the two list functions (2) leave the roles out of the
 * page, and every other function that the module exports must have a row. The guard compares the id with the list, so an id that
 * is not exactly one of the seven (`openidm-admin `, `openidm%2Dadmin`, `x/../openidm-admin`, `openidm-admin ;x`) would get through it:
 * every id is first checked to be one name (also the part before a `;`), then compared in its folded form (case, compatibility
 * forms, combining marks, format characters, dashes), and each row runs over the spellings of each of the seven ids and over the
 * table of the foldings. The coverage check compares the functions that the module exports with the rows, so a function that is
 * added without a guard row is a failing test.
 */
describe('InternalRoleApi: every function refuses an internal system role id or leaves the role out', () => {
  type Row = {
    name: string;
    /** what the row feeds the spelling to: the id of the path, the `_id` of the body, or the field of an operation */
    shape: string;
    /** the request that the call sends for an id that is not a system role id: the method of the fake HTTP client */
    method: 'get' | 'post' | 'put' | 'patch' | 'del';
    call: (id: string) => Promise<unknown>;
  };

  /** ids that are not internal system role ids: a custom role needs no privilege to be one of these */
  const REGULAR_IDS = [
    'a-custom-role',
    '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
    'openidm-adminx',
    'xplatform-provisioning',
    'My Role',
  ];

  const operations = (value: string) => [
    { operation: 'replace' as const, field: '/_id', value },
  ];

  const idRows: Row[] = [
    {
      name: 'getInternalRole',
      shape: 'path id',
      method: 'get',
      call: (id) => api.getInternalRole({ id, fields: ['*'], state }),
    },
    {
      name: 'createInternalRole',
      shape: 'body _id',
      method: 'post',
      call: (id) => api.createInternalRole({ ioData: { _id: id }, state }),
    },
    {
      name: 'putInternalRole',
      shape: 'path id',
      method: 'put',
      call: (id) => api.putInternalRole({ id, ioData: { name: 'x' }, state }),
    },
    {
      name: 'putInternalRole',
      shape: 'body _id',
      method: 'put',
      call: (id) =>
        api.putInternalRole({
          id: 'a-custom-role',
          ioData: { _id: id },
          state,
        }),
    },
    {
      name: 'patchInternalRole',
      shape: 'path id',
      method: 'patch',
      call: (id) =>
        api.patchInternalRole({ id, operations: operations('x'), state }),
    },
    {
      name: 'patchInternalRole',
      shape: 'value of an operation on /_id',
      method: 'patch',
      call: (id) =>
        api.patchInternalRole({
          id: 'a-custom-role',
          operations: operations(id),
          state,
        }),
    },
    {
      name: 'patchInternalRole',
      shape: 'value of an operation on _id (no slash)',
      method: 'patch',
      call: (id) =>
        api.patchInternalRole({
          id: 'a-custom-role',
          operations: [{ operation: 'replace', field: '_id', value: id }],
          state,
        }),
    },
    {
      name: 'patchInternalRole',
      shape: 'value of an operation on /_id/',
      method: 'patch',
      call: (id) =>
        api.patchInternalRole({
          id: 'a-custom-role',
          operations: [{ operation: 'add', field: '/_id/', value: id }],
          state,
        }),
    },
    {
      name: 'deleteInternalRole',
      shape: 'path id',
      method: 'del',
      call: (id) => api.deleteInternalRole({ id, state }),
    },
  ];

  const listRows = [
    {
      name: 'queryAllInternalRoles',
      call: () => api.queryAllInternalRoles({ fields: ['name'], state }),
    },
    {
      name: 'queryInternalRoles',
      call: () =>
        api.queryInternalRoles({ filter: 'true', fields: ['name'], state }),
    },
  ];

  /** the requests that the fake clients were asked to send, over every method */
  function requests(): number {
    return [get, put, post, patch, del].reduce(
      (sum, client) => sum + client.mock.calls.length,
      0
    );
  }

  /** a page of roles, named after the ids, with a cookie that asks for a next page */
  function pageOf(ids: string[]) {
    return {
      result: ids.map((id) => ({ _id: id, name: `name of ${id}` })),
      resultCount: ids.length,
      pagedResultsCookie: 'next-page',
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: 40,
      remainingPagedResults: 30,
    };
  }

  test('the table has a row for every function that the module exports, and no other row', () => {
    const exported = Object.keys(api)
      .filter(
        (key) => typeof (api as Record<string, unknown>)[key] === 'function'
      )
      .sort();
    const named = [
      ...new Set([...idRows, ...listRows].map((row) => row.name)),
    ].sort();
    expect(exported.filter((name) => !named.includes(name))).toEqual([]);
    expect(named.filter((name) => !exported.includes(name))).toEqual([]);
    expect(idRows).toHaveLength(9);
    expect(listRows).toHaveLength(2);
  });

  test('there are 33 spellings of each of the seven ids, and at least 55 foldings that apply to some of them; each folding is one name', () => {
    expect(SEVEN_SYSTEM_ROLE_IDS).toHaveLength(7);
    for (const id of SEVEN_SYSTEM_ROLE_IDS) {
      const spellings = spellingsOf(id);
      expect(spellings).toHaveLength(33);
      expect(new Set(spellings.map((spelling) => spelling.text)).size).toBe(33);
      expect(spellings.filter((s) => s.kind === 'case')).toHaveLength(3);
      expect(spellings.filter((s) => s.kind === 'parameter')).toHaveLength(1);
    }
    expect(FOLDINGS.length).toBeGreaterThanOrEqual(55);
    for (const { name, make } of FOLDINGS) {
      const made = SEVEN_SYSTEM_ROLE_IDS.map(make).filter(
        (text): text is string => text !== undefined
      );
      // a folding that applies to no id is no test
      expect([name, made.length > 0]).toEqual([name, true]);
      for (const text of made) {
        expect(isRequestSegment(text)).toBe(true);
        expect(SEVEN_SYSTEM_ROLE_IDS).not.toContain(text);
      }
    }
  });

  test.each(idRows)(
    '$name ($shape) refuses every spelling of each of the seven ids with a plain error, before any request: as the system role that it names, or as an id that is not one name',
    async ({ call }) => {
      for (const id of SEVEN_SYSTEM_ROLE_IDS) {
        for (const { text, kind } of spellingsOf(id)) {
          const error = await call(text).then(
            () => undefined,
            (e: unknown) => e as Error
          );
          expect(error).toBeInstanceOf(Error);
          expect(error).not.toBeInstanceOf(FrodoError);
          if (kind === 'not-one-name') {
            expect(error.message).toContain(NOT_ONE_NAME_MESSAGE);
            // the message never holds the id
            expect(error.message).not.toContain(text);
          } else {
            // the message holds the listed id of the role, and never the spelling that was given
            expect(error.message).toBe(SYSTEM_ROLE_REFUSAL(id));
          }
        }
      }
      expect(requests()).toBe(0);
    }
  );

  test.each(idRows)(
    '$name ($shape) refuses every folding of each of the seven ids as the system role that it names, before any request',
    async ({ call }) => {
      let tried = 0;
      for (const id of SEVEN_SYSTEM_ROLE_IDS) {
        for (const { name, make } of FOLDINGS) {
          const text = make(id);
          if (text === undefined) continue;
          tried++;
          const error = await call(text).then(
            () => undefined,
            (e: unknown) => e as Error
          );
          expect([name, id, error?.message]).toEqual([
            name,
            id,
            SYSTEM_ROLE_REFUSAL(id),
          ]);
          expect(error).not.toBeInstanceOf(FrodoError);
        }
      }
      expect(tried).toBeGreaterThanOrEqual(40 * 4);
      expect(requests()).toBe(0);
    }
  );

  test.each(idRows)(
    '$name ($shape) lets an id that is one name and not a system role id through: one request',
    async ({ call, method }) => {
      for (const id of REGULAR_IDS) {
        for (const client of [get, put, post, patch, del]) client.mockClear();
        await call(id);
        expect(requests()).toBe(1);
        const clients = { get, put, post, patch, del };
        expect(clients[method]).toHaveBeenCalledTimes(1);
      }
    }
  );

  /**
   * The ids that a listing of a tenant could hold and that the request path guard does not refuse (a `?`, a `;` after a name, a
   * blank at the start) or that it refuses for another reason: each is refused by every function of the module, as not one name,
   * before any request, and the message never holds the id.
   */
  const ODD_IDS: [string, string][] = [
    ['a?b', 'a question mark: the query would start there'],
    ['a;b', 'a path parameter after a name'],
    ['a;', 'an empty path parameter'],
    ['a;b;c', 'two path parameters'],
    [';x', 'a path parameter and no name'],
    [' x', 'a blank at the start'],
    ['x ', 'a blank at the end'],
    ['a/b', 'a slash'],
    ['..', 'the parent folder'],
    ['.', 'the current folder'],
    ['a#b', 'a fragment'],
    ['', 'empty'],
    [
      '%3f',
      'an escape of a question mark: it is not decoded and then accepted',
    ],
    ['%3b', 'an escape of a semicolon'],
    ['a\u0000b', 'a null character'],
    ['zz-marker\u0000', 'a null character at the end'],
  ];

  test.each(idRows)(
    '$name ($shape) refuses an id that is not a plain id as not one name, with no request, and the message never holds the id',
    async ({ call }) => {
      for (const [id] of ODD_IDS) {
        const error = await call(id).then(
          () => undefined,
          (e: unknown) => e as Error
        );
        expect([id, error?.message]).toEqual([
          id,
          expect.stringContaining(NOT_ONE_NAME_MESSAGE),
        ]);
        expect(error).not.toBeInstanceOf(FrodoError);
        // the text names the semicolon among the characters that an id must not hold
        expect(error?.message).toContain('`;`');
        // the message holds the words of the rule (`.` and `..` are in them): any other id is not in it
        if (id.length > 2) expect(error.message).not.toContain(id);
      }
      expect(requests()).toBe(0);
    }
  );

  // the `value` of an operation that is not text is not an id that is set (documented on `patchInternalRole`), so those rows are left out
  test.each(
    idRows.filter((row) => !row.shape.startsWith('value of an operation'))
  )(
    '$name ($shape) refuses a value that is not text, and never turns it into text',
    async ({ call }) => {
      const asText = jest.fn(() => 'a-custom-role');
      const values: unknown[] = [
        7,
        true,
        ['a-custom-role'],
        { toString: asText },
        // eslint-disable-next-line no-new-wrappers
        new String('a-custom-role'),
        Symbol('a-custom-role'),
      ];
      for (const value of values) {
        await expect(call(value as string)).rejects.toThrow(
          NOT_ONE_NAME_MESSAGE
        );
      }
      expect(asText).not.toHaveBeenCalled();
      expect(requests()).toBe(0);
    }
  );

  test.each(idRows)(
    '$name ($shape) sends one request for a long id and for an id of letters that are not ASCII, as it did',
    async ({ call, method }) => {
      for (const id of ['a'.repeat(2000), 'é€😀', 'a:b']) {
        for (const client of [get, put, post, patch, del]) client.mockClear();
        await call(id);
        expect(requests()).toBe(1);
        expect(
          ({ get, put, post, patch, del } as const)[method]
        ).toHaveBeenCalledTimes(1);
      }
    }
  );

  test('a plain id is in the URL exactly as it was given, and an id with a `;` is not in a URL at all', async () => {
    await api.getInternalRole({ id: 'a-custom-role', fields: ['*'], state });
    await api.getInternalRole({ id: 'é€😀', fields: ['*'], state });
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/internal/role/a-custom-role?_fields=*`,
      `${BASE}/internal/role/é€😀?_fields=*`,
    ]);
    for (const id of ['sample;role', 'a;', 'a;b?c']) {
      await expect(
        api.getInternalRole({ id, fields: ['*'], state })
      ).rejects.toThrow(NOT_ONE_NAME_MESSAGE);
    }
    expect(get).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['an empty id', ''],
    ['an id that is a dot', '.'],
    ['an id that is not a text', undefined],
  ])(
    'the check of the id runs first: %s is refused as not one name by every function that takes an id in the path',
    async (_name, id) => {
      for (const call of [
        () => api.getInternalRole({ id: id as string, fields: ['*'], state }),
        () =>
          api.putInternalRole({
            id: id as string,
            ioData: { name: 'x' },
            state,
          }),
        () =>
          api.patchInternalRole({
            id: id as string,
            operations: operations('x'),
            state,
          }),
        () => api.deleteInternalRole({ id: id as string, state }),
      ]) {
        await expect(call()).rejects.toThrow(NOT_ONE_NAME_MESSAGE);
      }
      expect(requests()).toBe(0);
    }
  );

  test('a role without an `_id` is created by the server: createInternalRole sends one request', async () => {
    await api.createInternalRole({ ioData: { name: 'x' }, state });
    expect(post).toHaveBeenCalledTimes(1);
    for (const _id of ['', ' ', 'a/b']) {
      await expect(
        api.createInternalRole({ ioData: { _id }, state })
      ).rejects.toThrow(NOT_ONE_NAME_MESSAGE);
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  test('an operation on a field other than /_id is not checked as an id', async () => {
    await api.patchInternalRole({
      id: 'a-custom-role',
      operations: [
        { operation: 'replace', field: '/description', value: 'openidm-admin' },
        { operation: 'replace', field: '/_id', value: 7 },
      ],
      state,
    });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  test.each(listRows)(
    '$name leaves the seven out of the page, keeps the others in the order of the answer, adjusts resultCount and leaves the cookie and the totals as they were',
    async ({ call }) => {
      get.mockResolvedValue({
        data: pageOf([
          'openidm-admin',
          'a-custom-role',
          'platform-provisioning',
          'OpenIDM-Reg',
          'another-custom-role',
        ]),
      });
      const result = (await call()) as ReturnType<typeof pageOf>;
      expect(result.result.map((role) => role._id)).toEqual([
        'a-custom-role',
        'another-custom-role',
      ]);
      expect(result.resultCount).toBe(2);
      expect(result.pagedResultsCookie).toBe('next-page');
      expect(result.totalPagedResultsPolicy).toBe('EXACT');
      expect(result.totalPagedResults).toBe(40);
      expect(result.remainingPagedResults).toBe(30);
      expect(get).toHaveBeenCalledTimes(1);
    }
  );

  test.each(listRows)(
    '$name returns an empty page, and the cookie, when the page holds nothing but system roles: a reader goes on to the next page',
    async ({ call }) => {
      get.mockResolvedValue({ data: pageOf(SEVEN_SYSTEM_ROLE_IDS) });
      const result = (await call()) as ReturnType<typeof pageOf>;
      expect(result.result).toEqual([]);
      expect(result.resultCount).toBe(0);
      expect(result.pagedResultsCookie).toBe('next-page');
    }
  );

  test.each(listRows)(
    '$name leaves out a role whose id folds onto one of the seven too, so that a role that is listed can be dealt with',
    async ({ call }) => {
      get.mockResolvedValue({
        data: pageOf([
          'openidm-admın',
          '\ufeffopenidm-cert',
          'openidm\u2011reg',
          'a-custom-role',
        ]),
      });
      const result = (await call()) as ReturnType<typeof pageOf>;
      expect(result.result.map((role) => role._id)).toEqual(['a-custom-role']);
      expect(result.resultCount).toBe(1);
    }
  );

  test.each(listRows)(
    '$name does not change the answer of the server, and passes on an answer that is not a page',
    async ({ call }) => {
      const answer = pageOf(['openidm-cert', 'a-custom-role']);
      get.mockResolvedValue({ data: answer });
      await call();
      expect(answer.result).toHaveLength(2);
      expect(answer.resultCount).toBe(2);

      get.mockResolvedValue({ data: { notAPage: true } });
      expect(await call()).toEqual({ notAPage: true });
    }
  );
});
