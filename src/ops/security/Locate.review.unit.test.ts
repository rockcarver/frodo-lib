/**
 * Run tests
 *
 *        npm run test:only Locate.review
 *
 * The gaps that the review of the search for a finding by its id found, closed
 * for the lookup that evaluates what it finds: a candidate says which source it
 * reads, the policy and the deployment are given and never assumed, partners
 * that share only the short form are returned when more was typed, a realm of
 * more than 512 characters is refused before any work, a read that does not
 * answer is given up on after `timeoutMs`, the refusal of a family that no
 * loaded check has is true when a layer disabled them all, exactly 100,000
 * clients are a whole list and one more is not, and an input that cannot be read
 * is refused and never rejects. The listers and the reader of the realms are
 * injected: no tenant, no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { findShortCollision } from '../../test/utils/SecurityCollisionKit';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityFindingDigest, securityFindingShortId } from './Evaluate';
import {
  createSecuritySubjectHold,
  createSecuritySubjectListers,
  locateSecurityFinding,
  type LocateSecurityFindingDependencies,
  type SecuritySubjectLister,
  type SecuritySubjectReaders,
} from './Locate';
import type { SecurityCheck } from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
});
const checks = loaded.checks;
const byId = (id: string): SecurityCheck =>
  checks.find((check) => check.id === id) as SecurityCheck;
const journeyCheck = byId('journey.session-not-gated');
const clientCheck = byId('oauth2.client.implicit-grant');

const digestOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingDigest({
    component: 'am',
    check: check.id,
    realm,
    subjectType: check.subject.type,
    subjectId,
  });
const idOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingShortId(check.family, digestOf(check, subjectId, realm));

const locate = (
  id: unknown,
  rest: Record<string, unknown> = {},
  deps: LocateSecurityFindingDependencies = {}
) =>
  locateSecurityFinding(
    {
      id: id as string,
      realm: 'alpha',
      checks,
      policy,
      deployment: 'cloud',
      ...rest,
    },
    deps
  );

const lister = (ids: string[]) =>
  jest.fn<SecuritySubjectLister>(async () => ({ ids }));
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
/** What the refusal of a realm may cost in CPU time, however long the text of the realm is (it is not read). */
const REFUSAL_CPU_MS = 1000;

describe('a candidate says which source it reads', () => {
  it('names the source and the component of the check that it is a pair of', async () => {
    const result = await locate(
      idOf(journeyCheck, 'login'),
      {},
      { listers: { journeys: lister(['login']) } }
    );
    expect(result.status).toBe('found');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      check: journeyCheck.id,
      source: 'journeys',
      component: 'am',
    });
    const settings = await locate('SEC-ATH-5A9D4C1D');
    expect(settings.candidates[0]).toMatchObject({
      check: 'authn.lockout-disabled',
      source: 'authn-settings',
    });
  });
});

describe('the policy and the deployment are given, never assumed', () => {
  it.each([
    ['no policy', { policy: undefined }],
    ['a policy that is a list', { policy: [] }],
    ['a policy that is a text', { policy: 'strict' }],
    ['null for a policy', { policy: null }],
    ['no deployment', { deployment: undefined }],
    ['a deployment that is not one', { deployment: 'mars' }],
    ['a deployment that is a number', { deployment: 1 }],
    ['checks that are not a list', { checks: {} }],
    ['checks that are a text', { checks: 'all' }],
    ['checks that are a proxy', { checks: new Proxy([], {}) }],
  ])(
    'refuses %s with the reason input, before anything is read',
    async (_name, over) => {
      const spy = lister(['login']);
      const readRealms = jest.fn(async () => ['/alpha']);
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { realm: undefined, ...over },
        { listers: { journeys: spy }, readRealms }
      );
      expect(result.status).toBe('refused');
      expect(result.refusal?.reason).toBe('input');
      expect(result.refusal?.text).toMatch(/needs an id, the loaded checks/);
      expect(spy).not.toHaveBeenCalled();
      expect(readRealms).not.toHaveBeenCalled();
    }
  );

  it('searches the checks that apply to the deployment that it is given', async () => {
    const cloudOnly = checks.map((check) => ({
      ...check,
      applies: { deployments: ['cloud' as const] },
    }));
    const spy = lister(['login']);
    const there = await locate(
      idOf(journeyCheck, 'login'),
      { checks: cloudOnly, deployment: 'cloud' },
      { listers: { journeys: spy } }
    );
    expect(there.status).toBe('found');
    const elsewhere = await locate(
      idOf(journeyCheck, 'login'),
      { checks: cloudOnly, deployment: 'classic' },
      { listers: { journeys: spy } }
    );
    expect(elsewhere.refusal?.reason).toBe('no-checks');
  });
});

describe('an input that cannot be read is refused, and the search never rejects', () => {
  const good = { id: 'SEC-ATH-5A9D4C1D', realm: 'alpha', checks, policy };
  const deployment = 'cloud';
  /** The input with one member that is a getter, and whether the getter ran. */
  const withGetter = (name: string) => {
    const state = { ran: false };
    const input: Record<string, unknown> = { ...good, deployment };
    Object.defineProperty(input, name, {
      get: () => {
        state.ran = true;
        throw new Error('getter ran');
      },
      enumerable: true,
    });
    return { input, state };
  };

  it.each([
    ['id', 'refused'],
    ['realm', 'refused'],
    ['checks', 'refused'],
    ['policy', 'refused'],
    ['deployment', 'refused'],
    ['limits', 'found'],
    ['timeoutMs', 'found'],
  ])(
    'does not run a getter of the member %s: the member is absent, and the search is %s',
    async (name, status) => {
      const { input, state } = withGetter(name);
      const result = await locateSecurityFinding(input as never, {});
      expect(state.ran).toBe(false);
      expect(result.status).toBe(status);
      expect(JSON.stringify(result)).not.toContain('getter ran');
    }
  );

  it.each([
    ['null', null],
    ['nothing', undefined],
    ['a number', 5],
    ['a text', 'SEC-ATH-5A9D4C1D'],
    [
      'a proxy that throws on every read',
      new Proxy(
        {},
        {
          get: () => {
            throw new Error('trap');
          },
          getOwnPropertyDescriptor: () => {
            throw new Error('trap');
          },
          ownKeys: () => {
            throw new Error('trap');
          },
          has: () => {
            throw new Error('trap');
          },
        }
      ),
    ],
    [
      'a proxy that was revoked',
      (() => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        return proxy;
      })(),
    ],
    [
      'an object whose members are only on its prototype',
      Object.create({ ...good, deployment }),
    ],
  ])(
    'refuses %s, with a fixed sentence, and does not reject',
    async (_name, input) => {
      const spy = lister([]);
      const result = await locateSecurityFinding(input as never, {
        listers: { journeys: spy },
      });
      expect(result.status).toBe('refused');
      expect(result.refusal?.reason).toBe('input');
      expect(result.candidates).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    }
  );

  it('takes the id and the realm from the members that the input has itself', async () => {
    const input = Object.create({ id: 'SEC-JRN-00000000', realm: 'bravo' });
    Object.assign(input, { ...good, deployment });
    const result = await locateSecurityFinding(input, {});
    expect(result.typed).toBe('"SEC-ATH-5A9D4C1D"');
    expect(result.candidates[0]?.realm).toBe('/alpha');
  });
});

describe('a realm of more than 512 characters is refused before any work', () => {
  it('refuses 513 characters and a text of a megabyte at once, and does not touch the checks', async () => {
    const spy = lister(['login']);
    const readRealms = jest.fn(async () => ['/alpha']);
    for (const realm of ['a'.repeat(513), 'a'.repeat(1_000_000)]) {
      // the refusal is decided before the first await, so the CPU time of the call is the time of the refusal
      let pending: ReturnType<typeof locate> | undefined;
      const milliseconds = leastCpuMilliseconds(() => {
        pending = locate(
          idOf(journeyCheck, 'login'),
          { realm },
          { listers: { journeys: spy }, readRealms }
        );
      }, REFUSAL_CPU_MS);
      const result = await pending;
      expect(result?.refusal?.reason).toBe('realm');
      expect(result?.refusal?.text).toBe(
        'The realm is not the name of a realm'
      );
      expect(milliseconds).toBeLessThan(REFUSAL_CPU_MS);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(readRealms).not.toHaveBeenCalled();
  });

  it('takes white space only as the root realm, as a scan does, and not as an empty text', async () => {
    const spy = lister(['login']);
    const readRealms = jest.fn(async () => ['/alpha']);
    for (const realm of [' ', '   ', '\t', '/', '//']) {
      const result = await locate(
        idOf(journeyCheck, 'login', '/'),
        { realm },
        { listers: { journeys: spy }, readRealms }
      );
      expect(result.refusal).toBeUndefined();
      expect(result.status).toBe('found');
      expect(result.searched.realms).toEqual(['/']);
    }
    expect(readRealms).not.toHaveBeenCalled();
  });

  it('refuses an empty realm with the fixed sentence, also when the realms could be listed', async () => {
    const spy = lister(['login']);
    const readRealms = jest.fn(async () => ['/alpha']);
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { realm: '' },
      { listers: { journeys: spy }, readRealms }
    );
    expect(result.status).toBe('refused');
    expect(result.refusal).toEqual({
      reason: 'realm',
      text: 'The realm is not the name of a realm',
    });
    expect(result.read).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(readRealms).not.toHaveBeenCalled();
  });

  it('takes 512 characters as a realm', async () => {
    const realm = 'a'.repeat(512);
    const result = await locate(
      idOf(journeyCheck, 'login', `/${realm}`),
      { realm },
      { listers: { journeys: lister(['login']) } }
    );
    expect(result.status).toBe('found');
    expect(result.searched.realms).toEqual([`/${realm}`]);
  });

  it('leaves out a listed realm that is longer, and says that the list was not whole', async () => {
    const spy = lister(['login']);
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { realm: undefined },
      {
        listers: { journeys: spy },
        readRealms: async () => ['/alpha', `/${'b'.repeat(513)}`],
      }
    );
    expect(result.searched.realms).toEqual(['/alpha']);
    expect(result.read[0]).toMatchObject({ source: 'realms', complete: false });
    expect(result.complete).toBe(false);
  });
});

describe('a read that does not answer is given up on after the time that the search was given', () => {
  const HUNG = new Promise<never>(() => undefined);

  // A read that never answers (`HUNG`) is given up on only by the timer: a search that returns has given up, so
  // that is the proof, and no bound on how long it took is asserted (a bound is a time, and a loaded machine
  // can miss it).
  it('gives up on a list that never answers, says so with a fixed sentence, and is not whole', async () => {
    const hung = jest.fn<SecuritySubjectLister>(() => HUNG);
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { timeoutMs: 40 },
      { listers: { journeys: hung } }
    );
    expect(result.status).toBe('not-found');
    expect(result.complete).toBe(false);
    expect(result.read[0]).toMatchObject({
      source: 'journeys',
      status: 'failed',
      error: 'The read did not answer in the time that the search was given',
    });
    expect(result.unsearched).toContain(journeyCheck.id);
  });

  it('gives up on the reader of the realms, and searches no realm', async () => {
    const spy = lister(['login']);
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { realm: undefined, timeoutMs: 40 },
      { listers: { journeys: spy }, readRealms: () => HUNG }
    );
    expect(result.read).toEqual([
      {
        source: 'realms',
        status: 'failed',
        subjects: 0,
        complete: false,
        error: 'The read did not answer in the time that the search was given',
      },
    ]);
    expect(result.searched.realms).toEqual([]);
    expect(result.complete).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it('starts no read once the time is over: one deadline for the whole search', async () => {
    const family = journeyCheck.family;
    const later = { ...clientCheck, family } as SecurityCheck;
    const slow = jest.fn<SecuritySubjectLister>(async () => {
      await sleep(80);
      return { ids: ['login'] };
    });
    const next = lister(['client']);
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { checks: [journeyCheck, later], timeoutMs: 30 },
      { listers: { journeys: slow, 'oauth2-clients': next } }
    );
    expect(slow).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    expect(result.read.map((read) => [read.source, read.status])).toEqual([
      ['journeys', 'failed'],
      ['oauth2-clients', 'failed'],
    ]);
    expect(result.complete).toBe(false);
  });

  describe('the time is over when the timer has fired, also when the clock has not reached it', () => {
    // The timer of a read counts on the clock of the event loop, which is another clock than `Date.now()` and is also
    // read in whole milliseconds, so it can fire a millisecond before `Date.now()` reaches the deadline (in 7 to 55 of
    // 1000 searches in a measurement). A search that asked the clock alone started one more read after the timer.
    // These tests make that happen every time and count the reads: only `setTimeout` is faked, the timer is fired by
    // the test, and `Date.now()` stands still.
    const FIXED_NOW = Date.UTC(2026, 11, 21, 12, 0, 0);

    beforeEach(() => {
      jest.useFakeTimers({
        doNotFake: [
          'Date',
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
        ],
      });
      jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('starts no read after the timer has fired: the list of the next source is not asked for', async () => {
      const family = journeyCheck.family;
      const later = { ...clientCheck, family } as SecurityCheck;
      const hung = jest.fn<SecuritySubjectLister>(() => HUNG);
      const next = lister(['client']);
      const search = locate(
        idOf(journeyCheck, 'login'),
        { checks: [journeyCheck, later], timeoutMs: 30 },
        { listers: { journeys: hung, 'oauth2-clients': next } }
      );
      await jest.advanceTimersByTimeAsync(30);
      const result = await search;
      expect(Date.now()).toBe(FIXED_NOW);
      expect(hung).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();
      expect(result.read.map((read) => [read.source, read.status])).toEqual([
        ['journeys', 'failed'],
        ['oauth2-clients', 'failed'],
      ]);
      expect(result.complete).toBe(false);
    });

    it('starts no read for the list of the next realm after the timer has fired', async () => {
      const hung = jest.fn<SecuritySubjectLister>(() => HUNG);
      const search = locateSecurityFinding(
        {
          id: idOf(journeyCheck, 'login'),
          checks: [journeyCheck],
          policy,
          deployment: 'cloud',
          timeoutMs: 30,
        },
        { listers: { journeys: hung }, readRealms: () => ['/alpha', '/bravo'] }
      );
      await jest.advanceTimersByTimeAsync(30);
      // a search that did start the read of the next realm would wait for a second timer: fire it, so that the count below fails and the test does not hang
      await jest.runAllTimersAsync();
      await search;
      expect(hung).toHaveBeenCalledTimes(1);
    });

    it('ends a lister that asks keep at the first call after the timer has fired', async () => {
      const calls: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let finished!: () => void;
      const done = new Promise<void>((resolve) => (finished = resolve));
      const asking = jest.fn<SecuritySubjectLister>(async ({ keep }) => {
        const ask = (id: string) => {
          try {
            calls.push(`${id}:${String(keep?.(id))}`);
          } catch (error) {
            calls.push(`${id}:throws ${(error as Error).message}`);
          }
        };
        ask('before');
        await gate;
        ask('after');
        finished();
        return { ids: ['login'] };
      });
      const search = locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 30 },
        { listers: { journeys: asking } }
      );
      await jest.advanceTimersByTimeAsync(30);
      const result = await search;
      release();
      await done;
      expect(result.read[0]).toMatchObject({
        status: 'failed',
        error: 'The read did not answer in the time that the search was given',
      });
      expect(calls).toEqual([
        'before:false',
        'after:throws The read did not answer in the time that the search was given',
      ]);
    });

    it.each([
      [2 ** 31 - 1, 0],
      [2 ** 31, 1],
      [Number.MAX_SAFE_INTEGER, 1],
    ])(
      'a timer that was cut at the longest wait of a timer says that the time is over only if it ran out all of it: timeoutMs %d, %d read(s) of the next source',
      async (timeoutMs, reads) => {
        const family = journeyCheck.family;
        const later = { ...clientCheck, family } as SecurityCheck;
        const hung = jest.fn<SecuritySubjectLister>(() => HUNG);
        const next = lister(['client']);
        const search = locate(
          idOf(journeyCheck, 'login'),
          { checks: [journeyCheck, later], timeoutMs },
          { listers: { journeys: hung, 'oauth2-clients': next } }
        );
        // the longest wait of a timer is 2 to the 31 minus 1 milliseconds (24.8 days): a longer time is waited for in a
        // timer that is cut there, and the search is not over when that timer fires
        await jest.advanceTimersByTimeAsync(2 ** 31 - 1);
        const result = await search;
        expect(hung).toHaveBeenCalledTimes(1);
        expect(next).toHaveBeenCalledTimes(reads);
        expect(result.read.map((read) => [read.source, read.status])).toEqual([
          ['journeys', 'failed'],
          ['oauth2-clients', reads === 0 ? 'failed' : 'listed'],
        ]);
      }
    );

    it.each([
      [29, 1],
      [30, 0],
      [31, 0],
    ])(
      'when the clock stands %d ms after the start of a search of 30 ms, %d read(s) are started',
      async (after, reads) => {
        // the first reading of the clock is the start of the search, every later one is the time after it
        jest
          .spyOn(Date, 'now')
          .mockReturnValueOnce(FIXED_NOW)
          .mockReturnValue(FIXED_NOW + after);
        const hung = jest.fn<SecuritySubjectLister>(() => HUNG);
        const search = locate(
          idOf(journeyCheck, 'login'),
          { timeoutMs: 30 },
          { listers: { journeys: hung } }
        );
        // a read that was started is given up on by its timer, for the one millisecond that was left
        await jest.advanceTimersByTimeAsync(1);
        const result = await search;
        expect(hung).toHaveBeenCalledTimes(reads);
        expect(result.read[0]).toMatchObject({
          status: 'failed',
          error:
            'The read did not answer in the time that the search was given',
        });
      }
    );

    it('reads the clock once for the check before a read, so that a clock that ticks between two readings cannot split one check', async () => {
      const clock = jest.spyOn(Date, 'now');
      const before = clock.mock.calls.length;
      const first = lister(['login']);
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 30 },
        { listers: { journeys: first } }
      );
      expect(result.complete).toBe(true);
      // one reading for the start of the search, one for the check before its only read
      expect(clock.mock.calls.length - before).toBe(2);
    });

    it('does not fire a timer for a search that is within its time: nothing is over, and every read is made', async () => {
      const family = journeyCheck.family;
      const later = { ...clientCheck, family } as SecurityCheck;
      const first = lister(['login']);
      const second = lister(['client']);
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { checks: [journeyCheck, later], timeoutMs: 30 },
        { listers: { journeys: first, 'oauth2-clients': second } }
      );
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(result.complete).toBe(true);
    });
  });

  it('does not wait for an answer that comes after the time, and ignores its failure', async () => {
    const late = jest.fn<SecuritySubjectLister>(async () => {
      await sleep(60);
      throw new Error('too late');
    });
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { timeoutMs: 20 },
      { listers: { journeys: late } }
    );
    expect(result.read[0].error).toBe(
      'The read did not answer in the time that the search was given'
    );
    await sleep(100);
  });

  it('awaits a slow read that is within the time, and a read without any limit', async () => {
    const slow = jest.fn<SecuritySubjectLister>(async () => {
      await sleep(30);
      return { ids: ['login'] };
    });
    const within = await locate(
      idOf(journeyCheck, 'login'),
      { timeoutMs: 5000 },
      { listers: { journeys: slow } }
    );
    expect(within.status).toBe('found');
    expect(within.complete).toBe(true);
    const unlimited = await locate(
      idOf(journeyCheck, 'login'),
      {},
      { listers: { journeys: slow } }
    );
    expect(unlimited.status).toBe('found');
  });

  it.each([
    ['zero', 0],
    ['negative', -5],
    ['not a whole number', 1.5],
    ['a text', '10'],
    ['not a number', NaN],
    ['infinite', Infinity],
    ['an object', {}],
    ['null', null],
  ])(
    'puts no limit on the search when the time is %s',
    async (_name, timeoutMs) => {
      const slow = jest.fn<SecuritySubjectLister>(async () => {
        await sleep(30);
        return { ids: ['login'] };
      });
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs },
        { listers: { journeys: slow } }
      );
      expect(result.status).toBe('found');
      expect(result.complete).toBe(true);
    }
  );

  it('takes a very long time as a time, and not as a timer that fires at once', async () => {
    const slow = jest.fn<SecuritySubjectLister>(async () => {
      await sleep(40);
      return { ids: ['login'] };
    });
    const result = await locate(
      idOf(journeyCheck, 'login'),
      { timeoutMs: Number.MAX_SAFE_INTEGER },
      { listers: { journeys: slow } }
    );
    expect(result.status).toBe('found');
    expect(result.complete).toBe(true);
  });

  it('clears the timer of every read that answered in time, so that nothing is left pending', async () => {
    const timers: unknown[] = [];
    const cleared: unknown[] = [];
    const realSet = globalThis.setTimeout;
    const realClear = globalThis.clearTimeout;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      const timer = realSet(...args);
      timers.push(timer);
      return timer;
    }) as never;
    globalThis.clearTimeout = ((timer: never) => {
      cleared.push(timer);
      return realClear(timer);
    }) as never;
    try {
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 60_000 },
        { listers: { journeys: lister(['login']) } }
      );
      expect(result.status).toBe('found');
    } finally {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
    }
    expect(timers.length).toBeGreaterThan(0);
    for (const timer of timers) expect(cleared).toContain(timer);
  });

  describe('what the time of the search does to the lister that goes on in the background', () => {
    const FIXED =
      'The read did not answer in the time that the search was given';

    /** A lister that asks `keep` for a subject now and again after a pause, and writes down what each call did. */
    const asking = (pauseMs: number) => {
      const calls: string[] = [];
      let done!: () => void;
      const finished = new Promise<void>((resolve) => (done = resolve));
      const run = jest.fn<SecuritySubjectLister>(async ({ keep }) => {
        const ask = (id: string) => {
          try {
            calls.push(`${id}:${String(keep?.(id))}`);
          } catch (error) {
            calls.push(`${id}:throws ${(error as Error).message}`);
          }
        };
        ask('before');
        await sleep(pauseMs);
        ask('after');
        done();
        return { ids: ['login'] };
      });
      return { run, calls, finished };
    };

    it('lets keep answer before the time is over and ends the read at the first call after it, with the fixed sentence', async () => {
      const probe = asking(120);
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 40 },
        { listers: { journeys: probe.run } }
      );
      expect(result.status).toBe('not-found');
      expect(result.complete).toBe(false);
      expect(result.read[0]).toMatchObject({ status: 'failed', error: FIXED });
      await probe.finished;
      expect(probe.calls).toEqual(['before:false', `after:throws ${FIXED}`]);
    });

    it('never ends a read that is within its time, or one that has no time limit', async () => {
      const within = asking(10);
      const found = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 60_000 },
        { listers: { journeys: within.run } }
      );
      expect(found.status).toBe('found');
      expect(within.calls).toEqual(['before:false', 'after:false']);
      for (const timeoutMs of [undefined, 0, -5, 1.5, Number.NaN, '40']) {
        const unlimited = asking(80);
        const result = await locate(
          idOf(journeyCheck, 'login'),
          { timeoutMs },
          { listers: { journeys: unlimited.run } }
        );
        expect(result.status).toBe('found');
        expect(unlimited.calls).toEqual(['before:false', 'after:false']);
      }
    });

    it('does not stop a lister that never asks keep: it runs on, and the answer is the fixed sentence', async () => {
      let finished = false;
      const ignoring = jest.fn<SecuritySubjectLister>(async () => {
        await sleep(100);
        finished = true;
        return { ids: ['login'] };
      });
      const result = await locate(
        idOf(journeyCheck, 'login'),
        { timeoutMs: 30 },
        { listers: { journeys: ignoring } }
      );
      expect(result.read[0]).toMatchObject({ status: 'failed', error: FIXED });
      expect(finished).toBe(false);
      await sleep(250);
      expect(finished).toBe(true);
    });

    it('ends the library lister of the clients at the first client after the time: no page is asked for after the one in flight, and the page reader is closed', async () => {
      const state = StateImpl({
        deploymentType: 'cloud',
        host: 'https://example.invalid/am',
      });
      let asked = 0;
      let closed = false;
      const readers: SecuritySubjectReaders = {
        readJourneys: (async () => []) as never,
        readOAuth2ClientPages: async function* () {
          try {
            for (let page = 0; page < 50; page++) {
              asked++;
              await sleep(30);
              yield [{ _id: `c${page}-a` }, { _id: `c${page}-b` }] as never;
            }
          } finally {
            closed = true;
          }
        } as never,
      };
      const hold = createSecuritySubjectHold();
      const listers = createSecuritySubjectListers({ state }, readers, hold);
      const result = await locate(
        idOf(clientCheck, 'c0-a'),
        { timeoutMs: 80 },
        { listers }
      );
      expect(result.read[0]).toMatchObject({ status: 'failed', error: FIXED });
      const atReturn = asked;
      await sleep(300);
      // at most the page that was in flight when the time was over
      expect(asked - atReturn).toBeLessThanOrEqual(1);
      expect(asked).toBeLessThan(10);
      expect(closed).toBe(true);
    });

    it('asks keep also when nothing is held, because it is what ends the read', async () => {
      const state = StateImpl({
        deploymentType: 'cloud',
        host: 'https://example.invalid/am',
      });
      const readers: SecuritySubjectReaders = {
        readJourneys: (async () => []) as never,
        readOAuth2ClientPages: async function* () {
          yield [{ _id: 'a' }, { _id: 'b' }] as never;
        } as never,
      };
      const keep = jest.fn(() => false);
      await createSecuritySubjectListers({ state }, readers)[
        'oauth2-clients'
      ]?.({ realm: '/alpha', keep });
      expect(keep).toHaveBeenCalledTimes(2);
    });
  });

  it('writes the failure of a read as printable text, however it was worded', async () => {
    const failing = jest.fn<SecuritySubjectLister>(async () => {
      throw new Error('boom\u001b[31m\nsecond line\u0000');
    });
    const result = await locate(
      idOf(journeyCheck, 'login'),
      {},
      { listers: { journeys: failing } }
    );
    expect(result.read[0].status).toBe('failed');
    expect(result.read[0].error).toMatch(/^[\x20-\x7e]+$/);
    expect(result.read[0].error).toContain('\\u{1b}[31m');
    expect(result.read[0].error).toContain('\\u{a}second line');
  });
});

describe('the refusal of a family that no loaded check has is true however the checks went', () => {
  it('says that no loaded check has the family, and not that the catalogue has none', async () => {
    const withoutJourneys = checks.filter((check) => check.read !== 'journeys');
    const result = await locate(idOf(journeyCheck, 'login'), {
      checks: withoutJourneys,
    });
    expect(result.refusal).toEqual({
      reason: 'unknown-family',
      text: 'No loaded check has the family that the finding id names',
    });
  });
});

describe('a list of exactly 100,000 clients is whole', () => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
  });
  /** Readers whose clients come in pages of 25,000. */
  const readersOf = (count: number): SecuritySubjectReaders => ({
    readJourneys: (async () => []) as never,
    readOAuth2ClientPages: async function* () {
      for (let from = 0; from < count; from += 25_000) {
        yield Array.from(
          { length: Math.min(25_000, count - from) },
          (_, index) => ({ _id: `client-${from + index}` })
        ) as never;
      }
    } as never,
  });

  it.each([
    [99_999, true],
    [100_000, true],
    [100_001, false],
    [150_000, false],
  ])('answers %d clients as %s', async (count, whole) => {
    const listers = createSecuritySubjectListers({ state }, readersOf(count));
    const answer = await listers['oauth2-clients']?.({ realm: '/alpha' });
    expect(answer?.ids).toHaveLength(Math.min(count, 100_000));
    expect(answer?.complete !== false).toBe(whole);
  });

  it('keeps the clients that were asked for of a list that was cut, and of one that was not', async () => {
    for (const count of [100_000, 100_001]) {
      const hold = createSecuritySubjectHold();
      const listers = createSecuritySubjectListers(
        { state },
        readersOf(count),
        hold
      );
      await listers['oauth2-clients']?.({
        realm: '/alpha',
        keep: (id) => id === 'client-5' || id === 'client-99999',
      });
      // the pages are 25,000 clients each: one list for each page that kept a client
      expect(hold.clients.get('/alpha')).toEqual([
        [{ _id: 'client-5' }],
        [{ _id: 'client-99999' }],
      ]);
    }
  }, 120_000);

  it('reaches the last client of a list of exactly 100,000, and not the one after the bound', async () => {
    const listers = createSecuritySubjectListers({ state }, readersOf(100_000));
    const exact = await locate(
      idOf(clientCheck, 'client-99999'),
      {},
      { listers }
    );
    expect(exact.status).toBe('found');
    expect(exact.complete).toBe(true);
    const over = createSecuritySubjectListers({ state }, readersOf(100_001));
    const beyond = await locate(
      idOf(clientCheck, 'client-100000'),
      {},
      { listers: over }
    );
    expect(beyond.status).toBe('not-found');
    expect(beyond.complete).toBe(false);
  }, 120_000);
});

describe('what the listers keep for the evaluation of the candidates', () => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
  });
  const trees = [{ _id: 'matrix' }, { _id: 'zion' }];
  const pages = [
    [{ _id: 'k1' }, { _id: 'a' }],
    [{ _id: 'k2' }],
    [{ _id: 'b' }, { _id: 'k3' }],
  ];
  const readers = (fail = false): SecuritySubjectReaders => ({
    readJourneys: (async () => trees) as never,
    readOAuth2ClientPages: async function* () {
      yield pages[0] as never;
      if (fail) throw new Error('page failed');
      yield pages[1] as never;
      yield pages[2] as never;
    } as never,
  });

  it('keeps the answer of the journeys of the realm, and the clients that the search asked to keep', async () => {
    const hold = createSecuritySubjectHold();
    const listers = createSecuritySubjectListers({ state }, readers(), hold);
    await listers.journeys?.({ realm: '/alpha' });
    expect(hold.journeys.get('/alpha')).toBe(trees);
    const keep = jest.fn((id: string) => id.startsWith('k'));
    const answer = await listers['oauth2-clients']?.({ realm: '/alpha', keep });
    expect(answer?.ids).toEqual(['k1', 'a', 'k2', 'b', 'k3']);
    // a list for each page that kept a client, in the order of the pages
    expect(hold.clients.get('/alpha')).toEqual([
      [{ _id: 'k1' }],
      [{ _id: 'k2' }],
      [{ _id: 'k3' }],
    ]);
    // every listed id was asked once, and nothing of the others was kept
    expect(keep).toHaveBeenCalledTimes(5);
  });

  it('keeps nothing without a hold, and nothing of a read that failed', async () => {
    const listers = createSecuritySubjectListers({ state }, readers());
    await expect(
      listers['oauth2-clients']?.({ realm: '/alpha', keep: () => true })
    ).resolves.toMatchObject({ ids: ['k1', 'a', 'k2', 'b', 'k3'] });
    const hold = createSecuritySubjectHold();
    const failing = createSecuritySubjectListers(
      { state },
      readers(true),
      hold
    );
    await expect(
      failing['oauth2-clients']?.({ realm: '/alpha', keep: () => true })
    ).rejects.toThrow('page failed');
    expect(hold.clients.size).toBe(0);
    const broken = createSecuritySubjectListers(
      { state },
      { ...readers(), readJourneys: (async () => 'no') as never },
      hold
    );
    await expect(broken.journeys?.({ realm: '/alpha' })).rejects.toThrow();
    expect(hold.journeys.size).toBe(0);
  });

  it('asks the lister to keep the subjects that share the short form of the id, and no others', async () => {
    const [one, two] = findShortCollision(
      (id) => digestOf(journeyCheck, id).slice(0, 8),
      (index) => `journey-${index}`
    );
    const asked: Array<[string, boolean]> = [];
    const spy = jest.fn<SecuritySubjectLister>(async ({ keep }) => {
      for (const id of [one, two, 'unrelated'])
        asked.push([id, keep?.(id) as boolean]);
      return { ids: [one, two, 'unrelated'] };
    });
    await locate(idOf(journeyCheck, one), {}, { listers: { journeys: spy } });
    expect(asked).toEqual([
      [one, true],
      [two, true],
      ['unrelated', false],
    ]);
  });
});

describe('partners: the pairs that share the short form with a candidate and are not one', () => {
  const [one, two] = findShortCollision(
    (id) => digestOf(journeyCheck, id).slice(0, 8),
    (index) => `journey-${index}`
  );
  const spy = () => lister([one, two, 'unrelated']);

  it('has no partners when only the short form was typed: both are candidates', async () => {
    const result = await locate(
      idOf(journeyCheck, one),
      {},
      { listers: { journeys: spy() } }
    );
    expect(result.candidates.map((candidate) => candidate.subjectId)).toEqual([
      one,
      two,
    ]);
    expect(result.partners).toEqual([]);
  });

  it.each([12, 20, 64])(
    'returns the pair that shares only the short form as a partner when %d digits were typed',
    async (length) => {
      const typed = `SEC-${journeyCheck.family}-${digestOf(journeyCheck, one).slice(0, length)}`;
      const result = await locate(typed, {}, { listers: { journeys: spy() } });
      expect(result.candidates.map((candidate) => candidate.subjectId)).toEqual(
        [one]
      );
      expect(result.partners.map((partner) => partner.subjectId)).toEqual([
        two,
      ]);
      expect(result.partners[0]).toMatchObject({
        check: journeyCheck.id,
        source: 'journeys',
        realm: '/alpha',
      });
      // the partner is not a candidate, and its guess at a longer id is the one that the scan gives it
      expect(result.candidates[0].longId?.length).toBeGreaterThan(
        result.candidates[0].id.length
      );
    }
  );
});
