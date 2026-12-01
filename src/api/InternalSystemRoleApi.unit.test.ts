import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';
import {
  FOLDINGS,
  spellingsOf,
} from '../test/utils/InternalSystemRoleSpellings';

/**
 * InternalSystemRoleApi: the internal system roles are the seven roles that the platform defines itself, known by id and
 * never by what they grant. This file pins:
 *
 * - the list of the seven ids, and the comparison of an id with it (case does not matter, nothing is trimmed, nothing but a
 *   text is a role id);
 * - the guard of every function of the module (3): a function that is given an id that is not one of the seven refuses it
 *   with a FrodoError that lists the seven, before any request is sent, and sends the listed spelling of one that is. The
 *   table has a coverage check that compares the functions that the module exports with its rows, so a function that is
 *   added without a row is a failing test;
 * - the list function: it sends the request that the list function of `InternalRoleApi` sends (the same URL), and keeps the
 *   members of the page, where the regular one drops them. `resultCount` is adjusted, the cookie is not touched, and the
 *   answer that the server gave is not changed.
 * Mocked unit test: the HTTP client of BaseApi is replaced, there are no recordings and no network.
 */

type Call = { method: string; url: string };

const calls: Call[] = [];
/** what the fake HTTP client answers to a GET */
let answer: unknown = { result: [] };

/** a fake HTTP client that records every request it is asked to send */
function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      calls.push({ method, url });
      return { data: method === 'GET' ? answer : { _id: 'deleted' } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

const actualBaseApi = await import('./BaseApi');
jest.unstable_mockModule('./BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
}));

const system = await import('./InternalSystemRoleApi');
const regular = await import('./InternalRoleApi');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');

const BASE = 'https://openam-matrix.example.com/openidm';

/** the seven ids, as the guards are meant to know them (a copy, so that a change of the list shows) */
const SEVEN = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

/** ids that are not internal system role ids */
const NON_MEMBERS = [
  'a-custom-role',
  '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
  'openidm-adminx',
  'xopenidm-admin',
  'openidm-admin ',
  ' openidm-admin',
  'openidm_admin',
  '',
];

beforeEach(() => {
  calls.length = 0;
  answer = { result: [] };
});

/** the names of the functions that a module exports, and the names that are missing from, or extra in, a table */
function coverage(
  exported: Record<string, unknown>,
  rows: { name: string }[],
  exempt: string[] = []
) {
  const functions = Object.keys(exported)
    .filter((key) => typeof exported[key] === 'function')
    .filter((key) => !exempt.includes(key))
    .sort();
  const named = rows.map((row) => row.name).sort();
  return {
    exportedWithoutRow: functions.filter((name) => !named.includes(name)),
    rowWithoutExport: named.filter((name) => !functions.includes(name)),
  };
}

/** the error that a call is rejected with (the test fails when the call resolves) */
async function rejection(call: () => Promise<unknown>): Promise<Error> {
  try {
    await call();
  } catch (error) {
    return error as Error;
  }
  throw new Error('the call was not rejected');
}

describe('the list of internal system role ids', () => {
  test('is the seven ids that the platform defines itself', () => {
    expect([...system.INTERNAL_SYSTEM_ROLE_IDS].sort()).toEqual(
      [...SEVEN].sort()
    );
    expect(system.INTERNAL_SYSTEM_ROLE_IDS).toHaveLength(7);
  });

  test.each(SEVEN)('%s is an internal system role id', (id) => {
    expect(system.isInternalSystemRoleId(id)).toBe(true);
  });

  test.each(SEVEN)(
    'the comparison ignores case: the upper case form of %s is one too',
    (id) => {
      expect(system.isInternalSystemRoleId(id.toUpperCase())).toBe(true);
    }
  );

  test('a mixed case spelling is one too', () => {
    expect(system.isInternalSystemRoleId('OpenIDM-Admin')).toBe(true);
    expect(system.isInternalSystemRoleId('Platform-Provisioning')).toBe(true);
  });

  test.each(NON_MEMBERS)('%j is not one', (id) => {
    expect(system.isInternalSystemRoleId(id)).toBe(false);
  });

  test.each([undefined, null, 7, {}, ['openidm-admin'], true])(
    'a value that is not a text (%j) is not one',
    (id) => {
      expect(system.isInternalSystemRoleId(id)).toBe(false);
    }
  );
});

describe('the spellings of the seven ids: only the case of the letters makes the same id', () => {
  /** every spelling of every id that is not the id apart from case: a blank, an escape, a dot segment, a query, a `;` */
  const NOT_THE_ID = SEVEN.flatMap((id) =>
    spellingsOf(id)
      .filter((spelling) => spelling.kind !== 'case')
      .map((spelling) => spelling.text)
  );

  test('there are 30 such spellings of each of the seven ids', () => {
    expect(NOT_THE_ID).toHaveLength(7 * 30);
  });

  test('none of them is an internal system role id: the comparison does not trim, decode or cut', () => {
    for (const text of NOT_THE_ID) {
      expect(system.isInternalSystemRoleId(text)).toBe(false);
    }
  });

  test('getInternalSystemRole and deleteInternalSystemRole refuse each of them with a FrodoError that lists the seven, and send nothing', async () => {
    for (const text of NOT_THE_ID) {
      for (const call of [
        () => system.getInternalSystemRole({ id: text, state }),
        () => system.deleteInternalSystemRole({ id: text, state }),
      ]) {
        const error = await rejection(call);
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toContain('Unsupported internal system role');
      }
    }
    expect(calls).toEqual([]);
  });

  test('the three spellings in the case of the letters are the id: each sends the listed spelling, whatever case was typed', async () => {
    for (const id of SEVEN) {
      for (const { text, kind } of spellingsOf(id)) {
        if (kind !== 'case') continue;
        calls.length = 0;
        await system.getInternalSystemRole({
          id: text,
          fields: ['name'],
          state,
        });
        await system.deleteInternalSystemRole({ id: text, state });
        expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
          `GET ${BASE}/internal/role/${id}?_fields=name`,
          `DELETE ${BASE}/internal/role/${id}`,
        ]);
      }
    }
  });
});

describe('the foldings of the seven ids: the system functions accept none, the regular functions name the role that each folds onto', () => {
  const foldings = SEVEN.flatMap((id) =>
    FOLDINGS.flatMap(({ name, make }) => {
      const text = make(id);
      return text === undefined ? [] : [{ name, id, text }];
    })
  );

  test('there are foldings of every kind for every id', () => {
    expect(foldings.length).toBeGreaterThanOrEqual(55 * 4);
    for (const id of SEVEN) {
      expect(
        foldings.filter((folding) => folding.id === id).length
      ).toBeGreaterThanOrEqual(35);
    }
  });

  test('listedInternalSystemRoleId gives the role that each folding names, and the canonical form is the id', () => {
    for (const { name, id, text } of foldings) {
      expect([name, system.listedInternalSystemRoleId(text)]).toEqual([
        name,
        id,
      ]);
      // U+1806 is read both ways: as a dash that stands for the hyphen (the canonical form) and as a character that is ignored
      expect([
        name,
        [
          system.canonicalInternalRoleId(text),
          system.canonicalInternalRoleId(text.replace(/\u1806/g, '')),
        ].includes(id),
      ]).toEqual([name, true]);
    }
  });

  test('none of them is an internal system role id for the system functions, and the strict test and the folded test differ only there', () => {
    for (const { name, text } of foldings) {
      expect([name, system.isInternalSystemRoleId(text)]).toEqual([
        name,
        false,
      ]);
    }
  });

  test('getInternalSystemRole and deleteInternalSystemRole refuse each of them with a FrodoError, and send nothing', async () => {
    for (const { text } of foldings) {
      for (const call of [
        () => system.getInternalSystemRole({ id: text, state }),
        () => system.deleteInternalSystemRole({ id: text, state }),
      ]) {
        const error = await rejection(call);
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toContain('Unsupported internal system role');
      }
    }
    expect(calls).toEqual([]);
  });

  test('the Kelvin sign is not a k for the system functions, and is for the regular ones', async () => {
    const kelvin = 'openidm-tas\u212As-manager';
    expect(system.isInternalSystemRoleId(kelvin)).toBe(false);
    expect(system.listedInternalSystemRoleId(kelvin)).toBe(
      'openidm-tasks-manager'
    );
    await expect(
      system.deleteInternalSystemRole({ id: kelvin, state })
    ).rejects.toThrow('Unsupported internal system role');
    expect(calls).toEqual([]);
  });

  test.each([
    ['the case of the letters', 'OpenIDM-Admin', 'openidm-admin'],
    ['a dotless i', 'openidm-admın', 'openidm-admin'],
    ['a capital I with a dot', 'openİdm-admin', 'openidm-admin'],
    ['a long s', 'platform-proviſioning', 'platform-provisioning'],
    ['full width letters', 'ｏｐｅｎｉｄｍ－ａｄｍｉｎ', 'openidm-admin'],
    ['an en dash', 'openidm\u2013reg', 'openidm-reg'],
    ['a combining mark', 'openidm-cer\u0301t', 'openidm-cert'],
    ['a control character', 'openidm\u0000-admin', 'openidm-admin'],
    ['a spacing mark', 'openidm\u0903-admin', 'openidm-admin'],
    ['an enclosing mark', 'openidm\u20DD-admin', 'openidm-admin'],
    ['a Hangul filler', 'openidm\u3164-admin', 'openidm-admin'],
    ['a half width Hangul filler', 'openidm\uFFA0-admin', 'openidm-admin'],
    ['an unassigned default ignorable', 'openidm\u2065-admin', 'openidm-admin'],
    [
      'the Mongolian free variation sign as a dash',
      'openidm\u1806admin',
      'openidm-admin',
    ],
    ['a format character', 'openidm\u200b-admin', 'openidm-admin'],
    ['the minus sign', 'openidm\u2212admin', 'openidm-admin'],
  ])('canonicalInternalRoleId folds %s', (_name, text, canonical) => {
    expect(system.canonicalInternalRoleId(text)).toBe(canonical);
  });

  test('U+1806 is read both ways: for the hyphen, and ignored when it is inserted', () => {
    expect(system.listedInternalSystemRoleId('openidm\u1806admin')).toBe(
      'openidm-admin'
    );
    expect(system.listedInternalSystemRoleId('openidm-admin\u1806')).toBe(
      'openidm-admin'
    );
    expect(system.listedInternalSystemRoleId('openidm-\u1806admin')).toBe(
      'openidm-admin'
    );
    expect(system.listedInternalSystemRoleId('openidm\u1806-admin')).toBe(
      'openidm-admin'
    );
    expect(
      system.listedInternalSystemRoleId('openidm\u1806admin2')
    ).toBeUndefined();
  });

  test('an id that is not a system role is not named, whatever it holds', () => {
    for (const text of [
      'a-custom-role',
      'openidm-adminx',
      'openidm admin',
      'openidm\u00a0admin',
      '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
      '',
    ]) {
      expect(system.listedInternalSystemRoleId(text)).toBeUndefined();
    }
    for (const value of [undefined, null, 7, {}, ['openidm-admin']]) {
      expect(system.listedInternalSystemRoleId(value)).toBeUndefined();
    }
  });
});

describe('the text that the regular module refuses a system role id with', () => {
  test('names the id and points at the system functions', () => {
    expect(system.internalSystemRoleRefusal('openidm-admin')).toBe(
      "Internal role 'openidm-admin' is an internal system role. Use the internal system role functions for this role."
    );
  });
});

describe('InternalSystemRoleApi: every function accepts only an internal system role id', () => {
  type Row = {
    name: string;
    call: (id: string) => Promise<unknown>;
    method: string;
  };

  const rows: Row[] = [
    {
      name: 'getInternalSystemRole',
      method: 'GET',
      call: (id) => system.getInternalSystemRole({ id, state }),
    },
    {
      name: 'deleteInternalSystemRole',
      method: 'DELETE',
      call: (id) => system.deleteInternalSystemRole({ id, state }),
    },
  ];

  /** the one function that takes no id: its guard is the filter of the page, and it has its own tests below */
  const LIST_FUNCTION = 'queryAllInternalSystemRoles';

  test('the table, with the list function, has a row for every function that the module exports, and no other row', () => {
    expect(
      coverage(
        system,
        [...rows, { name: LIST_FUNCTION }],
        // the two helpers that the regular module uses: the comparison of an id and the text of its refusal
        [
          'isInternalSystemRoleId',
          'internalSystemRoleRefusal',
          'canonicalInternalRoleId',
          'listedInternalSystemRoleId',
        ]
      )
    ).toEqual({ exportedWithoutRow: [], rowWithoutExport: [] });
    expect(rows).toHaveLength(2);
  });

  test.each(rows)(
    '$name refuses each id that is not an internal system role id with a FrodoError that lists the seven, before any request',
    async ({ call }) => {
      for (const id of NON_MEMBERS) {
        const error = await rejection(() => call(id));
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(
          `Unsupported internal system role: ${id}. The internal system roles are: ${SEVEN.join(
            ', '
          )}`
        );
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(rows)(
    '$name lets each of the seven ids through: one request, with the id as listed',
    async ({ call, method }) => {
      for (const id of SEVEN) {
        calls.length = 0;
        await call(id);
        expect(calls).toHaveLength(1);
        expect(calls[0].method).toBe(method);
        expect(calls[0].url.startsWith(`${BASE}/internal/role/${id}`)).toBe(
          true
        );
        expect(
          calls[0].url.slice(`${BASE}/internal/role/${id}`.length)
        ).toMatch(/^(\?_fields=.*)?$/);
      }
    }
  );

  test.each(rows)(
    '$name sends the listed spelling of an id that is given in another case',
    async ({ call, method }) => {
      await call('OpenIDM-Tasks-Manager');
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe(method);
      expect(calls[0].url).toContain(
        `${BASE}/internal/role/openidm-tasks-manager`
      );
      expect(calls[0].url).not.toContain('OpenIDM');
    }
  );

  test('getInternalSystemRole asks for the fields that it is given, and for all of them by default', async () => {
    await system.getInternalSystemRole({ id: 'openidm-cert', state });
    await system.getInternalSystemRole({
      id: 'openidm-cert',
      fields: ['name', 'privileges'],
      state,
    });
    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/internal/role/openidm-cert?_fields=*`,
      `${BASE}/internal/role/openidm-cert?_fields=name,privileges`,
    ]);
  });
});

describe('queryAllInternalSystemRoles: the request of the regular list, the members of the page', () => {
  const page = (ids: string[], extra: object = {}) => ({
    result: ids.map((id) => ({ _id: id, name: `name of ${id}` })),
    resultCount: ids.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
    ...extra,
  });

  test.each([
    ['no arguments', {}],
    ['fields', { fields: ['name', 'privileges'] }],
    [
      'a cookie that has characters that a query cannot hold',
      { pageCookie: 'a+b/c==' },
    ],
    [
      'a page size, fields and a cookie',
      { fields: ['_id'], pageSize: 50, pageCookie: 'c1' },
    ],
  ])(
    'it sends the URL that the regular list sends: %s',
    async (_name, args) => {
      await system.queryAllInternalSystemRoles({ ...args, state });
      await regular.queryAllInternalRoles({ ...args, state });
      expect(calls).toHaveLength(2);
      expect(calls[0].method).toBe('GET');
      expect(calls[0].url).toBe(calls[1].url);
      expect(calls[0].url).toContain(
        `${BASE}/internal/role?_queryFilter=true&_pageSize=`
      );
    }
  );

  test('it keeps the roles with one of the seven ids and drops the others, in the order of the answer', async () => {
    answer = page([
      'platform-provisioning',
      'a-custom-role',
      '4e62ab6c-f1a7-4d04-8d4d-1e25f1dba3a9',
      'openidm-admin',
      'openidm-prometheus',
    ]);
    const result = await system.queryAllInternalSystemRoles({ state });
    expect(result.result.map((role) => role._id)).toEqual([
      'platform-provisioning',
      'openidm-admin',
      'openidm-prometheus',
    ]);
    expect(result.resultCount).toBe(3);
  });

  test('it keeps a role whose id differs from a listed one by case only', async () => {
    answer = page(['OpenIDM-Admin', 'openidm-adminx']);
    const result = await system.queryAllInternalSystemRoles({ state });
    expect(result.result.map((role) => role._id)).toEqual(['OpenIDM-Admin']);
    expect(result.resultCount).toBe(1);
  });

  test('it keeps only the members, not a role whose id folds onto one: that role is in neither list', async () => {
    answer = page([
      'openidm-admın',
      '\ufeffopenidm-cert',
      'openidm\u2011reg',
      'openidm-reg',
    ]);
    const result = await system.queryAllInternalSystemRoles({ state });
    expect(result.result.map((role) => role._id)).toEqual(['openidm-reg']);
    expect(result.resultCount).toBe(1);
  });

  test('it leaves the paged results cookie and the totals as the server sent them, also when the page holds no system role', async () => {
    answer = page(['a-custom-role', 'another-role'], {
      pagedResultsCookie: 'next-page',
      totalPagedResultsPolicy: 'EXACT',
      totalPagedResults: 1200,
      remainingPagedResults: 1198,
    });
    const result = await system.queryAllInternalSystemRoles({ state });
    expect(result.result).toEqual([]);
    expect(result.resultCount).toBe(0);
    expect(result.pagedResultsCookie).toBe('next-page');
    expect(result.totalPagedResultsPolicy).toBe('EXACT');
    expect(result.totalPagedResults).toBe(1200);
    expect(result.remainingPagedResults).toBe(1198);
  });

  test('it does not change the answer of the server', async () => {
    const original = page(['openidm-admin', 'a-custom-role']);
    answer = original;
    await system.queryAllInternalSystemRoles({ state });
    expect(original.result).toHaveLength(2);
    expect(original.resultCount).toBe(2);
  });

  test('an answer without a list of results, or an entry without an id, does not stop it', async () => {
    answer = { notAPage: true };
    expect(await system.queryAllInternalSystemRoles({ state })).toEqual({
      notAPage: true,
    });
    answer = { result: [{ name: 'no id' }, null, { _id: 'openidm-reg' }] };
    const result = await system.queryAllInternalSystemRoles({ state });
    expect(result.result).toEqual([{ _id: 'openidm-reg' }]);
    expect(result).not.toHaveProperty('resultCount');
  });
});
