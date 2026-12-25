/**
 * Unit tests for the host that an Identity Governance status belongs to: what was found out, or set, for one host is not the
 * status of another one.
 *
 * Run with:
 *
 *        npm run test:only State.isIga
 *
 * Plain state objects, no request.
 */
import '../index';
import StateImpl, { type StateInterface } from './State';

const A = 'https://openam-matrix.example.com/am';
const B = 'https://openam-zion.example.com/am';
const savedIgaOverride = process.env.FRODO_IGA;

beforeEach(() => {
  delete process.env.FRODO_IGA;
});

afterAll(() => {
  if (savedIgaOverride !== undefined) process.env.FRODO_IGA = savedIgaOverride;
});

function cloud(initial: Partial<StateInterface> = { host: A }) {
  const state = StateImpl(initial);
  state.setDeploymentType('cloud');
  return state;
}

describe.each([true, false])('the status %p', (isIGA) => {
  test('is not the status of another host', () => {
    const state = cloud();
    state.setIsIGA(isIGA);

    state.setHost(B);

    expect(state.getIsIGA()).toBeUndefined();
  });

  test('stays while the host does', () => {
    const state = cloud();
    state.setIsIGA(isIGA);

    state.setHost(A);

    expect(state.getIsIGA()).toBe(isIGA);
  });

  test('is there again for the host that it belongs to, when nothing else was found out in between', () => {
    const state = cloud();
    state.setIsIGA(isIGA);

    state.setHost(B);
    state.setHost(A);

    expect(state.getIsIGA()).toBe(isIGA);
  });

  test('set before there is a host belongs to the first one', () => {
    const state = cloud({});
    state.setIsIGA(isIGA);

    state.setHost(A);
    expect(state.getIsIGA()).toBe(isIGA);
    state.setHost(B);
    expect(state.getIsIGA()).toBeUndefined();
  });

  test('that a state was made with belongs to the host that it was made with', () => {
    const state = cloud({ host: A, isIGA });

    expect(state.getIsIGA()).toBe(isIGA);
    state.setHost(B);
    expect(state.getIsIGA()).toBeUndefined();
  });

  test('is not taken over by a copy of the state for another host', () => {
    const state = cloud();
    state.setIsIGA(isIGA);

    expect(cloud(state.getState()).getIsIGA()).toBe(isIGA);
    expect(cloud({ ...state.getState(), host: B }).getIsIGA()).toBeUndefined();
  });

  test('of the second host replaces the one of the first', () => {
    const state = cloud();
    state.setIsIGA(!isIGA);
    state.setHost(B);

    state.setIsIGA(isIGA);

    expect(state.getIsIGA()).toBe(isIGA);
    state.setHost(A);
    expect(state.getIsIGA()).toBeUndefined();
  });

  test('from the environment variable holds on every host', () => {
    process.env.FRODO_IGA = String(isIGA);
    const state = cloud();

    state.setHost(B);

    expect(state.getIsIGA()).toBe(isIGA);
  });
});
