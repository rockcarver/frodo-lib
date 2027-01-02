/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/RiskPolicySetApi.unit.test.ts
 *
 * Injected fake only: no live environment needed.
 */
import { jest } from '@jest/globals';

const getMock = jest.fn();
const postMock = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: getMock, post: postMock },
}));

const { listRiskPolicySets } = await import('./RiskPolicySetApi');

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

describe('listRiskPolicySets()', () => {
  test('1: reads the riskPolicySets path of the environment and unwraps _embedded.riskPolicySets', async () => {
    getMock.mockResolvedValueOnce({
      data: {
        _embedded: { riskPolicySets: [{ name: 'Default' }] },
        _links: {},
      },
    });
    const sets = await listRiskPolicySets({ credentials });
    expect(sets).toEqual([{ name: 'Default' }]);
    expect(getMock.mock.calls[0][0]).toBe(
      'https://api.pingone.com/v1/environments/env-1/riskPolicySets'
    );
  });
});
