/**
 * Run tests
 *
 *        npm run test:only State.allowUnresolvedEsvPlaceholders
 *
 * The state option that lets script text that names an unresolved ESV placeholder be written
 * (`setAllowUnresolvedEsvPlaceholders`): off by default, one per state, never read from the environment, a file or a
 * profile, cleared by `reset` and answered by a derived state from its parent. Unit test: no network, no recordings.
 */
import StateImpl, { deriveState } from './State';

describe('State option allowUnresolvedEsvPlaceholders', () => {
  test('1: is off by default', () => {
    expect(StateImpl({}).getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  test('2: is turned on and off with setAllowUnresolvedEsvPlaceholders', () => {
    const state = StateImpl({});
    state.setAllowUnresolvedEsvPlaceholders(true);
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
    state.setAllowUnresolvedEsvPlaceholders(false);
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  test('3: belongs to one state, not to the process', () => {
    const first = StateImpl({});
    const second = StateImpl({});
    first.setAllowUnresolvedEsvPlaceholders(true);
    expect(first.getAllowUnresolvedEsvPlaceholders()).toBe(true);
    expect(second.getAllowUnresolvedEsvPlaceholders()).toBe(false);
    expect(StateImpl({}).getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  test('4: is off again after reset', () => {
    const state = StateImpl({});
    state.setAllowUnresolvedEsvPlaceholders(true);
    state.reset();
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  test('5: a derived state answers with the option of its parent', () => {
    const parent = StateImpl({});
    const derived = deriveState(parent, { getIdmHost: () => 'https://x/y' });
    expect(derived.getAllowUnresolvedEsvPlaceholders()).toBe(false);
    parent.setAllowUnresolvedEsvPlaceholders(true);
    expect(derived.getAllowUnresolvedEsvPlaceholders()).toBe(true);
  });

  test('6: is not read from the environment', () => {
    const names = [
      'FRODO_ALLOW_UNRESOLVED_ESV_PLACEHOLDERS',
      'FRODO_ALLOW_UNRESOLVED_ESV',
      'FRODO_MCP_ALLOW_UNRESOLVED_ESV',
    ];
    for (const name of names) process.env[name] = 'true';
    try {
      expect(StateImpl({}).getAllowUnresolvedEsvPlaceholders()).toBe(false);
    } finally {
      for (const name of names) delete process.env[name];
    }
  });

  test('7: only the value true turns it on: a state built from a config that holds another value stays off', () => {
    for (const value of [false, undefined, 'true', 1, null]) {
      const state = StateImpl({
        allowUnresolvedEsvPlaceholders: value as unknown as boolean,
      });
      expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
    }
    expect(
      StateImpl({
        allowUnresolvedEsvPlaceholders: true,
      }).getAllowUnresolvedEsvPlaceholders()
    ).toBe(true);
  });
});
