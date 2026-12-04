import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import { readerOf } from '../test/utils/FileSetTestKit';
import {
  FOLDINGS,
  SEVEN_SYSTEM_ROLE_IDS,
  spellingsOf,
} from '../test/utils/InternalSystemRoleSpellings';

/**
 * InternalRoleOps: no spelling of the id of an internal system role reaches a system role through a regular function.
 *
 * A guard that compares an id with the list of the seven ids stops the id, and lets a spelling of it through that a server reads
 * as the role: `openidm-admin ` (a blank is trimmed), `openidm%2Dadmin` (an escape is decoded), `x/../openidm-admin` (a dot
 * segment is resolved), `openidm-admin?a=b` and `openidm-admin#f` (a query and a fragment are cut off), `openidm-admin;x` (a path
 * parameter is cut off). This test is the lenient server: the fake HTTP client of BaseApi tells, for every request that it is
 * asked to send, which role the request reaches once its path is decoded, resolved, cut and trimmed and its body is read. Every
 * function of `frodo.role` that takes an id or a name, each way an id can enter it (the path, the key of an import, the `_id` of a
 * body, the file of a push), is fed every spelling of all seven ids (the spellings of a path, a blank, an escape, a dot segment, a
 * `;`, and the foldings of Unicode: compatibility forms, combining marks, format characters, dashes), and no request may reach a
 * system role. The model of the lenient server is its own and does not use the code under test: it cuts at the first `;`,
 * decomposes (`NFKD`), drops combining marks and format characters, maps every dash to a hyphen, trims, and folds the case through
 * the upper case and back, as Java `equalsIgnoreCase` and a Unicode string preparation do.
 * Mocked unit test: there are no recordings and no network.
 */

type Call = { method: string; url: string; body?: any };
const calls: Call[] = [];

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      calls.push({ method, url, body });
      return { data: method === 'GET' ? { result: [] } : (body ?? {}) };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

const refusal = await import('../api/RequestPathRefusal');
const actualBaseApi = await import('../api/BaseApi');
jest.unstable_mockModule('../api/BaseApi', () => ({
  ...actualBaseApi,
  generateIdmApi: generate,
}));

const { default: InternalRoleOps } = await import('./InternalRoleOps');

const state = StateImpl({});
state.setHost('https://openam-matrix.example.com/am');
state.setRealm('alpha');
const role = InternalRoleOps(state);

beforeEach(() => {
  calls.length = 0;
});

/** the id that a lenient server takes a text for: cut at the first `;`, normalised, trimmed and folded in case */
const lenientForm = (text: string, directory: boolean) =>
  text
    .split(';')[0]
    .normalize('NFKD')
    // a directory (RFC 4518, NFKC_Casefold) also ignores the Mongolian free variation sign, the Hangul fillers and the unassigned
    // default ignorables, where a plain Unicode matcher keeps them
    .replace(
      directory
        ? /[\p{M}\p{Cf}\p{Cn}\u115F\u1160\u3164\uFFA0\u1806]/gu
        : /[\p{M}\p{Cf}]/gu,
      ''
    )
    .replace(/[\p{Pd}\u2212]/gu, '-')
    .trim()
    .toUpperCase()
    .toLowerCase();

/** the ids that a lenient server may take a text for: with a plain Unicode matcher and with a directory */
const lenient = (text: string) => [
  lenientForm(text, false),
  lenientForm(text, true),
];

/** every spelling that a test feeds to a function: the spellings of a path and the foldings of Unicode, with what each is */
const allSpellings = (id: string) => [
  ...spellingsOf(id),
  ...FOLDINGS.flatMap(({ make }) => {
    const text = make(id);
    return text === undefined ? [] : [{ text, kind: 'folded' as const }];
  }),
];

/** the requests that reach a system role: by the path of the request or by the `_id` of a write */
function reaching(): string[] {
  const reached: string[] = [];
  for (const call of calls) {
    let path: string;
    try {
      path = decodeURIComponent(new URL(call.url).pathname);
    } catch {
      path = call.url;
    }
    const [, id] = /\/internal\/role\/(.+)$/.exec(path) ?? [];
    if (
      id &&
      lenient(id).some((form) => SEVEN_SYSTEM_ROLE_IDS.includes(form))
    ) {
      reached.push(`${call.method} ${call.url}`);
    }
    const bodies: any[] = Array.isArray(call.body) ? call.body : [call.body];
    for (const body of bodies) {
      // a write whose `_id` is a system role, or a patch operation that sets one
      const written =
        body?.field === '/_id' ? body.value : (body?._id ?? undefined);
      if (
        call.method !== 'GET' &&
        typeof written === 'string' &&
        lenient(written).some((form) => SEVEN_SYSTEM_ROLE_IDS.includes(form))
      ) {
        reached.push(`BODY ${call.method} ${call.url} _id=${written}`);
      }
    }
  }
  return reached;
}

const data = (id: string, name = id) => ({
  _id: id,
  name,
  description: 'x',
  privileges: [
    {
      name: 'p',
      path: 'managed/alpha_user',
      permissions: ['VIEW'],
      actions: [],
      accessFlags: [],
      filter: null,
    },
  ],
  condition: null,
  temporalConstraints: [],
});

type Shape = {
  /** the function, and the way the spelling enters it */
  name: string;
  call: (text: string) => Promise<unknown>;
  /** a function that takes the id as an id: it sends nothing at all for an id that is not one name */
  byId: boolean;
};

const shapes: Shape[] = [
  {
    name: 'createInternalRole (the _id of the data)',
    byId: true,
    call: (s) => role.createInternalRole(data(s) as any),
  },
  {
    name: 'readInternalRole',
    byId: true,
    call: (s) => role.readInternalRole(s),
  },
  {
    name: 'readInternalRoleByName',
    byId: false,
    call: (s) => role.readInternalRoleByName(s),
  },
  {
    name: 'updateInternalRole (the id)',
    byId: true,
    call: (s) => role.updateInternalRole(s, data(s) as any),
  },
  {
    name: 'updateInternalRole (the _id of the data, another id)',
    byId: true,
    call: (s) => role.updateInternalRole('another-key', data(s, 'zzz') as any),
  },
  {
    name: 'deleteInternalRole',
    byId: true,
    call: (s) => role.deleteInternalRole(s),
  },
  {
    name: 'deleteInternalRoleByName',
    byId: false,
    call: (s) => role.deleteInternalRoleByName(s),
  },
  {
    name: 'queryInternalRoles (a filter on the name)',
    byId: false,
    call: (s) => role.queryInternalRoles(`name eq '${s}'`),
  },
  {
    name: 'queryInternalRoles (a filter on the id)',
    byId: false,
    call: (s) => role.queryInternalRoles(`_id eq '${s}'`),
  },
  {
    name: 'exportInternalRole',
    byId: true,
    call: (s) => role.exportInternalRole(s),
  },
  {
    name: 'exportInternalRoleByName',
    byId: false,
    call: (s) => role.exportInternalRoleByName(s),
  },
  {
    name: 'importInternalRole',
    byId: true,
    call: (s) =>
      role.importInternalRole(s, { internalRole: { [s]: data(s) } } as any),
  },
  {
    name: 'importInternalRoleByName',
    byId: true,
    call: (s) =>
      role.importInternalRoleByName(s, {
        internalRole: { [s]: data(s) },
      } as any),
  },
  {
    name: 'importFirstInternalRole',
    byId: true,
    call: (s) =>
      role.importFirstInternalRole({ internalRole: { [s]: data(s) } } as any),
  },
  {
    name: 'importInternalRoles',
    byId: true,
    call: (s) =>
      role.importInternalRoles({ internalRole: { [s]: data(s) } } as any),
  },
  {
    name: 'importInternalRoles (with a result callback)',
    byId: true,
    call: (s) =>
      role.importInternalRoles(
        { internalRole: { [s]: data(s) } } as any,
        () => undefined
      ),
  },
  {
    name: 'importInternalRoles (the _id of the data, another key)',
    byId: true,
    call: (s) =>
      role.importInternalRoles({
        internalRole: { 'another-key': data(s, 'zzz') },
      } as any),
  },
  {
    name: 'pushInternalRolesConfig (the _id of a file)',
    byId: true,
    call: (s) =>
      role.pushInternalRolesConfig(
        readerOf({ 'internal-roles/a.json': JSON.stringify(data(s)) })
      ),
  },
];

describe('no spelling of an internal system role id reaches a system role through a regular function', () => {
  test('the table has 18 shapes of the functions of frodo.role that take an id or a name, 33 spellings of each of the seven ids and the table of the foldings', () => {
    expect(shapes).toHaveLength(18);
    expect(SEVEN_SYSTEM_ROLE_IDS).toHaveLength(7);
    expect(spellingsOf('openidm-admin')).toHaveLength(33);
    expect(FOLDINGS.length).toBeGreaterThanOrEqual(55);
    expect(allSpellings('openidm-tasks-manager').length).toBeGreaterThan(
      33 + 55
    );
  });

  test('every function of frodo.role that takes an id or a name has a shape', () => {
    const named = shapes.map((shape) => shape.name.split(' ')[0]);
    const takesAnId = Object.keys(role).filter(
      (name) =>
        /^(create|read|update|delete|export|import|query)(First)?InternalRole/.test(
          name
        ) &&
        !/(Template|Roles)$/.test(name) &&
        name !== 'readInternalRoles'
    );
    for (const name of takesAnId) expect(named).toContain(name);
    expect(named).toContain('importInternalRoles');
    expect(named).toContain('pushInternalRolesConfig');
  });

  test.each(shapes)(
    '$name: no spelling and no folding of the seven ids reaches a system role',
    async ({ call }) => {
      const leaks: string[] = [];
      for (const id of SEVEN_SYSTEM_ROLE_IDS) {
        for (const { text } of allSpellings(id)) {
          calls.length = 0;
          await call(text).catch(() => undefined);
          leaks.push(
            ...reaching().map((r) => `${JSON.stringify(text)} -> ${r}`)
          );
        }
      }
      expect(leaks).toEqual([]);
    }
  );

  test.each(shapes.filter((shape) => shape.byId))(
    '$name: an id that is not one name sends no request at all',
    async ({ call }) => {
      for (const id of SEVEN_SYSTEM_ROLE_IDS) {
        for (const { text, kind } of allSpellings(id)) {
          if (kind === 'case') continue;
          calls.length = 0;
          await call(text).catch(() => undefined);
          // a push reads its file first, and a file whose id is not one name is an outcome with the error
          expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([]);
        }
      }
    }
  );

  test.each(shapes)(
    '$name: the table can see a leak: an id that is one name and not a system role sends a request that reaches no system role',
    async ({ call }) => {
      calls.length = 0;
      await call('a-custom-role').catch(() => undefined);
      expect(calls.length).toBeGreaterThan(0);
      expect(reaching()).toEqual([]);
    }
  );

  test('the reach check itself: a request for a padded, escaped or dotted spelling reaches the role, and a custom role does not', () => {
    const reachedBy = (method: string, url: string, body?: unknown) => {
      calls.length = 0;
      calls.push({ method, url, body });
      return reaching().length;
    };
    const base = 'https://openam-matrix.example.com/openidm/internal/role';
    expect(reachedBy('GET', `${base}/openidm-admin`)).toBe(1);
    expect(reachedBy('GET', `${base}/openidm-admin%20`)).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm%2Dadmin`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/x/../openidm-admin`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-admin;x`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/other`, { _id: ' openidm-admin' })).toBe(
      1
    );
    expect(
      reachedBy('PATCH', `${base}/other`, [
        { field: '/_id', value: 'platform-provisioning' },
      ])
    ).toBe(1);
    expect(
      reachedBy('PUT', `${base}/a-custom-role`, { _id: 'a-custom-role' })
    ).toBe(0);
    expect(reachedBy('PUT', `${base}/openidm-admin%20;x`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-adm\u0131n`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm\u2011admin`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-admin\u200b`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-ad\u006d\u0301in`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-admin\u1806`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm\u1160-admin`, {})).toBe(1);
    expect(reachedBy('PUT', `${base}/openidm-admin\u2065`, {})).toBe(1);
    expect(reachedBy('GET', `${base}?_queryFilter=true`)).toBe(0);
  });
});
