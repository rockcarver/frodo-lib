/**
 * Run tests
 *
 *        npm run test:only Find.equality
 *
 * The definition of done of `frodo.security.find`: for every finding that a full
 * scan makes, the search for its id returns exactly that finding (id,
 * fingerprint, risk, evidence, mitigation and baseline status, all of it, deeply
 * equal), reading only the sources that the id can name and never a baseline.
 * The cases are the cases of the golden test (an inline fixture of every
 * bundled check and the custom probes) and both corpora of recorded journeys of
 * the library, as they are, with the missing node reads answered, and with a
 * quarter of them failing. The scan is the facade's own `scan`; the lists and
 * the sources are injected. No tenant, no recording is written.
 */
import { createHash } from 'node:crypto';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { JOURNEY_CHECKS } from '../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  nodeReadsOf,
  randomWorld,
  RECORDED_CORPORA,
  recordedWorld,
  synthesizedWorld,
  type JourneysWorld,
} from '../../test/utils/SecurityScopedJourneysKit';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  runSecurityChecks,
  securityFindingDigest,
  type SecurityFindingCapture,
} from './Evaluate';
import { findSecurityFinding } from './Find';
import type { SecuritySubjectListers } from './Locate';
import Security from './SecurityOps';
import type {
  SecurityCheck,
  SecurityComparedFinding,
  SecurityScope,
  SecuritySourceName,
} from './SecurityTypes';
import { readJourneysSecuritySourceWithCoverage } from './Sources/Journeys';

// The cases are the ones of the golden test, as the pin test reads them: the
// golden test registers its own tests through `describe`, which are held back
// here so that they run in their own file only.
const registering = [
  'describe',
  'it',
  'test',
  'beforeAll',
  'beforeEach',
  'afterAll',
  'afterEach',
] as const;
const globals = globalThis as unknown as Record<string, unknown>;
const real = new Map<string, unknown>(
  registering.map((name) => [name, globals[name]])
);
for (const name of registering) globals[name] = () => undefined;
const { goldenCases } = await import('./Evaluate.golden.unit.test').finally(
  () => {
    for (const [name, original] of real) globals[name] = original;
  }
);

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const security = Security(state);
const loaded = loadSecurityCatalogue({ policy, versions, mode: 'author' });

type Answers = Record<string, unknown>;
type Call = { name: string; scope?: SecurityScope };

/**
 * A reader of the sources over what they answer, as a source reads when it is
 * given a scope: a list that is read for some subjects holds those elements
 * and no others. Every call is written down.
 */
function readerOver(answers: Answers) {
  const calls: Call[] = [];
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
  return { readSource, calls };
}

/** The listers of the list sources, from what the sources answer. */
const listersFor = (answers: Answers): SecuritySubjectListers => {
  const lister = (source: string) => () => ({
    ids: (Array.isArray(answers[source]) ? (answers[source] as unknown[]) : [])
      .map((element) => (element as { _id?: unknown })?._id)
      .filter((id): id is string => typeof id === 'string'),
  });
  return {
    journeys: lister('journeys'),
    'oauth2-clients': lister('oauth2-clients'),
    'idm-access': lister('idm-access'),
    'env-certificates': lister('env-certificates'),
    'oauth2-jwks': lister('oauth2-jwks'),
    'saml-entities': lister('saml-entities'),
    'secret-mappings': lister('secret-mappings'),
    'secret-mapping-targets': lister('secret-mapping-targets'),
  };
};

/** The digest of every finding of a run of the engine, by the id that the finding was printed with. */
const digestsOf = (captures: SecurityFindingCapture[]) =>
  new Map(
    captures.map((capture) => [capture.finding.id, capture.digest] as const)
  );

/** The ids that name the same finding at every length that an id may have, from the short one to the whole digest. */
const formsOf = (family: string, digest: string) =>
  [8, 12, 20, 64].map((length) => `SEC-${family}-${digest.slice(0, length)}`);

describe('every finding of every golden case is found by its id', () => {
  const cases = goldenCases as Array<{
    name: string;
    check: SecurityCheck;
    data: unknown;
    params?: Record<string, unknown>;
  }>;
  let withFindings = 0;
  let forms = 0;

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    '%s',
    async (_name, { check, data }) => {
      const answers: Answers = { [check.read]: data };
      const custom = !loaded.checks.some((item) => item.id === check.id);
      const options = {
        realm: 'alpha',
        versions,
        layers: custom
          ? [
              {
                schema: 1,
                catalogue: 'probe',
                namespace: check.id.split('.')[0],
                allowMitigations: true,
                checks: [
                  {
                    ...check,
                    // a scriptable mitigation of a customer layer needs a finding test
                    tests: [
                      { name: 'a finding', data, expect: 'finding' as const },
                    ],
                  },
                ],
              },
            ]
          : [],
        allowCustomMitigations: true,
      };
      const full = await security.scan({
        ...options,
        readSource: (name) => structuredClone(answers[name]),
      });
      // what each finding of the scan was made from: its digest
      const captures: SecurityFindingCapture[] = [];
      await runSecurityChecks({
        // a custom probe that the loader refuses is no check of the scan, and so none of this run
        checks:
          custom &&
          !full.catalogue.notLoaded.some((entry) => entry.id === check.id)
            ? [...loaded.checks, check]
            : loaded.checks,
        policy,
        deployment: 'cloud',
        realm: '/alpha',
        readSource: (name) => structuredClone(answers[name]),
        onFinding: (capture) => captures.push(capture),
      });
      const digests = digestsOf(captures);
      expect([...digests.keys()].sort()).toEqual(
        full.findings.map((finding) => finding.id).sort()
      );
      if (full.findings.length) withFindings++;

      for (const finding of full.findings) {
        const digest = digests.get(finding.id) as string;
        for (const typed of [
          finding.id,
          ...formsOf(finding.id.split('-')[1], digest),
        ]) {
          forms++;
          const digits = typed.split('-')[2];
          const reader = readerOver(answers);
          const found = await security.find(typed, {
            ...options,
            readSource: reader.readSource,
            listers: listersFor(answers),
            readRealms: async () => ['/alpha'],
          });
          // what a scan prints for the ids that start like the typed one: the finding, deeply equal, and no other
          expect(found.findings).toEqual(
            full.findings.filter((other) =>
              (digests.get(other.id) as string).startsWith(digits)
            )
          );
          expect(found.findings).toContainEqual(finding);
          expect(found.status).toBe('found');
          expect(found.coverage.complete).toBe(true);
          // the sources of the checks that the id can name, once each, and no other
          const named = new Set<SecuritySourceName>(
            [...found.located.candidates, ...found.located.partners].map(
              (candidate) => candidate.source
            )
          );
          expect(reader.calls.map((call) => call.name).sort()).toEqual(
            [...named].sort()
          );
          expect(found.scope.sources.sort()).toEqual([...named].sort());
          // never what a baseline holds
          expect(Object.keys(found)).not.toContain('nextBaseline');
          expect(Object.keys(found)).not.toContain('resolved');
        }
      }
    }
  );

  it('has the cases of the golden test, and findings in most of them', () => {
    expect(cases.length).toBeGreaterThanOrEqual(91);
    expect(withFindings).toBeGreaterThanOrEqual(60);
    expect(forms).toBeGreaterThanOrEqual(300);
  });
});

describe('every finding of the recorded corpora of journeys is found by its id', () => {
  const JOURNEY_IDS = JOURNEY_CHECKS.map((check) => check.id);
  const worlds: Array<[string, JourneysWorld]> = [];
  for (const corpus of RECORDED_CORPORA) {
    const recorded = recordedWorld(corpus);
    const synthesized = synthesizedWorld(recorded);
    const failing = new Set(
      [...synthesized.singles.keys()].filter((_, index) => index % 4 === 1)
    );
    worlds.push(
      [`${corpus.name}, as recorded`, recorded],
      [`${corpus.name}, with the missing node reads answered`, synthesized],
      [
        `${corpus.name}, with the missing node reads answered, a quarter failing`,
        { ...synthesized, failing },
      ]
    );
  }
  for (let seed = 1; seed <= 40; seed++)
    worlds.push([`the made-up realm of seed ${seed}`, randomWorld(seed)]);

  const totals = {
    full: 0,
    scoped: 0,
    findings: 0,
    fewer: 0,
    pairs: 0,
    none: 0,
  };

  it.each(worlds)('%s', async (_name, world) => {
    // the full scan: the read of every journey, and the ten checks over it
    const fullReaders = countingReaders(world);
    const fullRead = await readJourneysSecuritySourceWithCoverage(
      { state },
      fullReaders.readers
    );
    const fullReads = nodeReadsOf(fullReaders.log);
    const full = await security.scan({
      realm: 'alpha',
      versions,
      checks: JOURNEY_IDS,
      readSource: (name) =>
        name === 'journeys' ? structuredClone(fullRead.records) : undefined,
    });
    const captures: SecurityFindingCapture[] = [];
    await runSecurityChecks({
      checks: JOURNEY_CHECKS,
      policy,
      deployment: 'cloud',
      realm: '/alpha',
      readSource: () => structuredClone(fullRead.records),
      onFinding: (capture) => captures.push(capture),
    });
    const digests = digestsOf(captures);
    expect([...digests.keys()].sort()).toEqual(
      full.findings.map((finding) => finding.id).sort()
    );
    const names = (world.trees as Array<{ _id: string }>).map(
      (tree) => tree._id
    );

    for (const finding of full.findings) {
      const digest = digests.get(finding.id) as string;
      for (const typed of [
        finding.id,
        `SEC-${finding.id.split('-')[1]}-${digest.slice(0, 8)}`,
      ]) {
        const expected = full.findings.filter((other) =>
          (digests.get(other.id) as string).startsWith(typed.split('-')[2])
        );

        // 1. through the facade, over a source that is read for a scope, as the journeys source is
        const counting = countingReaders(world);
        const facade = await security.find(typed, {
          realm: 'alpha',
          versions,
          readSource: async (name, scope) =>
            name === 'journeys'
              ? (
                  await readJourneysSecuritySourceWithCoverage(
                    { state, scope },
                    counting.readers
                  )
                ).records
              : undefined,
          listers: { journeys: () => ({ ids: names }) },
          readRealms: async () => ['/alpha'],
        });
        expect(facade.findings).toEqual(expected);
        expect(facade.findings).toContainEqual(finding);

        // 2. through the readers of the library: the list is read once and what it answered is what the read starts from
        const lib = countingReaders(world, { oneByOne: true });
        const found = await findSecurityFinding(
          { id: typed, realm: 'alpha', versions, state },
          { readers: lib.readers }
        );
        expect(found.findings).toEqual(expected);
        expect(found.status).toBe('found');
        expect(found.coverage.complete).toBe(
          fullRead.coverage.capReached === false
        );
        expect(found.scope.sources).toEqual(['journeys']);
        expect(lib.log.filter((line) => line === 'trees')).toHaveLength(1);
        // the nodes are read one by one, or at once when the finding needs that; never both ways twice
        expect(
          lib.log.filter((line) => line === 'nodes').length
        ).toBeLessThanOrEqual(1);
        // no request that the full read did not make
        const reads = nodeReadsOf(lib.log);
        expect(reads.filter((id) => !fullReads.includes(id))).toEqual([]);
        expect(found.coverage.journeys).toHaveLength(1);
        expect(found.coverage.journeys[0]).toMatchObject({
          realm: '/alpha',
          scoped: true,
        });
        if (typed === finding.id) {
          totals.full += fullReads.length;
          totals.scoped += reads.length;
          totals.findings++;
          if (reads.length < fullReads.length) totals.fewer++;
        }
      }
    }
    // every pair of a journey and a check, a finding or not: the search for the id that the pair would have makes the finding that the scan made, or none
    for (const name of names)
      for (const check of JOURNEY_CHECKS) {
        const digest = securityFindingDigest({
          component: 'am',
          check: check.id,
          realm: '/alpha',
          subjectType: check.subject.type,
          subjectId: name,
        });
        const digits = digest.slice(0, 8);
        const expected = full.findings.filter((other) =>
          (digests.get(other.id) as string).startsWith(digits)
        );
        const lib = countingReaders(world, { oneByOne: true });
        const found = await findSecurityFinding(
          {
            id: `SEC-${check.family}-${digits}`,
            realm: 'alpha',
            versions,
            state,
          },
          { readers: lib.readers }
        );
        expect(found.findings).toEqual(expected);
        expect(found.status).toBe(expected.length ? 'found' : 'not-found');
        totals.pairs++;
        if (!expected.length) totals.none++;
      }
  });

  it('asks fewer node reads than the scan in the realms where gates lie outside the journeys that a finding evaluates', () => {
    expect(totals.findings).toBeGreaterThan(150);
    expect(totals.pairs).toBeGreaterThan(1500);
    expect(totals.none).toBeGreaterThan(1000);
    expect(totals.fewer).toBeGreaterThan(0);
    expect(totals.scoped).toBeLessThan(totals.full);
  });
});

export type { SecurityComparedFinding };
