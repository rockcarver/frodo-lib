/**
 * Unit tests for the host that a deployment type belongs to: one that the library detected, or took from a connection profile,
 * is the type of that host only. One that a caller sets holds on every host.
 *
 * Run with:
 *
 *        npm run test:only State.deploymentType
 *
 * Plain state objects, no request.
 */
import '../index';
import StateImpl, { type StateInterface } from './State';

const A = 'https://openam-matrix.example.com/am';
const B = 'https://openam-zion.example.com/am';
// a state takes its host from FRODO_HOST when it has none of its own
const savedHost = process.env.FRODO_HOST;

beforeEach(() => {
  delete process.env.FRODO_HOST;
});

afterAll(() => {
  if (savedHost !== undefined) process.env.FRODO_HOST = savedHost;
});

const stateOn = (initial: Partial<StateInterface> = { host: A }) =>
  StateImpl(initial);

describe.each(['cloud', 'forgeops', 'classic'])('the type %s', (type) => {
  describe('that was found for a host', () => {
    const found = () => {
      const state = stateOn();
      state.setDeploymentType(type, true);
      return state;
    };

    test('is not the type of another host', () => {
      const state = found();

      state.setHost(B);

      expect(state.getDeploymentType()).toBeUndefined();
    });

    test('is there for that host, also after another one was looked at', () => {
      const state = found();

      state.setHost(B);
      state.setHost(A);

      expect(state.getDeploymentType()).toBe(type);
    });

    test('is not taken over by a copy of the state for another host', () => {
      const state = found();

      expect(stateOn(state.getState()).getDeploymentType()).toBe(type);
      expect(
        stateOn({ ...state.getState(), host: B }).getDeploymentType()
      ).toBeUndefined();
    });

    test('belongs to the host of FRODO_HOST when the state has none', () => {
      process.env.FRODO_HOST = A;
      const state = stateOn({});
      state.setDeploymentType(type, true);

      state.setHost(B);

      expect(state.getDeploymentType()).toBeUndefined();
    });
  });

  describe('that a caller set', () => {
    test.each([
      [
        'with the setter',
        () => {
          const state = stateOn();
          state.setDeploymentType(type);
          return state;
        },
      ],
      [
        'when the state was made',
        () => stateOn({ host: A, deploymentType: type }),
      ],
      [
        'over one that was found',
        () => {
          const state = stateOn();
          state.setDeploymentType('cloud', true);
          state.setDeploymentType(type);
          return state;
        },
      ],
    ])('%s holds on every host', (_how, make) => {
      const state = make();

      state.setHost(B);

      expect(state.getDeploymentType()).toBe(type);
    });
  });
});
