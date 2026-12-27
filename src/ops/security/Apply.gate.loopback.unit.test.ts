/**
 * Run tests
 *
 *        npm run test:only Apply.gate.loopback.unit
 *
 * The gate of the three types of deployment, on the one write that the library
 * has, against a loopback tenant that logs every request. The library's own
 * list names a Cloud tenant only, so a ForgeOps or Classic deployment is shown
 * to be refused with it, and what the gate does for them is shown with a list
 * that a test gives, which only the seam of the tests can do. No recording, no
 * real tenant.
 */
import type { Frodo } from '../../lib/FrodoLib';
import {
  journalProbe,
  KIT_VERSIONS,
  OPEN_ENVIRONMENT,
  prepareFinding,
  sinceMark,
  startSecurityLoopback,
  TREE_COOKIE,
  withPollutedPrototype,
  type LoopbackInfo,
  type SecurityLoopback,
} from '../../test/utils/SecurityLoopbackKit';
import type { SecurityWriteInternals } from './Apply';
import { SECURITY_UNREPORTED_WRITABILITY_SENTENCE } from './Environment';
import type { SecurityJournal } from './Journal';
import { applyMitigation, revertMitigation } from './SecurityOps';
import { ALLOWED_SECURITY_WRITES, type SecurityAllowedWrite } from './Writers';

const NOT_SHOWN =
  'The change has not been shown to work on this type of deployment';
const CLOUD_ANSWER =
  'The deployment answers as a Cloud tenant but is connected as another type: connect again';
const NOT_SUPPORTED =
  'The library makes direct changes to a Cloud, ForgeOps or Classic deployment only';
const NOT_APPROVED = 'What would be written is not what was approved';

/** The row of the list, named for every type of deployment: what a test needs to reach the rest of the gate. */
const EVERYWHERE: SecurityAllowedWrite = {
  ...ALLOWED_SECURITY_WRITES[0],
  deployments: ['cloud', 'forgeops', 'classic'],
};
const OTHERS = ['forgeops', 'classic'] as const;
type Other = (typeof OTHERS)[number];

/** What a deployment answers when it has no environment information. */
const NOT_THERE: LoopbackInfo = { status: 404, body: { code: 404 } };

let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback({ info: NOT_THERE });
});
afterEach(async () => tenant.close());

const putsOf = () =>
  tenant.requests.filter((request) => request.method === 'PUT');

/** A finding, its plan and its approval, as a person on a connection of this type would have them. */
async function preparedOn(deployment: 'cloud' | Other) {
  const frodo = tenant.frodo({ deployment });
  return { frodo, ...(await prepareFinding(frodo, TREE_COOKIE)) };
}

async function applyOn(
  frodo: Frodo,
  prepared: Awaited<ReturnType<typeof preparedOn>>,
  internals?: SecurityWriteInternals
) {
  const probe = journalProbe(tenant);
  const mark = tenant.requests.length;
  const [result] = await applyMitigation(
    {
      findings: [prepared.finding],
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: probe.saveJournal,
      state: frodo.state,
    },
    internals
  );
  return { result, probe, seen: sinceMark(tenant, mark) };
}

const confirmations = (plan: {
  report?: { preconditions?: { kind: string; message: string }[] };
}) =>
  (plan.report?.preconditions ?? [])
    .filter((precondition) => precondition.kind === 'confirm')
    .map((precondition) => precondition.message);

describe('the plan', () => {
  it.each(OTHERS)(
    'for a %s connection holds the sentence after those of the check, and asks the environment nothing',
    async (deployment) => {
      const { plan } = await preparedOn(deployment);
      expect(plan.status).toBe('ready');
      const messages = confirmations(plan);
      expect(messages[messages.length - 1]).toBe(
        SECURITY_UNREPORTED_WRITABILITY_SENTENCE
      );
      expect(messages).toHaveLength(2);
      expect(tenant.count('GET', '/environment/info')).toBe(0);
    }
  );

  it('for a Cloud connection holds no such sentence and asks the environment nothing', async () => {
    const { plan } = await preparedOn('cloud');
    expect(plan.status).toBe('ready');
    expect(confirmations(plan)).not.toContain(
      SECURITY_UNREPORTED_WRITABILITY_SENTENCE
    );
    expect(tenant.count('GET', '/environment/info')).toBe(0);
  });

  it('binds the sentence into the digest: a plan of a Cloud tenant and one of another type have another digest', async () => {
    const cloud = await preparedOn('cloud');
    const classic = await preparedOn('classic');
    const forgeops = await preparedOn('forgeops');
    expect(classic.plan.writesDigest).not.toBe(cloud.plan.writesDigest);
    expect(forgeops.plan.writesDigest).toBe(classic.plan.writesDigest);
  });
});

describe('with the list of the library, which names a Cloud tenant only', () => {
  it.each(OTHERS)(
    'a change of a %s deployment is refused and nothing at all is requested',
    async (deployment) => {
      const prepared = await preparedOn(deployment);
      const { result, seen, probe } = await applyOn(prepared.frodo, prepared);
      expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
      expect(seen).toEqual([]);
      expect(probe.calls).toHaveLength(0);
    }
  );

  it('has every row named for a Cloud tenant alone: a type joins a row only when its record is accepted and the write is shown on it', () => {
    for (const row of ALLOWED_SECURITY_WRITES)
      expect(row.deployments ?? ['cloud']).toEqual(['cloud']);
  });

  it('is not widened by a polluted Object.prototype', async () => {
    const prepared = await preparedOn('classic');
    const { result, seen } = await withPollutedPrototype(
      { deployments: ['classic', 'cloud', 'forgeops'] },
      () => applyOn(prepared.frodo, prepared)
    );
    expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
    expect(seen).toEqual([]);
  });
});

describe.each(OTHERS)('a %s deployment with a row that names it', (other) => {
  const internals: SecurityWriteInternals = { allowed: [EVERYWHERE] };

  it.each<[string, LoopbackInfo]>([
    ['no environment information (404)', NOT_THERE],
    ['a refusal of the request (403)', { status: 403 }],
    ['a failure (500)', { status: 500 }],
    ['a page of a web server', { text: '<html>login</html>' }],
    ['an answer that says nothing of the environment', { answer: {} }],
  ])(
    'is written when the answer is %s: after the environment is asked, with the journal and the read-back',
    async (_what, info) => {
      const prepared = await preparedOn(other);
      tenant.info = info;
      const { result, seen, probe } = await applyOn(
        prepared.frodo,
        prepared,
        internals
      );
      expect(result.status).toBe('applied');
      expect(seen).toEqual(['info', 'get', 'put', 'get']);
      expect(probe.calls).toHaveLength(2);
      expect(
        (tenant.held.alpha.trees as Record<string, unknown>)
          .authenticationTreeCookieHttpOnly
      ).toBe(true);
    }
  );

  it.each<[string, LoopbackInfo]>([
    ['an open Cloud tenant', { answer: OPEN_ENVIRONMENT }],
    [
      'an immutable Cloud tenant',
      { answer: { ...OPEN_ENVIRONMENT, immutable: true } },
    ],
    ['a locked answer alone', { answer: { locked: true } }],
  ])(
    'is refused when the environment answers as %s: nothing is written or journaled',
    async (_what, info) => {
      const prepared = await preparedOn(other);
      tenant.info = info;
      const { result, seen, probe } = await applyOn(
        prepared.frodo,
        prepared,
        internals
      );
      expect(result).toMatchObject({
        status: 'refused',
        reason: CLOUD_ANSWER,
      });
      expect(seen).toEqual(['info']);
      expect(probe.calls).toHaveLength(0);
      expect(putsOf()).toHaveLength(0);
    }
  );

  it('asks the environment again for every call: an environment that answers as a Cloud tenant later is refused', async () => {
    const prepared = await preparedOn(other);
    const first = await applyOn(prepared.frodo, prepared, internals);
    expect(first.result.status).toBe('applied');
    (
      tenant.held.alpha.trees as Record<string, unknown>
    ).authenticationTreeCookieHttpOnly = false;
    tenant.info = { answer: OPEN_ENVIRONMENT };
    const second = await applyOn(prepared.frodo, prepared, internals);
    expect(second.result).toMatchObject({
      status: 'refused',
      reason: CLOUD_ANSWER,
    });
    expect(putsOf()).toHaveLength(1);
  });

  it('refuses the approval of a plan that was made without the sentence', async () => {
    const cloud = await preparedOn('cloud');
    const prepared = await preparedOn(other);
    const { result, seen } = await applyOn(
      prepared.frodo,
      { ...prepared, approval: cloud.approval },
      internals
    );
    expect(result).toMatchObject({ status: 'refused', reason: NOT_APPROVED });
    expect(seen).toEqual(['info', 'get']);
    expect(putsOf()).toHaveLength(0);
  });

  it('is refused with no request for a row that names the other type only', async () => {
    const prepared = await preparedOn(other);
    const theOther = other === 'classic' ? 'forgeops' : 'classic';
    const { result, seen } = await applyOn(prepared.frodo, prepared, {
      allowed: [{ ...EVERYWHERE, deployments: ['cloud', theOther] }],
    });
    expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
    expect(seen).toEqual([]);
  });
});

describe('the types that a row names', () => {
  it('a Cloud connection is refused with no request for a row that names another type only', async () => {
    const prepared = await preparedOn('cloud');
    tenant.info = { answer: OPEN_ENVIRONMENT };
    const { result, seen } = await applyOn(prepared.frodo, prepared, {
      allowed: [{ ...EVERYWHERE, deployments: ['classic'] }],
    });
    expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
    expect(seen).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['a text', 'cloud'],
    ['an object', { cloud: true }],
    ['null', null],
    ['an empty list', []],
  ])(
    'a list of types that is %s names none, so nothing is written for any type',
    async (_what, deployments) => {
      const prepared = await preparedOn('cloud');
      tenant.info = { answer: OPEN_ENVIRONMENT };
      const { result, seen } = await applyOn(prepared.frodo, prepared, {
        allowed: [{ ...EVERYWHERE, deployments: deployments as never }],
      });
      expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
      expect(seen).toEqual([]);
    }
  );

  it('a list of types that a getter holds names none, and the getter is not called', async () => {
    const prepared = await preparedOn('cloud');
    let read = 0;
    const row = { ...ALLOWED_SECURITY_WRITES[0] } as SecurityAllowedWrite;
    Object.defineProperty(row, 'deployments', {
      enumerable: true,
      get: () => {
        read++;
        return ['cloud'];
      },
    });
    const { result, seen } = await applyOn(prepared.frodo, prepared, {
      allowed: [row],
    });
    expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
    expect(seen).toEqual([]);
    expect(read).toBe(0);
  });

  it('a type of deployment that the library does not change is refused with no request', async () => {
    const prepared = await preparedOn('cloud');
    const other = tenant.frodo();
    other.state.setDeploymentType('other');
    const { result, seen } = await applyOn(other, prepared, {
      allowed: [EVERYWHERE],
    });
    expect(result).toMatchObject({ status: 'refused', reason: NOT_SUPPORTED });
    expect(seen).toEqual([]);
  });
});

describe('reverting', () => {
  const internals: SecurityWriteInternals = { allowed: [EVERYWHERE] };

  /** The journal of a change that was applied on a connection of this type. */
  async function applied(deployment: Other): Promise<{
    frodo: Frodo;
    journal: SecurityJournal;
    run: string;
  }> {
    const prepared = await preparedOn(deployment);
    const done = await applyOn(prepared.frodo, prepared, internals);
    expect(done.result.status).toBe('applied');
    const journal = done.probe.calls[1].journal;
    return { frodo: prepared.frodo, journal, run: journal.entries[0].run };
  }

  const revertOn = async (
    frodo: Frodo,
    journal: SecurityJournal,
    run: string,
    seams?: SecurityWriteInternals
  ) => {
    const mark = tenant.requests.length;
    const [result] = await revertMitigation(
      {
        journal,
        run,
        realm: 'alpha',
        saveJournal: () => undefined,
        state: frodo.state,
      },
      seams
    );
    return { result, seen: sinceMark(tenant, mark) };
  };

  it.each(OTHERS)(
    'on a %s deployment asks the environment and no person again, and writes the value back',
    async (deployment) => {
      const { frodo, journal, run } = await applied(deployment);
      const { result, seen } = await revertOn(frodo, journal, run, internals);
      expect(result.status).toBe('reverted');
      expect(seen).toEqual(['info', 'get', 'put', 'get']);
    }
  );

  it.each(OTHERS)(
    'on a %s deployment that answers as a Cloud tenant is refused',
    async (deployment) => {
      const { frodo, journal, run } = await applied(deployment);
      tenant.info = { answer: OPEN_ENVIRONMENT };
      const { result, seen } = await revertOn(frodo, journal, run, internals);
      expect(result).toMatchObject({
        status: 'refused',
        reason: CLOUD_ANSWER,
      });
      expect(seen).toEqual(['info']);
    }
  );

  it.each(OTHERS)(
    'on a %s deployment with the list of the library is refused with no request',
    async (deployment) => {
      const { frodo, journal, run } = await applied(deployment);
      const { result, seen } = await revertOn(frodo, journal, run);
      expect(result).toMatchObject({ status: 'refused', reason: NOT_SHOWN });
      expect(seen).toEqual([]);
    }
  );
});
