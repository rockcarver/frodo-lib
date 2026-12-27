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
 * - the ceiling is thirteen. Linear is four and the square sixteen, but the cost of a step of a linear walk is not the same for
 *   20,000 journeys and for 80,000: hashed access to a larger set of data is slower (the cache and the translation of
 *   addresses), by an amount that belongs to the machine and to the version of V8, and that does not depend on the load. So a
 *   clean tree is above four: the worst shape of a run is 8.6 to 9.1 at the median on Node 22 and 24 and about 7 on Node 26,
 *   and the highest clean values measured are 10.1 on Node 22, 11.7 on Node 24 (146 runs) and 11.1 on a build machine of the
 *   pull request checks (Node 22; the large time was steady there, the ratio was high because the small time was short). The
 *   planted walks that grow with the square, whatever construct they are written with, run away at `limitMs` or are far over the
 *   ceiling. A shape that is over the ceiling is measured once more, alone, and the lower of the two ratios counts; a
 *   walk of the square is over it in both, and then the work ends there (the shapes after it are not run, so that a failing run
 *   costs two measurements of one shape), and a walk that runs away is not measured again. What the ceiling gives up: a walk
 *   whose square part costs only a sixteenth or a thirty-second of the full square (the rest stays linear) comes to 11 to 13,
 *   within one unit of what a clean tree can measure, so no ceiling sees it steadily; `JourneyClosure.unit`, which counts the
 *   work and does not depend on the machine, is the guard for those;
 * - a run of the closure that takes longer than `limitMs` is interrupted, the work ends at the first shape that does that, and
 *   a process that prints nothing for `SHAPE_LIMIT_MS` is stopped (the shapes of the reader cannot be interrupted from the
 *   inside), so that a walk that runs away fails the test in about a minute, with the name of the shape that was running (the
 *   process says which one it starts before it makes the realm), and does not take the test run with it. The two limits are
 *   wall time and the ratios are CPU time, so both grow with how starved the machine is (the load average of the last minute
 *   over the number of cores, from 1 to 4): a clean run on a machine that has other work to do is not stopped for being slow.
 *
 * What it sees: a walk that is quadratic in the number of journeys, in the callers of one journey, in its callees or in its
 * nodes, in `scopeOfJourneys`, `nodesOfClosure` or the plan of the reads of the reader, whatever construct it is written
 * with, when each step costs a nanosecond or more for the closure and a few for the reader (which has a linear cost of its
 * own that the quadratic part has to rise above). What it does not see: a cheaper walk, a loop that only some shape of realm
 * runs that is not among these, and a loop that the compiler removes because it has no effect.
 */
import { spawn } from 'child_process';
import { cpus, loadavg } from 'os';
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

/** Linear is four and quadratic is sixteen, and a clean tree measures up to about 12 (see the header), so the ceiling is thirteen. */
const CEILING = 13;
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
/** The process is stopped when it prints nothing for this long: a shape of a clean tree is silent for 2 to 15 seconds, unless a walk runs away. */
const SHAPE_LIMIT_MS = 60_000;
/** The process is stopped after this long whatever it prints. */
const TIMEOUT_MS = 240_000;
/**
 * How many times more than its cores the machine has to do: the load average of the last minute over the number of cores,
 * from 1 (the machine is not starved, and on Windows, where there is no load average, it never is) to 4. The two limits
 * above are wall time and are multiplied by it.
 */
const starvation = (): number =>
  Math.min(4, Math.max(1, loadavg()[0] / Math.max(1, cpus().length)));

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
  /** The row over the ceiling that ended the process, when it was asked to end at the first one. */
  slow?: Row;
  status: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
};

/**
 * Run the worker, line by line. A line is the start of a shape or its row; the process is stopped when it is silent for
 * `SHAPE_LIMIT_MS` or has run for `TIMEOUT_MS` (both multiplied by `starvation()`), and `running` is then the shape that it had
 * started and not finished. Only the shapes in `only` are run when it is given. With `endAtSlow` the process is ended at the first
 * row that is over the ceiling, which is then in `slow`: the shapes after it are not run.
 */
function runWorker(only?: string[], endAtSlow = false): Promise<Outcome> {
  const starved = starvation();
  const silenceMs = Math.round(SHAPE_LIMIT_MS * starved);
  const wholeMs = Math.round(TIMEOUT_MS * starved);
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
    let slow: Row | undefined;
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
        () => stop(`it printed nothing for ${silenceMs} ms`),
        silenceMs
      );
    };
    const whole = setTimeout(() => stop(`it ran for ${wholeMs} ms`), wholeMs);
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      for (
        let end = buffer.indexOf('\n');
        end >= 0;
        end = buffer.indexOf('\n')
      ) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        // nothing after the row that ended the process counts
        if (line === '' || slow !== undefined) continue;
        const printed = JSON.parse(line) as Row & { start?: string };
        if (printed.start !== undefined) running = printed.start;
        else {
          rows.push(printed);
          running = undefined;
          if (endAtSlow && slow === undefined && isSlow(printed)) {
            slow = printed;
            child.kill('SIGKILL');
          }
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
      done({ rows, running, stopped, slow, status, signal, stderr });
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
  slow,
  status,
  signal,
  stderr,
}: Outcome): string[] {
  if (slow && !stopped) return [];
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
    const failures: string[] = [];
    const rows: Row[] = [];
    const again: Set<string> = new Set();
    // A busy machine can make one measurement of a linear walk look steeper than it is, for one shape. The process ends at
    // the first shape over the ceiling, which is measured once more, alone, and the lower of the two ratios counts. A walk
    // that grows with the square of the journeys is far over the ceiling every time, so the work ends there, within the
    // time of two measurements and without the shapes after it; a shape that was under the ceiling the second time is
    // followed by the shapes that are left. A runaway is never measured again.
    let todo: string[] | undefined;
    while (failures.length === 0) {
      const pass = await runWorker(todo, true);
      failures.push(...endFailures(pass));
      const slow = pass.slow;
      if (failures.length > 0 || slow?.times === undefined) {
        rows.push(...pass.rows);
        break;
      }
      rows.push(...pass.rows.slice(0, pass.rows.indexOf(slow)));
      const second = await runWorker([slow.shape]);
      failures.push(...endFailures(second));
      const other = second.rows[0];
      again.add(slow.shape);
      const lower =
        other?.times && ratioOf(other.times) < ratioOf(slow.times)
          ? other
          : slow;
      rows.push(lower);
      if (failures.length > 0 || isSlow(lower)) break;
      todo = SHAPES.slice(SHAPES.indexOf(slow.shape) + 1);
      if (todo.length === 0) break;
    }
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
    // a run that ended well has done every shape, in order; one that did not has the rows that it printed
    if (failures.length === 0)
      expect(rows.map((row) => row.shape)).toEqual(SHAPES);
    expect(failures).toEqual([]);
  }, 1_500_000);
});
