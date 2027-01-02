/**
 * Run tests
 *
 *        npm run test:only Apply.unit
 *
 * The code that applies a mitigation, with the seams that only a test has: an
 * environment that answers as the test says, a writer in memory that logs what
 * it is asked, a clock and ids that the test fixes, and a catalogue that the
 * test changed. They reach what a loopback tenant cannot: a condition that no
 * bundled check has, a writer that is missing, a failure inside the code
 * itself, and the order of the calls. No tenant and no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { withPollutedPrototype } from '../../test/utils/SecurityLoopbackKit';
import {
  applySecurityMitigations,
  securityWriteSeams,
  SKIPPED_REASON,
  UNKNOWN_ERROR,
  type ApplySecurityMitigationsOptions,
  type SecurityWriteInternals,
} from './Apply';
import { BUILTIN_SECURITY_CATALOGUE, loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { runSecurityChecks } from './Evaluate';
import type { SecurityJournal } from './Journal';
import { securityMitigationEntriesOf } from './Levels';
import { resolveSecurityWritePlans } from './Mitigate';
import {
  planMitigation,
  scanSecurity,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityCheck,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecuritySourceName,
  SecurityWriteApproval,
} from './SecurityTypes';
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
const DEMO_KEY = 'authn.demo-key-alias';
const SECRET = 'placeholder-shared-secret-0007';
const NOW = new Date('2026-12-15T10:20:30.000Z');
const LOCKOUT_ROW: SecurityAllowedWrite = {
  check: LOCKOUT,
  path: 'accountlockout.loginFailureLockoutMode',
  from: false,
  to: true,
};

const stateOf = (identity = true) => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
    realm: 'alpha',
  });
  if (identity) {
    state.setUseBearerTokenForAmApis(true);
    state.setServiceAccountId('service-account-1');
  }
  return state;
};
const settings = () => ({
  _id: '',
  trees: { authenticationTreeCookieHttpOnly: false, other: 'kept' },
  security: {
    keyAlias: 'alias-one',
    sharedSecret: { $string: '&{am.authentication.shared.secret}' },
  },
  accountlockout: {
    loginFailureLockoutMode: false,
    loginFailureCount: 5,
    lockoutDuration: 0,
    storeInvalidAttemptsInDataStore: true,
    loginFailureDuration: 300,
  },
});

/** A writer in memory that keeps one object and logs every call. */
function memoryWriter(initial: Record<string, any> = settings()) {
  const log: string[] = [];
  const writer = {
    data: structuredClone(initial) as unknown,
    stored: [] as unknown[],
    read: jest.fn(async () => {
      log.push('read');
      return structuredClone(writer.data);
    }),
    refuse: jest.fn((_whole: unknown): string | undefined => undefined),
    write: jest.fn(async (whole: unknown) => {
      log.push('write');
      writer.stored.push(structuredClone(whole));
      writer.data = structuredClone(whole);
    }),
  };
  return { writer: writer as SecuritySourceWriter & typeof writer, log };
}

const scan = async (
  checks: string[],
  data: unknown
): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state: stateOf(),
      realm: 'alpha',
      versions,
      checks,
      readSource: (() =>
        structuredClone(data)) as ScanSecurityOptions['readSource'],
    })
  ).findings;

/** The catalogue, with one check changed by the test. */
function loadedWith(
  change: (check: SecurityCheck) => void = () => undefined,
  id = TREE_COOKIE
): SecurityLoadedCatalogue {
  const loaded = structuredClone(
    loadSecurityCatalogue({ policy, versions })
  ) as SecurityLoadedCatalogue;
  change(loaded.checks.find((check) => check.id === id) as SecurityCheck);
  return loaded;
}

type Setup = {
  findings: SecurityFinding[];
  approvals: SecurityWriteApproval[];
  journals: SecurityJournal[];
  options: ApplySecurityMitigationsOptions;
  call: (
    internals?: SecurityWriteInternals
  ) => ReturnType<typeof applySecurityMitigations>;
};

/** What a call needs, for the findings of the given checks on the object that a writer keeps. */
async function setup(
  checks: string[] = [TREE_COOKIE],
  over: {
    loaded?: SecurityLoadedCatalogue;
    data?: Record<string, any>;
    state?: ReturnType<typeof stateOf>;
  } = {}
): Promise<Setup> {
  const data = over.data ?? settings();
  const findings = await scan(checks, data);
  const plans = await planMitigation({
    state: stateOf(),
    findings,
    versions,
    readSource: (() =>
      structuredClone(data)) as ScanSecurityOptions['readSource'],
  });
  const journals: SecurityJournal[] = [];
  const approvals = plans.map((plan) => ({
    findingId: plan.findingId,
    writesDigest: plan.writesDigest as string,
  }));
  const options: ApplySecurityMitigationsOptions = {
    findings,
    loaded: over.loaded ?? loadedWith(),
    policy,
    deployment: 'cloud',
    realm: '/alpha',
    versions: {
      lib: NEWEST_VERSION,
      catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
    },
    approvals,
    journal: { schema: 1, entries: [] },
    saveJournal: (journal) => {
      journals.push(structuredClone(journal));
    },
    state: over.state ?? stateOf(),
  };
  return {
    findings,
    approvals,
    journals,
    options,
    call: (internals) => applySecurityMitigations(options, internals),
  };
}

const open = async () => ({ immutable: false, locked: false });

describe('the journal of the call', () => {
  it('is left as it was given, and handed back only through the hook', async () => {
    const { call, options, journals } = await setup();
    const given = structuredClone(options.journal);
    const { writer } = memoryWriter();
    await call({ readEnvInfo: open, writerFor: () => writer });
    expect(options.journal).toEqual(given);
    expect(journals.at(-1)!.entries).toHaveLength(1);
  });
});

describe('the conditions of a mitigation', () => {
  const withKind = (kind: string) =>
    loadedWith((check) => {
      check.mitigation[0].preconditions = [
        ...(check.mitigation[0].preconditions ?? []),
        { kind, message: 'A person looks at it.' } as never,
      ];
    });

  it.each(['references', 'traffic', 'anything-else'])(
    'refuse the write when one of them is %s, which the library cannot check, though the approval holds',
    async (kind) => {
      const { call } = await setup([TREE_COOKIE], { loaded: withKind(kind) });
      const { writer } = memoryWriter();
      const [result] = await call({
        readEnvInfo: open,
        writerFor: () => writer,
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toBe(
        'The mitigation has a condition that the library cannot check, so the change is made by a person'
      );
      expect(writer.write).not.toHaveBeenCalled();
    }
  );

  it('are not covered by an approval that was made before another confirmation was added', async () => {
    const { call } = await setup([TREE_COOKIE], {
      loaded: loadedWith((check) => {
        check.mitigation[0].preconditions = [
          ...(check.mitigation[0].preconditions ?? []),
          { kind: 'confirm', message: 'Another thing to confirm.' },
        ];
      }),
    });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    // another confirmation is another thing to show a person: the approval was for the digest without it
    expect(result.status).toBe('refused');
    expect(result.reason).toBe(
      'What would be written is not what was approved'
    );
    expect(writer.write).not.toHaveBeenCalled();
  });

  it('are no obstacle when they are the confirmations that the plan was approved with', async () => {
    const { call } = await setup();
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result.status).toBe('applied');
    expect(writer.write).toHaveBeenCalledTimes(1);
  });
});

describe('the level that is applied', () => {
  /** A check of two levels that make the same write (the loader would refuse that, and the seam does not ask). */
  const twoLevels = (conditionAt?: 1 | 2, hardStop = false) =>
    loadedWith((check) => {
      const [entry] = securityMitigationEntriesOf(check);
      const level = (n: 1 | 2) => ({
        ...structuredClone(entry),
        level: n,
        summary: `Level ${n} of the same write.`,
        ...(hardStop && n === 2 ? { hardStop: true } : {}),
        preconditions: [
          ...(entry.preconditions ?? []),
          ...(n === conditionAt
            ? [{ kind: 'references', message: 'A person looks at it.' }]
            : []),
        ],
      });
      check.mitigation = [level(1), level(2)] as never;
    });

  /** Apply at a level, with the approval that a plan of that level gets. */
  async function applyAt(
    loaded: SecurityLoadedCatalogue,
    level: number | 'hard-stop'
  ) {
    const data = settings();
    const { options } = await setup([TREE_COOKIE], { data, loaded });
    const [plan] = await resolveSecurityWritePlans({
      findings: options.findings,
      loaded,
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: () => structuredClone(data),
      level,
    });
    const { writer } = memoryWriter(data);
    const [result] = await applySecurityMitigations(
      {
        ...options,
        level,
        approvals: [
          {
            findingId: plan.findingId,
            writesDigest: (plan.writesDigest ?? 'no digest') as string,
          },
        ],
      },
      { readEnvInfo: open, writerFor: () => writer }
    );
    return { result, writer, plan };
  }

  it.each<[1 | 2, 1 | 2, string]>([
    [1, 2, 'applied'],
    [2, 1, 'applied'],
    [1, 1, 'refused'],
    [2, 2, 'refused'],
  ])(
    'checks the conditions of that level only: a condition that the library cannot check at level %s, applied at level %s, is %s',
    async (conditionAt, level, status) => {
      const { result, writer } = await applyAt(twoLevels(conditionAt), level);
      expect(result.status).toBe(status);
      expect(writer.write).toHaveBeenCalledTimes(status === 'applied' ? 1 : 0);
      if (status === 'refused')
        expect(result.reason).toBe(
          'The mitigation has a condition that the library cannot check, so the change is made by a person'
        );
    }
  );

  it('refuses the number of the hard stop with the fixed sentence and the levels of the finding, and writes nothing', async () => {
    const { result, writer } = await applyAt(twoLevels(undefined, true), 2);
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'refused',
      reason: 'This level is the hard stop: ask for it with the word hard-stop',
      levels: [
        { level: 1, strategy: 'assisted' },
        { level: 2, hardStop: true, strategy: 'assisted' },
      ],
    });
    expect(writer.write).not.toHaveBeenCalled();
  });

  it('applies the hard stop when its word is given, with the approval of the plan that has the sentence of the library', async () => {
    const { result, writer, plan } = await applyAt(
      twoLevels(undefined, true),
      'hard-stop'
    );
    expect(plan.report?.preconditions?.[0]?.message).toContain(
      'This is a hard stop.'
    );
    expect(result.status).toBe('applied');
    expect(writer.write).toHaveBeenCalledTimes(1);
  });
});

describe('the plan that a finding gets when it is read again', () => {
  it('maps a plan that is refused to a result that is refused, with a fixed text', async () => {
    const { call } = await setup([TREE_COOKIE], {
      loaded: loadedWith((check) => {
        check.mitigation[0].script = [];
      }),
    });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'refused',
      reason: 'The plan of the finding is refused',
    });
    expect(writer.write).not.toHaveBeenCalled();
  });

  it('maps a plan that is a manual task to a result that is manual', async () => {
    const data = { ...settings(), security: { keyAlias: 'test' } };
    const { call } = await setup([DEMO_KEY], { data });
    const { writer } = memoryWriter(data);
    const [result] = await call({
      readEnvInfo: open,
      writerFor: () => writer,
      allowed: [
        { check: DEMO_KEY, path: 'security.keyAlias', from: 'test', to: 'x' },
      ],
    });
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'manual',
      reason: 'The mitigation of this finding is a manual task',
    });
    expect(writer.write).not.toHaveBeenCalled();
  });

  it('refuses when what the plan was resolved from is not the object that the source answered', async () => {
    // a check that looks at each element of a list resolves from one element, which is not the object of the source
    const element = { _id: 'one', ...settings() };
    const loaded = loadedWith((check) => {
      check.evaluate = {
        type: 'each',
        where: { path: COOKIE_PATH, op: 'eq', value: false },
      } as never;
      check.subject = { type: 'authn-settings', id: '{element._id}' };
    });
    const check = loaded.checks.find(
      (item) => item.id === TREE_COOKIE
    ) as SecurityCheck;
    const found = await runSecurityChecks({
      checks: [check],
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: () => [structuredClone(element)],
    });
    expect(found.findings).toHaveLength(1);
    const [plan] = await resolveSecurityWritePlans({
      findings: found.findings,
      loaded,
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: () => [structuredClone(element)],
    });
    expect(plan.status).toBe('ready');
    const { options } = await setup();
    const { writer } = memoryWriter();
    writer.read = jest.fn(async () => [structuredClone(element)]) as never;
    const [result] = await applySecurityMitigations(
      {
        ...options,
        loaded,
        findings: found.findings,
        approvals: [
          {
            findingId: plan.findingId,
            writesDigest: plan.writesDigest as string,
          },
        ],
      },
      { readEnvInfo: open, writerFor: () => writer }
    );
    expect(result).toEqual({
      findingId: plan.findingId,
      status: 'refused',
      reason: 'The data of the plan is not the object that the source answered',
    });
    expect(writer.write).not.toHaveBeenCalled();
  });
});

describe('what comes from the library and not from the caller', () => {
  it('names a source that has no writer: refused, and nothing is read', async () => {
    const { call, journals } = await setup();
    const environment = jest.fn(open);
    const [result] = await call({
      readEnvInfo: environment,
      writerFor: () => undefined,
    });
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'refused',
      reason: 'The library has no writer for the source of this check',
    });
    expect(environment).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('asks the writer of the source of the check, in the realm of the call', async () => {
    const { call } = await setup();
    const { writer } = memoryWriter();
    const asked: unknown[] = [];
    await call({
      readEnvInfo: open,
      writerFor: (request) => {
        asked.push({ source: request.source, realm: request.realm });
        return writer;
      },
    });
    expect(asked).toEqual([{ source: 'authn-settings', realm: '/alpha' }]);
  });

  it('takes the time and the ids from the seams, and the version of the library and of the catalogue from the call', async () => {
    const { call, journals } = await setup();
    const { writer } = memoryWriter();
    const ids = ['run-id', 'entry-id'];
    const [result] = await call({
      readEnvInfo: open,
      writerFor: () => writer,
      now: () => NOW,
      newId: () => ids.shift() as string,
    });
    expect(result.status).toBe('applied');
    expect(result.entry).toMatchObject({
      id: 'entry-id',
      run: 'run-id',
      timestamp: NOW.toISOString(),
      versions: {
        lib: NEWEST_VERSION,
        catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
      },
    });
    expect(journals).toHaveLength(2);
  });

  it('refuses an entry whose id is taken by an entry that the journal holds already', async () => {
    const { call, options, journals } = await setup();
    const { writer } = memoryWriter();
    options.journal = {
      schema: 1,
      entries: [
        {
          id: 'taken',
          run: 'earlier',
          findingId: 'SEC-ATH-0000AAAA',
          realm: '/alpha',
          check: TREE_COOKIE,
          subject: { type: 'authn-settings', id: '/alpha' },
          status: 'reverted',
          timestamp: NOW.toISOString(),
          credential: 'someone',
          versions: { lib: '5.0.0-70', catalogue: '2026-12-01' },
          changes: [{ path: COOKIE_PATH, from: false, to: true }],
          reversible: true,
          revertedTimestamp: NOW.toISOString(),
          revertedCredential: 'someone',
        },
      ],
    };
    const [result] = await call({
      readEnvInfo: open,
      writerFor: () => writer,
      newId: () => 'taken',
    });
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'refused',
      reason: 'The id of the new journal entry is already taken',
    });
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('writes nothing when no identity of the credential can be named', async () => {
    const { call, journals } = await setup([TREE_COOKIE], {
      state: stateOf(false),
    });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result.status).toBe('refused');
    expect(result.reason).toBe(
      'There is no identity of the credential to record'
    );
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('names a user by the name that they signed in with when the connection is not a service account', async () => {
    const state = stateOf(false);
    state.setUsername('signed.in.user');
    const { call } = await setup([TREE_COOKIE], { state });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result.entry?.credential).toBe('signed.in.user');
    // and a service account is named by its id, not by a user name
    const sa = stateOf();
    sa.setUsername('signed.in.user');
    const second = await setup([TREE_COOKIE], { state: sa });
    const [other] = await second.call({
      readEnvInfo: open,
      writerFor: () => memoryWriter().writer,
    });
    expect(other.entry?.credential).toBe('service-account-1');
  });
});

describe('the identity of the credential', () => {
  /** What an entry names as its credential, for a connection with these members. */
  const credentialFor = async (
    members: {
      bearer: boolean;
      serviceAccount?: string;
      username?: string;
    },
    check = TREE_COOKIE
  ) => {
    const state = stateOf(false);
    state.setUseBearerTokenForAmApis(members.bearer);
    if (members.serviceAccount !== undefined)
      state.setServiceAccountId(members.serviceAccount);
    if (members.username !== undefined) state.setUsername(members.username);
    const { call } = await setup([check], { state });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    return result;
  };

  it('is the service account when the connection is a service account, even when a user name is also set', async () => {
    const result = await credentialFor({
      bearer: true,
      serviceAccount: 'sa-1',
      username: 'someone',
    });
    expect(result.entry?.credential).toBe('sa-1');
  });

  it('is the user name when the connection is not a service account, even when a service account id is also set', async () => {
    const result = await credentialFor({
      bearer: false,
      serviceAccount: 'sa-1',
      username: 'someone',
    });
    expect(result.entry?.credential).toBe('someone');
  });

  it('is nothing, and nothing is written, when a service account is used and only a user name is set', async () => {
    const result = await credentialFor({ bearer: true, username: 'someone' });
    expect(result.status).toBe('refused');
    expect(result.reason).toBe(
      'There is no identity of the credential to record'
    );
  });

  it('is nothing, and nothing is written, when a user is used and only a service account id is set', async () => {
    const result = await credentialFor({
      bearer: false,
      serviceAccount: 'sa-1',
    });
    expect(result.status).toBe('refused');
  });
});

describe('the seams of a call, read as members that the object has itself', () => {
  const mine = {
    allowed: [LOCKOUT_ROW],
    readEnvInfo: open,
    writerFor: () => undefined,
    referencesFor: () => async () => [],
    now: () => NOW,
    newId: () => 'mine',
  } as SecurityWriteInternals;

  it('are the real ones when none is given', () => {
    for (const given of [undefined, {}, Object.create(null)]) {
      const seams = securityWriteSeams(given);
      expect(seams.allowed).toBeUndefined();
      expect(seams.readEnvInfo).not.toBe(open);
      expect(typeof seams.readEnvInfo).toBe('function');
      expect(typeof seams.writerFor).toBe('function');
      expect(typeof seams.referencesFor).toBe('function');
      expect(seams.referencesFor).not.toBe(mine.referencesFor);
      expect(seams.now()).toBeInstanceOf(Date);
      expect(Date.now() - seams.now().getTime()).toBeLessThan(60_000);
      expect(seams.newId()).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('are the ones that the object has', () => {
    expect(securityWriteSeams(mine)).toEqual({
      allowed: mine.allowed,
      readEnvInfo: mine.readEnvInfo,
      writerFor: mine.writerFor,
      referencesFor: mine.referencesFor,
      now: mine.now,
      newId: mine.newId,
    });
  });

  it('are never the ones of the prototype, whether an object is given or not', async () => {
    await withPollutedPrototype({ ...mine }, async () => {
      for (const given of [undefined, {}]) {
        const seams = securityWriteSeams(given as never);
        expect(seams.allowed).toBeUndefined();
        expect(seams.readEnvInfo).not.toBe(mine.readEnvInfo);
        expect(seams.writerFor).not.toBe(mine.writerFor);
        expect(seams.referencesFor).not.toBe(mine.referencesFor);
        expect(seams.now()).not.toEqual(NOW);
        expect(seams.newId()).not.toBe('mine');
      }
      // an own member still counts, next to the polluted ones
      const own = securityWriteSeams({ newId: () => 'own' });
      expect(own.newId()).toBe('own');
      expect(own.now()).not.toEqual(NOW);
    });
  });

  it('are not taken from the prototype by a call that is given none', async () => {
    const { call, journals } = await setup();
    const { writer } = memoryWriter();
    const calls: string[] = [];
    const [result] = await withPollutedPrototype(
      {
        readEnvInfo: async () => {
          calls.push('readEnvInfo');
          return { immutable: false, locked: false };
        },
        writerFor: () => {
          calls.push('writerFor');
          return writer;
        },
      },
      () => call()
    );
    // the real environment of an instance that is not connected cannot be read: nothing is written
    expect(result.status).toBe('refused');
    expect(calls).toEqual([]);
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });
});

describe('the environment, asked of the seam', () => {
  it('is asked before the finding is read, once for each finding and call, and the answer is not kept', async () => {
    const { call } = await setup();
    const environment = jest.fn(open);
    const first = memoryWriter();
    await call({ readEnvInfo: environment, writerFor: () => first.writer });
    // the object was read after the environment was asked
    expect(environment).toHaveBeenCalledTimes(1);
    const second = memoryWriter();
    await call({ readEnvInfo: environment, writerFor: () => second.writer });
    expect(environment).toHaveBeenCalledTimes(2);
  });

  it('is a refusal when it throws, with a fixed text and no read', async () => {
    const { call } = await setup();
    const { writer } = memoryWriter();
    const [result] = await call({
      readEnvInfo: async () => {
        throw new Error(SECRET);
      },
      writerFor: () => writer,
    });
    expect(result.status).toBe('refused');
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(writer.read).not.toHaveBeenCalled();
    expect(writer.write).not.toHaveBeenCalled();
  });
});

describe('what the call carries from one finding to the next', () => {
  const allowed = [...ALLOWED_SECURITY_WRITES, LOCKOUT_ROW];

  it('takes the entry of a finding out of the working journal when the hook fails before its request, so that the next finding does not carry it', async () => {
    const data = settings();
    const { options } = await setup([TREE_COOKIE, LOCKOUT], { data });
    const { writer } = memoryWriter(data);
    const seen: string[][] = [];
    let calls = 0;
    options.saveJournal = (journal) => {
      seen.push(journal.entries.map((entry) => entry.findingId));
      if (++calls === 1) throw new Error(SECRET);
    };
    const results = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed,
    });
    expect(results.map((result) => result.status)).toEqual([
      'refused',
      'applied',
    ]);
    expect(seen).toEqual([
      [options.findings[0].id],
      [options.findings[1].id],
      [options.findings[1].id],
    ]);
  });

  it('takes the credential and the realm of the call, never a member of the finding that the caller could have changed', async () => {
    const { options } = await setup();
    options.findings = options.findings.map((finding) => ({
      ...finding,
      realm: '/bravo',
    }));
    const { writer } = memoryWriter();
    const asked: string[] = [];
    const [result] = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: (request) => {
        asked.push(request.realm);
        return writer;
      },
    });
    expect(asked).toEqual(['/alpha']);
    expect(result.status).toBe('applied');
    expect(result.entry?.realm).toBe('/alpha');
  });

  it('refuses an identity of the credential that is an empty text', async () => {
    const state = stateOf();
    state.setServiceAccountId('');
    const { call, journals } = await setup([TREE_COOKIE], { state });
    const { writer } = memoryWriter();
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result.status).toBe('refused');
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });
});

describe('what goes wrong inside the code itself', () => {
  it('is said as unexpected, stops the run, and is never a reason to write', async () => {
    const data = settings();
    const { options } = await setup([TREE_COOKIE, LOCKOUT], { data });
    const { writer } = memoryWriter(data);
    const results = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed: [...ALLOWED_SECURITY_WRITES, LOCKOUT_ROW],
      now: () => {
        throw new Error(SECRET);
      },
    });
    expect(results[0]).toEqual({
      findingId: options.findings[0].id,
      status: 'unexpected',
      reason: UNKNOWN_ERROR,
      differences: [],
    });
    expect(results[1]).toEqual({
      findingId: options.findings[1].id,
      status: 'skipped',
      reason: SKIPPED_REASON,
    });
    expect(JSON.stringify(results)).not.toContain(SECRET);
    expect(writer.write).not.toHaveBeenCalled();
  });

  it('leaves the entry that was made as it is, and skips the findings after it', async () => {
    const data = settings();
    const { options, journals } = await setup([TREE_COOKIE, LOCKOUT], { data });
    const { writer } = memoryWriter(data);
    // the second read, the read-back, fails in a way that is not the reading of the source
    let reads = 0;
    writer.read = jest.fn(async () => {
      reads++;
      if (reads === 2) throw new Error(SECRET);
      return structuredClone(writer.data);
    }) as never;
    const results = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed: [...ALLOWED_SECURITY_WRITES, LOCKOUT_ROW],
    });
    expect(results.map((result) => result.status)).toEqual([
      'unreadable',
      'skipped',
    ]);
    expect(results[1].reason).toBe(SKIPPED_REASON);
    expect(results[0].entry?.status).toBe('pending');
    expect(journals).toHaveLength(1);
    expect(JSON.stringify(results)).not.toContain(SECRET);
  });

  it('says that the finding is still there when the object is as sent and the check still finds it', async () => {
    // the platform takes the change, and what the check looks at is something else afterwards
    const loaded = loadedWith();
    const { options } = await setup([TREE_COOKIE], { loaded });
    const { writer } = memoryWriter();
    const check = loaded.checks.find(
      (item) => item.id === TREE_COOKIE
    ) as SecurityCheck;
    const write = writer.write;
    writer.write = jest.fn(async (whole: unknown) => {
      await write(whole);
      // from now on the check looks for a flag that is on
      (check.evaluate as { value: unknown }).value = true;
    }) as never;
    const [result] = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(result).toMatchObject({
      status: 'unexpected',
      reason: 'The finding is still there after the write',
      differences: [],
    });
    expect(result.entry?.status).toBe('unexpected');
  });

  it.each([
    [
      'does not apply any more',
      (check: SecurityCheck) => {
        check.applies = { deployments: ['classic'] };
      },
    ],
    [
      'cannot be evaluated',
      (check: SecurityCheck) => {
        (check as { evaluate: unknown }).evaluate = null;
      },
    ],
  ])(
    'says that the finding could not be checked when the check %s on the read-back',
    async (_what, change) => {
      const loaded = loadedWith();
      const { options } = await setup([TREE_COOKIE], { loaded });
      const { writer } = memoryWriter();
      const check = loaded.checks.find(
        (item) => item.id === TREE_COOKIE
      ) as SecurityCheck;
      const write = writer.write;
      writer.write = jest.fn(async (whole: unknown) => {
        await write(whole);
        change(check);
      }) as never;
      const [result] = await applySecurityMitigations(options, {
        readEnvInfo: open,
        writerFor: () => writer,
      });
      expect(result.status).toBe('unexpected');
      expect(result.reason).toBe(
        'The finding could not be checked on the read-back'
      );
      expect(result.differences).toEqual([]);
    }
  );
});

describe('what goes wrong after the request', () => {
  it('is said as unexpected, with the entry left pending, when the object that was read back cannot be compared', async () => {
    const data = settings();
    const { options } = await setup([TREE_COOKIE, LOCKOUT], { data });
    const { writer } = memoryWriter(data);
    const real = writer.read;
    let reads = 0;
    writer.read = jest.fn(async () => {
      if (++reads === 2)
        return {
          get trees(): unknown {
            throw new Error(SECRET);
          },
        };
      return real();
    }) as never;
    const results = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
      allowed: [...ALLOWED_SECURITY_WRITES, LOCKOUT_ROW],
    });
    expect(results[0]).toMatchObject({
      status: 'unexpected',
      reason: UNKNOWN_ERROR,
      differences: [],
    });
    expect(results[0].entry?.status).toBe('pending');
    expect(results[1]).toMatchObject({ status: 'skipped' });
    expect(JSON.stringify(results)).not.toContain(SECRET);
  });

  it('says that the finding could not be checked when the check throws on the read-back', async () => {
    const { options } = await setup();
    const { writer } = memoryWriter();
    let broken = false;
    const { policy: real } = options;
    // the option is read again when the check is run on the read-back, and then it fails
    Object.defineProperty(options, 'policy', {
      enumerable: true,
      configurable: true,
      get() {
        if (broken) throw new Error(SECRET);
        return real;
      },
    });
    const write = writer.write;
    writer.write = jest.fn(async (whole: unknown) => {
      await write(whole);
      broken = true;
    }) as never;
    const [result] = await applySecurityMitigations(options, {
      readEnvInfo: open,
      writerFor: () => writer,
    });
    expect(result.status).toBe('unexpected');
    expect(result.reason).toBe(
      'The finding could not be checked on the read-back'
    );
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });
});

describe('the list of writes, as the call is given it', () => {
  const row = (over: Partial<SecurityAllowedWrite>): SecurityAllowedWrite => ({
    ...ALLOWED_SECURITY_WRITES[0],
    ...over,
  });
  it.each([
    ['another path', row({ path: 'trees.other' })],
    ['another value that the property has now', row({ from: true })],
    ['another value that the property is given', row({ to: 'yes' })],
    ['another check', row({ check: LOCKOUT })],
  ])(
    'refuses a write that is not the row, given %s, and sends nothing',
    async (_what, other) => {
      const { call, journals } = await setup();
      const { writer } = memoryWriter();
      const [result] = await call({
        readEnvInfo: open,
        writerFor: () => writer,
        allowed: [other],
      });
      expect(result.status).toBe('refused');
      expect(writer.write).not.toHaveBeenCalled();
      expect(journals).toHaveLength(0);
    }
  );

  it('writes the rows that are given, and for the check of those rows', async () => {
    const data = settings();
    const { call } = await setup([LOCKOUT], { data });
    const { writer } = memoryWriter(data);
    const [result] = await call({
      readEnvInfo: open,
      writerFor: () => writer,
      // level 1 of this check writes four properties, whatever the data: every
      // row it needs, given directly instead of the full ALLOWED_SECURITY_WRITES.
      // (storage is already `true` on this fixture, so its conditional set makes
      // no write this time, but the row is still needed: a row proves a path that
      // the level's script can write, not one that this run's plan does write.)
      allowed: [
        {
          check: LOCKOUT,
          path: 'accountlockout.loginFailureLockoutMode',
          from: false,
          to: true,
        },
        {
          check: LOCKOUT,
          path: 'accountlockout.loginFailureCount',
          from: 5,
          to: 10,
        },
        {
          check: LOCKOUT,
          path: 'accountlockout.storeInvalidAttemptsInDataStore',
          from: false,
          to: true,
        },
        {
          check: LOCKOUT,
          path: 'accountlockout.loginFailureDuration',
          from: 300,
          to: 1440,
        },
      ],
    });
    expect(result.status).toBe('applied');
    expect(writer.stored).toHaveLength(1);
    expect(
      (writer.stored[0] as any).accountlockout.loginFailureLockoutMode
    ).toBe(true);
    expect(
      (writer.stored[0] as any).trees.authenticationTreeCookieHttpOnly
    ).toBe(false);
  });
});

describe('what the writer is asked before it writes', () => {
  it('may say that the object is not to be sent, and then no entry is made and nothing is written', async () => {
    const { call, journals } = await setup();
    const { writer } = memoryWriter();
    writer.refuse.mockReturnValue('Not this object');
    const [result] = await call({ readEnvInfo: open, writerFor: () => writer });
    expect(result).toEqual({
      findingId: expect.any(String),
      status: 'refused',
      reason: 'Not this object',
    });
    expect(writer.write).not.toHaveBeenCalled();
    expect(journals).toHaveLength(0);
  });

  it('is asked about the object that would be sent, which holds the change', async () => {
    const { call } = await setup();
    const { writer } = memoryWriter();
    await call({ readEnvInfo: open, writerFor: () => writer });
    expect(
      (writer.refuse.mock.calls[0][0] as any).trees
        .authenticationTreeCookieHttpOnly
    ).toBe(true);
    expect(writer.refuse.mock.calls[0][0]).toEqual(writer.stored[0]);
  });

  it('is called in this order: environment, read, refuse, the journal, write, read', async () => {
    const { call, options } = await setup();
    const events: string[] = [];
    const { writer } = memoryWriter();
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
    await call({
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
      'journal:applied',
    ]);
  });
});
