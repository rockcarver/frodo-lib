/**
 * Run tests
 *
 *        npm run test:only Revert.unit
 *
 * The code that reverts a journal, with the seams that only a test has: an
 * environment that answers as the test says, a writer in memory that logs what
 * it is asked, a clock and ids that the test fixes, and a list of writes with
 * a second row. They reach what a loopback tenant cannot: a writer that is
 * missing, a failure in the code itself, and the order of the calls. No tenant
 * and no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { SKIPPED_REASON, UNKNOWN_ERROR } from './Apply';
import { BUILTIN_SECURITY_CATALOGUE, loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityFindingDigest, securityFindingShortId } from './Evaluate';
import type { SecurityJournal, SecurityJournalEntry } from './Journal';
import {
  revertSecurityMitigations,
  type RevertSecurityMitigationsOptions,
} from './Revert';
import {
  ALLOWED_SECURITY_WRITES,
  type SecurityAllowedWrite,
  type SecuritySourceWriter,
} from './Writers';

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const TREE_COOKIE = 'authn.tree-cookie-not-httponly';
const COOKIE_PATH = 'trees.authenticationTreeCookieHttpOnly';
const LOCKOUT = 'authn.lockout-disabled';
const LOCKOUT_ROW: SecurityAllowedWrite = {
  check: LOCKOUT,
  path: 'accountlockout.loginFailureLockoutMode',
  from: false,
  to: true,
};
const SECRET = 'placeholder-shared-secret-0009';
const NOW = new Date('2026-12-15T10:20:30.000Z');

/** The id of the finding of a check about the settings of a realm, as a scan makes it. */
const findingIdOf = (check: string, realm = '/alpha'): string => {
  const { family } = BUILTIN_SECURITY_CATALOGUE.checks.find(
    (item) => item.id === check
  )!;
  return securityFindingShortId(
    family,
    securityFindingDigest({
      component: 'am',
      check,
      realm,
      subjectType: 'authn-settings',
      subjectId: realm,
    })
  );
};

const stateOf = (identity = true) => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
    realm: 'alpha',
  });
  if (identity) {
    state.setUseBearerTokenForAmApis(true);
    state.setServiceAccountId('service-account-2');
  }
  return state;
};
/** The object of the realm after the two writes of the tests: both flags are on. */
const settings = () => ({
  _id: '',
  trees: { authenticationTreeCookieHttpOnly: true, other: 'kept' },
  security: {
    keyAlias: 'alias-one',
    sharedSecret: { $string: '&{am.authentication.shared.secret}' },
  },
  accountlockout: { loginFailureLockoutMode: true, loginFailureCount: 5 },
});

function memoryWriter(initial: Record<string, any> = settings()) {
  const writer = {
    data: structuredClone(initial) as unknown,
    stored: [] as unknown[],
    read: jest.fn(async () => structuredClone(writer.data)),
    refuse: jest.fn((_whole: unknown): string | undefined => undefined),
    write: jest.fn(async (whole: unknown) => {
      writer.stored.push(structuredClone(whole));
      writer.data = structuredClone(whole);
    }),
  };
  return writer as SecuritySourceWriter & typeof writer;
}

const entryOf = (
  id: string,
  check: string,
  path: string,
  from: unknown,
  to: unknown
): SecurityJournalEntry => ({
  id,
  run: 'run-1',
  findingId: findingIdOf(check),
  realm: '/alpha',
  check,
  subject: { type: 'authn-settings', id: '/alpha' },
  status: 'applied',
  timestamp: '2026-12-14T10:00:00.000Z',
  credential: 'service-account-1',
  versions: { lib: '5.0.0-72', catalogue: '2026-12-10' },
  changes: [{ path, from, to }],
  reversible: true,
});
const cookieEntry = (id = 'cookie') =>
  entryOf(id, TREE_COOKIE, COOKIE_PATH, false, true);
const lockoutEntry = (id = 'lockout') =>
  entryOf(id, LOCKOUT, LOCKOUT_ROW.path, false, true);

const journalOf = (...entries: SecurityJournalEntry[]): SecurityJournal => ({
  schema: 1,
  entries,
});
const open = async () => ({ immutable: false, locked: false });

function setup(journal: SecurityJournal) {
  const journals: SecurityJournal[] = [];
  const options: RevertSecurityMitigationsOptions = {
    journal,
    selector: { run: 'run-1' },
    realm: '/alpha',
    loaded: loadSecurityCatalogue({ policy, versions }),
    deployment: 'cloud',
    versions: {
      lib: NEWEST_VERSION,
      catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
    },
    saveJournal: (next) => {
      journals.push(structuredClone(next));
    },
    state: stateOf(),
  };
  return { options, journals };
}

describe('the entries of a journal, with a list that has a second row', () => {
  const allowed = [...ALLOWED_SECURITY_WRITES, LOCKOUT_ROW];

  const withoutLockout = ALLOWED_SECURITY_WRITES.filter(
    (row) => row.check !== LOCKOUT
  );

  it('reverts the entry of a row that is not the first, and only when the list has the row', async () => {
    const { options, journals } = setup(journalOf(lockoutEntry()));
    const writer = memoryWriter();
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed,
    });
    expect(results.map((result) => result.status)).toEqual(['reverted']);
    expect(
      (writer.stored[0] as any).accountlockout.loginFailureLockoutMode
    ).toBe(false);
    expect(
      (writer.stored[0] as any).trees.authenticationTreeCookieHttpOnly
    ).toBe(true);
    expect(journals).toHaveLength(2);

    const without = setup(journalOf(lockoutEntry()));
    const other = memoryWriter();
    const refused = await revertSecurityMitigations(without.options, {
      readEnvInfo: open,
      writerFor: () => other,
      allowed: withoutLockout,
    });
    expect(refused[0]).toMatchObject({
      status: 'refused',
      reason:
        'The check of this entry is not on the list of checks that the library may write',
    });
    expect(other.read).not.toHaveBeenCalled();
    expect(other.write).not.toHaveBeenCalled();
  });

  it('reverts two entries one after the other, each from a fresh read, so that the second does not undo the first', async () => {
    const { options, journals } = setup(
      journalOf(cookieEntry(), lockoutEntry())
    );
    const writer = memoryWriter();
    const environment = jest.fn(open);
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: environment,
      writerFor: () => writer,
      allowed,
    });
    expect(results.map((result) => result.status)).toEqual([
      'reverted',
      'reverted',
    ]);
    expect(environment).toHaveBeenCalledTimes(2);
    expect(
      (writer.stored[0] as any).trees.authenticationTreeCookieHttpOnly
    ).toBe(false);
    expect(
      (writer.stored[0] as any).accountlockout.loginFailureLockoutMode
    ).toBe(true);
    expect(
      (writer.stored[1] as any).trees.authenticationTreeCookieHttpOnly
    ).toBe(false);
    expect(
      (writer.stored[1] as any).accountlockout.loginFailureLockoutMode
    ).toBe(false);
    expect(writer.read).toHaveBeenCalledTimes(4);
    expect(journals.at(-1)!.entries.map((entry) => entry.status)).toEqual([
      'reverted',
      'reverted',
    ]);
  });

  it('reverts the entries that can be, refuses the ones that cannot, and reports them in the order of the journal', async () => {
    const { options } = setup(
      journalOf(
        { ...cookieEntry('a'), status: 'failed' },
        cookieEntry('b'),
        lockoutEntry('c')
      )
    );
    const writer = memoryWriter();
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed: withoutLockout,
    });
    expect(results.map((result) => result.status)).toEqual([
      'refused',
      'reverted',
      'refused',
    ]);
    expect(results.map((result) => result.entry?.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('an entry that no mitigation could have written', () => {
  const NOT_THE_FINDING =
    'The finding id of the entry is not the id of a finding of the object that it names, so it is left as it is';
  const NOT_ONE_LEVEL =
    'The changes of the entry are not what one level of the mitigation of its check writes, so it is left as it is';

  async function refusal(
    entry: SecurityJournalEntry,
    realm = entry.realm
  ): Promise<string | undefined> {
    const { options, journals } = setup(journalOf(entry));
    const writer = memoryWriter();
    const environment = jest.fn(open);
    const [result] = await revertSecurityMitigations(
      { ...options, realm },
      { readEnvInfo: environment, writerFor: () => writer }
    );
    expect(result.status).toBe('refused');
    // nothing is asked and nothing is written for it, also not to the journal
    expect(environment).not.toHaveBeenCalled();
    expect(writer.read).not.toHaveBeenCalled();
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toEqual([]);
    return result.reason;
  }

  it.each<[string, Partial<SecurityJournalEntry>]>([
    ['a finding id that is made up', { findingId: 'SEC-ATH-FORGED01' }],
    [
      'the finding id of the same check in another realm',
      { realm: '/bravo', subject: { type: 'authn-settings', id: '/bravo' } },
    ],
    ['the finding id of another check', { findingId: findingIdOf(LOCKOUT) }],
    [
      'a subject that is another realm than the entry',
      { subject: { type: 'authn-settings', id: '/bravo' } },
    ],
    [
      'a subject of another type',
      { subject: { type: 'journey', id: '/alpha' } },
    ],
  ])('refuses %s', async (_name, changed) => {
    expect(await refusal({ ...cookieEntry(), ...changed })).toBe(
      NOT_THE_FINDING
    );
  });

  it('takes the entry of another realm with the id of its own finding', async () => {
    const entry = {
      ...cookieEntry(),
      findingId: findingIdOf(TREE_COOKIE, '/bravo'),
      realm: '/bravo',
      subject: { type: 'authn-settings', id: '/bravo' },
    };
    const { options } = setup(journalOf(entry));
    const writer = memoryWriter();
    const results = await revertSecurityMitigations(
      { ...options, realm: '/bravo' },
      { readEnvInfo: open, writerFor: () => writer }
    );
    expect(results.map((result) => result.status)).toEqual(['reverted']);
  });

  it('refuses a property that is changed twice', async () => {
    const [change] = cookieEntry().changes;
    expect(
      await refusal({ ...cookieEntry(), changes: [change, { ...change }] })
    ).toBe(NOT_ONE_LEVEL);
  });

  it('refuses the writes of two levels in one entry', async () => {
    expect(
      await refusal({
        ...cookieEntry(),
        check: 'journey.session-not-gated',
        subject: { type: 'journey', id: 'Login' },
        changes: [
          { path: 'innerTreeOnly', from: false, to: true },
          { path: 'enabled', from: true, to: false },
        ],
      })
    ).toBe(NOT_ONE_LEVEL);
  });

  it('does not let a prototype `script` make a scriptless manual level cover what only two levels write together', async () => {
    // `isOneLevel` asks, for each level of the check, whether that one level's
    // own `script` covers every path the entry changes. Build a check, under
    // the real `authn.lockout-disabled` id so its rows of `ALLOWED_SECURITY_WRITES`
    // still apply, whose level 1 covers only the mode flag and whose level 2 is
    // `manual` with no `script` member at all, like the real levels 2-4 of this
    // check. An entry that changes both the mode flag and the count (each a
    // real row, so `securityRevertProblem` lets it through) is one that no
    // level of this mitigation covers by itself, so it must be refused.
    const realLoaded = loadSecurityCatalogue({ policy, versions });
    const realCheck = realLoaded.checks.find((item) => item.id === LOCKOUT)!;
    const COUNT_PATH = 'accountlockout.loginFailureCount';
    const splitCheck = {
      ...realCheck,
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 'Turn lockout on.',
          preconditions: [],
          reversible: true,
          manual: { docs: [] },
          script: [{ op: 'set', path: LOCKOUT_ROW.path, to: true }],
        },
        {
          level: 2,
          strategy: 'manual',
          summary: 'Lower the count by hand.',
          preconditions: [],
          reversible: true,
          manual: { docs: [] },
          // no `script`: like the real levels 2-4 of this check
        },
      ],
    };
    const loaded = {
      ...realLoaded,
      checks: realLoaded.checks.map((item) =>
        item.id === LOCKOUT ? splitCheck : item
      ),
    };
    const entry: SecurityJournalEntry = {
      ...lockoutEntry(),
      changes: [
        { path: LOCKOUT_ROW.path, from: false, to: true },
        { path: COUNT_PATH, from: 5, to: 10 },
      ],
    };
    const run = async () => {
      const writer = memoryWriter();
      const [result] = await revertSecurityMitigations(
        {
          journal: journalOf(entry),
          selector: { run: 'run-1' },
          realm: '/alpha',
          loaded:
            loaded as unknown as RevertSecurityMitigationsOptions['loaded'],
          deployment: 'cloud',
          versions: {
            lib: NEWEST_VERSION,
            catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
          },
          saveJournal: () => {},
          state: stateOf(),
        },
        { readEnvInfo: open, writerFor: () => writer }
      );
      return { status: result.status, reason: result.reason };
    };
    const clean = await run();
    expect(clean).toEqual({ status: 'refused', reason: NOT_ONE_LEVEL });
    // a prototype that hands a `script` to every plain object, covering both
    // paths together, must not let level 2 (which has none of its own) pass
    // as if it did
    const polluted = await withPollutedPrototypes(
      {
        script: [
          { op: 'set', path: LOCKOUT_ROW.path, to: true },
          { op: 'set', path: COUNT_PATH, to: 10 },
        ],
      },
      run
    );
    expect(polluted).toEqual(clean);
  });
});

describe('the journal and the catalogue of the call', () => {
  it('leaves the journal that it was given as it was, and hands back the next one only through the hook', async () => {
    const { options, journals } = setup(journalOf(cookieEntry()));
    const given = structuredClone(options.journal);
    await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => memoryWriter(),
    });
    expect(options.journal).toEqual(given);
    expect(journals.at(-1)!.entries[0].status).toBe('reverted');
  });

  it('takes the origin of the check of an entry from the loaded catalogue: a check that the catalogue says is a customer check is not reverted', async () => {
    const { options, journals } = setup(journalOf(cookieEntry()));
    const check = options.loaded.checks.find(
      (item) => item.id === TREE_COOKIE
    ) as { origin: string };
    check.origin = 'custom';
    const writer = memoryWriter();
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'A check of a customer layer is never reverted by the library',
    });
    expect(writer.read).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('refuses an entry whose check the loaded catalogue does not have', async () => {
    const { options } = setup(journalOf(cookieEntry()));
    options.loaded.checks = options.loaded.checks.filter(
      (item) => item.id !== TREE_COOKIE
    );
    const writer = memoryWriter();
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(result.status).toBe('refused');
    expect(writer.write).not.toHaveBeenCalled();
  });
});

describe('what comes from the library and not from the journal', () => {
  it('has no writer for the source of the check: refused, and nothing is read', async () => {
    const { options, journals } = setup(journalOf(cookieEntry()));
    const environment = jest.fn(open);
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: environment,
      writerFor: () => undefined,
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'The library has no writer for the source of this check',
    });
    expect(environment).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('asks the writer for the source of the check and the realm of the entry', async () => {
    const entry = {
      ...cookieEntry(),
      realm: '/bravo',
      subject: { type: 'oauth2-clients', id: 'c1' },
    };
    const { options } = setup(journalOf(entry));
    const asked: unknown[] = [];
    // the call is for the realm of the entry: an entry of another realm is not asked for at all
    await revertSecurityMitigations(
      { ...options, realm: '/bravo' },
      {
        readEnvInfo: open,
        writerFor: (request) => {
          asked.push({ source: request.source, realm: request.realm });
          return memoryWriter();
        },
      }
    );
    expect(asked).toEqual([{ source: 'authn-settings', realm: '/bravo' }]);
    const other: unknown[] = [];
    await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: (request) => {
        other.push(request);
        return memoryWriter();
      },
    });
    expect(other).toEqual([]);
  });

  it('takes the time of the revert from the clock and the identity from the connection', async () => {
    const { options } = setup(journalOf(cookieEntry()));
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => memoryWriter(),
      now: () => NOW,
    });
    expect(result.entry).toMatchObject({
      status: 'reverted',
      revertedTimestamp: NOW.toISOString(),
      revertedCredential: 'service-account-2',
      credential: 'service-account-1',
      timestamp: '2026-12-14T10:00:00.000Z',
    });
  });

  it('is told that it is unexpected, and stops, when something inside it fails after the request was sent', async () => {
    const { options } = setup(journalOf(cookieEntry('a'), cookieEntry('b')));
    const writer = memoryWriter();
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      now: () => {
        throw new Error(SECRET);
      },
    });
    expect(results[0]).toMatchObject({
      status: 'unexpected',
      reason: UNKNOWN_ERROR,
      differences: [],
    });
    // the entry is as the journal has it: pending, since what the request did is not known
    expect(results[0].entry?.status).toBe('pending');
    expect(results[1]).toMatchObject({
      status: 'skipped',
      reason: SKIPPED_REASON,
    });
    expect(JSON.stringify(results)).not.toContain(SECRET);
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when the environment cannot be asked', async () => {
    const { options } = setup(journalOf(cookieEntry()));
    const writer = memoryWriter();
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: async () => {
        throw new Error(SECRET);
      },
      writerFor: () => writer,
    });
    expect(result.status).toBe('refused');
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(writer.read).not.toHaveBeenCalled();
  });
});

describe('what the call carries from one entry to the next', () => {
  it('puts the entry back as it was in the working journal when the hook fails before its request', async () => {
    const { options } = setup(journalOf(cookieEntry('a'), cookieEntry('b')));
    const seen: string[][] = [];
    let calls = 0;
    options.saveJournal = (journal) => {
      seen.push(journal.entries.map((entry) => entry.status));
      if (++calls === 1) throw new Error(SECRET);
    };
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => memoryWriter(),
    });
    expect(results.map((result) => result.status)).toEqual([
      'refused',
      'reverted',
    ]);
    // the second call of the hook (the entry b, pending) shows the entry a as it was
    expect(seen[1]).toEqual(['applied', 'pending']);
  });

  it('stops at an object that cannot be read back: the entries after it are skipped and nothing more is written', async () => {
    const { options } = setup(journalOf(cookieEntry('a'), cookieEntry('b')));
    const writer = memoryWriter();
    const real = writer.read;
    let reads = 0;
    writer.read = jest.fn(async () => {
      if (++reads === 2) throw new Error(SECRET);
      return real();
    }) as never;
    const results = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(results.map((result) => result.status)).toEqual([
      'unreadable',
      'skipped',
    ]);
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(results)).not.toContain(SECRET);
  });
});

describe('what the writer is asked before it writes', () => {
  it('may say that the object is not to be sent, and then nothing is written and the entry is what it was', async () => {
    const { options, journals } = setup(journalOf(cookieEntry()));
    const writer = memoryWriter();
    writer.refuse.mockReturnValue('Not this object');
    const [result] = await revertSecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'Not this object',
    });
    expect(result.entry?.status).toBe('applied');
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('is called in this order: environment, read, refuse, the journal, write, read, the journal', async () => {
    const { options } = setup(journalOf(cookieEntry()));
    const events: string[] = [];
    const writer = memoryWriter();
    const wrapped: SecuritySourceWriter = {
      read: async () => {
        events.push('read');
        return writer.read();
      },
      refuse: (whole) => {
        events.push('refuse');
        return writer.refuse(whole);
      },
      write: async (whole) => {
        events.push('write');
        return writer.write(whole);
      },
    };
    options.saveJournal = (journal) => {
      events.push(`journal:${journal.entries.map((entry) => entry.status)}`);
    };
    await revertSecurityMitigations(options, {
      readEnvInfo: async () => {
        events.push('environment');
        return { immutable: false, locked: false };
      },
      writerFor: () => wrapped,
    });
    expect(events).toEqual([
      'environment',
      'read',
      'refuse',
      'journal:pending',
      'write',
      'read',
      'journal:reverted',
    ]);
  });
});
