/**
 * Run tests
 *
 *        npm run test:only SecurityLoopbackKit.unit
 *
 * The helpers that pollute prototypes must leave every object as they found it:
 * a member that was there gets its own descriptor back, a member that was not
 * there is gone, and it makes no difference whether the function that ran
 * returned, threw, or whether one of the definitions failed.
 */
import {
  withPollutedObjects,
  withPollutedPrototype,
  withPollutedPrototypes,
} from './SecurityLoopbackKit';

const OLD = 'secidm1aKitProbeOld';
const NEW = 'secidm1aKitProbeNew';

/** The own descriptor of a name on an object, or `undefined`. */
function descriptor(target: object, name: string) {
  return Object.getOwnPropertyDescriptor(target, name);
}

/** The prototype of the objects that `structuredClone` makes (the outer-realm one under Jest). */
function clonePrototype(): object {
  return Object.getPrototypeOf(structuredClone({})) as object;
}

describe('the helpers that pollute prototypes put every object back', () => {
  const originals = new Map<object, PropertyDescriptor>();
  const OLD_DESCRIPTOR: PropertyDescriptor = {
    value: 'before',
    configurable: true,
    writable: false,
    enumerable: true,
  };

  beforeEach(() => {
    for (const target of new Set([Object.prototype, clonePrototype()])) {
      Object.defineProperty(target, OLD, OLD_DESCRIPTOR);
      originals.set(target, OLD_DESCRIPTOR);
    }
  });

  afterEach(() => {
    for (const target of originals.keys()) {
      delete (target as Record<string, unknown>)[OLD];
      delete (target as Record<string, unknown>)[NEW];
    }
    originals.clear();
  });

  it.each([
    ['returned', async () => 'ok'],
    [
      'threw',
      async () => {
        throw new Error('the run failed');
      },
    ],
  ])(
    'gives a member that was there its own descriptor back, and removes one that was not there, when the run %s',
    async (_how, run) => {
      const targets = [{}, {}];
      for (const target of targets)
        Object.defineProperty(target, OLD, OLD_DESCRIPTOR);
      let seen: unknown[] = [];
      await withPollutedObjects(
        targets,
        { [OLD]: 'during', [NEW]: 'new' },
        async () => {
          seen = targets.map((target) => [
            (target as Record<string, unknown>)[OLD],
            (target as Record<string, unknown>)[NEW],
          ]);
          return run();
        }
      ).catch(() => undefined);
      expect(seen).toEqual([
        ['during', 'new'],
        ['during', 'new'],
      ]);
      for (const target of targets) {
        expect(descriptor(target, OLD)).toEqual(OLD_DESCRIPTOR);
        expect(descriptor(target, NEW)).toBeUndefined();
      }
    }
  );

  it('makes the members that it defines not enumerable, so that a loop elsewhere does not see them', async () => {
    const target = {};
    await withPollutedObjects([target], { [NEW]: 'new' }, async () => {
      expect(descriptor(target, NEW)?.enumerable).toBe(false);
      expect(Object.keys(target)).toEqual([]);
    });
  });

  it('leaves nothing behind when a definition fails, because the definitions are made inside the try', async () => {
    const first = {};
    const frozen = Object.freeze({});
    let ran = false;
    await expect(
      withPollutedObjects([first, frozen], { [NEW]: 'new' }, async () => {
        ran = true;
      })
    ).rejects.toThrow(TypeError);
    expect(ran).toBe(false);
    expect(descriptor(first, NEW)).toBeUndefined();
  });

  it('restores Object.prototype, with a member that was there and one that was not, after the function threw', async () => {
    await expect(
      withPollutedPrototype({ [OLD]: 'during', [NEW]: 'new' }, async () => {
        expect(({} as Record<string, unknown>)[OLD]).toBe('during');
        throw new Error('the run failed');
      })
    ).rejects.toThrow('the run failed');
    expect(descriptor(Object.prototype, OLD)).toEqual(OLD_DESCRIPTOR);
    expect(descriptor(Object.prototype, NEW)).toBeUndefined();
  });

  it('pollutes the prototype of what structuredClone makes as well as Object.prototype, and restores both', async () => {
    await withPollutedPrototypes(
      { [OLD]: 'during', [NEW]: 'new' },
      async () => {
        for (const made of [{}, structuredClone({})])
          expect(
            [OLD, NEW].map((name) => (made as Record<string, unknown>)[name])
          ).toEqual(['during', 'new']);
      }
    );
    for (const target of new Set([Object.prototype, clonePrototype()])) {
      expect(descriptor(target, OLD)).toEqual(OLD_DESCRIPTOR);
      expect(descriptor(target, NEW)).toBeUndefined();
    }
    expect(
      [OLD, NEW].map(
        (name) => (structuredClone({}) as Record<string, unknown>)[name]
      )
    ).toEqual(['before', undefined]);
  });
});
