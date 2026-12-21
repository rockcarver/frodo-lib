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
