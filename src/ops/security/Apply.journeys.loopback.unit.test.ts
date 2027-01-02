/**
 * Run tests
 *
 *        npm run test:only Apply.journeys.loopback.unit
 *
 * The journey writer, from a finding to the journal and back, against a tenant
 * in the process that holds journeys and logs every request. The library's own
 * list of writes names no journey check yet, so every write here is made with a
 * list that a test gives, which only the seam of the tests can do, and the tests
 * of the real list show that nothing is requested for a journey. No recording,
 * no real tenant.
 */
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { snapshot } from '../../test/utils/SecurityJourneyKit';
import {
  incidentRealm,
  journeyTenant,
  TREES,
  type JourneyTenant,
  type Tree,
} from '../../test/utils/SecurityJourneyTenantKit';
import type { SecurityWriteInternals } from './Apply';
import type { SecurityJournal, SecurityJournalEntry } from './Journal';
import {
  SECURITY_REFERENCES_DEFAULT_JOURNEY,
  SECURITY_REFERENCES_DIRECT_HOLDER,
} from './References';
import {
  applyMitigation,
  planMitigation,
  revertMitigation,
  scanSecurity,
} from './SecurityOps';
import type {
  SecurityFinding,
  SecurityWriteApproval,
  SecurityWritePlan,
} from './SecurityTypes';
import { ALLOWED_SECURITY_WRITES, type SecurityAllowedWrite } from './Writers';

const CHECK = 'journey.session-not-gated';
const versions = { lib: NEWEST_VERSION };
const NOT_APPROVED = 'What would be written is not what was approved';
const NOT_LISTED =
  'The check is not on the list of checks that the library may write';
const NOT_A_FLAG =
  'A flag of the journey is neither true nor false, so the journey is not changed';
const NOT_LOCATED =
  'The object that the finding is about cannot be addressed, so it is changed by a person';
const NOT_LOCATED_ENTRY =
  'The object that the entry is about cannot be told apart, or is not there, so it is changed back by a person';
const NOT_READ = 'The object could not be read, so nothing was written';
const PROOF =
  'The object to write is not the object that was read with exactly the planned change';
const NO_LEVEL = 'This check has no mitigation at this level';
const NOT_SHOWN_LEVEL = 'This level has not been shown to work yet';
const NOT_THE_FINDING =
  'The finding id of the entry is not the id of a finding of the object that it names, so it is left as it is';

const writeRows = (check: string): SecurityAllowedWrite[] => [
  { check, path: 'innerTreeOnly', from: false, to: true },
  { check, path: 'noSession', from: false, to: true },
  { check, path: 'enabled', from: true, to: false },
];
/** The rows that the switch of the levels would add; the list of the library has none of them. */
const ROWS = [
  'journey.session-not-gated',
  'journey.gate-outcome-reaches-success',
  'journey.session-not-gated-no-subject',
].flatMap(writeRows);
const listed: SecurityWriteInternals = { allowed: ROWS };

/** The rows of the library for the journey checks: level 1, level 2 and the hard stop, each shown on a Cloud tenant only. */
const SHOWN = [
  'journey.session-not-gated',
  'journey.gate-outcome-reaches-success',
  'journey.session-not-gated-no-subject',
].flatMap((check) => [
  { check, path: 'innerTreeOnly', from: false, to: true },
  { check, path: 'noSession', from: false, to: true },
  { check, path: 'enabled', from: true, to: false },
]);

/** What a level writes: the level that a call asks for, the property, and the value before and after. */
const LEVELS: [number | 'hard-stop', string, boolean, boolean][] = [
  [1, 'innerTreeOnly', false, true],
  [2, 'noSession', false, true],
  ['hard-stop', 'enabled', true, false],
];

let made: JourneyTenant;
beforeEach(() => {
  made = journeyTenant();
});

const scanned = async (check = CHECK): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state: made.state,
      realm: 'alpha',
      versions,
      checks: [check],
    })
  ).findings;

/** A finding, its plan at a level and the approval of that plan. */
async function prepared(
  level?: number | 'hard-stop',
  check = CHECK
): Promise<{
  finding: SecurityFinding;
  plan: SecurityWritePlan;
  approval: SecurityWriteApproval;
}> {
  const [finding] = await scanned(check);
  const [plan] = await planMitigation({
    state: made.state,
    findings: [finding],
    versions,
    level,
  });
  return {
    finding,
    plan,
    approval: { findingId: finding.id, writesDigest: plan.writesDigest },
  };
}

/** The requests that the tenant saw after a mark, without the reads that are the same whatever is done. */
const after = (mark: number): string[] => made.tenant.seen().slice(mark);
const treeLines = (lines: string[], name = 'alpha-login'): string[] =>
  lines.filter(
    (line) =>
      line.includes('/environment/info') || line.includes(`${TREES}/${name}`)
  );

async function applied(
  setup: Awaited<ReturnType<typeof prepared>>,
  level?: number | 'hard-stop',
  internals: SecurityWriteInternals = listed,
  saveJournal?: (journal: SecurityJournal) => void
) {
  const saved: { journal: SecurityJournal; puts: number }[] = [];
  const mark = made.tenant.seen().length;
  const results = await applyMitigation(
    {
      state: made.state,
      findings: [setup.finding],
      approvals: [setup.approval],
      versions,
      level,
      saveJournal:
        saveJournal ??
        ((journal) => {
          saved.push({ journal, puts: made.puts().length });
        }),
    },
    internals
  );
  return { result: results[0], results, saved, seen: after(mark) };
}

const stored = (name = 'alpha-login'): Tree => made.trees.get(name)!;

describe('the list of the library', () => {
  it('names level 1, level 2 and the hard stop of the three journey checks, for a Cloud tenant only', () => {
    expect(ALLOWED_SECURITY_WRITES).toEqual([
      {
        check: 'authn.tree-cookie-not-httponly',
        path: 'trees.authenticationTreeCookieHttpOnly',
        from: false,
        to: true,
      },
      ...SHOWN,
      {
        check: 'authn.lockout-disabled',
        path: 'accountlockout.loginFailureLockoutMode',
        from: false,
        to: true,
      },
      {
        check: 'authn.lockout-disabled',
        path: 'accountlockout.loginFailureCount',
        from: 5,
        to: 10,
      },
      {
        check: 'authn.lockout-disabled',
        path: 'accountlockout.storeInvalidAttemptsInDataStore',
        from: false,
        to: true,
      },
      {
        check: 'authn.lockout-disabled',
        path: 'accountlockout.loginFailureDuration',
        from: 300,
        to: 1440,
      },
      {
        check: 'oauth2.pkce-not-enforced',
        path: 'advancedOAuth2Config.codeVerifierEnforced',
        from: 'false',
        to: 'true',
      },
      ...[
        ...['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'],
        ...['ES256', 'ES384', 'ES512', 'EdDSA', 'EDDSA'],
      ].map((from) => ({
        check: 'oauth2.access-token-signing-quantum-vulnerable',
        path: 'advancedOAuth2Config.tokenSigningAlgorithm',
        from,
        to: 'HS256',
      })),
    ]);
  });

  it.each(LEVELS)(
    'writes level %s of a journey finding',
    async (level, path, _from, to) => {
      const setup = await prepared(level);
      const { result } = await applied(setup, level, {});
      expect(result.status).toBe('applied');
      expect(stored()[path]).toBe(to);
    }
  );

  it('refuses a level whose property has no row, with no request at all', async () => {
    const setup = await prepared(2);
    expect(setup.plan.status).toBe('ready');
    const { result, seen, saved } = await applied(setup, 2, {
      allowed: ROWS.filter((row) => row.path !== 'noSession'),
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: NOT_SHOWN_LEVEL,
    });
    expect(seen).toEqual([]);
    expect(saved).toEqual([]);
    expect(made.puts()).toEqual([]);
  });

  it.each<[number, string]>([
    [3, 'This level is the hard stop: ask for it with the word hard-stop'],
    [4, 'This check has no mitigation at this level'],
  ])(
    'answers level %s as it did: the hard stop by its number, and a level that is not there',
    async (level, reason) => {
      const setup = await prepared(1);
      const { result } = await applied(setup, level, {});
      expect(result).toMatchObject({ status: 'refused', reason });
      expect(made.puts()).toEqual([]);
    }
  );

  it('writes level 1 back by a revert', async () => {
    const setup = await prepared(1);
    const done = await applied(setup, 1, {});
    const journal = done.saved[1].journal;
    const [result] = await revertMitigation({
      state: made.state,
      journal,
      run: journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    expect(result.status).toBe('reverted');
    expect(stored().innerTreeOnly).toBe(false);
  });
});

describe('the hard stop', () => {
  async function disabled() {
    const setup = await prepared('hard-stop');
    const done = await applied(setup, 'hard-stop', {});
    expect(done.result.status).toBe('applied');
    expect(stored().enabled).toBe(false);
    return done.saved[1].journal;
  }
  const revert = async (journal: SecurityJournal) => {
    const [result] = await revertMitigation({
      state: made.state,
      journal,
      run: journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    return result;
  };

  it('is journaled as a change that can be written back', async () => {
    const [entry] = (await disabled()).entries;
    expect(entry.reversible).toBe(true);
    expect(entry.changes).toEqual([{ path: 'enabled', from: true, to: false }]);
  });

  it('is undone by a revert like any other change, with the list of the library: the journey is on again', async () => {
    const result = await revert(await disabled());
    expect(result.status).toBe('reverted');
    expect(stored().enabled).toBe(true);
    expect(made.puts()).toHaveLength(2);
  });

  it('is not undone when the journey is on again already: nothing is written', async () => {
    const journal = await disabled();
    stored().enabled = true;
    const result = await revert(journal);
    expect(result.status).toBe('changed');
    expect(made.puts()).toHaveLength(1);
  });

  it('turns a journey on that a person turned off again after the library did: a journal cannot show who turned it off', async () => {
    const journal = await disabled();
    stored().enabled = true;
    stored().enabled = false;
    const result = await revert(journal);
    expect(result.status).toBe('reverted');
    expect(stored().enabled).toBe(true);
  });

  it('does not turn another journey on for an entry that was pointed at it: its finding id is not the id of that journey', async () => {
    const journal = await disabled();
    stored('checkout').enabled = false;
    const result = await revert({
      schema: 1,
      entries: [
        {
          ...journal.entries[0],
          subject: { type: 'journey', id: 'checkout' },
        },
      ],
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: NOT_THE_FINDING,
    });
    expect(stored('checkout').enabled).toBe(false);
    expect(made.puts()).toHaveLength(1);
  });
});

describe('an entry that was pointed at another journey', () => {
  async function innerOnly() {
    const setup = await prepared(1);
    const done = await applied(setup, 1, {});
    return done.saved[1].journal;
  }
  const pointedAt = (
    journal: SecurityJournal,
    id: string,
    over: Partial<SecurityJournalEntry> = {}
  ): SecurityJournal => ({
    schema: 1,
    entries: [
      { ...journal.entries[0], subject: { type: 'journey', id }, ...over },
    ],
  });
  const revert = async (journal: SecurityJournal) => {
    const [result] = await revertMitigation({
      state: made.state,
      journal,
      run: journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    return result;
  };

  it('does not open an inner journey of a person: the finding id of the entry is not the id of that journey', async () => {
    const journal = await innerOnly();
    stored('checkout').innerTreeOnly = true;
    const result = await revert(pointedAt(journal, 'checkout'));
    expect(result).toMatchObject({
      status: 'refused',
      reason: NOT_THE_FINDING,
    });
    expect(stored('checkout').innerTreeOnly).toBe(true);
    expect(made.puts()).toHaveLength(1);
  });

  it('is refused when its finding id is the id of no journey', async () => {
    const journal = await innerOnly();
    const result = await revert(
      pointedAt(journal, 'alpha-login', { findingId: 'SEC-JRN-00000000' })
    );
    expect(result).toMatchObject({
      status: 'refused',
      reason: NOT_THE_FINDING,
    });
  });

  it('is written back when it still names the journey of its finding', async () => {
    const journal = await innerOnly();
    const result = await revert(pointedAt(journal, 'alpha-login'));
    expect(result.status).toBe('reverted');
  });
});

describe.each(LEVELS)(
  'level %s of an entry journey',
  (level, path, from, to) => {
    it('is written by one request that holds the stored tree with exactly one flag changed, after the journal, and read back', async () => {
      const setup = await prepared(level);
      const before = structuredClone(stored());
      const { result, seen, saved } = await applied(setup, level);
      expect(result).toMatchObject({ status: 'applied' });
      expect(result.reason).toBeUndefined();
      // the environment, then the plan from a fresh read, then the object, the write and the read-back
      expect(seen[0]).toBe('GET /environment/info');
      expect(treeLines(seen)).toEqual([
        'GET /environment/info',
        `GET ${TREES}/alpha-login`,
        `PUT ${TREES}/alpha-login`,
        `GET ${TREES}/alpha-login`,
      ]);
      const [put] = made.puts();
      expect(made.puts()).toHaveLength(1);
      const expected: Tree = { ...structuredClone(before), [path]: to };
      delete expected._rev;
      expect(put.body).toEqual(expected);
      expect(
        Object.keys(put.body as Tree).filter(
          (key) => (put.body as Tree)[key] !== before[key] && key !== 'nodes'
        )
      ).toEqual([path]);
      // nothing else of the tree moved
      expect((put.body as Tree).nodes).toEqual(before.nodes);
      // the journal was saved before the request and after it
      expect(saved.map((call) => call.puts)).toEqual([0, 1]);
      expect(saved[0].journal.entries[0].status).toBe('pending');
      const entry = saved[1].journal.entries[0];
      expect(entry.status).toBe('applied');
      expect(entry.subject).toEqual({ type: 'journey', id: 'alpha-login' });
      expect(entry.changes).toEqual([{ path, from, to }]);
      expect(Object.keys(entry).sort()).toEqual(
        [
          'changes',
          'check',
          'credential',
          'findingId',
          'id',
          'realm',
          'reversible',
          'run',
          'status',
          'subject',
          'timestamp',
          'versions',
        ].sort()
      );
    });

    it('is gone when it is applied a second time, and nothing is written', async () => {
      const setup = await prepared(level);
      await applied(setup, level);
      const { result, seen } = await applied(setup, level);
      expect(result.status).toBe('gone');
      expect(made.puts()).toHaveLength(1);
      expect(seen.filter((line) => line.startsWith('PUT '))).toEqual([]);
    });
  }
);

describe.each(LEVELS)(
  'level %s of an entry journey, written back',
  (level, path, from) => {
    it('is written back by a revert, only while the flag is still the one that was written', async () => {
      const setup = await prepared(level);
      const done = await applied(setup, level);
      const journal = done.saved[1].journal;
      const revert = () =>
        revertMitigation(
          {
            state: made.state,
            journal,
            run: journal.entries[0].run,
            realm: 'alpha',
            saveJournal: () => undefined,
          },
          listed
        );
      const mark = made.tenant.seen().length;
      const [result] = await revert();
      expect(result.status).toBe('reverted');
      expect(stored()[path]).toBe(from);
      expect(treeLines(after(mark))).toEqual([
        'GET /environment/info',
        `GET ${TREES}/alpha-login`,
        `PUT ${TREES}/alpha-login`,
        `GET ${TREES}/alpha-login`,
      ]);
      // the finding is back, so what was contained is not contained any more
      expect((await scanned()).map((finding) => finding.check)).toEqual([
        CHECK,
      ]);
    });

    it('is not written back when someone changed the flag since', async () => {
      const setup = await prepared(level);
      const done = await applied(setup, level);
      const journal = done.saved[1].journal;
      stored()[path] = from;
      const [result] = await revertMitigation(
        {
          state: made.state,
          journal,
          run: journal.entries[0].run,
          realm: 'alpha',
          saveJournal: () => undefined,
        },
        listed
      );
      expect(result.status).toBe('changed');
      expect(made.puts()).toHaveLength(1);
    });
  }
);

describe('the level that is asked for', () => {
  it('is level 1 when none is given: a journey with a caller is made an inner journey only', async () => {
    const setup = await prepared();
    expect(setup.plan.level).toBe(1);
    expect(setup.plan.levels).toEqual([
      { level: 1, strategy: 'assisted' },
      { level: 2, strategy: 'assisted' },
      { level: 3, hardStop: true, strategy: 'assisted' },
    ]);
    const { result } = await applied(setup);
    expect(result.status).toBe('applied');
    expect(stored().innerTreeOnly).toBe(true);
    expect(stored().enabled).toBe(true);
    expect(stored().noSession).toBe(false);
  });

  it('refuses level 1 of a journey that nothing calls, which has no level 1, and writes nothing', async () => {
    made = journeyTenant(incidentRealm({ caller: false }));
    const [finding] = await scanned();
    expect(finding.mitigation.map((plan) => plan.level)).toEqual([2, 3]);
    const [plan] = await planMitigation({
      state: made.state,
      findings: [finding],
      versions,
    });
    expect(plan).toMatchObject({ status: 'refused', reason: NO_LEVEL });
    const [result] = await applyMitigation(
      {
        state: made.state,
        findings: [finding],
        approvals: [{ findingId: finding.id, writesDigest: 'x' }],
        versions,
        saveJournal: () => undefined,
      },
      listed
    );
    expect(result).toMatchObject({ status: 'refused', reason: NO_LEVEL });
    expect(made.puts()).toEqual([]);
  });

  it('offers level 1 for a journey that names no subject and that nothing calls', async () => {
    const realm = incidentRealm({ caller: false });
    realm.journeys[0].nodes['n-user'] = {
      nodeType: 'SetStateNode',
      displayName: 'Set State',
      connections: realm.journeys[0].nodes['n-user'].connections,
    };
    made = journeyTenant(realm);
    const check = 'journey.session-not-gated-no-subject';
    const setup = await prepared(1, check);
    expect(setup.plan.status).toBe('ready');
    const { result } = await applied(setup, 1);
    expect(result.status).toBe('applied');
    expect(stored().innerTreeOnly).toBe(true);
  });

  it('cannot be applied with the approval of another level', async () => {
    const two = await prepared(2);
    const { result } = await applied(two, 'hard-stop');
    expect(result).toMatchObject({ status: 'refused', reason: NOT_APPROVED });
    expect(made.puts()).toEqual([]);
  });
});

describe('what names the journey', () => {
  const clientNaming = (id: string) => ({
    'GET /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client?_queryFilter=true':
      {
        data: {
          result: [
            {
              _id: id,
              advancedOAuth2ClientConfig: { treeName: 'alpha-login' },
            },
          ],
        },
      },
  });

  it('voids the approval when a holder appears after the person looked, and nothing that the finding shows changed', async () => {
    const setup = await prepared(2);
    made.tenant.route(clientNaming('client-1'));
    const { result } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'refused', reason: NOT_APPROVED });
    expect(made.puts()).toEqual([]);
  });

  it('voids the approval when a holder goes away after the person looked', async () => {
    made.tenant.route(clientNaming('client-1'));
    const setup = await prepared(2);
    made.tenant.route({
      'GET /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client?_queryFilter=true':
        { data: { result: [] } },
    });
    const { result } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'refused', reason: NOT_APPROVED });
    expect(made.puts()).toEqual([]);
  });

  it('answers changed, not the approval, when a new caller changes what the finding shows', async () => {
    const setup = await prepared(2);
    const inner = structuredClone(stored('checkout'));
    made.trees.set('reset', { ...inner, _id: 'reset' });
    const { result } = await applied(setup, 2);
    expect(result.status).toBe('changed');
    expect(made.puts()).toEqual([]);
  });

  it('refuses the write when the journey became the default journey of the realm after the plan', async () => {
    const setup = await prepared(2);
    made.authentication = { core: { orgConfig: 'alpha-login' } };
    const { result, saved } = await applied(setup, 2);
    expect(result).toMatchObject({
      status: 'refused',
      reason: SECURITY_REFERENCES_DEFAULT_JOURNEY,
    });
    expect(saved).toEqual([]);
    expect(made.puts()).toEqual([]);
  });

  it('refuses level 1 when a client needs the journey', async () => {
    const setup = await prepared(1);
    made.tenant.route(clientNaming('client-1'));
    const { result } = await applied(setup, 1);
    expect(result).toMatchObject({
      status: 'refused',
      reason: SECURITY_REFERENCES_DIRECT_HOLDER,
    });
    expect(made.puts()).toEqual([]);
  });
});

describe('the object that is written', () => {
  it.each([
    ['the text "false"', 'false'],
    ['the number 0', 0],
    ['null', null],
    ['an object', {}],
  ])(
    'is refused when a flag of it is %s: nothing is journaled or written',
    async (_what, value) => {
      const setup = await prepared(2);
      stored().noSession = value as never;
      const { result, saved } = await applied(setup, 2);
      expect(['refused', 'changed']).toContain(result.status);
      expect(saved).toEqual([]);
      expect(made.puts()).toEqual([]);
    }
  );

  it('is refused when a flag that the write does not change is not true or false', async () => {
    const setup = await prepared(2);
    stored().enabled = 'true' as never;
    const { result, saved } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'refused', reason: NOT_A_FLAG });
    expect(saved).toEqual([]);
    expect(made.puts()).toEqual([]);
  });

  it('is refused when the flag was set by someone else since the list of the journeys was read', async () => {
    const setup = await prepared(2);
    made.treeReads.set('alpha-login', {
      data: { ...stored(), noSession: true },
    });
    const { result, saved } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'refused', reason: PROOF });
    expect(saved).toEqual([]);
    expect(made.puts()).toEqual([]);
  });

  it('keeps the change that someone made to another property since the list was read', async () => {
    const setup = await prepared(2);
    made.treeReads.set('alpha-login', {
      data: { ...stored(), description: 'changed by a person' },
    });
    made.stored = (body) => {
      made.treeReads.delete('alpha-login');
      return body;
    };
    const { result } = await applied(setup, 2);
    expect(result.status).toBe('applied');
    expect(made.puts()[0].body).toMatchObject({
      description: 'changed by a person',
      noSession: true,
    });
  });

  it.each([
    [
      'another journey',
      { data: { _id: 'other', entryNodeId: 'n-user', nodes: {} } },
    ],
    ['a failure', { status: 500 }],
    ['a list', { data: [] }],
  ])(
    'is unreadable when its read answers %s: nothing is journaled or written',
    async (_what, answer) => {
      const setup = await prepared(2);
      made.treeReads.set('alpha-login', answer);
      const { result, saved } = await applied(setup, 2);
      expect(result).toMatchObject({ status: 'unreadable', reason: NOT_READ });
      expect(saved).toEqual([]);
      expect(made.puts()).toEqual([]);
    }
  );

  it('is not written when the journal cannot be saved', async () => {
    const setup = await prepared(2);
    const { result } = await applied(setup, 2, listed, () => {
      throw new Error('the disk is full');
    });
    expect(result.status).toBe('refused');
    expect(made.puts()).toEqual([]);
  });

  it('is unexpected, and put back by no one, when the platform stores something else than the change', async () => {
    const setup = await prepared(2);
    made.stored = (body) => ({ ...body, mustRun: true });
    const { result } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'unexpected' });
    expect(result.differences).toEqual(['mustRun']);
    expect(made.puts()).toHaveLength(1);
  });

  it('is failed when the platform refuses the write and nothing changed', async () => {
    const setup = await prepared(2);
    made.writeStatus = 403;
    const { result, saved } = await applied(setup, 2);
    expect(result).toMatchObject({ status: 'failed' });
    expect(saved[1].journal.entries[0].status).toBe('failed');
  });
});

describe('a journey that a request cannot name', () => {
  it.each(['a?b', 'x#y', '../x', '%2e', 'a;b', 'a/b', ' alpha', 'a\u0000b'])(
    'is refused at apply and nothing is read or written by its name: %p',
    async (name) => {
      made = journeyTenant(incidentRealm({ name }));
      const [finding] = await scanned();
      const [plan] = await planMitigation({
        state: made.state,
        findings: [finding],
        versions,
        level: 2,
      });
      expect(plan.status).toBe('ready');
      const mark = made.tenant.seen().length;
      const [result] = await applyMitigation(
        {
          state: made.state,
          findings: [finding],
          approvals: [
            { findingId: finding.id, writesDigest: plan.writesDigest },
          ],
          versions,
          level: 2,
          saveJournal: () => undefined,
        },
        listed
      );
      expect(result).toMatchObject({ status: 'refused', reason: NOT_LOCATED });
      expect(made.puts()).toEqual([]);
      expect(after(mark).filter((line) => line.includes(`${TREES}/`))).toEqual(
        []
      );
    }
  );

  it('takes a journey with a name of Object.prototype as the name it is', async () => {
    made = journeyTenant(incidentRealm({ name: '__proto__' }));
    const setup = await prepared(2);
    const { result } = await applied(setup, 2);
    expect(result.status).toBe('applied');
    expect(made.puts()[0].path).toBe(`${TREES}/__proto__`);
  });

  it('writes a journey with a blank inside its name by that name', async () => {
    made = journeyTenant(incidentRealm({ name: 'My Login' }));
    const setup = await prepared(2);
    const { result } = await applied(setup, 2);
    expect(result.status).toBe('applied');
    expect(made.puts()[0].path).toBe(`${TREES}/My Login`);
  });
});

describe('a revert', () => {
  async function journalOf(): Promise<SecurityJournal> {
    const setup = await prepared(2);
    const done = await applied(setup, 2);
    return done.saved[1].journal;
  }
  const revertOf = async (journal: SecurityJournal) => {
    const mark = made.tenant.seen().length;
    const [result] = await revertMitigation(
      {
        state: made.state,
        journal,
        run: journal.entries[0].run,
        realm: 'alpha',
        saveJournal: () => undefined,
      },
      listed
    );
    return { result, seen: after(mark) };
  };
  const withSubject = (
    journal: SecurityJournal,
    subject: SecurityJournalEntry['subject']
  ): SecurityJournal => ({
    schema: 1,
    entries: [{ ...journal.entries[0], subject }],
  });

  it.each<[string, SecurityJournalEntry['subject']]>([
    ['a journey that is not there', { type: 'journey', id: 'gone' }],
    ['another type of subject', { type: 'authn-settings', id: 'alpha-login' }],
  ])(
    'is refused when the entry names %s: nothing is written',
    async (_what, subject) => {
      const journal = withSubject(await journalOf(), subject);
      const { result } = await revertOf(journal);
      expect(result).toMatchObject({
        status: 'refused',
        reason: NOT_LOCATED_ENTRY,
      });
      expect(made.puts()).toHaveLength(1);
    }
  );

  it('is refused when two journeys read as the subject of the entry, although each could be written by its name', async () => {
    const journal = await journalOf();
    for (const name of ['reset password=abc123', 'reset password=xyz789'])
      made.trees.set(name, { ...structuredClone(stored()), _id: name });
    const { result, seen } = await revertOf(
      withSubject(journal, { type: 'journey', id: 'reset password=***' })
    );
    expect(result).toMatchObject({
      status: 'refused',
      reason: NOT_LOCATED_ENTRY,
    });
    expect(made.puts()).toHaveLength(1);
    expect(seen.filter((line) => line.includes('reset'))).toEqual([]);
  });

  it('is unreadable when the list of the journeys cannot be read', async () => {
    const journal = await journalOf();
    made.tenant.route({ [`GET ${TREES}?_queryFilter=true`]: { status: 500 } });
    const { result } = await revertOf(journal);
    expect(result).toMatchObject({ status: 'unreadable', reason: NOT_READ });
    expect(made.puts()).toHaveLength(1);
  });

  it('is refused when a flag of the stored tree is not true or false', async () => {
    const journal = await journalOf();
    stored().innerTreeOnly = 'no' as never;
    const { result } = await revertOf(journal);
    expect(result).toMatchObject({ status: 'refused', reason: NOT_A_FLAG });
    expect(made.puts()).toHaveLength(1);
  });

  it('reads nothing of what names the journey: it writes back a value that a person saw', async () => {
    const journal = await journalOf();
    const { result, seen } = await revertOf(journal);
    expect(result.status).toBe('reverted');
    expect(seen.filter((line) => line.includes('/policies'))).toEqual([]);
  });

  it('is refused the second time', async () => {
    const setup = await prepared(2);
    const done = await applied(setup, 2);
    const journal = done.saved[1].journal;
    const saved: SecurityJournal[] = [];
    const run = journal.entries[0].run;
    await revertMitigation(
      {
        state: made.state,
        journal,
        run,
        realm: 'alpha',
        saveJournal: (next) => {
          saved.push(next);
        },
      },
      listed
    );
    const again = saved[saved.length - 1];
    const writes = made.puts().length;
    const [result] = await revertMitigation(
      {
        state: made.state,
        journal: again,
        run,
        realm: 'alpha',
        saveJournal: () => undefined,
      },
      listed
    );
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'The change was reverted already',
    });
    expect(made.puts()).toHaveLength(writes);
  });
});

describe('a call with two findings', () => {
  /** A realm with two journeys that each only ask who the requester is. */
  function twoLogins() {
    const first = incidentRealm({ caller: false });
    const second = incidentRealm({ caller: false, name: 'beta-login' });
    second.journeys[0].nodes = {
      'n-other': second.journeys[0].nodes['n-user'],
    };
    second.journeys[0].entryNodeId = 'n-other';
    second.nodes[0]._id = 'n-other';
    return snapshot(
      [...first.journeys, ...second.journeys],
      [...first.nodes, ...second.nodes]
    );
  }

  async function both() {
    made = journeyTenant(twoLogins());
    const findings = await scanned();
    expect(findings.map((finding) => finding.subject.id).sort()).toEqual([
      'alpha-login',
      'beta-login',
    ]);
    const plans = await planMitigation({
      state: made.state,
      findings,
      versions,
      level: 2,
    });
    return {
      findings,
      approvals: findings.map((finding, index) => ({
        findingId: finding.id,
        writesDigest: plans[index].writesDigest,
      })),
    };
  }

  const applyBoth = (setup: Awaited<ReturnType<typeof both>>) =>
    applyMitigation(
      {
        state: made.state,
        findings: setup.findings,
        approvals: setup.approvals,
        versions,
        level: 2,
        saveJournal: () => undefined,
      },
      listed
    );

  it('writes each journey of its own, after its own fresh read', async () => {
    const results = await applyBoth(await both());
    expect(results.map((result) => result.status)).toEqual([
      'applied',
      'applied',
    ]);
    expect(
      made
        .puts()
        .map((put) => put.path)
        .sort()
    ).toEqual([`${TREES}/alpha-login`, `${TREES}/beta-login`]);
  });

  it('stops at the first read-back that is not as expected: the second is skipped and not touched', async () => {
    const setup = await both();
    made.stored = (body) => ({ ...body, mustRun: true });
    const results = await applyBoth(setup);
    expect(results.map((result) => result.status)).toEqual([
      'unexpected',
      'skipped',
    ]);
    expect(made.puts()).toHaveLength(1);
  });
});

describe('a journey whose name a report cuts or masks', () => {
  it('is written by its own name, never by the text of the subject', async () => {
    const name = 'reset password=abc123';
    made = journeyTenant(incidentRealm({ name }));
    const setup = await prepared(2);
    expect(setup.finding.subject.id).not.toContain('abc123');
    const { result } = await applied(setup, 2);
    expect(result.status).toBe('applied');
    expect(made.puts()[0].path).toBe(`${TREES}/${name}`);
    expect(result.entry!.subject.id).toBe(setup.finding.subject.id);
  });

  it('is found again by a revert when exactly one journey reads as the subject', async () => {
    const name = 'reset password=abc123';
    made = journeyTenant(incidentRealm({ name }));
    const setup = await prepared(2);
    const done = await applied(setup, 2);
    const journal = done.saved[1].journal;
    const [result] = await revertMitigation(
      {
        state: made.state,
        journal,
        run: journal.entries[0].run,
        realm: 'alpha',
        saveJournal: () => undefined,
      },
      listed
    );
    expect(result.status).toBe('reverted');
    expect(stored(name).noSession).toBe(false);
  });
});
