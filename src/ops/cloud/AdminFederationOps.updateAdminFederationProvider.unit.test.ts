/**
 * Run tests
 *
 *        npm run test:only AdminFederationOps.updateAdminFederationProvider
 *
 * `updateAdminFederationProvider()` repairs one refusal of the server: a 400 "Invalid attribute specified." names the
 * attributes the server accepts (`detail.validAttributes`), the function removes the others and writes again. It read
 * the list without asking whether the answer has it. An answer that carries the message but no list made the handler
 * throw a `TypeError`, and the answer of the server was lost (frodo-lib#1266).
 *
 * Now the repair starts only when the answer carries a list it can rely on: a non-empty list of names. Any other answer
 * ends as every other failure of the write: a `FrodoError` that keeps the error of the request as its cause. That
 * includes an empty list: it names no attribute, so the repair would leave out every attribute and write the
 * provider with nothing of what the caller sent (frodo-lib#1275).
 *
 * The same holds for a list that names attributes, but none of the attributes the provider has: the repair keeps the
 * `_id` and the `_type` by itself, so it would write the provider with nothing else. A list that names at least one
 * other attribute of the provider is used as before.
 *
 * The api layer is replaced by a function that rejects with what the real one rejects with: the raw axios error.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import {
  expectWrappedFailure,
  failedRequestWithBody,
  INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST,
  INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST,
  invalidAttributeBody,
  VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT,
} from '../../test/utils/ErrorWrapping';

const putProviderByTypeAndId = jest.fn<(...args: any[]) => Promise<any>>();

const actualApi = await import('../../api/cloud/AdminFederationProvidersApi');
jest.unstable_mockModule('../../api/cloud/AdminFederationProvidersApi', () => ({
  ...actualApi,
  putProviderByTypeAndId,
}));

const { updateAdminFederationProvider } = await import('./AdminFederationOps');

const state = StateImpl({});
state.setRealm('alpha');

const MESSAGE = 'Error updating admin federation provider';

function provider(): any {
  return { _id: 'sample', clientId: 'sample-client', unknownAttribute: true };
}

beforeEach(() => {
  putProviderByTypeAndId.mockReset();
});

describe('updateAdminFederationProvider(): "Invalid attribute specified." without the list', () => {
  test.each(INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST)(
    '1: %s: the original error is wrapped, not a TypeError',
    async (_name, body) => {
      const original = failedRequestWithBody(400, body);
      putProviderByTypeAndId.mockRejectedValue(original);

      await expectWrappedFailure(
        updateAdminFederationProvider({
          providerType: 'googleConfig',
          providerId: 'sample',
          providerData: provider(),
          state,
        }),
        MESSAGE,
        original
      );
      expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    }
  );

  test.each(INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST)(
    '1b: %s: no repair, one request, the original error is wrapped and the provider keeps every attribute',
    async (_name, body) => {
      const original = failedRequestWithBody(400, body);
      putProviderByTypeAndId.mockRejectedValue(original);
      const providerData = provider();

      await expectWrappedFailure(
        updateAdminFederationProvider({
          providerType: 'googleConfig',
          providerId: 'sample',
          providerData,
          state,
        }),
        MESSAGE,
        original
      );
      expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
      expect(providerData).toEqual(provider());
    }
  );
});

describe('updateAdminFederationProvider(): other answers', () => {
  test('2: an answer that carries the list: the other attributes are left out and the provider is written again', async () => {
    // the function removes attributes from the object it sent: keep what was sent
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['clientId'] },
        });
      return providerData;
    });

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(sent[0]).toHaveProperty('unknownAttribute');
    expect(sent[1]).not.toHaveProperty('unknownAttribute');
    // the identity of the object is kept, whatever the server lists
    expect(sent[1]).toHaveProperty('_id', 'sample');
    expect(sent[1]).toHaveProperty('clientId', 'sample-client');
  });

  test('2b: an empty list: nothing is left out, the provider is written once and the error of the request is the cause', async () => {
    // a server that refuses the first write with an empty list and would take any second write
    const sent: any[] = [];
    const original = failedRequestWithBody(400, {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: [] },
    });
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData) throw original;
      return providerData;
    });
    const providerData = provider();

    await expectWrappedFailure(
      updateAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData,
        state,
      }),
      MESSAGE,
      original
    );

    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([provider()]);
    // the object of the caller is as it was passed in
    expect(providerData).toEqual(provider());
  });

  test('2c: a non-empty list: the second request carries exactly the attributes of the list and the system attributes', async () => {
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['clientId'] },
        });
      return providerData;
    });

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: { ...provider(), _type: { _id: 'googleConfig' } },
      state,
    });

    expect(sent[1]).toEqual({
      _id: 'sample',
      _type: { _id: 'googleConfig' },
      clientId: 'sample-client',
    });
    expect(sent).toHaveLength(2);
  });

  test('2d: a very long list is used as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: [...names, 'clientId'] },
        });
      return providerData;
    });

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toEqual([
      provider(),
      { _id: 'sample', clientId: 'sample-client' },
    ]);
  });

  test('3: another 400 is wrapped as it is and the provider is not written again', async () => {
    const original = failedRequestWithBody(400, { message: 'Bad request' });
    putProviderByTypeAndId.mockRejectedValue(original);

    await expectWrappedFailure(
      updateAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: provider(),
        state,
      }),
      MESSAGE,
      original
    );
    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
  });
});

describe('updateAdminFederationProvider(): a list that names none of the attributes of the provider', () => {
  /** The provider with the type that the repair keeps by itself. */
  function typedProvider(): any {
    return { ...provider(), _type: { _id: 'googleConfig' } };
  }

  /** A server that refuses the first write and would take any second write once the unknown attribute is gone. */
  function serverThatRefusesOnce(original: unknown): any[] {
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData) throw original;
      return providerData;
    });
    return sent;
  }

  test.each(VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT)(
    '4: %s: no repair, one request, the original error is the cause and the provider keeps every attribute',
    async (_name, list) => {
      const original = failedRequestWithBody(400, invalidAttributeBody(list));
      const sent = serverThatRefusesOnce(original);
      const providerData = typedProvider();

      await expectWrappedFailure(
        updateAdminFederationProvider({
          providerType: 'googleConfig',
          providerId: 'sample',
          providerData,
          state,
        }),
        MESSAGE,
        original
      );

      expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
      expect(sent).toEqual([typedProvider()]);
      expect(providerData).toEqual(typedProvider());
    }
  );

  test.each([
    ['one attribute', ['clientId']],
    ['one attribute and the id', ['_id', 'clientId']],
    [
      'one attribute among names it does not have',
      ['other', '__proto__', 'toString', 'clientId'],
    ],
  ])(
    '5: a list that names %s of the provider: the second request carries that, the id and the type, as before',
    async (_name, list) => {
      const sent = serverThatRefusesOnce(
        failedRequestWithBody(400, invalidAttributeBody(list))
      );

      await updateAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: typedProvider(),
        state,
      });

      expect(sent).toEqual([
        typedProvider(),
        {
          _id: 'sample',
          _type: { _id: 'googleConfig' },
          clientId: 'sample-client',
        },
      ]);
    }
  );

  test('6: one attribute that matches among 20000 names that do not: the second request is the same as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(400, invalidAttributeBody([...names, 'clientId']))
    );

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toEqual([
      provider(),
      { _id: 'sample', clientId: 'sample-client' },
    ]);
  });

  test('7: a list that names every attribute: the second request is the same as the first', async () => {
    const sent: any[] = [];
    let first = true;
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if (first) {
        first = false;
        throw failedRequestWithBody(
          400,
          invalidAttributeBody(['clientId', 'unknownAttribute'])
        );
      }
      return providerData;
    });

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: typedProvider(),
      state,
    });

    expect(sent).toEqual([typedProvider(), typedProvider()]);
  });

  test('8: attributes that the provider owns and that are named like members of every object are attributes like any other', async () => {
    const owning = (): any =>
      JSON.parse(
        '{"_id":"sample","__proto__":"p","constructor":"c","unknownAttribute":true}'
      );
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(
        400,
        invalidAttributeBody(['__proto__', 'constructor'])
      )
    );

    await updateAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: owning(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[1])).toEqual(['_id', '__proto__', 'constructor']);
  });

  test('9: a getter is never run when the repair is refused', async () => {
    let runs = 0;
    const providerData = provider();
    Object.defineProperty(providerData, 'unknownAttribute', {
      enumerable: true,
      configurable: true,
      get() {
        runs++;
        throw new Error('getter of an attribute');
      },
    });
    const original = failedRequestWithBody(400, invalidAttributeBody(['_id']));
    putProviderByTypeAndId.mockRejectedValue(original);

    await expectWrappedFailure(
      updateAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData,
        state,
      }),
      MESSAGE,
      original
    );

    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    expect(runs).toBe(0);
    expect(Object.keys(providerData)).toContain('unknownAttribute');
  });

  test('10: a provider that cannot be read any more (a revoked proxy) is not repaired and the answer of the server is kept', async () => {
    const original = failedRequestWithBody(
      400,
      invalidAttributeBody(['clientId'])
    );
    const { proxy, revoke } = Proxy.revocable(provider(), {});
    putProviderByTypeAndId.mockImplementation(async () => {
      revoke();
      throw original;
    });

    await expectWrappedFailure(
      updateAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: proxy,
        state,
      }),
      MESSAGE,
      original
    );
    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
  });
});
