/**
 * Run tests
 *
 *        npm run test:only References.plan.unit
 *
 * What names a journey in the plan of a change to it and in the apply of one: a
 * made-up check of a customer layer with three levels on the flags of a journey,
 * a reader of the references that a test gives, and, through the facade, the
 * reader of the library against a tenant that answers in the process. No
 * recording, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { routedTenant, type Route } from '../../test/utils/AgentFamilyKit';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { layerOf } from '../../test/utils/SecurityLevelsKit';
import { applySecurityMitigations } from './Apply';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json';
import { resolveSecurityWritePlansDetailed } from './Mitigate';
import {
  SECURITY_REFERENCES_BLIND_SPOT,
  SECURITY_REFERENCES_DEFAULT_JOURNEY,
  SECURITY_REFERENCES_DIRECT_HOLDER,
  SECURITY_REFERENCES_NONE,
  SECURITY_REFERENCES_UNREADABLE,
  securityReferenceHolders,
} from './References';
import { planMitigation, scanSecurity } from './SecurityOps';
import type {
  SecurityCheck,
  SecurityFinding,
  SecurityMitigationEntry,
} from './SecurityTypes';
import {
  checkSecurityWriteApproval,
  securityWritesDigest,
} from './WriteApproval';

const versions = { lib: NEWEST_VERSION };
const policy = policyJson as Record<string, unknown>;
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});

const record = (id: string, over: Record<string, unknown> = {}) => ({
  _id: id,
  enabled: true,
  innerTreeOnly: false,
  noSession: false,
  callers: 1,
  ...over,
});

const level = (
  number: number,
  path: string,
  to: boolean,
  extra: Partial<SecurityMitigationEntry> = {}
): SecurityMitigationEntry =>
  ({
    level: number,
    strategy: 'assisted',
    summary: `Level ${number} writes ${path}.`,
    manual: { console: 'Journeys' },
    reversible: true,
    preconditions: [
      { kind: 'confirm', message: `Level ${number} breaks something.` },
    ],
    script: [{ op: 'set', path, to }],
    ...extra,
  }) as SecurityMitigationEntry;

const journeyCheck = {
  id: 'xx.journey',
  family: 'XJR',
  title: 'Journey {element._id} can be started',
  risk: 'high',
  applies: { deployments: ['cloud'] },
  read: 'journeys',
  evaluate: {
    type: 'each',
    where: {
      all: [
        { path: 'enabled', op: 'eq', value: true },
        { path: 'innerTreeOnly', op: 'eq', value: false },
        { path: 'noSession', op: 'eq', value: false },
      ],
    },
  },
  subject: { type: 'journey', id: '{element._id}' },
  evidence: ['callers'],
  mitigation: [
    level(1, 'innerTreeOnly', true),
    level(2, 'noSession', true),
    level(3, 'enabled', false, { hardStop: true }),
  ],
  requires: { lib: NEWEST_VERSION },
  tests: [
    { name: 'a journey', data: [record('alpha-login')], expect: 'finding' },
  ],
} as unknown as SecurityCheck;

const layers = [layerOf([journeyCheck])];
const loaded = loadSecurityCatalogue({
  layers,
  policy,
  versions,
  allowCustomMitigations: true,
});

const journeyHolder = (journeyId: string) => ({
  source: 'journey',
  dependency: 'hard',
  journeyId,
  nodeId: 'n1',
  nodeType: 'InnerTreeEvaluatorNode',
});
const defaultHolder = {
  source: 'authentication-settings',
  dependency: 'hard',
  from: 'core.orgConfig',
};

const readerOf = (records: unknown[]) => () => structuredClone(records);

const findingsOf = async (records: unknown[]): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks: [journeyCheck.id],
      readSource: readerOf(records) as never,
      layers,
      allowCustomMitigations: true,
    })
  ).findings;

const resolve = async (
  records: unknown[],
  readReferences: ((journey: string) => Promise<unknown>) | undefined,
  levelAsked?: number | 'hard-stop',
  findings?: SecurityFinding[]
) =>
  resolveSecurityWritePlansDetailed({
    findings: findings ?? (await findingsOf(records)),
    loaded,
    policy,
    deployment: 'cloud',
    realm: '/alpha',
    readSource: readerOf(records) as never,
    level: levelAsked,
    readReferences,
  });

const answering = (...references: unknown[]) =>
  jest.fn(async () => structuredClone(references) as unknown);

const messagesOf = (preconditions: unknown): string[] =>
  (preconditions as { kind: string; message: string }[]).map(
    (precondition) => precondition.message
  );

const RECORDS = [record('alpha-login')];

describe('a plan that would write a journey', () => {
  it('reads what names the journey by its own name, once, and shows it after the confirmations of the level', async () => {
    const references = answering(journeyHolder('checkout'));
    const [{ plan }] = await resolve(RECORDS, references);
    expect(plan.status).toBe('ready');
    expect(references).toHaveBeenCalledTimes(1);
    expect(references).toHaveBeenCalledWith('alpha-login');
    expect(messagesOf(plan.report?.preconditions)).toEqual([
      'Level 1 breaks something.',
      'Journeys that name it (1): "checkout"',
      SECURITY_REFERENCES_BLIND_SPOT,
    ]);
  });

  it('says that nothing was found when nothing names it, and what the library cannot see', async () => {
    const [{ plan }] = await resolve(RECORDS, answering());
    expect(messagesOf(plan.report?.preconditions)).toEqual([
      'Level 1 breaks something.',
      SECURITY_REFERENCES_NONE,
      SECURITY_REFERENCES_BLIND_SPOT,
    ]);
  });

  it('keeps the sentence of the library of a hard stop first', async () => {
    const [{ plan }] = await resolve(RECORDS, answering(), 'hard-stop');
    const messages = messagesOf(plan.report?.preconditions);
    expect(plan.status).toBe('ready');
    expect(messages[0]).toContain('This is a hard stop.');
    expect(messages).toContain(SECURITY_REFERENCES_NONE);
  });

  it('binds every holder into its digest, and hands it to the code that writes', async () => {
    const holders = [journeyHolder('checkout'), journeyHolder('reset')];
    const [first] = await resolve(RECORDS, answering(...holders));
    const keys = securityReferenceHolders(holders)!.map((holder) => holder.key);
    expect(first.references).toEqual(keys);
    expect(first.plan.writesDigest).toBe(
      securityWritesDigest(
        first.plan.writes,
        first.plan.report?.preconditions,
        1,
        keys
      )
    );
    expect(first.plan.writesDigest).not.toBe(
      securityWritesDigest(
        first.plan.writes,
        first.plan.report?.preconditions,
        1
      )
    );
  });

  it('has another digest when a holder appears, so that the approval no longer holds', async () => {
    const records = RECORDS;
    const findings = await findingsOf(records);
    const [before] = await resolve(
      records,
      answering(journeyHolder('a')),
      1,
      findings
    );
    const [after] = await resolve(
      records,
      answering(journeyHolder('a'), journeyHolder('b')),
      1,
      findings
    );
    const approval = {
      findingId: findings[0].id,
      writesDigest: before.plan.writesDigest!,
    };
    const check = (resolved: typeof before) =>
      checkSecurityWriteApproval({
        plan: resolved.plan,
        approval,
        fingerprint: findings[0].fingerprint,
        references: resolved.references,
      });
    expect(check(before)).toEqual({ approved: true });
    expect(check(after)).toEqual({
      approved: false,
      reason: 'What would be written is not what was approved',
    });
  });

  it('is refused at level 2 and as the hard stop when the journey is the default journey of the realm, with the holders in the report', async () => {
    for (const asked of [2, 'hard-stop'] as const) {
      const [{ plan }] = await resolve(
        RECORDS,
        answering(defaultHolder),
        asked
      );
      expect(plan).toMatchObject({
        status: 'refused',
        writes: [],
        reason: SECURITY_REFERENCES_DEFAULT_JOURNEY,
      });
      expect(plan.writesDigest).toBeUndefined();
      expect(messagesOf(plan.report?.preconditions)).toContain(
        'Default journey settings of the realm that name it (1): "core.orgConfig"'
      );
      expect(plan.report?.manual).toEqual({ console: 'Journeys' });
    }
  });

  it('is refused at level 1 when something that is not a journey needs it, and not for a journey that names it', async () => {
    const client = {
      source: 'oauth2-client',
      dependency: 'hard',
      id: 'client-1',
      from: 'advancedOAuth2ClientConfig.treeName',
    };
    const [refused] = await resolve(RECORDS, answering(client), 1);
    expect(refused.plan).toMatchObject({
      status: 'refused',
      writes: [],
      reason: SECURITY_REFERENCES_DIRECT_HOLDER,
    });
    expect(refused.references).toBeUndefined();
    const [ready] = await resolve(
      RECORDS,
      answering(journeyHolder('checkout')),
      1
    );
    expect(ready.plan.status).toBe('ready');
    // the same client does not stop the other levels
    const [disable] = await resolve(RECORDS, answering(client), 3 as never);
    expect(disable.plan.status).toBe('refused');
    expect(disable.plan.reason).not.toBe(SECURITY_REFERENCES_DIRECT_HOLDER);
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      'throws',
      async () => {
        throw new Error('placeholder-failure-0012');
      },
    ],
    ['answers no list', async () => ({ result: [] })],
    ['answers nothing', async () => undefined],
    ['answers a list with a hole', async () => new Array(1)],
    ['answers a holder of no name', async () => [{ source: 'journey' }]],
  ])(
    'is unreadable, with no write and no value, when the read %s',
    async (_what, read) => {
      const [resolved] = await resolve(RECORDS, read);
      expect(resolved.plan).toMatchObject({
        status: 'unreadable',
        writes: [],
        reason: SECURITY_REFERENCES_UNREADABLE,
      });
      expect(resolved.plan.writesDigest).toBeUndefined();
      expect(resolved.plan.report?.manual).toEqual({ console: 'Journeys' });
      expect(resolved.check).toBeUndefined();
      expect(JSON.stringify(resolved.plan)).not.toContain('placeholder');
    }
  );

  it('is unreadable when there is no reader', async () => {
    const [{ plan }] = await resolve(RECORDS, undefined);
    expect(plan).toMatchObject({
      status: 'unreadable',
      reason: SECURITY_REFERENCES_UNREADABLE,
    });
  });

  it.each([
    ['__proto__'],
    ['constructor'],
    ['../x'],
    ['%2e'],
    ['a?b'],
    ['a#b'],
    ['https://user:pass@localhost'],
    ['x'.repeat(5000)],
  ])('gives the reader the name of the journey as it is: %s', async (name) => {
    const references = answering();
    const [{ plan }] = await resolve([record(name)], references);
    expect(references).toHaveBeenCalledWith(name);
    expect(plan.status).toBe('ready');
  });

  it('is not asked for a plan that a person makes by hand', async () => {
    const manual = loadSecurityCatalogue({
      layers: [
        layerOf([
          {
            ...journeyCheck,
            mitigation: [
              {
                level: 1,
                strategy: 'manual',
                summary: 'Do it by hand.',
                reversible: true,
                preconditions: [],
                manual: { console: 'Journeys' },
                script: [],
              },
            ],
          },
        ]),
      ],
      policy,
      versions,
    });
    const references = answering();
    const [{ plan }] = await resolveSecurityWritePlansDetailed({
      findings: await findingsOf(RECORDS),
      loaded: manual,
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: readerOf(RECORDS) as never,
      readReferences: references,
    });
    expect(plan.status).toBe('manual');
    expect(references).not.toHaveBeenCalled();
  });
});

describe('through the facade, with the reader of the library', () => {
  const AM = '/am/json/realms/root/realms/alpha';
  const tenantOf = (more: Record<string, Route> = {}) =>
    routedTenant({
      'GET *': { data: { result: [] } },
      'POST *': { data: { result: [] } },
      [`GET ${AM}/realm-config/authentication`]: {
        data: { core: { orgConfig: 'ldapService', adminAuthModule: 'x' } },
      },
      'GET /openidm/config/ui/themerealm': {
        data: { realm: { alpha: [] } },
      },
      ...more,
    });

  const planOn = async (
    tenant: ReturnType<typeof tenantOf>,
    levelAsked?: number | 'hard-stop'
  ) =>
    planMitigation({
      state: tenant.state,
      findings: await findingsOf(RECORDS),
      versions,
      readSource: readerOf(RECORDS) as never,
      layers,
      allowCustomMitigations: true,
      level: levelAsked,
      realm: 'alpha',
    });

  it('reads what names the journey from the tenant, also when the data of the findings comes from elsewhere, and writes nothing', async () => {
    const tenant = tenantOf({
      [`GET ${AM}/realm-config/authentication`]: {
        data: { core: { orgConfig: 'alpha-login' } },
      },
    });
    const [first] = await planOn(tenant, 'hard-stop');
    expect(first).toMatchObject({
      status: 'refused',
      reason: SECURITY_REFERENCES_DEFAULT_JOURNEY,
    });
    const seen = tenant.seen();
    expect(seen).toContain(`GET ${AM}/realm-config/authentication`);
    expect(
      seen.some((line) => line.includes('authenticationtrees/trees'))
    ).toBe(true);
    expect(seen.filter((line) => line.startsWith('PUT '))).toEqual([]);
  });

  it('is ready, with the sentence that nothing was found, when nothing names the journey', async () => {
    const [first] = await planOn(tenantOf());
    expect(first.status).toBe('ready');
    expect(messagesOf(first.report?.preconditions)).toContain(
      SECURITY_REFERENCES_NONE
    );
  });

  it.each([
    ['the policies', `GET ${AM}/policies?_queryFilter=true`],
    [
      'the OAuth 2.0 clients',
      `GET ${AM}/realm-config/agents/OAuth2Client?_queryFilter=true`,
    ],
  ])('is unreadable when %s cannot be read', async (_what, route) => {
    const [first] = await planOn(
      tenantOf({ [route]: { status: 500, data: {} } })
    );
    expect(first).toMatchObject({
      status: 'unreadable',
      reason: SECURITY_REFERENCES_UNREADABLE,
      writes: [],
    });
  });
});

describe('apply', () => {
  const frodoOrigin = {
    ...loaded,
    checks: loaded.checks.map((check) =>
      check.id === journeyCheck.id
        ? { ...check, origin: 'frodo' as const }
        : check
    ),
  };
  const row = {
    check: journeyCheck.id,
    path: 'innerTreeOnly',
    from: false,
    to: true,
  };

  const applyWith = async (
    referencesFor: (options: {
      state: unknown;
      realm: string;
    }) => (journey: string) => Promise<unknown>,
    levelAsked?: number
  ) => {
    const findings = await findingsOf(RECORDS);
    const write = jest.fn(async () => undefined);
    const results = await applySecurityMitigations(
      {
        findings,
        loaded: frodoOrigin,
        policy,
        deployment: 'cloud',
        realm: '/alpha',
        versions: { lib: NEWEST_VERSION, catalogue: '1' },
        level: levelAsked,
        approvals: [{ findingId: findings[0].id, writesDigest: 'x' }],
        journal: { schema: 1, entries: [] },
        saveJournal: () => undefined,
        state: state,
      },
      {
        allowed: [
          row,
          {
            ...row,
            path: 'enabled',
            from: true,
            to: false,
          },
        ],
        readEnvInfo: async () => ({ immutable: false, locked: false }),
        writerFor: () => ({
          read: async () => structuredClone(RECORDS),
          refuse: () => undefined,
          write,
        }),
        referencesFor: referencesFor as never,
      }
    );
    return { results, write };
  };

  it('reads what names the journey again, for the realm of the findings', async () => {
    const reader = jest.fn(async () => [] as unknown);
    const referencesFor = jest.fn(() => reader);
    const { results, write } = await applyWith(referencesFor);
    expect(referencesFor).toHaveBeenCalledWith({
      state: expect.anything(),
      realm: '/alpha',
    });
    expect(reader).toHaveBeenCalledWith('alpha-login');
    // no writer for one element of a source yet: nothing is written
    expect(results[0].status).toBe('refused');
    expect(write).not.toHaveBeenCalled();
  });

  it('gives the reason of a refusal because of what names the journey, and writes nothing', async () => {
    const { results, write } = await applyWith(
      () => async () => [defaultHolder],
      3
    );
    expect(results[0]).toMatchObject({
      status: 'refused',
      reason: 'This level is the hard stop: ask for it with the word hard-stop',
    });
    const asked = await applyWith(() => async () => [defaultHolder], 1);
    expect(asked.results[0]).toMatchObject({
      status: 'refused',
      reason: SECURITY_REFERENCES_DIRECT_HOLDER,
    });
    expect(write).not.toHaveBeenCalled();
    expect(asked.write).not.toHaveBeenCalled();
  });

  it('gives the reason of a read that fails, as unreadable, and writes nothing', async () => {
    const { results, write } = await applyWith(() => async () => {
      throw new Error('placeholder-failure-0013');
    });
    expect(results[0]).toEqual({
      findingId: results[0].findingId,
      status: 'unreadable',
      reason: SECURITY_REFERENCES_UNREADABLE,
    });
    expect(write).not.toHaveBeenCalled();
  });
});
describe('apply of a change to a journey that the data of the plan is', () => {
  // a check that looks at one record and not at a list of them, so that the data of its plan is what the source answered
  const propertyCheck = {
    ...journeyCheck,
    id: 'xx.journey-one',
    evaluate: {
      type: 'property',
      path: 'innerTreeOnly',
      op: 'eq',
      value: false,
    },
    subject: { type: 'journey', id: 'alpha-login' },
    tests: [
      { name: 'a journey', data: record('alpha-login'), expect: 'finding' },
    ],
  } as unknown as SecurityCheck;
  const oneLoaded = loadSecurityCatalogue({
    layers: [layerOf([propertyCheck])],
    policy,
    versions,
    allowCustomMitigations: true,
  });
  const asLibrary = {
    ...oneLoaded,
    checks: oneLoaded.checks.map((check) =>
      check.id === propertyCheck.id
        ? { ...check, origin: 'frodo' as const }
        : check
    ),
  };

  async function approved() {
    let stored: Record<string, unknown> = record('alpha-login');
    const read = () => structuredClone(stored);
    const findings = (
      await scanSecurity({
        state,
        realm: 'alpha',
        versions,
        checks: [propertyCheck.id],
        readSource: read as never,
        layers: [layerOf([propertyCheck])],
        allowCustomMitigations: true,
      })
    ).findings;
    const [planned] = await resolveSecurityWritePlansDetailed({
      findings,
      loaded: asLibrary,
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: read as never,
      readReferences: async () => [journeyHolder('checkout')],
    });
    expect(planned.plan.status).toBe('ready');
    const write = jest.fn(async (body: unknown) => {
      stored = body as Record<string, unknown>;
    });
    const apply = (holders: unknown[]) =>
      applySecurityMitigations(
        {
          findings,
          loaded: asLibrary,
          policy,
          deployment: 'cloud',
          realm: '/alpha',
          versions: { lib: NEWEST_VERSION, catalogue: '1' },
          approvals: [
            {
              findingId: findings[0].id,
              writesDigest: planned.plan.writesDigest!,
            },
          ],
          journal: { schema: 1, entries: [] },
          saveJournal: () => undefined,
          state,
        },
        {
          allowed: [
            {
              check: propertyCheck.id,
              path: 'innerTreeOnly',
              from: false,
              to: true,
            },
          ],
          readEnvInfo: async () => ({ immutable: false, locked: false }),
          writerFor: () => ({
            read: async () => read(),
            refuse: () => undefined,
            write,
          }),
          referencesFor: () => async () => holders,
        }
      );
    return { apply, write };
  }

  beforeAll(() => {
    state.setUseBearerTokenForAmApis(true);
    state.setServiceAccountId('service-account-1');
  });

  it('is made when the approval is of the plan with what names the journey now', async () => {
    const { apply, write } = await approved();
    const [result] = await apply([journeyHolder('checkout')]);
    expect(result.status).toBe('applied');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('is refused when what names the journey changed since the approval', async () => {
    const { apply, write } = await approved();
    const [result] = await apply([
      journeyHolder('checkout'),
      journeyHolder('reset'),
    ]);
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'What would be written is not what was approved',
    });
    expect(write).not.toHaveBeenCalled();
  });
});
