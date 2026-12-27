/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.withoutRequest
 *
 * `withoutRequest` (`src/ops/internal/FileSetEngine.ts`): the copy of an error that a push or a merge keeps in an outcome, without the
 * request that failed. The rows for the error of axios and for a `FrodoError` are in `FileSetEngine.realmList.unit.test.ts`; these
 * are the rows for every other error, the errors of a reader that is not the library's own: an error that holds a `cause`, a plain
 * error that holds a `config`, a `request` or a `response`, the error of an HTTP client of another library, and an
 * `AggregateError` of them. A value is planted in each place that a request can leave one (a header, the body, the authorization
 * of the config, the request, the cause, the data of the answer, other members) and every text that a caller can reach from the
 * copy is searched for it.
 *
 * Hermetic: made-up errors and files, a reader over memory, a state with a made-up host, no tenant, no recording.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
import {
  chainOf,
  newState,
  reachableTextOf,
  readerOf,
} from '../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  mergeAndWriteList,
  mergeAndWriteRealmList,
  mergeAndWriteSingleton,
  mergeSingleton,
  readAndSplitRealmList,
  realmsOfTree,
  withoutRequest,
  type RealmSpecOf,
} from './FileSetEngine';
import {
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  type ObjectFolderSpec,
} from './ObjectFolderEngine';

/** What a test plants, one value for each place that a request can leave a value in. A test looks for them in what a caller can reach. */
const PLANTED = {
  header: 'planted-header-3b1c',
  body: 'planted-body-7e2d',
  configAuth: 'planted-config-auth-9f41',
  request: 'planted-request-5a60',
  cause: 'planted-cause-c8d2',
  answer: 'planted-response-data-1e77',
  other: 'planted-other-member-d430',
  hidden: 'planted-hidden-member-b7a3',
  symbol: 'planted-symbol-key-4c19',
} as const;
const PLACES = Object.keys(PLANTED) as (keyof typeof PLANTED)[];

/**
 * Everything that a caller can reach of a value, as text: the way it prints with every field (`util.inspect`, with hidden members and
 * ten levels), the way it serializes (guarded: a value that cannot be serialized gives no text), and a walk over every member
 * including those that are not enumerable.
 * @param {unknown} value what a caller gets
 * @returns {string} all of it
 */
function everythingReachableOf(value: unknown): string {
  let serialized = '';
  try {
    serialized = JSON.stringify(value) ?? '';
  } catch {
    serialized = '';
  }
  return [
    inspect(value, { showHidden: true, depth: 10 }),
    serialized,
    reachableTextOf(value),
  ].join('\n');
}

/**
 * The places of the planted values that a caller can reach in a value.
 * @param {unknown} value what a caller gets
 * @returns {string[]} the places, in the order of PLANTED; none when nothing planted is reachable
 */
function plantedIn(value: unknown): string[] {
  const text = everythingReachableOf(value);
  return PLACES.filter((place) => text.includes(PLANTED[place]));
}

/** The request that failed, as the error of an HTTP client holds it: a value in every place. */
const failedRequest = () => ({
  config: {
    url: 'https://openam-matrix.example.com/am/json/x',
    method: 'get',
    headers: { Authorization: `Bearer ${PLANTED.configAuth}` },
    data: JSON.stringify({ jwkSet: PLANTED.body }),
  },
  request: {
    method: 'GET',
    _header: `GET /x HTTP/1.1\r\nx-api-key: ${PLANTED.header}\r\nAuthorization: Bearer ${PLANTED.request}`,
    headers: { 'x-api-key': PLANTED.header },
    body: PLANTED.body,
  },
  response: {
    status: 403,
    statusText: 'Forbidden',
    data: { error: PLANTED.answer },
    headers: { 'set-cookie': PLANTED.header },
  },
});

/** An error of axios, as a reader over axios would give it, with a `cause` of its own that holds a request in turn. */
const axiosLike = () =>
  Object.assign(new Error('Request failed with status code 401'), {
    name: 'AxiosError',
    isAxiosError: true,
    code: 'ERR_BAD_REQUEST',
    ...failedRequest(),
    response: { ...failedRequest().response, status: 401 },
    cause: Object.assign(new Error('socket hang up'), {
      config: { headers: { Authorization: PLANTED.cause } },
    }),
  });

/** An `Error` whose `cause` is the error of axios. */
const withCause = () => {
  const error = Object.assign(
    new Error('the store could not be read', { cause: axiosLike() }),
    {
      code: 'E_STORE',
      status: 503,
      options: { token: PLANTED.other },
    }
  );
  // a `config` and a `request` that are not enumerable: no copy of the enumerable members finds them
  Object.defineProperty(error, 'config', {
    value: { headers: { Authorization: `Bearer ${PLANTED.hidden}` } },
    enumerable: false,
  });
  Object.defineProperty(error, 'request', {
    value: { _header: `Authorization: Bearer ${PLANTED.hidden}` },
    enumerable: false,
  });
  return error;
};

/** A plain `Error` that holds a `config`, a `request` and a `response`, and members of its own. */
const withRequestMembers = () =>
  Object.assign(new Error('the store refused the read'), {
    code: 'E_REFUSED',
    ...failedRequest(),
    cause: new Error('inner', { cause: { headers: { x: PLANTED.cause } } }),
    headers: { authorization: PLANTED.header },
    body: PLANTED.body,
    params: { access_token: PLANTED.other },
    url: `https://store.example.com/x?access_token=${PLANTED.other}`,
    // the body of the answer, as the error of an HTTP client of another library holds it
    data: { echoed: PLANTED.other },
    [Symbol('planted')]: PLANTED.symbol,
  });

/** The error of an HTTP client of another library (the shape of an Octokit `RequestError`): a class of its own with the status and the request. */
class RequestError extends Error {
  status: number;
  request: unknown;
  response: unknown;
  constructor(
    message: string,
    status: number,
    options: { request: unknown; response: unknown }
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.request = options.request;
    this.response = options.response;
  }
}
const octokitLike = () =>
  Object.assign(
    new RequestError('Not Found', 404, {
      request: {
        method: 'GET',
        url: 'https://api.example.com/repos/x/y',
        headers: {
          authorization: `token ${PLANTED.configAuth}`,
          'x-api-key': PLANTED.header,
        },
        body: PLANTED.body,
        request: { hook: PLANTED.request },
      },
      response: {
        url: 'https://api.example.com/repos/x/y',
        status: 404,
        headers: { 'set-cookie': PLANTED.header },
        data: { message: 'Not Found', detail: PLANTED.answer },
      },
    }),
    {
      code: 'E_NOT_FOUND',
      cause: new Error('inner', { cause: { headers: { x: PLANTED.cause } } }),
      other: PLANTED.other,
      [Symbol('planted')]: PLANTED.symbol,
    }
  );

/**
 * An `AggregateError` of the other shapes and of a `FrodoError` that wraps an error, with members of its own. It holds no error of axios:
 * that copy keeps the answer of the server, as it always did, and a test of it is below.
 */
const aggregated = () => {
  const error = Object.assign(
    new AggregateError(
      [
        withCause(),
        withRequestMembers(),
        octokitLike(),
        new FrodoError('wrapped', withRequestMembers()),
      ],
      'several reads failed',
      { cause: { headers: { x: PLANTED.cause } } }
    ),
    {
      code: 'E_MANY',
      status: 207,
      ...failedRequest(),
      response: { ...failedRequest().response, status: 207 },
      other: PLANTED.other,
      [Symbol('planted')]: PLANTED.symbol,
    }
  );
  Object.defineProperty(error, 'details', {
    value: { token: PLANTED.hidden },
    enumerable: false,
  });
  return error;
};

type Shape = {
  label: string;
  make: () => Error;
  expected: { name: string; message: string; code?: string; status: number };
  /** The places that only this shape plants a value in, besides the common ones. */
  also: (keyof typeof PLANTED)[];
};

const SHAPES: Shape[] = [
  {
    label: 'an Error whose cause is an error of axios',
    make: withCause,
    expected: {
      name: 'Error',
      message: 'the store could not be read',
      code: 'E_STORE',
      status: 503,
    },
    also: ['hidden'],
  },
  {
    label: 'a plain Error with a config, a request and a response',
    make: withRequestMembers,
    expected: {
      name: 'Error',
      message: 'the store refused the read',
      code: 'E_REFUSED',
      status: 403,
    },
    also: ['symbol'],
  },
  {
    label:
      'an error of the Octokit shape (a class of its own, with the request)',
    make: octokitLike,
    expected: {
      name: 'HttpError',
      message: 'Not Found',
      code: 'E_NOT_FOUND',
      status: 404,
    },
    also: ['symbol'],
  },
  {
    label: 'an AggregateError of those',
    make: aggregated,
    expected: {
      name: 'AggregateError',
      message: 'several reads failed',
      code: 'E_MANY',
      status: 207,
    },
    also: ['hidden', 'symbol'],
  },
];

/** The members that a copy of an error that is not an error of axios may have, and no other. */
const ALLOWED = [
  'code',
  'httpTransactionId',
  'message',
  'name',
  'stack',
  'status',
];

describe('withoutRequest: an error that is not an error of axios and not a FrodoError', () => {
  describe.each(SHAPES)('$label', ({ make, expected, also }) => {
    it('holds the planted values before the copy, so that the search for them proves something', () => {
      expect(plantedIn(make())).toEqual(
        expect.arrayContaining([
          'header',
          'body',
          'configAuth',
          'cause',
          'answer',
          'other',
          ...also,
        ])
      );
    });

    it('is a copy that holds none of them, in what it prints, what it serializes and what can be walked', () => {
      const original = make();

      const copy = withoutRequest(original);

      expect(copy).toBeInstanceOf(Error);
      expect(copy).not.toBe(original);
      expect(plantedIn(copy)).toEqual([]);
    });

    it('keeps the name, the message, the code and the status', () => {
      const original = make();

      const copy = withoutRequest(original) as Error & {
        code?: string;
        status?: number;
      };

      expect(copy.name).toBe(expected.name);
      expect(copy.message).toBe(expected.message);
      expect(copy.code).toBe(expected.code);
      expect(copy.status).toBe(expected.status);
      expect(copy.stack).toBe(original.stack);
    });

    it('holds the name as an own member that is enumerable, so that it shows in Object.keys and in JSON (a difference from the error that was handed on before)', () => {
      const copy = withoutRequest(make());

      expect(Object.keys(copy)).toContain('name');
      expect(JSON.parse(JSON.stringify(copy)).name).toBe(expected.name);
    });

    it('drops the config, the request, the response and the cause, and every member that is not on the allow list', () => {
      const copy = withoutRequest(make());

      const names = Object.getOwnPropertyNames(copy).filter(
        (name) => name !== 'errors'
      );
      expect(names.filter((name) => !ALLOWED.includes(name))).toEqual([]);
      for (const dropped of [
        'config',
        'request',
        'response',
        'cause',
        'headers',
        'body',
        'options',
        'params',
        'url',
        'data',
        'details',
        'other',
      ]) {
        expect(copy).not.toHaveProperty(dropped);
      }
      expect(Reflect.ownKeys(copy).some((key) => typeof key === 'symbol')).toBe(
        false
      );
    });

    it('does not change the error that was passed in, and does not call the constructor of its class', () => {
      const original = make();
      const before = plantedIn(original);
      const members = Object.getOwnPropertyNames(original);

      withoutRequest(original);

      expect(plantedIn(original)).toEqual(before);
      expect(Object.getOwnPropertyNames(original)).toEqual(members);
    });

    it('is the copy of the copy: a second pass changes nothing', () => {
      const once = withoutRequest(make()) as Error & {
        code?: string;
        status?: number;
      };

      const twice = withoutRequest(once) as Error & {
        code?: string;
        status?: number;
      };

      expect(twice).not.toBe(once);
      expect([twice.name, twice.message, twice.code, twice.status]).toEqual([
        once.name,
        once.message,
        once.code,
        once.status,
      ]);
      expect(plantedIn(twice)).toEqual([]);
    });
  });

  describe('where the status comes from', () => {
    const status = (error: Error) =>
      (withoutRequest(error) as Error & { status?: number }).status;

    it('is the status of the error, then its statusCode, then the status of its response; only a number counts', () => {
      expect(
        status(
          Object.assign(new Error('x'), {
            status: 404,
            statusCode: 500,
            response: { status: 502 },
          })
        )
      ).toBe(404);
      expect(
        status(
          Object.assign(new Error('x'), {
            statusCode: 500,
            response: { status: 502 },
          })
        )
      ).toBe(500);
      expect(
        status(Object.assign(new Error('x'), { response: { status: 502 } }))
      ).toBe(502);
      expect(
        status(
          Object.assign(new Error('x'), {
            status: '404',
            statusCode: '500',
            response: { status: '502' },
          })
        )
      ).toBeUndefined();
      expect(status(new Error('x'))).toBeUndefined();
    });

    it('is the code when it is a text or a number, and nothing when it is anything else', () => {
      const code = (value: unknown) =>
        (
          withoutRequest(
            Object.assign(new Error('x'), { code: value })
          ) as Error & { code?: unknown }
        ).code;

      expect(code('ECONNRESET')).toBe('ECONNRESET');
      expect(code(404)).toBe(404);
      expect(code({ planted: PLANTED.other })).toBeUndefined();
      expect(code(true)).toBeUndefined();
    });

    it('is the transaction id when it is a text', () => {
      const id = (value: unknown) =>
        (
          withoutRequest(
            Object.assign(new Error('x'), { httpTransactionId: value })
          ) as Error & { httpTransactionId?: unknown }
        ).httpTransactionId;

      expect(id('transaction-1')).toBe('transaction-1');
      expect(id({ planted: PLANTED.other })).toBeUndefined();
    });
  });

  describe('an AggregateError', () => {
    it('is copied with the copies of its errors, each one as the error of its shape is copied', () => {
      const copy = withoutRequest(aggregated()) as AggregateError;

      expect(copy).toBeInstanceOf(AggregateError);
      expect(copy.errors).toHaveLength(4);
      const [withCauseCopy, plainCopy, octokitCopy, frodoCopy] =
        copy.errors as (Error & { code?: string; status?: number })[];
      expect([
        withCauseCopy.message,
        withCauseCopy.code,
        withCauseCopy.status,
      ]).toEqual(['the store could not be read', 'E_STORE', 503]);
      expect([plainCopy.message, plainCopy.code, plainCopy.status]).toEqual([
        'the store refused the read',
        'E_REFUSED',
        403,
      ]);
      expect([
        octokitCopy.name,
        octokitCopy.message,
        octokitCopy.status,
      ]).toEqual(['HttpError', 'Not Found', 404]);
      for (const member of [withCauseCopy, plainCopy, octokitCopy]) {
        expect(
          Object.getOwnPropertyNames(member).filter(
            (name) => !ALLOWED.includes(name)
          )
        ).toEqual([]);
      }
      expect(frodoCopy).toBeInstanceOf(FrodoError);
      expect(frodoCopy.message).toBe('wrapped');
      expect(plantedIn(copy)).toEqual([]);
    });

    it('copies the error of axios that it holds as that error is always copied: the answer of the server stays, the request, the headers of the request and the cause do not', () => {
      const copy = withoutRequest(
        new AggregateError([axiosLike(), withCause()], 'two')
      ) as AggregateError;

      const [axiosCopy, other] = copy.errors as Error[];
      expect(axiosCopy).toMatchObject({
        name: 'AxiosError',
        isAxiosError: true,
        status: 401,
        config: {
          url: 'https://openam-matrix.example.com/am/json/x',
          method: 'get',
          headers: {},
        },
        response: {
          status: 401,
          data: { error: PLANTED.answer },
          headers: { 'set-cookie': PLANTED.header },
        },
      });
      expect(axiosCopy).not.toHaveProperty('request');
      expect(axiosCopy).not.toHaveProperty('cause');
      // what the answer of the server holds is what stays of the planted values, and only there
      expect(plantedIn(axiosCopy)).toEqual(['header', 'answer']);
      expect(plantedIn(other)).toEqual([]);
    });

    it('copies an AggregateError inside an AggregateError, and a FrodoError that holds one', () => {
      const inner = new AggregateError([withRequestMembers()], 'inner many');
      const outer = new AggregateError([inner], 'outer many');

      const copy = withoutRequest(
        new FrodoError('wrapper', outer)
      ) as FrodoError;

      const outerCopy = copy.originalErrors[0] as AggregateError;
      expect(outerCopy).toBeInstanceOf(AggregateError);
      const innerCopy = outerCopy.errors[0] as AggregateError;
      expect(innerCopy).toBeInstanceOf(AggregateError);
      expect(innerCopy.message).toBe('inner many');
      expect((innerCopy.errors[0] as Error).message).toBe(
        'the store refused the read'
      );
      expect(plantedIn(copy)).toEqual([]);
    });

    it('gives an empty list of errors when what it holds is not a list, and a list of errors for what is not an error in it', () => {
      const notAList = new AggregateError([], 'not a list');
      Object.defineProperty(notAList, 'errors', { value: 'a text' });
      const mixed = new AggregateError(
        [
          'text',
          null,
          undefined,
          7,
          Symbol('s'),
          { toString: () => PLANTED.other },
        ],
        'mixed'
      );

      expect((withoutRequest(notAList) as AggregateError).errors).toEqual([]);
      const copy = withoutRequest(mixed) as AggregateError;
      expect(copy.errors.map((member) => (member as Error).message)).toEqual([
        'text',
        'null',
        'undefined',
        '7',
        'Symbol(s)',
        PLANTED.other,
      ]);
      expect(copy.errors.every((member) => member instanceof Error)).toBe(true);
    });
  });

  describe('a FrodoError that wraps such an error', () => {
    it('holds the copy of it: its status stays on the wrapper, and what the answer said is not copied to the wrapper', () => {
      const original = new FrodoError(
        'Error reading file x.json',
        withRequestMembers()
      );
      expect(original.httpStatus).toBe(403);
      expect(original.httpErrorText).toBe(PLANTED.answer);

      const copy = withoutRequest(original) as FrodoError;

      expect(copy).toBeInstanceOf(FrodoError);
      expect(copy).not.toBe(original);
      expect(copy.httpStatus).toBe(403);
      expect(copy.httpCode).toBe('E_REFUSED');
      expect(copy.httpErrorText).toBeNull();
      expect(copy.originalErrors[0]).not.toBe(original.originalErrors[0]);
      expect(copy.originalErrors[0].message).toBe('the store refused the read');
      expect(plantedIn(copy)).toEqual([]);
      expect(plantedIn(copy.getCombinedMessage())).toEqual([]);
    });

    it('keeps no status when the wrapper had none', () => {
      const copy = withoutRequest(
        new FrodoError('wrapper', new Error('plain'))
      ) as FrodoError;

      expect(copy.httpStatus).toBeNull();
    });

    it('copies nothing that the answer said to the wrapper: not its message, detail, error text, reason or description', () => {
      const answered = Object.assign(new Error('refused'), {
        code: 'E_REFUSED',
        response: {
          status: 403,
          data: {
            message: PLANTED.answer,
            detail: PLANTED.answer,
            error: PLANTED.answer,
            reason: PLANTED.answer,
            error_description: PLANTED.answer,
          },
        },
      });
      const original = new FrodoError('wrapper', answered);
      const fields = [
        'httpMessage',
        'httpDetail',
        'httpErrorText',
        'httpErrorReason',
        'httpDescription',
      ] as const;
      for (const field of fields) {
        expect(original[field]).toBe(PLANTED.answer);
      }

      const copy = withoutRequest(original) as FrodoError;

      expect(copy.httpStatus).toBe(403);
      for (const field of fields) {
        expect(copy[field]).toBeNull();
      }
      expect(plantedIn(copy)).toEqual([]);
    });

    it.each([
      [
        'in the status of the answer of the error that it wraps',
        () =>
          new FrodoError(
            'wrapper',
            Object.assign(new Error('refused'), {
              response: { status: PLANTED.other, data: {} },
            })
          ),
      ],
      [
        'in the status of the wrapper itself',
        () =>
          Object.assign(new FrodoError('wrapper', new Error('plain')), {
            httpStatus: PLANTED.other,
          }),
      ],
    ])(
      'keeps no status that is not a number: a text %s is not kept',
      (_where, make) => {
        const original = make();
        expect(original.httpStatus).toBe(PLANTED.other);

        const copy = withoutRequest(original) as FrodoError;

        expect(copy.httpStatus).toBeNull();
        expect(plantedIn(copy)).toEqual([]);
      }
    );

    it('keeps a number that was set on the wrapper by hand (the error handed on before had no status of its own to keep)', () => {
      const original = Object.assign(
        new FrodoError('wrapper', new Error('plain')),
        { httpStatus: 500 }
      );

      const copy = withoutRequest(original) as FrodoError;

      expect(copy.httpStatus).toBe(500);
    });
  });
});

describe('withoutRequest: it does not throw and does not hang, whatever it is given', () => {
  it('copies an error whose members throw when they are read, with what can be read, and the text of the thrown error is nowhere', () => {
    const hostile = Object.assign(new Error('can be read'), {
      code: 'E_X',
      status: 502,
    });
    const members = [
      'name',
      'stack',
      'status',
      'statusCode',
      'response',
      'errors',
      'cause',
      'config',
      'request',
      'httpTransactionId',
      'isAxiosError',
    ];
    for (const member of members) {
      Object.defineProperty(hostile, member, {
        configurable: true,
        get() {
          throw new Error(PLANTED.other);
        },
      });
    }

    const copy = withoutRequest(hostile) as Error & {
      code?: string;
      status?: number;
    };

    expect(copy).toBeInstanceOf(Error);
    expect(copy.message).toBe('can be read');
    expect(copy.code).toBe('E_X');
    expect(copy.status).toBeUndefined();
    expect(plantedIn(copy)).toEqual([]);
  });

  it('copies an error whose message throws, with no message', () => {
    const hostile = new Error('x');
    Object.defineProperty(hostile, 'message', {
      get() {
        throw new Error(PLANTED.other);
      },
    });

    const copy = withoutRequest(hostile);

    expect(copy.message).toBe('');
    expect(plantedIn(copy)).toEqual([]);
  });

  it('copies an error whose name throws, whose class would be told by the name (axios)', () => {
    const hostile = Object.assign(new Error('x'), { ...failedRequest() });
    Object.defineProperty(hostile, 'name', {
      get() {
        throw new Error(PLANTED.other);
      },
    });

    const copy = withoutRequest(hostile);

    expect(copy.message).toBe('x');
    expect(plantedIn(copy)).toEqual([]);
  });

  it('copies a frozen error, and leaves it frozen', () => {
    const frozen = Object.freeze(
      Object.assign(new Error('frozen'), {
        code: 'E_FROZEN',
        ...failedRequest(),
      })
    );

    const copy = withoutRequest(frozen) as Error & {
      code?: string;
      status?: number;
    };

    expect(copy.message).toBe('frozen');
    expect(copy.code).toBe('E_FROZEN');
    expect(copy.status).toBe(403);
    expect(plantedIn(copy)).toEqual([]);
    expect(Object.isFrozen(frozen)).toBe(true);
  });

  it('copies an error whose cause is itself, or the one that has it as its cause, and holds no cause', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    Object.defineProperty(a, 'cause', { value: b });
    Object.defineProperty(b, 'cause', { value: a });

    expect((withoutRequest(a) as Error).message).toBe('a');
    expect(withoutRequest(a)).not.toHaveProperty('cause');
    expect(withoutRequest(b)).not.toHaveProperty('cause');
  });

  it('copies an error of a class whose constructor throws or has a side effect, and never calls the constructor', () => {
    let calls = 0;
    let armed = false;
    class Strict extends Error {
      constructor(message: string, options: { token: string }) {
        calls += 1;
        if (armed) throw new Error(PLANTED.other);
        super(message);
        Object.assign(this, { options });
      }
    }
    const error = new Strict('strict', { token: PLANTED.other });
    armed = true;
    calls = 0;

    const copy = withoutRequest(error);

    expect(calls).toBe(0);
    expect(copy).not.toBeInstanceOf(Strict);
    expect(copy.message).toBe('strict');
    expect(plantedIn(copy)).toEqual([]);
  });

  it('copies an error that is a proxy whose every read throws, and one that is revoked is not an error', () => {
    const reading = new Proxy(new Error('proxied'), {
      get() {
        throw new Error(PLANTED.other);
      },
      ownKeys() {
        throw new Error(PLANTED.other);
      },
      getOwnPropertyDescriptor() {
        throw new Error(PLANTED.other);
      },
    });
    const { proxy: revoked, revoke } = Proxy.revocable(
      new Error('revoked'),
      {}
    );
    revoke();

    expect(withoutRequest(reading)).toBeInstanceOf(Error);
    expect(plantedIn(withoutRequest(reading))).toEqual([]);
    expect(withoutRequest(revoked)).toBeInstanceOf(Error);
  });

  it.each([
    ['a text', 'failed', 'failed'],
    ['a number', 42, '42'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
    ['a Symbol', Symbol('thrown'), 'Symbol(thrown)'],
    ['a BigInt', 10n, '10'],
    ['an object', { token: PLANTED.other }, '[object Object]'],
    ['an array', ['a', 'b'], 'a,b'],
  ])(
    'writes %s that is thrown as the message of an error, and nothing of what it holds',
    (_label, thrown, message) => {
      const copy = withoutRequest(thrown);

      expect(copy).toBeInstanceOf(Error);
      expect(copy.message).toBe(message);
      expect(plantedIn(copy)).toEqual([]);
    }
  );

  it('writes a thrown value that cannot be written as text as a sentence that holds nothing of the value', () => {
    const throwing = {
      toString() {
        throw new Error(PLANTED.other);
      },
    };
    const sentence =
      'A value that is not an error was thrown, and it cannot be written as text';
    const { proxy: revoked, revoke } = Proxy.revocable({}, {});
    revoke();

    for (const thrown of [
      throwing,
      Object.create(null),
      revoked,
      {
        [Symbol.toPrimitive]: () => {
          throw new Error(PLANTED.other);
        },
      },
    ]) {
      const copy = withoutRequest(thrown);
      expect(copy).toBeInstanceOf(Error);
      expect(copy.message).toBe(sentence);
      expect(plantedIn(copy)).toEqual([]);
    }
  });

  it('writes a thrown object that gives a text for itself as that text, as a thrown text is written: it is what the thrower said', () => {
    expect(
      withoutRequest({ toString: () => 'what the value says' }).message
    ).toBe('what the value says');
  });

  describe('errors that hold errors', () => {
    it('stops at twelve errors deep, copies the error there without the errors that it holds, and never hands on an error of the chain', () => {
      let chain: Error = Object.assign(new Error('bottom'), failedRequest());
      for (let level = 0; level < 20; level += 1) {
        chain = new FrodoError(`level ${level}`, chain);
      }
      const original = chain;

      const copy = withoutRequest(original);

      const walk = chainOf(copy) as Error[];
      expect(walk.length).toBeLessThan(21);
      expect(walk[0].message).toBe('level 19');
      expect(walk.every((error) => !chainOf(original).includes(error))).toBe(
        true
      );
      expect(plantedIn(copy)).toEqual([]);
      expect(walk.at(-1)?.message).toBe('level 6');
    });

    it('copies a chain of the depth that it is told to start at: at twelve it still holds the errors, at thirteen it does not', () => {
      const error = Object.assign(new Error('deep'), failedRequest());
      const wrapper = () => new FrodoError('wrapper', error);

      const atTwelve = withoutRequest(wrapper(), 12) as FrodoError;
      const atThirteen = withoutRequest(wrapper(), 13);

      expect(atTwelve).toBeInstanceOf(FrodoError);
      expect(atTwelve.originalErrors[0].message).toBe('deep');
      expect(atThirteen).not.toBeInstanceOf(FrodoError);
      expect(atThirteen.message).toBe('wrapper');
      expect(plantedIn(atTwelve)).toEqual([]);
      expect(plantedIn(atThirteen)).toEqual([]);
    });

    it('copies an error of axios that is deeper than twelve errors as the allow-list copy, not as it is', () => {
      let chain: Error = axiosLike();
      for (let level = 0; level < 13; level += 1) {
        chain = new FrodoError(`level ${level}`, chain);
      }

      const copy = withoutRequest(chain);

      expect(plantedIn(copy)).toEqual([]);
      const bottom = chainOf(copy).at(-1) as Error & { status?: number };
      expect(bottom.name).toBe('AxiosError');
      expect(bottom.status).toBe(401);
      expect(bottom).not.toHaveProperty('config');
    });

    it('makes a new copy for each call, and the second follows a change of the error (nothing is kept between two calls)', () => {
      const error = new Error('first');

      const one = withoutRequest(error);
      error.message = 'second';
      const two = withoutRequest(error);

      expect(two).not.toBe(one);
      expect(one.message).toBe('first');
      expect(two.message).toBe('second');
    });

    it('copies a FrodoError that holds itself, and an AggregateError that holds itself', () => {
      const frodo = new FrodoError('loop', new Error('inner'));
      frodo.originalErrors.push(frodo);
      const aggregate = new AggregateError([], 'loop');
      aggregate.errors.push(aggregate, aggregate);

      const frodoCopy = withoutRequest(frodo) as FrodoError;
      const aggregateCopy = withoutRequest(aggregate) as AggregateError;

      expect(frodoCopy.originalErrors).toHaveLength(2);
      expect(frodoCopy.originalErrors[1]).not.toBe(frodoCopy);
      expect(frodoCopy.originalErrors[1].message).toBe('loop');
      // the error that holds itself is copied once more, without the errors that it holds
      expect(frodoCopy.originalErrors[1]).not.toBeInstanceOf(FrodoError);
      expect(aggregateCopy.errors).toHaveLength(2);
      expect(aggregateCopy.errors[0]).not.toBe(aggregateCopy);
      expect((aggregateCopy.errors[0] as Error).message).toBe('loop');
      expect(aggregateCopy.errors[0]).not.toBeInstanceOf(AggregateError);
    });

    it('copies an error that many errors hold once, however many hold it: a chain with ten errors at each of six levels is six copies and not a million', () => {
      const bottom = Object.assign(new Error('bottom'), failedRequest());
      let level: Error = bottom;
      for (let depth = 0; depth < 6; depth += 1) {
        level = new AggregateError(
          Array.from({ length: 10 }, () => level),
          `level ${depth}`
        );
      }
      let copy!: AggregateError;
      const ms = leastCpuMilliseconds(() => {
        copy = withoutRequest(level) as AggregateError;
      }, 2000);

      expect(ms).toBeLessThan(2000);
      let walked: Error = copy;
      for (let depth = 5; depth >= 0; depth -= 1) {
        const { errors } = walked as AggregateError;
        expect(errors).toHaveLength(10);
        expect(new Set(errors).size).toBe(1);
        walked = errors[0] as Error;
      }
      expect(walked.message).toBe('bottom');
      expect(plantedIn(walked)).toEqual([]);
    });
  });
});

describe('withoutRequest: the work is bounded for a list of errors', () => {
  /** An `AggregateError` whose `errors` is the list, which the constructor of the class cannot take when it is hostile. */
  const aggregateOf = (list: unknown): AggregateError => {
    const aggregate = new AggregateError([], 'listed');
    Object.defineProperty(aggregate, 'errors', { value: list });
    return aggregate;
  };
  const frodoOf = (list: unknown): FrodoError => {
    const frodo = new FrodoError('listed', new Error('first'));
    frodo.originalErrors = list as Error[];
    return frodo;
  };
  /** Errors with a stack that is set, so that the many copies of a test do not each format a stack (which is slow under a loaded machine). */
  const plain = (message: string): Error =>
    Object.defineProperty(new Error(message), 'stack', {
      value: `Error: ${message}`,
    });
  const plainAggregate = (errors: Error[], message: string): AggregateError =>
    Object.defineProperty(new AggregateError(errors, message), 'stack', {
      value: `AggregateError: ${message}`,
    });
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, index) => plain(`e${index}`));
  /** The message of the error that ends a copy of a list that was cut: how many errors are not copied. */
  const isLeftOut = /^(One more error was|\d+ more errors were) not copied$/;
  /** The errors of a copy of an `AggregateError` or of a `FrodoError`. */
  const listOf = (copy: Error): Error[] =>
    copy instanceof FrodoError
      ? copy.originalErrors
      : (copy as AggregateError).errors;

  describe.each([
    ['the errors of an AggregateError', aggregateOf],
    ['the originalErrors of a FrodoError', frodoOf],
  ] as const)('%s', (_label, make) => {
    it('are copied in well under a second when the list claims a length of 2 to the 32 minus 1 (a sparse array), up to the first 1000, and one error says how many are left out', () => {
      let copy!: ReturnType<typeof withoutRequest>;
      const ms = leastCpuMilliseconds(() => {
        copy = withoutRequest(make(new Array(4294967295)));
      }, 1000);

      expect(ms).toBeLessThan(1000);
      const errors = listOf(copy);
      expect(errors).toHaveLength(1001);
      expect(errors[0].message).toBe('undefined');
      expect(errors[1000].message).toBe(
        '4294966295 more errors were not copied'
      );
    });

    it.each([
      [999, 999, undefined],
      [1000, 1000, undefined],
      [1001, 1000, 'One more error was not copied'],
      [1005, 1000, '5 more errors were not copied'],
    ])(
      'copies a list of %i errors as %i errors and the error that says what is left out (%s)',
      (count, copied, last) => {
        const errors = listOf(withoutRequest(make(numbered(count))));

        expect(errors).toHaveLength(copied + (last === undefined ? 0 : 1));
        expect(errors[0].message).toBe('e0');
        expect(errors[copied - 1].message).toBe(`e${copied - 1}`);
        if (last !== undefined) expect(errors[copied].message).toBe(last);
      }
    );

    it.each([
      ['nothing', undefined],
      ['null', null],
      ['a text', 'planted-text-list'],
      ['a number', 7],
      [
        'an object with a length and members (not an array)',
        { length: 1, 0: new Error('not a list') },
      ],
    ])('copies a list that is %s as no errors', (_what, list) => {
      const copy = withoutRequest(make(list));

      expect(listOf(copy)).toEqual([]);
      expect(copy.message).toBe('listed');
    });

    it('copies a list whose length cannot be read as no errors', () => {
      const list = new Proxy(numbered(2), {
        get(target, key, receiver) {
          if (key === 'length') throw new Error(PLANTED.other);
          return Reflect.get(target, key, receiver);
        },
      });

      const copy = withoutRequest(make(list));

      expect(listOf(copy)).toEqual([]);
      expect(copy.message).toBe('listed');
      expect(plantedIn(copy)).toEqual([]);
    });

    it('copies a member whose read throws as an error that says so, and the other members as they are', () => {
      const list = numbered(3);
      Object.defineProperty(list, 1, {
        get() {
          throw new Error(PLANTED.other);
        },
      });

      const copy = withoutRequest(make(list));

      expect(listOf(copy).map((member) => member.message)).toEqual([
        'e0',
        'An error of the list could not be read',
        'e2',
      ]);
      expect(plantedIn(copy)).toEqual([]);
    });
  });

  it('copies at most 10000 errors of lists in one call, however they are spread, and says how many are left out of the list that was cut', () => {
    const groups = Array.from({ length: 20 }, (_, group) =>
      plainAggregate(numbered(900), `group ${group}`)
    );

    const copy = withoutRequest(
      plainAggregate(groups, 'all')
    ) as AggregateError;

    const members = copy.errors;
    const groupsCopied = members.filter(
      (member): member is AggregateError => member instanceof AggregateError
    );
    // each group costs one of the budget at the top and one for each of its errors: ten groups are whole, then one is cut
    expect(
      groupsCopied.slice(0, 10).map((group) => group.errors.length)
    ).toEqual(Array(10).fill(900));
    expect(groupsCopied.length).toBeLessThan(20);
    // what is left out of the list at the top is said at the end of it
    expect(members.at(-1)?.message).toMatch(isLeftOut);
    expect(members.at(-1)).not.toBeInstanceOf(AggregateError);
    // the budget is exact: the members of the lists that were copied are 10000, and not the errors that say what is left out
    const copiedMembers = (list: Error[]) =>
      list.filter((member) => !isLeftOut.test(member.message)).length;
    const total =
      copiedMembers(members) +
      groupsCopied.reduce((sum, group) => sum + copiedMembers(group.errors), 0);
    expect(total).toBe(10000);
  });

  it('returns for an error that makes new errors every time its errors are read, which is cut off by the limit of the call', () => {
    const fresh = (): AggregateError => {
      const aggregate = new AggregateError([], 'fresh');
      Object.defineProperty(aggregate, 'stack', {
        value: 'AggregateError: fresh',
      });
      Object.defineProperty(aggregate, 'errors', {
        get: () => [fresh(), fresh(), fresh()],
      });
      return aggregate;
    };
    const countOf = (error: Error): number =>
      1 +
      ((error as AggregateError).errors ?? []).reduce(
        (total, member) => total + countOf(member),
        0
      );

    const copy = withoutRequest(fresh());

    // it returns at all, and with a bounded number of errors: 10000 errors of lists and the errors that say how many are left out
    expect(countOf(copy)).toBeGreaterThan(1000);
    expect(countOf(copy)).toBeLessThan(20000);
  });
});

// ── Every caller path: the outcome of a push, and what a pull hands on, holds none of what a reader or a write threw ─────────────

describe('withoutRequest: the outcome of a push whose reader or write throws such an error', () => {
  const toySpecOf: RealmSpecOf = ({ realmFolder }) => ({
    folder: `realms/${realmFolder}/toys`,
    idPrefix: '',
    type: { key: 'toys', secrets: 'none' as const },
  });
  const ROLES = {
    folder: 'roles',
    idPrefix: '',
    type: { key: 'roles', secrets: 'none' as const },
  };
  const TOYS: ObjectFolderSpec = {
    folder: 'toys',
    idPrefix: 'toy/',
    type: { key: 'toys', secrets: 'none' as const },
    keepRev: true,
    missingFileFails: true,
    planOf: (_entry, id) => ({
      name: id.slice('toy/'.length),
      suffix: '.json',
      extract: () => ({ object: { ..._entry }, companions: [] }),
    }),
    referencesOf: () => [],
  };

  /** A list whose objects keep a text in a file of their own: the type reads it itself, through the reader, as a type of the library does. */
  const NOTES = {
    folder: 'notes',
    idPrefix: '',
    type: { key: 'notes', secrets: 'none' as const },
    companions: {
      ownedFolders: [],
      planOf: () => ({ notOfType: 'not used by a push' }),
      readTexts: async ({
        reader,
      }: {
        reader: FileSetReader;
      }): Promise<void> => {
        await reader.readFile('notes-text/a.txt');
      },
    },
  };
  /** Objects with a folder each, whose JSON refers to a text file next to it. */
  const TEXTED: ObjectFolderSpec = {
    ...TOYS,
    referencesOf: (object) => {
      const text = object.text as { file?: unknown } | undefined;
      return typeof text?.file === 'string'
        ? [
            {
              file: text.file,
              at: ['text'],
              label: 'the text',
              put: (value: string) => {
                object.text = value;
              },
            },
          ]
        : [];
    },
  };

  /** A reader over files that throws what it is told to, when asked to list a folder, to read a file, or both. */
  const readerThatThrows = (
    make: () => Error,
    where: { list?: boolean; read?: boolean | ((path: string) => boolean) },
    files: Record<string, string> = {}
  ): FileSetReader => {
    const inner = readerOf(files);
    return {
      async listDirectory(path) {
        if (where.list) throw make();
        return inner.listDirectory(path);
      },
      async readFile(path) {
        if (typeof where.read === 'function' ? where.read(path) : where.read) {
          throw make();
        }
        return inner.readFile(path);
      },
    };
  };

  /** What a rejection or an outcome holds of the error that was thrown: the last error of the chain. */
  const innermost = (error: unknown) =>
    chainOf(error).at(-1) as Error & { code?: string; status?: number };

  describe.each(SHAPES)('$label', ({ make, expected }) => {
    const written: Record<string, string> = {
      'roles/a.json': '{"_id":"a"}',
    };

    it('holds nothing planted in the outcome of a file that the reader cannot read (a list), and the error keeps the name, message, code and status of what was thrown', async () => {
      const write = jest.fn(async () => ({}));

      const outcomes = await mergeAndWriteList({
        ...ROLES,
        reader: readerThatThrows(make, { read: true }, written),
        state: newState(),
        write,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error?.message).toBe('Error processing roles/a.json');
      expect(plantedIn(outcomes)).toEqual([]);
      const last = innermost(outcomes[0].error);
      expect([last.name, last.message, last.code, last.status]).toEqual([
        expected.name,
        expected.message,
        expected.code,
        expected.status,
      ]);
      expect(write).not.toHaveBeenCalled();
    });

    it('holds nothing planted in the error of a folder that the reader cannot list (a list)', async () => {
      const failure = await mergeAndWriteList({
        ...ROLES,
        reader: readerThatThrows(make, { list: true }),
        state: newState(),
        write: async () => ({}),
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect((failure as FrodoError).message).toBe(
        'Error listing the folder roles'
      );
      expect(plantedIn(failure)).toEqual([]);
      expect(innermost(failure).message).toBe(expected.message);
    });

    it('holds nothing planted in the outcome of a file that the reader cannot read, or of a write that throws, in every realm', async () => {
      const files = { 'realms/alpha/toys/z.json': '{"_id":"Zion"}' };

      const readFails = await mergeAndWriteRealmList({
        reader: readerThatThrows(make, { read: true }, files),
        realm: 'alpha',
        specOf: toySpecOf,
        state: newState(),
        write: async () => ({}),
      });
      const writeFails = await mergeAndWriteRealmList({
        reader: readerOf(files),
        realm: 'alpha',
        specOf: toySpecOf,
        state: newState(),
        write: async () => {
          throw make();
        },
      });

      expect(plantedIn(readFails)).toEqual([]);
      expect(plantedIn(writeFails)).toEqual([]);
      expect(innermost(readFails[0].error).message).toBe(expected.message);
      expect(innermost(writeFails[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in the error of the folder `realms` that the reader cannot list, and in the one of a realm folder that it cannot list', async () => {
      const realms = await realmsOfTree(
        readerThatThrows(make, { list: true })
      ).then(
        () => undefined,
        (error: unknown) => error
      );
      const folder = await mergeAndWriteRealmList({
        reader: readerThatThrows(make, { list: true }),
        realm: 'alpha',
        specOf: toySpecOf,
        state: newState(),
        write: async () => ({}),
      });

      expect(realms).toBeInstanceOf(Error);
      expect((realms as Error).message).toBe(expected.message);
      expect(plantedIn(realms)).toEqual([]);
      expect(plantedIn(folder)).toEqual([]);
      expect(innermost(folder[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in the outcome of a type with one object, whose file the reader cannot read', async () => {
      const outcomes = await mergeAndWriteSingleton({
        id: 'the-id',
        path: 'dir/x.json',
        merge: () =>
          mergeSingleton({
            reader: readerThatThrows(make, { read: true }),
            path: 'dir/x.json',
            id: 'the-id',
            state: newState(),
          }),
        write: async () => ({}),
        state: newState(),
      });

      expect(plantedIn(outcomes)).toEqual([]);
      expect(innermost(outcomes[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in the result of the folders of a type that keeps a folder for each object: the folder that cannot be listed, the file that cannot be read, the write that throws', async () => {
      const files = { 'toys/z/z.json': '{"_id":"toy/z"}' };
      const listing = readerOf({ 'toys/z/z.json': files['toys/z/z.json'] });
      const listFails = await mergeObjectFolders({
        spec: TOYS,
        reader: readerThatThrows(make, { list: true }),
        state: newState(),
      }).then(
        () => undefined,
        (error: unknown) => error
      );
      const readFails = await mergeAndWriteObjectFolders({
        spec: TOYS,
        reader: {
          listDirectory: async (path) =>
            path === 'toys'
              ? [{ name: 'z', isDirectory: true }]
              : listing.listDirectory(path),
          readFile: async () => {
            throw make();
          },
        },
        state: newState(),
        write: async () => undefined,
      });
      const writeFails = await mergeAndWriteObjectFolders({
        spec: TOYS,
        reader: {
          listDirectory: async (path) =>
            path === 'toys'
              ? [{ name: 'z', isDirectory: true }]
              : listing.listDirectory(path),
          readFile: async (path) => listing.readFile(path),
        },
        state: newState(),
        write: async () => {
          throw make();
        },
      });

      expect((listFails as FrodoError).message).toBe(
        'Error listing the folder toys'
      );
      expect(plantedIn(listFails)).toEqual([]);
      expect(readFails).toHaveLength(1);
      expect(plantedIn(readFails)).toEqual([]);
      expect(innermost(readFails[0].error).message).toBe(expected.message);
      expect(writeFails).toHaveLength(1);
      expect(plantedIn(writeFails)).toEqual([]);
      expect(innermost(writeFails[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in the outcome of a file whose text is read by the type through the reader, when that read throws (the hook of the companions of a list)', async () => {
      const files = {
        'notes/a.json': '{"_id":"a"}',
        'notes-text/a.txt': 'text',
      };

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        reader: readerThatThrows(
          make,
          { read: (path) => path.endsWith('.txt') },
          files
        ),
        state: newState(),
        write: async () => ({}),
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe('notes/a.json');
      expect(plantedIn(outcomes)).toEqual([]);
      expect(innermost(outcomes[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in the result of an object folder whose referenced text the reader cannot read', async () => {
      const files = {
        'toys/z/z.json': '{"_id":"toy/z","text":{"file":"z.txt"}}',
        'toys/z/z.txt': 'text',
      };
      const reader = readerThatThrows(
        make,
        { read: (path) => path.endsWith('.txt') },
        files
      );

      const reads = await mergeObjectFolders({
        spec: TEXTED,
        reader,
        state: newState(),
      });
      const outcomes = await mergeAndWriteObjectFolders({
        spec: TEXTED,
        reader,
        state: newState(),
        write: async () => undefined,
      });

      expect(reads).toHaveLength(1);
      expect(reads[0].error).toBeDefined();
      expect(plantedIn(reads)).toEqual([]);
      expect(innermost(reads[0].error).message).toBe(expected.message);
      expect(outcomes).toHaveLength(1);
      expect(plantedIn(outcomes)).toEqual([]);
      expect(innermost(outcomes[0].error).message).toBe(expected.message);
    });

    it('holds nothing planted in what a pull hands on when the read of the realms or of one realm throws: it says that it failed and never what the error held', async () => {
      // a control of the pull code, not a proof of `withoutRequest`: a finding is text and never the error, and no mutant of
      // `withoutRequest` can fail this row
      const state = newState();
      const realmsFail = await readAndSplitRealmList({
        realm: undefined,
        realmNames: async () => {
          throw make();
        },
        readRealm: async () => ({ lists: [] }),
        specOf: toySpecOf,
        keepRev: false,
        keepModifiedProperties: true,
        state,
      });
      const realmFails = await readAndSplitRealmList({
        realm: 'alpha',
        realmNames: async () => ['alpha'],
        readRealm: async () => {
          throw make();
        },
        specOf: toySpecOf,
        keepRev: false,
        keepModifiedProperties: true,
        state,
      });

      expect(realmsFail.findings.length).toBeGreaterThan(0);
      expect(realmFails.findings.length).toBeGreaterThan(0);
      expect(plantedIn(realmsFail)).toEqual([]);
      expect(plantedIn(realmFails)).toEqual([]);
    });
  });

  it('holds the error of a reader that throws a value that is not an error as the text of the value, and nothing it holds', async () => {
    const outcomes = await mergeAndWriteList({
      ...ROLES,
      reader: readerThatThrows(
        () =>
          ({
            headers: { authorization: PLANTED.header },
            toString: () => 'refused',
          }) as never,
        { read: true },
        { 'roles/a.json': '{"_id":"a"}' }
      ),
      state: newState(),
      write: async () => ({}),
    });

    expect(plantedIn(outcomes)).toEqual([]);
    expect(innermost(outcomes[0].error).message).toBe('refused');
  });
});
