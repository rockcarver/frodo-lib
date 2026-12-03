/**
 * Unit tests for the id that the scope functions put into the path of a request.
 *
 * Run with:
 *
 *        npm run test:only src/ops/cloud/iga/IgaScopeOps.requestPath
 *
 * `readScope`, `exportScope` and `updateScope` refuse an id that is not one name (a slash, `..`, a query, an escape, a control
 * character, a blank at an end, an empty id, ...) before they send any request, the same as `deleteScope` does. `importScopes`
 * checks the id of each scope of the file: a refused id is one failed item, no request is sent for it, and the other scopes of
 * the file are imported. The error is a `FrodoError` whose message never holds the id.
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md
 * says what one name is (a safe segment); the rows that say it are shared with the test of `isRequestSegment`.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request, so the real api layer and the real ops layer run
 * through the `frodo` facade, and nothing here needs a tenant or a recording. The delete functions of scopes have their rows in
 * `src/ops/DeleteFunctions.requestPath.unit.test.ts`.
 */
import { jest } from '@jest/globals';
import {
  REQUEST_SEGMENT_ACCEPTED,
  REQUEST_SEGMENT_REFUSED,
} from '../../../test/requestPathRows';

type Call = { method: string; url: string; body?: any };

const calls: Call[] = [];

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

/** ids that are not one name, each built around the marker, so that a message can be searched for it */
const MARKED = [
  `${MARK}/x`,
  `${MARK}/`,
  `/${MARK}`,
  `../${MARK}`,
  `../../${MARK}?y`,
  `${MARK}/..`,
  `..\\${MARK}`,
  `${MARK}?_action=x`,
  `${MARK}#f`,
  `${MARK}%2fx`,
  `${MARK}\u0000`,
  `${MARK}\n`,
  `${MARK} `,
  ` ${MARK}`,
  `..;${MARK}`,
  `;${MARK}`,
];
/** ids that are not one name whatever they are made of: they cannot hold the marker */
const BARE = REQUEST_SEGMENT_REFUSED.map(([value]) => value);

/** What a refusal looks like: the fixed sentence of the helper, which says what the id is and never holds it. */
const REFUSAL = /^The scope id is not one name /;

const forceUpdateAtStart = frodo.state.getForceUpdate();

beforeEach(() => {
  calls.length = 0;
});

afterEach(() => {
  // a test that turns the force update option on gives it back
  frodo.state.setForceUpdate(forceUpdateAtStart);
});

describe('the ids of the tests', () => {
  test('there are refused ids of both kinds', () => {
    expect(MARKED.length).toBeGreaterThan(0);
    expect(BARE).toContain('');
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
    // no read comes before the write, so the check of the id is the only guard before the PUT
    'updateScope with the force update option on',
    (id) => {
      frodo.state.setForceUpdate(true);
      return scope().updateScope(id, scopeOf('zion-a', 'as the caller has it'));
    },
  ],
];

describe.each(ONE_ID_FUNCTIONS)(
  '%s refuses an id that is not one name, before any request',
  (_name, call) => {
    test.each(MARKED)('%j', async (id) => {
      const error = await call(id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      // not one request: no read of the scope, no write
      expect(calls).toEqual([]);
      // the message says what the id has to be and never holds it, nor does an error that it wraps
      expect(error.message).toMatch(REFUSAL);
      expect(error.message).not.toContain(MARK);
      expect(error.getCombinedMessage()).not.toContain(MARK);
      expect(error.code).toBeUndefined();
    });

    test.each(BARE)('%j', async (id) => {
      const error = await call(id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(calls).toEqual([]);
      expect(error.message).toMatch(REFUSAL);
    });
  }
);

describe('an empty id is not the list of scopes', () => {
  test('readScope("") sends nothing and does not return the list', async () => {
    const result = await scope()
      .readScope('')
      .then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      );

    expect(calls).toEqual([]);
    expect(result).not.toHaveProperty('value');
    expect((result as { error: unknown }).error).toBeInstanceOf(FrodoError);
  });

  test('exportScope("") sends nothing and exports nothing', async () => {
    await expect(scope().exportScope('')).rejects.toThrow(REFUSAL);
    expect(calls).toEqual([]);
  });
});

describe('importScopes checks the id of every scope of the file', () => {
  const evil = (id: string) => ({ ...scopeOf(id), name: 'Evil scope' });
  const fileOf = (...scopes: ReturnType<typeof scopeOf>[]) => ({
    scope: Object.fromEntries(scopes.map((s) => [s.id, s])),
  });
  const good = () => scopeOf('zion-a', 'as the file has it');
  const requestsFor = (text: string) =>
    calls.filter((call) => call.url.includes(text));

  test.each([...MARKED, ...BARE])(
    'a refused id (%j) is one failed item: no request for it, the other scope is imported',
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
      expect(errors[0].originalErrors[0].message).toMatch(REFUSAL);
      expect(errors[0].getCombinedMessage()).not.toContain(MARK);
      expect(imported.map((s) => s.id)).toEqual(['zion-a']);
      expect(results).toHaveLength(1);
      // every request is about the scope that is not refused: a read, then a write
      expect(
        calls.map((call) => `${call.method} ${call.url.slice(SCOPES.length)}`)
      ).toEqual(['GET /zion-a', 'PUT /zion-a']);
      expect(requestsFor(MARK)).toEqual([]);
    }
  );

  test.each(MARKED)(
    'without a callback a refused id (%j) ends the import with that item error, before any request',
    async (id) => {
      const error = await scope()
        .importScopes(fileOf(evil(id), good()))
        .then(
          () => undefined,
          (e: unknown) => e as InstanceType<typeof FrodoError>
        );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error importing scope Evil scope');
      expect(error.originalErrors[0].message).toMatch(REFUSAL);
      expect(error.getCombinedMessage()).not.toContain(MARK);
      expect(calls).toEqual([]);
    }
  );

  test('a scope of the file without an id is refused too', async () => {
    const errors: string[] = [];
    const noId = { ...scopeOf('x'), id: undefined as unknown as string };

    await scope().importScopes(
      { scope: { missing: noId } },
      undefined,
      undefined,
      (error) => {
        if (error) errors.push(error.getCombinedMessage());
      }
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/The scope id is not one name /);
    expect(calls).toEqual([]);
  });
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
