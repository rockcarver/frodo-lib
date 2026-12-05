/**
 * The callers of the reads that used to hide the answer "This operation is not available in PingOne Advanced Identity
 * Cloud." (HTTP 403), by what each one does with the refusal that its read now throws:
 *
 * - an export skips it: the result is what an empty realm gives, a debug line names the operation and the request, and
 *   nothing else is skipped (a 500 with the text of the platform in the body, a 403 of another text, a credential that
 *   lacks a scope are thrown),
 * - a delete of everything throws it, with the code on the error, and sends no delete,
 * - a question function answers no,
 * - a call that needs the thing (read one, delete one, import into) lets the error through, with the code on the error
 *   that it throws; the functions that wrap what they read in an error of their own keep the code in the chain.
 *
 * Only the api layer is faked, with real AxiosErrors as the api layer raises them.
 *
 * Run with:
 *
 *        npm run test:only src/ops/OperationNotAvailable.callers.unit
 *
 * Unit test: no recording and no tenant is needed. All values are made up.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import State from '../shared/State';
import { FrodoError } from './FrodoError';
import { InsufficientScopeError } from './RequiredScopesOps';

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/things';

const fns = {
  // reads
  getProviderStubs: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getListOfServices: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAuthenticationSettings: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getAgents: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentsByType: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentTypes: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentGroups: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getOAuth2Clients: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getOAuth2Client: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getOAuth2TrustedJwtIssuers: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getOAuth2Provider: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSecretStores: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSecretStore: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSocialIdentityProviders: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getCirclesOfTrust: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  // writes, none of which may be sent for a realm that refuses
  deleteProvider: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  deleteAgentByTypeAndId: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  deleteOAuth2Client: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  deleteOAuth2TrustedJwtIssuer: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  deleteSecretStore: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  deleteProviderByTypeAndId: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  deleteService: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  deleteServiceNextDescendent: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  deleteCircleOfTrust: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  createCircleOfTrust: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getService: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getServiceDescendents: jest.fn(
    async (_args?: unknown): Promise<unknown> => []
  ),
};
const writes = [
  fns.deleteProvider,
  fns.deleteAgentByTypeAndId,
  fns.deleteOAuth2Client,
  fns.deleteOAuth2TrustedJwtIssuer,
  fns.deleteSecretStore,
  fns.deleteProviderByTypeAndId,
  fns.deleteService,
  fns.deleteServiceNextDescendent,
  fns.deleteCircleOfTrust,
  fns.createCircleOfTrust,
];

const actualSaml2Api = await import('../api/Saml2Api');
const actualServiceApi = await import('../api/ServiceApi');
const actualAuthenticationSettingsApi =
  await import('../api/AuthenticationSettingsApi');
const actualAgentApi = await import('../api/AgentApi');
const actualOAuth2ClientApi = await import('../api/OAuth2ClientApi');
const actualOAuth2TrustedJwtIssuerApi =
  await import('../api/OAuth2TrustedJwtIssuerApi');
const actualOAuth2ProviderApi = await import('../api/OAuth2ProviderApi');
const actualSecretStoreApi = await import('../api/SecretStoreApi');
const actualSocialApi = await import('../api/SocialIdentityProvidersApi');
const actualCirclesApi = await import('../api/CirclesOfTrustApi');

jest.unstable_mockModule('../api/Saml2Api', () => ({
  ...actualSaml2Api,
  getProviderStubs: fns.getProviderStubs,
  deleteProvider: fns.deleteProvider,
}));
jest.unstable_mockModule('../api/ServiceApi', () => ({
  ...actualServiceApi,
  getListOfServices: fns.getListOfServices,
  deleteService: fns.deleteService,
  deleteServiceNextDescendent: fns.deleteServiceNextDescendent,
  getService: fns.getService,
  getServiceDescendents: fns.getServiceDescendents,
}));
jest.unstable_mockModule('../api/AuthenticationSettingsApi', () => ({
  ...actualAuthenticationSettingsApi,
  getAuthenticationSettings: fns.getAuthenticationSettings,
}));
jest.unstable_mockModule('../api/AgentApi', () => ({
  ...actualAgentApi,
  getAgents: fns.getAgents,
  getAgentsByType: fns.getAgentsByType,
  getAgentTypes: fns.getAgentTypes,
  getAgentGroups: fns.getAgentGroups,
  deleteAgentByTypeAndId: fns.deleteAgentByTypeAndId,
}));
jest.unstable_mockModule('../api/OAuth2ClientApi', () => ({
  ...actualOAuth2ClientApi,
  getOAuth2Clients: fns.getOAuth2Clients,
  getOAuth2Client: fns.getOAuth2Client,
  deleteOAuth2Client: fns.deleteOAuth2Client,
}));
jest.unstable_mockModule('../api/OAuth2TrustedJwtIssuerApi', () => ({
  ...actualOAuth2TrustedJwtIssuerApi,
  getOAuth2TrustedJwtIssuers: fns.getOAuth2TrustedJwtIssuers,
  deleteOAuth2TrustedJwtIssuer: fns.deleteOAuth2TrustedJwtIssuer,
}));
jest.unstable_mockModule('../api/OAuth2ProviderApi', () => ({
  ...actualOAuth2ProviderApi,
  getOAuth2Provider: fns.getOAuth2Provider,
}));
jest.unstable_mockModule('../api/SecretStoreApi', () => ({
  ...actualSecretStoreApi,
  getSecretStores: fns.getSecretStores,
  getSecretStore: fns.getSecretStore,
  deleteSecretStore: fns.deleteSecretStore,
}));
jest.unstable_mockModule('../api/SocialIdentityProvidersApi', () => ({
  ...actualSocialApi,
  getSocialIdentityProviders: fns.getSocialIdentityProviders,
  deleteProviderByTypeAndId: fns.deleteProviderByTypeAndId,
}));
jest.unstable_mockModule('../api/CirclesOfTrustApi', () => ({
  ...actualCirclesApi,
  getCirclesOfTrust: fns.getCirclesOfTrust,
  deleteCircleOfTrust: fns.deleteCircleOfTrust,
  createCircleOfTrust: fns.createCircleOfTrust,
}));

const { deleteSaml2Providers, exportSaml2Providers } =
  await import('./Saml2Ops');
const { deleteFullServices, exportServices, getFullServices } =
  await import('./ServiceOps');
const { exportAuthenticationSettings } =
  await import('./AuthenticationSettingsOps');
const {
  deleteAgent,
  deleteAgents,
  exportAgent,
  exportAgentGroup,
  exportAgentGroups,
  exportAgents,
  readAgent,
  readAgentGroup,
} = await import('./AgentOps');
const { isAgentTypeOffered } = await import('./internal/AgentTypeHelpers');
const { deleteOAuth2Clients, exportOAuth2Client, exportOAuth2Clients } =
  await import('./OAuth2ClientOps');
const { deleteOAuth2TrustedJwtIssuers, exportOAuth2TrustedJwtIssuers } =
  await import('./OAuth2TrustedJwtIssuerOps');
const {
  createSecretStoreMapping,
  deleteSecretStore,
  deleteSecretStoreMapping,
  deleteSecretStoreMappings,
  deleteSecretStores,
  exportSecretStores,
  readSecretStore,
  readSecretStoreMapping,
  readSecretStoreMappings,
  updateSecretStoreMapping,
} = await import('./SecretStoreOps');
const {
  deleteSocialIdentityProviders,
  exportSocialIdentityProviders,
  readSocialIdentityProvider,
} = await import('./IdpOps');
const {
  deleteCirclesOfTrust,
  exportCirclesOfTrust,
  importCircleOfTrust,
  importCirclesOfTrust,
  importFirstCircleOfTrust,
  readCirclesOfTrust,
} = await import('./CirclesOfTrustOps');
const { isCIMDProfileAvailable, readCIMDProfiles } =
  await import('./OAuth2CIMDProfileOps');

let hostCounter = 0;
/** A state of its own: the list of the agent types is cached for the life of the process, per host, realm and deployment. */
function makeState(deployment = 'cloud') {
  const state = State({});
  hostCounter += 1;
  state.setHost(`https://am-${hostCounter}.example.com/am`);
  state.setRealm('alpha');
  state.setDeploymentType(deployment);
  return state;
}
type TestState = ReturnType<typeof makeState>;

function answer(status: number, message: string | null): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST'
  );
  error.config = { url: URL, method: 'get' } as AxiosError['config'];
  error.response = {
    status,
    data: message === null ? null : { code: status, message },
  } as AxiosError['response'];
  return error;
}
const refused = () => answer(403, TEXT);

/**
 * The failures that are not the refusal, and that no caller may skip. A 404 is not in the list: the reads of the agents, of
 * the agent types and of the OAuth2 provider still answer an empty list or null for it (the matrix of the reads says so).
 */
const OTHER_FAILURES: [string, () => Error][] = [
  ['a 500 with the text of the platform in the body', () => answer(500, TEXT)],
  ['a 403 with another text', () => answer(403, 'Forbidden')],
  ['a 403 without a body', () => answer(403, null)],
  ['a 500', () => answer(500, 'Server Error')],
  ['a network error', () => new AxiosError('connect ECONNRESET', 'ECONNRESET')],
  [
    'a credential that lacks a scope',
    () =>
      new InsufficientScopeError(
        'the credential lacks a scope',
        null,
        'INSUFFICIENT_SCOPE'
      ),
  ],
];

async function thrownBy(call: () => Promise<unknown>): Promise<FrodoError> {
  try {
    await call();
  } catch (error) {
    return error as FrodoError;
  }
  throw new Error('expected the call to throw, but it returned');
}

/** Whether an error or an error nested in it has the code. */
function hasCode(error: unknown, code: string): boolean {
  const { code: own, originalErrors } = (error ?? {}) as {
    code?: string;
    originalErrors?: unknown[];
  };
  return (
    own === code || (originalErrors ?? []).some((cause) => hasCode(cause, code))
  );
}

const lines: string[] = [];
const skipLines = () => lines.filter((line) => line.includes('skipped'));

beforeEach(() => {
  Object.values(fns).forEach((fn) => fn.mockReset());
  fns.getServiceDescendents.mockResolvedValue([]);
  lines.length = 0;
});

/** A state with a debug handler that collects the lines. */
function withDebug(state: TestState): TestState {
  state.setDebugHandler((message) => lines.push(String(message)));
  return state;
}

const emptyPage = { result: [], resultCount: 0, pagedResultsCookie: null };

// ---------------------------------------------------------------------------------------------------------------
// E: an export skips the refusal and gives what an empty realm gives
// ---------------------------------------------------------------------------------------------------------------

type ExportCase = {
  name: string;
  /** the caller of the export that the CLI and the full export use, as the debug line names it */
  caller: string;
  deployment?: string;
  /** make every read of the export fail with the error */
  fail: (error: Error) => void;
  call: (state: TestState) => Promise<unknown>;
  /** what the export gives for an empty realm */
  empty: (result: any) => void;
};

const exportCases: ExportCase[] = [
  {
    name: 'exportSaml2Providers',
    caller: 'Saml2Ops.exportSaml2Providers',
    fail: (error) => fns.getProviderStubs.mockRejectedValue(error),
    call: (state) => exportSaml2Providers({ state }),
    empty: (result) => {
      expect(result.saml.hosted).toEqual({});
      expect(result.saml.remote).toEqual({});
      expect(result.saml.metadata).toEqual({});
    },
  },
  {
    name: 'exportAgents (a realm)',
    caller: 'AgentOps.exportAgents',
    fail: (error) => fns.getAgentTypes.mockRejectedValue(error),
    call: (state) => exportAgents({ state, globalConfig: false }),
    empty: (result) => expect(result.agent).toEqual({}),
  },
  {
    name: 'exportAgents (global)',
    caller: 'AgentOps.exportAgents',
    fail: (error) => fns.getAgents.mockRejectedValue(error),
    call: (state) => exportAgents({ state, globalConfig: true }),
    empty: (result) => expect(result.agent).toEqual({}),
  },
  {
    name: 'exportAgentGroups',
    caller: 'AgentOps.exportAgentGroups',
    fail: (error) => fns.getAgentGroups.mockRejectedValue(error),
    call: (state) => exportAgentGroups({ state }),
    empty: (result) => expect(result.agentGroup).toEqual({}),
  },
  {
    name: 'exportOAuth2Clients (the provider and the clients)',
    caller: 'OAuth2ClientOps.exportOAuth2Clients',
    fail: (error) => {
      fns.getOAuth2Provider.mockRejectedValue(error);
      fns.getOAuth2Clients.mockRejectedValue(error);
    },
    call: (state) => exportOAuth2Clients({ state }),
    empty: (result) => {
      expect(result.application).toEqual({});
      expect(result.script).toEqual({});
    },
  },
  {
    name: 'exportOAuth2Clients (only the clients)',
    caller: 'OAuth2ClientOps.exportOAuth2Clients',
    fail: (error) => {
      fns.getOAuth2Provider.mockResolvedValue({ _id: '' });
      fns.getOAuth2Clients.mockRejectedValue(error);
    },
    call: (state) => exportOAuth2Clients({ state }),
    empty: (result) => expect(result.application).toEqual({}),
  },
  {
    name: 'exportOAuth2TrustedJwtIssuers',
    caller: 'OAuth2TrustedJwtIssuerOps.exportOAuth2TrustedJwtIssuers',
    fail: (error) => fns.getOAuth2TrustedJwtIssuers.mockRejectedValue(error),
    call: (state) => exportOAuth2TrustedJwtIssuers({ state }),
    empty: (result) => expect(result.trustedJwtIssuer).toEqual({}),
  },
  {
    name: 'exportSecretStores (Cloud: the one store)',
    caller: 'SecretStoreOps.exportSecretStores',
    fail: (error) => fns.getSecretStore.mockRejectedValue(error),
    call: (state) => exportSecretStores({ globalConfig: false, state }),
    empty: (result) => expect(result.secretstore).toEqual({}),
  },
  {
    name: 'exportSecretStores (a list of stores)',
    caller: 'SecretStoreOps.exportSecretStores',
    deployment: 'forgeops',
    fail: (error) => fns.getSecretStores.mockRejectedValue(error),
    call: (state) => exportSecretStores({ globalConfig: false, state }),
    empty: (result) => expect(result.secretstore).toEqual({}),
  },
  {
    name: 'exportSocialIdentityProviders',
    caller: 'IdpOps.exportSocialIdentityProviders',
    fail: (error) => fns.getSocialIdentityProviders.mockRejectedValue(error),
    call: (state) => exportSocialIdentityProviders({ state }),
    empty: (result) => {
      expect(result.idp).toEqual({});
      expect(result.script).toEqual({});
    },
  },
  {
    name: 'exportAuthenticationSettings',
    caller: 'AuthenticationSettingsOps.exportAuthenticationSettings',
    fail: (error) => fns.getAuthenticationSettings.mockRejectedValue(error),
    call: (state) =>
      exportAuthenticationSettings({ globalConfig: false, state }),
    // as it was: the settings of a realm that refuses are null
    empty: (result) => expect(result.authentication).toBeNull(),
  },
  {
    name: 'exportServices',
    caller: 'ServiceOps.exportServices',
    fail: (error) => fns.getListOfServices.mockRejectedValue(error),
    call: (state) => exportServices({ globalConfig: false, state }),
    empty: (result) => expect(result.service).toEqual({}),
  },
  {
    name: 'exportCirclesOfTrust',
    caller: 'CirclesOfTrustOps.exportCirclesOfTrust',
    fail: (error) => fns.getCirclesOfTrust.mockRejectedValue(error),
    call: (state) => exportCirclesOfTrust({ state }),
    empty: (result) => expect(result.saml.cot).toEqual({}),
  },
];

describe.each(exportCases)(
  '$name on a realm that does not offer the thing',
  (c) => {
    test('1: gives what an empty realm gives, throws nothing, and a debug line names the operation and the request', async () => {
      const state = withDebug(makeState(c.deployment));
      c.fail(refused());

      c.empty(await c.call(state));

      expect(
        skipLines().some((line) => line.includes(`${c.caller}: skipped`))
      ).toBe(true);
      expect(skipLines().every((line) => line.includes(`[GET ${URL}]`))).toBe(
        true
      );
      expect(writes.every((write) => write.mock.calls.length === 0)).toBe(true);
    });

    test('2: skips the refusal that a read of the library throws, with the code', async () => {
      const state = withDebug(makeState(c.deployment));
      c.fail(
        new FrodoError(
          'Error reading things',
          refused(),
          'OPERATION_NOT_AVAILABLE'
        )
      );

      c.empty(await c.call(state));
    });

    test('3: needs no debug handler to skip', async () => {
      const state = makeState(c.deployment);
      c.fail(refused());

      c.empty(await c.call(state));
    });

    test.each(OTHER_FAILURES)(
      '4: %s is thrown, and nothing is skipped',
      async (_name, make) => {
        const state = withDebug(makeState(c.deployment));
        const cause = make();
        c.fail(cause);

        const error = await thrownBy(() => c.call(state));

        expect(error).toBeInstanceOf(FrodoError);
        expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(false);
        expect(skipLines()).toEqual([]);
      }
    );
  }
);

// ---------------------------------------------------------------------------------------------------------------
// D: a delete of everything throws the refusal and sends no delete
// ---------------------------------------------------------------------------------------------------------------

type DeleteCase = {
  name: string;
  deployment?: string;
  fail: (error: Error) => void;
  call: (state: TestState) => Promise<unknown>;
};

const deleteCases: DeleteCase[] = [
  {
    name: 'deleteSaml2Providers',
    fail: (error) => fns.getProviderStubs.mockRejectedValue(error),
    call: (state) => deleteSaml2Providers({ state }),
  },
  {
    name: 'deleteAgents (a realm)',
    fail: (error) => fns.getAgentTypes.mockRejectedValue(error),
    call: (state) => deleteAgents({ state }),
  },
  {
    name: 'deleteAgent',
    fail: (error) => fns.getAgentTypes.mockRejectedValue(error),
    call: (state) => deleteAgent({ agentId: 'agent1', state }),
  },
  {
    name: 'deleteOAuth2Clients',
    fail: (error) => fns.getOAuth2Clients.mockRejectedValue(error),
    call: (state) => deleteOAuth2Clients({ state }),
  },
  {
    name: 'deleteOAuth2TrustedJwtIssuers',
    fail: (error) => fns.getOAuth2TrustedJwtIssuers.mockRejectedValue(error),
    call: (state) => deleteOAuth2TrustedJwtIssuers({ state }),
  },
  {
    name: 'deleteSecretStores',
    deployment: 'forgeops',
    fail: (error) => fns.getSecretStores.mockRejectedValue(error),
    call: (state) => deleteSecretStores({ globalConfig: false, state }),
  },
  {
    name: 'deleteSocialIdentityProviders',
    fail: (error) => fns.getSocialIdentityProviders.mockRejectedValue(error),
    call: (state) => deleteSocialIdentityProviders({ state }),
  },
  {
    name: 'deleteFullServices',
    fail: (error) => fns.getListOfServices.mockRejectedValue(error),
    call: (state) => deleteFullServices({ globalConfig: false, state }),
  },
  {
    name: 'deleteCirclesOfTrust',
    fail: (error) => fns.getCirclesOfTrust.mockRejectedValue(error),
    call: (state) => deleteCirclesOfTrust({ state }),
  },
];

describe.each(deleteCases)(
  '$name on a realm that does not offer the thing',
  (c) => {
    test('5: throws an error with the code OPERATION_NOT_AVAILABLE, with the answer of the platform in the chain, and sends no delete', async () => {
      const state = withDebug(makeState(c.deployment));
      const cause = refused();
      c.fail(cause);

      const error = await thrownBy(() => c.call(state));

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
      // the error at the top reads like the error of the request, whatever the number of errors that wrap it
      expect(error.isHttpError).toBe(true);
      expect(error.httpStatus).toBe(403);
      expect(error.httpMessage).toBe(TEXT);
      let deepest: any = error;
      while (deepest.originalErrors?.length)
        deepest = deepest.originalErrors[0];
      expect(deepest).toBe(cause);
      expect(writes.every((write) => write.mock.calls.length === 0)).toBe(true);
      // a delete is not an export: the refusal is not skipped
      expect(skipLines()).toEqual([]);
    });

    test.each(OTHER_FAILURES)(
      '6: %s is thrown without the code, and sends no delete',
      async (_name, make) => {
        const state = withDebug(makeState(c.deployment));
        c.fail(make());

        const error = await thrownBy(() => c.call(state));

        expect(error).toBeInstanceOf(FrodoError);
        expect(error.code).toBeUndefined();
        expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(false);
        expect(writes.every((write) => write.mock.calls.length === 0)).toBe(
          true
        );
      }
    );
  }
);

describe('a delete of everything on a realm that offers the thing', () => {
  test('7: deletes what the read lists, and the empty realm deletes nothing and does not throw', async () => {
    const state = makeState();
    fns.getProviderStubs.mockResolvedValue({
      ...emptyPage,
      result: [{ _id: 'c3Ax', entityId: 'sp1', location: 'hosted' }],
    });
    fns.deleteProvider.mockResolvedValue({ _id: 'c3Ax' });
    expect(await deleteSaml2Providers({ state })).toEqual([{ _id: 'c3Ax' }]);
    expect(fns.deleteProvider).toHaveBeenCalledTimes(1);

    fns.getProviderStubs.mockResolvedValue(emptyPage);
    fns.deleteProvider.mockClear();
    expect(await deleteSaml2Providers({ state })).toEqual([]);
    expect(fns.deleteProvider).not.toHaveBeenCalled();
  });
});

describe('deleteCirclesOfTrust keeps the cause of a read that failed (it used to drop it)', () => {
  test('8: the error nests the failure of the read', async () => {
    const cause = answer(500, 'Server Error');
    fns.getCirclesOfTrust.mockRejectedValue(cause);

    const error = await thrownBy(() =>
      deleteCirclesOfTrust({ state: makeState() })
    );

    expect(error.message).toBe('Error deleting alpha realm circles of trust');
    expect(error.originalErrors).toHaveLength(1);
    expect((error.originalErrors[0] as FrodoError).originalErrors[0]).toBe(
      cause
    );
    expect(error.httpStatus).toBeNull();
  });
});

describe('a delete of everything whose read works but whose deletes are refused: no code on the error of the items', () => {
  // the code says that the realm does not offer the thing, which is what a refused read says. A refused delete of one
  // object says nothing of the others: the error names the objects, and the same function deleted the others
  const two = (items: object[]) => ({ ...emptyPage, result: items });
  const items = [
    {
      name: 'deleteOAuth2Clients',
      arrange: () => {
        fns.getOAuth2Clients.mockResolvedValue(
          two([{ _id: 'client1' }, { _id: 'client2' }])
        );
        return fns.deleteOAuth2Client;
      },
      call: (state: TestState) => deleteOAuth2Clients({ state }),
    },
    {
      name: 'deleteOAuth2TrustedJwtIssuers',
      arrange: () => {
        fns.getOAuth2TrustedJwtIssuers.mockResolvedValue(
          two([{ _id: 'issuer1' }, { _id: 'issuer2' }])
        );
        return fns.deleteOAuth2TrustedJwtIssuer;
      },
      call: (state: TestState) => deleteOAuth2TrustedJwtIssuers({ state }),
    },
    {
      name: 'deleteSaml2Providers',
      arrange: () => {
        fns.getProviderStubs.mockResolvedValue(
          two([
            { _id: 'c3Ax', entityId: 'sp1', location: 'hosted' },
            { _id: 'c3Ay', entityId: 'sp2', location: 'hosted' },
          ])
        );
        return fns.deleteProvider;
      },
      call: (state: TestState) => deleteSaml2Providers({ state }),
    },
    {
      name: 'deleteSocialIdentityProviders',
      arrange: () => {
        fns.getSocialIdentityProviders.mockResolvedValue(
          two([
            { _id: 'google', _type: { _id: 'googleConfig' } },
            { _id: 'github', _type: { _id: 'githubConfig' } },
          ])
        );
        return fns.deleteProviderByTypeAndId;
      },
      call: (state: TestState) => deleteSocialIdentityProviders({ state }),
    },
    {
      name: 'deleteCirclesOfTrust',
      arrange: () => {
        fns.getCirclesOfTrust.mockResolvedValue(
          two([
            { _id: 'cot1', trustedProviders: [] },
            { _id: 'cot2', trustedProviders: [] },
          ])
        );
        return fns.deleteCircleOfTrust;
      },
      call: (state: TestState) => deleteCirclesOfTrust({ state }),
    },
  ];

  test.each(items)(
    '8b: $name: one delete refused with the platform text and one done is an error without the code, and the other is deleted',
    async ({ arrange, call }) => {
      const state = withDebug(makeState());
      const remove = arrange();
      remove.mockRejectedValueOnce(refused());
      remove.mockResolvedValueOnce({ _id: 'done' });

      const error = await thrownBy(() => call(state));

      expect(error).toBeInstanceOf(FrodoError);
      // (the delete of one social provider is a call that needs the thing and may carry the code itself, one level down)
      expect(error.code).toBeUndefined();
      expect(error.httpStatus).toBeNull();
      expect(remove).toHaveBeenCalledTimes(2);
      expect(error.originalErrors).toHaveLength(1);
    }
  );

  test.each(items)(
    '8c: $name: every delete refused with the platform text is an error without the code as well, and each was tried',
    async ({ arrange, call }) => {
      const state = withDebug(makeState());
      const remove = arrange();
      remove.mockRejectedValue(refused());

      const error = await thrownBy(() => call(state));

      expect(error.code).toBeUndefined();
      expect(error.httpStatus).toBeNull();
      expect(remove).toHaveBeenCalledTimes(2);
      expect(error.originalErrors).toHaveLength(2);
    }
  );
});

describe('the page checks of readCirclesOfTrust reach its callers', () => {
  const NOT_A_PAGE: [string, unknown][] = [
    ['an empty object', {}],
    ['a login page', '<html><body>Sign in</body></html>'],
    ['a result that is null', { result: null }],
  ];
  const cut = {
    ...emptyPage,
    result: [{ _id: 'cot1', trustedProviders: [] }],
    pagedResultsCookie: 'abc',
  };

  test.each(NOT_A_PAGE)(
    '21: deleteCirclesOfTrust on an answer that is %s throws a plain error and deletes nothing',
    async (_name, body) => {
      fns.getCirclesOfTrust.mockResolvedValue(body);

      const error = await thrownBy(() =>
        deleteCirclesOfTrust({ state: makeState() })
      );

      expect(error.message).toBe('Error deleting alpha realm circles of trust');
      expect(error.code).toBeUndefined();
      expect(error.originalErrors[0].message).toBe(
        'Error reading alpha realm circles of trust'
      );
      expect(
        (error.originalErrors[0] as FrodoError).originalErrors[0].message
      ).toBe('The answer is not a page of circles of trust');
      expect(writes.every((write) => write.mock.calls.length === 0)).toBe(true);
    }
  );

  test('22: deleteCirclesOfTrust on a cut page deletes nothing (it deleted the circles of the first page before)', async () => {
    fns.getCirclesOfTrust.mockResolvedValue(cut);

    const error = await thrownBy(() =>
      deleteCirclesOfTrust({ state: makeState() })
    );

    expect(
      (error.originalErrors[0] as FrodoError).originalErrors[0].message
    ).toContain('a page of circles of trust that was cut');
    expect(fns.deleteCircleOfTrust).not.toHaveBeenCalled();
  });

  test.each([...NOT_A_PAGE, ['a cut page', cut] as [string, unknown]])(
    '23: exportCirclesOfTrust on an answer that is %s fails, and is not skipped as a refusal',
    async (_name, body) => {
      const state = withDebug(makeState());
      fns.getCirclesOfTrust.mockResolvedValue(body);

      const error = await thrownBy(() => exportCirclesOfTrust({ state }));

      expect(error.message).toBe(
        'Error exporting alpha realm circles of trust'
      );
      expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(false);
      expect(skipLines()).toEqual([]);
    }
  );

  test('24: an empty page is believed: nothing to export, nothing to delete, nothing thrown', async () => {
    const state = withDebug(makeState());
    fns.getCirclesOfTrust.mockResolvedValue({ ...emptyPage, resultCount: 5 });

    expect((await exportCirclesOfTrust({ state })).saml.cot).toEqual({});
    expect(await deleteCirclesOfTrust({ state })).toEqual([]);
    expect(fns.deleteCircleOfTrust).not.toHaveBeenCalled();
    expect(skipLines()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Q: a question function answers no
// ---------------------------------------------------------------------------------------------------------------

describe('the question functions', () => {
  test('9: isAgentTypeOffered answers false for the refusal, and writes a debug line', async () => {
    const state = withDebug(makeState());
    fns.getAgentTypes.mockRejectedValue(refused());

    expect(await isAgentTypeOffered({ agentType: 'CIMDProfile', state })).toBe(
      false
    );
    expect(skipLines()).toHaveLength(1);
    expect(skipLines()[0]).toContain('isAgentTypeOffered');
  });

  test('10: isCIMDProfileAvailable answers false for the refusal, and readCIMDProfiles answers an empty list, as they did', async () => {
    const state = makeState();
    fns.getAgentTypes.mockRejectedValue(refused());

    expect(await isCIMDProfileAvailable({ state })).toBe(false);
    expect(await readCIMDProfiles({ state })).toEqual([]);
  });

  test('11: they answer true where the realm lists the type', async () => {
    const state = makeState();
    fns.getAgentTypes.mockResolvedValue({
      result: [{ _id: 'CIMDProfile', name: 'CIMD', collection: true }],
    });

    expect(await isAgentTypeOffered({ agentType: 'CIMDProfile', state })).toBe(
      true
    );
    expect(await isCIMDProfileAvailable({ state })).toBe(true);
  });

  test.each(OTHER_FAILURES)(
    '12: %s is thrown by the question, it is not answered with no',
    async (_name, make) => {
      const state = makeState();
      fns.getAgentTypes.mockRejectedValue(make());

      const error = await thrownBy(() =>
        isAgentTypeOffered({ agentType: 'CIMDProfile', state })
      );
      expect(error).toBeInstanceOf(FrodoError);
      await expect(isCIMDProfileAvailable({ state })).rejects.toBeInstanceOf(
        FrodoError
      );
    }
  );

  test('13: a 404 for the list of types answers false, as it did', async () => {
    const state = makeState();
    fns.getAgentTypes.mockRejectedValue(answer(404, 'Not Found'));
    expect(await isAgentTypeOffered({ agentType: 'CIMDProfile', state })).toBe(
      false
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------
// T: a call that needs the thing lets the error through
// ---------------------------------------------------------------------------------------------------------------

type ThroughCase = {
  name: string;
  /** whether the error that the call throws has the code itself (not only an error nested in it) */
  top: boolean;
  deployment?: string;
  fail: (error: Error) => void;
  call: (state: TestState) => Promise<unknown>;
};

const throughCases: ThroughCase[] = [
  {
    name: 'readAgent',
    top: true,
    fail: (error) => fns.getAgentTypes.mockRejectedValue(error),
    call: (state) =>
      readAgent({ agentId: 'agent1', globalConfig: false, state }),
  },
  {
    name: 'exportAgent',
    top: true,
    fail: (error) => fns.getAgentTypes.mockRejectedValue(error),
    call: (state) =>
      exportAgent({ agentId: 'agent1', globalConfig: false, state }),
  },
  {
    name: 'getFullServices',
    top: true,
    fail: (error) => fns.getListOfServices.mockRejectedValue(error),
    call: (state) => getFullServices({ globalConfig: false, state }),
  },
  {
    name: 'readAgentGroup',
    top: true,
    fail: (error) => fns.getAgentGroups.mockRejectedValue(error),
    call: (state) => readAgentGroup({ groupId: 'group1', state }),
  },
  {
    name: 'exportAgentGroup',
    top: true,
    fail: (error) => fns.getAgentGroups.mockRejectedValue(error),
    call: (state) => exportAgentGroup({ groupId: 'group1', state }),
  },
  {
    name: 'readSocialIdentityProvider',
    top: true,
    fail: (error) => fns.getSocialIdentityProviders.mockRejectedValue(error),
    call: (state) =>
      readSocialIdentityProvider({ providerId: 'google', state }),
  },
  {
    name: 'exportOAuth2Client (the provider of the realm)',
    top: true,
    fail: (error) => {
      fns.getOAuth2Client.mockResolvedValue({ _id: 'client1' });
      fns.getOAuth2Provider.mockRejectedValue(error);
    },
    call: (state) => exportOAuth2Client({ clientId: 'client1', state }),
  },
  {
    name: 'importCircleOfTrust (the providers that exist)',
    top: true,
    fail: (error) => fns.getProviderStubs.mockRejectedValue(error),
    call: (state) =>
      importCircleOfTrust({
        cotId: 'cot1',
        importData: {
          saml: {
            cot: { cot1: { _id: 'cot1', trustedProviders: ['sp1|saml2'] } },
          },
        } as any,
        state,
      }),
  },
  {
    name: 'importFirstCircleOfTrust (the providers that exist)',
    top: true,
    fail: (error) => fns.getProviderStubs.mockRejectedValue(error),
    call: (state) =>
      importFirstCircleOfTrust({
        importData: {
          saml: {
            cot: { cot1: { _id: 'cot1', trustedProviders: ['sp1|saml2'] } },
          },
        } as any,
        state,
      }),
  },
  {
    name: 'readCirclesOfTrust',
    top: true,
    fail: (error) => fns.getCirclesOfTrust.mockRejectedValue(error),
    call: (state) => readCirclesOfTrust({ state }),
  },
  {
    name: 'importCirclesOfTrust (the providers that exist)',
    top: true,
    fail: (error) => fns.getProviderStubs.mockRejectedValue(error),
    call: (state) =>
      importCirclesOfTrust({
        importData: {
          saml: {
            cot: { cot1: { _id: 'cot1', trustedProviders: ['sp1|saml2'] } },
          },
        } as any,
        state,
      }),
  },
  {
    name: 'exportOAuth2Client (the client of the realm)',
    top: true,
    fail: (error) => fns.getOAuth2Client.mockRejectedValue(error),
    call: (state) => exportOAuth2Client({ clientId: 'client1', state }),
  },
  {
    name: 'deleteSecretStore (the secret store that is looked for; a Cloud tenant refuses the delete before any request)',
    top: false,
    deployment: 'forgeops',
    fail: (error) => fns.getSecretStores.mockRejectedValue(error),
    call: (state) =>
      deleteSecretStore({
        secretStoreId: 'default-keystore',
        secretStoreTypeId: undefined,
        globalConfig: false,
        state,
      }),
  },
  {
    name: 'updateSecretStoreMapping (the secret store that is looked for; it wraps nothing)',
    top: true,
    fail: (error) => fns.getSecretStore.mockRejectedValue(error),
    call: (state) =>
      updateSecretStoreMapping({
        secretStoreId: 'ESV',
        secretStoreTypeId: undefined,
        secretStoreMappingData: { secretId: 'esv.a.b' } as any,
        globalConfig: false,
        state,
      }),
  },
  // the other secret store functions wrap what they read in an error of their own: the code is in the chain, not on top
  ...(
    [
      [
        'readSecretStore',
        (state: TestState) =>
          readSecretStore({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            globalConfig: false,
            state,
          }),
      ],
      [
        'readSecretStoreMappings',
        (state: TestState) =>
          readSecretStoreMappings({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            globalConfig: false,
            state,
          }),
      ],
      [
        'readSecretStoreMapping',
        (state: TestState) =>
          readSecretStoreMapping({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            secretId: 'esv.a.b',
            globalConfig: false,
            state,
          }),
      ],
      [
        'createSecretStoreMapping',
        (state: TestState) =>
          createSecretStoreMapping({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            secretStoreMappingData: { secretId: 'esv.a.b' } as any,
            globalConfig: false,
            state,
          }),
      ],
      [
        'deleteSecretStoreMapping',
        (state: TestState) =>
          deleteSecretStoreMapping({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            secretId: 'esv.a.b',
            globalConfig: false,
            state,
          }),
      ],
      [
        'deleteSecretStoreMappings',
        (state: TestState) =>
          deleteSecretStoreMappings({
            secretStoreId: 'ESV',
            secretStoreTypeId: undefined,
            globalConfig: false,
            state,
          }),
      ],
    ] as [string, (state: TestState) => Promise<unknown>][]
  ).map(([name, call]): ThroughCase => ({
    name: `${name} (the secret store that is looked for)`,
    top: false,
    fail: (error) => fns.getSecretStore.mockRejectedValue(error),
    call,
  })),
];

describe.each(throughCases)(
  '$name on a realm that does not offer the thing',
  (c) => {
    test('14: throws the error with the code in its chain, and no write is sent', async () => {
      const state = withDebug(makeState(c.deployment));
      c.fail(refused());

      const error = await thrownBy(() => c.call(state));

      expect(error).toBeInstanceOf(FrodoError);
      expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(true);
      // the functions that let the error of a read through, or wrap it with wrapFailure, carry the code on the error that
      // they throw, and it reads like the error of the request
      if (c.top) {
        expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
        expect(error.httpStatus).toBe(403);
        expect(error.httpMessage).toBe(TEXT);
      } else {
        // the functions that wrap what they read in an error of their own keep the code in the chain
        expect(error.code).toBeUndefined();
      }
      expect(writes.every((write) => write.mock.calls.length === 0)).toBe(true);
      expect(skipLines()).toEqual([]);
    });

    test.each(OTHER_FAILURES)(
      '15: %s is thrown without the code',
      async (_name, make) => {
        const state = withDebug(makeState(c.deployment));
        c.fail(make());

        const error = await thrownBy(() => c.call(state));

        expect(error).toBeInstanceOf(FrodoError);
        expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(false);
      }
    );
  }
);

describe('what the callers of a realm that offers the thing still do', () => {
  test('16: an export gives the providers, and skips nothing', async () => {
    const state = withDebug(makeState());
    fns.getSocialIdentityProviders.mockResolvedValue({
      ...emptyPage,
      result: [{ _id: 'google', _type: { _id: 'googleConfig' } }],
    });

    const exported = await exportSocialIdentityProviders({
      options: { deps: false, useStringArrays: true },
      state,
    });

    expect(Object.keys(exported.idp)).toEqual(['google']);
    expect(skipLines()).toEqual([]);
  });

  test('17: an export of a realm with no providers gives none, and skips nothing', async () => {
    const state = withDebug(makeState());
    fns.getSocialIdentityProviders.mockResolvedValue(emptyPage);

    const exported = await exportSocialIdentityProviders({ state });

    expect(exported.idp).toEqual({});
    expect(skipLines()).toEqual([]);
  });
});

describe('exportServices, the caller of getFullServices', () => {
  test('18: a realm that offers services: the export holds what the read answers, and skips nothing', async () => {
    const state = withDebug(makeState());
    fns.getListOfServices.mockResolvedValue({
      ...emptyPage,
      result: [{ _id: 'svc1', _type: { name: 'Social' } }],
    });
    fns.getService.mockResolvedValue({
      _id: 'svc1',
      _type: { _id: 'svc1', name: 'Social' },
    });

    const exported = await exportServices({ globalConfig: false, state });

    expect(Object.keys(exported.service)).toEqual(['svc1']);
    expect(skipLines()).toEqual([]);
  });

  test('19: with a result callback, a realm that does not offer services exports none, the callback is not called, and the refusal is skipped', async () => {
    const state = withDebug(makeState());
    fns.getListOfServices.mockRejectedValue(refused());
    const resultCallback = jest.fn();

    const exported = await exportServices({
      globalConfig: false,
      resultCallback,
      state,
    });

    expect(exported.service).toEqual({});
    expect(resultCallback).not.toHaveBeenCalled();
    expect(skipLines()).toHaveLength(1);
    expect(skipLines()[0]).toContain('ServiceOps.exportServices: skipped');
  });

  test('20: a service whose own reads are refused is still skipped by getFullServices itself (a per-service skip that this change leaves as it is)', async () => {
    const state = withDebug(makeState());
    fns.getListOfServices.mockResolvedValue({
      ...emptyPage,
      result: [{ _id: 'svc1', _type: { name: 'Social' } }],
    });
    fns.getService.mockRejectedValue(refused());
    fns.getServiceDescendents.mockRejectedValue(refused());

    expect(await getFullServices({ globalConfig: false, state })).toEqual([]);
    expect(
      skipLines().some((line) => line.includes('skipped service svc1'))
    ).toBe(true);
  });
});
