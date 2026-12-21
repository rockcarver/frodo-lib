/**
 * Run tests
 *
 *        npm run test:only OAuth2ClientOps.updateOAuth2Client
 *
 * `updateOAuth2Client()` repairs one refusal of the server: a 400 "Invalid attribute specified." names the attributes
 * the server accepts (`detail.validAttributes`), the function removes the others from the sections of the client and
 * writes again. It read the list without asking whether the answer has it, inside the block that wraps the failure of
 * the second write. An answer that carries the message but no list made the read throw a `TypeError`, and the caller got
 * a `FrodoError` whose only cause was that `TypeError`: the answer of the server was lost (frodo-lib#1266).
 *
 * Now the repair starts only when the answer carries a list it can rely on: a non-empty list of names. Any other answer
 * ends as every other failure of the write: a `FrodoError` that keeps the error of the request as its cause. That
 * includes an empty list: it names no attribute, so the repair would leave out every attribute of every section and
 * write the client with nothing of what the caller sent (frodo-lib#1275).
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
} from '../test/utils/ErrorWrapping';

const putOAuth2Client = jest.fn<(...args: any[]) => Promise<any>>();

const actualApi = await import('../api/OAuth2ClientApi');
jest.unstable_mockModule('../api/OAuth2ClientApi', () => ({
  ...actualApi,
  putOAuth2Client,
}));

const { updateOAuth2Client } = await import('./OAuth2ClientOps');

const state = StateImpl({});
state.setRealm('alpha');

const MESSAGE = 'Error updating alpha realm oauth2 client sample-client';

function client(): any {
  return {
    coreOAuth2ClientConfig: { clientName: 'Sample', unknownAttribute: true },
    advancedOAuth2ClientConfig: { descriptions: [] },
  };
}

beforeEach(() => {
  putOAuth2Client.mockReset();
});

describe('updateOAuth2Client(): "Invalid attribute specified." without the list', () => {
  test.each(INVALID_ATTRIBUTE_ANSWERS_WITHOUT_THE_LIST)(
    '1: %s: the original error is the cause, not a TypeError',
    async (_name, body) => {
      const original = failedRequestWithBody(400, body);
      putOAuth2Client.mockRejectedValue(original);

      await expectWrappedFailure(
        updateOAuth2Client({
          clientId: 'sample-client',
          clientData: client(),
          state,
        }),
        MESSAGE,
        original
      );
      expect(putOAuth2Client).toHaveBeenCalledTimes(1);
    }
  );

  test.each(INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST)(
    '1b: %s: no repair, one request, the original error is the cause and the client keeps every attribute',
    async (_name, body) => {
      const original = failedRequestWithBody(400, body);
      putOAuth2Client.mockRejectedValue(original);
      const clientData = client();

      await expectWrappedFailure(
        updateOAuth2Client({
          clientId: 'sample-client',
          clientData,
          state,
        }),
        MESSAGE,
        original
      );
      expect(putOAuth2Client).toHaveBeenCalledTimes(1);
      expect(clientData).toEqual(client());
    }
  );
});

describe('updateOAuth2Client(): other answers', () => {
  test('2: an answer that carries the list: the other attributes are left out and the client is written again', async () => {
    // the function removes attributes from the object it sent: keep what was sent
    const sent: any[] = [];
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if ('unknownAttribute' in clientData.coreOAuth2ClientConfig)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['clientName', 'descriptions'] },
        });
      return clientData;
    });

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: client(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(sent[0].coreOAuth2ClientConfig).toHaveProperty('unknownAttribute');
    expect(sent[1].coreOAuth2ClientConfig).not.toHaveProperty(
      'unknownAttribute'
    );
    expect(sent[1].coreOAuth2ClientConfig).toHaveProperty(
      'clientName',
      'Sample'
    );
  });

  test('2b: an empty list: nothing is left out, the client is written once and the error of the request is the cause', async () => {
    // a server that refuses the first write with an empty list and would take any second write
    const sent: any[] = [];
    const original = failedRequestWithBody(400, {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: [] },
    });
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if ('unknownAttribute' in clientData.coreOAuth2ClientConfig)
        throw original;
      return clientData;
    });
    const clientData = client();

    await expectWrappedFailure(
      updateOAuth2Client({ clientId: 'sample-client', clientData, state }),
      MESSAGE,
      original
    );

    expect(putOAuth2Client).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([client()]);
    // the object of the caller is as it was passed in
    expect(clientData).toEqual(client());
  });

  test('2c: a non-empty list: the second request carries exactly the attributes of the list', async () => {
    const sent: any[] = [];
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if ('unknownAttribute' in clientData.coreOAuth2ClientConfig)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: ['clientName', 'descriptions'] },
        });
      return clientData;
    });

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: client(),
      state,
    });

    expect(sent).toEqual([
      client(),
      {
        coreOAuth2ClientConfig: { clientName: 'Sample' },
        advancedOAuth2ClientConfig: { descriptions: [] },
      },
    ]);
  });

  test('2d: a very long list is used as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent: any[] = [];
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if ('unknownAttribute' in clientData.coreOAuth2ClientConfig)
        throw failedRequestWithBody(400, {
          message: 'Invalid attribute specified.',
          detail: { validAttributes: [...names, 'clientName', 'descriptions'] },
        });
      return clientData;
    });

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: client(),
      state,
    });

    expect(sent).toEqual([
      client(),
      {
        coreOAuth2ClientConfig: { clientName: 'Sample' },
        advancedOAuth2ClientConfig: { descriptions: [] },
      },
    ]);
  });

  test('3: another 400 is wrapped as it is and the client is not written again', async () => {
    const original = failedRequestWithBody(400, { message: 'Bad request' });
    putOAuth2Client.mockRejectedValue(original);

    await expectWrappedFailure(
      updateOAuth2Client({
        clientId: 'sample-client',
        clientData: client(),
        state,
      }),
      MESSAGE,
      original
    );
    expect(putOAuth2Client).toHaveBeenCalledTimes(1);
  });
});
