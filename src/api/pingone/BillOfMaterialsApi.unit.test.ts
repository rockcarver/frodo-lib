/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/BillOfMaterialsApi.unit.test.ts
 *
 * Injected fake only: no live environment needed.
 */
import { jest } from '@jest/globals';

const getMock = jest.fn();
const postMock = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: getMock, post: postMock },
}));

const { readBillOfMaterials } = await import('./BillOfMaterialsApi');

const credentials = {
  environmentId: 'env-1',
  region: 'US' as const,
  clientId: 'client-1',
  clientSecret: 'secret-1',
};

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  postMock.mockResolvedValue({
    data: { access_token: 'token-1', expires_in: 3600 },
  });
});

describe('readBillOfMaterials()', () => {
  test('1: reads the billOfMaterials path of the environment and returns it as is', async () => {
    getMock.mockResolvedValueOnce({
      data: { products: [{ type: 'PING_ONE_PROTECT' }] },
    });
    const bom = await readBillOfMaterials({ credentials });
    expect(bom).toEqual({ products: [{ type: 'PING_ONE_PROTECT' }] });
    expect(getMock.mock.calls[0][0]).toBe(
      'https://api.pingone.com/v1/environments/env-1/billOfMaterials'
    );
  });
});
