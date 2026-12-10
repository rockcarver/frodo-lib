import { jest } from '@jest/globals';

/**
 * `exportSecretStore` decides whether to read the mappings of a store from the
 * type that the store has. A caller that leaves the type out (the MCP
 * capability lists it as optional) used to be judged by the type that was not
 * given: it is undefined, no store type is named undefined, so the mappings of
 * a store without mappings were read and the export failed.
 * Mocked unit test: no recordings, no tenant.
 */

const getSecretStores = jest.fn(async (_args?: any): Promise<any> => ({
  result: [],
}));
const getSecretStore = jest.fn(async (_args?: any): Promise<any> => ({}));
const getSecretStoreMappings = jest.fn(async (_args?: any): Promise<any> => ({
  result: [],
}));

const actualSecretStoreApi = await import('../api/SecretStoreApi');
jest.unstable_mockModule('../api/SecretStoreApi', () => ({
  ...actualSecretStoreApi,
  getSecretStores,
  getSecretStore,
  getSecretStoreMappings,
}));

const actualConsole = await import('../utils/Console');
jest.unstable_mockModule('../utils/Console', () => ({
  ...actualConsole,
  debugMessage: jest.fn(),
}));

const actualExportImportUtils = await import('../utils/ExportImportUtils');
jest.unstable_mockModule('../utils/ExportImportUtils', () => ({
  ...actualExportImportUtils,
  getMetadata: jest.fn(() => ({ exportedBy: 'jest' })),
}));

const { exportSecretStore } = await import('./SecretStoreOps');

const state = {
  getRealm: () => 'alpha',
  getDeploymentType: () => 'classic',
} as any;

const WITH_MAPPINGS = 'KeyStoreSecretStore';
const NO_MAPPINGS = [
  'EnvironmentAndSystemPropertySecretStore',
  'FileSystemSecretStore',
];

const store = (id: string, type: string): any => ({
  _id: id,
  _type: { _id: type },
});

beforeEach(() => {
  jest.clearAllMocks();
  getSecretStores.mockReset();
  getSecretStore.mockReset();
  getSecretStoreMappings.mockReset();
  getSecretStoreMappings.mockImplementation(async ({ secretStoreId }: any) => ({
    result: [{ _id: `${secretStoreId}-mapping`, secretId: 'x' }],
  }));
});

describe('exportSecretStore without the type of the store', () => {
  test.each(NO_MAPPINGS)(
    'a store of the type %s that has no mappings is exported without them and its mappings are not read',
    async (type) => {
      getSecretStores.mockResolvedValue({ result: [store('env', type)] });

      const exported = await exportSecretStore({
        secretStoreId: 'env',
        secretStoreTypeId: undefined,
        globalConfig: false,
        state,
      });

      expect(exported.secretstore.env._type._id).toBe(type);
      expect(exported.secretstore.env.mappings).toBeUndefined();
      expect(getSecretStoreMappings).not.toHaveBeenCalled();
    }
  );

  test('a store whose type has mappings is exported with the mappings that are read for its own type', async () => {
    getSecretStores.mockResolvedValue({
      result: [store('keys', WITH_MAPPINGS), store('other', WITH_MAPPINGS)],
    });

    const exported = await exportSecretStore({
      secretStoreId: 'keys',
      secretStoreTypeId: undefined,
      globalConfig: false,
      state,
    });

    expect(exported.secretstore.keys.mappings).toEqual([
      { _id: 'keys-mapping', secretId: 'x' },
    ]);
    expect(getSecretStoreMappings).toHaveBeenCalledTimes(1);
    expect(getSecretStoreMappings.mock.calls[0][0]).toMatchObject({
      secretStoreId: 'keys',
      secretStoreTypeId: WITH_MAPPINGS,
    });
  });
});

describe('exportSecretStore with the type of the store', () => {
  test.each(NO_MAPPINGS)(
    'a store of the type %s is exported without mappings, as it was',
    async (type) => {
      getSecretStore.mockResolvedValue(store('env', type));

      const exported = await exportSecretStore({
        secretStoreId: 'env',
        secretStoreTypeId: type,
        globalConfig: false,
        state,
      });

      expect(exported.secretstore.env.mappings).toBeUndefined();
      expect(getSecretStoreMappings).not.toHaveBeenCalled();
    }
  );

  test('a store whose type has mappings is exported with them, as it was', async () => {
    getSecretStore.mockResolvedValue(store('keys', WITH_MAPPINGS));

    const exported = await exportSecretStore({
      secretStoreId: 'keys',
      secretStoreTypeId: WITH_MAPPINGS,
      globalConfig: false,
      state,
    });

    expect(exported.secretstore.keys.mappings).toEqual([
      { _id: 'keys-mapping', secretId: 'x' },
    ]);
  });
});
