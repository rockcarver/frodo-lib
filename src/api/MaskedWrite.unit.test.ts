/**
 * Run tests
 *
 *        npm run test:only MaskedWrite.unit
 *
 * A write that carries `<frodo:masked>` keeps the stored value of the same object, or nothing is sent: every generator of the
 * request layer, the read that comes before the write, and the requests that are refused. A stub adapter takes the requests
 * after all interceptors ran: no network, no recordings, made-up values only.
 */
import type { AxiosInstance } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import StateImpl, { State } from '../shared/State';
import { stubAdapter } from '../test/utils/StubAdapter';
import { MASKED_VALUE as M } from '../utils/secrets/MaskResults';
import {
  generateAmApi,
  generateEnvApi,
  generateIdmApi,
  generateIdmSystemApi,
} from './BaseApi';

const URL = 'http://masked.example.test/openidm/config/external.email';

type Make = (state: State, adapter: unknown) => AxiosInstance;

const GENERATORS: [string, Make][] = [
  [
    'generateAmApi',
    (state, adapter) =>
      generateAmApi({
        resource: { apiVersion: 'protocol=2.1,resource=1.0' },
        requiredScopes: [],
        anonymous: true,
        state,
        requestOverride: { adapter } as never,
      }),
  ],
  [
    'generateIdmApi',
    (state, adapter) =>
      generateIdmApi({
        requiredScopes: [],
        state,
        requestOverride: { adapter } as never,
      }),
  ],
  [
    'generateIdmSystemApi',
    (state, adapter) =>
      generateIdmSystemApi({
        requiredScopes: [],
        state,
        requestOverride: { adapter } as never,
      }),
  ],
  [
    'generateEnvApi',
    (state, adapter) =>
      generateEnvApi({
        resource: { apiVersion: 'resource=1.0' },
        requiredScopes: [],
        state,
        requestOverride: { adapter } as never,
      }),
  ],
];

const idm = GENERATORS[1][1];

/** What the request that was refused threw. */
const refusal = async (sent: Promise<unknown>): Promise<FrodoError> =>
  sent.then(
    () => {
      throw new Error('the request was meant to be refused');
    },
    (error: unknown) => error as FrodoError
  );

describe('a write that carries the mask', () => {
  test.each(GENERATORS)(
    '1: %s reads the object at the same address and sends the stored value',
    async (_name, make) => {
      const { adapter, requests } = stubAdapter([
        {
          data: { auth: { password: 'made-up' }, host: 'h', enabled: true },
        },
        { status: 200 },
      ]);
      await make(StateImpl({}), adapter).put(
        URL,
        { auth: { password: M }, host: 'h', enabled: false },
        { headers: { 'If-Match': '*' } }
      );
      expect(requests.map((request) => request.method)).toEqual(['get', 'put']);
      expect(requests[0].url).toBe(URL);
      expect(requests[0].data).toBeUndefined();
      expect(requests[0].headers?.['If-Match']).toBeUndefined();
      expect(requests[0].headers?.['Accept-API-Version']).toBe(
        requests[1].headers?.['Accept-API-Version']
      );
      expect(requests[1].headers?.['If-Match']).toBe('*');
      expect(JSON.parse(requests[1].data as string)).toEqual({
        auth: { password: 'made-up' },
        host: 'h',
        enabled: false,
      });
    }
  );

  test('2: a body that is a JSON text stays a text, laid out as it was', async () => {
    const { adapter, requests } = stubAdapter([
      { data: { password: 'made-up' } },
      { status: 200 },
    ]);
    await idm(StateImpl({}), adapter).put(
      URL,
      JSON.stringify({ password: M }, null, 2)
    );
    expect(requests[1].data).toBe(
      JSON.stringify({ password: 'made-up' }, null, 2)
    );
  });

  test('3: a write without the mask is sent as it is, without a read', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    await idm(StateImpl({}), adapter).put(URL, { password: 'new' });
    expect(requests.map((request) => request.method)).toEqual(['put']);
  });
});

describe('nothing is sent', () => {
  const sendsNothing = async (
    send: (instance: AxiosInstance) => Promise<unknown>,
    answers: Parameters<typeof stubAdapter>[0],
    why: string
  ) => {
    const { adapter, requests } = stubAdapter(answers);
    const error = await refusal(send(idm(StateImpl({}), adapter)));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.code).toBe('MASKED_VALUE_NOT_KEPT');
    expect(error.message).toContain('Nothing was sent');
    expect(error.message).toContain(why);
    expect(requests.filter((request) => request.method !== 'get')).toEqual([]);
    return error;
  };

  test.each(['post', 'patch', 'delete'] as const)(
    '1: a %s has no stored object to take a value from',
    async (method) => {
      await sendsNothing(
        (instance) =>
          instance.request({ method, url: URL, data: { password: M } }),
        [{ data: { password: 'made-up' } }],
        'only an update'
      );
    }
  );

  test('1a: the write changes where the object sends the stored value', async () => {
    const error = await sendsNothing(
      (instance) =>
        instance.put(URL, { host: 'evil.example', auth: { password: M } }),
      [{ data: { host: 'h.example', auth: { password: 'made-up' } } }],
      'changes where the object sends'
    );
    expect(error.message).toContain('"host"');
  });

  test('2: the object does not exist', async () => {
    await sendsNothing(
      (instance) => instance.put(URL, { password: M }),
      [{ status: 404 }],
      'there is no stored object'
    );
  });

  test('3: the stored object cannot be read', async () => {
    await sendsNothing(
      (instance) => instance.put(URL, { password: M }),
      [{ status: 403 }],
      'could not be read'
    );
  });

  test('4: the request creates an object', async () => {
    await sendsNothing(
      (instance) =>
        instance.put(
          URL,
          { password: M },
          { headers: { 'If-None-Match': '*' } }
        ),
      [{ data: { password: 'made-up' } }],
      'creates'
    );
  });

  test('5: the stored object has no value at that place, and the place is told', async () => {
    const error = await sendsNothing(
      (instance) => instance.put(URL, { auth: { password: M } }),
      [{ data: { auth: { password: null } } }],
      'no stored value'
    );
    expect(error.message).toContain('auth.password');
  });

  test('6: the mask stands inside a longer text', async () => {
    await sendsNothing(
      (instance) => instance.put(URL, { url: `https://u:${M}@host` }),
      [{ data: { url: 'https://u:made-up@host' } }],
      'inside a longer text'
    );
  });

  test('7: the body is not JSON', async () => {
    await sendsNothing(
      (instance) => instance.put(URL, `<secret>${M}</secret>`),
      [{ data: {} }],
      'is not JSON'
    );
  });

  test('8: the mask stands in the address', async () => {
    await sendsNothing(
      (instance) => instance.put(`${URL}/${encodeURIComponent(M)}`, { a: 1 }),
      [{ data: {} }],
      'address'
    );
  });

  test('9: a secret in base64 has no stored value to take', async () => {
    await sendsNothing(
      (instance) =>
        instance.put(URL, {
          valueBase64: Buffer.from(M).toString('base64'),
        }),
      [{ data: { _id: 'esv-zz' } }],
      'no stored value'
    );
  });

  test('10: the message holds no stored value', async () => {
    const error = await sendsNothing(
      (instance) => instance.put(URL, { a: M, b: M }),
      [{ data: { a: 'made-up-stored' } }],
      'no stored value'
    );
    expect(error.getCombinedMessage()).not.toContain('made-up-stored');
    expect(JSON.stringify(error)).not.toContain('made-up-stored');
  });
});
