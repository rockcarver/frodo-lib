/**
 * Run tests
 *
 *        npm run test:only AdminFederationOps.createAdminFederationProvider
 *
 * `createAdminFederationProvider()` takes the id of the provider as an optional argument (the facade says `providerId?`, and
 * so does the MCP capability), but the function put it into the path of the request as it was: a call that left it out wrote to
 * `.../SocialIdentityProviders/<type>/undefined`. The id now comes from `_id` of the provider data when it is left out, and a
 * call that has no id anywhere fails before any request.
 *
 * The api layer is replaced by functions that record what they get.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { FrodoError } from '../FrodoError';

const getAdminFederationProviders = jest.fn<(...args: any[]) => Promise<any>>();
const putProviderByTypeAndId = jest.fn<(...args: any[]) => Promise<any>>();

const actualApi = await import('../../api/cloud/AdminFederationProvidersApi');
jest.unstable_mockModule('../../api/cloud/AdminFederationProvidersApi', () => ({
  ...actualApi,
  getAdminFederationProviders,
  putProviderByTypeAndId,
}));

const { createAdminFederationProvider } = await import('./AdminFederationOps');

const state = StateImpl({});
state.setRealm('alpha');

const provider = (id?: string): any => ({
  ...(id ? { _id: id } : {}),
  clientId: 'sample-client',
});

beforeEach(() => {
  getAdminFederationProviders.mockReset();
  putProviderByTypeAndId.mockReset();
  getAdminFederationProviders.mockResolvedValue({ result: [] });
  putProviderByTypeAndId.mockImplementation(
    async ({ providerData }: any) => providerData
  );
});

describe('createAdminFederationProvider(): the id of the provider', () => {
  test('1: a given id is the id of the request', async () => {
    await createAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: 'given',
      providerData: provider('from-data'),
      state,
    });

    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    expect(putProviderByTypeAndId.mock.calls[0][0]).toMatchObject({
      providerType: 'googleConfig',
      providerId: 'given',
    });
  });

  test('2: an id that is left out is the _id of the provider data', async () => {
    await createAdminFederationProvider({
      providerType: 'googleConfig',
      providerId: undefined,
      providerData: provider('from-data'),
      state,
    });

    expect(putProviderByTypeAndId).toHaveBeenCalledTimes(1);
    expect(putProviderByTypeAndId.mock.calls[0][0]).toMatchObject({
      providerId: 'from-data',
    });
  });

  test('3: an id that is left out is also the id that is looked up, so an existing provider is not written over', async () => {
    getAdminFederationProviders.mockResolvedValue({
      result: [{ _id: 'from-data' }],
    });

    await expect(
      createAdminFederationProvider({
        providerType: 'googleConfig',
        providerId: undefined,
        providerData: provider('from-data'),
        state,
      })
    ).rejects.toThrow('Admin federation provider from-data already exists!');
    expect(putProviderByTypeAndId).not.toHaveBeenCalled();
  });

  test.each([
    ['no id and no _id', undefined, provider()],
    ['an empty id and no _id', '', provider()],
    ['no id and an empty _id', undefined, { _id: '', clientId: 'sample' }],
    ['an empty id and an empty _id', '', { _id: '', clientId: 'sample' }],
  ])(
    '4: %s fails before any request and says what is missing',
    async (_name, providerId, providerData) => {
      const failure = await createAdminFederationProvider({
        providerType: 'googleConfig',
        providerId,
        providerData,
        state,
      }).catch((error) => error);

      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toContain('without an id');
      expect(failure.message).toContain('providerId');
      expect(failure.message).toContain('_id');
      expect(getAdminFederationProviders).not.toHaveBeenCalled();
      expect(putProviderByTypeAndId).not.toHaveBeenCalled();
    }
  );
});
