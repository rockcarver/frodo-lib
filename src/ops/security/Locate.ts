import { types } from 'node:util';
import { deriveState, type State } from '../../shared/State';
import { readJourneys } from '../JourneyOps';
import { canonicalSecurityRealm, securityRealmProblem } from './Baseline';
import { securityComponentOfSource } from './Components';
import {
  extendCollidingSecurityIds,
  SECURITY_SHORT_ID_DIGITS,
  securityCheckSubject,
  securityFindingDigest,
  securityFindingShortId,
  SecuritySourceNotApplicableError,
} from './Evaluate';
import { boundedSecurityText, securityOwnMember } from './Safety';
import type {
  SecurityCheck,
  SecurityComponent,
  SecurityDeployment,
  SecuritySourceName,
} from './SecurityTypes';
import { securityReadFailure } from './Sources/Cause';
import { securityNotApplicable } from './Sources/NotApplicable';
import { readOAuth2ClientPages } from './Sources/OAuth2Clients';

/*
 * Find the check and the subject that a finding id was made from, without a scan.
 *
 * The id of a finding is `SEC-<family>-` and the first characters of a digest of
 * its component, check, realm, subject type and whole subject id. That cannot
 * be turned back, but it can be searched: the family names the checks that it
 * can be, the realm is given or one of a few, and the subjects of a check are
 * either made from the realm (a setting that exists once in a realm) or are
 * the elements of one list that its source answers (the journeys, the OAuth 2.0
 * clients). Working out the digest of every (check, subject) pair and keeping
 * the pairs whose digest starts with the typed digits finds the finding. What is
 * read is the lists, never the configuration of a subject.
 */

/** The longest digest that an id can name: the whole SHA-256 digest in hexadecimal. */
const DIGEST_DIGITS = 64;

/** The longest text that can be a finding id: `SEC-`, a family of three characters, a hyphen and a whole digest. */
const ID_MAX_LENGTH = 'SEC-'.length + 3 + '-'.length + DIGEST_DIGITS;

/**
 * The form of a finding id: `SEC-`, a family of three upper case letters or
 * digits that starts with a letter (the rule that the catalogue loader makes for
 * the family of a check), and 8 to 64 upper case hexadecimal digits. Ascii only,
 * no flag: the lower case, the look-alikes of other scripts and the white space
 * are not part of it, as an id has to be typed the way a scan prints it.
 */
const ID_FORM = new RegExp(
  `^SEC-([A-Z][A-Z0-9]{2})-([0-9A-F]{${SECURITY_SHORT_ID_DIGITS},${DIGEST_DIGITS}})$`
);

/** What a finding id says, once it has the form of one. */
export interface ParsedSecurityFindingId {
  /** The family of the check that the finding is of. */
  family: string;
  /** The typed digits of the digest, 8 to 64 of them, upper case. */
  digits: string;
}

/**
 * Read what a typed finding id says: its family and the digits of the digest
 * it starts with. It accepts the short form that a scan prints, the longer form
 * that a finding gets when its short form collides, and a whole digest. It
 * accepts nothing else: a text that is not text, a text of more than 72
 * characters (cut at once, before anything is looked at), lower case, white
 * space, a control character, a character that only looks like one of the
 * letters or digits, and fewer than 8 digits are all refused. It reads nothing
 * and asks no one.
 *
 * @internal
 * @param typed - What a person typed or passed in.
 * @returns The family and the digits, or `undefined` when the text is not a finding id.
 */
export function parseSecurityFindingId(
  typed: unknown
): ParsedSecurityFindingId | undefined {
  if (typeof typed !== 'string' || typed.length > ID_MAX_LENGTH)
    return undefined;
  const match = ID_FORM.exec(typed);
  return match ? { family: match[1], digits: match[2] } : undefined;
}

/** The most characters of a typed id that a result shows. */
const SHOWN_MAX = 40;

/**
 * A typed id as text that can be printed: the first characters of it between
 * quotes, every character that is not a printable ascii character (and the quote
 * and the backslash) written as `\u{code}`, so that nothing in it can move a
 * cursor, set a colour or end a line, and a cut that leaves three dots. It is
 * data, and it is bounded however long the text was.
 */
function shownTypedId(typed: unknown): string {
  if (typeof typed !== 'string') return `(${typeof typed})`;
  let shown = '';
  let count = 0;
  for (const character of typed) {
    if (count === SHOWN_MAX) {
      shown += '...';
      break;
    }
    const code = character.codePointAt(0) as number;
    shown +=
      code >= 0x20 && code <= 0x7e && character !== '"' && character !== '\\'
        ? character
        : `\\u{${code.toString(16)}}`;
    count++;
  }
  return `"${shown}"`;
}

/** Why an id was refused, before anything was read. */
export type SecurityLocateRefusal =
  'malformed' | 'unknown-family' | 'no-checks' | 'realm' | 'no-realm';

/** The fixed sentence of each refusal. None of them holds a part of what was typed. */
const REFUSALS: Record<SecurityLocateRefusal, string> = {
  malformed:
    'A finding id is SEC-, a family of three upper case letters or digits, a hyphen and 8 to 64 upper case hexadecimal digits',
  'unknown-family':
    'The catalogue has no check of the family that the finding id names',
  'no-checks':
    'No check of the family that the finding id names can be searched on this deployment',
  realm: 'The realm is not the name of a realm',
  'no-realm': 'No realm was given and the realms cannot be listed',
};

/** The subjects that one source lists, as a lister answers them. */
export interface SecuritySubjectList {
  /** The id of each subject: the `_id` of each element that the source answers (a journey name, a client id). */
  ids: readonly string[];
  /** False when the lister cut the list short. A list that does not say is taken to be whole. */
  complete?: boolean;
}

/**
 * The function that lists the subjects of one source in one realm: one cheap
 * read (the journeys of the realm, the OAuth 2.0 clients of the realm), never
 * the configuration of a subject. The realm is in its canonical form; it is
 * absent for a source of a component that has no realm.
 */
export type SecuritySubjectLister = (request: {
  realm?: string;
}) => SecuritySubjectList | Promise<SecuritySubjectList>;

/**
 * One lister for each source whose checks have a subject for each element of a
 * list. A source that has none is not searched, and the result says so. A check
 * whose subject is made from the realm alone needs no lister.
 */
export type SecuritySubjectListers = Partial<
  Record<SecuritySourceName, SecuritySubjectLister>
>;

/** What the search asks of the outside world: the lists, and the realms. */
export interface LocateSecurityFindingDependencies {
  /** The listers of the sources, by the name of the source. */
  listers?: SecuritySubjectListers;
  /** The paths of the realms of the deployment, read only when no realm was given. */
  readRealms?: () => string[] | Promise<string[]>;
}

/** The bounds of one search; a value that is not a whole number of 0 or more is left out. */
export interface SecurityLocateLimits {
  /** The most subjects taken from one list. */
  subjects: number;
  /** The most realms searched. */
  realms: number;
  /** The most (check, subject) pairs worked out in one search. */
  pairs: number;
}

const DEFAULT_LIMITS: SecurityLocateLimits = {
  subjects: 100_000,
  realms: 1_000,
  pairs: 2_000_000,
};

const limitOf = (
  limits: Partial<SecurityLocateLimits> | undefined,
  name: keyof SecurityLocateLimits
): number => {
  const value = limits === undefined ? undefined : limits[name];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : DEFAULT_LIMITS[name];
};

/** What the search is given. */
export interface LocateSecurityFindingInput {
  /** The id as it was typed. */
  id: string;
  /** The realm to search; `alpha`, `/alpha` and `/alpha/` are one realm. When it is left out, every realm that `readRealms` lists. */
  realm?: string;
  /** The checks that the scan loaded, from the loader that the scan uses (layers, policy and versions as the scan has them). */
  checks: SecurityCheck[];
  /** The policy of the scan: a subject id can be made from it. */
  policy?: Record<string, unknown>;
  /** The deployment: a check that does not apply to it is not searched, as the scan does not run it. Cloud when left out. */
  deployment?: SecurityDeployment;
  limits?: Partial<SecurityLocateLimits>;
}

/**
 * One (check, subject) pair whose digest starts with the typed digits: the
 * finding that the id names, if the check finds anything on the subject. No
 * finding was evaluated to make it.
 */
export interface SecurityFindingCandidate {
  check: string;
  family: string;
  component: SecurityComponent;
  /** The realm in its canonical form; absent for a check of a component that has no realm. */
  realm?: string;
  subjectType: string;
  /** The whole subject id, as the digest was made from it. It is tenant text of any length: print `subjectIdShown`. */
  subjectId: string;
  /** The subject id as a finding shows it: cut and masked. */
  subjectIdShown: string;
  /** The short id: what a scan prints when no other finding of its run has it. */
  id: string;
  /**
   * The id that a scan prints when every other pair of its run that has the
   * short id is a finding too. Absent when no such pair exists. The run of a
   * pair is its realm, and every pair that has no realm is in every run; a pair
   * that has no realm is in the run of the realm that was searched, and in none
   * when several realms were searched, because its id is another one in each.
   */
  longId?: string;
  /** The whole digest, 64 upper case hexadecimal digits. */
  digest: string;
}

/** What one read of the search did. */
export interface SecurityLocateRead {
  source: SecuritySourceName | 'realms';
  realm?: string;
  /**
   * `listed`: the list was read. `not-applicable`: the deployment does not offer
   * the source here, so there is nothing to find in it. `failed`: the read
   * failed. `no-lister`: no lister was given, so nothing was read.
   */
  status: 'listed' | 'not-applicable' | 'failed' | 'no-lister';
  /** How many different subjects (or realms) were taken from the list. */
  subjects: number;
  /** Whether every entry of the list was used. */
  complete: boolean;
  /** Why the read failed, cut and masked. Only on `failed`. */
  error?: string;
}

/** What the search found, and what it looked at. */
export interface SecurityLocateResult {
  /**
   * `refused`: the id or the realm cannot be searched, and nothing was read.
   * `found`: at least one candidate. `not-found`: the lists were searched and
   * no pair has this digest.
   */
  status: 'refused' | 'found' | 'not-found';
  refusal?: { reason: SecurityLocateRefusal; text: string };
  /** What was typed, bounded and printable: data, never to be taken as text of the library. */
  typed: string;
  /** Every candidate, in the order of the realms, the checks and the lists. More than one means that the typed digits do not tell the findings apart. */
  candidates: SecurityFindingCandidate[];
  /** What was read: the realms, if they were listed, and each list. */
  read: SecurityLocateRead[];
  searched: {
    /** The realms that were searched, in their canonical form. */
    realms: string[];
    /** The ids of the checks that were searched. */
    checks: string[];
    /** How many (check, subject) pairs were worked out. */
    pairs: number;
  };
  /** The ids of the checks of the family that were not searched: their list could not be read, or no lister was given. */
  unsearched: string[];
  /**
   * Whether every subject of every check of the family was searched. When it
   * is false, a `not-found` is "not found in what could be read", and a
   * `found` may have missed another candidate.
   */
  complete: boolean;
}

/** What the lister of a source answered, as data that is safe to use. */
type UsableList = {
  ids: string[];
  /** Entries that are not text, holes, getters, and what lies beyond the bound. */
  ignored: number;
  complete: boolean;
};

/**
 * The ids of a list that a lister answered, read as data and nothing else: an
 * answer that is not an object or is a proxy is no list, `ids` must be an array
 * that is not a proxy, and an entry counts only when it is text that the array
 * holds itself (a hole, a getter and a value that is not text are ignored and
 * counted, and no getter is called). At most `bound` entries are looked at,
 * however long the array says it is, and the ids are made different.
 */
function usableList(answer: unknown, bound: number): UsableList | undefined {
  try {
    if (answer === null || typeof answer !== 'object' || types.isProxy(answer))
      return undefined;
    const list = securityOwnMember(answer, 'ids');
    if (types.isProxy(list) || !Array.isArray(list)) return undefined;
    const length = list.length;
    if (!Number.isSafeInteger(length) || length < 0) return undefined;
    const seen = new Set<string>();
    let ignored = Math.max(0, length - bound);
    for (let index = 0; index < Math.min(length, bound); index++) {
      const descriptor = Object.getOwnPropertyDescriptor(list, index);
      const value =
        descriptor !== undefined && Object.hasOwn(descriptor, 'value')
          ? descriptor.value
          : undefined;
      if (typeof value === 'string') seen.add(value);
      else ignored++;
    }
    return {
      ids: [...seen],
      ignored,
      complete:
        ignored === 0 && securityOwnMember(answer, 'complete') !== false,
    };
  } catch {
    return undefined;
  }
}

/** The realms that `readRealms` answered, as canonical paths of realms that have a name, each once. */
function usableRealms(
  answer: unknown,
  bound: number
): { realms: string[]; complete: boolean } | undefined {
  try {
    if (types.isProxy(answer) || !Array.isArray(answer)) return undefined;
    const length = answer.length;
    if (!Number.isSafeInteger(length) || length < 0) return undefined;
    const seen = new Set<string>();
    let complete = length <= bound;
    for (let index = 0; index < Math.min(length, bound); index++) {
      const descriptor = Object.getOwnPropertyDescriptor(answer, index);
      const value =
        descriptor !== undefined && Object.hasOwn(descriptor, 'value')
          ? descriptor.value
          : undefined;
      if (typeof value === 'string' && securityRealmProblem(value) === null)
        seen.add(canonicalSecurityRealm(value));
      else complete = false;
    }
    return { realms: [...seen], complete };
  } catch {
    return undefined;
  }
}

const isNotApplicable = (error: unknown): boolean => {
  try {
    return error instanceof SecuritySourceNotApplicableError;
  } catch {
    return false;
  }
};

/** The text of a failed read: cut and masked, and never more than a line of a few hundred characters. */
const failureOf = (error: unknown): string => {
  try {
    const text = String(error instanceof Error ? error.message : error);
    return boundedSecurityText(
      text.length > 300 ? `${text.slice(0, 300)}...` : text
    );
  } catch {
    return 'The read failed with an error that cannot be printed';
  }
};

/**
 * Find the check and the subject that a typed finding id was made from.
 *
 * The id is read and refused, and so are the realm and the family, before
 * anything is read. Then, for each realm (the one given, or each that
 * `readRealms` lists) and each check of the family that applies to the
 * deployment, the digest of every subject is worked out, with the same
 * functions that the scan makes its ids with, and the pairs whose digest starts
 * with the typed digits are the candidates. The subjects of a check whose
 * subject is made from the realm are made from it, and the subjects of an
 * `each` check are the ids that the lister of its source lists, once for each
 * realm. Nothing is read from a subject, no check is evaluated, and an id that
 * no pair has is `not-found` after the lists: the search never falls back to a
 * scan.
 *
 * Two pairs can share the short form of an id. Both are candidates, and each
 * has the `longId` that the scan gives it when both are findings, made by the
 * function that the scan makes it with.
 *
 * @internal
 * @param input - The typed id, the realm, the checks, the policy and the deployment.
 * @param dependencies - The listers of the sources and the reader of the realms.
 * @returns The candidates, what was read, and whether the search was whole.
 */
export async function locateSecurityFinding(
  input: LocateSecurityFindingInput,
  dependencies: LocateSecurityFindingDependencies = {}
): Promise<SecurityLocateResult> {
  const typed = shownTypedId(input.id);
  const result: SecurityLocateResult = {
    status: 'refused',
    typed,
    candidates: [],
    read: [],
    searched: { realms: [], checks: [], pairs: 0 },
    unsearched: [],
    complete: false,
  };
  const refuse = (reason: SecurityLocateRefusal): SecurityLocateResult => ({
    ...result,
    refusal: { reason, text: REFUSALS[reason] },
  });

  // Everything that can be decided from the text and the catalogue is decided
  // here, before the first read: a refused id never reaches the network.
  const parsed = parseSecurityFindingId(input.id);
  if (!parsed) return refuse('malformed');
  const { family, digits } = parsed;
  const ofFamily = input.checks.filter((check) => check.family === family);
  if (!ofFamily.length) return refuse('unknown-family');
  const deployment = input.deployment ?? 'cloud';
  const checks = ofFamily.filter(
    (check) =>
      check.applies.deployments.includes(deployment) &&
      securityComponentOfSource(check.read) !== undefined
  );
  if (!checks.length) return refuse('no-checks');
  const needsRealm = checks.some(
    (check) => securityComponentOfSource(check.read) === 'am'
  );
  let realms: string[] = [];
  if (needsRealm) {
    if (input.realm !== undefined) {
      if (securityRealmProblem(input.realm) !== null) return refuse('realm');
      realms = [canonicalSecurityRealm(input.realm)];
    } else if (typeof dependencies.readRealms !== 'function')
      return refuse('no-realm');
  }

  const policy = input.policy ?? {};
  const subjectBound = limitOf(input.limits, 'subjects');
  const realmBound = limitOf(input.limits, 'realms');
  const pairBound = limitOf(input.limits, 'pairs');
  let complete = true;

  if (needsRealm && input.realm === undefined) {
    let listed: ReturnType<typeof usableRealms>;
    let failure: string | undefined;
    try {
      listed = usableRealms(await dependencies.readRealms?.(), realmBound);
      if (listed === undefined) failure = 'The realms are not a list of names';
    } catch (error) {
      failure = failureOf(error);
    }
    result.read.push({
      source: 'realms',
      status: failure === undefined ? 'listed' : 'failed',
      subjects: listed?.realms.length ?? 0,
      complete: failure === undefined && listed.complete,
      ...(failure === undefined ? {} : { error: failure }),
    });
    realms = listed?.realms ?? [];
    complete = failure === undefined && listed.complete;
  }

  const unsearched = new Set<string>();
  const searchedChecks = new Set<string>();
  const searchedRealms: string[] = [];
  const shared: SecurityFindingCandidate[] = [];
  const head = digits.slice(0, SECURITY_SHORT_ID_DIGITS);
  let pairs = 0;
  let cut = false;
  /** Whether the bound on the pairs is reached, so that nothing more is read or worked out. Asked before something more would be, never after the last pair. */
  const spent = (): boolean => {
    if (pairs >= pairBound) cut = true;
    return cut;
  };

  /** The subjects of one list, read once for a realm: a source that has no lister, or whose read failed, has none. */
  const listOf = async (
    source: SecuritySourceName,
    realm: string | undefined
  ): Promise<string[] | undefined> => {
    const read: SecurityLocateRead = {
      source,
      ...(realm === undefined ? {} : { realm }),
      status: 'no-lister',
      subjects: 0,
      complete: false,
    };
    result.read.push(read);
    const lister = securityOwnMember(dependencies.listers, source);
    if (typeof lister !== 'function') return undefined;
    try {
      const list = usableList(await lister({ realm }), subjectBound);
      if (list === undefined) throw new Error('The answer is not a list');
      read.status = 'listed';
      read.subjects = list.ids.length;
      read.complete = list.complete;
      return list.ids;
    } catch (error) {
      if (isNotApplicable(error)) {
        read.status = 'not-applicable';
        read.complete = true;
        return [];
      }
      read.status = 'failed';
      read.error = failureOf(error);
      return undefined;
    }
  };

  /** The whole search of the checks of one realm (or of the component that has none). */
  const search = async (
    realm: string | undefined,
    inRealm: SecurityCheck[]
  ): Promise<void> => {
    const lists = new Map<SecuritySourceName, string[] | undefined>();
    for (const check of inRealm) {
      if (spent()) return;
      const component = securityComponentOfSource(
        check.read
      ) as SecurityComponent;
      let elements: Array<{ _id: string } | undefined> = [undefined];
      if (check.evaluate.type === 'each') {
        if (!lists.has(check.read))
          lists.set(check.read, await listOf(check.read, realm));
        const ids = lists.get(check.read);
        if (ids === undefined) {
          unsearched.add(check.id);
          continue;
        }
        elements = ids.map((id) => ({ _id: id }));
      }
      const done = new Set<string>();
      for (const element of elements) {
        const subject = securityCheckSubject({ check, element, realm, policy });
        // a template that does not use the element gives every element one subject
        if (done.has(subject.id)) continue;
        done.add(subject.id);
        if (spent()) return;
        let digest: string;
        try {
          digest = securityFindingDigest({
            component,
            check: check.id,
            realm: component === 'am' ? realm : undefined,
            subjectType: subject.type,
            subjectId: subject.id,
          });
        } catch {
          // a check or subject type that cannot be hashed is a check that cannot be searched
          unsearched.add(check.id);
          break;
        }
        pairs++;
        searchedChecks.add(check.id);
        if (!digest.startsWith(head)) continue;
        shared.push({
          check: check.id,
          family,
          component,
          ...(component === 'am' ? { realm } : {}),
          subjectType: subject.type,
          subjectId: subject.id,
          subjectIdShown: boundedSecurityText(subject.id),
          id: securityFindingShortId(family, digest),
          digest,
        });
      }
    }
  };

  const inAm = checks.filter(
    (check) => securityComponentOfSource(check.read) === 'am'
  );
  const outsideAm = checks.filter(
    (check) => securityComponentOfSource(check.read) !== 'am'
  );
  for (const realm of realms) {
    if (spent()) break;
    searchedRealms.push(realm);
    await search(realm, inAm);
  }
  if (outsideAm.length && !spent()) await search(undefined, outsideAm);

  // The id that the scan gives a pair depends on the other findings of its run:
  // those of its realm, and those of the components that have no realm, which
  // every run of every realm holds. A pair that has no realm is in the run of
  // the one realm that was searched; when several were, it is in the run of
  // none of them, because its id would be another one in each. The function
  // that the scan uses makes the id.
  const onlyRealm = searchedRealms.length === 1 ? searchedRealms[0] : undefined;
  const candidates: SecurityFindingCandidate[] = [];
  for (const candidate of shared) {
    if (!candidate.digest.startsWith(digits)) continue;
    const realm = candidate.realm ?? onlyRealm;
    const run = shared.filter(
      (other) => other.realm === undefined || other.realm === realm
    );
    if (run.length > 1) {
      const ids = extendCollidingSecurityIds(
        run.map((other) => ({ id: other.id, digest: () => other.digest }))
      );
      candidates.push({ ...candidate, longId: ids[run.indexOf(candidate)] });
    } else candidates.push(candidate);
  }

  const reads = result.read;
  const wholeLists = reads.every(
    (read) => read.status === 'not-applicable' || read.complete
  );
  complete = complete && wholeLists && !cut && unsearched.size === 0;
  return {
    ...result,
    status: candidates.length ? 'found' : 'not-found',
    candidates,
    searched: { realms: searchedRealms, checks: [...searchedChecks], pairs },
    unsearched: [...unsearched],
    complete,
  };
}

/** What the real listers read with; a test injects its own. */
export interface SecuritySubjectReaders {
  readJourneys: typeof readJourneys;
  readOAuth2ClientPages: typeof readOAuth2ClientPages;
}

/** The most OAuth 2.0 client ids that the lister of the clients collects. */
const MAX_LISTED_CLIENTS = 100_000;

/**
 * The listers of the sources that have a list of subjects: the journeys, which
 * are the trees that the scan reads first (one request, none for a node), and
 * the OAuth 2.0 clients, which are the pages that the scan reads. A realm is
 * read through a view of the state, as the scan reads it, so that the
 * authenticated state is never changed. A read that the deployment refuses in
 * the root realm of Cloud is reported as not offered, as the scan reports it.
 * The sources of the settings have no list: the subject is made from the realm.
 *
 * @internal
 * @param options - The authenticated state.
 * @param readers - The reads; the library's own when left out.
 * @returns The listers, to give to {@link locateSecurityFinding}.
 */
export function createSecuritySubjectListers(
  { state }: { state: State },
  readers: SecuritySubjectReaders = { readJourneys, readOAuth2ClientPages }
): SecuritySubjectListers {
  const viewOf = (realm: string | undefined): State =>
    realm === undefined ? state : deriveState(state, { getRealm: () => realm });
  return {
    journeys: async ({ realm }) => {
      const view = viewOf(realm);
      let trees: unknown;
      try {
        trees = await readers.readJourneys({ state: view });
      } catch (error) {
        throw (
          securityNotApplicable(error, view) ??
          securityReadFailure('Error reading security journeys', error)
        );
      }
      if (!Array.isArray(trees) || types.isProxy(trees))
        throw new Error('The answer is not a list of journeys');
      return {
        ids: trees
          .map((tree) => securityOwnMember(tree, '_id'))
          .filter((id): id is string => typeof id === 'string'),
      };
    },
    'oauth2-clients': async ({ realm }) => {
      const ids: string[] = [];
      for await (const page of readers.readOAuth2ClientPages({
        state: viewOf(realm),
      })) {
        for (const client of page) {
          const id = securityOwnMember(client, '_id');
          if (typeof id === 'string') ids.push(id);
        }
        if (ids.length >= MAX_LISTED_CLIENTS)
          return { ids: ids.slice(0, MAX_LISTED_CLIENTS), complete: false };
      }
      return { ids };
    },
  };
}
