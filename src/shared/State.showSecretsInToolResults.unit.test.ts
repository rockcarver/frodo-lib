/**
 * Run tests
 *
 *        npm run test:only State.showSecretsInToolResults
 *
 * The state option that shows secrets in the results of MCP tools (`setShowSecretsInToolResults`): off by default, one per
 * state, never read from the environment, cleared by `reset` and answered by a derived state from its parent. Unit test: no
 * network, no recordings.
 */
import StateImpl, { deriveState } from './State';

describe('State option showSecretsInToolResults', () => {
  test('1: is off by default', () => {
    expect(StateImpl({}).getShowSecretsInToolResults()).toBe(false);
  });

  test('2: is turned on and off, for one state, and off again after reset', () => {
    const state = StateImpl({});
    state.setShowSecretsInToolResults(true);
    expect(state.getShowSecretsInToolResults()).toBe(true);
    expect(StateImpl({}).getShowSecretsInToolResults()).toBe(false);
    state.setShowSecretsInToolResults(false);
    expect(state.getShowSecretsInToolResults()).toBe(false);
    state.setShowSecretsInToolResults(true);
    state.reset();
    expect(state.getShowSecretsInToolResults()).toBe(false);
  });

  test('3: a derived state answers with the option of its parent', () => {
    const parent = StateImpl({});
    const derived = deriveState(parent, { getIdmHost: () => 'https://x/y' });
    expect(derived.getShowSecretsInToolResults()).toBe(false);
    parent.setShowSecretsInToolResults(true);
    expect(derived.getShowSecretsInToolResults()).toBe(true);
  });

  test('4: is not read from the environment', () => {
    const names = ['FRODO_SHOW_SECRETS', 'FRODO_MCP_SHOW_SECRETS'];
    for (const name of names) process.env[name] = 'true';
    try {
      expect(StateImpl({}).getShowSecretsInToolResults()).toBe(false);
    } finally {
      for (const name of names) delete process.env[name];
    }
  });

  test('5: only the value true turns it on', () => {
    for (const value of [false, undefined, 'true', 1, null]) {
      const state = StateImpl({
        showSecretsInToolResults: value as unknown as boolean,
      });
      expect(state.getShowSecretsInToolResults()).toBe(false);
    }
  });
});
