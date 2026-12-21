import { jest } from '@jest/globals';
import type { OAuth2TrustedJwtIssuerSkeleton } from '../api/OAuth2TrustedJwtIssuerApi';
import {
  failedRequestWithBody,
  INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST,
  VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT,
} from '../test/utils/ErrorWrapping';
import { getHelpMetadataByMethod } from '../utils/HelpUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import type { OAuth2TrustedJwtIssuerExportInterface } from './OAuth2TrustedJwtIssuerOps';

/**
 * Unit tests for the trusted JWT issuer ops module. The api layer is replaced
 * by mocks; no recording, no tenant.
 */

const getOAuth2TrustedJwtIssuers = jest.fn(
  async (_args?: any): Promise<any> => ({ result: [] })
);
const getOAuth2TrustedJwtIssuer = jest.fn(
  async (_args?: any): Promise<any> => ({})
);
const putOAuth2TrustedJwtIssuer = jest.fn(
  async (args?: any): Promise<any> => args.issuerData
);
const deleteOAuth2TrustedJwtIssuerApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);

jest.unstable_mockModule('../api/OAuth2TrustedJwtIssuerApi', () => ({
  deleteOAuth2TrustedJwtIssuer: deleteOAuth2TrustedJwtIssuerApi,
  getOAuth2TrustedJwtIssuer,
  getOAuth2TrustedJwtIssuers,
  putOAuth2TrustedJwtIssuer,
}));

const {
  default: OAuth2TrustedJwtIssuerOps,
  importFirstOAuth2TrustedJwtIssuer,
  importOAuth2TrustedJwtIssuer,
  importOAuth2TrustedJwtIssuers,
  updateOAuth2TrustedJwtIssuer,
} = await import('./OAuth2TrustedJwtIssuerOps');

const printed: { message: any; type: string }[] = [];

function mockState({
  realm = 'alpha',
  deployment = 'cloud',
  verbose = false,
  debug = false,
} = {}) {
  return {
    getRealm: () => realm,
    getHost: () => 'https://openam-matrix.example.com/am',
    getDebugHandler: () => undefined,
    getPrintHandler: () => (message: any, type: string) =>
      printed.push({ message, type }),
    getVerbose: () => verbose,
    getDebug: () => debug,
    getDeploymentType: () => deployment,
    getAuthMode: () => 'noninteractive',
    getUseBearerTokenForAmApis: () => false,
    getAmVersion: () => '7.5.0',
    getUsername: () => 'matrix-admin',
    getFrodoVersion: () => '5.0.0-test',
  } as any;
}

function sampleIssuer(id = 'matrix-issuer'): OAuth2TrustedJwtIssuerSkeleton {
  return {
    _id: id,
    _rev: '-1',
    _provider: { _id: 'matrix-provider' },
    _type: {
      _id: 'TrustedJwtIssuer',
      name: 'OAuth2 Trusted JWT Issuer',
      collection: true,
    },
    issuer: `https://idp-${id}.matrix.example.com`,
    allowedSubjects: ['neo', 'trinity'],
    jwkSet: '{"keys":[]}',
  } as OAuth2TrustedJwtIssuerSkeleton;
}

function sampleExport(...ids: string[]): OAuth2TrustedJwtIssuerExportInterface {
  const trustedJwtIssuer: Record<string, OAuth2TrustedJwtIssuerSkeleton> = {};
  for (const id of ids) trustedJwtIssuer[id] = sampleIssuer(id);
  return { trustedJwtIssuer };
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** The 400 of a server that does not know an attribute of the body. */
function invalidAttributeError(validAttributes: string[]) {
  return {
    response: {
      status: 400,
      data: {
        code: 400,
        message: 'Invalid attribute specified.',
        detail: { validAttributes: [...validAttributes] },
      },
    },
  };
}

const VALID_ATTRIBUTES = [
  'issuer',
  'allowedSubjects',
  'jwksUri',
  'jwkSet',
  'consentedScopesClaim',
  'resourceOwnerIdentityClaim',
  'jwksCacheTimeout',
  'jwkStoreCacheMissCacheTime',
];

const CLOUD_ONLY_MESSAGE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

/** What the api layer rejects with when a request fails. */
function requestError(status: number, message: string) {
  return { response: { status, data: { message } } };
}

/** Run a call that must reject and return what it rejected with. */
async function rejection(call: () => Promise<unknown>): Promise<FrodoError> {
  return call().then(
    () => {
      throw new Error('expected a rejection');
    },
    (error) => error
  );
}

beforeEach(() => {
  printed.length = 0;
  getOAuth2TrustedJwtIssuers.mockReset();
  getOAuth2TrustedJwtIssuer.mockReset();
  deleteOAuth2TrustedJwtIssuerApi.mockReset();
  putOAuth2TrustedJwtIssuer.mockReset();
  putOAuth2TrustedJwtIssuer.mockImplementation(
    async (args?: any) => args.issuerData
  );
});

describe('the module does not modify what the caller hands in', () => {
  test('importOAuth2TrustedJwtIssuer(id)', async () => {
    const importData = sampleExport('matrix-one', 'matrix-two');
    const before = copy(importData);

    await importOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-two',
      importData,
      state: mockState(),
    });

    expect(importData).toEqual(before);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    const sent = putOAuth2TrustedJwtIssuer.mock.calls[0][0].issuerData;
    expect(sent._id).toBe('matrix-two');
    expect(sent).not.toHaveProperty('_rev');
    expect(sent).not.toHaveProperty('_provider');
  });

  test('importFirstOAuth2TrustedJwtIssuer', async () => {
    const importData = sampleExport('matrix-one', 'matrix-two');
    const before = copy(importData);

    await importFirstOAuth2TrustedJwtIssuer({
      importData,
      state: mockState(),
    });

    expect(importData).toEqual(before);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    const sent = putOAuth2TrustedJwtIssuer.mock.calls[0][0].issuerData;
    expect(sent._id).toBe('matrix-one');
    expect(sent).not.toHaveProperty('_rev');
    expect(sent).not.toHaveProperty('_provider');
  });

  test('importOAuth2TrustedJwtIssuers', async () => {
    const importData = sampleExport('matrix-one', 'matrix-two');
    const before = copy(importData);

    await importOAuth2TrustedJwtIssuers({ importData, state: mockState() });

    expect(importData).toEqual(before);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    for (const [args] of putOAuth2TrustedJwtIssuer.mock.calls) {
      expect(args.issuerData).not.toHaveProperty('_rev');
      expect(args.issuerData).not.toHaveProperty('_provider');
    }
  });

  test('an export object imported twice sends the same two bodies', async () => {
    const importData = sampleExport('matrix-one');
    const state = mockState();

    await importOAuth2TrustedJwtIssuers({ importData, state });
    await importOAuth2TrustedJwtIssuers({ importData, state });

    const [first, second] = putOAuth2TrustedJwtIssuer.mock.calls.map(
      ([args]) => args
    );
    expect(second).toEqual(first);
    expect(first.issuerData).toEqual({
      ...sampleIssuer('matrix-one'),
      _rev: undefined,
      _provider: undefined,
    });
    // The first import left the object as the second one needs it.
    expect(importData).toEqual(sampleExport('matrix-one'));
  });

  test('updateOAuth2TrustedJwtIssuer', async () => {
    const issuerData = sampleIssuer();
    const before = copy(issuerData);

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      state: mockState(),
    });

    expect(issuerData).toEqual(before);
  });
});

/** An issuer in the form the server serves and takes: every attribute wrapped as `{ value, inherited }`. */
function wrappedIssuer(extra: Record<string, unknown> = {}) {
  return {
    _id: 'matrix-issuer',
    _type: {
      _id: 'TrustedJwtIssuer',
      name: 'OAuth2 Trusted JWT Issuer',
      collection: true,
    },
    issuer: { value: 'https://idp.matrix.example.com', inherited: false },
    allowedSubjects: { value: ['neo', 'trinity'], inherited: false },
    jwksUri: { value: 'https://idp.matrix.example.com/jwks', inherited: false },
    jwkSet: { value: '{"keys":[]}', inherited: false },
    ...extra,
  } as unknown as OAuth2TrustedJwtIssuerSkeleton;
}

describe('the retry after "Invalid attribute specified."', () => {
  test('leaves out the top-level attribute that the server does not know, sends once more, and the caller keeps its object', async () => {
    const failure = invalidAttributeError(VALID_ATTRIBUTES);
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(failure);
    const issuerData = wrappedIssuer({
      zzUnknownAttribute: { value: 'x', inherited: false },
    });
    const before = copy(issuerData);

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      state: mockState(),
    });

    // the caller's object is as it was, and so is the answer of the server
    expect(issuerData).toEqual(before);
    expect(failure.response.data.detail.validAttributes).toEqual(
      VALID_ATTRIBUTES
    );
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    const first = putOAuth2TrustedJwtIssuer.mock.calls[0][0].issuerData;
    const second = putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData;
    expect(first).toBe(issuerData);
    expect(second).not.toBe(issuerData);
    // exactly the unknown attribute is gone; nothing else is touched
    expect(second).toEqual(wrappedIssuer());
    expect(Object.keys(second)).not.toContain('zzUnknownAttribute');
  });

  test('never strips what is inside a valid attribute: value and inherited of every wrapped attribute stay (the retry used to remove them)', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(VALID_ATTRIBUTES)
    );

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
      state: mockState(),
    });

    const second = putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData;
    for (const attribute of [
      'issuer',
      'allowedSubjects',
      'jwksUri',
      'jwkSet',
    ]) {
      expect(Object.keys(second[attribute]).sort()).toEqual([
        'inherited',
        'value',
      ]);
    }
    // the system attributes are not judged: _type keeps its name and collection
    expect(second._type).toEqual(wrappedIssuer()._type);
    expect(second._id).toBe('matrix-issuer');
  });

  test('says in ONE warning which attributes it leaves out, whatever the verbosity', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(VALID_ATTRIBUTES)
    );

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({
        zzUnknownAttribute: { value: 'x' },
        zzOtherAttribute: { value: 'y' },
      }),
      state: mockState({ verbose: false, debug: false }),
    });

    const warnings = printed.filter((p) => p.type === 'warn');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('matrix-issuer');
    expect(warnings[0].message).toContain(
      'zzUnknownAttribute, zzOtherAttribute'
    );
    expect(warnings[0].message).toContain('attributes');
    // no line per leaf of the body
    expect(printed.filter((p) => /Removing/.test(p.message))).toHaveLength(1);
    const second = putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData;
    expect(Object.keys(second).sort()).toEqual(
      Object.keys(wrappedIssuer()).sort()
    );
  });

  test('the plain form works too: the elements of an array and a null are values, not attributes', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(VALID_ATTRIBUTES)
    );
    const issuerData = {
      ...sampleIssuer(),
      jwksUri: null,
      allowedSubjects: ['neo', 'trinity'],
      zzUnknownAttribute: 'x',
    } as unknown as OAuth2TrustedJwtIssuerSkeleton;

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      state: mockState(),
    });

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    const second = putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData;
    expect(second.allowedSubjects).toEqual(['neo', 'trinity']);
    expect(second.jwksUri).toBeNull();
    expect(second._type).toEqual(sampleIssuer()._type);
    expect('zzUnknownAttribute' in second).toBe(false);
  });

  test('when no attribute of the body is unknown there is NO retry: one request, an error that says what the server accepts', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValue(
      invalidAttributeError(VALID_ATTRIBUTES)
    );

    const failure = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer(),
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(failure.message).toContain(
      'Error updating alpha realm trusted issuer matrix-issuer'
    );
    expect(failure.message).toContain(
      'none of the attributes of the issuer is unknown'
    );
    expect(failure.message).toContain('jwksUri');
    expect(printed.filter((p) => /Removing/.test(p.message))).toHaveLength(0);
  });

  test('when the server does not list the valid attributes there is NO retry and no crash', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValue({
      response: {
        status: 400,
        data: { code: 400, message: 'Invalid attribute specified.' },
      },
    });

    const failure = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(failure.message).toContain('did not say which ones it accepts');
    expect(failure.message).not.toMatch(/TypeError|undefined/);
  });

  test('an empty list of valid attributes is no list to repair with: ONE request, the error says that the server did not say what it accepts, the caller keeps its object', async () => {
    const failure = invalidAttributeError([]);
    putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);
    const issuerData = wrappedIssuer({
      zzUnknownAttribute: { value: 'x', inherited: false },
    });
    const before = copy(issuerData);

    const thrown = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData,
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(thrown.message).toContain(
      'Error updating alpha realm trusted issuer matrix-issuer'
    );
    expect(thrown.message).toContain('did not say which ones it accepts');
    expect(thrown.originalErrors).toEqual([failure]);
    expect(issuerData).toEqual(before);
    expect(printed.filter((p) => /Removing/.test(p.message))).toHaveLength(0);
  });

  test.each(INVALID_ATTRIBUTE_ANSWERS_WITH_AN_UNUSABLE_LIST)(
    'an unusable list (%s): no retry, ONE request, the error of the request is the cause',
    async (_name, body) => {
      const failure = failedRequestWithBody(400, body);
      putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);

      const thrown = await rejection(() =>
        updateOAuth2TrustedJwtIssuer({
          issuerId: 'matrix-issuer',
          issuerData: wrappedIssuer({
            zzUnknownAttribute: { value: 'x', inherited: false },
          }),
          state: mockState(),
        })
      );

      expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
      expect(thrown.originalErrors).toEqual([failure]);
      expect(thrown.message).toContain('did not say which ones it accepts');
      expect(printed.filter((p) => /Removing/.test(p.message))).toHaveLength(0);
    }
  );

  test('a very long list is used as before: only the unknown attribute is left out', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError([...names, ...VALID_ATTRIBUTES])
    );

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
      state: mockState(),
    });

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    expect(putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData).toEqual(
      wrappedIssuer()
    );
  });

  test('a failing second request is an error that names the issuer', async () => {
    const failure = invalidAttributeError(VALID_ATTRIBUTES);
    putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);

    await expect(
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
        state: mockState(),
      })
    ).rejects.toThrow(
      'Error updating alpha realm trusted issuer matrix-issuer'
    );
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
  });
});

describe('the retry after "Invalid attribute specified." with a list that names none of the attributes of the body', () => {
  // The retry keeps `_id` and `_type` by itself. A list that names no other attribute of the body would send a copy
  // that holds nothing of what the caller gave (frodo-lib#1275).
  const unknownBody = () =>
    wrappedIssuer({ zzUnknownAttribute: { value: 'x', inherited: false } });

  test.each(VALID_ATTRIBUTE_LISTS_THAT_KEEP_NOTHING_OF_AN_OBJECT)(
    '%s: no retry, ONE request, the error says that the server accepts none of the attributes, the caller keeps its object',
    async (_name, list) => {
      const failure = invalidAttributeError(list);
      putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);
      const issuerData = unknownBody();
      const before = copy(issuerData);
      const leftOutCallback = jest.fn();

      const thrown = await rejection(() =>
        updateOAuth2TrustedJwtIssuer({
          issuerId: 'matrix-issuer',
          issuerData,
          leftOutCallback,
          state: mockState(),
        })
      );

      expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
      expect(thrown.message).toContain(
        'Error updating alpha realm trusted issuer matrix-issuer'
      );
      expect(thrown.message).toContain(
        'accepts none of the attributes of the issuer'
      );
      expect(thrown.originalErrors).toEqual([failure]);
      expect(issuerData).toEqual(before);
      expect(leftOutCallback).not.toHaveBeenCalled();
      expect(printed.filter((p) => /Removing/.test(p.message))).toHaveLength(0);
    }
  );

  test('a list that names one attribute of the body: the retry carries that attribute and the system attributes, as before', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(['other', '__proto__', 'toString', 'issuer'])
    );
    const issuerData = unknownBody();
    const leftOutCallback = jest.fn();

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      leftOutCallback,
      state: mockState(),
    });

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    const { _id, _type, issuer } = wrappedIssuer();
    expect(putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData).toEqual({
      _id,
      _type,
      issuer,
    });
    expect(leftOutCallback).toHaveBeenCalledWith('matrix-issuer', [
      'allowedSubjects',
      'jwksUri',
      'jwkSet',
      'zzUnknownAttribute',
    ]);
  });

  test('one attribute of the body that matches among 20000 names that do not: the retry is the same as before', async () => {
    const names = Array.from({ length: 20000 }, (_, i) => `attribute${i}`);
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError([...names, 'jwkSet'])
    );

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: unknownBody(),
      state: mockState(),
    });

    const { _id, _type, jwkSet } = wrappedIssuer();
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    expect(putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData).toEqual({
      _id,
      _type,
      jwkSet,
    });
  });

  test('a list that names every attribute of the body leaves nothing unknown: no retry, as before', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValue(
      invalidAttributeError([
        'issuer',
        'allowedSubjects',
        'jwksUri',
        'jwkSet',
        'zzUnknownAttribute',
      ])
    );

    const thrown = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: unknownBody(),
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(thrown.message).toContain(
      'none of the attributes of the issuer is unknown'
    );
  });

  test('an attribute that the body owns and that is named like a member of every object is an attribute like any other', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(['constructor'])
    );
    const issuerData = unknownBody() as any;
    issuerData.constructor = { value: 'c', inherited: false };

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      state: mockState(),
    });

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    const second = putOAuth2TrustedJwtIssuer.mock.calls[1][0].issuerData;
    expect(Object.keys(second)).toEqual(['_id', '_type', 'constructor']);
  });

  test('a getter of the body is never run when the retry is refused', async () => {
    let runs = 0;
    const issuerData = unknownBody() as any;
    Object.defineProperty(issuerData, 'zzUnknownAttribute', {
      enumerable: true,
      configurable: true,
      get() {
        runs++;
        throw new Error('getter of an attribute');
      },
    });
    const failure = invalidAttributeError(['_id', '_type']);
    putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);

    const thrown = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData,
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(thrown.originalErrors).toEqual([failure]);
    expect(runs).toBe(0);
  });

  test('a body that cannot be read any more (a revoked proxy) is not repaired and the answer of the server is the cause', async () => {
    const failure = invalidAttributeError(['issuer']);
    const { proxy, revoke } = Proxy.revocable(unknownBody() as any, {});
    putOAuth2TrustedJwtIssuer.mockImplementation(async () => {
      revoke();
      throw failure;
    });

    const thrown = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: proxy,
        state: mockState(),
      })
    );

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(thrown).toBeInstanceOf(FrodoError);
    expect(thrown.originalErrors).toEqual([failure]);
  });
});

describe('the generated help describes issuers, not OAuth2 clients', () => {
  test.each([
    'importOAuth2TrustedJwtIssuer',
    'importFirstOAuth2TrustedJwtIssuer',
    'importOAuth2TrustedJwtIssuers',
  ])('%s', (methodName) => {
    const docs = getHelpMetadataByMethod(methodName);
    expect(docs).toHaveLength(1);
    expect(docs[0].description).toMatch(/trusted jwt issuer/i);
    expect(JSON.stringify(docs[0])).not.toMatch(/client/i);
  });

  test('the options that have no effect say so', () => {
    for (const methodName of [
      'exportOAuth2TrustedJwtIssuers',
      'exportOAuth2TrustedJwtIssuer',
      'importOAuth2TrustedJwtIssuer',
      'importFirstOAuth2TrustedJwtIssuer',
      'importOAuth2TrustedJwtIssuers',
    ]) {
      const [doc] = getHelpMetadataByMethod(methodName);
      const options = doc.params.find((p) => p.name === 'options');
      expect(options?.required).toBe(false);
      expect(options?.description).toMatch(/deprecated, has no effect/);
    }
  });

  test('the export methods are documented as promises', () => {
    for (const methodName of [
      'exportOAuth2TrustedJwtIssuers',
      'exportOAuth2TrustedJwtIssuer',
    ]) {
      const [doc] = getHelpMetadataByMethod(methodName);
      expect(doc.returns).toMatch(/^\{Promise</);
    }
  });
});

describe('readOAuth2TrustedJwtIssuers', () => {
  test('passes the list through', async () => {
    const issuers = [sampleIssuer('matrix-one'), sampleIssuer('matrix-two')];
    getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: issuers });

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(ops.readOAuth2TrustedJwtIssuers()).resolves.toBe(issuers);
    expect(getOAuth2TrustedJwtIssuers).toHaveBeenCalledWith({
      state: expect.anything(),
    });
  });

  test('the Cloud root realm (403 with the Cloud message) is an error with the code OPERATION_NOT_AVAILABLE, not an empty list', async () => {
    const failure = requestError(403, CLOUD_ONLY_MESSAGE);
    getOAuth2TrustedJwtIssuers.mockRejectedValue(failure);
    const ops = OAuth2TrustedJwtIssuerOps(
      mockState({ realm: '/', deployment: 'cloud' })
    );
    const error = await rejection(() => ops.readOAuth2TrustedJwtIssuers());
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(CLOUD_ONLY_MESSAGE);
    expect(error.originalErrors[0]).toBe(failure);
  });

  test.each([
    ['a 403 with another message', requestError(403, 'Forbidden')],
    ['a 500', requestError(500, 'Server Error')],
    // Characterisation: unlike the generic agent reads there is no type list
    // here, so a deployment that does not know the type fails.
    ['a 404', requestError(404, 'Not Found')],
  ])(
    '%s is an error that names the realm and keeps the cause',
    async (_name, failure) => {
      getOAuth2TrustedJwtIssuers.mockRejectedValue(failure);
      const ops = OAuth2TrustedJwtIssuerOps(mockState({ realm: 'alpha' }));

      const error = await rejection(() => ops.readOAuth2TrustedJwtIssuers());
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error reading alpha realm trusted issuers');
      expect(error.originalErrors[0]).toBe(failure);
    }
  );
});

describe('readOAuth2TrustedJwtIssuer', () => {
  test('passes the issuer through', async () => {
    const issuer = sampleIssuer('matrix-one');
    getOAuth2TrustedJwtIssuer.mockResolvedValue(issuer);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(ops.readOAuth2TrustedJwtIssuer('matrix-one')).resolves.toBe(
      issuer
    );
    expect(getOAuth2TrustedJwtIssuer).toHaveBeenCalledWith({
      id: 'matrix-one',
      state: expect.anything(),
    });
  });

  test('a failure names the issuer and keeps the cause', async () => {
    const failure = requestError(404, 'Not Found');
    getOAuth2TrustedJwtIssuer.mockRejectedValue(failure);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.readOAuth2TrustedJwtIssuer('matrix-one')
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'Error reading alpha realm trusted issuer matrix-one'
    );
    expect(error.originalErrors[0]).toBe(failure);
    expect(isNotFoundError(error)).toBe(true);
  });
});

describe('createOAuth2TrustedJwtIssuer', () => {
  test('an existing issuer is "already exists!" and nothing is written', async () => {
    getOAuth2TrustedJwtIssuer.mockResolvedValue(sampleIssuer('matrix-one'));

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.createOAuth2TrustedJwtIssuer('matrix-one', sampleIssuer('matrix-one'))
    );
    expect(error.message).toBe(
      'alpha realm trusted issuer matrix-one already exists!'
    );
    expect(putOAuth2TrustedJwtIssuer).not.toHaveBeenCalled();
  });

  test('a 404 on the existence check writes the issuer once', async () => {
    getOAuth2TrustedJwtIssuer.mockRejectedValue(requestError(404, 'Not Found'));
    const issuer = sampleIssuer('matrix-one');

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(
      ops.createOAuth2TrustedJwtIssuer('matrix-one', issuer)
    ).resolves.toBe(issuer);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledWith({
      id: 'matrix-one',
      issuerData: issuer,
      state: expect.anything(),
    });
  });

  test('another failure of the existence check is not "does not exist": nothing is written', async () => {
    getOAuth2TrustedJwtIssuer.mockRejectedValue(
      requestError(500, 'Server Error')
    );

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.createOAuth2TrustedJwtIssuer('matrix-one', sampleIssuer('matrix-one'))
    );
    expect(error.message).toBe(
      'Error checking if alpha realm trusted issuer matrix-one already exists'
    );
    expect(putOAuth2TrustedJwtIssuer).not.toHaveBeenCalled();
  });

  test('a failing write is an error that names the issuer', async () => {
    getOAuth2TrustedJwtIssuer.mockRejectedValue(requestError(404, 'Not Found'));
    putOAuth2TrustedJwtIssuer.mockRejectedValue(
      requestError(500, 'Server Error')
    );

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.createOAuth2TrustedJwtIssuer('matrix-one', sampleIssuer('matrix-one'))
    );
    expect(error.message).toBe(
      'Error creating alpha realm trusted issuer matrix-one'
    );
  });
});

describe('updateOAuth2TrustedJwtIssuer', () => {
  test('passes the answer of the server through', async () => {
    const answer = { ...sampleIssuer('matrix-one'), _rev: '-2' };
    putOAuth2TrustedJwtIssuer.mockResolvedValue(answer);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(
      ops.updateOAuth2TrustedJwtIssuer('matrix-one', sampleIssuer('matrix-one'))
    ).resolves.toBe(answer);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(putOAuth2TrustedJwtIssuer.mock.calls[0][0].id).toBe('matrix-one');
  });

  test('a 400 with another message is an error, not a retry', async () => {
    const failure = requestError(400, 'Invalid attribute value syntax');
    putOAuth2TrustedJwtIssuer.mockRejectedValue(failure);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.updateOAuth2TrustedJwtIssuer('matrix-one', sampleIssuer('matrix-one'))
    );
    expect(error.message).toBe(
      'Error updating alpha realm trusted issuer matrix-one'
    );
    expect(error.originalErrors[0]).toBe(failure);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
  });
});

describe('deleteOAuth2TrustedJwtIssuer', () => {
  test('returns what the api layer returns', async () => {
    const deleted = sampleIssuer('matrix-issuer');
    deleteOAuth2TrustedJwtIssuerApi.mockResolvedValue(deleted);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(
      ops.deleteOAuth2TrustedJwtIssuer('matrix-issuer')
    ).resolves.toBe(deleted);
    expect(deleteOAuth2TrustedJwtIssuerApi).toHaveBeenCalledWith({
      id: 'matrix-issuer',
      state: expect.anything(),
    });
  });

  test('a failed delete rejects with a FrodoError that names the realm and the issuer and keeps the cause', async () => {
    const failure = requestError(404, 'Not Found');
    deleteOAuth2TrustedJwtIssuerApi.mockRejectedValue(failure);

    const ops = OAuth2TrustedJwtIssuerOps(mockState({ realm: 'alpha' }));
    const error = await rejection(() =>
      ops.deleteOAuth2TrustedJwtIssuer('matrix-issuer')
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'Error deleting alpha realm trusted issuer matrix-issuer'
    );
    expect(error.originalErrors[0]).toBe(failure);
    expect(error.httpStatus).toBe(404);
    expect(isNotFoundError(error)).toBe(true);
  });

  test('the message names the realm of the state', async () => {
    deleteOAuth2TrustedJwtIssuerApi.mockRejectedValue(
      requestError(500, 'Server Error')
    );
    const ops = OAuth2TrustedJwtIssuerOps(
      mockState({ realm: '/', deployment: 'forgeops' })
    );
    await expect(
      ops.deleteOAuth2TrustedJwtIssuer('zion-issuer')
    ).rejects.toThrow('Error deleting / realm trusted issuer zion-issuer');
  });
});

describe('deleteOAuth2TrustedJwtIssuers', () => {
  test('deletes every issuer and returns them when nothing fails', async () => {
    getOAuth2TrustedJwtIssuers.mockResolvedValue({
      result: [{ _id: 'matrix-one' }, { _id: 'matrix-two' }],
    });
    deleteOAuth2TrustedJwtIssuerApi.mockImplementation(
      async ({ id }: { id: string }) => ({ _id: id })
    );

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await expect(ops.deleteOAuth2TrustedJwtIssuers()).resolves.toEqual([
      { _id: 'matrix-one' },
      { _id: 'matrix-two' },
    ]);
  });

  test('one failing delete of two: the error names the failed issuer, the other one is deleted', async () => {
    getOAuth2TrustedJwtIssuers.mockResolvedValue({
      result: [{ _id: 'matrix-one' }, { _id: 'matrix-two' }],
    });
    const failure = requestError(500, 'Server Error');
    deleteOAuth2TrustedJwtIssuerApi.mockImplementation(
      async ({ id }: { id: string }) => {
        if (id === 'matrix-one') throw failure;
        return { _id: id };
      }
    );

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() => ops.deleteOAuth2TrustedJwtIssuers());

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error deleting alpha realm trusted issuers');
    expect(error.originalErrors).toHaveLength(1);
    const nested = error.originalErrors[0] as FrodoError;
    expect(nested).toBeInstanceOf(FrodoError);
    expect(nested.message).toBe(
      'Error deleting alpha realm trusted issuer matrix-one'
    );
    expect(nested.originalErrors[0]).toBe(failure);
    // The delete went on after the failure.
    expect(deleteOAuth2TrustedJwtIssuerApi).toHaveBeenCalledTimes(2);
  });

  test('a failure to read the issuers is an error and nothing is deleted', async () => {
    getOAuth2TrustedJwtIssuers.mockRejectedValue(
      requestError(500, 'Server Error')
    );
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() => ops.deleteOAuth2TrustedJwtIssuers());
    expect(error.message).toBe('Error deleting alpha realm trusted issuers');
    expect(deleteOAuth2TrustedJwtIssuerApi).not.toHaveBeenCalled();
  });
});

describe('exportOAuth2TrustedJwtIssuers', () => {
  test('keys the issuers by id and adds the metadata', async () => {
    const one = sampleIssuer('matrix-one');
    const two = sampleIssuer('matrix-two');
    getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: [one, two] });

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const exported = await ops.exportOAuth2TrustedJwtIssuers();

    expect(Object.keys(exported.trustedJwtIssuer)).toEqual([
      'matrix-one',
      'matrix-two',
    ]);
    expect(exported.trustedJwtIssuer['matrix-one']).toEqual(one);
    expect(exported.meta).toMatchObject({
      origin: 'https://openam-matrix.example.com/am',
      exportedBy: 'matrix-admin',
    });
  });

  test('a realm without issuers gives an empty export', async () => {
    getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: [] });
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const exported = await ops.exportOAuth2TrustedJwtIssuers();
    expect(exported.trustedJwtIssuer).toEqual({});
    expect(exported.meta).toBeDefined();
  });

  test('the options that have no effect do not change the result', async () => {
    getOAuth2TrustedJwtIssuers.mockResolvedValue({
      result: [sampleIssuer('matrix-one')],
    });
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const plain = await ops.exportOAuth2TrustedJwtIssuers();
    const withOptions = await ops.exportOAuth2TrustedJwtIssuers({
      useStringArrays: false,
      deps: false,
    });
    expect(withOptions.trustedJwtIssuer).toEqual(plain.trustedJwtIssuer);
  });

  test('a failure to read is an error that names the realm', async () => {
    const failure = requestError(500, 'Server Error');
    getOAuth2TrustedJwtIssuers.mockRejectedValue(failure);
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() => ops.exportOAuth2TrustedJwtIssuers());
    expect(error.message).toBe('Error exporting alpha realm trusted issuers');
    expect(error.originalErrors[0].message).toBe(
      'Error reading alpha realm trusted issuers'
    );
  });
});

describe('exportOAuth2TrustedJwtIssuer', () => {
  test('exports the one issuer', async () => {
    const issuer = sampleIssuer('matrix-one');
    getOAuth2TrustedJwtIssuer.mockResolvedValue(issuer);

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const exported = await ops.exportOAuth2TrustedJwtIssuer('matrix-one');
    expect(exported.trustedJwtIssuer).toEqual({ 'matrix-one': issuer });
    expect(exported.meta).toBeDefined();
  });

  test('a failure names the issuer', async () => {
    getOAuth2TrustedJwtIssuer.mockRejectedValue(requestError(404, 'Not Found'));
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.exportOAuth2TrustedJwtIssuer('matrix-one')
    );
    expect(error.message).toBe(
      'Error exporting alpha realm trusted issuer matrix-one'
    );
    expect(isNotFoundError(error)).toBe(true);
  });
});

describe('importOAuth2TrustedJwtIssuer', () => {
  test('writes only the issuer with that id', async () => {
    const importData = sampleExport('matrix-one', 'matrix-two', 'matrix-three');
    const ops = OAuth2TrustedJwtIssuerOps(mockState());

    await ops.importOAuth2TrustedJwtIssuer('matrix-two', importData);

    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(putOAuth2TrustedJwtIssuer.mock.calls[0][0].id).toBe('matrix-two');
  });

  test('an id that the data does not hold is "not found in import data!" and nothing is written', async () => {
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.importOAuth2TrustedJwtIssuer(
        'zion-issuer',
        sampleExport('matrix-one')
      )
    );
    expect(error.message).toBe(
      'Trusted issuer zion-issuer not found in import data!'
    );
    expect(putOAuth2TrustedJwtIssuer).not.toHaveBeenCalled();
  });

  test('a failing write is an error that names the issuer', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValue(
      requestError(500, 'Server Error')
    );
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.importOAuth2TrustedJwtIssuer('matrix-one', sampleExport('matrix-one'))
    );
    expect(error.message).toBe(
      'Error importing alpha realm trusted issuer matrix-one'
    );
    expect(error.originalErrors).toHaveLength(1);
  });
});

describe('importFirstOAuth2TrustedJwtIssuer', () => {
  test('writes the first issuer only', async () => {
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.importFirstOAuth2TrustedJwtIssuer(
      sampleExport('matrix-one', 'matrix-two')
    );
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(putOAuth2TrustedJwtIssuer.mock.calls[0][0].id).toBe('matrix-one');
  });

  test('empty import data is "No trusted issuers found in import data!"', async () => {
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.importFirstOAuth2TrustedJwtIssuer({ trustedJwtIssuer: {} })
    );
    expect(error.message).toBe('No trusted issuers found in import data!');
    expect(putOAuth2TrustedJwtIssuer).not.toHaveBeenCalled();
  });

  test('a failing write is an error', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValue(
      requestError(500, 'Server Error')
    );
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const error = await rejection(() =>
      ops.importFirstOAuth2TrustedJwtIssuer(sampleExport('matrix-one'))
    );
    expect(error.message).toBe(
      'Error importing first alpha realm trusted issuer'
    );
  });
});

describe('importOAuth2TrustedJwtIssuers', () => {
  test('writes every issuer and returns the answers in order', async () => {
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const result = await ops.importOAuth2TrustedJwtIssuers(
      sampleExport('matrix-one', 'matrix-two')
    );
    expect(putOAuth2TrustedJwtIssuer.mock.calls.map(([a]) => a.id)).toEqual([
      'matrix-one',
      'matrix-two',
    ]);
    expect(result.map((issuer) => issuer._id)).toEqual([
      'matrix-one',
      'matrix-two',
    ]);
  });

  test('a failing write does not stop the others: one error with one nested error per failure', async () => {
    const failure = requestError(500, 'Server Error');
    putOAuth2TrustedJwtIssuer.mockImplementation(async (args: any) => {
      if (args.id === 'matrix-one') throw failure;
      return args.issuerData;
    });
    const ops = OAuth2TrustedJwtIssuerOps(mockState());

    const error = await rejection(() =>
      ops.importOAuth2TrustedJwtIssuers(
        sampleExport('matrix-one', 'matrix-two')
      )
    );

    expect(error.message).toBe('Error importing alpha realm trusted issuers');
    expect(error.originalErrors).toHaveLength(1);
    // since the result callback: the error of an item names the import and
    // keeps the error of the update as its cause
    expect(error.originalErrors[0].message).toBe(
      'Error importing alpha realm trusted issuer matrix-one'
    );
    expect(error.originalErrors[0].originalErrors[0].message).toBe(
      'Error updating alpha realm trusted issuer matrix-one'
    );
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
  });
});

describe('createOAuth2TrustedJwtIssuerExportTemplate', () => {
  test('has the metadata and no issuers', () => {
    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const template = ops.createOAuth2TrustedJwtIssuerExportTemplate();
    expect(template.trustedJwtIssuer).toEqual({});
    expect(template.meta).toMatchObject({
      origin: 'https://openam-matrix.example.com/am',
      exportTool: expect.any(String),
    });
  });
});

describe('deployment shapes', () => {
  // The module has no code that depends on the deployment type or on the
  // realm; the loop pins that it stays so. Realm names in messages are the
  // last element of the realm path ("/" for the root realm).
  test.each([
    ['cloud', 'alpha', 'alpha'],
    ['cloud', '/bravo', 'bravo'],
    ['classic', '/', '/'],
    ['forgeops', '/', '/'],
    ['forgeops', '/parent/child', 'child'],
  ])('%s, realm %s', async (deployment, realm, realmName) => {
    const state = mockState({ deployment, realm });
    const ops = OAuth2TrustedJwtIssuerOps(state);
    const issuer = sampleIssuer('matrix-one');

    // read
    getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: [issuer] });
    await expect(ops.readOAuth2TrustedJwtIssuers()).resolves.toEqual([issuer]);
    // export
    const exported = await ops.exportOAuth2TrustedJwtIssuers();
    expect(Object.keys(exported.trustedJwtIssuer)).toEqual(['matrix-one']);
    // create: a 404 on the check, then one write
    getOAuth2TrustedJwtIssuer.mockRejectedValue(requestError(404, 'Not Found'));
    await ops.createOAuth2TrustedJwtIssuer('matrix-one', issuer);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    // import
    await ops.importOAuth2TrustedJwtIssuers(sampleExport('matrix-two'));
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
    // every request got the state of the caller
    for (const [args] of putOAuth2TrustedJwtIssuer.mock.calls) {
      expect(args.state).toBe(state);
    }
    // an error names the realm
    deleteOAuth2TrustedJwtIssuerApi.mockRejectedValue(
      requestError(500, 'Server Error')
    );
    await expect(
      ops.deleteOAuth2TrustedJwtIssuer('matrix-one')
    ).rejects.toThrow(
      `Error deleting ${realmName} realm trusted issuer matrix-one`
    );
  });

  test('the Cloud root realm: the list throws the code, an export is empty, a delete of all throws the code and deletes nothing', async () => {
    getOAuth2TrustedJwtIssuers.mockRejectedValue(
      requestError(403, CLOUD_ONLY_MESSAGE)
    );
    const ops = OAuth2TrustedJwtIssuerOps(
      mockState({ deployment: 'cloud', realm: '/' })
    );
    expect(
      (await rejection(() => ops.readOAuth2TrustedJwtIssuers())).code
    ).toBe('OPERATION_NOT_AVAILABLE');
    const exported = await ops.exportOAuth2TrustedJwtIssuers();
    expect(exported.trustedJwtIssuer).toEqual({});
    expect(
      (await rejection(() => ops.deleteOAuth2TrustedJwtIssuers())).code
    ).toBe('OPERATION_NOT_AVAILABLE');
    expect(deleteOAuth2TrustedJwtIssuerApi).not.toHaveBeenCalled();
  });
});

describe('the result callback of the bulk functions', () => {
  /** A callback that records what it is called with. */
  function recorder() {
    const calls: { error?: FrodoError; result?: any }[] = [];
    const callback = jest.fn((error?: FrodoError, result?: any) => {
      calls.push({ error, result });
    });
    return { calls, callback };
  }

  describe('deleteOAuth2TrustedJwtIssuers', () => {
    const one = { _id: 'matrix-one' };
    const two = { _id: 'matrix-two' };
    const three = { _id: 'matrix-three' };

    beforeEach(() => {
      getOAuth2TrustedJwtIssuers.mockResolvedValue({
        result: [one, two, three],
      });
    });

    test('reports every issuer once, a failed one as an error that names it and keeps the cause; nothing throws; the others are still deleted', async () => {
      const failure = requestError(500, 'Server Error');
      deleteOAuth2TrustedJwtIssuerApi.mockImplementation(
        async ({ id }: { id: string }) => {
          if (id === 'matrix-two') throw failure;
          return { _id: id };
        }
      );
      const { calls, callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const result = await ops.deleteOAuth2TrustedJwtIssuers(callback);

      expect(result).toEqual([one, three]);
      expect(deleteOAuth2TrustedJwtIssuerApi).toHaveBeenCalledTimes(3);
      expect(calls).toHaveLength(3);
      expect(calls[0]).toEqual({ error: undefined, result: one });
      expect(calls[1].result).toBeUndefined();
      expect(calls[1].error).toBeInstanceOf(FrodoError);
      expect(calls[1].error.message).toBe(
        'Error deleting alpha realm trusted issuer matrix-two'
      );
      expect(calls[1].error.originalErrors[0]).toBe(failure);
      expect(calls[2]).toEqual({ error: undefined, result: three });
    });

    test('without a callback every issuer is tried and the failures are thrown as one error with one nested error each', async () => {
      deleteOAuth2TrustedJwtIssuerApi.mockImplementation(
        async ({ id }: { id: string }) => {
          if (id !== 'matrix-two') throw requestError(500, 'Server Error');
          return { _id: id };
        }
      );
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const error = await rejection(() => ops.deleteOAuth2TrustedJwtIssuers());

      expect(error.message).toBe('Error deleting alpha realm trusted issuers');
      expect(error.originalErrors.map((e) => e.message)).toEqual([
        'Error deleting alpha realm trusted issuer matrix-one',
        'Error deleting alpha realm trusted issuer matrix-three',
      ]);
      expect(deleteOAuth2TrustedJwtIssuerApi).toHaveBeenCalledTimes(3);
    });

    test('a failure to read the issuers throws also with a callback, and the callback is not called', async () => {
      getOAuth2TrustedJwtIssuers.mockRejectedValue(
        requestError(500, 'Server Error')
      );
      const { callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const error = await rejection(() =>
        ops.deleteOAuth2TrustedJwtIssuers(callback)
      );

      expect(error.message).toBe('Error deleting alpha realm trusted issuers');
      expect(callback).not.toHaveBeenCalled();
      expect(deleteOAuth2TrustedJwtIssuerApi).not.toHaveBeenCalled();
    });

    test('a realm without issuers: no request, no callback, empty result', async () => {
      getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: [] });
      const { callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());
      await expect(
        ops.deleteOAuth2TrustedJwtIssuers(callback)
      ).resolves.toEqual([]);
      expect(callback).not.toHaveBeenCalled();
      expect(deleteOAuth2TrustedJwtIssuerApi).not.toHaveBeenCalled();
    });
  });

  describe('importOAuth2TrustedJwtIssuers', () => {
    test('reports every issuer once, a failed one as an error that names it; nothing throws; the others are still imported', async () => {
      const failure = requestError(500, 'Server Error');
      putOAuth2TrustedJwtIssuer.mockImplementation(async (args: any) => {
        if (args.id === 'matrix-two') throw failure;
        return args.issuerData;
      });
      const importData = sampleExport(
        'matrix-one',
        'matrix-two',
        'matrix-three'
      );
      const before = copy(importData);
      const { calls, callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const result = await ops.importOAuth2TrustedJwtIssuers(
        importData,
        undefined,
        callback
      );

      expect(result.map((issuer) => issuer._id)).toEqual([
        'matrix-one',
        'matrix-three',
      ]);
      expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(3);
      expect(calls).toHaveLength(3);
      expect(calls[0].error).toBeUndefined();
      expect(calls[0].result._id).toBe('matrix-one');
      expect(calls[1].result).toBeUndefined();
      expect(calls[1].error.message).toBe(
        'Error importing alpha realm trusted issuer matrix-two'
      );
      // the cause chain: the import, the update, the request
      expect(calls[1].error.originalErrors[0].message).toBe(
        'Error updating alpha realm trusted issuer matrix-two'
      );
      expect(calls[1].error.originalErrors[0].originalErrors[0]).toBe(failure);
      expect(calls[2].error).toBeUndefined();
      expect(calls[2].result._id).toBe('matrix-three');
      // the data passed in is as it was
      expect(importData).toEqual(before);
    });

    test('without a callback every issuer is tried and the failures are thrown as one error with one nested error each', async () => {
      putOAuth2TrustedJwtIssuer.mockImplementation(async (args: any) => {
        if (args.id !== 'matrix-two') throw requestError(500, 'Server Error');
        return args.issuerData;
      });
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const error = await rejection(() =>
        ops.importOAuth2TrustedJwtIssuers(
          sampleExport('matrix-one', 'matrix-two', 'matrix-three')
        )
      );

      expect(error.message).toBe('Error importing alpha realm trusted issuers');
      expect(error.originalErrors.map((e) => e.message)).toEqual([
        'Error importing alpha realm trusted issuer matrix-one',
        'Error importing alpha realm trusted issuer matrix-three',
      ]);
      expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(3);
    });

    test.each([
      ['no issuers', { trustedJwtIssuer: {} }],
      ['no trustedJwtIssuer key', {}],
    ])('import data with %s is an empty import', async (_name, importData) => {
      const { callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      await expect(
        ops.importOAuth2TrustedJwtIssuers(
          importData as OAuth2TrustedJwtIssuerExportInterface,
          undefined,
          callback
        )
      ).resolves.toEqual([]);
      expect(putOAuth2TrustedJwtIssuer).not.toHaveBeenCalled();
      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe('exportOAuth2TrustedJwtIssuers', () => {
    test('reports every issuer of the export once, in order', async () => {
      const one = sampleIssuer('matrix-one');
      const two = sampleIssuer('matrix-two');
      getOAuth2TrustedJwtIssuers.mockResolvedValue({ result: [one, two] });
      const { calls, callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const exported = await ops.exportOAuth2TrustedJwtIssuers(
        undefined,
        callback
      );

      expect(calls).toEqual([
        { error: undefined, result: one },
        { error: undefined, result: two },
      ]);
      expect(Object.keys(exported.trustedJwtIssuer)).toEqual([
        'matrix-one',
        'matrix-two',
      ]);
    });

    test('a failure to read throws also with a callback, and the callback is not called', async () => {
      getOAuth2TrustedJwtIssuers.mockRejectedValue(
        requestError(500, 'Server Error')
      );
      const { callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(mockState());

      const error = await rejection(() =>
        ops.exportOAuth2TrustedJwtIssuers(undefined, callback)
      );

      expect(error.message).toBe('Error exporting alpha realm trusted issuers');
      expect(callback).not.toHaveBeenCalled();
    });

    test('the Cloud root realm reports nothing', async () => {
      getOAuth2TrustedJwtIssuers.mockRejectedValue(
        requestError(403, CLOUD_ONLY_MESSAGE)
      );
      const { callback } = recorder();
      const ops = OAuth2TrustedJwtIssuerOps(
        mockState({ realm: '/', deployment: 'cloud' })
      );
      const exported = await ops.exportOAuth2TrustedJwtIssuers(
        undefined,
        callback
      );
      expect(exported.trustedJwtIssuer).toEqual({});
      expect(callback).not.toHaveBeenCalled();
    });
  });
});

describe('the attributes that were left out reach the caller (frodo-lib#1107)', () => {
  /** The server refuses a body that has the unknown attribute, whatever the issuer, and takes any other. */
  function serverRefusesUnknownAttribute(): void {
    putOAuth2TrustedJwtIssuer.mockImplementation(async (args?: any) => {
      if (Object.keys(args.issuerData).some((key) => /^zz/.test(key))) {
        throw invalidAttributeError(VALID_ATTRIBUTES);
      }
      return args.issuerData;
    });
  }

  test('update: one callback, with the id and the names, after the second request has succeeded', async () => {
    serverRefusesUnknownAttribute();
    const callsWhenCalled: number[] = [];
    const leftOutCallback = jest.fn(
      (_issuerId: string, _attributes: string[]) =>
        callsWhenCalled.push(putOAuth2TrustedJwtIssuer.mock.calls.length)
    );

    const response = await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
      leftOutCallback,
      state: mockState(),
    });

    expect(leftOutCallback).toHaveBeenCalledTimes(1);
    expect(leftOutCallback).toHaveBeenCalledWith('matrix-issuer', [
      'zzUnknownAttribute',
    ]);
    // both requests were made when the callback was called: it follows the stored issuer
    expect(callsWhenCalled).toEqual([2]);
    // the answer is the stored issuer without the attribute, as it is without a callback
    expect(response).toEqual(wrappedIssuer());
  });

  test('update: every left-out attribute is named, in the order of the body, in an array that the callback may keep and change', async () => {
    serverRefusesUnknownAttribute();
    const kept: string[][] = [];
    const leftOutCallback = (_issuerId: string, attributes: string[]) => {
      kept.push(attributes);
      attributes.push('changed by the callback');
    };

    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({
        zzUnknownAttribute: { value: 'x' },
        zzOtherAttribute: { value: 'y' },
      }),
      leftOutCallback,
      state: mockState(),
    });
    await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData: wrappedIssuer({ zzThird: { value: 'z' } }),
      leftOutCallback,
      state: mockState(),
    });

    expect(kept[0].slice(0, 2)).toEqual([
      'zzUnknownAttribute',
      'zzOtherAttribute',
    ]);
    // a new array every time: the change of the first call does not reach the second
    expect(kept[1]).toEqual(['zzThird', 'changed by the callback']);
    expect(kept[0]).not.toBe(kept[1]);
  });

  test('update: nothing left out, nothing reported, and the answer is the one without a callback', async () => {
    const leftOutCallback = jest.fn();
    const issuerData = wrappedIssuer();

    const withCallback = await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      leftOutCallback,
      state: mockState(),
    });
    const withoutCallback = await updateOAuth2TrustedJwtIssuer({
      issuerId: 'matrix-issuer',
      issuerData,
      state: mockState(),
    });

    expect(leftOutCallback).not.toHaveBeenCalled();
    expect(withCallback).toEqual(withoutCallback);
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
  });

  test('update: the issuer could not be stored (the second request fails): nothing is reported as left out', async () => {
    putOAuth2TrustedJwtIssuer
      .mockRejectedValueOnce(invalidAttributeError(VALID_ATTRIBUTES))
      .mockRejectedValueOnce(requestError(500, 'Internal Server Error'));
    const leftOutCallback = jest.fn();

    const error = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
        leftOutCallback,
        state: mockState(),
      })
    );

    expect(error.message).toContain('Error updating');
    expect(leftOutCallback).not.toHaveBeenCalled();
  });

  test('update: a refusal that names no unknown attribute is no retry and nothing is reported', async () => {
    putOAuth2TrustedJwtIssuer.mockRejectedValueOnce(
      invalidAttributeError(VALID_ATTRIBUTES)
    );
    const leftOutCallback = jest.fn();

    const error = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer(),
        leftOutCallback,
        state: mockState(),
      })
    );

    expect(error.message).toContain(
      'none of the attributes of the issuer is unknown'
    );
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(1);
    expect(leftOutCallback).not.toHaveBeenCalled();
  });

  test('update: a callback that throws is not turned into a failed update of an issuer that was stored', async () => {
    serverRefusesUnknownAttribute();
    const thrown = new Error('the callback of the caller failed');

    const error = await rejection(() =>
      updateOAuth2TrustedJwtIssuer({
        issuerId: 'matrix-issuer',
        issuerData: wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
        leftOutCallback: () => {
          throw thrown;
        },
        state: mockState(),
      })
    );

    expect(error).toBe(thrown);
    // the issuer was stored: the second request succeeded
    expect(putOAuth2TrustedJwtIssuer).toHaveBeenCalledTimes(2);
  });

  test('create: the callback is told, like the update that it makes', async () => {
    serverRefusesUnknownAttribute();
    getOAuth2TrustedJwtIssuer.mockRejectedValue(requestError(404, 'Not Found'));
    const leftOutCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.createOAuth2TrustedJwtIssuer(
      'matrix-issuer',
      wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
      leftOutCallback
    );

    expect(leftOutCallback).toHaveBeenCalledTimes(1);
    expect(leftOutCallback).toHaveBeenCalledWith('matrix-issuer', [
      'zzUnknownAttribute',
    ]);
  });

  test('the facade of update passes the callback on', async () => {
    serverRefusesUnknownAttribute();
    const leftOutCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.updateOAuth2TrustedJwtIssuer(
      'matrix-issuer',
      wrappedIssuer({ zzUnknownAttribute: { value: 'x' } }),
      leftOutCallback
    );

    expect(leftOutCallback).toHaveBeenCalledWith('matrix-issuer', [
      'zzUnknownAttribute',
    ]);
  });

  test('import of one issuer by id: told for that issuer only', async () => {
    serverRefusesUnknownAttribute();
    const importData = sampleExport('matrix-one', 'matrix-two');
    (importData.trustedJwtIssuer['matrix-two'] as any).zzUnknownAttribute = {
      value: 'x',
    };
    const leftOutCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.importOAuth2TrustedJwtIssuer(
      'matrix-two',
      importData,
      undefined,
      leftOutCallback
    );

    expect(leftOutCallback).toHaveBeenCalledTimes(1);
    expect(leftOutCallback).toHaveBeenCalledWith('matrix-two', [
      'zzUnknownAttribute',
    ]);
  });

  test('import of the first issuer: told for the first issuer', async () => {
    serverRefusesUnknownAttribute();
    const importData = sampleExport('matrix-one', 'matrix-two');
    (importData.trustedJwtIssuer['matrix-one'] as any).zzUnknownAttribute = {
      value: 'x',
    };
    const leftOutCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.importFirstOAuth2TrustedJwtIssuer(
      importData,
      undefined,
      leftOutCallback
    );

    expect(leftOutCallback).toHaveBeenCalledTimes(1);
    expect(leftOutCallback).toHaveBeenCalledWith('matrix-one', [
      'zzUnknownAttribute',
    ]);
  });

  test('import of all issuers: once per issuer that was stored without attributes, with its own id and names, and the other callback and the answer are as before', async () => {
    serverRefusesUnknownAttribute();
    const importData = sampleExport('matrix-one', 'matrix-two', 'matrix-three');
    (importData.trustedJwtIssuer['matrix-one'] as any).zzUnknownAttribute = {
      value: 'x',
    };
    (importData.trustedJwtIssuer['matrix-three'] as any).zzOtherAttribute = {
      value: 'y',
    };
    const leftOutCallback = jest.fn();
    const resultCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    const imported = await ops.importOAuth2TrustedJwtIssuers(
      importData,
      undefined,
      resultCallback,
      leftOutCallback
    );

    expect(leftOutCallback.mock.calls).toEqual([
      ['matrix-one', ['zzUnknownAttribute']],
      ['matrix-three', ['zzOtherAttribute']],
    ]);
    // the clean issuer is not reported, and every issuer is a result as before
    expect(resultCallback).toHaveBeenCalledTimes(3);
    expect(
      resultCallback.mock.calls.every(([error]) => error === undefined)
    ).toBe(true);
    expect(imported).toHaveLength(3);
  });

  test('import of all issuers: an issuer that fails is not reported as stored without attributes', async () => {
    putOAuth2TrustedJwtIssuer.mockImplementation(async (args?: any) => {
      if (args.issuerData._id === 'matrix-one') {
        if ('zzUnknownAttribute' in args.issuerData) {
          throw invalidAttributeError(VALID_ATTRIBUTES);
        }
        throw requestError(500, 'Internal Server Error');
      }
      return args.issuerData;
    });
    const importData = sampleExport('matrix-one', 'matrix-two');
    (importData.trustedJwtIssuer['matrix-one'] as any).zzUnknownAttribute = {
      value: 'x',
    };
    const leftOutCallback = jest.fn();
    const resultCallback = jest.fn();

    const ops = OAuth2TrustedJwtIssuerOps(mockState());
    await ops.importOAuth2TrustedJwtIssuers(
      importData,
      undefined,
      resultCallback,
      leftOutCallback
    );

    expect(leftOutCallback).not.toHaveBeenCalled();
    expect(resultCallback.mock.calls[0][0]).toBeInstanceOf(FrodoError);
    expect(resultCallback.mock.calls[1][0]).toBeUndefined();
  });
});
