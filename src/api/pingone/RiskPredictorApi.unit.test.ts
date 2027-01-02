/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/RiskPredictorApi.unit.test.ts
 *
 * Injected fake only: no live environment needed.
 */
import { jest } from '@jest/globals';

const getMock = jest.fn();
const postMock = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: getMock, post: postMock },
}));

const { listRiskPredictors } = await import('./RiskPredictorApi');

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

describe('listRiskPredictors()', () => {
  test('1: reads the riskPredictors path of the environment and unwraps _embedded.riskPredictors', async () => {
    getMock.mockResolvedValueOnce({
      data: {
        _embedded: { riskPredictors: [{ compactName: 'deviceMatch' }] },
        _links: {},
      },
    });
    const predictors = await listRiskPredictors({ credentials });
    expect(predictors).toEqual([{ compactName: 'deviceMatch' }]);
    expect(getMock.mock.calls[0][0]).toBe(
      'https://api.pingone.com/v1/environments/env-1/riskPredictors'
    );
  });
});
