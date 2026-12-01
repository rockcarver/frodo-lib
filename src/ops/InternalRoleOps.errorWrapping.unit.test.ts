import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import {
  expectWrappedFailure,
  failedRequest,
} from '../test/utils/ErrorWrapping';

/**
 * InternalRoleOps: a failed call ends as a FrodoError (frodo-lib#1033).
 *
 * These functions return the promise of the API layer from a try block. Without `await` the promise leaves the try
 * before it settles, the catch never runs, and the caller gets the raw AxiosError instead of the FrodoError with the
 * context of the operation. Every row makes the API function reject and checks the message of the FrodoError and
 * the cause in its originalErrors.
 * Mocked unit test: InternalRoleApi is replaced, there are no recordings and no network.
 */

const actualInternalRoleApi = await import('../api/InternalRoleApi');
const internalRoleApi = {
  deleteInternalRole: jest.fn<(...args: any[]) => Promise<any>>(),
  queryInternalRoles: jest.fn<(...args: any[]) => Promise<any>>(),
};
jest.unstable_mockModule('../api/InternalRoleApi', () => ({
  ...actualInternalRoleApi,
  ...internalRoleApi,
}));

const ops = await import('./InternalRoleOps');

const state = StateImpl({});
state.setRealm('alpha');

function resetMocks() {
  for (const api of Object.values(internalRoleApi)) api.mockReset();
}

type Row = {
  name: string;
  call: () => Promise<unknown>;
  api: ReturnType<typeof jest.fn<(...args: any[]) => Promise<any>>>;
  message: string;
  wrappers?: number;
  arrange?: () => void;
};

const cases: Row[] = [
  {
    name: 'deleteInternalRoleByName',
    call: () =>
      ops.deleteInternalRoleByName({ roleName: 'sample-role', state }),
    api: internalRoleApi.deleteInternalRole,
    message: 'Error deleting internal role sample-role',
    wrappers: 2,
    arrange: () => {
      internalRoleApi.queryInternalRoles.mockResolvedValue({
        result: [{ _id: 'role-1', name: 'sample-role' }],
      });
    },
  },
];

describe('InternalRoleOps: a failed API call ends as a FrodoError', () => {
  beforeEach(resetMocks);

  test.each(cases)(
    '$name',
    async ({ call, api, message, wrappers, arrange }) => {
      const cause = failedRequest(500);
      arrange?.();
      api.mockRejectedValue(cause);
      await expectWrappedFailure(call(), message, cause, wrappers);
      expect(api).toHaveBeenCalledTimes(1);
    }
  );
});
