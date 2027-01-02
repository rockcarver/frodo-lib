/**
 * Run tests
 *
 *        npm run test:only Scan.components.unit
 *
 * A scan through the facade, against a loopback tenant (Access Management) and a
 * loopback Identity Management host, for the components that it covers: which
 * requests it makes, what the report says of the realms and the components, what
 * a baseline keeps between runs that cover different components, and what a
 * deployment or a credential that cannot read Identity Management does. No
 * recording and no tenant; the check that reads the Identity Management access
 * rules is a customer layer, because no bundled check reads them yet.
 */
import http from 'http';
import { AddressInfo } from 'net';
import { types } from 'util';
import type { Frodo } from '../../lib/FrodoLib';
import {
  startSecurityLoopback,
  withPollutedPrototypes,
  type SecurityLoopback,
} from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import type {
  SecurityBaseline,
  SecurityCatalogueDocument,
  SecurityFinding,
  SecurityScanReport,
} from './SecurityTypes';

const VERSIONS = { lib: '5.0.0-78' };
const LOCKOUT = 'authn.lockout-disabled';

/** A customer check on the rule that opens a whole tree of resources to every caller that has a role. */
const layer: SecurityCatalogueDocument = {
  schema: 1,
  catalogue: 'unit-idm',
  namespace: 'xx',
  checks: [
    {
      id: 'xx.idm-policy',
      family: 'XID',
      title: 'Access rule {element._id} opens {element.pattern}',
      risk: 'high',
      applies: { deployments: ['cloud', 'forgeops', 'classic'] },
      subject: { type: 'idm-access-rule', id: '{element._id}' },
      evidence: ['pattern', 'roles', 'methods', 'actions', 'hasCustomAuthz'],
      read: 'idm-access',
      evaluate: {
        type: 'each',
        where: { path: 'pattern', op: 'eq', value: 'policy/*' },
      },
      mitigation: [
        {
          level: 1,
          strategy: 'manual',
          summary: 'narrow the access rule',
          manual: { rest: 'edit the config entity access' },
          reversible: true,
        },
      ],
      requires: { lib: '5.0.0-78' },
      tests: [
        {
          name: 'finding',
          data: [{ _id: 'r', pattern: 'policy/*', roles: ['a'] }],
          expect: 'finding',
        },
      ],
    },
  ],
} as unknown as SecurityCatalogueDocument;

const rule = (over: Record<string, unknown> = {}) => ({
  pattern: 'policy/*',
  roles: 'internal/role/openidm-authorized',
  methods: 'read,action',
  actions: '*',
  ...over,
});

type IdmAnswer = { status: number; body: unknown };
type IdmHost = {
  /** `http://127.0.0.1:<port>/openidm` */
  url: string;
  answer: IdmAnswer;
  requests: { method: string; path: string }[];
  close: () => Promise<void>;
};

async function startIdm(
  answer: IdmAnswer = { status: 200, body: { configs: [rule()] } }
): Promise<IdmHost> {
  const requests: IdmHost['requests'] = [];
  const host = { answer, requests } as IdmHost;
  const server = http.createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    requests.push({
      method: request.method ?? '',
      path,
    });
    request.resume();
    response.writeHead(host.answer.status, {
      'content-type': 'application/json',
    });
    response.end(JSON.stringify(host.answer.body));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  host.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openidm`;
  host.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return host;
}

let tenant: SecurityLoopback;
let idm: IdmHost;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
  idm = await startIdm();
});
afterEach(async () => {
  await tenant.close();
  await idm.close();
});

/** An instance of the library for the tenant, whose Identity Management host is the loopback one. */
function instance(
  deployment: 'cloud' | 'forgeops' | 'classic' = 'cloud'
): Frodo {
  const frodo = tenant.frodo({ deployment });
  frodo.state.setIdmHost(idm.url);
  return frodo;
}

const amRequests = () =>
  tenant.requests.filter((request) => request.path.startsWith('/am/'));
const idmRequests = () => idm.requests;

const scan = (options: Record<string, unknown> = {}, frodo = instance()) =>
  frodo.security.scan({
    versions: VERSIONS,
    layers: [layer],
    checks: [LOCKOUT, 'xx.idm-policy'],
    ...options,
  } as never);

const idmFindings = (report: SecurityScanReport) =>
  report.findings.filter((finding) => finding.component === 'idm');
const amFindings = (report: SecurityScanReport) =>
  report.findings.filter((finding) => finding.component === 'am');

const FIXED = {
  empty: 'The list of components is empty',
  unknown: 'The components name a component that does not exist',
  notAList: 'The components are not a list',
  cannotRead: 'The components cannot be read',
  realm:
    'A realm was given, but the components do not include am, the only component that has realms',
};

describe('a scan that names no component', () => {
  it('covers both, reads each source once, and reports the realm and the components', async () => {
    const report = await scan({ realm: 'alpha' });
    expect(report.environment).toMatchObject({
      realms: ['/alpha'],
      components: ['am', 'idm', 'cloud'],
    });
    // the baseline that the run makes names the components too: a scan that names none covered all of them
    expect(report.nextBaseline.environment).toMatchObject({
      realms: ['/alpha'],
      components: ['am', 'idm', 'cloud'],
    });
    // once for the authn-settings source itself, and once more because the
    // OAuth2-client check of a password-grant door behind an unprotected
    // journey (oauth2.password-grant-door) resolves the realm's
    // authn-settings again of its own accord, the same way the OAuth2
    // provider's own cross-check of oauth2-clients (hasClientSideTokenOverride
    // in Sources/OAuth2Provider.ts) rereads a source rather than caching it
    // across sources
    expect(tenant.count('GET', '/realm-config/authentication')).toBe(2);
    expect(idmRequests()).toHaveLength(1);
    expect(idmRequests()[0]).toMatchObject({
      method: 'GET',
      path: '/openidm/config/access',
    });
    expect(idmFindings(report)).toHaveLength(1);
    expect(amFindings(report).length).toBeGreaterThan(0);
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(report.coverage.sourcesNotApplicable).toEqual([]);
  });

  it('gives the finding of an access rule no realm and one id for every realm', async () => {
    const [first] = idmFindings(await scan({ realm: 'alpha' }));
    const [second] = idmFindings(
      await scan({ realm: 'bravo' }).catch(() => ({ findings: [] }) as never)
    );
    expect(Object.hasOwn(first, 'realm')).toBe(false);
    expect(first.subject.type).toBe('idm-access-rule');
    expect(first.id).toMatch(/^SEC-XID-[A-F0-9]{8}$/);
    // the realm that the scan was given is not a realm of this finding: the id is the same for any
    if (second) expect(second.id).toBe(first.id);
    const default_ = idmFindings(await scan());
    expect(default_[0].id).toBe(first.id);
  });

  it('holds the rule as derived data and never the rule that the platform answered, nor a script', async () => {
    idm.answer = {
      status: 200,
      body: {
        configs: [
          rule({
            customAuthz: 'SCRIPT-BODY-0001 secret()',
            extra: 'UNREAD-0002',
          }),
        ],
      },
    };
    const report = await scan({ components: ['idm'] });
    const text = JSON.stringify(report);
    expect(text).not.toContain('SCRIPT-BODY-0001');
    expect(text).not.toContain('UNREAD-0002');
    expect(idmFindings(report)[0].evidence).toEqual({
      pattern: 'policy/*',
      roles: ['internal/role/openidm-authorized'],
      methods: ['action', 'read'],
      actions: ['*'],
      hasCustomAuthz: true,
    });
  });
});

describe('a scan of the component idm', () => {
  it('has no realm: it makes no request to Access Management, and the report has no realm', async () => {
    const report = await scan({ components: ['idm'] });
    expect(amRequests()).toEqual([]);
    expect(idmRequests()).toHaveLength(1);
    expect(report.environment).toMatchObject({
      realms: [],
      components: ['idm'],
    });
    expect(report.findings).toHaveLength(1);
    for (const finding of report.findings)
      expect(Object.hasOwn(finding, 'realm')).toBe(false);
    // the checks of the other component are not run, not skipped and not counted as advisory
    expect(report.coverage.checksRun).toBe(1);
    expect(report.coverage.checksSkipped).toBe(0);
    expect(report.coverage.advisoryOnly).toBe(0);
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(report.nextBaseline.environment).toMatchObject({
      realms: [],
      components: ['idm'],
    });
    expect(JSON.stringify(report.nextBaseline)).not.toContain('"realm"');
  });

  it('refuses a realm with a fixed text, before any request', async () => {
    for (const realm of ['alpha', '/alpha', '/', '']) {
      const error = await scan({ components: ['idm'], realm }).catch(
        (thrown) => thrown
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(FIXED.realm);
    }
    expect(tenant.requests).toEqual([]);
    expect(idmRequests()).toEqual([]);
  });

  it('takes no realm from the instance: the realm of the state is not the realm of the scan', async () => {
    const frodo = instance();
    frodo.state.setRealm('bravo');
    const report = await scan({ components: ['idm'] }, frodo);
    expect(report.environment.realms).toEqual([]);
    expect(amRequests()).toEqual([]);
  });

  it('lets a realm that is null stand for none, as it did for a scan of am', async () => {
    const report = await scan({ components: ['idm'], realm: null });
    expect(report.environment.realms).toEqual([]);
  });
});

describe('a scan of the component am', () => {
  it('makes no request to Identity Management', async () => {
    const report = await scan({ components: ['am'], realm: 'alpha' });
    expect(idmRequests()).toEqual([]);
    expect(report.environment).toMatchObject({
      realms: ['/alpha'],
      components: ['am'],
    });
    expect(idmFindings(report)).toEqual([]);
    expect(amFindings(report).length).toBeGreaterThan(0);
    expect(report.coverage.checksRun).toBe(1);
  });

  it('counts the check of the component that it leaves out as neither run nor advisory', async () => {
    const both = await scan({ realm: 'alpha' });
    const am = await scan({ components: ['am'], realm: 'alpha' });
    expect(both.coverage.checksRun).toBe(2);
    expect(am.coverage.checksRun).toBe(1);
    expect(am.coverage.advisoryOnly).toBe(both.coverage.advisoryOnly);
  });
});

describe('options of the call that cannot be read, and an error inside a scan', () => {
  it('rejects, and never throws at the call, when the options cannot be read', async () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwing = Object.defineProperty({}, 'components', {
      enumerable: true,
      get() {
        throw new Error('SECRET-OPTION-0004');
      },
    });
    for (const options of [revoked.proxy, throwing]) {
      let call: Promise<unknown> | undefined;
      // an `async` facade turns what is wrong with the options into a rejection, as for every other refusal
      expect(() => {
        call = instance().security.scan(options as never);
      }).not.toThrow();
      const error = await (call as Promise<unknown>).catch(
        (thrown: unknown) => thrown
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as Error).message).toBe('The options cannot be read');
    }
    expect(tenant.requests).toEqual([]);
    expect(idmRequests()).toEqual([]);
  });

  /** An instance whose state fails, with an error that is not the library's, when the report asks for the alias of the connection. */
  const failing = () => {
    const frodo = instance();
    frodo.state.getAlias = () => {
      throw new Error('SECRET-ALIAS-0005');
    };
    return frodo;
  };

  it('names the realm in the error of a scan of am, and none in the error of a scan that has no realm', async () => {
    const withRealm = await scan({ realm: 'alpha' }, failing()).catch(
      (thrown) => thrown
    );
    expect(withRealm).toBeInstanceOf(FrodoError);
    expect(withRealm.message.split('\n')[0]).toBe(
      'Error scanning security configuration in /alpha'
    );
    const withoutRealm = await scan({ components: ['idm'] }, failing()).catch(
      (thrown) => thrown
    );
    expect(withoutRealm).toBeInstanceOf(FrodoError);
    expect(withoutRealm.message.split('\n')[0]).toBe(
      'Error scanning security configuration'
    );
    // no realm is named anywhere in it, and the error that caused it is kept
    expect(withoutRealm.message).not.toContain(' in /');
    expect(withoutRealm.originalErrors?.[0]?.message).toBe('SECRET-ALIAS-0005');
  });
});

describe('components that cannot be used', () => {
  const hostile = () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    return [
      ['an empty list', [], FIXED.empty],
      ['a list of an unknown component', ['xx'], FIXED.unknown],
      ['a list of the root of an object', ['__proto__'], FIXED.unknown],
      ['a list of a word in upper case', ['AM'], FIXED.unknown],
      ['a list of a number', [5], FIXED.unknown],
      ['a text', 'am', FIXED.notAList],
      ['an object', { 0: 'am', length: 1 }, FIXED.notAList],
      ['a revoked proxy', revoked.proxy, FIXED.cannotRead],
      [
        'a list that is a getter that throws',
        Object.defineProperty([], '0', {
          get() {
            throw new Error('SECRET-GETTER-0003');
          },
        }),
        FIXED.cannotRead,
      ],
    ] as [string, unknown, string][];
  };

  it.each(hostile().map(([what, value, text]) => [what, value, text]))(
    'refuses %s with a fixed text that holds nothing of it, and makes no request',
    async (_what, components, text) => {
      const error = await scan({ components }).catch((thrown) => thrown);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(text);
      expect(JSON.stringify(error.message)).not.toContain('SECRET-GETTER-0003');
      expect(tenant.requests).toEqual([]);
      expect(idmRequests()).toEqual([]);
    }
  );

  it('refuses a list of more than 16 entries and one that has a hole', async () => {
    const long = await scan({
      components: Array.from({ length: 17 }, () => 'am'),
    }).catch((thrown) => thrown);
    expect(long.message).toBe(
      'The list of components has more than 16 entries'
    );
    const holey = await scan({
      components: new Array(2) as never,
    }).catch((thrown) => thrown);
    expect(holey).toBeInstanceOf(FrodoError);
    expect(tenant.requests).toEqual([]);
  });

  it('reads a list that holds a component twice, in any order, as the set that it names', async () => {
    const report = await scan({ components: ['idm', 'am', 'idm'] });
    expect(report.environment.components).toEqual(['am', 'idm']);
  });

  it('reads the components that the caller gave, never one that a polluted prototype holds', async () => {
    await withPollutedPrototypes({ components: ['idm'] }, async () => {
      const report = await scan({ realm: 'alpha' });
      expect(report.environment.components).toEqual(['am', 'idm', 'cloud']);
      expect(amRequests().length).toBeGreaterThan(0);
    });
    expect(types.isProxy(FIXED)).toBe(false);
  });
});

describe('a deployment and a credential that cannot read Identity Management', () => {
  it('lists the source as not applicable on a Classic deployment, with no request and the fixed sentence, and is not incomplete', async () => {
    const report = await scan({ components: ['idm'] }, instance('classic'));
    expect(idmRequests()).toEqual([]);
    expect(report.coverage.sourcesNotApplicable).toEqual([
      {
        source: 'idm-access',
        reason:
          'Identity Management configuration is not read on a Classic deployment',
        checks: ['xx.idm-policy'],
      },
    ]);
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(report.coverage.checksNotApplicable).toBe(1);
    expect(report.findings).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it('reads Identity Management on a ForgeOps deployment', async () => {
    const report = await scan({ components: ['idm'] }, instance('forgeops'));
    expect(idmRequests()).toHaveLength(1);
    expect(report.coverage.sourcesNotApplicable).toEqual([]);
    expect(idmFindings(report)).toHaveLength(1);
  });

  it.each([403, 401, 404, 500])(
    'is an unreadable source, an incomplete scan and never a source that the deployment does not offer, when the answer is %i',
    async (status) => {
      idm.answer = {
        status,
        body: { code: status, message: 'LEAK-TEXT-0004' },
      };
      const report = await scan({ components: ['idm'] });
      expect(idmRequests()).toHaveLength(1);
      expect(report.coverage.sourcesUnreadable).toHaveLength(1);
      expect(report.coverage.sourcesUnreadable[0]).toMatchObject({
        source: 'idm-access',
      });
      expect(report.coverage.sourcesUnreadable[0].error).toBe(
        `Error reading security IDM access rules (HTTP ${status})`
      );
      // what the platform said is not in the report
      expect(JSON.stringify(report)).not.toContain('LEAK-TEXT-0004');
      expect(report.coverage.sourcesNotApplicable).toEqual([]);
      expect(report.coverage.checksNotApplicable).toBe(0);
      expect(report.exitCode).toBe(2);
      expect(report.findings).toEqual([]);
    }
  );

  it('keeps the findings of Access Management when only the source of Identity Management is unreadable', async () => {
    idm.answer = { status: 403, body: { code: 403, message: 'No' } };
    const report = await scan({ realm: 'alpha' });
    expect(amFindings(report).length).toBeGreaterThan(0);
    expect(idmFindings(report)).toEqual([]);
    expect(
      report.coverage.sourcesUnreadable.map((entry) => entry.source)
    ).toEqual(['idm-access']);
    expect(report.exitCode).toBe(2);
  });

  it.each([
    ['text', { status: 200, body: 'not json at all' }],
    ['an object without rules', { status: 200, body: { _id: 'access' } }],
    ['rules that are not a list', { status: 200, body: { configs: {} } }],
    [
      'a rule without a pattern',
      { status: 200, body: { configs: [{ roles: 'a' }] } },
    ],
  ] as [string, IdmAnswer][])(
    'is an unreadable source, not an empty one, when the answer is %s',
    async (_what, answer) => {
      idm.answer = answer;
      const report = await scan({ components: ['idm'] });
      expect(report.coverage.sourcesUnreadable).toHaveLength(1);
      expect(report.exitCode).toBe(2);
      expect(report.findings).toEqual([]);
    }
  );

  it('reads the entity once, however many checks read the source', async () => {
    const second = structuredClone(layer) as never as {
      checks: Record<string, unknown>[];
    };
    second.checks[0].id = 'xx.idm-policy-again';
    const report = await scan({
      components: ['idm'],
      layers: [layer, second],
      checks: ['xx.idm-policy', 'xx.idm-policy-again'],
    });
    expect(idmRequests()).toHaveLength(1);
    expect(report.coverage.checksRun).toBe(2);
    expect(report.findings).toHaveLength(2);
  });
});

describe('a baseline that is carried from one run to the next', () => {
  const baselineOf = (report: SecurityScanReport): SecurityBaseline =>
    report.nextBaseline;

  it('names the components of every run that was made, and the realms of the runs of am', async () => {
    const am = await scan({ components: ['am'], realm: 'alpha' });
    expect(am.nextBaseline.environment).toMatchObject({
      realms: ['/alpha'],
      components: ['am'],
    });
    const idmRun = await scan({
      components: ['idm'],
      baseline: baselineOf(am),
    });
    expect(idmRun.nextBaseline.environment).toMatchObject({
      realms: ['/alpha'],
      components: ['am', 'idm'],
    });
    // both records are there, and the record of am is the one that it was
    const records = Object.values(idmRun.nextBaseline.findings);
    expect(records.map((record) => record.component).sort()).toEqual(
      [...amFindings(am).map(() => 'am'), 'idm'].sort()
    );
    for (const record of records)
      expect(Object.hasOwn(record, 'realm')).toBe(record.component === 'am');
    for (const [id, record] of Object.entries(am.nextBaseline.findings))
      expect(idmRun.nextBaseline.findings[id]).toEqual(record);
  });

  it('does not resolve what it did not cover, and prunes only what it did', async () => {
    const both = await scan({ realm: 'alpha' });
    const baseline = baselineOf(both);
    // the rule is gone from the platform
    idm.answer = { status: 200, body: { configs: [] } };
    const amOnly = await scan({
      components: ['am'],
      realm: 'alpha',
      baseline,
      pruneBaseline: true,
    });
    expect(amOnly.summary.byStatus.resolved).toBe(0);
    expect(Object.keys(amOnly.nextBaseline.findings).sort()).toEqual(
      Object.keys(baseline.findings).sort()
    );
    const idmOnly = await scan({
      components: ['idm'],
      baseline,
      pruneBaseline: true,
    });
    expect(idmOnly.summary.byStatus.resolved).toBe(1);
    expect(
      Object.values(idmOnly.nextBaseline.findings).map((r) => r.component)
    ).not.toContain('idm');
    for (const finding of amFindings(both))
      expect(idmOnly.nextBaseline.findings[finding.id]).toEqual(
        baseline.findings[finding.id]
      );
    const everything = await scan({
      realm: 'alpha',
      baseline,
      pruneBaseline: true,
    });
    expect(everything.summary.byStatus.resolved).toBe(1);
  });

  it('knows a finding of an access rule again, and reports it as known on the next run', async () => {
    const first = await scan({ components: ['idm'] });
    const second = await scan({
      components: ['idm'],
      baseline: baselineOf(first),
    });
    expect(second.findings.map((finding) => finding.status)).toEqual(['known']);
    expect(second.exitCode).toBe(0);
  });

  it('keeps a record of one component whose check has the id of a check that the run evaluated for the other', async () => {
    const both = await scan({ realm: 'alpha' });
    const stale: SecurityBaseline = structuredClone(both.nextBaseline);
    // the record says idm and names the check that the run below evaluates for am
    stale.findings['SEC-IDM-00000009'] = {
      component: 'idm',
      check: LOCKOUT,
      subject: { type: 'idm-access-rule', id: 'rule-9' },
      risk: 'high',
      fingerprint: 'fingerprint-9',
      status: 'open',
      firstSeen: '2026-12-01',
      lastSeen: '2026-12-01',
    } as never;
    const amOnly = await scan({
      components: ['am'],
      realm: 'alpha',
      baseline: stale,
      pruneBaseline: true,
    });
    expect(amOnly.summary.byStatus.resolved).toBe(0);
    expect(amOnly.nextBaseline.findings['SEC-IDM-00000009']).toEqual(
      stale.findings['SEC-IDM-00000009']
    );
  });

  it('refuses a baseline that has an old record, before the first request', async () => {
    const error = await scan({
      components: ['idm'],
      baseline: { schema: 1, findings: { 'SEC-XID-AAAAAAAA': { check: 'x' } } },
    }).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(FrodoError);
    expect(tenant.requests).toEqual([]);
    expect(idmRequests()).toEqual([]);
  });
});

describe('the mitigation of a finding that belongs to no realm', () => {
  const finding = async (): Promise<SecurityFinding> =>
    idmFindings(await scan({ components: ['idm'] }))[0];
  const realmless =
    /belongs to no realm, and the mitigation of such a finding is not offered/;

  it.each(['plan', 'apply'] as const)(
    'is refused by %s, and nothing is requested or written',
    async (verb) => {
      const found = await finding();
      const before = tenant.requests.length;
      const idmBefore = idmRequests().length;
      const frodo = instance();
      const call =
        verb === 'plan'
          ? frodo.security.mitigate.plan([found], {
              versions: VERSIONS,
              layers: [layer],
            })
          : frodo.security.mitigate.apply([found], {
              versions: VERSIONS,
              layers: [layer],
              approvals: [],
              saveJournal: async () => undefined,
            } as never);
      const error = await call.catch((thrown) => thrown);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toMatch(realmless);
      expect(error.message).toContain('The entry 0 of the findings');
      expect(tenant.requests.length).toBe(before);
      expect(idmRequests().length).toBe(idmBefore);
    }
  );

  it('is not given the realm of the instance, the root realm or a realm that a polluted prototype holds', async () => {
    const found = await finding();
    const frodo = instance();
    for (const realm of [undefined, 'alpha', '/']) {
      const error = await frodo.security.mitigate
        .plan([found], { versions: VERSIONS, layers: [layer], realm })
        .catch((thrown) => thrown);
      expect(error.message).toMatch(realmless);
    }
    await withPollutedPrototypes({ realm: '/alpha' }, async () => {
      const error = await frodo.security.mitigate
        .plan([found], { versions: VERSIONS, layers: [layer] })
        .catch((thrown) => thrown);
      expect(error.message).toMatch(realmless);
    });
    expect(tenant.requests).toEqual([]);
  });

  it('is refused by revert when a journal holds an entry that has no realm', async () => {
    const found = await finding();
    const frodo = instance();
    const idmBefore = idmRequests().length;
    const entry = {
      id: 'e1',
      run: 'run-1',
      findingId: found.id,
      check: found.check,
      status: 'applied',
    };
    const error = await frodo.security.mitigate
      .revert({
        journal: { schema: 1, entries: [entry] } as never,
        run: 'run-1',
        saveJournal: async () => undefined,
      })
      .catch((thrown) => thrown);
    expect(error).toBeInstanceOf(FrodoError);
    expect(tenant.requests).toEqual([]);
    expect(idmRequests()).toHaveLength(idmBefore);
  });
});
