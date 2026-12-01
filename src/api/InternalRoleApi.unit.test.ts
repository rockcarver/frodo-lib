import { jest } from '@jest/globals';
import StateImpl from '../shared/State';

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
