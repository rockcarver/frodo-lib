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
 * The same holds for a list that names attributes, but none of the attributes of the sections of the client: the
 * repair would leave the sections empty. A list that names at least one attribute of a section is used as before.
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

describe('updateOAuth2Client(): a list that names none of the attributes of the sections of the client', () => {
  /** A server that refuses the first write and would take any second write once the unknown attribute is gone. */
  function serverThatRefusesOnce(original: unknown): any[] {
    const sent: any[] = [];
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if ('unknownAttribute' in clientData.coreOAuth2ClientConfig)
        throw original;
      return clientData;
    });
    return sent;
  }

  /** The client as a read gives it: the id, the revision and the type, and the sections. */
  function readClient(): any {
    return {
      _id: 'sample-client',
      _rev: '1',
      _type: { _id: 'OAuth2Client', name: 'OAuth2 Client', collection: true },
      ...client(),
    };
  }

  test.each(VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT)(
    '4: %s: no repair, one request, the original error is the cause and the client keeps every attribute',
    async (_name, list) => {
      const original = failedRequestWithBody(400, invalidAttributeBody(list));
      const sent = serverThatRefusesOnce(original);
      const clientData = readClient();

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
      expect(sent).toEqual([readClient()]);
      expect(clientData).toEqual(readClient());
    }
  );

  test.each([
    [
      'one attribute of the first section',
      ['clientName'],
      {
        coreOAuth2ClientConfig: { clientName: 'Sample' },
        advancedOAuth2ClientConfig: {},
      },
    ],
    [
      'one attribute of the second section',
      ['descriptions'],
      {
        coreOAuth2ClientConfig: {},
        advancedOAuth2ClientConfig: { descriptions: [] },
      },
    ],
    [
      'one attribute among names it does not have',
      ['other', '__proto__', 'toString', '_type', 'clientName'],
      {
        coreOAuth2ClientConfig: { clientName: 'Sample' },
        advancedOAuth2ClientConfig: {},
      },
    ],
  ])(
    '5: a list that names %s of the client: the second request carries exactly that, as before',
    async (_name, list, expected) => {
      const sent = serverThatRefusesOnce(
        failedRequestWithBody(400, invalidAttributeBody(list))
      );

      await updateOAuth2Client({
        clientId: 'sample-client',
        clientData: client(),
        state,
      });

      expect(sent).toEqual([client(), expected]);
    }
  );

  test('6: one attribute that matches among 20000 names that do not: the second request is the same as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(400, invalidAttributeBody([...names, 'clientName']))
    );

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: client(),
      state,
    });

    expect(sent).toEqual([
      client(),
      {
        coreOAuth2ClientConfig: { clientName: 'Sample' },
        advancedOAuth2ClientConfig: {},
      },
    ]);
  });

  test('7: a list that names every attribute: the second request is the same as the first', async () => {
    const sent: any[] = [];
    let first = true;
    putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
      sent.push(JSON.parse(JSON.stringify(clientData)));
      if (first) {
        first = false;
        throw failedRequestWithBody(
          400,
          invalidAttributeBody([
            'clientName',
            'unknownAttribute',
            'descriptions',
          ])
        );
      }
      return clientData;
    });

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: client(),
      state,
    });

    expect(sent).toEqual([client(), client()]);
  });

  test('8: attributes that a section owns and that are named like members of every object are attributes like any other', async () => {
    const owning = (): any => ({
      coreOAuth2ClientConfig: JSON.parse(
        '{"__proto__":"p","constructor":"c","unknownAttribute":true}'
      ),
    });
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(
        400,
        invalidAttributeBody(['__proto__', 'constructor'])
      )
    );

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: owning(),
      state,
    });

    expect(sent).toHaveLength(2);
    expect(Object.keys(sent[1].coreOAuth2ClientConfig)).toEqual([
      '__proto__',
      'constructor',
    ]);
  });

  test('9: a member that is not a section is sent as it is, so the repair is sent as before', async () => {
    const sent = serverThatRefusesOnce(
      failedRequestWithBody(400, invalidAttributeBody(['other']))
    );

    await updateOAuth2Client({
      clientId: 'sample-client',
      clientData: { ...client(), note: 'kept' },
      state,
    });

    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      note: 'kept',
      coreOAuth2ClientConfig: {},
      advancedOAuth2ClientConfig: {},
    });
  });

  test('10: a section behind a getter is never run: the repair is refused, the answer of the server is kept', async () => {
    let runs = 0;
    const clientData = client();
    Object.defineProperty(clientData, 'overrideOAuth2ClientConfig', {
      enumerable: true,
      configurable: true,
      get() {
        runs++;
        throw new Error('getter of a section');
      },
    });
    const original = failedRequestWithBody(
      400,
      invalidAttributeBody(['clientName'])
    );
    putOAuth2Client.mockRejectedValue(original);

    await expectWrappedFailure(
      updateOAuth2Client({ clientId: 'sample-client', clientData, state }),
      MESSAGE,
      original
    );

    expect(putOAuth2Client).toHaveBeenCalledTimes(1);
    expect(runs).toBe(0);
  });

  test('11: a client that cannot be read any more (a revoked proxy) is not repaired and the answer of the server is kept', async () => {
    const original = failedRequestWithBody(
      400,
      invalidAttributeBody(['clientName'])
    );
    const { proxy, revoke } = Proxy.revocable(client(), {});
    putOAuth2Client.mockImplementation(async () => {
      revoke();
      throw original;
    });

    await expectWrappedFailure(
      updateOAuth2Client({
        clientId: 'sample-client',
        clientData: proxy,
        state,
      }),
      MESSAGE,
      original
    );
    expect(putOAuth2Client).toHaveBeenCalledTimes(1);
  });

  test('12: a section that cannot be read any more (a revoked proxy) is not repaired either', async () => {
    const original = failedRequestWithBody(
      400,
      invalidAttributeBody(['clientName'])
    );
    const { proxy, revoke } = Proxy.revocable({ unknownAttribute: true }, {});
    const clientData = { ...client(), coreOAuth2ClientConfig: proxy };
    putOAuth2Client.mockImplementation(async () => {
      revoke();
      throw original;
    });

    await expectWrappedFailure(
      updateOAuth2Client({ clientId: 'sample-client', clientData, state }),
      MESSAGE,
      original
    );
    expect(putOAuth2Client).toHaveBeenCalledTimes(1);
  });
});

describe('updateOAuth2Client(): a server that does not take the secret label', () => {
  const labelled = (core: Record<string, unknown>): any => ({
    coreOAuth2ClientConfig: { clientName: 'Sample', ...core },
  });
  const refusal = () =>
    failedRequestWithBody(
      400,
      invalidAttributeBody(['clientName', 'userpassword'])
    );

  test.each([
    ['as it is', { secretLabelIdentifier: 'zion', userpassword: null }],
    [
      'in the writable shape',
      {
        secretLabelIdentifier: { inherited: false, value: 'zion' },
        userpassword: { inherited: false, value: null },
      },
    ],
    ['with no userpassword at all', { secretLabelIdentifier: 'zion' }],
  ])(
    '13: a client with a label and no secret %s is not written without its label',
    async (_name, core) => {
      const original = refusal();
      putOAuth2Client.mockRejectedValue(original);

      await expectWrappedFailure(
        updateOAuth2Client({
          clientId: 'sample-client',
          clientData: labelled(core),
          state,
        }),
        `${MESSAGE}: the server does not list secretLabelIdentifier among the attributes that it takes, and a client that holds no secret is not sent again without its secret label`,
        original
      );
      expect(putOAuth2Client).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    [
      'holds a secret too',
      { secretLabelIdentifier: 'zion', userpassword: 'sample-secret' },
    ],
    ['has no identifier', { secretLabelIdentifier: { inherited: false } }],
    ['has an empty identifier', { secretLabelIdentifier: '' }],
  ])(
    '14: a client that %s is written again without the attribute',
    async (_name, core) => {
      const sent: any[] = [];
      putOAuth2Client.mockImplementation(async ({ clientData }: any) => {
        sent.push(JSON.parse(JSON.stringify(clientData)));
        if (sent.length === 1) throw refusal();
        return clientData;
      });

      await updateOAuth2Client({
        clientId: 'sample-client',
        clientData: labelled(core),
        state,
      });

      expect(sent).toHaveLength(2);
      expect(sent[1].coreOAuth2ClientConfig).not.toHaveProperty(
        'secretLabelIdentifier'
      );
    }
  );
});
