/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.pushValidateSwitch
 *
 * The switch of the validation of `pushJourneys` (`src/ops/JourneyOps.ts`). The push validates the journeys before it writes them,
 * as `importJourneys` does; a caller that passes `validate: false` has the journeys written without that step. Left out, or `true`,
 * the push is what it was. The switch counts only as a boolean that the options hold themselves: any other value is refused with a
 * fixed sentence, before a folder is listed or a file is read, and nothing that the caller gave is in the answer.
 *
 * Hermetic: made-up journeys, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { FrodoLib } from '../lib/FrodoLib';
import type { RoutedTenant } from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { CALLER_SECRET, WRONG_TYPES } from '../test/utils/HostileOptions';
import {
  journeyOf,
  pushTenant,
  PUT_TREE,
  text,
  uuid,
  withPollutedPrototype,
  writeLines,
} from '../test/utils/JourneysKit';
import { FrodoError } from './FrodoError';
import { pushJourneys, splitJourneys } from './JourneyOps';
import type { PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

/** The files of the journeys given, in realm `alpha`, as a pull writes them. */
const filesOf = (journeys: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    splitJourneys({ journeys: { alpha: journeys } }).fileSet.files.map(
      ({ path, content }) => [path, content]
    )
  );

/**
 * The files of two journeys: `bad`, whose node leads nowhere (the validation refuses it), and `ok`. Each has a node of its own, so
 * that a write of one node does not stand for the other journey.
 * @returns {Record<string, string>} the text of each file, by path
 */
function badAndOk(): Record<string, string> {
  const files = filesOf({
    bad: journeyOf('bad', { nodeId: uuid(10) }),
    ok: journeyOf('ok', { nodeId: uuid(11) }),
  });
  const path = 'realms/alpha/journeys/bad/bad.json';
  const tree = JSON.parse(files[path]);
  tree.nodes[uuid(10)].connections = { true: 'nowhere', false: 'nowhere' };
  files[path] = text(tree);
  return files;
}

/** Whether a line that a tenant saw is a write that belongs to the journey. */
const writesOf = (tenant: RoutedTenant, id: string): string[] =>
  writeLines(tenant).filter((line) => line.includes(`/${id}`));

const outcomesOf = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => [id, Boolean(error)]);

/** The refusal of a push whose options hold a switch that is not a boolean of their own. */
const NOT_A_BOOLEAN = 'The validation switch is not true or false.';
const NOT_PLAIN = 'The validation switch is not a plain value.';
const NOT_READABLE = 'The validation switch could not be read.';

describe('the validation of a push of the journeys', () => {
  it('is on when the options leave the switch out: the journey that does not validate is refused with the validation errors, and the other is written', async () => {
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(badAndOk()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomesOf(outcomes)).toEqual([
      ['alpha/bad', true],
      ['alpha/ok', false],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      '[MISSING_CONNECTION_TARGET]'
    );
    expect(writesOf(tenant, 'bad')).toEqual([]);
    expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'ok'));
  });

  it('is on when the switch is true, and sends what it sends when the switch is left out', async () => {
    // a tenant is the adapter that every request goes to: the next one is made when the push before it is done
    const left = pushTenant({ alpha: [] });
    const byDefault = await pushJourneys({
      reader: readerOf(badAndOk()),
      realm: 'alpha',
      state: left.state,
    });
    const given = pushTenant({ alpha: [] });
    const explicit = await pushJourneys({
      reader: readerOf(badAndOk()),
      realm: 'alpha',
      validate: true,
      state: given.state,
    });

    expect(outcomesOf(explicit)).toEqual(outcomesOf(byDefault));
    expect(given.seen()).toEqual(left.seen());
    expect(explicit[0].error?.message).toBe(byDefault[0].error?.message);
  });

  it('is on when the switch is a member that holds undefined, which is what the facade passes when the caller leaves it out', async () => {
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(badAndOk()),
      realm: 'alpha',
      validate: undefined,
      state: tenant.state,
    });

    expect(outcomesOf(outcomes)).toEqual([
      ['alpha/bad', true],
      ['alpha/ok', false],
    ]);
  });

  it('is off when the switch is false: the journey that does not validate is written like the other, and no outcome says anything of a validation', async () => {
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(badAndOk()),
      realm: 'alpha',
      validate: false,
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/bad' }, { id: 'alpha/ok' }]);
    expect(writeLines(tenant)).toEqual(
      expect.arrayContaining([
        PUT_TREE('alpha', 'bad'),
        PUT_TREE('alpha', 'ok'),
      ])
    );
    expect(reachableTextOf(outcomes)).not.toMatch(/valid/i);
  });

  it('sends the same requests for journeys that validate, whatever the switch says', async () => {
    const valid = () =>
      filesOf({
        a: journeyOf('a', { nodeId: uuid(10) }),
        z: journeyOf('z', { nodeId: uuid(11) }),
      });
    const seen: Record<string, string[]> = {};
    for (const [label, options] of [
      ['left out', {}],
      ['true', { validate: true }],
      ['false', { validate: false }],
    ] as const) {
      const tenant = pushTenant({ alpha: [] });
      const outcomes = await pushJourneys({
        reader: readerOf(valid()),
        realm: 'alpha',
        ...options,
        state: tenant.state,
      });
      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', false],
        ['alpha/z', false],
      ]);
      seen[label] = tenant.seen();
    }

    expect(seen.true).toEqual(seen['left out']);
    expect(seen.false).toEqual(seen['left out']);
  });

  it('is the only check that the switch turns off: a journey that needs one that is neither in the files nor installed, and an id that is not one name, are still refused, and nothing is sent for them', async () => {
    const files = filesOf({
      needs: journeyOf('needs', { calls: 'Nowhere', nodeId: uuid(10) }),
      ok: journeyOf('ok', { nodeId: uuid(11) }),
    });
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      validate: false,
      state: tenant.state,
    });

    expect(outcomesOf(outcomes)).toEqual([
      ['alpha/needs', true],
      ['alpha/ok', false],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain('requires Nowhere');
    expect(writesOf(tenant, 'needs')).toEqual([]);

    const bad = filesOf({ ok: journeyOf('ok', { nodeId: uuid(11) }) });
    const path = 'realms/alpha/journeys/ok/ok.json';
    bad[path] = text({ ...JSON.parse(bad[path]), _id: 'a/b' });
    const other = pushTenant({ alpha: [] });

    const refused = await pushJourneys({
      reader: readerOf(bad),
      realm: 'alpha',
      validate: false,
      state: other.state,
    });

    expect(refused.every(({ error }) => Boolean(error))).toBe(true);
    expect(writeLines(other)).toEqual([]);
  });

  describe('through the facade', () => {
    const library = (n: number) =>
      FrodoLib({
        host: `https://openam-validate-switch-${n}.example.com/am`,
        deploymentType: 'cloud',
      });

    it('is on when the fifth argument is left out, and when it is true', async () => {
      const left = pushTenant({ alpha: [] });
      const byDefault = await library(1).authn.journey.pushJourneys(
        readerOf(badAndOk()),
        'alpha'
      );
      const given = pushTenant({ alpha: [] });
      const explicit = await library(2).authn.journey.pushJourneys(
        readerOf(badAndOk()),
        'alpha',
        undefined,
        undefined,
        true
      );

      expect(outcomesOf(byDefault)).toEqual([
        ['alpha/bad', true],
        ['alpha/ok', false],
      ]);
      expect(outcomesOf(explicit)).toEqual(outcomesOf(byDefault));
      expect(writesOf(left, 'bad')).toEqual([]);
      expect(writesOf(given, 'bad')).toEqual([]);
    });

    it('is off when the fifth argument is false, and the selection and the dependencies keep their places', async () => {
      const tenant = pushTenant({ alpha: [] });

      const outcomes = await library(3).authn.journey.pushJourneys(
        readerOf(badAndOk()),
        'alpha',
        { id: 'bad' },
        [],
        false
      );

      expect(outcomes).toEqual([{ id: 'alpha/bad' }]);
      expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'bad'));
      expect(writesOf(tenant, 'ok')).toEqual([]);
    });

    it('refuses a fifth argument that is not true or false, with no request, as the options are refused', async () => {
      const tenant = pushTenant({ alpha: [] });
      const { reader, asked } = countingReader(badAndOk());

      await expect(
        library(4).authn.journey.pushJourneys(
          reader,
          'alpha',
          undefined,
          undefined,
          'false' as never
        )
      ).rejects.toThrow(NOT_A_BOOLEAN);

      expect(tenant.seen()).toEqual([]);
      expect(asked).toEqual({ read: [], listed: [] });
    });
  });

  describe('a switch that is not a boolean', () => {
    const NOT_BOOLEANS = WRONG_TYPES.filter(([label]) => label !== 'true');

    /**
     * Push with options that hold a switch, and show what the caller sees: the error, that no request was sent and no file was
     * listed or read, and that nothing of what the caller gave is in it.
     * @param {object} options the members that make the switch
     * @param {string} sentence the fixed sentence that refuses it
     */
    async function refusedWith(
      options: object,
      sentence: string
    ): Promise<void> {
      const tenant = pushTenant({ alpha: [] });
      const { reader, asked } = countingReader(badAndOk());
      const call = Object.defineProperties(
        {},
        {
          ...Object.getOwnPropertyDescriptors(options),
          ...Object.getOwnPropertyDescriptors({
            reader,
            realm: 'alpha',
            state: tenant.state,
          }),
        }
      ) as never;

      const failure = await pushJourneys(call).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(failure).toBeInstanceOf(FrodoError);
      expect((failure as Error).message).toBe(sentence);
      expect(everythingOf(failure)).not.toContain(CALLER_SECRET);
      expect(tenant.seen()).toEqual([]);
      expect(asked).toEqual({ read: [], listed: [] });
    }

    it.each(NOT_BOOLEANS)(
      'is refused when it is %s: one fixed sentence, no request, no file listed or read, and nothing of the caller in the answer',
      async (_label, value) => {
        await refusedWith({ validate: value }, NOT_A_BOOLEAN);
      }
    );

    it.each([
      ['an empty text', ''],
      ['the text false', 'false'],
      ['the text true', 'true'],
      ['the number 0', 0],
      ['the number 1', 1],
      ['an empty list', []],
      ['a Boolean object that holds false', Object(false)],
      ['a Boolean object that holds true', Object(true)],
    ])(
      'is refused when it is %s: only true and false are switches',
      async (_label, value) => {
        await refusedWith({ validate: value }, NOT_A_BOOLEAN);
      }
    );

    it.each([
      [
        'a getter that gives false',
        () =>
          Object.defineProperty({}, 'validate', {
            get: () => false,
            enumerable: true,
          }),
      ],
      [
        'a getter that gives true',
        () =>
          Object.defineProperty({}, 'validate', {
            get: () => true,
            enumerable: true,
          }),
      ],
      [
        'a member that is false and not enumerable',
        () =>
          Object.defineProperty({}, 'validate', {
            value: false,
            enumerable: false,
          }),
      ],
    ])(
      'is refused when it is %s: it is not a plain value of the options',
      async (_label, make) => {
        await refusedWith(make(), NOT_PLAIN);
      }
    );

    it('is refused when it is a getter that throws, and what the getter said is not repeated', async () => {
      const options = Object.defineProperty({}, 'validate', {
        get: () => {
          throw new Error(CALLER_SECRET);
        },
        enumerable: true,
      });

      await refusedWith(options, NOT_PLAIN);
    });

    it('is refused with the sentence for what cannot be read when a trap of a Proxy that holds the options throws', async () => {
      const tenant = pushTenant({ alpha: [] });
      const { reader, asked } = countingReader(badAndOk());
      const base = { reader, realm: 'alpha', state: tenant.state };
      const proxy = new Proxy(base, {
        getOwnPropertyDescriptor(target, name) {
          if (name === 'validate') throw new Error(CALLER_SECRET);
          return Reflect.getOwnPropertyDescriptor(target, name);
        },
      });

      const failure = await pushJourneys(proxy).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(failure).toBeInstanceOf(FrodoError);
      expect((failure as Error).message).toBe(NOT_READABLE);
      expect(everythingOf(failure)).not.toContain(CALLER_SECRET);
      expect(tenant.seen()).toEqual([]);
      expect(asked).toEqual({ read: [], listed: [] });
    });
  });

  describe('a switch that only the prototype chain holds', () => {
    it('is no switch: a validate of Object.prototype that is false changes nothing, the journey that does not validate is refused', async () => {
      const tenant = pushTenant({ alpha: [] });

      const outcomes = await withPollutedPrototype({ validate: false }, () =>
        pushJourneys({
          reader: readerOf(badAndOk()),
          realm: 'alpha',
          state: tenant.state,
        })
      );

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/bad', true],
        ['alpha/ok', false],
      ]);
      expect(writesOf(tenant, 'bad')).toEqual([]);
    });

    it('is no switch: options that inherit a validate of their prototype that is false validate', async () => {
      const tenant = pushTenant({ alpha: [] });
      const options = Object.assign(Object.create({ validate: false }), {
        reader: readerOf(badAndOk()),
        realm: 'alpha',
        state: tenant.state,
      });

      const outcomes = await pushJourneys(options);

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/bad', true],
        ['alpha/ok', false],
      ]);
    });

    it('is the switch that the options hold themselves, whatever Object.prototype holds', async () => {
      const tenant = pushTenant({ alpha: [] });

      const outcomes = await withPollutedPrototype({ validate: true }, () =>
        pushJourneys({
          reader: readerOf(badAndOk()),
          realm: 'alpha',
          validate: false,
          state: tenant.state,
        })
      );

      expect(outcomes).toEqual([{ id: 'alpha/bad' }, { id: 'alpha/ok' }]);
    });
  });
});
