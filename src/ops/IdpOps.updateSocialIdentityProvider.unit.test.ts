/**
 * Run tests
 *
 *        npm run test:only IdpOps.updateSocialIdentityProvider
 *
 * `updateSocialIdentityProvider()` repairs one refusal of the server: a 400 "Invalid attribute specified." names the
 * attributes the server accepts (`detail.validAttributes`), the function removes the others and writes again. It read
 * the list without asking whether the answer has it. An answer that carries the message but no list made the handler
 * throw a `TypeError`, and the answer of the server was lost (frodo-lib#1266).
 *
 * Now the repair starts only when the answer carries a list it can rely on: a non-empty list of names. Any other answer
 * ends as every other failure of the write: a `FrodoError` that keeps the error of the request as its cause. That
 * includes an empty list: it names no attribute, so the repair would leave out every attribute and write the
 * provider with nothing of what the caller sent (frodo-lib#1275).
 *
 * The same holds for a list that names attributes, but none of the attributes the provider has: the repair would leave
 * out every attribute and write the provider with nothing, or with its `_id` and `_type` only (frodo-lib#1275). A list
 * that names at least one other attribute of the provider is used as before.
 *
 * The api layer is replaced by a function that rejects with what the real one rejects with: the raw axios error.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import {
  expectWrappedFailure,
  failedRequestWithBody,
  INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST,
  INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST,
  invalidAttributeBody,
  VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT,
} from '../test/utils/ErrorWrapping';

const putProviderByTypeAndId = jest.fn<(...args: any[]) => Promise<any>>();

const actualApi = await import('../api/SocialIdentityProvidersApi');
jest.unstable_mockModule('../api/SocialIdentityProvidersApi', () => ({
  ...actualApi,
  putProviderByTypeAndId,
}));

const { updateSocialIdentityProvider } = await import('./IdpOps');

const state = StateImpl({});
state.setRealm('alpha');

function provider(): any {
  return { _id: 'sample', clientId: 'sample-client', unknownAttribute: true };
}

beforeEach(() => {
  putProviderByTypeAndId.mockReset();
});

describe('updateSocialIdentityProvider(): "Invalid attribute specified." without the list', () => {
  test.each(INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST)(
    '1: %s: the original error is wrapped, not a TypeError',
    async (_name, body) => {
      const original = failedRequestWithBody(400, body);
      putProviderByTypeAndId.mockRejectedValue(original);

      await expectWrappedFailure(
        updateSocialIdentityProvider({
          providerType: 'googleConfig',
          providerId: 'sample',
          providerData: provider(),
          state,
        }),
        'Error updating alpha realm provider sample',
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
        updateSocialIdentityProvider({
          providerType: 'googleConfig',
          providerId: 'sample',
          providerData,
          state,
        }),
        'Error updating alpha realm provider sample',
        original
      );
      expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
      expect(providerData).toEqual(provider());
    }
  );
});

describe('updateSocialIdentityProvider(): other answers', () => {
  test('2: an answer that carries the list: the other attributes are left out and the provider is written again', async () => {
    // the function removes attributes from the object it sent: keep what was sent
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['_id', 'clientId'] },
        });
      return providerData;
    });

    const result = await updateSocialIdentityProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(sent[0]).toHaveProperty('unknownAttribute');
    expect(sent[1]).not.toHaveProperty('unknownAttribute');
    expect(sent[1]).toHaveProperty('clientId', 'sample-client');
    expect(result).toEqual({ _id: 'sample', clientId: 'sample-client' });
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
      updateSocialIdentityProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData,
        state,
      }),
      'Error updating alpha realm provider sample',
      original
    );

    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([provider()]);
    // the object of the caller is as it was passed in
    expect(providerData).toEqual(provider());
  });

  test('2c: a non-empty list: the second request carries exactly the attributes of the list', async () => {
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['_id', 'clientId'] },
        });
      return providerData;
    });

    await updateSocialIdentityProvider({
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

  test('2d: a very long list is used as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent: any[] = [];
    putProviderByTypeAndId.mockImplementation(async ({ providerData }: any) => {
      sent.push(JSON.parse(JSON.stringify(providerData)));
      if ('unknownAttribute' in providerData)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: [...names, '_id', 'clientId'] },
        });
      return providerData;
    });

    await updateSocialIdentityProvider({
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
      updateSocialIdentityProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: provider(),
        state,
      }),
      'Error updating alpha realm provider sample',
      original
    );
    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
  });
});

describe('updateSocialIdentityProvider(): a list that names none of the attributes of the provider', () => {
  const MESSAGE = 'Error updating alpha realm provider sample';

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
      const providerData = provider();

      await expectWrappedFailure(
        updateSocialIdentityProvider({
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
      expect(providerData).toEqual(provider());
    }
  );

  test.each([
    ['one attribute', ['clientId'], { clientId: 'sample-client' }],
    [
      'the id and one attribute',
      ['_id', 'clientId'],
      { _id: 'sample', clientId: 'sample-client' },
    ],
    [
      'one attribute among names it does not have',
      ['other', '__proto__', 'toString', 'clientId'],
      { clientId: 'sample-client' },
    ],
  ])(
    '5: a list that names %s of the provider: the second request carries exactly that, as before',
    async (_name, list, expected) => {
      const sent = serverThatRefusesOnce(
        failedRequestWithBody(400, invalidAttributeBody(list))
      );

      const result = await updateSocialIdentityProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: provider(),
        state,
      });

      expect(sent).toEqual([provider(), expected]);
      expect(result).toEqual(expected);
    }
  );

  test('6: one attribute that matches among 20000 names that do not: the second request is the same as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(400, invalidAttributeBody([...names, 'clientId']))
    );

    await updateSocialIdentityProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toEqual([provider(), { clientId: 'sample-client' }]);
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
          invalidAttributeBody(['_id', 'clientId', 'unknownAttribute'])
        );
      }
      return providerData;
    });

    await updateSocialIdentityProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: provider(),
      state,
    });

    expect(sent).toEqual([provider(), provider()]);
  });

  test('8: attributes that the provider owns and that are named like members of every object are attributes like any other', async () => {
    // a text parsed from JSON owns a member called __proto__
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

    await updateSocialIdentityProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: owning(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[1])).toEqual(['__proto__', 'constructor']);
  });

  test('9: a getter is never run: a refused list leaves it alone and a listed one is a member', async () => {
    let runs = 0;
    const withGetter = (): any => {
      const data = provider();
      Object.defineProperty(data, 'unknownAttribute', {
        enumerable: true,
        configurable: true,
        get() {
          runs++;
          throw new Error('getter of an attribute');
        },
      });
      return data;
    };
    const original = failedRequestWithBody(400, invalidAttributeBody(['_id']));
    putProviderByTypeAndId.mockRejectedValue(original);

    await expectWrappedFailure(
      updateSocialIdentityProvider({
        providerType: 'googleConfig',
        providerId: 'sample',
        providerData: withGetter(),
        state,
      }),
      MESSAGE,
      original
    );
    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);

    // the getter is the only attribute that the list names: it is sent, and still not run by the repair
    putProviderByTypeAndId.mockReset();
    putProviderByTypeAndId
      .mockRejectedValueOnce(
        failedRequestWithBody(400, invalidAttributeBody(['unknownAttribute']))
      )
      .mockResolvedValueOnce({});
    await updateSocialIdentityProvider({
      providerType: 'googleConfig',
      providerId: 'sample',
      providerData: withGetter(),
      state,
    });
    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(2);
    const second = putProviderByTypeAndId.mock.calls[1][0].providerData;
    expect(Object.keys(second)).toEqual(['unknownAttribute']);
    expect(runs).toBe(0);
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
      updateSocialIdentityProvider({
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
