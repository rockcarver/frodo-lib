/**
 * Run tests
 *
 *        npm run test:only JourneyClosure.growth
 *
 * How the time of the closure of a scoped read grows with the number of journeys. A walk that looks at all journeys for each
 * journey takes four times as long for twice as many. `JourneyClosure.unit` shows it by counting the work of sets, maps and
 * the scans of lists, which does not depend on the machine; a count cannot see a walk that is written another way (`for...of`,
 * `forEach`, `reduce`, `sort`, `JSON.stringify`, a loop in a function that is not counted), so this file also times it.
 *
 * Realms of 20,000 journeys and of four times as many (5,000 and 20,000 for the reader, 10,000 and 40,000 gates in one
 * journey for its wide shape) are timed in a process of its own, `test/support/closureGrowthWorker.ts`. The ratio of the two
 * times is about four for a walk that reads each journey once and sixteen for one that reads all journeys for each of them.
 * What keeps the ratio steady on a loaded machine:
 *
 * - the time is the CPU time of the process, so that a pause of the machine does not count, the garbage of an earlier run is
 *   collected before the next one starts, and the collector of the process uses no threads of its own (`NODE_FLAGS`);
 * - a time is the least of several runs, four of the small realm and three of the large one: a pause, the garbage collector or
 *   a busy machine only make a run longer, and the first runs, before the code is optimised, are slower than the rest;
 * - the ratio is that of the least times of up to three attempts, and the attempts stop when it is under six;
 * - the ceiling is eleven: a linear walk came to 8.1 at most in 32 runs on Node 22, 24 and 26 at a load of 28 to 87 (typically 6), and the
 *   planted quadratic walks to 14 or more;
 * - a run of the closure that takes longer than 20 seconds is interrupted, and the process is killed after TIMEOUT_MS, so that
 *   a walk that runs away fails the test with the name of the shape and does not take the test run with it.
 *
 * What it sees: a walk that is quadratic in the number of journeys, in the callers of one journey, in its callees or in its
 * nodes, in `scopeOfJourneys`, `nodesOfClosure` or the plan of the reads of the reader, whatever construct it is written
 * with, when each step costs a nanosecond or more for the closure and a few for the reader (which has a linear cost of its
 * own that the quadratic part has to rise above). What it does not see: a cheaper walk, a loop that only some shape of realm
 * runs that is not among these, and a loop that the compiler removes because it has no effect.
 */
import { spawnSync } from 'child_process';
import { resolve } from 'path';
import { isolatedChildEnv } from '../../../../test/support/runWorkers';

const HOOK = resolve('.', 'test', 'support', 'register-ts.cjs');
/**
 * `--expose-gc` lets the worker collect the garbage before a run. A young generation as large as the work and a collector
 * that does not use threads of its own keep the time per journey the same for 20,000 journeys and for 80,000: with the
 * defaults the larger run is copied by the collector more often and the ratio of a linear walk comes out at six or seven.
 * `--experimental-require-module` lets a Node before 22.12 load, with `require`, the packages that are ES modules only.
 */
const NODE_FLAGS = [
  '--expose-gc',
  '--experimental-require-module',
  '--max-semi-space-size=128',
  '--min-semi-space-size=128',
  '--single-threaded-gc',
];
const WORKER = resolve('.', 'test', 'support', 'closureGrowthWorker.ts');

/** Linear is four and quadratic is sixteen; a machine under load moves a linear walk up to about eight, so the ceiling is eleven. */
const CEILING = 11;
const ARGS = {
  small: 20_000,
  readerSmall: 5_000,
  factor: 4,
  largeRuns: 3,
  runs: 3,
  /** a ratio under this ends the measurement: no more runs would change the verdict */
  settled: 6,
  limitMs: 20_000,
};
const TIMEOUT_MS = 240_000;

const SHAPES = [
  'a chain, read for its first journey: the closure is every journey',
  'a chain, read for its last journey: the region is every journey',
  'a journey that evaluates every other, read for it',
  'a hub that every other journey evaluates, read for the hub',
  'a ring, read for one of its journeys',
  'a cycle of two among the callers of a hub, read for the hub',
  'two chains that meet, read for the journey where they meet',
  'the reader, a hub that every other journey evaluates, read for the hub',
  'the reader, a chain, read for its first journey',
  'the reader, one journey with very many gates',
];

type Row = { shape: string; times?: [number[], number[]]; runaway?: string };

describe('the time of the closure', () => {
  it('grows with the number of journeys, not with its square, for every shape of realm', () => {
    const result = spawnSync(
      process.execPath,
      [...NODE_FLAGS, '-r', HOOK, WORKER, JSON.stringify(ARGS)],
      {
        cwd: resolve('.'),
        env: isolatedChildEnv(),
        encoding: 'utf8',
        timeout: TIMEOUT_MS,
        maxBuffer: 1 << 24,
      }
    );
    const rows: Row[] = result.stdout
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line));
    if (result.status !== 0)
      throw new Error(
        `the process did not end well (${result.signal ?? `exit ${result.status}`}, at most ${TIMEOUT_MS} ms): the shape "${SHAPES[rows.length]}" ran away, or the process failed: ${result.stderr.slice(0, 500)}`
      );
    expect(rows.map((row) => row.shape)).toEqual(SHAPES);
    const failures: string[] = [];
    for (const row of rows) {
      if (row.runaway || !row.times) {
        failures.push(`${row.shape}: ${row.runaway}`);
        continue;
      }
      const [small, large] = row.times.map((times) => Math.min(...times));
      const ratio = large / small;
      if (!(ratio < CEILING))
        failures.push(
          `${row.shape}: ${Math.round(large)} ms for ${ARGS.factor} times as many journeys, ${Math.round(small)} ms for the others, a ratio of ${ratio.toFixed(1)} (every run: ${row.times.map((times) => times.map((t) => Math.round(t)).join(', ')).join(' / ')})`
        );
    }
    expect(failures).toEqual([]);
  }, 300_000);
});
