/**
 * Run tests
 *
 *        npm run test:only Apply.loopback.unit
 *
 * Applying the mitigation of a finding, through the facade, against a loopback
 * tenant that keeps the authentication settings of its realms and logs every
 * request. What a write must do (one request with exactly one property
 * changed, after the journal, read back) and what must cause no write at all
 * (every refusal) are read from that log. No recording, no real tenant.
 */
import {
  CALLER_SECRET,
  hostileCalls,
  textsOfFailure,
  type HostileSlot,
} from '../../test/utils/HostileOptions';
import {
  authenticationSettings,
  COOKIE_PATH,
  journalProbe,
  KIT_VERSIONS,
  LOCKOUT,
  LOCKOUT_PATH,
  OPEN_ENVIRONMENT,
  prepareFinding,
  sinceMark,
  startSecurityLoopback,
  TREE_COOKIE,
  withPollutedPrototype,
  type LoopbackInfo,
  type SecurityLoopback,
} from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import { securityAnswerRefuses } from './Apply';
import { SECURITY_CAPABILITIES } from './Catalogue';
import { checkSecurityEnvInfo } from './Environment';
import {
  SECURITY_JOURNAL_MAX_ENTRIES,
  type SecurityJournal,
  type SecurityJournalEntry,
} from './Journal';
import { applyMitigation } from './SecurityOps';
import type { SecurityCatalogueDocument, SecurityCheck } from './SecurityTypes';
import { ALLOWED_SECURITY_WRITES, type SecurityAllowedWrite } from './Writers';

const CLEAR = 'placeholder-shared-secret-0005';
const CHANGED = 'placeholder-changed-value-0006';
let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
});
afterEach(async () => tenant.close());

/** The authentication settings of the realm alpha as the tenant holds them now, as a copy. */
const heldNow = (): Record<string, any> => structuredClone(tenant.held.alpha);
/** What the settings are after the one planned change. */
const withCookie = (settings: Record<string, any>, to = true) => {
  const copy = structuredClone(settings);
  copy.trees.authenticationTreeCookieHttpOnly = to;
  return copy;
};
const putsOf = () =>
  tenant.requests.filter((request) => request.method === 'PUT');
/** The settings as a write sends them: without their revision. */
const sent = ({ _rev, ...settings }: Record<string, any>) => settings;
/** The revision that the tenant gives the object when it stores it. */
const NEXT_REVISION = '1+';

/** Everything that a call of apply needs, for the realm alpha. */
async function ready(check = TREE_COOKIE, extra: Record<string, unknown> = {}) {
  const frodo = tenant.frodo();
  const prepared = await prepareFinding(frodo, check, extra);
  const probe = journalProbe(tenant);
  const mark = tenant.requests.length;
  const apply = (over: Record<string, unknown> = {}) =>
    frodo.security.mitigate.apply([prepared.finding], {
      versions: KIT_VERSIONS,
      approvals: [prepared.approval],
      saveJournal: probe.saveJournal,
      ...extra,
      ...over,
    } as never);
  return { frodo, ...prepared, probe, mark, apply };
}

describe('an approved finding of the tree cookie flag', () => {
  it('is written with one request that holds the object that was read with exactly one property changed', async () => {
    const before = heldNow();
    const { apply, mark, finding } = await ready();
    const [result] = await apply();
    expect(result).toMatchObject({ findingId: finding.id, status: 'applied' });
    expect(result.reason).toBeUndefined();
    expect(putsOf()).toHaveLength(1);
    // every member goes back as it was read, the revision excepted, which the platform refuses: the secret reference, the other sections, the identity of the object
    expect(before._rev).toBe('1');
    expect(putsOf()[0].body).toEqual({
      ...sent(before),
      trees: { ...before.trees, authenticationTreeCookieHttpOnly: true },
    });
    expect((putsOf()[0].body as any).security.sharedSecret).toEqual({
      $string: '&{am.authentication.shared.secret}',
    });
    expect(tenant.held.alpha).toEqual({
      ...withCookie(before),
      _rev: NEXT_REVISION,
    });
    // the request goes to the settings of the realm, never the global ones
    expect(putsOf()[0].path).toBe(
      '/am/json/realms/root/realms/alpha/realm-config/authentication'
    );
    expect(sinceMark(tenant, mark)).toEqual(['info', 'get', 'put', 'get']);
  });

  it('is journaled before the request, as pending, and after it, as applied', async () => {
    const { apply, probe, finding } = await ready();
    const [result] = await apply();
    expect(probe.calls).toHaveLength(2);
    const [first, second] = probe.calls;
    // the hook had returned before anything was written
    expect(first.puts).toBe(0);
    expect(first.journal.entries.map((entry) => entry.status)).toEqual([
      'pending',
    ]);
    expect(second.puts).toBe(1);
    expect(second.journal.entries.map((entry) => entry.status)).toEqual([
      'applied',
    ]);
    const entry = second.journal.entries[0];
    expect(entry).toMatchObject({
      findingId: finding.id,
      realm: '/alpha',
      check: TREE_COOKIE,
      subject: { type: 'authn-settings', id: '/alpha' },
      credential: 'service-account-1',
      changes: [{ path: COOKIE_PATH, from: false, to: true }],
      reversible: true,
    });
    expect(entry.versions.lib).toBe(KIT_VERSIONS.lib);
    expect(first.journal.entries[0].id).toBe(entry.id);
    expect(first.journal.entries[0].run).toBe(entry.run);
    expect(result.entry).toEqual(entry);
  });

  it('puts no object and no secret in the journal', async () => {
    const { apply, probe } = await ready();
    await apply();
    for (const call of probe.calls) {
      const text = JSON.stringify(call.journal);
      expect(text).not.toContain('am.authentication.shared.secret');
      expect(text).not.toContain('alias-one');
      expect(text).not.toContain('defaultAuthenticationChain');
    }
  });

  it('waits for the hook before the request, whatever the hook takes', async () => {
    const { apply } = await ready();
    const seen: number[] = [];
    await apply({
      saveJournal: async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        seen.push(putsOf().length);
      },
    });
    // when the first call of the hook was over there was no request; when the second was, one
    expect(seen).toEqual([0, 1]);
  });

  it('gives the hook a copy, so that what the hook does to it changes nothing of the call', async () => {
    const { apply } = await ready();
    const seen: number[] = [];
    const [result] = await apply({
      saveJournal: (journal: SecurityJournal) => {
        seen.push(journal.entries.length);
        journal.entries.length = 0;
      },
    });
    expect(result.status).toBe('applied');
    // the second call still got the entry that the first one had emptied
    expect(seen).toEqual([1, 1]);
  });

  it('keeps the entries that the journal already holds, in front of its own, and does not change the journal it was given', async () => {
    const { apply, probe } = await ready();
    const earlier: SecurityJournal = {
      schema: 1,
      entries: [
        {
          id: 'earlier-1',
          run: 'run-0',
          findingId: 'SEC-ATH-0000AAAA',
          realm: '/alpha',
          check: TREE_COOKIE,
          subject: { type: 'authn-settings', id: '/alpha' },
          status: 'reverted',
          timestamp: '2026-12-01T10:00:00.000Z',
          credential: 'someone',
          versions: { lib: '5.0.0-70', catalogue: '2026-12-01' },
          changes: [{ path: COOKIE_PATH, from: false, to: true }],
          reversible: true,
          revertedTimestamp: '2026-12-02T10:00:00.000Z',
          revertedCredential: 'someone',
        },
      ],
    };
    const given = structuredClone(earlier);
    await apply({ journal: given });
    expect(given).toEqual(earlier);
    for (const call of probe.calls) {
      expect(call.journal.entries[0]).toEqual(earlier.entries[0]);
      expect(call.journal.entries).toHaveLength(2);
    }
  });

  it('is written for the realm of the finding, and the realm of the state is left alone', async () => {
    tenant.held.bravo = authenticationSettings(false);
    const frodo = tenant.frodo({ realm: 'bravo' });
    const prepared = await prepareFinding(frodo, TREE_COOKIE);
    expect(prepared.finding.realm).toBe('/alpha');
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      versions: KIT_VERSIONS,
      approvals: [prepared.approval],
      saveJournal: () => undefined,
    });
    expect(result.status).toBe('applied');
    expect(putsOf().map((request) => request.path)).toEqual([
      '/am/json/realms/root/realms/alpha/realm-config/authentication',
    ]);
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(true);
    expect(tenant.held.bravo.trees.authenticationTreeCookieHttpOnly).toBe(
      false
    );
    expect(frodo.state.getRealm()).toBe('bravo');
  });

  it('is written from what the finding says and nothing else: the writes, the subject and the mitigation that a caller built are not read', async () => {
    const { frodo, finding, approval } = await ready();
    const forged = {
      id: finding.id,
      check: finding.check,
      realm: finding.realm,
      fingerprint: finding.fingerprint,
      subject: { type: 'authn-settings', id: '/bravo' },
      mitigation: {
        strategy: 'assisted',
        script: [
          { op: 'set', path: 'accountlockout.loginFailureCount', to: 0 },
        ],
      },
      // writes that differ from the plan, and that a request would show
      writes: [{ op: 'set', path: 'accountlockout.loginFailureCount', to: 99 }],
    };
    const before = heldNow();
    const [result] = await frodo.security.mitigate.apply([forged as never], {
      versions: KIT_VERSIONS,
      approvals: [approval],
      saveJournal: () => undefined,
    });
    expect(result.status).toBe('applied');
    expect(putsOf()).toHaveLength(1);
    expect(putsOf()[0].body).toEqual(sent(withCookie(before)));
  });

  it('overwrites a change that someone else makes between the read and the request, and does not see it', async () => {
    // the window that the documentation names: no revision precondition is sent
    const { apply } = await ready();
    tenant.beforeWrite = () => {
      tenant.held.alpha.accountlockout.loginFailureCount = 9;
    };
    const [result] = await apply();
    expect(result.status).toBe('applied');
    expect(tenant.held.alpha.accountlockout.loginFailureCount).toBe(5);
  });

  it('is applied when the platform changes the revision of the object by itself, and not when it changes one that is deeper', async () => {
    tenant.held.alpha._rev = 'rev-1';
    const first = await ready();
    tenant.writes.push({
      stored: (body) => ({ ...body, _rev: 'rev-2' }),
    });
    const [result] = await first.apply();
    expect(result.status).toBe('applied');
    expect(tenant.held.alpha._rev).toBe('rev-2');

    await tenant.close();
    tenant = await startSecurityLoopback();
    const second = await ready();
    tenant.writes.push({
      stored: (body) => ({
        ...body,
        trees: { ...(body.trees as object), _rev: 'rev-2' },
      }),
    });
    const [other] = await second.apply();
    expect(other.status).toBe('unexpected');
    expect(other.differences).toEqual(['trees._rev']);
  });
});

describe('what the read-back compares', () => {
  it.each<[string, (body: Record<string, unknown>) => object, string[]]>([
    [
      'the identity of the object',
      (body) => ({ ...body, _id: 'other' }),
      ['_id'],
    ],
    [
      'the type of the object',
      (body) => ({ ...body, _type: { _id: 'EMPTY', name: 'Other' } }),
      ['_type.name', '_type.collection'],
    ],
    [
      'a member that the platform adds',
      (body) => ({ ...body, added: 1 }),
      ['added'],
    ],
    [
      'a member of a section',
      (body) => ({
        ...body,
        accountlockout: { loginFailureLockoutMode: false },
      }),
      [
        'accountlockout.loginFailureCount',
        'accountlockout.lockoutDuration',
        'accountlockout.storeInvalidAttemptsInDataStore',
        'accountlockout.loginFailureDuration',
      ],
    ],
  ])(
    'is not applied when the platform changes %s, and only the top-level revision is left out',
    async (_what, stored, differences) => {
      const { apply } = await ready();
      tenant.writes.push({ stored: stored as never });
      const [result] = await apply();
      expect(result.status).toBe('unexpected');
      expect([...(result.differences ?? [])].sort()).toEqual(
        [...differences].sort()
      );
    }
  );
});

describe('the realm of the findings and the realm of the connection', () => {
  it('writes to the realm of the findings, whatever realm the connection was made for', async () => {
    await tenant.close();
    tenant = await startSecurityLoopback({
      settings: {
        alpha: authenticationSettings(false),
        bravo: authenticationSettings(false),
      },
    });
    // the connection is set to the realm alpha: the findings are of the realm bravo
    const frodo = tenant.frodo({ realm: 'alpha' });
    const report = await frodo.security.scan({
      realm: 'bravo',
      versions: KIT_VERSIONS,
      checks: [TREE_COOKIE],
    });
    const [finding] = report.findings;
    expect(finding.realm).toBe('/bravo');
    const [plan] = await frodo.security.mitigate.plan([finding], {
      versions: KIT_VERSIONS,
    });
    const alpha = structuredClone(tenant.held.alpha);
    const [result] = await frodo.security.mitigate.apply([finding], {
      versions: KIT_VERSIONS,
      approvals: [{ findingId: finding.id, writesDigest: plan.writesDigest }],
      saveJournal: () => undefined,
    });
    expect(result.status).toBe('applied');
    expect(result.entry?.realm).toBe('/bravo');
    expect(putsOf()).toHaveLength(1);
    expect(putsOf()[0].path).toBe(
      '/am/json/realms/root/realms/bravo/realm-config/authentication'
    );
    expect(tenant.held.bravo.trees.authenticationTreeCookieHttpOnly).toBe(true);
    expect(tenant.held.alpha).toEqual(alpha);
    expect(frodo.state.getRealm()).toBe('alpha');
  });
});

describe('what is refused with no request that writes', () => {
  /** What the tenant saw, and what the hook was given, after a call that is refused. */
  const refused = async (
    prepare: () => Promise<Awaited<ReturnType<typeof ready>>>,
    over: Record<string, unknown> = {}
  ) => {
    const setup = await prepare();
    const [result] = await setup.apply(over);
    return { ...setup, result, seen: sinceMark(tenant, setup.mark) };
  };

  describe('by the environment', () => {
    const open = OPEN_ENVIRONMENT;
    it.each<[string, LoopbackInfo]>([
      ['immutable', { answer: { ...open, immutable: true } }],
      ['locked', { answer: { ...open, locked: true } }],
      ['immutable missing', { answer: { locked: false, region: 'eu' } }],
      ['locked missing', { answer: { immutable: false, region: 'eu' } }],
      ['immutable a text', { answer: { ...open, immutable: 'false' } }],
      ['locked a number', { answer: { ...open, locked: 0 } }],
      ['immutable null', { answer: { ...open, immutable: null } }],
      ['a list', { answer: [] }],
      ['null', { answer: null }],
      ['a page that is not JSON', { text: '<html>login</html>' }],
      ['a refusal of the account (401)', { status: 401 }],
      ['a refusal of the account (403)', { status: 403 }],
      ['a failure (500)', { status: 500 }],
    ])('when the environment says %s', async (_what, info) => {
      const setup = await ready();
      tenant.info = info;
      const [result] = await setup.apply();
      expect(result.status).toBe('refused');
      const expected = checkSecurityEnvInfo(
        'answer' in info ? info.answer : undefined
      );
      expect(expected.writable).toBe(false);
      expect(result.reason).toBe((expected as { reason: string }).reason);
      // the environment was asked, and nothing else
      expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
      expect(setup.probe.calls).toHaveLength(0);
      expect(result.entry).toBeUndefined();
    });

    it('asks the environment again for every call: an environment that was open and is now locked is refused', async () => {
      const setup = await ready();
      const [again] = [await setup.apply(), tenant.requests.length];
      expect(again[0].status).toBe('applied');
      tenant.held.alpha.trees.authenticationTreeCookieHttpOnly = false;
      tenant.info = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
      const [result] = await setup.apply();
      expect(result.status).toBe('refused');
      expect(putsOf()).toHaveLength(1);
    });

    it.each(['forgeops', 'classic'] as const)(
      'when the deployment is %s: nothing is requested at all',
      async (deployment) => {
        const { finding, approval } = await ready();
        const mark = tenant.requests.length;
        const other = tenant.frodo({ deployment: deployment as never });
        const probe = journalProbe(tenant);
        const [result] = await other.security.mitigate.apply([finding], {
          versions: KIT_VERSIONS,
          approvals: [approval],
          saveJournal: probe.saveJournal,
        });
        expect(result.status).toBe('refused');
        expect(result.reason).toBe(
          'The change has not been shown to work on this type of deployment'
        );
        expect(sinceMark(tenant, mark)).toEqual([]);
        expect(probe.calls).toHaveLength(0);
      }
    );
  });

  describe('by the approval', () => {
    it.each([
      ['no approval at all', () => []],
      [
        'an approval of another finding',
        (a: any) => [{ ...a, findingId: 'SEC-ATH-0000FFFF' }],
      ],
      [
        'a digest that is not the digest of the plan',
        (a: any) => [
          {
            ...a,
            writesDigest: `${a.writesDigest[0] === 'a' ? 'b' : 'a'}${a.writesDigest.slice(1)}`,
          },
        ],
      ],
      [
        'an approval without a digest',
        (a: any) => [{ findingId: a.findingId }],
      ],
      ['an approval that is not an object', () => ['yes']],
      ['two approvals of the finding', (a: any) => [a, a]],
    ])('given %s', async (_what, approvals) => {
      const setup = await ready();
      const [result] = await setup.apply({
        approvals: approvals(setup.approval),
      });
      expect(result.status).toBe('refused');
      expect(putsOf()).toHaveLength(0);
      expect(setup.probe.calls).toHaveLength(0);
      expect(result.entry).toBeUndefined();
    });

    it('given the digest of the plan of another finding', async () => {
      const setup = await ready();
      const other = await prepareFinding(setup.frodo, LOCKOUT);
      const [result] = await setup.apply({
        approvals: [
          {
            findingId: setup.finding.id,
            writesDigest: other.approval.writesDigest,
          },
        ],
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toBe(
        'What would be written is not what was approved'
      );
      expect(putsOf()).toHaveLength(0);
    });

    it('asks for no request when there is no approval, and for no write when the digest is wrong', async () => {
      const none = await ready();
      await none.apply({ approvals: [] });
      expect(sinceMark(tenant, none.mark)).toEqual([]);
      const wrong = await ready();
      await wrong.apply({
        approvals: [
          { findingId: wrong.finding.id, writesDigest: 'a'.repeat(64) },
        ],
      });
      expect(sinceMark(tenant, wrong.mark)).toEqual(['info', 'get']);
    });

    it('given the finding as it was before it changed', async () => {
      const setup = await ready();
      const [result] = await setup.frodo.security.mitigate.apply(
        [{ ...setup.finding, fingerprint: 'ffffffffffff' }],
        {
          versions: KIT_VERSIONS,
          approvals: [setup.approval],
          saveJournal: setup.probe.saveJournal,
        }
      );
      expect(result.status).toBe('changed');
      expect(result.reason).toBe(
        'What the finding shows is not what it showed before'
      );
      expect(putsOf()).toHaveLength(0);
      expect(setup.probe.calls).toHaveLength(0);
    });
  });

  describe('by what the finding is now', () => {
    it('given a finding that is not there any more', async () => {
      const setup = await ready();
      tenant.held.alpha.trees.authenticationTreeCookieHttpOnly = true;
      const [result] = await setup.apply();
      expect(result.status).toBe('gone');
      expect(result.reason).toBe('The finding is not there any more');
      expect(putsOf()).toHaveLength(0);
    });

    it('given a source that cannot be read', async () => {
      const setup = await ready();
      tenant.readFailure = { status: 500 };
      const [result] = await setup.apply();
      expect(result.status).toBe('unreadable');
      expect(result.reason).toBe('The source of the finding could not be read');
      expect(putsOf()).toHaveLength(0);
      expect(setup.probe.calls).toHaveLength(0);
    });

    it('given a finding that names another check than the one its id belongs to', async () => {
      const setup = await ready();
      const lockout = await prepareFinding(setup.frodo, LOCKOUT);
      const [result] = await setup.frodo.security.mitigate.apply(
        [{ ...lockout.finding, check: TREE_COOKIE }],
        {
          versions: KIT_VERSIONS,
          approvals: [setup.approval],
          saveJournal: setup.probe.saveJournal,
        }
      );
      expect(result.status).not.toBe('applied');
      expect(putsOf()).toHaveLength(0);
    });
  });

  describe('by the list of writes', () => {
    it('given a check that is not on it, even though it is a check of the library and has an approval', async () => {
      const setup = await ready(LOCKOUT);
      expect(setup.plan.status).toBe('ready');
      const [result] = await applyMitigation(
        {
          findings: [setup.finding],
          approvals: [setup.approval],
          versions: KIT_VERSIONS,
          saveJournal: setup.probe.saveJournal,
          state: setup.frodo.state,
        } as never,
        {
          allowed: ALLOWED_SECURITY_WRITES.filter(
            (row) => row.check !== LOCKOUT
          ),
        }
      );
      expect(result.status).toBe('refused');
      expect(result.reason).toBe(
        'The check is not on the list of checks that the library may write'
      );
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(setup.probe.calls).toHaveLength(0);
    });

    it('given a check of a customer layer that reads the same source and writes the same path', async () => {
      const layers = [customCookieLayer()];
      const setup = await ready('xx.cookie', {
        layers,
      });
      expect(setup.plan.status).toBe('ready');
      const [result] = await setup.apply();
      expect(result.status).toBe('refused');
      expect(result.reason).toBe(
        'A check of a customer layer is never written by the library'
      );
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(putsOf()).toHaveLength(0);
    });

    it('given a check that is not loaded (the layer is left out of the call)', async () => {
      const layers = [customCookieLayer()];
      const setup = await ready('xx.cookie', {
        layers,
      });
      const [result] = await setup.frodo.security.mitigate.apply(
        [setup.finding],
        {
          versions: KIT_VERSIONS,
          approvals: [setup.approval],
          saveJournal: setup.probe.saveJournal,
        }
      );
      expect(result.status).toBe('refused');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    });
  });

  describe('by what would be sent', () => {
    it('given a shared secret in the clear: no journal entry is made either', async () => {
      tenant.held.alpha.security.sharedSecret = CLEAR;
      const setup = await ready();
      const [result] = await setup.apply();
      expect(result.status).toBe('refused');
      expect(result.reason).toContain('never written in the clear');
      expect(result.reason).not.toContain(CLEAR);
      expect(putsOf()).toHaveLength(0);
      expect(setup.probe.calls).toHaveLength(0);
      expect(result.entry).toBeUndefined();
      // the secret is not in anything the call hands back
      expect(JSON.stringify(result)).not.toContain(CLEAR);
    });
  });

  describe('by the journal', () => {
    const entryOf = (position: number) => ({
      id: `entry-${position}`,
      run: 'run-0',
      findingId: `SEC-ATH-${String(position).padStart(8, '0')}`,
      realm: '/alpha',
      check: TREE_COOKIE,
      subject: { type: 'authn-settings', id: '/alpha' },
      status: 'reverted' as const,
      timestamp: '2026-12-01T10:00:00.000Z',
      credential: 'someone',
      versions: { lib: '5.0.0-70', catalogue: '2026-12-01' },
      changes: [{ path: COOKIE_PATH, from: false, to: true }],
      reversible: true,
      revertedTimestamp: '2026-12-02T10:00:00.000Z',
      revertedCredential: 'someone',
    });
    const journalOf = (count: number): SecurityJournal => ({
      schema: 1,
      entries: Array.from({ length: count }, (_value, position) =>
        entryOf(position)
      ),
    });

    it('that is full: refused with a clear message before any request', async () => {
      const setup = await ready();
      const [result] = await setup.apply({
        journal: journalOf(SECURITY_JOURNAL_MAX_ENTRIES),
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toContain(String(SECURITY_JOURNAL_MAX_ENTRIES));
      expect(result.reason).toContain('most that a journal may hold');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(setup.probe.calls).toHaveLength(0);
    });

    it('that has room for exactly one more entry: applied, and the journal the hook gets is the largest that a journal may be', async () => {
      const setup = await ready();
      const [result] = await setup.apply({
        journal: journalOf(SECURITY_JOURNAL_MAX_ENTRIES - 1),
      });
      expect(result.status).toBe('applied');
      expect(setup.probe.calls[0].journal.entries).toHaveLength(
        SECURITY_JOURNAL_MAX_ENTRIES
      );
    });

    it.each([
      ['not a journal', 'journal'],
      ['a journal of another schema', { schema: 2, entries: [] }],
      [
        'a journal with an entry that is not usable',
        { schema: 1, entries: [{}] },
      ],
      [
        'a journal that holds itself',
        (() => {
          const journal: any = { schema: 1, entries: [] };
          journal.entries.push(journal);
          return journal;
        })(),
      ],
    ])(
      'given %s: an error before anything is requested',
      async (_what, journal) => {
        const setup = await ready();
        await expect(
          setup.frodo.security.mitigate.apply([setup.finding], {
            versions: KIT_VERSIONS,
            approvals: [setup.approval],
            saveJournal: setup.probe.saveJournal,
            journal: journal as never,
          })
        ).rejects.toBeInstanceOf(FrodoError);
        expect(sinceMark(tenant, setup.mark)).toEqual([]);
      }
    );

    it.each([
      ['no hook', undefined],
      ['a hook that is not a function', 'save'],
    ])(
      'given %s: an error before anything is requested',
      async (_what, hook) => {
        const setup = await ready();
        await expect(
          setup.frodo.security.mitigate.apply([setup.finding], {
            versions: KIT_VERSIONS,
            approvals: [setup.approval],
            saveJournal: hook as never,
          })
        ).rejects.toThrow('A journal hook (saveJournal) is required');
        expect(sinceMark(tenant, setup.mark)).toEqual([]);
      }
    );

    it('whose hook rejects before the write: nothing is written', async () => {
      const setup = await ready();
      const [result] = await setup.apply({
        saveJournal: async () => {
          throw new Error(CLEAR);
        },
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toBe(
        'The journal could not be saved, so nothing was written'
      );
      // what the hook threw is not said
      expect(JSON.stringify(result)).not.toContain(CLEAR);
      expect(putsOf()).toHaveLength(0);
      expect(result.entry).toBeUndefined();
    });

    it('whose hook throws before the write: nothing is written', async () => {
      const setup = await ready();
      const [result] = await setup.apply({
        saveJournal: () => {
          throw new Error('disk full');
        },
      });
      expect(result.status).toBe('refused');
      expect(putsOf()).toHaveLength(0);
    });

    it('whose hook failed once: the entry that was not saved is not in the journal of the next call', async () => {
      const setup = await ready();
      const journals: SecurityJournal[] = [];
      let calls = 0;
      const saveJournal = (journal: SecurityJournal) => {
        journals.push(structuredClone(journal));
        if (++calls === 1) throw new Error('disk full');
      };
      const [first] = await setup.apply({ saveJournal });
      expect(first.status).toBe('refused');
      const [second] = await setup.apply({ saveJournal, journal: null });
      expect(second.status).toBe('applied');
      expect(journals.map((journal) => journal.entries.length)).toEqual([
        1, 1, 1,
      ]);
      expect(journals[1].entries[0].id).not.toBe(journals[0].entries[0].id);
      expect(putsOf()).toHaveLength(1);
    });
  });
});

describe('what the read-back says', () => {
  /** The object of the tenant with a member that the platform changes on its own when it stores. */
  const platform: [
    string,
    (body: Record<string, any>) => Record<string, any>,
    string[],
  ][] = [
    [
      'changes another number',
      (body) => ({
        ...body,
        accountlockout: { ...body.accountlockout, loginFailureCount: 6 },
      }),
      ['accountlockout.loginFailureCount'],
    ],
    [
      'changes a text, which no report may hold',
      (body) => ({ ...body, core: { ...body.core, orgConfig: CHANGED } }),
      ['core.orgConfig'],
    ],
    [
      'drops a section',
      (body) => {
        const { postauthprocess: _dropped, ...rest } = body;
        return rest;
      },
      ['postauthprocess'],
    ],
    [
      'drops the shared secret',
      (body) => ({ ...body, security: { keyAlias: 'alias-one' } }),
      ['security.sharedSecret'],
    ],
    [
      'turns the reference of the shared secret into another',
      (body) => ({
        ...body,
        security: { ...body.security, sharedSecret: { $string: '&{other}' } },
      }),
      ['security.sharedSecret.$string'],
    ],
    ['adds a member', (body) => ({ ...body, added: 1 }), ['added']],
    [
      'adds an item to a list',
      (body) => ({
        ...body,
        postauthprocess: { loginSuccessUrl: ['/console', '/more'] },
      }),
      ['postauthprocess.loginSuccessUrl[1]'],
    ],
    ['ignores the write', (body) => body, [COOKIE_PATH]],
    [
      'stores the opposite of the planned value',
      (body) => ({
        ...body,
        trees: { ...body.trees, authenticationTreeCookieHttpOnly: false },
      }),
      [COOKIE_PATH],
    ],
  ];

  it.each(platform)(
    'is unexpected, and put right by nobody, when the platform %s',
    async (what, stored, differences) => {
      const setup = await ready();
      const before = heldNow();
      tenant.writes.push(
        what === 'ignores the write' ? { ignore: true } : { stored }
      );
      const [result] = await setup.apply();
      expect(result.status).toBe('unexpected');
      expect(result.differences).toEqual(differences);
      expect(result.entry?.status).toBe('unexpected');
      expect(setup.probe.calls.at(-1)?.journal.entries[0].status).toBe(
        'unexpected'
      );
      // one request that writes, and nothing after it that puts things back
      expect(putsOf()).toHaveLength(1);
      expect(sinceMark(tenant, setup.mark)).toEqual([
        'info',
        'get',
        'put',
        'get',
      ]);
      expect(tenant.held.alpha).toEqual(
        what === 'ignores the write'
          ? before
          : { ...stored(sent(withCookie(before))), _rev: NEXT_REVISION }
      );
      // paths only: no value of the object is in the result
      expect(JSON.stringify(result)).not.toContain(CHANGED);
    }
  );

  it('is failed, and the run goes on, when the platform refuses the request and nothing changed', async () => {
    const setup = await ready();
    const before = heldNow();
    tenant.writes.push({ status: 500 });
    const [result] = await setup.apply();
    expect(result).toMatchObject({
      status: 'failed',
      reason: 'The platform did not take the change (HTTP 500: No)',
    });
    expect(result.entry?.status).toBe('failed');
    expect(
      setup.probe.calls.map((call) => call.journal.entries[0].status)
    ).toEqual(['pending', 'failed']);
    expect(tenant.held.alpha).toEqual(before);
    expect(putsOf()).toHaveLength(1);
  });

  it('gives what the platform said in the reason, on one line, cut and masked', async () => {
    const setup = await ready();
    tenant.writes.push({
      status: 400,
      message:
        'Invalid attribute specified.\n\u001b[31mred password=placeholder-secret-0007 ' +
        'x'.repeat(2000),
    });
    const [result] = await setup.apply();
    expect(result.status).toBe('failed');
    expect(result.reason).toMatch(
      /^The platform did not take the change \(HTTP 400: Invalid attribute specified\. \[31mred password=\*\*\* x+\)$/
    );
    expect(result.reason!.length).toBeLessThan(4200);
    expect(result.reason).not.toContain('placeholder-secret-0007');
    // the journal holds no text of the platform
    expect(JSON.stringify(result.entry)).not.toContain('Invalid attribute');
  });

  it('is applied, with the reason, when the request failed and the read-back shows the change', async () => {
    const setup = await ready();
    tenant.writes.push({ status: 500, storeAnyway: true });
    const [result] = await setup.apply();
    expect(result).toMatchObject({
      status: 'applied',
      reason: 'The request failed, but the read-back shows the change',
    });
    expect(result.entry?.status).toBe('applied');
  });

  it('is unexpected when the request failed and the read-back shows something else than the change', async () => {
    const setup = await ready();
    tenant.writes.push({
      status: 500,
      storeAnyway: true,
      stored: (body) => ({ ...body, added: 1 }),
    });
    const [result] = await setup.apply();
    expect(result.status).toBe('unexpected');
    expect(result.differences).toEqual(['added']);
  });

  it.each([
    ['a refusal', { status: 500 }],
    ['a page that is not the settings', { text: '<html>login</html>' }],
  ])(
    'is unreadable, with the entry left pending, when the read-back gets %s',
    async (_what, failure) => {
      const setup = await ready();
      tenant.beforeWrite = () => {
        tenant.readFailure = failure;
      };
      const [result] = await setup.apply();
      expect(result.status).toBe('unreadable');
      expect(result.reason).toBe(
        'The change was sent, but the object could not be read back, so what the write did is not known'
      );
      expect(result.entry?.status).toBe('pending');
      // the hook was called before the request and not again: what the write did is not known
      expect(setup.probe.calls).toHaveLength(1);
      expect(putsOf()).toHaveLength(1);
    }
  );

  it('keeps the result of the write and says so when the hook fails after it', async () => {
    const setup = await ready();
    let calls = 0;
    const [result] = await setup.apply({
      saveJournal: () => {
        if (++calls === 2) throw new Error('disk full');
      },
    });
    expect(result.status).toBe('applied');
    expect(result.reason).toBe(
      'The journal could not be saved with how the write went'
    );
    expect(putsOf()).toHaveLength(1);
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(true);
  });
});

describe('two findings of one object', () => {
  const lockoutRow: SecurityAllowedWrite = {
    check: LOCKOUT,
    path: LOCKOUT_PATH,
    from: false,
    to: true,
  };
  const allowed = [...ALLOWED_SECURITY_WRITES, lockoutRow];
  async function both() {
    const frodo = tenant.frodo();
    const cookie = await prepareFinding(frodo, TREE_COOKIE);
    const lockout = await prepareFinding(frodo, LOCKOUT);
    const probe = journalProbe(tenant);
    const mark = tenant.requests.length;
    const apply = (over: Record<string, unknown> = {}) =>
      applyMitigation(
        {
          findings: [cookie.finding, lockout.finding],
          approvals: [cookie.approval, lockout.approval],
          versions: KIT_VERSIONS,
          saveJournal: probe.saveJournal,
          state: frodo.state,
          ...over,
        } as never,
        { allowed }
      );
    return { frodo, cookie, lockout, probe, mark, apply };
  }

  it('writes the second from what the first left, so that the second does not undo the first', async () => {
    const setup = await both();
    const before = heldNow();
    const results = await setup.apply();
    expect(results.map((result) => result.status)).toEqual([
      'applied',
      'applied',
    ]);
    expect(sinceMark(tenant, setup.mark)).toEqual([
      'info',
      'get',
      'put',
      'get',
      'info',
      'get',
      'put',
      'get',
    ]);
    const [first, second] = putsOf();
    expect(first.body).toEqual(sent(withCookie(before)));
    // the second request holds the change of the first and its own, and nothing else
    const expected = withCookie(before);
    expected.accountlockout.loginFailureLockoutMode = true;
    // level 1 of this check also raises the count and widens the window;
    // storage is already `true` on this fixture, so that set makes no write
    expected.accountlockout.loginFailureCount = 10;
    expected.accountlockout.loginFailureDuration = 1440;
    expect(second.body).toEqual(sent(expected));
    // two writes, and the tenant gave the object a new revision at each
    expect(tenant.held.alpha).toEqual({ ...expected, _rev: '1++' });
    // the entries of one call share the run, and have an id each
    const entries = setup.probe.calls.at(-1)!.journal.entries;
    expect(entries.map((entry) => entry.status)).toEqual([
      'applied',
      'applied',
    ]);
    expect(new Set(entries.map((entry) => entry.run)).size).toBe(1);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(2);
    expect(entries.map((entry) => entry.check)).toEqual([TREE_COOKIE, LOCKOUT]);
  });

  it('asks the environment before each finding, not once for the call', async () => {
    const setup = await both();
    await setup.apply();
    expect(tenant.count('GET', '/environment/info')).toBe(2);
  });

  it('stops at the first read-back that is not as expected: the second is skipped and not touched, and nothing is put back', async () => {
    const setup = await both();
    const before = heldNow();
    tenant.writes.push({ stored: (body) => ({ ...body, added: 1 }) });
    const results = await setup.apply();
    expect(results[0].status).toBe('unexpected');
    expect(results[1]).toEqual({
      findingId: setup.lockout.finding.id,
      status: 'skipped',
      reason: 'An earlier finding stopped the run',
    });
    expect(putsOf()).toHaveLength(1);
    expect(sinceMark(tenant, setup.mark)).toEqual([
      'info',
      'get',
      'put',
      'get',
    ]);
    expect(tenant.held.alpha.accountlockout.loginFailureLockoutMode).toBe(
      false
    );
    expect(tenant.held.alpha).toEqual({
      ...withCookie(before),
      _rev: NEXT_REVISION,
      added: 1,
    });
    expect(setup.probe.calls.at(-1)!.journal.entries).toHaveLength(1);
  });

  it('stops when the read-back cannot be made, and leaves the second alone', async () => {
    const setup = await both();
    tenant.beforeWrite = () => {
      tenant.readFailure = { status: 500 };
    };
    const results = await setup.apply();
    expect(results.map((result) => result.status)).toEqual([
      'unreadable',
      'skipped',
    ]);
    expect(putsOf()).toHaveLength(1);
  });

  it('goes on after a write that the platform refused and that changed nothing', async () => {
    const setup = await both();
    tenant.writes.push({ status: 500 });
    const results = await setup.apply();
    expect(results.map((result) => result.status)).toEqual([
      'failed',
      'applied',
    ]);
    expect(putsOf()).toHaveLength(2);
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(
      false
    );
    expect(tenant.held.alpha.accountlockout.loginFailureLockoutMode).toBe(true);
  });

  it('refuses the second and applies the first when only the first is approved', async () => {
    const setup = await both();
    const results = await setup.apply({ approvals: [setup.cookie.approval] });
    expect(results.map((result) => result.status)).toEqual([
      'applied',
      'refused',
    ]);
    expect(putsOf()).toHaveLength(1);
  });

  it('gives one result for each finding, in the order of the findings', async () => {
    const setup = await both();
    const results = await setup.apply({
      findings: [setup.lockout.finding, setup.cookie.finding],
    });
    expect(results.map((result) => result.findingId)).toEqual([
      setup.lockout.finding.id,
      setup.cookie.finding.id,
    ]);
    expect(
      putsOf().map(
        (request) =>
          (request.body as any).accountlockout.loginFailureLockoutMode
      )
    ).toEqual([true, true]);
  });
});

describe('the seams that only a test has', () => {
  /** What every seam would change, given as options of the facade where only a caller's options go. */
  const seams = (calls: string[]) => ({
    allowed: [
      ...ALLOWED_SECURITY_WRITES,
      { check: LOCKOUT, path: LOCKOUT_PATH, from: false, to: true },
    ],
    readEnvInfo: async () => {
      calls.push('readEnvInfo');
      return { immutable: false, locked: false };
    },
    writerFor: () => {
      calls.push('writerFor');
      return undefined;
    },
    now: () => {
      calls.push('now');
      return new Date(0);
    },
    newId: () => {
      calls.push('newId');
      return 'chosen-by-the-caller';
    },
  });

  it('are not options of the facade: a locked tenant stays locked, the list is the list of the library, and the clock, the ids and the writer are the real ones', async () => {
    const calls: string[] = [];
    // the environment that a seam would call open is locked for the tenant
    tenant.info = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
    const setup = await ready();
    const [refused] = await setup.apply(seams(calls));
    expect(refused.status).toBe('refused');
    expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
    // the tenant is open again: the call writes with the real writer, clock and ids
    tenant.info = { answer: OPEN_ENVIRONMENT };
    const [applied] = await setup.apply(seams(calls));
    expect(applied.status).toBe('applied');
    expect(putsOf()).toHaveLength(1);
    expect(applied.entry?.id).not.toBe('chosen-by-the-caller');
    expect(applied.entry?.run).not.toBe('chosen-by-the-caller');
    expect(Date.parse(applied.entry?.timestamp as string)).toBeGreaterThan(
      Date.now() - 60_000
    );
    expect(calls).toEqual([]);
  });

  it('are not options of the facade: a row that a caller adds does not put another check on the list', async () => {
    const calls: string[] = [];
    const setup = await ready(LOCKOUT);
    // a check of the library that no row names, with a row for it in the seam
    const [result] = await setup.frodo.security.mitigate.apply(
      [{ ...setup.finding, check: 'authn.demo-key-alias' }],
      {
        versions: KIT_VERSIONS,
        approvals: [setup.approval],
        saveJournal: setup.probe.saveJournal,
        ...seams(calls),
        allowed: [
          {
            check: 'authn.demo-key-alias',
            path: LOCKOUT_PATH,
            from: false,
            to: true,
          },
        ],
      } as never
    );
    expect(result.status).toBe('refused');
    expect(putsOf()).toHaveLength(0);
    expect(calls).toEqual([]);
  });

  it('are not reached when the facade is given the options of an internal call: the method takes one argument that the library reads by name', async () => {
    const calls: string[] = [];
    const setup = await ready();
    const [result] = await setup.frodo.security.mitigate.apply(
      [setup.finding],
      {
        versions: KIT_VERSIONS,
        approvals: [setup.approval],
        saveJournal: setup.probe.saveJournal,
        // the second argument of the internal function, handed to the facade as a third argument and as members of the options
        ...seams(calls),
      } as never,
      seams(calls) as never
    );
    expect(result.status).toBe('applied');
    expect(calls).toEqual([]);
    expect(setup.frodo.security.mitigate.apply.length).toBeLessThanOrEqual(2);
  });
});

describe('what a caller cannot replace', () => {
  it('ignores a state and a findings member of the options: the call is made for the findings that were passed and the connection it was made on', async () => {
    const setup = await ready();
    const [result] = await setup.apply({ state: null, findings: [] });
    expect(result).toMatchObject({
      findingId: setup.finding.id,
      status: 'applied',
    });
    expect(putsOf()).toHaveLength(1);
    expect(putsOf()[0].path).toBe(
      '/am/json/realms/root/realms/alpha/realm-config/authentication'
    );
  });
});

describe('what a caller hands over is read once', () => {
  /** A member that answers the first time it is read and throws after that: a second read is seen. */
  const readOnce = (
    answer: unknown
  ): { reads: () => number; get: () => unknown } => {
    let reads = 0;
    return {
      reads: () => reads,
      get: () => {
        if (++reads > 1) throw new Error(CLEAR);
        return answer;
      },
    };
  };

  it('uses the parameters, the policy and the versions as they were read: what answers once is not asked again', async () => {
    const setup = await ready();
    const params = readOnce({});
    const policy = readOnce({});
    const versions = readOnce(KIT_VERSIONS.lib);
    const [result] = await setup.apply({
      params: Object.defineProperty({}, 'unrelated.check', {
        enumerable: true,
        get: params.get,
      }),
      policy: Object.defineProperty({}, 'session', {
        enumerable: true,
        get: policy.get,
      }),
      versions: Object.defineProperty({}, 'lib', {
        enumerable: true,
        get: versions.get,
      }),
    });
    expect(result.status).toBe('applied');
    expect([params.reads(), policy.reads(), versions.reads()]).toEqual([
      1, 1, 1,
    ]);
    expect(putsOf()).toHaveLength(1);
  });

  it('uses the findings and the approvals as they were when the call began: what the hook does to the objects of the caller changes nothing', async () => {
    const setup = await ready();
    const finding = { ...setup.finding };
    const approval = { ...setup.approval };
    const [result] = await setup.frodo.security.mitigate.apply([finding], {
      versions: KIT_VERSIONS,
      approvals: [approval],
      saveJournal: async (journal) => {
        await setup.probe.saveJournal(journal);
        // the first call of the hook is before the request: the caller changes its objects now
        finding.id = 'SEC-XXX-00000000';
        finding.fingerprint = 'changed';
        approval.findingId = 'SEC-XXX-00000000';
        approval.writesDigest = 'f'.repeat(64);
      },
    });
    expect(result).toMatchObject({
      findingId: setup.finding.id,
      status: 'applied',
    });
    expect(putsOf()).toHaveLength(1);
  });

  it('refuses a list of findings or approvals whose entry is a getter, which is never called', async () => {
    const setup = await ready();
    let reads = 0;
    const indexGetter = <T>(item: T): T[] =>
      Object.defineProperty([item], 0, {
        enumerable: true,
        get: () => (reads++, item),
      });
    await expect(
      setup.frodo.security.mitigate.apply(indexGetter(setup.finding), {
        versions: KIT_VERSIONS,
        approvals: [setup.approval],
        saveJournal: setup.probe.saveJournal,
      })
    ).rejects.toThrow('The findings cannot be read');
    await expect(
      setup.frodo.security.mitigate.apply([setup.finding], {
        versions: KIT_VERSIONS,
        approvals: indexGetter(setup.approval),
        saveJournal: setup.probe.saveJournal,
      })
    ).rejects.toThrow('The approvals cannot be read');
    expect(reads).toBe(0);
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

  it('refuses a finding or an approval whose member is a getter, since a getter is never called', async () => {
    const setup = await ready();
    let reads = 0;
    const finding = { ...setup.finding };
    Object.defineProperty(finding, 'realm', {
      enumerable: true,
      get: () => (reads++, setup.finding.realm),
    });
    await expect(
      setup.frodo.security.mitigate.apply([finding], {
        versions: KIT_VERSIONS,
        approvals: [setup.approval],
        saveJournal: setup.probe.saveJournal,
      })
    ).rejects.toThrow('The findings cannot be read');
    const approval = { ...setup.approval };
    Object.defineProperty(approval, 'writesDigest', {
      enumerable: true,
      get: () => (reads++, setup.approval.writesDigest),
    });
    await expect(
      setup.frodo.security.mitigate.apply([setup.finding], {
        versions: KIT_VERSIONS,
        approvals: [approval],
        saveJournal: setup.probe.saveJournal,
      })
    ).rejects.toThrow('The approvals cannot be read');
    expect(reads).toBe(0);
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });
});

describe('a polluted Object.prototype', () => {
  /** A writer that would be used if a caller's member of the prototype could choose it. */
  const spyWriter = () => {
    const calls: string[] = [];
    return {
      calls,
      writer: {
        read: async () => {
          calls.push('read');
          return authenticationSettings(false);
        },
        refuse: () => undefined,
        write: async () => {
          calls.push('write');
        },
      },
    };
  };

  it('does not open a tenant that is locked: the environment is the one of the tenant', async () => {
    tenant.info = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
    const setup = await ready();
    const [result] = await withPollutedPrototype(
      {
        readEnvInfo: async () => ({ immutable: false, locked: false }),
      },
      () => setup.apply()
    );
    expect(result.status).toBe('refused');
    expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
    expect(putsOf()).toHaveLength(0);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it('does not put another check on the list: the list is the list of the library', async () => {
    const setup = await ready(LOCKOUT);
    const unlisted = 'authn.demo-key-alias';
    const [result] = await withPollutedPrototype(
      {
        allowed: [
          ...ALLOWED_SECURITY_WRITES,
          { check: unlisted, path: LOCKOUT_PATH, from: false, to: true },
        ],
      },
      () =>
        setup.frodo.security.mitigate.apply(
          [{ ...setup.finding, check: unlisted }],
          {
            versions: KIT_VERSIONS,
            approvals: [setup.approval],
            saveJournal: setup.probe.saveJournal,
          }
        )
    );
    expect(result.status).toBe('refused');
    expect(putsOf()).toHaveLength(0);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it('does not choose the writer: the request is made by the writer of the library', async () => {
    const spy = spyWriter();
    const setup = await ready();
    const [result] = await withPollutedPrototype(
      { writerFor: () => spy.writer },
      () => setup.apply()
    );
    expect(result.status).toBe('applied');
    expect(putsOf()).toHaveLength(1);
    expect(spy.calls).toEqual([]);
  });

  it('does not set the clock or the ids: the entry has the time of now and ids of its own', async () => {
    const setup = await ready();
    const [result] = await withPollutedPrototype(
      {
        now: () => new Date('1999-01-01T00:00:00.000Z'),
        newId: () => 'chosen-from-the-prototype',
      },
      () => setup.apply()
    );
    expect(result.status).toBe('applied');
    expect(result.entry?.id).not.toBe('chosen-from-the-prototype');
    expect(result.entry?.run).not.toBe('chosen-from-the-prototype');
    expect(Date.parse(result.entry?.timestamp as string)).toBeGreaterThan(
      Date.now() - 60_000
    );
  });

  it('does not supply the options of a call that the caller left out: no hook, no approval and no journal come from the prototype', async () => {
    const setup = await ready();
    await expect(
      withPollutedPrototype(
        {
          saveJournal: setup.probe.saveJournal,
          approvals: [setup.approval],
          journal: { schema: 1, entries: [] },
        },
        () =>
          setup.frodo.security.mitigate.apply([setup.finding], {
            versions: KIT_VERSIONS,
          } as never)
      )
    ).rejects.toThrow('A journal hook (saveJournal) is required');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
    expect(setup.probe.calls).toHaveLength(0);
  });
});

describe('a polluted Object.prototype: the answers of the library', () => {
  const LOCKED = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
  const IMMUTABLE = { answer: { ...OPEN_ENVIRONMENT, immutable: true } };

  it.each([
    ['locked', LOCKED, 'The environment is locked'],
    ['immutable', IMMUTABLE, 'The environment is immutable'],
  ] as [string, LoopbackInfo, string][])(
    'keeps a tenant that is %s closed, whatever a reason on the prototype says: no value of it is an answer of the environment',
    async (_what, info, text) => {
      for (const reason of [false, 0, '', null, true, 'open', {}]) {
        tenant.held.alpha = authenticationSettings(false);
        tenant.info = info;
        const setup = await ready();
        const [result] = await withPollutedPrototype({ reason }, () =>
          setup.apply()
        );
        expect(result.status).toBe('refused');
        expect(result.reason).toContain(text);
        // the environment was asked, and nothing else
        expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
        expect(putsOf()).toHaveLength(0);
        expect(setup.probe.calls).toHaveLength(0);
        tenant.requests.length = 0;
      }
    }
  );

  it('does not let a reason on the prototype refuse a tenant that is open, or an approved write', async () => {
    const setup = await ready();
    const [result] = await withPollutedPrototype(
      { reason: 'a reason of the prototype' },
      () => setup.apply()
    );
    expect(result.status).toBe('applied');
    expect(putsOf()).toHaveLength(1);
  });

  it('tells an answer that says no from one that says yes by what the answer has itself, never by the prototype', () => {
    const answers: [ReturnType<typeof checkSecurityEnvInfo>, boolean][] = [
      [checkSecurityEnvInfo({ immutable: false, locked: false }), false],
      [checkSecurityEnvInfo({ immutable: true, locked: false }), true],
      [checkSecurityEnvInfo(undefined), true],
    ];
    for (const reason of [false, 0, '', null, true, 'x'])
      for (const [answer, refuses] of answers) {
        Object.defineProperty(Object.prototype, 'reason', {
          value: reason,
          configurable: true,
          writable: true,
          enumerable: false,
        });
        try {
          expect(securityAnswerRefuses(answer)).toBe(refuses);
        } finally {
          delete (Object.prototype as unknown as Record<string, unknown>)
            .reason;
        }
      }
  });

  it.each([
    ['layers', 5],
    ['layers', ['not a layer']],
    ['versions', { lib: '0.0.1' }],
    ['versions', 5],
    ['policy', { session: { maxIdleMinutes: 'x' } }],
    ['policy', 5],
  ] as [string, unknown][])(
    'does not read the option %s of the preparation from the prototype when the call has none',
    async (name, value) => {
      const setup = await ready();
      const [result] = await withPollutedPrototype({ [name]: value }, () =>
        setup.apply()
      );
      expect(result.status).toBe('applied');
      expect(putsOf()).toHaveLength(1);
    }
  );

  it.each([
    'failure',
    'document',
    'matching',
    'notApplicable',
    'value',
    'id',
    'evaluate',
    'mitigation',
    'reversible',
    'preconditions',
    'origin',
    'kind',
    'writes',
    'ok',
    'approved',
    'entry',
    'writable',
    'stop',
  ])(
    'is not changed by the member %s that the prototype holds, whatever it is: the answer of a library object is read from the object',
    async (name) => {
      for (const value of [false, 0, '', null, true, 'x', {}, []]) {
        tenant.held.alpha = authenticationSettings(false);
        tenant.requests.length = 0;
        const setup = await ready();
        const [result] = await withPollutedPrototype({ [name]: value }, () =>
          setup.apply()
        );
        expect([name, value, result.status]).toEqual([name, value, 'applied']);
        expect(putsOf()).toHaveLength(1);
      }
    }
  );
});

describe('the arguments of apply', () => {
  it('answers no findings with no results and no request', async () => {
    const setup = await ready();
    const results = await setup.frodo.security.mitigate.apply([], {
      saveJournal: setup.probe.saveJournal,
    });
    expect(results).toEqual([]);
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it.each([
    [
      'findings that are not a list',
      'findings',
      'The findings to apply are not a list',
    ],
    [
      'an entry that is not a finding',
      [{ id: 'x' }],
      'The entry 0 of the findings to apply is not a finding',
    ],
  ])(
    'refuses %s with an error and no request',
    async (_what, findings, message) => {
      const setup = await ready();
      await expect(
        setup.frodo.security.mitigate.apply(findings as never, {
          saveJournal: setup.probe.saveJournal,
        })
      ).rejects.toThrow(message);
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    }
  );

  it('refuses findings of more than one realm, and findings of another realm than the one asked for', async () => {
    const setup = await ready();
    await expect(
      setup.frodo.security.mitigate.apply(
        [setup.finding, { ...setup.finding, realm: '/bravo' }],
        { saveJournal: setup.probe.saveJournal }
      )
    ).rejects.toThrow('The findings are from more than one realm');
    await expect(setup.apply({ realm: 'bravo' })).rejects.toThrow(
      'is not the realm of the findings'
    );
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

  it.each([
    ['approvals that are not a list', 'yes', 'The approvals are not a list'],
    [
      'approvals that cannot be read',
      new Proxy([], {
        get() {
          throw new Error(CLEAR);
        },
      }),
      'The approvals cannot be read',
    ],
  ])(
    'refuses %s with an error and no request',
    async (_what, approvals, message) => {
      const setup = await ready();
      const failure = await setup.apply({ approvals }).then(
        () => undefined,
        (error: unknown) => error as FrodoError
      );
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure?.message).toBe(message);
      expect(JSON.stringify(failure?.message)).not.toContain(CLEAR);
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    }
  );

  it('refuses findings that cannot be read, with an error and no request', async () => {
    const setup = await ready();
    const hostile = {
      id: setup.finding.id,
      check: setup.finding.check,
      realm: setup.finding.realm,
      get fingerprint(): string {
        throw new Error(CLEAR);
      },
    };
    await expect(
      setup.frodo.security.mitigate.apply([hostile as never], {
        approvals: [setup.approval],
        saveJournal: setup.probe.saveJournal,
      })
    ).rejects.toThrow('The findings cannot be read');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

  it('refuses a journal that cannot be read, with an error and no request', async () => {
    const setup = await ready();
    await expect(
      setup.apply({
        journal: new Proxy(
          {},
          {
            get() {
              throw new Error(CLEAR);
            },
          }
        ),
      })
    ).rejects.toThrow('The security journal cannot be read');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });
});

describe('the options of apply that cannot be used', () => {
  /** The error of a call, which must be a FrodoError with a fixed text that holds nothing the caller wrote. */
  const failureOf = async (
    setup: Awaited<ReturnType<typeof ready>>,
    findings: unknown,
    options: unknown
  ) => {
    const failure = await setup.frodo.security.mitigate
      .apply(findings as never, options as never)
      .then(
        () => undefined,
        (error: unknown) => error as FrodoError
      );
    expect(failure).toBeInstanceOf(FrodoError);
    expect(JSON.stringify(failure?.message)).not.toContain(CLEAR);
    expect(failure?.originalErrors ?? []).toHaveLength(0);
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
    expect(setup.probe.calls).toHaveLength(0);
    return failure!.message;
  };
  const base = (setup: Awaited<ReturnType<typeof ready>>) => ({
    versions: KIT_VERSIONS,
    approvals: [setup.approval],
    saveJournal: setup.probe.saveJournal,
  });

  it.each([
    ['a number', 5],
    ['a text', 'text'],
    ['an object', { checks: [] }],
  ])('refuses layers that are %s, with a fixed text', async (_what, layers) => {
    const setup = await ready();
    expect(
      await failureOf(setup, [setup.finding], { ...base(setup), layers })
    ).toBe('The layers are not a list');
  });

  it('refuses options that cannot be read (a getter that throws, a proxy that throws), with a fixed text', async () => {
    const setup = await ready();
    const withGetter = Object.defineProperty({ ...base(setup) }, 'params', {
      enumerable: true,
      get(): never {
        throw new Error(CLEAR);
      },
    });
    expect(await failureOf(setup, [setup.finding], withGetter)).toBe(
      'The options cannot be read'
    );
    for (const trap of ['ownKeys', 'get', 'getOwnPropertyDescriptor']) {
      const proxy = new Proxy(
        { ...base(setup) },
        {
          [trap]() {
            throw new Error(CLEAR);
          },
        }
      );
      expect(await failureOf(setup, [setup.finding], proxy)).toBe(
        'The options cannot be read'
      );
    }
  });

  it('keeps the words of the library for a policy that is not valid, which name the path in the defaults and never the value: the facade does not wrap an error of the library in another text', async () => {
    const setup = await ready();
    const message = await failureOf(setup, [setup.finding], {
      ...base(setup),
      policy: { session: { maxIdleMinutes: CLEAR } },
    });
    expect(message).toBe(
      'Invalid security policy: policy session.maxIdleMinutes must be a number'
    );
  });

  it.each([
    ['at the top of the policy', () => ({ [`${CLEAR}.constructor`]: 1 })],
    [
      'in a section of the policy',
      () => ({ session: { [`${CLEAR}.__proto__.x`]: 1 } }),
    ],
  ])(
    'says only that the policy is not valid when a key of it is not safe, without the failure that holds the key that the caller wrote: %s',
    async (_where, makePolicy) => {
      const setup = await ready();
      const failure = await setup.frodo.security.mitigate
        .apply(
          [setup.finding] as never,
          {
            ...base(setup),
            policy: makePolicy(),
          } as never
        )
        .then(
          () => undefined,
          (error: unknown) => error as FrodoError
        );
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure?.message).toBe('Invalid security policy');
      expect(failure?.originalErrors ?? []).toHaveLength(0);
      expect(textsOfFailure(failure)).not.toContain(CLEAR);
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(setup.probe.calls).toHaveLength(0);
    }
  );

  it.each([
    ['a version that is text', { lib: CLEAR }],
    ['a version that is a number', { lib: 5 }],
    ['a version of the library that is not one', { lib: '1.x' }],
    ['a version that is a list', ['0.0.1']],
  ])(
    'says that the versions are not usable, with a fixed text that holds nothing the caller wrote: %s',
    async (_what, versions) => {
      const setup = await ready();
      expect(
        await failureOf(setup, [setup.finding], { ...base(setup), versions })
      ).toBe('The versions are not usable');
    }
  );

  it('refuses parameters that cannot be read, with a fixed text', async () => {
    const setup = await ready();
    const params = {
      get [TREE_COOKIE](): never {
        throw new Error(CLEAR);
      },
    };
    expect(
      await failureOf(setup, [setup.finding], { ...base(setup), params })
    ).toBe('The parameters cannot be read');
  });

  const throwing = (member = 'lib'): object =>
    Object.defineProperty({}, member, {
      enumerable: true,
      get(): never {
        throw new Error(CLEAR);
      },
    });
  it.each<[string, string, () => unknown, string]>([
    [
      'a proxy as the policy',
      'policy',
      () =>
        new Proxy(
          {},
          {
            ownKeys() {
              throw new Error(CLEAR);
            },
          }
        ),
      'The policy cannot be read',
    ],
    ['a getter in the policy', 'policy', throwing, 'The policy cannot be read'],
    [
      'a getter in the versions',
      'versions',
      throwing,
      'The versions cannot be read',
    ],
  ])(
    'refuses %s, with a fixed text and not the error of the caller',
    async (_what, option, make, expected) => {
      const setup = await ready();
      expect(
        await failureOf(setup, [setup.finding], {
          ...base(setup),
          [option]: make(),
        })
      ).toBe(expected);
    }
  );

  it.each([
    'alpha?x=1',
    'alpha#',
    '%2e%2e/alpha',
    'alpha/../bravo',
    'alpha/realms/x',
    'a b',
    '..',
    5,
    {},
    null,
  ])(
    'refuses the realm %j that is not a realm name, with a fixed text that does not show it',
    async (realm) => {
      const setup = await ready();
      expect(
        await failureOf(setup, [setup.finding], { ...base(setup), realm })
      ).toBe('The realm is not a realm name');
    }
  );

  it('refuses a realm of another name than the one of the findings, and says neither of them', async () => {
    const setup = await ready();
    const message = await failureOf(setup, [setup.finding], {
      ...base(setup),
      realm: 'bravo',
    });
    expect(message).toBe('The realm is not the realm of the findings');
    expect(message).not.toContain('bravo');
    expect(message).not.toContain('alpha');
  });

  it.each([
    'alpha?x=1',
    'alpha#',
    '%2e%2e/alpha',
    'alpha/../bravo',
    'alpha/realms/x',
    'a b',
  ])(
    'refuses a finding of the realm %j that is not a realm name',
    async (realm) => {
      const setup = await ready();
      expect(
        await failureOf(setup, [{ ...setup.finding, realm }], base(setup))
      ).toBe('The entry 0 of the findings to apply is not a finding');
    }
  );

  it('refuses findings of more than one realm without saying which', async () => {
    const setup = await ready();
    const message = await failureOf(
      setup,
      [setup.finding, { ...setup.finding, realm: '/bravo' }],
      base(setup)
    );
    expect(message).toBe('The findings are from more than one realm');
  });

  it('refuses findings that cannot be read, whichever member throws, with a fixed text', async () => {
    const setup = await ready();
    const hostile = {
      get id(): string {
        throw new Error(CLEAR);
      },
      check: setup.finding.check,
      realm: setup.finding.realm,
    };
    expect(await failureOf(setup, [hostile], base(setup))).toBe(
      'The findings cannot be read'
    );
    const proxy = new Proxy([setup.finding], {
      get() {
        throw new Error(CLEAR);
      },
    });
    expect(await failureOf(setup, proxy, base(setup))).toBe(
      'The findings cannot be read'
    );
  });
});

/** A check of a customer layer, made like the one of the tree cookie flag. */
function customCookieLayer(): SecurityCatalogueDocument {
  const check = {
    id: 'xx.cookie',
    family: 'XCK',
    title: 'The journey cookie of {realm} is not HttpOnly',
    name: 'A cookie',
    risk: 'medium',
    explanation: 'The journey cookie can be read by a script.',
    riskRationale: 'A made-up check for a unit test.',
    applies: { deployments: ['cloud'] },
    read: 'authn-settings',
    evaluate: { type: 'property', path: COOKIE_PATH, op: 'eq', value: false },
    subject: { type: 'authn-settings', id: '{realm}' },
    evidence: [COOKIE_PATH],
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'Enable the flag.',
        preconditions: [{ kind: 'confirm', message: 'Scripts stop working.' }],
        reversible: true,
        manual: { console: 'Settings' },
        script: [
          { op: 'set', path: COOKIE_PATH, to: true },
          {
            op: 'assert',
            that: { path: COOKIE_PATH, op: 'eq', value: true },
          },
        ],
      },
    ],
    requires: { lib: SECURITY_CAPABILITIES.baseline },
    tests: [
      {
        name: 'the flag is off',
        data: { trees: { authenticationTreeCookieHttpOnly: false } },
        expect: 'finding',
      },
    ],
  } as unknown as SecurityCheck;
  return {
    schema: 1,
    catalogue: 'cust',
    namespace: 'xx',
    checks: [check],
  };
}

void LOCKOUT_PATH;
void CHANGED;

describe('hostile input to apply', () => {
  /** What every call is made from: a finding, its approval, and the entry of an earlier run. */
  let base: Awaited<ReturnType<typeof prepareFinding>> & {
    entry: SecurityJournalEntry;
  };
  let probe: ReturnType<typeof journalProbe>;
  beforeAll(async () => {
    const first = await startSecurityLoopback();
    try {
      const frodo = first.frodo();
      const prepared = await prepareFinding(frodo);
      const [result] = await frodo.security.mitigate.apply([prepared.finding], {
        versions: KIT_VERSIONS,
        approvals: [prepared.approval],
        saveJournal: () => undefined,
      });
      base = { ...prepared, entry: result.entry as SecurityJournalEntry };
    } finally {
      await first.close();
    }
  });

  /** A good call, with every input that the caller controls in its place. */
  const goodCall = () => ({
    findings: [structuredClone(base.finding)] as unknown,
    options: {
      versions: { ...KIT_VERSIONS },
      approvals: [{ ...base.approval }],
      journal: { schema: 1, entries: [structuredClone(base.entry)] },
      saveJournal: probe.saveJournal,
      params: {},
      policy: {},
      layers: [],
      realm: 'alpha',
    } as Record<string, unknown>,
  });

  const slots: HostileSlot[] = [
    { path: ['findings'], kind: 'list' },
    {
      path: ['findings', 0],
      kind: 'object',
      members: [
        ['id', 'text'],
        ['check', 'text'],
        ['realm', 'text'],
        ['fingerprint', 'text'],
      ],
    },
    {
      path: ['options'],
      kind: 'object',
      members: [
        'versions',
        'approvals',
        'journal',
        ['saveJournal', 'function'],
        'params',
        'policy',
        'layers',
        ['realm', 'text'],
      ],
    },
    { path: ['options', 'approvals'], kind: 'list' },
    {
      path: ['options', 'approvals', 0],
      kind: 'object',
      members: [
        ['findingId', 'text'],
        ['writesDigest', 'text'],
      ],
    },
    {
      path: ['options', 'journal'],
      kind: 'object',
      members: ['schema', 'entries'],
    },
    { path: ['options', 'journal', 'entries'], kind: 'list' },
    {
      path: ['options', 'journal', 'entries', 0],
      kind: 'object',
      members: [
        ['id', 'text'],
        ['run', 'text'],
        ['findingId', 'text'],
        ['check', 'text'],
        ['realm', 'text'],
        'subject',
        'status',
        'timestamp',
        ['credential', 'text'],
        'versions',
        'changes',
        ['reversible', 'boolean'],
      ],
    },
    {
      path: ['options', 'journal', 'entries', 0, 'subject'],
      kind: 'object',
      members: [
        ['type', 'text'],
        ['id', 'text'],
      ],
    },
    {
      path: ['options', 'journal', 'entries', 0, 'versions'],
      kind: 'object',
      members: [
        ['lib', 'text'],
        ['catalogue', 'text'],
      ],
    },
    { path: ['options', 'journal', 'entries', 0, 'changes'], kind: 'list' },
    {
      path: ['options', 'journal', 'entries', 0, 'changes', 0],
      kind: 'object',
      members: [
        ['path', 'text'],
        ['from', 'json'],
        ['to', 'json'],
      ],
    },
    { path: ['options', 'layers'], kind: 'list' },
    { path: ['options', 'versions'], kind: 'object', members: ['lib', 'cli'] },
    { path: ['options', 'policy'], kind: 'object' },
    { path: ['options', 'params'], kind: 'object' },
  ];
  const CASES = hostileCalls(goodCall, slots);

  /**
   * The forms that the call takes, and why: each is a form in which the input is
   * a value that the call is meant to take (a getter is read once, and what it
   * answered is used; an option that the options do not have themselves is an
   * option that was not given), never a form in which the caller reaches
   * something that was not handed over. Every other form is refused or has no
   * effect on what is written.
   */
  const TAKEN: readonly (readonly [RegExp, string])[] = [
    [
      /^(?!findings|options\.approvals).*as a getter that gives the good value$/,
      'a getter of data that is copied is read once, and the copy is used',
    ],
    [
      /^options: (journal|layers|params|policy|versions|realm) (that is missing|that Object\.prototype holds and the object lacks|that only the prototype of the object holds|that a getter of the class of the object holds|that is the good value and not enumerable)$/,
      'an option that the options do not have themselves is an option that was not given',
    ],
    [
      /^options: (journal|versions) that is null$|^options\.(journal|versions): null as the object$/,
      'null is a new journal, and the running version',
    ],
    [
      /^options: a Proxy with no traps as the object$/,
      'the options are read once, member by member, through the proxy',
    ],
    [
      /^options\.versions: cli (that is missing|that is null|that Object\.prototype holds and the object lacks|that only the prototype of the object holds|that a getter of the class of the object holds|that is the good value and not enumerable)$/,
      'the version of the command line is optional',
    ],
    [
      // a policy takes no key that is not its own, so an object with a member of the caller is refused there
      /^options\.(params|policy): (an object that only inherits its members|an instance of a class that has the members as getters)$|^options\.params: an object as the object$|^options: params that is an object$|^options\.params: an object that holds itself as the object$|^options: params that is an object that holds itself$/,
      'a record that holds no member of its own, or members that nothing reads',
    ],
    [
      /^options\.layers: ((?!a function|a symbol).* as the only entry of the list|a list as the list|a list that holds itself|a list whose first entry is a getter)$|^options: layers that is a list$/,
      'a list of layers: what is not a layer is a problem of the catalogue, and a check of a layer is never written',
    ],
    [
      /^options\.journal\.entries(\.0\.changes)?: a list whose first entry is a getter$/,
      'a getter of data that is copied is read once, and the copy is used',
    ],
  ];
  const takenBecause = (label: string): string | undefined =>
    TAKEN.find(([pattern]) => pattern.test(label))?.[1];

  it.each(CASES)('%s', async (label, make, inherited) => {
    probe = journalProbe(tenant);
    const frodo = tenant.frodo();
    const call = make() as ReturnType<typeof goodCall>;
    const outcome = await withPollutedPrototype(inherited?.() ?? {}, () =>
      frodo.security.mitigate
        .apply(call.findings as never, call.options as never)
        .then(
          (results) => ({ results }),
          (failure: unknown) => ({ failure })
        )
    );
    if (takenBecause(label)) {
      expect(outcome).not.toHaveProperty('failure');
      expect(
        (outcome as { results: { status: string }[] }).results.map(
          (result) => result.status
        )
      ).toEqual(['applied']);
      expect(putsOf()).toHaveLength(1);
      return;
    }
    if ('failure' in outcome) {
      // a call that cannot be read is refused before the first request, with a text that holds nothing the caller wrote
      expect(outcome.failure).toBeInstanceOf(FrodoError);
      expect(textsOfFailure(outcome.failure)).not.toContain(CALLER_SECRET);
      expect(tenant.requests).toEqual([]);
    } else {
      // the reasons and the paths of the results hold nothing that the caller wrote (the id of a finding is the caller's own)
      expect(
        JSON.stringify(
          outcome.results.map((result) => [result.reason, result.differences])
        )
      ).not.toContain(CALLER_SECRET);
      expect(outcome.results.map((result) => result.status)).not.toContain(
        'applied'
      );
    }
    expect(putsOf()).toHaveLength(0);
    expect(probe.calls).toHaveLength(0);
  });
});
