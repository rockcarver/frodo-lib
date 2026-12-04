/**
 * Unit tests for the id that the scope functions put into the path of a request.
 *
 * Run with:
 *
 *        npm run test:only src/ops/cloud/iga/IgaScopeOps.requestPath
 *
 * The scope functions do not check the id that they put into the path of a request: the request path guard that every
 * instance of the library has (`assertRequestPath`) refuses the request whose path leaves its route (a dot segment in any
 * spelling, a backslash, an escaped slash, a control character, a fragment, a URL that ends in a blank), at the first request
 * that carries the id. `readScope`, `exportScope` and `updateScope` are refused at their read (and `updateScope` at its write:
 * `updateRemote` goes on to the update when the read fails, and the update carries the same id), nothing is written and
 * nothing is created. `importScopes` sends the requests for the id of each scope of the file: a refused id is one failed item
 * and the other scopes of the file are imported. The refusal is a `RequestPathRefusedError` (code `REQUEST_PATH_REFUSED`)
 * whose message never holds the id; the error of the function wraps it and its first line names the id, as it always did.
 * What the guard does not catch (a slash that adds a segment, a query, a blank in the middle, an empty id) is listed in
 * `src/ops/RequestPathGaps.unit.test.ts`.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request, so the real api layer and the real ops layer run
 * through the `frodo` facade, and nothing here needs a tenant or a recording. The delete functions of scopes have their rows in
 * `src/ops/DeleteFunctions.requestPath.unit.test.ts`.
 */
import { jest } from '@jest/globals';
import { REQUEST_SEGMENT_ACCEPTED } from '../../../test/requestPathRows';

type Call = { method: string; url: string; body?: any };

/** the requests that the guard let through */
const calls: Call[] = [];
/** every request that a function tried to send, the refused ones too: `METHOD url` */
const attempts: string[] = [];

const HOST = 'https://openam-matrix.example.com/am';
const SCOPES = 'https://openam-matrix.example.com/iga/governance/scope';

/** the scope that the fake tenant holds under the id that a request names */
function scopeOf(id: string, description = 'the scope of the tenant') {
  return {
    id,
    name: `Scope ${id}`,
    description,
    status: 'active' as const,
    sourceCondition: { user: { version: 'v2', filter: {} } },
    targetCondition: {},
  };
}

function answer(call: Call): { data: unknown } {
  const id = call.url.slice(SCOPES.length + 1);
  switch (call.method) {
    case 'GET':
      // the id of a request for one scope is in the path; the request for the list has a query and no id
      return call.url.startsWith(`${SCOPES}?`) || id === ''
        ? {
            data: {
              result: [scopeOf('listed-one'), scopeOf('listed-two')],
              resultCount: 2,
              totalCount: 2,
            },
          }
        : { data: scopeOf(id) };
    case 'PUT':
    case 'POST':
      return { data: call.body };
    default:
      return { data: scopeOf(id) };
  }
}

function generate() {
  /** a request with a body (PUT and POST) records it; the second argument of the others is the configuration of the request */
  const record =
    (method: string, hasBody: boolean) =>
    async (url: string, second?: unknown): Promise<{ data: unknown }> => {
      const call: Call = { method, url, body: hasBody ? second : undefined };
      attempts.push(`${method} ${url}`);
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      calls.push(call);
      return answer(call);
    };
  return {
    get: record('GET', false),
    put: record('PUT', true),
    post: record('POST', true),
    patch: record('PATCH', true),
    delete: record('DELETE', false),
  };
}

jest.unstable_mockModule('../../../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const refusal = await import('../../../api/RequestPathRefusal');
const { default: FrodoLib } = await import('../../../lib/FrodoLib');
const { FrodoError } = await import('../../FrodoError');

const frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});
const scope = () => frodo.cloud.iga.scope;

/** a text that no message may hold: it makes the id of a test one that can be looked for */
const MARK = 'zz-marker';

/** ids that leave their route, each built around the marker, so that a message can be searched for it */
const MARKED = [
  `../${MARK}`,
  `../../${MARK}?y`,
  `${MARK}/..`,
  `${MARK}/../x`,
  `%2e%2e/${MARK}`,
  `..\\${MARK}`,
  `${MARK}%2fx`,
  `${MARK}\u0000`,
  `${MARK}\n`,
  `${MARK} `,
  `..;${MARK}`,
  `${MARK}#f`,
];
/** ids that leave their route whatever they are made of: they cannot hold the marker */
const BARE = [
  '..',
  '.',
  '%2e%2e',
  '.%2e',
  '..;x',
  '.;x',
  '.. ;x',
  '..%2f',
  '..\\x',
  'a%5cb',
  'a%00b',
  'a\u007fb',
  '#',
  '. ',
  ' .. ',
];

const FIRST_LINE =
  /^Error (reading|exporting|updating|importing|deleting) scope/;

/** the errors under an error, at any depth */
const causesOf = (error: any): any[] =>
  (error?.originalErrors ?? []).flatMap((cause: any) => [
    cause,
    ...causesOf(cause),
  ]);
/** the refusal of the guard that an error carries, with the checks that every refusal has to pass */
function refusalOf(error: any) {
  const found = causesOf(error).find(
    (cause) => cause instanceof refusal.RequestPathRefusedError
  );
  expect(found).toBeDefined();
  expect(found.code).toBe('REQUEST_PATH_REFUSED');
  // the refusal says which rule and never holds the id
  expect(found.message).toMatch(/^The request was not sent: /);
  expect(found.message).not.toContain(MARK);
  expect(found.getCombinedMessage()).not.toContain(MARK);
  return found;
}

const forceUpdateAtStart = frodo.state.getForceUpdate();

beforeEach(() => {
  calls.length = 0;
  attempts.length = 0;
});

afterEach(() => {
  // a test that turns the force update option on gives it back
  frodo.state.setForceUpdate(forceUpdateAtStart);
});

describe('the ids of the tests', () => {
  test('there are refused ids of both kinds', () => {
    expect(MARKED.length).toBeGreaterThan(0);
    expect(BARE).toContain('.');
    expect(BARE).toContain('..');
  });
});

const ONE_ID_FUNCTIONS: [string, (id: string) => Promise<unknown>][] = [
  ['readScope', (id) => scope().readScope(id)],
  ['exportScope', (id) => scope().exportScope(id)],
  [
    'updateScope',
    (id) => scope().updateScope(id, scopeOf('zion-a', 'as the caller has it')),
  ],
  [
    // no read comes before the write, so the guard is the only thing between the id and the PUT
    'updateScope with the force update option on',
    (id) => {
      frodo.state.setForceUpdate(true);
      return scope().updateScope(id, scopeOf('zion-a', 'as the caller has it'));
    },
  ],
];

describe.each(ONE_ID_FUNCTIONS)(
  '%s: an id that leaves its route is refused by the request path guard, and nothing is sent',
  (_name, call) => {
    test.each(MARKED)('%j', async (id) => {
      const error = await call(id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      // not one request reached the tenant: no read of the scope, no write
      expect(calls).toEqual([]);
      // the error of the function names what it was doing (and the id, as it always did); the refusal under it holds no id
      expect(error.message).toMatch(FIRST_LINE);
      refusalOf(error);
    });

    test.each(BARE)('%j', async (id) => {
      const error = await call(id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(calls).toEqual([]);
      expect(error.message).toMatch(FIRST_LINE);
      refusalOf(error);
    });
  }
);

describe('the first request that carries the id is refused, and what follows it is refused too', () => {
  test('readScope and exportScope try the read once and it is refused', async () => {
    await expect(scope().readScope('..')).rejects.toBeInstanceOf(FrodoError);
    await expect(scope().exportScope('..')).rejects.toBeInstanceOf(FrodoError);
    expect(attempts).toEqual([`GET ${SCOPES}/..`, `GET ${SCOPES}/..`]);
    expect(calls).toEqual([]);
  });

  test('updateScope: the read is refused, updateRemote goes on to the update, which carries the same id and is refused: nothing is written', async () => {
    const error = await scope()
      .updateScope('../x', scopeOf('zion-a', 'as the caller has it'))
      .then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

    expect(error).toBeInstanceOf(FrodoError);
    expect(attempts).toEqual([`GET ${SCOPES}/../x`, `PUT ${SCOPES}/../x`]);
    expect(calls).toEqual([]);
    refusalOf(error);
  });

  test('updateScope with the force update option on tries the write once and it is refused', async () => {
    frodo.state.setForceUpdate(true);

    await expect(
      scope().updateScope('../x', scopeOf('zion-a'))
    ).rejects.toBeInstanceOf(FrodoError);

    expect(attempts).toEqual([`PUT ${SCOPES}/../x`]);
    expect(calls).toEqual([]);
  });
});

describe('importScopes sends the requests for the id of every scope of the file', () => {
  const evil = (id: string) => ({ ...scopeOf(id), name: 'Evil scope' });
  const fileOf = (...scopes: ReturnType<typeof scopeOf>[]) => ({
    scope: Object.fromEntries(scopes.map((s) => [s.id, s])),
  });
  const good = () => scopeOf('zion-a', 'as the file has it');
  const requestsFor = (text: string) =>
    calls.filter((call) => call.url.includes(text));

  test.each([...MARKED, ...BARE])(
    'a refused id (%j) is one failed item: the guard refuses its read and its write, nothing is created, the other scope is imported',
    async (id) => {
      const errors: InstanceType<typeof FrodoError>[] = [];
      const results: unknown[] = [];

      const imported = await scope().importScopes(
        fileOf(evil(id), good()),
        undefined,
        undefined,
        (error, result) => {
          if (error) errors.push(error as InstanceType<typeof FrodoError>);
          else results.push(result);
        }
      );

      // one failed item, reported through the callback, and the one that is not refused is imported
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(FrodoError);
      expect(errors[0].message).toBe('Error importing scope Evil scope');
      refusalOf(errors[0]);
      expect(imported.map((s) => s.id)).toEqual(['zion-a']);
      expect(results).toHaveLength(1);
      // every request that was sent is about the scope that is not refused: a read, then a write
      expect(
        calls.map((call) => `${call.method} ${call.url.slice(SCOPES.length)}`)
      ).toEqual(['GET /zion-a', 'PUT /zion-a']);
      expect(requestsFor(MARK)).toEqual([]);
      // the refused scope was tried with a read and an update, and no create (a POST) followed: createFn is only for a scope that is not found
      const refusedAttempts = attempts.filter((a) => !a.includes('/zion-a'));
      expect(refusedAttempts).toHaveLength(2);
      expect(refusedAttempts.map((a) => a.split(' ')[0])).toEqual([
        'GET',
        'PUT',
      ]);
      expect(attempts.some((a) => a.startsWith('POST'))).toBe(false);
    }
  );

  test.each(MARKED)(
    'without a callback a refused id (%j) ends the import with that item error, before any request is sent',
    async (id) => {
      const error = await scope()
        .importScopes(fileOf(evil(id), good()))
        .then(
          () => undefined,
          (e: unknown) => e as InstanceType<typeof FrodoError>
        );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error importing scope Evil scope');
      refusalOf(error);
      expect(calls).toEqual([]);
    }
  );
});

describe('ids that are one name are sent, as they were', () => {
  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'readScope(%j) sends one request for that scope',
    async (id) => {
      const read = await scope().readScope(id);

      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        `GET ${SCOPES}/${id}`,
      ]);
      expect(read.id).toBe(id);
    }
  );

  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'exportScope(%j) reads that scope once',
    async (id) => {
      const exported = await scope().exportScope(id);

      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        `GET ${SCOPES}/${id}`,
      ]);
      expect(Object.keys(exported.scope)).toEqual([id]);
    }
  );

  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'updateScope(%j) reads that scope and writes it',
    async (id) => {
      const updated = await scope().updateScope(
        id,
        scopeOf(id, 'as the caller has it')
      );

      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        `GET ${SCOPES}/${id}`,
        `PUT ${SCOPES}/${id}`,
      ]);
      expect(updated.description).toBe('as the caller has it');
    }
  );

  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'updateScope(%j) with the force update option on writes without reading',
    async (id) => {
      frodo.state.setForceUpdate(true);

      const updated = await scope().updateScope(
        id,
        scopeOf(id, 'as the caller has it')
      );

      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        `PUT ${SCOPES}/${id}`,
      ]);
      expect(updated.description).toBe('as the caller has it');
    }
  );

  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'importScopes sends the requests for a scope whose id is %j',
    async (id) => {
      const imported = await scope().importScopes({
        scope: { [id]: scopeOf(id, 'as the file has it') },
      });

      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
        `GET ${SCOPES}/${id}`,
        `PUT ${SCOPES}/${id}`,
      ]);
      expect(imported.map((s) => s.id)).toEqual([id]);
    }
  );
});
