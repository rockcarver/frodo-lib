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
 *   planted quadratic walks to 14 or more; a shape that is over it is measured once more, alone, and the lower of the two ratios
 *   counts, because a linear walk was measured at 11.1 once on a build machine that runs the whole suite in parallel. A walk that
 *   is quadratic is over the ceiling in both, and one that runs away is not measured again;
 * - a run of the closure that takes longer than `limitMs` is interrupted, the work ends at the first shape that does that, and
 *   a process that prints nothing for SHAPE_LIMIT_MS is stopped (the shapes of the reader cannot be interrupted from the
 *   inside), so that a walk that runs away fails the test within about half a minute, with the name of the shape that was
 *   running (the process says which one it starts before it makes the realm), and does not take the test run with it.
 *
 * What it sees: a walk that is quadratic in the number of journeys, in the callers of one journey, in its callees or in its
 * nodes, in `scopeOfJourneys`, `nodesOfClosure` or the plan of the reads of the reader, whatever construct it is written
 * with, when each step costs a nanosecond or more for the closure and a few for the reader (which has a linear cost of its
 * own that the quadratic part has to rise above). What it does not see: a cheaper walk, a loop that only some shape of realm
 * runs that is not among these, and a loop that the compiler removes because it has no effect.
 */
import { spawn } from 'child_process';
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
  limitMs: 10_000,
};
/** The process is stopped when it prints nothing for this long: no shape takes more than a few seconds, unless a walk runs away. */
const SHAPE_LIMIT_MS = 30_000;
/** The process is stopped after this long whatever it prints. */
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

/** What the process did: the rows that it printed, the shape that it was running when it ended, and how it ended. */
type Outcome = {
  rows: Row[];
  running: string | undefined;
  /** Why this test stopped the process, when it did. */
  stopped?: string;
  status: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
};

/**
 * Run the worker, line by line. A line is the start of a shape or its row; the process is stopped when it is silent for
 * SHAPE_LIMIT_MS or has run for TIMEOUT_MS, and `running` is then the shape that it had started and not finished. Only
 * the shapes in `only` are run when it is given.
 */
function runWorker(only?: string[]): Promise<Outcome> {
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [
        ...NODE_FLAGS,
        '-r',
        HOOK,
        WORKER,
        JSON.stringify(only ? { ...ARGS, only } : ARGS),
      ],
      {
        cwd: resolve('.'),
        env: isolatedChildEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    const rows: Row[] = [];
    let running: string | undefined;
    let stopped: string | undefined;
    let stderr = '';
    let buffer = '';
    const stop = (why: string) => {
      stopped ??= why;
      child.kill('SIGKILL');
    };
    let silence: NodeJS.Timeout;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(
        () => stop(`it printed nothing for ${SHAPE_LIMIT_MS} ms`),
        SHAPE_LIMIT_MS
      );
    };
    const whole = setTimeout(
      () => stop(`it ran for ${TIMEOUT_MS} ms`),
      TIMEOUT_MS
    );
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      for (
        let end = buffer.indexOf('\n');
        end >= 0;
        end = buffer.indexOf('\n')
      ) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (line === '') continue;
        const printed = JSON.parse(line) as Row & { start?: string };
        if (printed.start !== undefined) running = printed.start;
        else {
          rows.push(printed);
          running = undefined;
        }
      }
      listen();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(0, 2000);
    });
    child.on('error', (error) => {
      clearTimeout(silence);
      clearTimeout(whole);
      fail(error);
    });
    child.on('close', (status, signal) => {
      clearTimeout(silence);
      clearTimeout(whole);
      done({ rows, running, stopped, status, signal, stderr });
    });
    listen();
  });
}

/** The ratio of the least time for the large realm to the least time for the small one. */
const ratioOf = (times: [number[], number[]]): number => {
  const [small, large] = times.map((each) => Math.min(...each));
  return large / small;
};

/** Whether a row measured a ratio at or above the ceiling: a shape to measure again. */
const isSlow = (row: Row): boolean =>
  !row.runaway && row.times !== undefined && !(ratioOf(row.times) < CEILING);

/** Why the process did not end well, if it did not: the shape that ran away or hung, or the way it failed. */
function endFailures({
  running,
  stopped,
  status,
  signal,
  stderr,
}: Outcome): string[] {
  if (stopped)
    return [
      `${running ?? 'a shape that was not started'}: this shape ran away, or the process hung: it was stopped because ${stopped}`,
    ];
  if (status !== 0)
    return [
      `the process failed (${signal ?? `exit ${status}`}) ${running ? `while it ran the shape "${running}"` : 'between two shapes'}: ${stderr.slice(0, 500)}`,
    ];
  return [];
}

describe('the time of the closure', () => {
  it('grows with the number of journeys, not with its square, for every shape of realm', async () => {
    const first = await runWorker();
    const failures = endFailures(first);
    let rows = first.rows;
    // A busy machine can make one measurement of a linear walk look steeper than it is, for one shape. A shape over the
    // ceiling is measured once more, alone, and the lower of the two ratios counts: a walk that grows with the square of
    // the journeys is far over the ceiling every time, and a runaway is never measured again.
    const slow = rows.filter(isSlow);
    const again: Map<string, Row> = new Map();
    if (
      failures.length === 0 &&
      slow.length > 0 &&
      !rows.some((row) => row.runaway)
    ) {
      const second = await runWorker(slow.map((row) => row.shape));
      failures.push(...endFailures(second));
      for (const row of second.rows) again.set(row.shape, row);
    }
    rows = rows.map((row) => {
      const other = again.get(row.shape);
      if (!other?.times || !row.times) return row;
      return ratioOf(other.times) < ratioOf(row.times) ? other : row;
    });
    for (const row of rows) {
      if (row.runaway || !row.times) {
        failures.push(
          `${row.shape}: a run of it did not end in ${ARGS.limitMs} ms, so it grows faster than the number of journeys (${row.runaway})`
        );
        continue;
      }
      const [small, large] = row.times.map((times) => Math.min(...times));
      const ratio = large / small;
      if (!(ratio < CEILING))
        failures.push(
          `${row.shape}: ${Math.round(large)} ms for ${ARGS.factor} times as many journeys, ${Math.round(small)} ms for the others, a ratio of ${ratio.toFixed(1)}${again.has(row.shape) ? ', the lower of two measurements' : ''} (every run: ${row.times.map((times) => times.map((t) => Math.round(t)).join(', ')).join(' / ')})`
        );
    }
    // a process that ended well has done every shape, in order; one that did not has the rows that it printed
    if (failures.length === 0)
      expect(rows.map((row) => row.shape)).toEqual(SHAPES);
    expect(failures).toEqual([]);
  }, 400_000);
});
