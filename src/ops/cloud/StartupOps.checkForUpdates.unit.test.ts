/**
 * Run tests
 *
 *        npm run test:only StartupOps.checkForUpdates.unit
 *
 * checkForUpdates() reads the secrets and the variables. When a read fails, the
 * indicator it started must be stopped as failed, the failure must reach the
 * caller as a FrodoError that keeps the cause (the record on errors,
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/0008-errors-are-frodoerrors-and-output-goes-through-console.md),
 * and the call must not go on to report "No updates need to be applied".
 *
 * Before the fix the catch block read `error.response.data.code`. The reads
 * throw a FrodoError, which has no `response`, so the catch block itself
 * threw "Cannot read properties of undefined (reading 'data')" and the
 * indicator stayed open.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

// the actual VariablesApi is not loaded first: its imports reach VariablesOps, which would then keep the real API
// (the same note is in VariablesOps.bulk.unit.test.ts)
const getVariables = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../../api/cloud/VariablesApi', () => ({
  getVariables,
  getVariable: jest.fn(),
  putVariable: jest.fn(),
  setVariableDescription: jest.fn(),
  deleteVariable: jest.fn(),
}));
const actualSecretsApi = await import('../../api/cloud/SecretsApi');
const getSecrets = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../../api/cloud/SecretsApi', () => ({
  ...actualSecretsApi,
  getSecrets,
}));

const { default: StateImpl } = await import('../../shared/State');
const { expectWrappedFailure, failedRequest } =
  await import('../../test/utils/ErrorWrapping');
const { checkForUpdates } = await import('./StartupOps');
const { FrodoError } = await import('../FrodoError');

const page = (result: object[]) => ({ result });

function stateWithIndicatorSpies() {
  const state = StateImpl({});
  const created: string[] = [];
  const stopped: { id: string; message: string; status: string }[] = [];
  state.setCreateProgressHandler((() => {
    created.push(`indicator-${created.length + 1}`);
    return created[created.length - 1];
  }) as any);
  state.setStopProgressHandler(((id: string, message: string, status: string) =>
    stopped.push({ id, message, status })) as any);
  return { state, created, stopped };
}

describe('StartupOps.checkForUpdates() when a read fails', () => {
  beforeEach(() => {
    getSecrets.mockReset();
    getVariables.mockReset();
  });

  test.each([
    ['500', failedRequest(500)],
    ['502', failedRequest(502)],
    ['403', failedRequest(403)],
    [
      'no response at all (a connection reset)',
      new AxiosError('socket hang up', 'ECONNRESET'),
    ],
  ])(
    'rejects with a FrodoError that keeps the cause, and stops the indicator as failed (%s)',
    async (_name, cause) => {
      getSecrets.mockRejectedValue(cause);
      const { state, created, stopped } = stateWithIndicatorSpies();

      const error = await checkForUpdates({ state }).then(
        () => undefined,
        (e: unknown) => e
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as Error).message).not.toMatch(/Cannot read properties/);
      expect((error as any).message).toBe(
        'Error checking for updates to apply'
      );
      // the cause is kept: FrodoError -> FrodoError('Error reading secrets') -> AxiosError
      const readError = (error as any).originalErrors[0];
      expect(readError).toBeInstanceOf(FrodoError);
      expect(readError.message).toBe('Error reading secrets');
      expect(readError.originalErrors[0]).toBe(cause);
      // exactly one indicator, stopped once, as failed; never reported as a success
      expect(created).toHaveLength(1);
      expect(stopped).toHaveLength(1);
      expect(stopped[0].id).toBe(created[0]);
      expect(stopped[0].status).toBe('fail');
      // the text next to the cross on the screen names the operation, not the error
      expect(stopped[0].message).toBe('Error checking for updates to apply');
      expect(stopped.some((s) => s.status === 'success')).toBe(false);
    }
  );

  test('a failing variables read is reported the same way', async () => {
    const cause = failedRequest(500);
    getSecrets.mockResolvedValue(page([]));
    getVariables.mockRejectedValue(cause);
    const { state, created, stopped } = stateWithIndicatorSpies();

    const call = checkForUpdates({ state });

    // FrodoError -> FrodoError('Error reading variables') -> AxiosError
    await expectWrappedFailure(
      call,
      'Error checking for updates to apply',
      cause,
      2
    );
    const error = await call.then(
      () => undefined,
      (e: unknown) => e
    );
    expect((error as any).originalErrors[0].message).toBe(
      'Error reading variables'
    );
    expect(created).toHaveLength(1);
    expect(stopped).toEqual([
      {
        id: created[0],
        message: 'Error checking for updates to apply',
        status: 'fail',
      },
    ]);
  });

  test('succeeds as before when both reads succeed', async () => {
    getSecrets.mockResolvedValue(
      page([
        { _id: 'esv-a', loaded: false },
        { _id: 'esv-b', loaded: true },
      ])
    );
    getVariables.mockResolvedValue(page([]));
    const { state, stopped } = stateWithIndicatorSpies();

    const updates = await checkForUpdates({ state });

    expect(updates.secrets).toHaveLength(1);
    expect(stopped.map((s) => s.status)).toEqual(['success']);
  });
});
