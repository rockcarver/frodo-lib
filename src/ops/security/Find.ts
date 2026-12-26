import { types } from 'node:util';
import { deriveState, type State } from '../../shared/State';
import { FrodoError } from '../FrodoError';
import { readJourneys } from '../JourneyOps';
import {
  readNodes as readAllNodes,
  readCustomNodes,
  readNodesByTypeUnversioned,
  readNodeUnversioned,
  readNode as readOneNode,
} from '../NodeOps';
import { getRealms } from '../RealmOps';
import { readScripts } from '../ScriptOps';
import {
  assertSecurityRisk,
  compareSecurityBaseline,
  validateSecurityBaseline,
} from './Baseline';
import { runSecurityChecks, type SecurityFindingCapture } from './Evaluate';
import {
  createSecuritySubjectHold,
  createSecuritySubjectListers,
  locateSecurityFinding,
  type SecurityFindingCandidate,
  type SecurityLocateResult,
  type SecuritySubjectHold,
  type SecuritySubjectListers,
  type SecuritySubjectReaders,
} from './Locate';
import { prepareSecurity } from './Prepare';
import { securityOwnMember } from './Safety';
import type {
  SecurityBaseline,
  SecurityCatalogueInput,
  SecurityComparedFinding,
  SecurityFinding,
  SecurityNotApplicableCheck,
  SecurityProfileInForce,
  SecurityProfileInput,
  SecurityRisk,
  SecurityScope,
  SecuritySourceFailure,
  SecuritySourceName,
  SecuritySourceReader,
  SecuritySubjectData,
  SecurityVersions,
} from './SecurityTypes';
import { createSecuritySourceReader } from './Sources';
import {
  readJourneysSecuritySourceWithCoverage,
  type JourneysReadCoverage,
  type SecurityJourneyReaders,
} from './Sources/Journeys';
import { readOAuth2ClientPages } from './Sources/OAuth2Clients';

/*
 * Find a finding by its id: the finding that a full scan of the realm prints
 * under that id, read without the scan.
 *
 * The id is searched (see Locate.ts) to the checks and the subjects that it can
 * name, and only the sources of those checks are read, scoped to those subjects
 * where the source can be: the journeys of the candidates and the journeys that
 * they evaluate (the pages and the inner evaluators of every journey are read,
 * the gates of the journeys of the closure, and of every journey when the read
 * is widened; the nodes are read one by one or in lists by type and not with the
 * one request for all nodes of the realm that a scan makes, see the journeys
 * source), the clients that the list kept. The checks are evaluated by the
 * engine of the scan, unchanged, over what was read, so the finding is the one
 * that the scan makes, with the id that the scan gives it. No baseline is made
 * and no record is declared resolved: a run over some subjects says nothing
 * about the others.
 */

/** The options of a search for a finding by its id, as the facade takes them. */
export interface SecurityFindOptions {
  /**
   * The profile in force, as for a scan: the id of a bundled profile or a
   * profile document; `nist` when left out.
   */
  profile?: SecurityProfileInput;
  /** Preview the dated risks and acceptance expiry of a day, `YYYY-MM-DD`, today or later. */
  asOf?: string;
  /** The realm to search; `alpha`, `/alpha` and `/alpha/` are the same realm. When it is left out, every realm of the deployment is searched. An empty text is refused with the reason `realm`: for a scan it means the default realm of the deployment, and the search does not guess which realm was meant. A text of white space only is the root realm, as it is for a scan. */
  realm?: string;
  /** The baseline to take the status of the findings from. It is used for the identities of the findings that were found and for nothing else: a record whose subject is gone is not a finding. */
  baseline?: SecurityBaseline | null;
  /** The policy overrides, as a scan takes them. */
  policy?: Record<string, unknown>;
  /** The customer layers, as a scan takes them. */
  layers?: SecurityCatalogueInput[];
  /** Runtime versions; `lib` is required when this is given. Defaults to the running library. */
  versions?: SecurityVersions;
  /** Whether an automatic mitigation of a customer layer is kept in the findings, as for a scan; when it is false (left out), the finding lists a manual plan in its place. */
  allowCustomAutomatic?: boolean;
  /** The lowest risk that makes a finding fail, as for a scan. `high` when left out. */
  failOn?: SecurityRisk;
  /** The date that the status of an acknowledgement is read at. Now when left out. */
  now?: Date;
  /**
   * The reader of the sources, as for a scan. It is called for the sources of
   * the checks that the id can name, and only for them, once for each realm that
   * is evaluated, with the scope of the search as its second argument. It is told
   * the name of the source and the scope and not the realm: when no `realm` is
   * given and several are searched, give a `realm`, or a reader that does not
   * need to know it. When it is given, nothing of what the search read is
   * handed on to it, and it does not replace `listers` or `readRealms`: without
   * them the search lists the subjects, and the realms when none is given, with
   * the library's own reads.
   */
  readSource?: SecuritySourceReader;
  /** The listers of the subjects of the sources that have a list (the journeys, the OAuth 2.0 clients). The library's own when left out. */
  listers?: SecuritySubjectListers;
  /** The paths of the realms of the deployment, read only when no realm was given. The realms of the tenant when left out. */
  readRealms?: () => string[] | Promise<string[]>;
  /**
   * The time that the lists and the realm list may be read in together, in
   * milliseconds; no limit when it is left out, or when it is not a whole number
   * above 0. It does not bound `readSource` or the reads that evaluate the
   * candidates, which a scan makes without a limit too. A list that is not done
   * when the time is over is given up on (the result is incomplete), and the
   * library's own list of the clients stops asking the tenant for pages at the
   * next client, so that no more than the page that is already requested
   * comes. A lister of your own that never calls the `keep` of its request is
   * not stopped and runs on.
   */
  timeoutMs?: number;
}

/** One pair of a check and a subject that the id can name: what a search found, with the subject as a finding shows it (`subjectIdShown`, cut and masked) and not whole, and without a guess at the id. */
export type SecurityFindCandidate = Omit<
  SecurityFindingCandidate,
  'subjectId' | 'longId'
>;

/**
 * What the search for the candidates did, as the result shows it. Its `status`
 * and its `refusal` are the ones of the result, repeated, and its `typed` is the
 * first 40 characters of the typed id, quoted and escaped, as data. `typed`
 * repeats what was typed, also when the id is refused: a secret that was pasted
 * in the place of the id by mistake is repeated in those 40 characters, so a
 * result of a refused id is handled as the text that was typed is.
 */
export interface SecurityFindLocated extends Omit<
  SecurityLocateResult,
  'candidates' | 'partners'
> {
  /** The pairs whose digest starts like the id. */
  candidates: SecurityFindCandidate[];
  /** The pairs that share the short form of the id with a candidate and were evaluated with it, so that the findings have the ids that a scan gives them. */
  partners: SecurityFindCandidate[];
}

/** What a result says about how far it reaches: this is never a scan of a realm. */
export interface SecurityFindScope {
  /** Always true: the findings are those of the candidates. Nothing is said about any other subject or check, and no baseline is made from it. */
  scoped: true;
  /** The ids of the checks that were evaluated. */
  checks: string[];
  /** The realms that were evaluated. */
  realms: string[];
  /** The sources that were read, and no other. */
  sources: SecuritySourceName[];
  /** How many (check, subject) pairs the id can name. */
  candidates: number;
  /** How many more pairs were evaluated with them for the ids. */
  partners: number;
}

/** What the read of a source of journeys did for one realm, as the journeys source reports it. */
export interface SecurityFindJourneysCoverage extends JourneysReadCoverage {
  realm: string;
}

/** How far a result can be trusted. */
export interface SecurityFindCoverage {
  /**
   * Whether the result is what a full scan of the realm prints for this id: every
   * list was whole, every source of the evaluated checks was read, and no read
   * stopped at its limit. When it is false, a `not-found` is "not found in what
   * could be read", and a finding may have missed another one.
   */
  complete: boolean;
  /** The sources that could not be read, and the checks that could not be evaluated on what a source answered. */
  sourcesUnreadable: SecuritySourceFailure[];
  /** Checks whose source the deployment does not offer here. They do not make the result incomplete. */
  checksNotApplicable: SecurityNotApplicableCheck[];
  /** What the read of the journeys did for each realm in which it was read. */
  journeys: SecurityFindJourneysCoverage[];
  /** Whether a read of the journeys reached its limit on the nodes that are read one by one (the nodes beyond it are opaque, as in a scan, but for the lookups and collectors that are read last for an email link, whose link is then not shown bound). */
  capReached: boolean;
}

/** What a search for a finding by its id returns. */
export interface SecurityFindResult {
  /**
   * `refused`: the id, the realm or the input cannot be searched, and nothing
   * was read. `found`: at least one finding. `not-found`: the lists were
   * searched and the checks evaluated, and the id names no finding; see
   * `coverage.complete`.
   */
  status: 'refused' | 'found' | 'not-found';
  /** Why the search was refused, with a fixed sentence that holds nothing of what was typed. */
  refusal?: { reason: string; text: string };
  /** The day that the dated risks and the acceptances are read at: today, or the as-of day. */
  evaluatedOn: string;
  /** True when a day was previewed with `asOf`. */
  preview: boolean;
  /** The profile in force. */
  profile: SecurityProfileInForce;
  /**
   * The findings with the id, with the id, fingerprint, risk, evidence and
   * mitigation that a full scan gives them and the status that the baseline
   * gives their identities. More than one means that the typed digits did not
   * tell them apart: each has the longer id that a scan gives it.
   */
  findings: SecurityComparedFinding[];
  scope: SecurityFindScope;
  coverage: SecurityFindCoverage;
  /** What the search of the id did before anything was evaluated. */
  located: SecurityFindLocated;
}

/**
 * The reads that the search is made of, for a test to put in their place: the
 * ones that list the subjects, and the ones that read the journeys and the
 * clients. The facade has no such argument.
 *
 * @internal
 */
export interface SecurityFindInternals {
  readers?: Partial<SecuritySubjectReaders & SecurityJourneyReaders>;
  /** The reader of the sources that are neither the journeys nor the clients, for a realm. */
  readerFor?: (realm: string | undefined) => SecuritySourceReader;
}

/** The sentence of a failure of the search that is not one of its own. */
const FIND_FAILED = 'Error finding a security finding by its id';

/**
 * The path of a realm that the library lists: `/` for the root realm, else
 * `/parent/child`. A realm that cannot be read is left out.
 *
 * @internal
 * @param realms - What the list of the realms answered.
 * @returns The paths.
 */
export function securityRealmPaths(realms: unknown): string[] {
  if (!Array.isArray(realms) || types.isProxy(realms)) return [];
  const paths: string[] = [];
  for (let index = 0; index < Math.min(realms.length, 1_000_000); index++) {
    const realm = Object.getOwnPropertyDescriptor(realms, index)?.value;
    const name = securityOwnMember(realm, 'name');
    const parent = securityOwnMember(realm, 'parentPath');
    if (typeof name !== 'string') continue;
    const parentPath = typeof parent === 'string' ? parent : '';
    paths.push(
      name === '/' || (name === 'root' && parentPath === '')
        ? '/'
        : `${parentPath}/${name}`.replace(/^\/\//, '/')
    );
  }
  return paths;
}

/**
 * The clients that a list kept, as the pages that the evaluation reads: one page
 * for each page of the read that kept a client, in the order of the pages. A scan
 * evaluates its pages one after the other, and the finding that is found first
 * keeps the first 12 digits when two findings agree on them, so the pages keep
 * their order here, and the findings get the ids that a scan gives them.
 */
async function* keptPages(
  kept: readonly (readonly unknown[])[]
): AsyncGenerator<unknown[], void, void> {
  for (const page of kept) yield [...page];
}

/** The public form of a candidate: the subject is shown cut and masked, and the id is the short form that the digest gives. */
const publicCandidate = (
  candidate: SecurityFindingCandidate
): SecurityFindCandidate => ({
  check: candidate.check,
  source: candidate.source,
  family: candidate.family,
  component: candidate.component,
  ...(candidate.realm === undefined ? {} : { realm: candidate.realm }),
  subjectType: candidate.subjectType,
  subjectIdShown: candidate.subjectIdShown,
  id: candidate.id,
  digest: candidate.digest,
});

/**
 * Find the findings that an id names: the finding that a full scan of the realm
 * prints under it, with its baseline status, and nothing else. See
 * {@link SecurityFindResult}.
 *
 * @internal
 * @param options - The id, the options of the search and the authenticated state.
 * @param internals - The reads, for a test.
 * @returns The findings, what the search reached, and how far it can be trusted.
 * @throws FrodoError if an option is not usable (an unknown risk in failOn, a baseline that is not usable, an invalid policy, unusable versions), or if the search fails in a way of its own.
 */
export async function findSecurityFinding(
  {
    id,
    realm,
    baseline = null,
    policy: policyOverride,
    layers = [],
    versions,
    allowCustomAutomatic = false,
    failOn = 'high',
    now = new Date(),
    readSource,
    listers,
    readRealms,
    timeoutMs,
    profile,
    asOf,
    state,
  }: SecurityFindOptions & { id: string; state: State },
  internals: SecurityFindInternals = {}
): Promise<SecurityFindResult> {
  assertSecurityRisk(failOn, 'failOn');
  // a baseline that cannot be used is refused before anything is read
  if (baseline !== undefined && baseline !== null)
    validateSecurityBaseline(baseline);
  const { deployment, policy, loaded, evaluatedOn, preview } = prepareSecurity({
    policy: policyOverride,
    layers,
    versions,
    allowCustomAutomatic,
    profile,
    asOf,
    now,
    state,
  });
  // a preview reads the dates of the sources and the acceptances at its day
  const readAt = preview ? new Date(`${evaluatedOn}T00:00:00.000Z`) : now;
  const readers = {
    readJourneys,
    readNodes: readAllNodes,
    readNode: readOneNode,
    readNodeUnversioned,
    readNodesByTypeUnversioned,
    readScripts,
    readCustomNodes,
    readOAuth2ClientPages,
    ...internals.readers,
  };
  try {
    // the lists are read once: what the evaluation needs of them is kept, unless the caller brings its own lists
    const hold: SecuritySubjectHold | undefined =
      listers === undefined ? createSecuritySubjectHold() : undefined;
    const located = await locateSecurityFinding(
      { id, realm, checks: loaded.checks, policy, deployment, timeoutMs },
      {
        listers:
          listers ??
          createSecuritySubjectListers({ state, now: readAt }, readers, hold),
        readRealms:
          readRealms ??
          (async () => securityRealmPaths(await getRealms({ state }))),
      }
    );

    const matching = located.candidates;
    const partners = located.partners;
    const coverage: SecurityFindCoverage = {
      complete: located.complete,
      sourcesUnreadable: [],
      checksNotApplicable: [],
      journeys: [],
      capReached: false,
    };
    const scope: SecurityFindScope = {
      scoped: true,
      checks: [],
      realms: [],
      sources: [],
      candidates: matching.length,
      partners: partners.length,
    };
    const publicLocated: SecurityFindLocated = {
      ...located,
      candidates: matching.map(publicCandidate),
      partners: partners.map(publicCandidate),
    };
    const done = (
      status: SecurityFindResult['status'],
      findings: SecurityComparedFinding[]
    ): SecurityFindResult => ({
      status,
      ...(located.refusal ? { refusal: located.refusal } : {}),
      evaluatedOn,
      preview,
      profile: loaded.profile,
      findings,
      scope,
      coverage,
      located: publicLocated,
    });
    if (located.status === 'refused') return done('refused', []);
    if (!matching.length) return done('not-found', []);

    // A run is the realm of a scan: the pairs of that realm, and the pairs of the components that have no realm, which every run holds.
    const onlyRealm =
      located.searched.realms.length === 1
        ? located.searched.realms[0]
        : undefined;
    const runOf = (pair: SecurityFindingCandidate): string | undefined =>
      pair.realm ?? onlyRealm;
    const runs = [...new Set(matching.map(runOf))];
    const everyCheck = new Set<string>();
    const everySource = new Set<SecuritySourceName>();
    const selected: SecurityFinding[] = [];
    // what was read about the subject of each finding that was evaluated, for the comparison with the baseline
    const subjects: SecuritySubjectData[] = [];

    for (const run of runs) {
      const pairs = [...matching, ...partners].filter(
        (pair) => pair.realm === undefined || pair.realm === run
      );
      const checkIds = new Set(pairs.map((pair) => pair.check));
      const checks = loaded.checks.filter((check) => checkIds.has(check.id));
      const view =
        run === undefined ? state : deriveState(state, { getRealm: () => run });

      /** What one source is asked for: the subjects of the pairs of its checks that are elements of its list, when every check that reads it is evaluated one element at a time. */
      const scopeOf = (source: SecuritySourceName): SecurityScope => {
        const ofSource = checks.filter((check) => check.read === source);
        const scoped =
          (source === 'journeys' || source === 'oauth2-clients') &&
          ofSource.every((check) => check.evaluate.type === 'each');
        return {
          checks: ofSource.map((check) => check.id),
          ...(scoped
            ? {
                subjects: [
                  ...new Set(
                    pairs
                      .filter((pair) => pair.source === source)
                      .map((pair) => pair.subjectId)
                  ),
                ],
              }
            : {}),
        };
      };

      const base =
        readSource === undefined
          ? (internals.readerFor?.(run) ??
            createSecuritySourceReader({ realm: run, state, now: readAt }))
          : undefined;
      const reader: SecuritySourceReader = async (name) => {
        const scopeAsked = scopeOf(name);
        everySource.add(name);
        if (readSource !== undefined) return readSource(name, scopeAsked);
        if (name === 'journeys' && run !== undefined) {
          // the list of the journeys that the search read is the list that the read starts from
          const trees = hold?.journeys.get(run);
          const { records, coverage: read } =
            await readJourneysSecuritySourceWithCoverage(
              {
                state: view,
                scope: scopeAsked.subjects ? scopeAsked : undefined,
              },
              {
                readJourneys: trees
                  ? ((async () => trees) as never)
                  : readers.readJourneys,
                readNodes: readers.readNodes,
                readNode: readers.readNode,
                readNodeUnversioned: readers.readNodeUnversioned,
                readNodesByTypeUnversioned: readers.readNodesByTypeUnversioned,
                readScripts: readers.readScripts,
                readCustomNodes: readers.readCustomNodes,
              }
            );
          coverage.journeys.push({ realm: run, ...read });
          if (read.capReached) coverage.capReached = true;
          return records;
        }
        // the access rules that the search listed are the ones that are evaluated
        if (name === 'idm-access' && hold?.idmAccess) return hold.idmAccess;
        if (name === 'env-certificates' && hold?.certificates)
          return hold.certificates;
        // and so are the published keys and the secret mappings of the realm
        const listed =
          run === undefined
            ? undefined
            : name === 'oauth2-jwks'
              ? hold?.publishedKeys?.get(run)
              : name === 'secret-mappings'
                ? hold?.secretMappings?.get(run)
                : undefined;
        if (listed) return listed;
        const kept = run === undefined ? undefined : hold?.clients.get(run);
        if (name === 'oauth2-clients' && scopeAsked.subjects && kept)
          return keptPages(kept);
        return (base as SecuritySourceReader)(name, scopeAsked);
      };

      const captures: SecurityFindingCapture[] = [];
      const evaluated = await runSecurityChecks({
        checks,
        policy,
        deployment,
        realm: run,
        readSource: reader,
        onFinding: (capture) => captures.push(capture),
        subjects: true,
      });
      subjects.push(...evaluated.subjects);
      const asked = new Set(
        matching
          .filter((pair) => runOf(pair) === run)
          .map((pair) => pair.digest)
      );
      const digests = new Map(
        captures.map((capture) => [capture.finding, capture.digest])
      );
      for (const finding of evaluated.findings)
        if (asked.has(digests.get(finding) as string)) selected.push(finding);
      for (const check of checks) everyCheck.add(check.id);
      if (run !== undefined) scope.realms.push(run);
      coverage.sourcesUnreadable.push(...evaluated.unreadable);
      coverage.checksNotApplicable.push(...evaluated.notApplicable);
    }

    scope.checks = loaded.checks
      .map((check) => check.id)
      .filter((checkId) => everyCheck.has(checkId));
    scope.sources = [...everySource];
    coverage.complete =
      located.complete &&
      coverage.sourcesUnreadable.length === 0 &&
      !coverage.capReached;
    // The status of the identities that were found, and of no other: no check is called evaluated, so no record is resolved, and the next baseline of this comparison is not used.
    const compared = compareSecurityBaseline(selected, {
      baseline,
      now: readAt,
      failOn,
      evaluatedChecks: [],
      subjects,
    });
    return done(
      compared.findings.length ? 'found' : 'not-found',
      compared.findings
    );
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(FIND_FAILED, error);
  }
}
