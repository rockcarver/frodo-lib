/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/RoleAssignmentApi.unit.test.ts
 *
 * Injected fake only: no live environment needed. The path itself is
 * unconfirmed live (see `RoleAssignmentApi.ts`'s remarks); this only proves
 * the call is built and the answer unwrapped as the rest of this spike's
 * list calls are.
 */
import { jest } from '@jest/globals';

const getMock = jest.fn();
const postMock = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: getMock, post: postMock },
}));

const { readWorkerRoleAssignments } = await import('./RoleAssignmentApi');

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

describe('readWorkerRoleAssignments()', () => {
  test('1: reads the role assignments of the application named by credentials.clientId', async () => {
    getMock.mockResolvedValueOnce({
      data: {
        _embedded: {
          roleAssignments: [{ role: { name: 'Identity Data Read Only' } }],
        },
        _links: {},
      },
    });
    const roles = await readWorkerRoleAssignments({ credentials });
    expect(roles).toEqual([{ role: { name: 'Identity Data Read Only' } }]);
    expect(getMock.mock.calls[0][0]).toBe(
      'https://api.pingone.com/v1/environments/env-1/applications/client-1/roleAssignments'
    );
  });
});
