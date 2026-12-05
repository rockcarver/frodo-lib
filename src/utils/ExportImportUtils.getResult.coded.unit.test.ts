/**
 * Unit tests for the error that a read of the library throws for the answer "This operation is not available in PingOne
 * Advanced Identity Cloud." (a FrodoError with the code OPERATION_NOT_AVAILABLE) in getResult(): an export that goes
 * through it skips that error however deep it is wrapped, and nothing else.
 *
 * Run with:
 *
 *        npm run test:only ExportImportUtils.getResult.coded
 *
 * No recording and no tenant is needed. All values are made up.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import { InsufficientScopeError } from '../ops/RequiredScopesOps';
import State from '../shared/State';
import { getResult } from './ExportImportUtils';

const NOT_AVAILABLE =
  'This operation is not available in PingOne Advanced Identity Cloud.';
const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/things';

function axiosAnswer(status: number, message: string): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST'
  );
  error.config = { url: URL, method: 'get' } as AxiosError['config'];
  error.response = {
    status,
    data: { code: status, message },
  } as AxiosError['response'];
  return error;
}

/** What a read throws for the refusal. */
const read = () =>
  new FrodoError(
    'Error reading things',
    axiosAnswer(403, NOT_AVAILABLE),
    'OPERATION_NOT_AVAILABLE'
  );

const state = State({});
const debug = jest.fn();
const skipLines = () =>
  debug.mock.calls
    .map(([message]) => String(message))
    .filter((line) => line.includes('skipped'));

beforeEach(() => {
  jest.clearAllMocks();
  state.setDebugHandler(debug);
});
afterEach(() => state.setDebugHandler(undefined));

describe('getResult() and the error that a read throws for the refusal', () => {
  test.each([0, 1, 2, 3, 5])(
    '1: skips it wrapped %i times: no callback, nothing thrown, null, one debug line with the request',
    async (layers) => {
      const resultCallback = jest.fn();
      async function exportThings(_params: unknown): Promise<unknown> {
        let error: FrodoError = read();
        for (let layer = 0; layer < layers; layer++) {
          error = new FrodoError(
            `Error exporting things (layer ${layer})`,
            error
          );
        }
        throw error;
      }

      const result = await getResult(
        resultCallback,
        'Error exporting things',
        exportThings,
        { state }
      );

      expect(result).toBeNull();
      expect(resultCallback).not.toHaveBeenCalled();
      const lines = skipLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('exportThings');
      expect(lines[0]).toContain(`[GET ${URL}]`);
    }
  );

  test('2: skips it without a callback too', async () => {
    await expect(
      getResult(
        undefined,
        'Error exporting things',
        async () => {
          throw new FrodoError('wrapped', read());
        },
        { state }
      )
    ).resolves.toBeNull();
  });

  test('3: skips an error that wraps only errors with the code', async () => {
    await expect(
      getResult(
        undefined,
        'Error exporting things',
        async () => {
          throw new FrodoError('all refused', [read(), read()]);
        },
        { state }
      )
    ).resolves.toBeNull();
  });

  test('4: does not skip an error that wraps the refusal and another failure: it is a failed item, and the other failure is not hidden', async () => {
    const other = new Error('boom');
    const resultCallback = jest.fn();

    await getResult(
      resultCallback,
      'Error exporting things',
      async () => {
        throw new FrodoError('mixed', [read(), other]);
      },
      { state }
    );

    expect(skipLines()).toEqual([]);
    expect(resultCallback).toHaveBeenCalledTimes(1);
    const [failure] = resultCallback.mock.calls[0] as [FrodoError];
    expect(failure.message).toBe('Error exporting things');
    expect((failure.originalErrors[0] as FrodoError).originalErrors).toContain(
      other
    );
  });

  test('5: does not skip a credential that lacks a scope, also when it is wrapped by an error with the code: the item fails with INSUFFICIENT_SCOPE', async () => {
    const scope = new InsufficientScopeError(
      'the credential lacks a scope',
      null,
      'INSUFFICIENT_SCOPE'
    );
    const resultCallback = jest.fn();

    await getResult(
      resultCallback,
      'Error exporting things',
      async () => {
        throw new FrodoError('Error reading things', scope);
      },
      { state }
    );

    expect(skipLines()).toEqual([]);
    const [failure] = resultCallback.mock.calls[0] as [FrodoError];
    expect(failure.code).toBe('INSUFFICIENT_SCOPE');
  });

  test.each([
    ['a 500 with the text of the platform', axiosAnswer(500, NOT_AVAILABLE)],
    ['a 404 with the text of the platform', axiosAnswer(404, NOT_AVAILABLE)],
    ['a 403 with another text', axiosAnswer(403, 'Forbidden')],
  ])('6: does not skip %s, wrapped by a read', async (_name, cause) => {
    const resultCallback = jest.fn();

    await getResult(
      resultCallback,
      'Error exporting things',
      async () => {
        throw new FrodoError('Error reading things', cause);
      },
      { state }
    );

    expect(skipLines()).toEqual([]);
    expect(resultCallback).toHaveBeenCalledTimes(1);
  });

  test('7: does not skip another code of the library', async () => {
    const resultCallback = jest.fn();

    await getResult(
      resultCallback,
      'Error exporting things',
      async () => {
        throw new FrodoError('x', null, 'CIMD_PROFILES_NOT_AVAILABLE');
      },
      { state }
    );

    expect(skipLines()).toEqual([]);
    expect(resultCallback).toHaveBeenCalledTimes(1);
  });

  test('8: the raw answer wrapped twice, without the code, is still not skipped (only the first level is looked at for it, as before)', async () => {
    const resultCallback = jest.fn();

    await getResult(
      resultCallback,
      'Error exporting things',
      async () => {
        throw new FrodoError(
          'outer',
          new FrodoError('inner', axiosAnswer(403, NOT_AVAILABLE))
        );
      },
      { state }
    );

    expect(skipLines()).toEqual([]);
    expect(resultCallback).toHaveBeenCalledTimes(1);
  });

  test('9: skips the item and goes on: the others are reported once each', async () => {
    const outcomes: [string | undefined, string | undefined][] = [];
    const resultCallback = (error?: FrodoError, result?: string) =>
      outcomes.push([error?.message, result]);
    for (const item of ['one', 'two', 'three']) {
      await getResult(
        resultCallback,
        `Error exporting ${item}`,
        async () => {
          if (item === 'two') throw new FrodoError('wrapped', read());
          return item.toUpperCase();
        },
        { state }
      );
    }
    expect(outcomes).toEqual([
      [undefined, 'ONE'],
      [undefined, 'THREE'],
    ]);
    expect(skipLines()).toHaveLength(1);
  });
});
