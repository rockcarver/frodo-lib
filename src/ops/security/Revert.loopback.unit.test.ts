/**
 * Run tests
 *
 *        npm run test:only Revert.loopback.unit
 *
 * Reverting what a journal records, through the facade, against a loopback
 * tenant that keeps the authentication settings of its realms and logs every
 * request. A journal is data that a caller hands back, so what an entry says
 * is never enough to write: the forged entries below must cause no request
 * that writes. No recording, no real tenant.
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
import { canonicalSecurityRealm } from './Baseline';
import { securityFindingDigest, securityFindingShortId } from './Evaluate';
import type { SecurityJournal, SecurityJournalEntry } from './Journal';
import { ALLOWED_SECURITY_WRITES } from './Writers';

const SECRET = 'placeholder-shared-secret-0008';
let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
});
afterEach(async () => tenant.close());

const putsOf = () =>
  tenant.requests.filter((request) => request.method === 'PUT');
const heldNow = (): Record<string, any> => structuredClone(tenant.held.alpha);

/** Apply the tree cookie flag through the facade, and keep the journal as the hook saw it last. */
async function applied() {
  const frodo = tenant.frodo();
  const prepared = await prepareFinding(frodo, TREE_COOKIE);
  const probe = journalProbe(tenant);
  const [result] = await frodo.security.mitigate.apply([prepared.finding], {
    versions: KIT_VERSIONS,
    approvals: [prepared.approval],
    saveJournal: probe.saveJournal,
  });
  expect(result.status).toBe('applied');
  const journal = probe.calls.at(-1)!.journal;
  const entry = journal.entries[0];
  const beforeRevert = tenant.requests.length;
  const revertProbe = journalProbe(tenant);
  const revert = (over: Record<string, unknown> = {}) =>
    frodo.security.mitigate.revert({
      journal,
      run: entry.run,
      saveJournal: revertProbe.saveJournal,
      ...over,
    } as never);
  return {
    frodo,
    journal,
    entry,
    finding: prepared.finding,
    probe: revertProbe,
    mark: beforeRevert,
    revert,
  };
}

/** An entry as a scan of another realm would have made it: its realm, its subject and the id of that finding. */
function inRealm(
  entry: SecurityJournalEntry,
  realm: string
): SecurityJournalEntry {
  const path = canonicalSecurityRealm(realm);
  const digest = securityFindingDigest({
    component: 'am',
    check: entry.check,
    realm: path,
    subjectType: entry.subject.type,
    subjectId: path,
  });
  return {
    ...entry,
    realm,
    findingId: securityFindingShortId('ATH', digest),
    subject: { type: entry.subject.type, id: path },
  };
}

/** A journal with entries, from a journal that has one. */
const journalWith = (...entries: SecurityJournalEntry[]): SecurityJournal => ({
  schema: 1,
  entries,
});

describe('an entry that was applied', () => {
  it('is written back with one request that holds the object as it is now with only that property set to what it was', async () => {
    const setup = await applied();
    // someone else changed another property since: it must be kept
    tenant.held.alpha.accountlockout.loginFailureCount = 9;
    const now = heldNow();
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      findingId: setup.finding.id,
      status: 'reverted',
    });
    expect(result.reason).toBeUndefined();
    expect(sinceMark(tenant, setup.mark)).toEqual([
      'info',
      'get',
      'put',
      'get',
    ]);
    const expected = structuredClone(now);
    expected.trees.authenticationTreeCookieHttpOnly = false;
    const { _rev, ...body } = expected;
    expect(putsOf().at(-1)!.body).toEqual(body);
    expect(tenant.held.alpha).toEqual({ ...body, _rev: `${_rev}+` });
    expect(tenant.held.alpha.accountlockout.loginFailureCount).toBe(9);
    expect(putsOf().at(-1)!.path).toBe(
      '/am/json/realms/root/realms/alpha/realm-config/authentication'
    );
  });

  it('is journaled before the request, as pending, and after it, as reverted, with who reverted it and when', async () => {
    const setup = await applied();
    setup.frodo.state.setServiceAccountId('service-account-2');
    const [result] = await setup.revert();
    expect(setup.probe.calls).toHaveLength(2);
    const [first, second] = setup.probe.calls;
    // the first call was made before the request that writes (the apply made one already)
    expect(first.puts).toBe(1);
    expect(first.journal.entries.map((entry) => entry.status)).toEqual([
      'pending',
    ]);
    expect(second.puts).toBe(2);
    const entry = second.journal.entries[0];
    expect(entry).toMatchObject({
      id: setup.entry.id,
      status: 'reverted',
      credential: 'service-account-1',
      revertedCredential: 'service-account-2',
      changes: setup.entry.changes,
    });
    expect(new Date(entry.revertedTimestamp as string).toISOString()).toBe(
      entry.revertedTimestamp
    );
    expect(result.entry).toEqual(entry);
    // a pending entry says nothing of the revert yet
    expect(first.journal.entries[0].revertedTimestamp).toBeUndefined();
  });

  it('is not written back twice', async () => {
    const setup = await applied();
    const [first] = await setup.revert();
    expect(first.status).toBe('reverted');
    const journal = setup.probe.calls.at(-1)!.journal;
    const mark = tenant.requests.length;
    const probe = journalProbe(tenant);
    const [second] = await setup.frodo.security.mitigate.revert({
      journal,
      run: setup.entry.run,
      saveJournal: probe.saveJournal,
    });
    expect(second).toMatchObject({
      status: 'refused',
      reason: 'The change was reverted already',
    });
    expect(sinceMark(tenant, mark)).toEqual([]);
    expect(probe.calls).toHaveLength(0);
  });

  it('is left as it is when the property is not what the entry says it was given', async () => {
    const setup = await applied();
    tenant.held.alpha.trees.authenticationTreeCookieHttpOnly = false;
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      status: 'changed',
      reason:
        'The property is not what it was after the write, so it is left as it is',
    });
    expect(result.entry?.status).toBe('applied');
    expect(sinceMark(tenant, setup.mark)).toEqual(['info', 'get']);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it('is left as it is when the property is not there any more', async () => {
    const setup = await applied();
    delete tenant.held.alpha.trees.authenticationTreeCookieHttpOnly;
    const [result] = await setup.revert();
    expect(result.status).toBe('changed');
    expect(putsOf()).toHaveLength(1);
  });

  it('is not given the old value when the source cannot be read', async () => {
    const setup = await applied();
    tenant.readFailure = { status: 500 };
    const [result] = await setup.revert();
    expect(result.status).toBe('unreadable');
    expect(result.reason).toBe(
      'The object could not be read, so nothing was written'
    );
    expect(putsOf()).toHaveLength(1);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it('keeps the journal that it was given as it was', async () => {
    const setup = await applied();
    const given = structuredClone(setup.journal);
    await setup.revert();
    expect(setup.journal).toEqual(given);
  });
});

describe('what selects the entries', () => {
  it('can be the run, the findings, or both', async () => {
    const setup = await applied();
    const other = {
      ...structuredClone(setup.entry),
      id: 'other',
      run: 'run-9',
      findingId: 'SEC-ATH-0000BBBB',
    };
    const journal = journalWith(setup.entry, other);
    const asked = async (selector: Record<string, unknown>) =>
      (
        await setup.frodo.security.mitigate.revert({
          journal,
          saveJournal: () => undefined,
          realm: 'bravo',
          ...selector,
        } as never)
      ).map((result) => result.findingId);
    // the realm that is asked for is not the realm of the entries: nothing is requested, and the results say which entries were chosen
    expect(await asked({ run: 'run-9' })).toEqual(['SEC-ATH-0000BBBB']);
    expect(await asked({ findingIds: [setup.entry.findingId] })).toEqual([
      setup.entry.findingId,
    ]);
    expect(
      await asked({ run: 'run-9', findingIds: [setup.entry.findingId] })
    ).toEqual([]);
    expect(
      await asked({ run: setup.entry.run, findingIds: [setup.entry.findingId] })
    ).toEqual([setup.entry.findingId]);
    expect(await asked({ run: 'no-such-run' })).toEqual([]);
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

  it('is an error when it names neither the run nor a finding, so that no call reverts a whole journal by leaving something out', async () => {
    const setup = await applied();
    await expect(setup.revert({ run: undefined })).rejects.toBeInstanceOf(
      FrodoError
    );
    await expect(
      setup.revert({ run: undefined, findingIds: [] })
    ).rejects.toThrow('Name the run or the findings');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });
});

describe('what is refused with no request that writes', () => {
  const base = async () => {
    const setup = await applied();
    return setup;
  };
  const revertOf = async (
    setup: Awaited<ReturnType<typeof applied>>,
    entry: SecurityJournalEntry,
    over: Record<string, unknown> = {}
  ) => {
    const [result] = await setup.frodo.security.mitigate.revert({
      journal: journalWith(entry),
      findingIds: [entry.findingId],
      saveJournal: setup.probe.saveJournal,
      ...over,
    } as never);
    return result;
  };

  describe('when the entry is not one that can be reverted', () => {
    it.each([
      ['pending', { status: 'pending' }, 'What the write did is not known'],
      ['failed', { status: 'failed' }, 'The write did not change anything'],
      [
        'unexpected',
        { status: 'unexpected' },
        'The write was not read back as expected',
      ],
      [
        'not reversible',
        { reversible: false },
        'The mitigation of this entry cannot be reverted',
      ],
    ])('as it is %s', async (_what, over, reason) => {
      const setup = await base();
      const result = await revertOf(setup, {
        ...setup.entry,
        ...over,
      } as never);
      expect(result).toMatchObject({ status: 'refused', reason });
      expect(result.entry).toMatchObject(over);
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(setup.probe.calls).toHaveLength(0);
    });
  });

  describe('when the entry was forged or edited', () => {
    const live = (path: string, value: unknown) => {
      // the live value is made to be the value that the forged entry says was given, so that only the list can stop it
      const keys = path.split('.');
      let holder: any = tenant.held.alpha;
      for (const key of keys.slice(0, -1)) holder = holder[key];
      holder[keys.at(-1)!] = value;
    };
    it.each<[string, Partial<SecurityJournalEntry>, () => void]>([
      [
        'another check of the library',
        {
          check: LOCKOUT,
          changes: [
            {
              path: 'accountlockout.loginFailureLockoutMode',
              from: false,
              to: true,
            },
          ],
        },
        () => live('accountlockout.loginFailureLockoutMode', true),
      ],
      [
        'another path',
        {
          changes: [
            { path: 'accountlockout.loginFailureCount', from: 5, to: 10 },
          ],
        },
        () => live('accountlockout.loginFailureCount', 10),
      ],
      [
        'another path on the safe list of the source',
        {
          changes: [{ path: 'security.keyAlias', from: 'x', to: 'alias-one' }],
        },
        () => undefined,
      ],
      [
        'another value that the property had',
        { changes: [{ path: COOKIE_PATH, from: 'false', to: true }] },
        () => undefined,
      ],
      [
        'another value that the property was given',
        { changes: [{ path: COOKIE_PATH, from: false, to: 'yes' }] },
        () => live(COOKIE_PATH, 'yes'),
      ],
      [
        'the values the other way round',
        { changes: [{ path: COOKIE_PATH, from: true, to: false }] },
        () => live(COOKIE_PATH, false),
      ],
      [
        'one change more than the row',
        {
          changes: [
            { path: COOKIE_PATH, from: false, to: true },
            { path: 'accountlockout.loginFailureCount', from: 1, to: 5 },
          ],
        },
        () => undefined,
      ],
      [
        'a check of a customer layer, which the catalogue of the library does not have',
        { check: 'xx.cookie' },
        () => undefined,
      ],
      [
        'a check that no catalogue has',
        { check: 'nothing.at.all' },
        () => undefined,
      ],
    ])(
      'with %s: nothing is requested, and the property is not written',
      async (_what, over, arrange) => {
        const setup = await base();
        arrange();
        const before = heldNow();
        const result = await revertOf(setup, {
          ...setup.entry,
          ...over,
        } as never);
        expect(result.status).toBe('refused');
        expect(sinceMark(tenant, setup.mark)).toEqual([]);
        expect(tenant.held.alpha).toEqual(before);
        expect(setup.probe.calls).toHaveLength(0);
      }
    );

    it('with no change at all: the journal is not usable, which is an error before anything is requested', async () => {
      const setup = await base();
      await expect(
        revertOf(setup, { ...setup.entry, changes: [] })
      ).rejects.toThrow('has no usable changes');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    });

    it('with a subject of another source: it is not the subject of the check, so nothing is requested', async () => {
      const setup = await base();
      const result = await revertOf(setup, {
        ...setup.entry,
        subject: { type: 'oauth2-clients', id: 'client-1' },
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toContain('finding id');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    });

    it('with another realm, when the call is for a realm: nothing is requested', async () => {
      const setup = await base();
      tenant.held.bravo = authenticationSettings(true);
      const result = await revertOf(
        setup,
        { ...setup.entry, realm: '/bravo' },
        { realm: 'alpha' }
      );
      expect(result).toMatchObject({
        status: 'refused',
        reason: 'The entry is of another realm than the one asked for',
      });
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(tenant.held.bravo.trees.authenticationTreeCookieHttpOnly).toBe(
        true
      );
    });

    it.each(['/bravo', 'bravo', ' bravo ', '/bravo/'])(
      'with the realm %j and no realm option: the realm of the call is the default realm, so nothing is requested and the other realm is not written',
      async (realm) => {
        const setup = await base();
        tenant.held.bravo = authenticationSettings(true);
        const before = structuredClone(tenant.held);
        const result = await revertOf(setup, { ...setup.entry, realm });
        expect(result).toMatchObject({
          status: 'refused',
          reason: 'The entry is of another realm than the one asked for',
        });
        expect(sinceMark(tenant, setup.mark)).toEqual([]);
        expect(tenant.held).toEqual(before);
        expect(setup.probe.calls).toHaveLength(0);
      }
    );

    it('with the entry of one realm copied to another, when the call is for that realm: the finding id is not that of the realm, so nothing is requested', async () => {
      const setup = await base();
      tenant.held.bravo = authenticationSettings(true);
      const before = structuredClone(tenant.held);
      const result = await revertOf(
        setup,
        {
          ...setup.entry,
          realm: '/bravo',
          subject: { type: 'authn-settings', id: '/bravo' },
        },
        { realm: 'bravo' }
      );
      expect(result.status).toBe('refused');
      expect(result.reason).toContain('finding id');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
      expect(tenant.held).toEqual(before);
    });

    it('with the entry of another realm than the default one, when the call is for that realm: that realm is written, and only that one', async () => {
      const setup = await base();
      tenant.held.bravo = authenticationSettings(true);
      const alpha = heldNow();
      const result = await revertOf(setup, inRealm(setup.entry, '/bravo'), {
        realm: 'bravo',
      });
      expect(result.status).toBe('reverted');
      expect(putsOf().at(-1)!.path).toBe(
        '/am/json/realms/root/realms/bravo/realm-config/authentication'
      );
      expect(tenant.held.bravo.trees.authenticationTreeCookieHttpOnly).toBe(
        false
      );
      expect(tenant.held.alpha).toEqual(alpha);
    });

    it.each(['alpha', ' alpha ', '/alpha/', 'alpha/'])(
      'with the realm %j of an entry, which is the default realm spelled another way: the entry is reverted in that realm and in no other',
      async (realm) => {
        const setup = await base();
        tenant.held.bravo = authenticationSettings(true);
        const bravo = structuredClone(tenant.held.bravo);
        const result = await revertOf(setup, { ...setup.entry, realm });
        expect(result.status).toBe('reverted');
        expect(sinceMark(tenant, setup.mark)).toEqual([
          'info',
          'get',
          'put',
          'get',
        ]);
        expect(putsOf().at(-1)!.path).toBe(
          '/am/json/realms/root/realms/alpha/realm-config/authentication'
        );
        expect(tenant.held.bravo).toEqual(bravo);
        // the entry stays as it was written
        expect(result.entry?.realm).toBe(realm);
      }
    );

    it.each([' bravo ', 'bravo', '/bravo/', 'bravo/'])(
      'with the realm %j of an entry and the realm bravo asked for: every request is made for the realm in its one form',
      async (realm) => {
        const setup = await base();
        tenant.held.bravo = authenticationSettings(true);
        const alpha = heldNow();
        const result = await revertOf(setup, inRealm(setup.entry, realm), {
          realm: 'bravo',
        });
        expect(result.status).toBe('reverted');
        const paths = tenant.requests
          .slice(setup.mark)
          .map((request) => request.path);
        expect(paths).toEqual([
          '/environment/info',
          '/am/json/realms/root/realms/bravo/realm-config/authentication',
          '/am/json/realms/root/realms/bravo/realm-config/authentication',
          '/am/json/realms/root/realms/bravo/realm-config/authentication',
        ]);
        expect(tenant.held.bravo.trees.authenticationTreeCookieHttpOnly).toBe(
          false
        );
        expect(tenant.held.alpha).toEqual(alpha);
      }
    );

    it('with a realm that the tenant does not have, when the call is for that realm: no request that writes', async () => {
      const setup = await base();
      const result = await revertOf(setup, inRealm(setup.entry, '/nowhere'), {
        realm: 'nowhere',
      });
      expect(result.status).toBe('unreadable');
      expect(putsOf()).toHaveLength(1);
    });

    it('with the root realm, which has no authentication settings in a Cloud tenant: no request that writes', async () => {
      const setup = await base();
      const result = await revertOf(setup, { ...setup.entry, realm: '/' });
      expect(['unreadable', 'refused']).toContain(result.status);
      expect(putsOf()).toHaveLength(1);
    });
  });

  describe('when the realm is the one the call is for', () => {
    it.each(['alpha', '/alpha', '/alpha/'])('as %s', async (realm) => {
      const setup = await base();
      const [result] = await setup.revert({ realm });
      expect(result.status).toBe('reverted');
    });
  });

  describe('when the environment does not take a change', () => {
    it.each([
      ['locked', { answer: { ...OPEN_ENVIRONMENT, locked: true } }],
      ['immutable', { answer: { ...OPEN_ENVIRONMENT, immutable: true } }],
      ['not answering', { status: 403 }],
    ] as const)('as it is %s', async (_what, info) => {
      const setup = await base();
      tenant.info = info as never;
      const [result] = await setup.revert();
      expect(result.status).toBe('refused');
      expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
      expect(putsOf()).toHaveLength(1);
      expect(setup.probe.calls).toHaveLength(0);
    });

    it.each(['forgeops', 'classic'] as const)(
      'as the deployment is %s: nothing is requested at all',
      async (deployment) => {
        const setup = await base();
        const other = tenant.frodo({ deployment: deployment as never });
        const [result] = await other.security.mitigate.revert({
          journal: setup.journal,
          run: setup.entry.run,
          realm: 'alpha',
          saveJournal: () => undefined,
        });
        expect(result.status).toBe('refused');
        expect(result.reason).toBe(
          'The change has not been shown to work on this type of deployment'
        );
        expect(sinceMark(tenant, setup.mark)).toEqual([]);
      }
    );

    it('asks again for every call', async () => {
      const setup = await base();
      await setup.revert();
      expect(tenant.count('GET', '/environment/info')).toBe(2);
    });
  });

  it('as there is no identity of the credential to record', async () => {
    const setup = await base();
    setup.frodo.state.setServiceAccountId('');
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'There is no identity of the credential to record',
    });
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });
});

describe('what the read-back says of a revert', () => {
  it('is unexpected, and put right by nobody, when the platform stores something else, and the entries after it are skipped', async () => {
    const setup = await applied();
    const second: SecurityJournalEntry = {
      ...structuredClone(setup.entry),
      id: 'second',
      findingId: 'SEC-ATH-0000CCCC',
    };
    tenant.writes.push({ stored: (body) => ({ ...body, added: 1 }) });
    const results = await setup.frodo.security.mitigate.revert({
      journal: journalWith(setup.entry, second),
      findingIds: [setup.entry.findingId, second.findingId],
      saveJournal: setup.probe.saveJournal,
    });
    expect(results.map((result) => result.status)).toEqual([
      'unexpected',
      'skipped',
    ]);
    expect(results[0].differences).toEqual(['added']);
    expect(results[0].entry?.status).toBe('unexpected');
    expect(results[1].reason).toBe('An earlier finding stopped the run');
    expect(putsOf()).toHaveLength(2);
    expect(sinceMark(tenant, setup.mark)).toEqual([
      'info',
      'get',
      'put',
      'get',
    ]);
  });

  it('is unexpected when the platform ignores the request', async () => {
    const setup = await applied();
    tenant.writes.push({ ignore: true });
    const [result] = await setup.revert();
    expect(result.status).toBe('unexpected');
    expect(result.differences).toEqual([COOKIE_PATH]);
  });

  it('gives what the platform said in the reason of a failed revert', async () => {
    const setup = await applied();
    tenant.writes.push({
      status: 400,
      message: 'Invalid attribute specified.',
    });
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      status: 'failed',
      reason:
        'The platform did not take the change (HTTP 400: Invalid attribute specified)',
    });
  });

  it('is failed, and the entry is what it was, when the platform refuses and nothing changed', async () => {
    const setup = await applied();
    tenant.writes.push({ status: 500 });
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      status: 'failed',
      reason: 'The platform did not take the change (HTTP 500: No)',
    });
    expect(result.entry).toEqual(setup.entry);
    expect(
      setup.probe.calls.map((call) => call.journal.entries[0].status)
    ).toEqual(['pending', 'applied']);
    // so the entry can be reverted again
    const journal = setup.probe.calls.at(-1)!.journal;
    const [again] = await setup.frodo.security.mitigate.revert({
      journal,
      run: setup.entry.run,
      saveJournal: () => undefined,
    });
    expect(again.status).toBe('reverted');
  });

  it('is reverted, with the reason, when the request failed and the read-back shows the change', async () => {
    const setup = await applied();
    tenant.writes.push({ status: 500, storeAnyway: true });
    const [result] = await setup.revert();
    expect(result).toMatchObject({
      status: 'reverted',
      reason: 'The request failed, but the read-back shows the change',
    });
  });

  it('is unexpected when the request failed and the read-back shows something else than the change', async () => {
    const setup = await applied();
    tenant.writes.push({
      status: 500,
      storeAnyway: true,
      stored: (body) => ({ ...body, added: 1 }),
    });
    const [result] = await setup.revert();
    expect(result.status).toBe('unexpected');
    expect(result.differences).toEqual(['added']);
  });

  it('is unreadable, with the entry left pending, when the read-back cannot be made', async () => {
    const setup = await applied();
    tenant.beforeWrite = () => {
      tenant.readFailure = { status: 500 };
    };
    const [result] = await setup.revert();
    expect(result.status).toBe('unreadable');
    expect(result.entry?.status).toBe('pending');
    expect(setup.probe.calls).toHaveLength(1);
  });

  it('is refused, and the entry is what it was, when the hook rejects before the request', async () => {
    const setup = await applied();
    const [result] = await setup.revert({
      saveJournal: async () => {
        throw new Error(SECRET);
      },
    });
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'The journal could not be saved, so nothing was written',
    });
    expect(result.entry).toEqual(setup.entry);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(putsOf()).toHaveLength(1);
  });

  it('keeps the result of the write and says so when the hook fails after it', async () => {
    const setup = await applied();
    let calls = 0;
    const [result] = await setup.revert({
      saveJournal: () => {
        if (++calls === 2) throw new Error('disk full');
      },
    });
    expect(result.status).toBe('reverted');
    expect(result.reason).toBe(
      'The journal could not be saved with how the write went'
    );
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(
      false
    );
  });
});

describe('the seams that only a test has', () => {
  it('are not options of the facade: a locked tenant stays locked, and the clock, the ids and the writer are the real ones', async () => {
    const calls: string[] = [];
    const seams = {
      allowed: [],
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
    };
    const setup = await applied();
    tenant.info = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
    const [refused] = await setup.revert(seams);
    expect(refused.status).toBe('refused');
    expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
    tenant.info = { answer: OPEN_ENVIRONMENT };
    const [reverted] = await setup.frodo.security.mitigate.revert({
      journal: setup.journal,
      run: setup.entry.run,
      saveJournal: setup.probe.saveJournal,
      ...seams,
    } as never);
    expect(reverted.status).toBe('reverted');
    expect(
      Date.parse(reverted.entry?.revertedTimestamp as string)
    ).toBeGreaterThan(Date.now() - 60_000);
    expect(calls).toEqual([]);
    expect(setup.frodo.security.mitigate.revert.length).toBeLessThanOrEqual(1);
  });
});

describe('what a caller cannot replace', () => {
  it('ignores a state member of the options: the call is made on the connection it was made on', async () => {
    const setup = await applied();
    const [result] = await setup.revert({ state: null });
    expect(result.status).toBe('reverted');
    expect(putsOf()).toHaveLength(2);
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
          return authenticationSettings(true);
        },
        refuse: () => undefined,
        write: async () => {
          calls.push('write');
        },
      },
    };
  };

  it('does not open a tenant that is locked: the environment is the one of the tenant', async () => {
    const setup = await applied();
    tenant.info = { answer: { ...OPEN_ENVIRONMENT, locked: true } };
    const [result] = await withPollutedPrototype(
      { readEnvInfo: async () => ({ immutable: false, locked: false }) },
      () => setup.revert()
    );
    expect(result.status).toBe('refused');
    expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
    expect(putsOf()).toHaveLength(1);
    expect(setup.probe.calls).toHaveLength(0);
  });

  it.each([
    ['locked', { answer: { ...OPEN_ENVIRONMENT, locked: true } }],
    ['immutable', { answer: { ...OPEN_ENVIRONMENT, immutable: true } }],
  ] as [string, LoopbackInfo][])(
    'keeps a tenant that is %s closed, whatever a reason on the prototype says: no value of it is an answer of the environment',
    async (_what, info) => {
      for (const reason of [false, 0, '', null, true, 'open', {}]) {
        const setup = await applied();
        tenant.info = info;
        const puts = putsOf().length;
        const [result] = await withPollutedPrototype({ reason }, () =>
          setup.revert()
        );
        expect(result.status).toBe('refused');
        // the environment was asked, and nothing else
        expect(sinceMark(tenant, setup.mark)).toEqual(['info']);
        expect(putsOf()).toHaveLength(puts);
        expect(setup.probe.calls).toHaveLength(0);
        tenant.info = { answer: OPEN_ENVIRONMENT };
        tenant.held.alpha = authenticationSettings(false);
        tenant.requests.length = 0;
      }
    }
  );

  it.each([
    ['layers', 5],
    ['layers', ['not a layer']],
    ['versions', { lib: '0.0.1' }],
    ['versions', 5],
    ['policy', { session: { maxIdleMinutes: 'x' } }],
    ['policy', 5],
    ['allowCustomMitigations', true],
  ] as [string, unknown][])(
    'does not read the option %s of the preparation from the prototype: a revert has none',
    async (name, value) => {
      const setup = await applied();
      const [result] = await withPollutedPrototype({ [name]: value }, () =>
        setup.revert()
      );
      expect(result.status).toBe('reverted');
      expect(putsOf()).toHaveLength(2);
    }
  );

  it('does not put another check on the list: an entry of a check that is not on the list stays refused', async () => {
    const setup = await applied();
    tenant.held.alpha.accountlockout.loginFailureLockoutMode = true;
    const forged = {
      ...setup.entry,
      check: LOCKOUT,
      changes: [{ path: LOCKOUT_PATH, from: false, to: true }],
    };
    const [result] = await withPollutedPrototype(
      {
        allowed: [
          ...ALLOWED_SECURITY_WRITES,
          { check: LOCKOUT, path: LOCKOUT_PATH, from: false, to: true },
        ],
      },
      () =>
        setup.frodo.security.mitigate.revert({
          journal: journalWith(forged),
          run: forged.run,
          saveJournal: setup.probe.saveJournal,
        })
    );
    expect(result.status).toBe('refused');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
    expect(putsOf()).toHaveLength(1);
  });

  it('does not choose the writer: the request is made by the writer of the library', async () => {
    const spy = spyWriter();
    const setup = await applied();
    const [result] = await withPollutedPrototype(
      { writerFor: () => spy.writer },
      () => setup.revert()
    );
    expect(result.status).toBe('reverted');
    expect(putsOf()).toHaveLength(2);
    expect(spy.calls).toEqual([]);
  });

  it('does not set the clock: the time of the revert is now', async () => {
    const setup = await applied();
    const [result] = await withPollutedPrototype(
      { now: () => new Date('1999-01-01T00:00:00.000Z') },
      () => setup.revert()
    );
    expect(result.status).toBe('reverted');
    expect(
      Date.parse(result.entry?.revertedTimestamp as string)
    ).toBeGreaterThan(Date.now() - 60_000);
  });

  it('does not supply the options of a call that the caller left out: no run, hook or realm come from the prototype', async () => {
    const setup = await applied();
    await expect(
      withPollutedPrototype(
        { run: setup.entry.run, saveJournal: setup.probe.saveJournal },
        () =>
          setup.frodo.security.mitigate.revert({
            journal: setup.journal,
            saveJournal: () => undefined,
          })
      )
    ).rejects.toThrow('Name the run or the findings');
    await expect(
      withPollutedPrototype({ saveJournal: setup.probe.saveJournal }, () =>
        setup.frodo.security.mitigate.revert({
          journal: setup.journal,
          run: setup.entry.run,
        } as never)
      )
    ).rejects.toThrow('A journal hook (saveJournal) is required');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
    expect(setup.probe.calls).toHaveLength(0);
  });
});

describe('the arguments of revert', () => {
  it.each([
    [
      'no hook',
      { saveJournal: undefined },
      'A journal hook (saveJournal) is required',
    ],
    [
      'a journal that is not one',
      { journal: 'journal' },
      'The security journal is not an object',
    ],
    [
      'a journal of another schema',
      { journal: { schema: 2, entries: [] } },
      'Unsupported security journal schema',
    ],
  ])(
    'refuses %s with an error and no request',
    async (_what, over, message) => {
      const setup = await applied();
      await expect(setup.revert(over)).rejects.toThrow(message);
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    }
  );

  it('refuses a journal that cannot be read, with a fixed message', async () => {
    const setup = await applied();
    const failure = await setup
      .revert({
        journal: new Proxy(
          {},
          {
            get() {
              throw new Error(SECRET);
            },
          }
        ),
      })
      .then(
        () => undefined,
        (error: unknown) => error as FrodoError
      );
    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure?.message).toBe('The security journal cannot be read');
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

  it('refuses a selector that cannot be read, with a fixed message', async () => {
    const setup = await applied();
    await expect(
      setup.revert({
        findingIds: new Proxy([], {
          get() {
            throw new Error(SECRET);
          },
        }),
      })
    ).rejects.toThrow('The selector cannot be read');
  });

  it('refuses options that cannot be read (a getter that throws, a proxy that throws), with a fixed text and no request', async () => {
    const setup = await applied();
    const fixed = {
      journal: setup.journal,
      run: setup.entry.run,
      saveJournal: setup.probe.saveJournal,
    };
    const withGetter = Object.defineProperty({ ...fixed }, 'realm', {
      enumerable: true,
      get(): never {
        throw new Error(SECRET);
      },
    });
    const hostile = [
      withGetter,
      ...['ownKeys', 'get', 'getOwnPropertyDescriptor'].map(
        (trap) =>
          new Proxy(
            { ...fixed },
            {
              [trap]() {
                throw new Error(SECRET);
              },
            }
          )
      ),
    ];
    for (const options of hostile) {
      const failure = await setup.frodo.security.mitigate
        .revert(options as never)
        .then(
          () => undefined,
          (error: unknown) => error as FrodoError
        );
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure?.message).toBe('The options cannot be read');
      expect(failure?.originalErrors ?? []).toHaveLength(0);
    }
    expect(sinceMark(tenant, setup.mark)).toEqual([]);
  });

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
      const setup = await applied();
      const failure = await setup.revert({ realm }).then(
        () => undefined,
        (error: unknown) => error as FrodoError
      );
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure?.message).toBe('The realm is not a realm name');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    }
  );

  it.each([
    'bravo?x=1',
    'bravo#',
    '%2e%2e/bravo',
    'alpha/../bravo',
    'bravo/realms/x',
    'a b',
    '..',
    'a\\b',
  ])(
    'refuses a journal with an entry of the realm %j, which is not a realm name, with an error and no request',
    async (realm) => {
      const setup = await applied();
      await expect(
        setup.frodo.security.mitigate.revert({
          journal: journalWith({ ...setup.entry, realm }),
          run: setup.entry.run,
          saveJournal: setup.probe.saveJournal,
        })
      ).rejects.toThrow('has no usable realm');
      expect(sinceMark(tenant, setup.mark)).toEqual([]);
    }
  );
});

describe('hostile input to revert', () => {
  /** What every call is made from: the entry of a write that was made. */
  let entry: SecurityJournalEntry;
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
      entry = result.entry as SecurityJournalEntry;
    } finally {
      await first.close();
    }
  });

  /** A good call, with every input that the caller controls in its place. */
  const goodCall = () => ({
    options: {
      journal: journalWith(structuredClone(entry)),
      run: entry.run,
      findingIds: [entry.findingId],
      realm: 'alpha',
      saveJournal: probe.saveJournal,
    } as Record<string, unknown>,
  });

  const slots: HostileSlot[] = [
    {
      path: ['options'],
      kind: 'object',
      members: [
        'journal',
        ['run', 'text'],
        'findingIds',
        ['realm', 'text'],
        ['saveJournal', 'function'],
      ],
    },
    { path: ['options', 'findingIds'], kind: 'list' },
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
  ];
  const CASES = hostileCalls(goodCall, slots);

  /** The forms that the call takes, and why: see the same table of apply. */
  const TAKEN: readonly (readonly [RegExp, string])[] = [
    [
      /as a getter that gives the good value$/,
      'a getter of data that is copied is read once, and the copy is used',
    ],
    [
      /^options: (run|findingIds|realm) (that is missing|that Object\.prototype holds and the object lacks|that only the prototype of the object holds|that a getter of the class of the object holds|that is the good value and not enumerable)$/,
      'an option that the options do not have themselves is an option that was not given, and the other selector or the default realm is used',
    ],
    [
      /^options: a Proxy with no traps as the object$/,
      'the options are read once, member by member, through the proxy',
    ],
    [
      /^options\.(findingIds|journal\.entries(\.0\.changes)?): a list whose first entry is a getter$/,
      'a getter of data that is copied is read once, and the copy is used',
    ],
  ];
  const takenBecause = (label: string): string | undefined =>
    TAKEN.find(([pattern]) => pattern.test(label))?.[1];

  it.each(CASES)('%s', async (label, make, inherited) => {
    probe = journalProbe(tenant);
    tenant.held.alpha = authenticationSettings(true);
    const frodo = tenant.frodo();
    const call = make() as ReturnType<typeof goodCall>;
    const outcome = await withPollutedPrototype(inherited?.() ?? {}, () =>
      frodo.security.mitigate.revert(call.options as never).then(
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
      ).toEqual(['reverted']);
      expect(putsOf()).toHaveLength(1);
      return;
    }
    if ('failure' in outcome) {
      // a call that cannot be read is refused before the first request, with a text that holds nothing the caller wrote
      expect(outcome.failure).toBeInstanceOf(FrodoError);
      expect(textsOfFailure(outcome.failure)).not.toContain(CALLER_SECRET);
      expect(tenant.requests).toEqual([]);
    } else {
      expect(
        JSON.stringify(
          outcome.results.map((result) => [result.reason, result.differences])
        )
      ).not.toContain(CALLER_SECRET);
      expect(outcome.results.map((result) => result.status)).not.toContain(
        'reverted'
      );
    }
    expect(putsOf()).toHaveLength(0);
    expect(probe.calls).toHaveLength(0);
  });
});
