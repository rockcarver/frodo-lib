/**
 * Run tests
 *
 *        npm run test:only AutoSetupPolly.unit
 *
 * The in-process helper filters every recording run by itself, also the runs
 * that record without signing in first (`record_noauth`). The mode is read when
 * the module is loaded, so this file sets it before it imports the module; the
 * Polly of the test runner is replaced, so that nothing is recorded or written.
 */
import { jest } from '@jest/globals';

type Handler = (request: unknown, recording: any) => void;
const handlers: { event: string; handler: Handler }[] = [];

jest.unstable_mockModule('setup-polly-jest', () => ({
  default: {
    setupPolly: () => ({
      polly: {
        server: {
          any: () => ({
            on: (event: string, handler: Handler) =>
              handlers.push({ event, handler }),
          }),
        },
      },
    }),
  },
}));

const previousMode = process.env.FRODO_POLLY_MODE;
process.env.FRODO_POLLY_MODE = 'record_noauth';
const { autoSetupPolly } = await import('./AutoSetupPolly');

describe('autoSetupPolly() in a record_noauth run', () => {
  autoSetupPolly();

  afterAll(() => {
    if (previousMode === undefined) delete process.env.FRODO_POLLY_MODE;
    else process.env.FRODO_POLLY_MODE = previousMode;
  });

  test('1: Filters what it records, with no hook of the test', () => {
    expect(handlers.map((h) => h.event)).toEqual(['beforePersist']);
    const recording = {
      request: {
        url: 'https://my-tenant.forgeblocks.com/am/oauth2/authorize',
        headers: [],
        postData: {
          mimeType: 'application/x-www-form-urlencoded',
          text: 'csrf=made-up-value&decision=allow',
        },
      },
      response: { headers: [], content: {} },
    };
    handlers[0].handler({}, recording);
    expect(recording.request.postData.text).toBe(
      'csrf=<redacted>&decision=allow'
    );
    expect(recording.request.url).toBe(
      'https://openam-frodo-dev.forgeblocks.com/am/oauth2/authorize'
    );
  });
});
