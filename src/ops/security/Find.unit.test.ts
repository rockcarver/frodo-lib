/**
 * Run tests
 *
 *        npm run test:only Find.unit
 *
 * `frodo.security.find`: from the id of a finding to the finding. What it
 * refuses before anything is read, what it reads (the sources of the checks that
 * the id can name, once each, and nothing else), what it says about itself (it
 * is scoped, it never makes a baseline), what a baseline is for (the status of
 * what was found, and never evidence), how it numbers findings that collide, and
 * what it does when a read does not answer. That it returns what a full scan
 * returns, for every finding of the golden cases and the recorded journeys, is
 * `Find.equality`. The scan is the facade's own; the sources and the lists are
 * injected. No tenant, no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  findShortCollision,
  findShortCollisionBetween,
} from '../../test/utils/SecurityCollisionKit';
import {
  config,
  FAILURE,
  journey,
  ref,
  SUCCESS,
} from '../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  nodeReadsOf,
} from '../../test/utils/SecurityScopedJourneysKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityFindingDigest, securityFindingShortId } from './Evaluate';
import { findSecurityFinding, securityRealmPaths } from './Find';
import {
  createSecuritySubjectHold,
  createSecuritySubjectListers,
  type SecuritySubjectLister,
} from './Locate';
import Security from './SecurityOps';
import type {
  SecurityBaseline,
  SecurityCheck,
  SecurityScope,
} from './SecurityTypes';
import {
  MAX_SECURITY_NODE_READS,
  readJourneysSecuritySourceWithCoverage,
} from './Sources/Journeys';

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const security = Security(state);
const loaded = loadSecurityCatalogue({ policy, versions, mode: 'author' });
const byId = (id: string): SecurityCheck =>
  loaded.checks.find((check) => check.id === id) as SecurityCheck;
const implicit = byId('oauth2.client.implicit-grant');
const password = byId('oauth2.client.password-grant');

const digestOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingDigest({
    component: 'am',
    check: check.id,
    realm,
    subjectType: check.subject.type,
    subjectId,
  });
const shortOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingShortId(check.family, digestOf(check, subjectId, realm));

const client = (id: string, grants: string[]) => ({
  _id: id,
  advancedOAuth2ClientConfig: { grantTypes: grants },
});

type Answers = Record<string, unknown>;

/** What the sources answer, the calls that were made, and the lists, as spies. */
function worldOf(answers: Answers) {
  const calls: Array<{ name: string; scope?: SecurityScope }> = [];
  const readSource = (name: string, scope?: SecurityScope) => {
    calls.push({ name, scope: structuredClone(scope) });
    const answer = structuredClone(answers[name]);
    const subjects = scope?.subjects;
    if (subjects && Array.isArray(answer))
      return answer.filter((element) =>
        subjects.includes((element as { _id?: string })?._id as string)
      );
    return answer;
  };
  const idsOf = (source: string) =>
    (Array.isArray(answers[source]) ? (answers[source] as unknown[]) : [])
      .map((element) => (element as { _id?: unknown })?._id)
      .filter((id): id is string => typeof id === 'string');
  const journeys = jest.fn<SecuritySubjectLister>(() => ({
    ids: idsOf('journeys'),
  }));
  const clients = jest.fn<SecuritySubjectLister>(() => ({
    ids: idsOf('oauth2-clients'),
  }));
  const readRealms = jest.fn(async () => ['/alpha']);
  return {
    calls,
    readSource,
    journeys,
    clients,
    readRealms,
    options: {
      realm: 'alpha',
      versions,
      readSource,
      listers: { journeys, 'oauth2-clients': clients },
      readRealms,
    },
  };
}

/** The scan of the same answers: what `find` has to return pieces of. */
const scanOf = (
  answers: Answers,
  options: Record<string, unknown> = {}
): ReturnType<typeof security.scan> =>
  security.scan({
    realm: 'alpha',
    versions,
    readSource: (name) => structuredClone(answers[name]),
    ...options,
  });

describe('what is refused before anything is read', () => {
  const NOT_FINDING_IDS: Array<[string, unknown]> = [
    ['an empty text', ''],
    ['nothing', undefined],
    ['null', null],
    ['a number', 5],
    ['an object', {}],
    ['a list', ['SEC-OA2-5A9D4C1D']],
    ['a NUL character', 'SEC-OA2-5A9D4C1D\u0000'],
    ['a bell', 'SEC-OA2-5A9D4C1D\u0007'],
    ['an escape sequence', 'SEC-OA2-\u001b[31m5A9D4C1D'],
    ['lower case digits', 'SEC-OA2-5a9d4c1d'],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['the family __proto__', 'SEC-__proto__-5A9D4C1D'],
    ['the family constructor', 'SEC-constructor-5A9D4C1D'],
    ['a text of ten million characters', `SEC-OA2-${'A'.repeat(10_000_000)}`],
    ['a family that has no check', 'SEC-ZZZ-5A9D4C1D'],
  ];

  it.each(NOT_FINDING_IDS)(
    'refuses %s, reads nothing, and says nothing of it',
    async (_name, id) => {
      const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
      const started = Date.now();
      const result = await security.find(id as string, world.options);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(result.status).toBe('refused');
      expect(result.findings).toEqual([]);
      expect(result.refusal?.reason).toMatch(/malformed|unknown-family/);
      expect(result.scope).toMatchObject({
        scoped: true,
        checks: [],
        realms: [],
        sources: [],
        candidates: 0,
        partners: 0,
      });
      expect(result.coverage.complete).toBe(false);
      expect(world.calls).toEqual([]);
      expect(world.journeys).not.toHaveBeenCalled();
      expect(world.clients).not.toHaveBeenCalled();
      expect(world.readRealms).not.toHaveBeenCalled();
      // a small answer, whatever was typed
      expect(JSON.stringify(result).length).toBeLessThan(5000);
    }
  );

  it('does not repeat what was typed in the refusal', async () => {
    const marker = 'SECRETMARKER';
    for (const id of [
      `${marker}-1`,
      `SEC-OA2-${marker}`,
      `SEC-${marker}-ABCDEF01`,
    ]) {
      const result = await security.find(id, worldOf({}).options);
      expect(result.refusal?.text).not.toContain(marker);
    }
  });

  it.each([
    ['an empty text', ''],
    ['a path that climbs', '../alpha'],
    ['a realm with a NUL character', 'al\u0000pha'],
    ['a realm with a control character', 'al\u001bpha'],
    ['a realm with a space', 'al pha'],
    ['a text of a megabyte', 'a'.repeat(1_000_000)],
    ['513 characters', 'a'.repeat(513)],
  ])('refuses a realm that is %s, and reads nothing', async (_name, realm) => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...world.options,
      realm,
    });
    expect(result.status).toBe('refused');
    expect(result.refusal?.reason).toBe('realm');
    expect(world.calls).toEqual([]);
    expect(world.clients).not.toHaveBeenCalled();
    expect(JSON.stringify(result).length).toBeLessThan(5000);
  });

  it('refuses an id that needs a realm when there is none to search and no way to list them', async () => {
    const world = worldOf({});
    const result = await security.find(shortOf(implicit, 'c1'), {
      versions,
      readSource: world.readSource,
      listers: { 'oauth2-clients': world.clients },
      readRealms: undefined,
      // the realms of the deployment are read from the tenant when this is not given: here it is not a function
      ...({ readRealms: 'alpha' } as never),
    });
    expect(result.refusal?.reason).toBe('no-realm');
    expect(world.calls).toEqual([]);
  });

  it('says that no loaded check has the family when a layer disabled every check of it', async () => {
    const world = worldOf({ journeys: [] });
    const journeyIds = loaded.checks
      .filter((check) => check.read === 'journeys')
      .map((check) => check.id);
    expect(journeyIds.length).toBeGreaterThan(0);
    const result = await security.find('SEC-JRN-5A9D4C1D', {
      ...world.options,
      layers: [
        {
          schema: 1,
          catalogue: 'customer',
          namespace: 'xx',
          disable: journeyIds,
          checks: [],
        },
      ],
    });
    expect(result.status).toBe('refused');
    expect(result.refusal).toEqual({
      reason: 'unknown-family',
      text: 'No loaded check has the family that the finding id names',
    });
    expect(world.journeys).not.toHaveBeenCalled();
  });
});

describe('an option that cannot be used is an error, as it is for a scan', () => {
  const id = 'SEC-OA2-5A9D4C1D';
  it.each([
    ['an unknown risk to fail on', { failOn: 'huge' }],
    ['a baseline that is not a baseline', { baseline: { schema: 7 } }],
    ['versions without the library', { versions: { cli: '1.0.0' } }],
  ])('throws for %s, and reads nothing', async (_name, over) => {
    const world = worldOf({});
    await expect(
      security.find(id, { ...world.options, ...(over as object) })
    ).rejects.toBeInstanceOf(FrodoError);
    expect(world.calls).toEqual([]);
    expect(world.clients).not.toHaveBeenCalled();
  });

  it('refuses options that throw when they are read, with a fixed text', async () => {
    const hostile = {};
    Object.defineProperty(hostile, 'realm', {
      get: () => {
        throw new Error('SECRETMARKER');
      },
      enumerable: true,
    });
    await expect(security.find(id, hostile)).rejects.toThrow(
      'The options cannot be read'
    );
    const trap = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('SECRETMARKER');
        },
      }
    );
    await expect(security.find(id, trap)).rejects.toThrow(
      'The options cannot be read'
    );
  });
});

describe('what it reads', () => {
  it('reads the sources of the checks that the id can name, once each, and no other', async () => {
    const answers = {
      'oauth2-clients': [client('c1', ['implicit']), client('c2', ['code'])],
      'authn-settings': { accountlockout: { loginFailureLockoutMode: true } },
      'session-service': { maxIdleTime: 5 },
      journeys: [{ _id: 'login' }],
    };
    const world = worldOf(answers);
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.status).toBe('found');
    expect(result.findings).toHaveLength(1);
    // the scan reads every source that a loaded check reads; the search read one
    expect(world.calls).toEqual([
      {
        name: 'oauth2-clients',
        scope: { checks: [implicit.id], subjects: ['c1'] },
      },
    ]);
    expect(world.clients).toHaveBeenCalledTimes(1);
    expect(world.journeys).not.toHaveBeenCalled();
    expect(world.readRealms).not.toHaveBeenCalled();
    expect(result.scope).toEqual({
      scoped: true,
      checks: [implicit.id],
      realms: ['/alpha'],
      sources: ['oauth2-clients'],
      candidates: 1,
      partners: 0,
    });
    const full = await scanOf(answers);
    const mine = full.findings.find(
      (finding) => finding.check === implicit.id && finding.subject.id === 'c1'
    );
    expect(result.findings).toEqual([mine]);
  });

  it('finds the two ids that the library pins from the realm alone: no list, no realms, one source', async () => {
    for (const [id, source, answer, check] of [
      [
        'SEC-ATH-5A9D4C1D',
        'authn-settings',
        { accountlockout: { loginFailureLockoutMode: false } },
        'authn.lockout-disabled',
      ],
      [
        'SEC-SES-B998955A',
        'session-service',
        { maxIdleTime: 30 },
        'session.idle-timeout-long',
      ],
    ] as const) {
      const world = worldOf({ [source]: answer });
      const result = await security.find(id, world.options);
      expect(result.status).toBe('found');
      expect(result.findings.map((finding) => finding.id)).toEqual([id]);
      expect(world.calls.map((call) => call.name)).toEqual([source]);
      // a source that has no list is read for its checks, and no subject is a scope for it
      expect(world.calls[0].scope).toEqual({ checks: [check] });
      expect(world.journeys).not.toHaveBeenCalled();
      expect(world.clients).not.toHaveBeenCalled();
      expect(world.readRealms).not.toHaveBeenCalled();
      expect(result.located.read).toEqual([]);
      expect(result.coverage.complete).toBe(true);
    }
  });

  it('is not found after the lists, and never reads a source or falls back to a scan', async () => {
    const world = worldOf({
      'oauth2-clients': [client('c1', ['implicit'])],
      journeys: [{ _id: 'login' }],
    });
    for (const id of ['SEC-OA2-00000000', 'SEC-JRN-00000000']) {
      const result = await security.find(id, world.options);
      expect(result.status).toBe('not-found');
      expect(result.findings).toEqual([]);
      expect(result.coverage.complete).toBe(true);
      expect(result.scope).toMatchObject({
        sources: [],
        checks: [],
        candidates: 0,
      });
      expect(result.located.searched.pairs).toBeGreaterThan(0);
    }
    expect(world.calls).toEqual([]);
    expect(world.clients).toHaveBeenCalledTimes(1);
    expect(world.journeys).toHaveBeenCalledTimes(1);
    // a settings id that names nothing needs no list at all
    const settings = await security.find('SEC-SES-00000000', world.options);
    expect(settings.status).toBe('not-found');
    expect(world.calls).toEqual([]);
  });

  it('is not found for a subject that is there and is no finding: a candidate is not a finding', async () => {
    const answers = { 'oauth2-clients': [client('c1', ['code'])] };
    const world = worldOf(answers);
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.status).toBe('not-found');
    expect(result.findings).toEqual([]);
    expect(result.scope.candidates).toBe(1);
    expect(result.scope.sources).toEqual(['oauth2-clients']);
    expect(result.coverage.complete).toBe(true);
    const full = await scanOf(answers);
    expect(
      full.findings.filter((finding) => finding.check === implicit.id)
    ).toEqual([]);
  });

  it('is not found for a subject that is gone, and the record of a baseline is no evidence of it', async () => {
    const before = { 'oauth2-clients': [client('gone', ['implicit'])] };
    const first = await scanOf(before);
    const id = first.findings.find((finding) => finding.check === implicit.id)
      ?.id as string;
    expect(id).toBe(shortOf(implicit, 'gone'));
    // the record of the finding is in the baseline, and the client is not in the tenant any more
    const baseline = first.nextBaseline as SecurityBaseline;
    expect(JSON.stringify(baseline)).toContain(id);
    const world = worldOf({ 'oauth2-clients': [client('other', ['code'])] });
    const result = await security.find(id, { ...world.options, baseline });
    expect(result.status).toBe('not-found');
    expect(result.findings).toEqual([]);
    expect(Object.keys(result)).not.toContain('resolved');
    expect(JSON.stringify(result)).not.toContain('gone');
    // and the scan agrees: the record is resolved there, and a lookup of it finds no finding
    const second = await scanOf(
      { 'oauth2-clients': [client('other', ['code'])] },
      { baseline }
    );
    expect(second.findings.map((finding) => finding.id)).not.toContain(id);
  });

  it('gives a finding the status that its identity has in the baseline, and the scan gives it', async () => {
    const answers = { 'oauth2-clients': [client('c1', ['implicit'])] };
    const first = await scanOf(answers);
    const id = shortOf(implicit, 'c1');
    const accepted = security.baseline.accept(
      first.nextBaseline as SecurityBaseline,
      { id, owner: 'alpha', reason: 'known', now: new Date('2026-12-01') }
    );
    for (const baseline of [null, first.nextBaseline, accepted]) {
      const world = worldOf(answers);
      const options = {
        baseline: baseline as SecurityBaseline | null,
        now: new Date('2026-12-02'),
      };
      const found = await security.find(id, { ...world.options, ...options });
      const full = await scanOf(answers, options);
      expect(found.findings).toEqual(
        full.findings.filter((finding) => finding.id === id)
      );
      expect(found.findings).toHaveLength(1);
    }
    const statuses = [];
    for (const baseline of [null, first.nextBaseline, accepted])
      statuses.push(
        (
          await security.find(id, {
            ...worldOf(answers).options,
            baseline: baseline as SecurityBaseline | null,
            now: new Date('2026-12-02'),
          })
        ).findings[0].status
      );
    expect(statuses).toEqual(['new', 'known', 'acknowledged']);
  });

  it('reads the status of an acknowledgement at the date that it is given', async () => {
    const answers = { 'oauth2-clients': [client('c1', ['implicit'])] };
    const id = shortOf(implicit, 'c1');
    const first = await scanOf(answers);
    const accepted = security.baseline.accept(
      first.nextBaseline as SecurityBaseline,
      {
        id,
        owner: 'alpha',
        reason: 'known',
        expires: '2026-12-10',
        now: new Date('2026-12-01'),
      }
    );
    const statusAt = async (now: string) => {
      const options = { baseline: accepted, now: new Date(now) };
      const found = await security.find(id, {
        ...worldOf(answers).options,
        ...options,
      });
      const full = await scanOf(answers, options);
      expect(found.findings).toEqual(
        full.findings.filter((finding) => finding.id === id)
      );
      return found.findings[0].status;
    };
    expect(await statusAt('2026-12-05')).toBe('acknowledged');
    expect(await statusAt('2026-12-20')).toBe('reopened');
  });

  it('is never a baseline: no next baseline, no resolved record, no claim about another finding', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    const names = new Set<string>();
    const walk = (value: unknown) => {
      if (value === null || typeof value !== 'object') return;
      for (const [key, item] of Object.entries(value)) {
        names.add(key);
        walk(item);
      }
    };
    walk(result);
    for (const forbidden of ['nextBaseline', 'resolved', 'baseline'])
      expect(names.has(forbidden)).toBe(false);
    expect(Object.keys(result).sort()).toEqual([
      'coverage',
      'evaluatedOn',
      'findings',
      'located',
      'preview',
      'profile',
      'scope',
      'status',
    ]);
    expect(result.scope.scoped).toBe(true);
  });
});

describe('what it shows of the subjects that it located', () => {
  const shortOfImplicit = (id: string) => digestOf(implicit, id).slice(0, 8);

  it('shows a subject as a finding shows it and never whole, and has no member that holds the whole one, for a candidate and for a partner', async () => {
    // two clients that share the short form, and the second has an id of more than 4,096 characters
    const [near, far] = findShortCollisionBetween(
      shortOfImplicit,
      shortOfImplicit,
      (index) => `client-${index}`,
      (index) => `long-${'x'.repeat(4200)}-${index}`
    );
    expect(far.length).toBeGreaterThan(4100);
    for (const typed of [
      shortOfImplicit(near),
      digestOf(implicit, near).slice(0, 12),
      digestOf(implicit, far).slice(0, 12),
    ].map((digits) => `SEC-OA2-${digits}`)) {
      const world = worldOf({
        'oauth2-clients': [near, far].map((id) => client(id, ['implicit'])),
      });
      const result = await security.find(typed, world.options);
      expect(result.status).toBe('found');
      const pairs = [...result.located.candidates, ...result.located.partners];
      // the short form names both; twelve digits name one and the other is its partner
      expect(pairs).toHaveLength(2);
      for (const pair of pairs) {
        expect('subjectId' in pair).toBe(false);
        expect('longId' in pair).toBe(false);
        expect(pair.subjectIdShown.length).toBeLessThan(far.length);
      }
      // nothing of the result holds the long id whole, in whatever member (the cut is at 4,096 characters)
      expect(JSON.stringify(result)).not.toContain(far);
    }
  }, 60_000);

  it('shows a subject of more than 4,096 characters as the scan shows it: cut', async () => {
    const long = `long-${'y'.repeat(6000)}`;
    const answers = { 'oauth2-clients': [client(long, ['implicit'])] };
    const full = await scanOf(answers);
    const result = await security.find(
      shortOf(implicit, long),
      worldOf(answers).options
    );
    expect(result.status).toBe('found');
    expect(result.findings).toEqual(
      full.findings.filter(
        (finding) =>
          finding.check === implicit.id && finding.id === result.findings[0]?.id
      )
    );
    expect(result.located.candidates[0].subjectIdShown).toBe(
      result.findings[0].subject.id
    );
    expect(result.located.candidates[0].subjectIdShown).not.toBe(long);
  });
});

describe('the realms of a search', () => {
  /** A deployment with three realms whose clients differ, for the realm that a run reads. */
  const clientsOf: Record<string, unknown[]> = {
    '/': [client('root', ['implicit'])],
    '/alpha': [client('a1', ['code'])],
    '/bravo': [client('b1', ['implicit']), client('a1', ['code'])],
  };
  const lister = jest.fn<SecuritySubjectLister>(({ realm }) => ({
    ids: (clientsOf[realm as string] as Array<{ _id: string }>).map(
      (item) => item._id
    ),
  }));
  const readerFor = jest.fn(
    (realm: string | undefined) => (name: string, scope?: SecurityScope) => {
      const answer =
        name === 'oauth2-clients' ? clientsOf[realm as string] : undefined;
      return structuredClone(
        scope?.subjects
          ? (answer ?? []).filter((item) =>
              scope.subjects?.includes((item as { _id: string })._id)
            )
          : answer
      );
    }
  );
  beforeEach(() => {
    lister.mockClear();
    readerFor.mockClear();
  });

  it('searches every realm of the deployment when none is given, and evaluates only the realm that has the finding', async () => {
    const readRealms = jest.fn(async () => ['/', '/alpha', '/bravo']);
    const reference = await security.scan({
      realm: 'bravo',
      versions,
      readSource: (name) =>
        name === 'oauth2-clients'
          ? structuredClone(clientsOf['/bravo'])
          : undefined,
    });
    const id = shortOf(implicit, 'b1', '/bravo');
    const result = await findSecurityFinding(
      {
        id,
        versions,
        state,
        listers: { 'oauth2-clients': lister },
        readRealms,
      },
      { readerFor }
    );
    expect(result.status).toBe('found');
    expect(result.findings).toEqual(
      reference.findings.filter((finding) => finding.id === id)
    );
    expect(readRealms).toHaveBeenCalledTimes(1);
    expect(lister.mock.calls.map(([request]) => request.realm)).toEqual([
      '/',
      '/alpha',
      '/bravo',
    ]);
    expect(result.scope.realms).toEqual(['/bravo']);
    expect(readerFor.mock.calls.map(([realm]) => realm)).toEqual(['/bravo']);
    expect(result.located.searched.realms).toEqual(['/', '/alpha', '/bravo']);
  });

  it('searches the one realm that it is given, and does not list the realms', async () => {
    const readRealms = jest.fn(async () => ['/', '/alpha', '/bravo']);
    const result = await findSecurityFinding(
      {
        id: shortOf(implicit, 'root', '/'),
        realm: '/',
        versions,
        state,
        listers: { 'oauth2-clients': lister },
        readRealms,
      },
      { readerFor }
    );
    expect(result.status).toBe('found');
    expect(readRealms).not.toHaveBeenCalled();
    expect(lister).toHaveBeenCalledTimes(1);
    expect(result.scope.realms).toEqual(['/']);
    // a client of another realm is not found in this one
    const other = await findSecurityFinding(
      {
        id: shortOf(implicit, 'b1', '/bravo'),
        realm: 'alpha',
        versions,
        state,
        listers: { 'oauth2-clients': lister },
        readRealms,
      },
      { readerFor }
    );
    expect(other.status).toBe('not-found');
  });

  it.each([
    ['the root realm', [{ name: '/', parentPath: null }], ['/']],
    ['the root realm by its name', [{ name: 'root' }], ['/']],
    ['a realm of the root', [{ name: 'alpha', parentPath: '/' }], ['/alpha']],
    [
      'a realm of a realm',
      [{ name: 'sub', parentPath: '/alpha' }],
      ['/alpha/sub'],
    ],
    ['a realm that has no name', [{ parentPath: '/' }, null, 5, 'x'], []],
  ])(
    'takes the path of %s from the realms of the tenant',
    (_name, realms, paths) => {
      expect(securityRealmPaths(realms)).toEqual(paths);
    }
  );

  it.each([
    ['nothing', undefined],
    ['a text', 'alpha'],
    ['a proxy', new Proxy([{ name: 'alpha' }], {})],
    ['an object', { name: 'alpha' }],
  ])('takes no realm from %s', (_name, answer) => {
    expect(securityRealmPaths(answer)).toEqual([]);
  });

  it('reads no getter of a realm', () => {
    let run = false;
    const realm = {};
    Object.defineProperty(realm, 'name', {
      get: () => {
        run = true;
        return 'alpha';
      },
    });
    expect(securityRealmPaths([realm])).toEqual([]);
    expect(run).toBe(false);
  });
});

describe('a finding of the component that has no realm', () => {
  const rule = (id: string, pattern: string) => ({ _id: id, pattern });
  const idmCheck = {
    ...implicit,
    id: 'xx.idm-rules',
    family: 'XID',
    read: 'idm-access',
    guide: [],
    requires: { lib: '5.0.0-78' },
    subject: { type: 'idm-rule', id: '{element._id}' },
    evidence: ['pattern'],
    evaluate: { type: 'each', where: { path: 'pattern', op: 'present' } },
    mitigation: [
      {
        level: 1,
        strategy: 'manual',
        summary: 'Review the rule.',
        manual: { console: 'Access' },
        reversible: false,
      },
    ],
  } as unknown as SecurityCheck;
  // the source of the component that has no realm needs a newer library than the other sources
  const idmVersions = { lib: '5.0.0-99' };
  const answers = {
    'idm-access': [rule('open', '*'), rule('other', '*')],
  };
  const idmId = (subject: string) =>
    securityFindingShortId(
      'XID',
      securityFindingDigest({
        component: 'idm',
        check: 'xx.idm-rules',
        subjectType: 'idm-rule',
        subjectId: subject,
      })
    );
  const lister = jest.fn<SecuritySubjectLister>(() => ({
    ids: ['open', 'other'],
  }));
  beforeEach(() => lister.mockClear());

  it('is found whatever realm was given, with the id that a scan of that realm gives it', async () => {
    const full = await scanOf(answers, {
      layers: [idmCheck],
      versions: idmVersions,
    });
    const mine = full.findings.find(
      (finding) =>
        finding.subject.id === 'open' && finding.check === idmCheck.id
    );
    expect(mine?.id).toBe(idmId('open'));
    expect('realm' in (mine as object)).toBe(false);
    const world = worldOf(answers);
    const result = await security.find(idmId('open'), {
      ...world.options,
      layers: [idmCheck],
      versions: idmVersions,
      listers: { 'idm-access': lister },
    });
    expect(result.findings).toEqual([mine]);
    // a family whose checks all have no realm is searched and evaluated without one
    expect(result.scope.realms).toEqual([]);
    expect(world.calls).toEqual([
      {
        name: 'idm-access',
        scope: { checks: ['xx.idm-rules'] },
      },
    ]);
    // the realm that was given is not part of what the finding is
    const elsewhere = await security.find(idmId('open'), {
      ...world.options,
      realm: 'bravo',
      layers: [idmCheck],
      versions: idmVersions,
      listers: { 'idm-access': lister },
    });
    expect(elsewhere.findings).toEqual([mine]);
  });

  it('is found in a run of no realm when several realms are searched, and no realm is read for it', async () => {
    const full = await scanOf(answers, {
      layers: [idmCheck],
      versions: idmVersions,
      components: ['idm'],
      realm: undefined,
    });
    const mine = full.findings.find((finding) => finding.subject.id === 'open');
    const readerFor = jest.fn((realm: string | undefined) => (name: string) => {
      void realm;
      return structuredClone((answers as Record<string, unknown>)[name]);
    });
    const readRealms = jest.fn(async () => ['/alpha', '/bravo']);
    const result = await findSecurityFinding(
      {
        id: idmId('open'),
        versions: idmVersions,
        state,
        layers: [idmCheck],
        listers: { 'idm-access': lister },
        readRealms,
      },
      { readerFor }
    );
    expect(result.findings).toEqual([mine]);
    expect(result.scope.realms).toEqual([]);
    expect(readerFor.mock.calls).toEqual([[undefined]]);
    // the list of the component that has no realm is read once, and not for each realm
    expect(lister).toHaveBeenCalledTimes(1);
    expect(lister.mock.calls[0][0].realm).toBeUndefined();
  });
});

describe('a finding of a component that has a realm and one that has none, in one family', () => {
  const manual = [
    {
      level: 1,
      strategy: 'manual',
      summary: 'Review.',
      manual: { console: 'Console' },
      reversible: false,
    },
  ];
  const amCheck = {
    ...implicit,
    id: 'xx.am-clients',
    family: 'XCL',
    guide: [],
    mitigation: manual,
    evidence: ['coreOAuth2ClientConfig.redirectionUris'],
    evaluate: {
      type: 'each',
      where: { path: 'coreOAuth2ClientConfig.redirectionUris', op: 'present' },
    },
  } as unknown as SecurityCheck;
  const idmCheck = {
    ...implicit,
    id: 'xx.idm-rules',
    family: 'XCL',
    read: 'idm-access',
    guide: [],
    requires: { lib: '5.0.0-78' },
    mitigation: manual,
    subject: { type: 'idm-rule', id: '{element._id}' },
    evidence: ['pattern'],
    evaluate: { type: 'each', where: { path: 'pattern', op: 'present' } },
  } as unknown as SecurityCheck;
  const idmDigest = (id: string) =>
    securityFindingDigest({
      component: 'idm',
      check: 'xx.idm-rules',
      subjectType: 'idm-rule',
      subjectId: id,
    });
  const [clientId, ruleId] = findShortCollisionBetween(
    (id) => digestOf(amCheck, id).slice(0, 8),
    (id) => idmDigest(id).slice(0, 8),
    (index) => `thing-${index}`,
    (index) => `thing-${index}`
  );
  const answers = {
    'oauth2-clients': [
      { _id: clientId, coreOAuth2ClientConfig: { redirectionUris: ['x'] } },
    ],
    'idm-access': [{ _id: ruleId, pattern: '*' }],
  };
  const options = {
    layers: [amCheck, idmCheck],
    versions: { lib: '5.0.0-99' },
  };

  it('numbers both in the run of the realm, with the longer ids that the scan of that realm gives them', async () => {
    const full = await scanOf(answers, options);
    const both = full.findings.filter((finding) =>
      ['xx.am-clients', 'xx.idm-rules'].includes(finding.check)
    );
    expect(both).toHaveLength(2);
    expect(both[0].id).toHaveLength('SEC-XCL-'.length + 12);
    const world = worldOf(answers);
    const result = await security.find(
      `SEC-XCL-${digestOf(amCheck, clientId).slice(0, 8)}`,
      {
        ...world.options,
        ...options,
        listers: {
          ...world.options.listers,
          'idm-access': () => ({ ids: [ruleId] }),
        },
      }
    );
    expect(result.findings).toEqual(both);
    expect(result.scope.realms).toEqual(['/alpha']);
    expect(result.scope.checks).toEqual(['xx.am-clients', 'xx.idm-rules']);
    // the one that has a realm, named by the digits that it has
    const named = await security.find(both[0].id, {
      ...world.options,
      ...options,
      listers: {
        ...world.options.listers,
        'idm-access': () => ({ ids: [ruleId] }),
      },
    });
    expect(named.findings).toEqual([both[0]]);
  });
});

describe('findings that collide on the short form of the id are numbered as the scan numbers them', () => {
  const [one, two] = findShortCollision(
    (id) => digestOf(implicit, id).slice(0, 8),
    (index) => `client-${index}`
  );
  const ofSubject = (
    report: Awaited<ReturnType<typeof scanOf>>,
    check: SecurityCheck,
    subject: string
  ) =>
    report.findings.find(
      (finding) => finding.check === check.id && finding.subject.id === subject
    );

  it('returns every finding that the short form names, each with the longer id that the scan gives it', async () => {
    const answers = {
      'oauth2-clients': [client(one, ['implicit']), client(two, ['implicit'])],
    };
    const full = await scanOf(answers);
    const mine = [one, two].map((id) => ofSubject(full, implicit, id));
    expect(mine[0]?.id).toHaveLength('SEC-OA2-'.length + 12);
    const world = worldOf(answers);
    const result = await security.find(shortOf(implicit, one), world.options);
    expect(result.status).toBe('found');
    expect(result.findings).toEqual(
      full.findings.filter((finding) => [one, two].includes(finding.subject.id))
    );
    expect(result.scope.candidates).toBe(2);
    expect(result.scope.partners).toBe(0);
    expect(world.calls).toHaveLength(1);
  });

  it.each([12, 20, 64])(
    'returns the one that %d digits name, with the id that the scan gives it, because the other is evaluated with it',
    async (length) => {
      const answers = {
        'oauth2-clients': [
          client(one, ['implicit']),
          client(two, ['implicit']),
        ],
      };
      const full = await scanOf(answers);
      const typed = `SEC-OA2-${digestOf(implicit, one).slice(0, length)}`;
      const world = worldOf(answers);
      const result = await security.find(typed, world.options);
      expect(result.findings).toEqual([ofSubject(full, implicit, one)]);
      expect(result.findings[0].id).toBe(
        `SEC-OA2-${digestOf(implicit, one).slice(0, 12)}`
      );
      expect(result.scope.candidates).toBe(1);
      expect(result.scope.partners).toBe(1);
      // the partner was read for its id, and is not part of the answer
      expect(world.calls[0].scope?.subjects?.sort()).toEqual([one, two].sort());
    }
  );

  it('prints the short id when the pair that shares it is not a finding: the longer id is a guess', async () => {
    const answers = {
      'oauth2-clients': [client(one, ['implicit']), client(two, ['code'])],
    };
    const full = await scanOf(answers);
    const mine = ofSubject(full, implicit, one);
    expect(mine?.id).toBe(shortOf(implicit, one));
    const result = await security.find(
      shortOf(implicit, one),
      worldOf(answers).options
    );
    expect(result.located.candidates).toHaveLength(2);
    expect(
      result.located.candidates.every((candidate) => !('longId' in candidate))
    ).toBe(true);
    expect(result.findings).toEqual([mine]);
    expect(result.findings[0].id).toHaveLength('SEC-OA2-'.length + 8);
  });

  it('numbers the findings of two checks of one family that collide, in the order of the catalogue', async () => {
    const [left, right] = findShortCollisionBetween(
      (id) => digestOf(implicit, id).slice(0, 8),
      (id) => digestOf(password, id).slice(0, 8),
      (index) => `client-${index}`,
      (index) => `client-${index}`
    );
    const answers = {
      'oauth2-clients': [
        client(left, ['implicit']),
        client(right, ['password']),
      ],
    };
    const full = await scanOf(answers);
    const short = await security.find(
      shortOf(implicit, left),
      worldOf(answers).options
    );
    expect(short.findings).toEqual(
      full.findings.filter((finding) =>
        [left, right].includes(finding.subject.id)
      )
    );
    expect(short.findings).toHaveLength(2);
    for (const finding of full.findings.filter((item) =>
      [left, right].includes(item.subject.id)
    )) {
      const named = await security.find(finding.id, worldOf(answers).options);
      expect(named.findings).toEqual([finding]);
    }
  });

  it('numbers them by hand-over too: a client list that is read once gives the same ids as a scan of it', async () => {
    const pages = [
      [client('x1', ['code']), client(one, ['implicit'])],
      [client('x2', ['code'])],
      [client(two, ['implicit']), client('x3', ['code'])],
    ];
    let reads = 0;
    const readers = {
      readOAuth2ClientPages: async function* () {
        reads++;
        for (const page of pages) yield structuredClone(page) as never;
      } as never,
      readJourneys: (async () => []) as never,
    };
    const full = await security.scan({
      realm: 'alpha',
      versions,
      readSource: async (name) =>
        name === 'oauth2-clients'
          ? (async function* () {
              for (const page of pages) yield structuredClone(page);
            })()
          : undefined,
    });
    for (const typed of [
      shortOf(implicit, one),
      `SEC-OA2-${digestOf(implicit, two).slice(0, 12)}`,
    ]) {
      reads = 0;
      const result = await findSecurityFinding(
        { id: typed, realm: 'alpha', versions, state },
        {
          readers,
          readerFor: () => () => {
            throw new Error('a source that the search must not read');
          },
        }
      );
      const digits = typed.slice('SEC-OA2-'.length);
      expect(result.findings).toEqual(
        full.findings.filter(
          (finding) =>
            finding.check === implicit.id &&
            [one, two].some(
              (id) =>
                digestOf(implicit, id).startsWith(digits) &&
                finding.subject.id === id
            )
        )
      );
      expect(result.findings.length).toBeGreaterThan(0);
      // one read of the list, for the lister, and the evaluation read what it kept
      expect(reads).toBe(1);
      expect(result.coverage.complete).toBe(true);
    }
  });
});

describe('findings that agree on the first 12 digits of their ids, in different pages of the clients', () => {
  // Two clients of two checks of one family whose digests agree on 12 digits and not on 16, found by a search with the digest
  // of today. If the recipe of the id changes they stop agreeing: the first test fails and says so, and the others are not
  // green for nothing. The client of the password grant is in the first page, the one of the implicit grant in the second.
  const early = 'xb98704229';
  const late = 'xa85556368';
  const pages = [
    [client(early, ['password']), client('p1-other', ['code'])],
    [client('p2-other', ['code']), client(late, ['implicit'])],
    [client('p3-other', ['code'])],
  ];
  const digestsOf = (finding: { check: string; subject: { id: string } }) =>
    digestOf(byId(finding.check), finding.subject.id);

  it('is a pair that agrees on 12 digits and on no more (a guard of this test)', () => {
    const left = digestOf(password, early);
    const right = digestOf(implicit, late);
    expect(left.slice(0, 12)).toBe(right.slice(0, 12));
    expect(left.slice(0, 16)).not.toBe(right.slice(0, 16));
  });

  it('are numbered as the scan numbers them: the finding of the first page keeps 12 digits, the other gets 16', async () => {
    let reads = 0;
    const readers = {
      readOAuth2ClientPages: async function* () {
        reads++;
        for (const page of pages) yield structuredClone(page) as never;
      } as never,
      readJourneys: (async () => []) as never,
    };
    const full = await security.scan({
      realm: 'alpha',
      versions,
      readSource: async (name) =>
        name === 'oauth2-clients'
          ? (async function* () {
              for (const page of pages) yield structuredClone(page);
            })()
          : undefined,
    });
    const idOf = (subject: string) =>
      full.findings.find((finding) => finding.subject.id === subject)?.id;
    // what the scan prints: the one that is found first has the 12 digits
    expect(idOf(early)).toBe(
      `SEC-OA2-${digestOf(password, early).slice(0, 12)}`
    );
    expect(idOf(late)).toBe(`SEC-OA2-${digestOf(implicit, late).slice(0, 16)}`);
    for (const digits of [8, 12, 16, 20, 64]) {
      for (const [check, subject] of [
        [password, early],
        [implicit, late],
      ] as const) {
        const typed = `SEC-OA2-${digestOf(check, subject).slice(0, digits)}`;
        const wanted = full.findings.filter((finding) =>
          digestsOf(finding).startsWith(typed.slice('SEC-OA2-'.length))
        );
        reads = 0;
        const result = await findSecurityFinding(
          { id: typed, realm: 'alpha', versions, state },
          {
            readers,
            readerFor: () => () => {
              throw new Error('a source that the search must not read');
            },
          }
        );
        expect(wanted.length).toBeGreaterThan(0);
        expect(result.findings).toEqual(wanted);
        // the list is read once, for the lister, and the evaluation reads what it kept
        expect(reads).toBe(1);
        expect(result.coverage.complete).toBe(true);
      }
    }
  });

  it('keeps the pages that the clients came in, and the order of the clients in a page', async () => {
    const hold = createSecuritySubjectHold();
    const listers = createSecuritySubjectListers(
      { state },
      {
        readOAuth2ClientPages: async function* () {
          for (const page of pages) yield structuredClone(page) as never;
        } as never,
        readJourneys: (async () => []) as never,
      },
      hold
    );
    await listers['oauth2-clients']?.({
      realm: '/alpha',
      keep: (id) => id === early || id === late || id === 'p2-other',
    });
    expect(hold.clients.get('/alpha')).toEqual([
      [client(early, ['password'])],
      [client('p2-other', ['code']), client(late, ['implicit'])],
    ]);
  });
});

describe('a custom check', () => {
  const custom = (over: Record<string, unknown>) => ({
    ...password,
    id: 'xx.legacy-grant',
    family: 'XLG',
    guide: [],
    mitigation: [
      {
        level: 1,
        strategy: 'manual',
        summary: 'Review the client.',
        manual: { console: 'Applications' },
        reversible: false,
      },
    ],
    ...over,
  });
  const client2 = (id: string) => ({
    _id: id,
    advancedOAuth2ClientConfig: { grantTypes: ['legacy'] },
  });
  const eachLegacy = custom({
    evaluate: {
      type: 'each',
      where: {
        path: 'advancedOAuth2ClientConfig.grantTypes',
        op: 'containsAny',
        value: ['legacy'],
      },
    },
  }) as unknown as SecurityCheck;

  it('is found like a bundled one, through a layer that was given to the search', async () => {
    const answers = {
      'oauth2-clients': [client2('c1'), client('c2', ['code'])],
    };
    const full = await scanOf(answers, { layers: [eachLegacy] });
    expect(full.catalogue.notLoaded).toEqual([]);
    const mine = full.findings.find(
      (finding) => finding.check === 'xx.legacy-grant'
    );
    expect(mine?.id).toMatch(/^SEC-XLG-/);
    const world = worldOf(answers);
    const result = await security.find(mine?.id as string, {
      ...world.options,
      layers: [eachLegacy],
    });
    expect(result.findings).toEqual([mine]);
    expect(result.findings[0].origin).toBe('custom');
    expect(world.calls).toEqual([
      {
        name: 'oauth2-clients',
        scope: { checks: ['xx.legacy-grant'], subjects: ['c1'] },
      },
    ]);
    // without the layer the family is not known
    const without = await security.find(mine?.id as string, world.options);
    expect(without.refusal?.reason).toBe('unknown-family');
  });

  it('is not found when a layer disabled it, and a bundled check that a layer disabled is not found either', async () => {
    const answers = { 'oauth2-clients': [client('c1', ['implicit'])] };
    const id = shortOf(implicit, 'c1');
    const disabled = {
      schema: 1,
      catalogue: 'customer',
      namespace: 'xx',
      disable: [implicit.id],
      checks: [],
    };
    const result = await security.find(id, {
      ...worldOf(answers).options,
      layers: [disabled],
    });
    expect(result.status).toBe('not-found');
    expect(result.findings).toEqual([]);
    expect(result.scope.sources).toEqual([]);
    const full = await scanOf(answers, { layers: [disabled] });
    expect(full.findings.map((finding) => finding.id)).not.toContain(id);
  });

  it('reads the whole list when a check that is not one for each element reads it: no subject is a scope for it', async () => {
    // fires when no client has the grant `special`, and its subject is the realm
    const lacking = custom({
      id: 'xx.no-special',
      family: 'XNS',
      subject: { type: 'realm', id: '{realm}' },
      evidence: ['advancedOAuth2ClientConfig.grantTypes'],
      evaluate: {
        type: 'lacks',
        from: '.',
        where: {
          path: 'advancedOAuth2ClientConfig.grantTypes',
          op: 'containsAny',
          value: ['special'],
        },
      },
    }) as unknown as SecurityCheck;
    const lackingId = securityFindingShortId(
      'XNS',
      securityFindingDigest({
        component: 'am',
        check: 'xx.no-special',
        realm: '/alpha',
        subjectType: 'realm',
        subjectId: '/alpha',
      })
    );
    for (const [answers, fires] of [
      [{ 'oauth2-clients': [client('c1', ['code'])] }, true],
      [
        {
          'oauth2-clients': [client('c1', ['code']), client('c2', ['special'])],
        },
        false,
      ],
    ] as const) {
      const full = await scanOf(answers, { layers: [lacking] });
      expect(full.catalogue.notLoaded).toEqual([]);
      expect(
        full.findings.some((finding) => finding.check === 'xx.no-special')
      ).toBe(fires);
      const world = worldOf(answers);
      const result = await security.find(lackingId, {
        ...world.options,
        layers: [lacking],
      });
      expect(result.status).toBe(fires ? 'found' : 'not-found');
      expect(result.findings).toEqual(
        full.findings.filter((finding) => finding.id === lackingId)
      );
      // the read is for the check and not for a subject: the whole list is read
      expect(world.calls).toEqual([
        { name: 'oauth2-clients', scope: { checks: ['xx.no-special'] } },
      ]);
    }
  });
});

describe('answers of the lists and of the realms that are not what they should be', () => {
  const sparse = [] as unknown[];
  sparse[3] = 'c1';
  const getter = [] as unknown[];
  Object.defineProperty(getter, 0, {
    get: () => {
      throw new Error('getter ran');
    },
  });
  const revoked = (() => {
    const { proxy, revoke } = Proxy.revocable([] as unknown[], {});
    revoke();
    return proxy;
  })();

  it.each([
    ['a proxy', new Proxy(['c1'], {})],
    ['a revoked proxy', revoked],
    ['a list that has a getter', getter],
    ['nothing', undefined],
    ['a text', 'c1'],
  ])('does not take %s for the list of the clients', async (_name, ids) => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    world.clients.mockImplementation(() => ({ ids }) as never);
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.status).toBe('not-found');
    expect(result.coverage.complete).toBe(false);
    expect(world.calls).toEqual([]);
  });

  it('counts the holes of a list of clients, and finds the one that is there', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    world.clients.mockImplementation(() => ({ ids: sparse as string[] }));
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.status).toBe('found');
    expect(result.coverage.complete).toBe(false);
  });

  it.each([
    ['a proxy', new Proxy(['/alpha'], {})],
    ['a revoked proxy', revoked],
    ['a text', '/alpha'],
    ['nothing', undefined],
  ])('does not take %s for the list of the realms', async (_name, realms) => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    const { realm: _realm, ...options } = world.options;
    void _realm;
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...options,
      readRealms: (async () => realms) as never,
    });
    expect(result.status).toBe('not-found');
    expect(result.coverage.complete).toBe(false);
    expect(result.located.read[0]).toMatchObject({
      source: 'realms',
      status: 'failed',
    });
    expect(world.calls).toEqual([]);
  });

  it('does not take listers that are a proxy that fails for the lister of a source: the read fails alone, the result is incomplete, and the call does not reject', async () => {
    const revokedObject = (() => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    })();
    const trapped = new Proxy(
      {},
      {
        get: () => {
          throw new Error('a trap that throws');
        },
        getOwnPropertyDescriptor: () => {
          throw new Error('a trap that throws');
        },
      }
    );
    const journeyCheck = loaded.checks.find(
      (check) => check.read === 'journeys'
    ) as SecurityCheck;
    for (const [source, id] of [
      ['oauth2-clients', shortOf(implicit, 'c1')],
      ['journeys', shortOf(journeyCheck, 'login')],
    ] as const)
      for (const listers of [revokedObject, trapped]) {
        const world = worldOf({
          'oauth2-clients': [client('c1', ['implicit'])],
        });
        const result = await security.find(id, {
          ...world.options,
          listers: listers as never,
        });
        expect(result.status).toBe('not-found');
        expect(result.coverage.complete).toBe(false);
        const read = result.located.read.find((one) => one.source === source);
        expect(read).toMatchObject({ status: 'failed', complete: false });
        // printable, whatever the engine says about a proxy that fails
        expect(read?.error).toMatch(/^[\x20-\x7e]+$/);
        expect(world.calls).toEqual([]);
      }
  });

  it.each([
    [
      'a getter, which is never run',
      Object.defineProperty({}, 'oauth2-clients', {
        get: () => {
          throw new Error('this must not be run');
        },
        enumerable: true,
      }),
    ],
    [
      'a function that only a prototype holds',
      Object.create({ 'oauth2-clients': () => ({ ids: ['c1'] }) }),
    ],
    ['a member that is not a function', { 'oauth2-clients': { ids: ['c1'] } }],
    ['a text', 'oauth2-clients'],
    ['a number', 5],
  ])(
    'takes listers that are %s for no lister: the read says so, and the result is incomplete',
    async (_name, listers) => {
      const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
      const result = await security.find(shortOf(implicit, 'c1'), {
        ...world.options,
        listers: listers as never,
      });
      expect(result.status).toBe('not-found');
      expect(result.coverage.complete).toBe(false);
      expect(
        result.located.read.find((one) => one.source === 'oauth2-clients')
          ?.status
      ).toBe('no-lister');
      expect(world.calls).toEqual([]);
    }
  );
});

describe('layers that are not a list of layers are an error with a fixed sentence, for the search and for a scan', () => {
  const SECRET = 'a-secret-that-must-not-be-printed';
  /** The sentence itself, written out here: a change of its wording is a change of what a caller sees. */
  const NOT_A_LIST =
    'The layers must be a list of catalogue layers that holds no hole and no accessor';
  /** A proxy of an empty list that says another length than the list has. */
  const lying = (length: unknown) =>
    new Proxy([] as unknown[], {
      get: (target, key, receiver) =>
        key === 'length' ? length : Reflect.get(target, key, receiver),
    });
  /** A proxy of an empty list that answers as a list the first time it is read, and with an error after that. */
  const flaky = (reads: number) => {
    let seen = 0;
    return new Proxy([] as unknown[], {
      get: (target, key, receiver) => {
        if (++seen > reads) throw new Error(SECRET);
        return Reflect.get(target, key, receiver);
      },
      getOwnPropertyDescriptor: (target, key) => {
        if (++seen > reads) throw new Error(SECRET);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  };
  const sparse: unknown[] = [{}];
  sparse[2] = {};
  const getter = [{}] as unknown[];
  Object.defineProperty(getter, 0, {
    get: () => {
      throw new Error(SECRET);
    },
    enumerable: true,
  });
  const revoked = (() => {
    const { proxy, revoke } = Proxy.revocable([] as unknown[], {});
    revoke();
    return proxy;
  })();
  const trapped = new Proxy([] as unknown[], {
    get: () => {
      throw new Error(SECRET);
    },
    getOwnPropertyDescriptor: () => {
      throw new Error(SECRET);
    },
  });

  it.each([
    ['a text', 'layers'],
    ['an object', {}],
    ['an object that only looks like a list', { length: 0 }],
    ['a number', 5],
    ['null', null],
    ['a list with a hole', sparse],
    ['a list with an entry that is a getter', getter],
    ['a revoked proxy', revoked],
    ['a proxy whose traps throw', trapped],
    ['a proxy of a list whose length is not a number', lying(Number.NaN)],
    ['a proxy of a list whose length is negative', lying(-1)],
    ['a proxy of a list whose length is a fraction', lying(1.5)],
    ['a proxy of a list whose length is a text', lying('x')],
    ['a proxy of a list whose length is a number text', lying('0')],
    ['a proxy of a list whose length is infinite', lying(Infinity)],
    ['a proxy of a list whose length is not a safe integer', lying(2 ** 53)],
  ])('throws a FrodoError for %s, and reads nothing', async (_name, layers) => {
    const world = worldOf({});
    const scanned = jest.fn();
    const failures = await Promise.all([
      security
        .find('SEC-OA2-5A9D4C1D', {
          ...world.options,
          layers: layers as never,
        })
        .catch((error) => error),
      security
        .scan({
          realm: 'alpha',
          versions,
          layers: layers as never,
          readSource: scanned,
        })
        .catch((error) => error),
    ]);
    for (const failure of failures) {
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(NOT_A_LIST);
      expect(failure.message).not.toContain(SECRET);
    }
    expect(world.calls).toEqual([]);
    expect(world.clients).not.toHaveBeenCalled();
    expect(scanned).not.toHaveBeenCalled();
  });

  it.each([1, 2, 5])(
    'reads the layers once: a list that fails after %d reads is the list that was read, for the search and for a scan',
    async (reads) => {
      const answers = { 'oauth2-clients': [client('c1', ['implicit'])] };
      const full = await scanOf(answers, { layers: flaky(reads) });
      expect(full.findings.length).toBeGreaterThan(0);
      const result = await security.find(shortOf(implicit, 'c1'), {
        ...worldOf(answers).options,
        layers: flaky(reads) as never,
      });
      expect(result.status).toBe('found');
      expect(JSON.stringify([full, result])).not.toContain(SECRET);
    }
  );

  it('still takes a list that a proxy forwards, as a scan always did', async () => {
    const answers = { 'oauth2-clients': [client('c1', ['implicit'])] };
    const full = await scanOf(answers, { layers: new Proxy([], {}) });
    expect(full.findings.length).toBeGreaterThan(0);
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...worldOf(answers).options,
      layers: new Proxy([], {}) as never,
    });
    expect(result.status).toBe('found');
  });
});

describe('what it says about how far it can be trusted', () => {
  it('is complete when every list was whole and every source was read', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.coverage).toEqual({
      complete: true,
      sourcesUnreadable: [],
      checksNotApplicable: [],
      journeys: [],
      capReached: false,
    });
  });

  it('is not complete when a source cannot be read, and says which', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...world.options,
      readSource: () => {
        throw new Error('read failed');
      },
    });
    expect(result.status).toBe('not-found');
    expect(result.findings).toEqual([]);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.sourcesUnreadable).toHaveLength(1);
    expect(result.coverage.sourcesUnreadable[0]).toMatchObject({
      source: 'oauth2-clients',
    });
  });

  it('is not complete when a list was cut, and a found finding may have missed another', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    world.clients.mockImplementation(() => ({ ids: ['c1'], complete: false }));
    const result = await security.find(shortOf(implicit, 'c1'), world.options);
    expect(result.status).toBe('found');
    expect(result.coverage.complete).toBe(false);
    expect(result.located.complete).toBe(false);
  });

  it('gives up on a list that does not answer, and is not complete', async () => {
    const world = worldOf({ 'oauth2-clients': [client('c1', ['implicit'])] });
    world.clients.mockImplementation(() => new Promise(() => undefined));
    const started = Date.now();
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...world.options,
      timeoutMs: 40,
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.status).toBe('not-found');
    expect(result.coverage.complete).toBe(false);
    expect(result.located.read[0]).toMatchObject({
      source: 'oauth2-clients',
      status: 'failed',
    });
    expect(world.calls).toEqual([]);
  });

  it('gives up on the realms that do not answer, and is not complete', async () => {
    const world = worldOf({});
    const { realm: _realm, ...options } = world.options;
    void _realm;
    const result = await security.find(shortOf(implicit, 'c1'), {
      ...options,
      readRealms: () => new Promise(() => undefined),
      timeoutMs: 40,
    });
    expect(result.status).toBe('not-found');
    expect(result.coverage.complete).toBe(false);
    expect(result.located.read[0]).toMatchObject({
      source: 'realms',
      status: 'failed',
    });
  });
});

describe('the journeys of a realm', () => {
  const GATE = 'IdentityStoreDecisionNode';
  const OUTCOMES = ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED'];
  // a gate whose False outcome leads to Success: a finding of the journey
  const BAD = {
    TRUE: SUCCESS,
    FALSE: SUCCESS,
    LOCKED: FAILURE,
    CANCELLED: FAILURE,
    EXPIRED: FAILURE,
  };
  const badJourney = (name: string) =>
    journey(name, `${name}.g`, { [`${name}.g`]: ref(GATE, BAD) });
  const world = () => {
    const trees = ['login', 'other', 'third'].map(badJourney);
    return {
      trees,
      bulk: [],
      singles: new Map<string, unknown>(
        trees.map((tree) => [
          `${tree._id}.g`,
          config(`${tree._id}.g`, OUTCOMES),
        ])
      ),
    };
  };
  const journeyIds = loaded.checks
    .filter((check) => check.read === 'journeys')
    .map((check) => check.id);
  /** The scan of a world: the read of every journey, and the checks over it. */
  const scanOfWorld = async (readers: ReturnType<typeof countingReaders>) =>
    security.scan({
      realm: 'alpha',
      versions,
      checks: journeyIds,
      readSource: async (name) =>
        name === 'journeys'
          ? (
              await readJourneysSecuritySourceWithCoverage(
                { state },
                readers.readers
              )
            ).records
          : undefined,
    });

  it('reads the list once for the search and the evaluation, and the gates of the journeys of the closure when the read is not widened', async () => {
    const reference = countingReaders(world());
    const everything = await scanOfWorld(reference);
    const target = everything.findings.find(
      (finding) => finding.subject.id === 'login'
    );
    expect(target).toBeDefined();
    const counting = countingReaders(world(), { oneByOne: true });
    const result = await findSecurityFinding(
      { id: target?.id as string, realm: 'alpha', versions, state },
      { readers: counting.readers }
    );
    expect(result.findings).toEqual(
      everything.findings.filter((finding) => finding.id === target?.id)
    );
    expect(counting.log.filter((line) => line === 'trees')).toHaveLength(1);
    expect(counting.log.filter((line) => line === 'nodes')).toHaveLength(0);
    // the scan read the gate of each of the three journeys, the search the gate of one
    expect(
      reference.log.filter((line) => line.startsWith('node:'))
    ).toHaveLength(3);
    expect(counting.log.filter((line) => line.startsWith('node:'))).toEqual([
      'node:login.g',
    ]);
    expect(result.coverage.journeys).toHaveLength(1);
    expect(result.coverage.journeys[0]).toMatchObject({
      realm: '/alpha',
      scoped: true,
      nodeReads: 1,
      capReached: false,
    });
    expect(result.coverage.complete).toBe(true);
  });

  it('reads the page and the inner evaluator of a journey outside the closure too, because the callers are found in them, and no gate of it', async () => {
    const PAGE = 'PageNode';
    const INNER = 'InnerTreeEvaluatorNode';
    const trees = [
      badJourney('login'),
      // a journey outside the closure of `login`: a gate, a page and an inner evaluator
      journey('other', 'other.g', {
        'other.g': ref(GATE, BAD),
        'other.p': ref(PAGE, { outcome: SUCCESS }),
        'other.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
    ];
    // the bulk read lacks them all, as it lacks nodes of a later version
    for (const tree of trees)
      for (const node of Object.values(tree.nodes))
        Object.assign(node, { version: '2.0' });
    const singles = new Map<string, unknown>([
      ['login.g', config('login.g', OUTCOMES)],
      ['other.g', config('other.g', OUTCOMES)],
      ['other.p', config('other.p', ['outcome'], { nodes: [] })],
      ['other.i', config('other.i', ['true', 'false'], { tree: 'login' })],
    ]);
    const reference = countingReaders({ trees, bulk: [], singles });
    const everything = await scanOfWorld(reference);
    const target = everything.findings.find(
      (finding) => finding.subject.id === 'login'
    );
    expect(target).toBeDefined();
    const counting = countingReaders(
      { trees, bulk: [], singles },
      { oneByOne: true }
    );
    const result = await findSecurityFinding(
      { id: target?.id as string, realm: 'alpha', versions, state },
      { readers: counting.readers }
    );
    expect(result.findings).toEqual(
      everything.findings.filter((finding) => finding.id === target?.id)
    );
    // the scan read the four nodes; the search read the gate of `login` and the page and the inner evaluator of `other`, and not the gate of `other`
    expect(nodeReadsOf(reference.log).sort()).toEqual(
      ['login.g', 'other.g', 'other.i', 'other.p'].sort()
    );
    expect(nodeReadsOf(counting.log).sort()).toEqual(
      ['login.g', 'other.i', 'other.p'].sort()
    );
    expect(result.coverage.journeys[0]).toMatchObject({
      scoped: true,
      closure: 1,
      nodeReads: 3,
      nodeReadsSkipped: 1,
    });
  });

  it('reads the scripts that the nodes of its journeys name with the readers that it was given, as the read of a scan does', async () => {
    const trees = [
      journey('login', 'login.s', {
        'login.s': ref('ScriptedDecisionNode', {
          true: 'login.g',
          false: FAILURE,
        }),
        'login.g': ref(GATE, BAD),
      }),
    ];
    const scripted = () => ({
      trees,
      bulk: [],
      singles: new Map<string, unknown>([
        [
          'login.s',
          { ...config('login.s', ['true', 'false']), script: 'script-1' },
        ],
        ['login.g', config('login.g', OUTCOMES)],
      ]),
      scripts: [{ _id: 'script-1', script: 'dHJ1ZQ==' }],
    });
    const everything = await scanOfWorld(countingReaders(scripted()));
    const target = everything.findings.find(
      (finding) => finding.subject.id === 'login'
    );
    const counting = countingReaders(scripted(), { oneByOne: true });
    const result = await findSecurityFinding(
      { id: target?.id as string, realm: 'alpha', versions, state },
      { readers: counting.readers }
    );
    expect(result.coverage.sourcesUnreadable).toEqual([]);
    expect(result.findings).toEqual(
      everything.findings.filter((finding) => finding.id === target?.id)
    );
    expect(counting.log.filter((line) => line === 'scripts')).toHaveLength(1);
  });

  it('reads no node for an id that names no journey, and no source', async () => {
    const counting = countingReaders(world(), { oneByOne: true });
    const result = await findSecurityFinding(
      { id: 'SEC-JRN-00000000', realm: 'alpha', versions, state },
      { readers: counting.readers }
    );
    expect(result.status).toBe('not-found');
    expect(counting.log).toEqual(['trees']);
    expect(result.scope.sources).toEqual([]);
  });

  it('says that a read reached its limit, and that the result is not complete', async () => {
    const trees: unknown[] = [];
    const singles = new Map<string, unknown>();
    for (let index = 0; index < MAX_SECURITY_NODE_READS + 50; index++) {
      const name = `j${String(index).padStart(5, '0')}`;
      trees.push(badJourney(name));
      singles.set(`${name}.g`, config(`${name}.g`, OUTCOMES));
    }
    const big = { trees, bulk: [], singles };
    const everything = await scanOfWorld(countingReaders(big));
    const target = everything.findings.find(
      (finding) => finding.subject.id === 'j00000'
    );
    expect(target).toBeDefined();
    const lib = countingReaders(big, { oneByOne: true });
    const result = await findSecurityFinding(
      { id: target?.id as string, realm: 'alpha', versions, state },
      { readers: lib.readers }
    );
    expect(result.status).toBe('found');
    expect(result.findings).toEqual(
      everything.findings.filter((finding) => finding.id === target?.id)
    );
    // the read of this journey is inside the plan, but the plan of the realm was cut, and the result says so
    expect(result.coverage.capReached).toBe(true);
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.journeys[0].capReached).toBe(true);
    // the realm names more nodes than the limit, so the nodes are read at once, and no node is asked for before that
    expect(lib.log.filter((line) => line === 'nodes')).toHaveLength(1);
    expect(lib.log.filter((line) => line.startsWith('listed:'))).toEqual([]);
  }, 60_000);
});
