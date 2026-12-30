import { types } from 'node:util';
import { deriveState, type State } from '../../shared/State';
import { readJourneys } from '../JourneyOps';
import { readSaml2ProviderStubs } from '../Saml2Ops';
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
import { readEnvCertificatesSecuritySource } from './Sources/EnvCertificates';
import { readIdmAccessSecuritySource } from './Sources/IdmAccess';
import { securityNotApplicable } from './Sources/NotApplicable';
import { readOAuth2ClientPages } from './Sources/OAuth2Clients';
import { readPublishedKeysSecuritySource } from './Sources/PublishedKeys';
import { samlSubjectsOf } from './Sources/SamlEntities';
import { readSecretMappingsSecuritySource } from './Sources/SecretMappings';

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
 *
 * A list is read once. What the evaluation of the candidates needs of it (the
 * journeys that the trees read answered, the clients whose digest could be that
 * of the id) is kept by the real listers in a hold that the caller made, and
 * handed on to the reads that evaluate the candidates.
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
  'malformed' | 'unknown-family' | 'no-checks' | 'realm' | 'no-realm' | 'input';

/** The fixed sentence of each refusal. None of them holds a part of what was typed. */
const REFUSALS: Record<SecurityLocateRefusal, string> = {
  malformed:
    'A finding id is SEC-, a family of three upper case letters or digits, a hyphen and 8 to 64 upper case hexadecimal digits',
  // true for a family that no catalogue has and for one whose checks a layer switched off or a version gate left out
  'unknown-family': 'No loaded check has the family that the finding id names',
  'no-checks':
    'No check of the family that the finding id names can be searched on this deployment',
  realm: 'The realm is not the name of a realm',
  'no-realm': 'No realm was given and the realms cannot be listed',
  input:
    'The input of the search cannot be read: it needs an id, the loaded checks, the policy and the deployment',
};

/** The subjects that one source lists, as a lister answers them. */
export interface SecuritySubjectList {
  /** The id of each subject: the `_id` of each element that the source answers (a journey name, a client id). */
  ids: readonly string[];
  /** False when the lister cut the list short. A list that does not say is taken to be whole. */
  complete?: boolean;
}

/**
 * What a search asks of the lister of a source.
 */
export interface SecuritySubjectRequest {
  /** The realm in its canonical form; absent for a source of a component that has no realm. */
  realm?: string;
  /**
   * Whether a subject of the list could be one that the typed id names: its
   * digest, for some check of the source, starts like the id. A lister may call
   * it for each subject it lists and keep what the evaluation of a candidate
   * needs of the ones for which it answers `true`, and nothing of the others,
   * so that the list is read once and the memory is that of the candidates. A
   * lister that does not need it ignores it. When the search has a time limit
   * (`timeoutMs`) and it has passed, it throws instead: the read was given up
   * on, and a lister that asks for each subject is ended by it, so that the
   * requests that it makes to the tenant stop. A lister that never calls it runs
   * on until it is done, and so does a request that is already sent.
   */
  keep?: (id: string) => boolean;
}

/**
 * The function that lists the subjects of one source in one realm: one cheap
 * read (the journeys of the realm, the OAuth 2.0 clients of the realm), never
 * the configuration of a subject.
 */
export type SecuritySubjectLister = (
  request: SecuritySubjectRequest
) => SecuritySubjectList | Promise<SecuritySubjectList>;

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
  // a member that the bounds have themselves, as data: a getter is never run
  const value = securityOwnMember(limits, name);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : DEFAULT_LIMITS[name];
};

/** What the search is given. */
export interface LocateSecurityFindingInput {
  /** The id as it was typed. */
  id: string;
  /** The realm to search; `alpha`, `/alpha` and `/alpha/` are one realm. When it is left out, every realm that `readRealms` lists. An empty text is refused with the reason `realm`; a text of white space only is the root realm, as for a scan. */
  realm?: string;
  /** The checks that the scan loaded, from the loader that the scan uses (layers, policy and versions as the scan has them). */
  checks: SecurityCheck[];
  /**
   * The policy of the scan, merged with the defaults of the catalogue as the
   * scan merges it: a subject id can be made from it, and a policy that is left
   * out would change those subjects without a word. It is required, and an input
   * that has none is refused.
   */
  policy: Record<string, unknown>;
  /** The deployment of the scan: a check that does not apply to it is not searched, as the scan does not run it. Required, and an input that has none is refused. */
  deployment: SecurityDeployment;
  /** The bounds of the search, each a whole number of 0 or more; one that is not is left out, and the default holds. */
  limits?: Partial<SecurityLocateLimits>;
  /**
   * The time that the whole search may spend reading, in milliseconds. The
   * realms and every list are read within it: a read that has not answered
   * when it is over is a failed read (`complete` is then false), and no read
   * starts after it. The request that was already sent is not called back, and
   * the read of a lister that asks `keep` for each subject is ended by the
   * first call after it; a lister that does not is not stopped. A value that is
   * not a whole number above 0 is left out, and then no time is limited: the
   * caller owns the deadline.
   */
  timeoutMs?: number;
}

/**
 * One (check, subject) pair whose digest starts with the typed digits: the
 * finding that the id names, if the check finds anything on the subject. No
 * finding was evaluated to make it.
 */
export interface SecurityFindingCandidate {
  check: string;
  /** The source that the check reads: what its evaluation reads. */
  source: SecuritySourceName;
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
   *
   * It is a guess about findings that were not evaluated. When one of the pairs
   * that share the short id is not a finding, a scan prints the short id for
   * the other, and this is not that id. A caller that evaluates the candidates
   * and the partners numbers the findings that it really has with
   * `extendCollidingSecurityIds` and never prints `longId ?? id` as the id of a
   * finding.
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
  /**
   * The pairs that share the short form of the id with a candidate, in the run
   * of its realm, and do not start like all the digits that were typed (they
   * can only exist when more than 8 digits were typed). They are not the
   * finding that the id names, but when they are findings too they change the
   * id that a scan gives it, so a caller that evaluates the candidates
   * evaluates them with it.
   */
  partners: SecurityFindingCandidate[];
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
      // the value of a descriptor is there for an entry that the array holds itself, and not for a hole or a getter, which is never run
      const value = Object.getOwnPropertyDescriptor(list, index)?.value;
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

/** The longest realm path that a search takes: a longer text is not a realm, and is refused before any work is done. */
const REALM_MAX_LENGTH = 512;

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
      const value = Object.getOwnPropertyDescriptor(answer, index)?.value;
      if (
        typeof value === 'string' &&
        value.length <= REALM_MAX_LENGTH &&
        securityRealmProblem(value) === null
      )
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

/** A text with every character that is not a printable ascii character written as `\u{code}`, so that nothing in it can move a cursor, set a colour or end a line. */
const printable = (text: string): string =>
  text.replace(
    /[^\x20-\x7e]/gu,
    (character) => `\\u{${(character.codePointAt(0) as number).toString(16)}}`
  );

/** The text of a failed read: cut, masked and printable, and never more than a line of a few hundred characters. */
const failureOf = (error: unknown): string => {
  try {
    const text = String(error instanceof Error ? error.message : error);
    return printable(
      boundedSecurityText(text.length > 300 ? `${text.slice(0, 300)}...` : text)
    );
  } catch {
    return 'The read failed with an error that cannot be printed';
  }
};

/** The sentence of a read that did not answer in the time that the search was given. */
const DEADLINE_REACHED =
  'The read did not answer in the time that the search was given';

/** The longest wait that a timer takes: a longer one fires at once. */
const TIMER_MAX = 2 ** 31 - 1;

/**
 * The time that the whole search was given, as a point in time on the clock
 * (`Date.now()`) and whether a timer has fired for it.
 *
 * Two things say that the time is over, and a search takes either: the clock
 * has reached `at`, or a timer that was armed for the time that was left has
 * fired. They are not the same moment. A timer counts on the clock of the
 * event loop, which is another clock than `Date.now()` and is also read in whole
 * milliseconds, so the timer can fire a millisecond before `Date.now()` has
 * reached `at`. A search that looked at the clock alone would then start one
 * more read after the read that the timer gave up on.
 */
interface SearchDeadline {
  /** The clock time at which the time that the search was given is over. */
  readonly at: number;
  /** Set when a timer of this search fires. It stays set. */
  fired: boolean;
}

/**
 * Whether the time that the search was given is over: the timer has fired, or the clock has reached it.
 * A check that goes on to use the time (`within`) reads the clock once and hands the time in, so that a
 * clock that ticks between two reads cannot make the check and what follows it disagree.
 */
const isOver = (deadline: SearchDeadline, now: number = Date.now()): boolean =>
  deadline.fired || now >= deadline.at;

/**
 * Run one read within the time that is left. A read that has not answered
 * when the deadline comes is a failure with a fixed sentence, and the answer
 * that may still come is not looked at (the request is not called back). No
 * read is started once the deadline is over (`isOver`). Without a deadline the
 * read is awaited as it is.
 */
async function within<T>(
  read: () => T | Promise<T>,
  deadline: SearchDeadline | undefined
): Promise<T> {
  if (deadline === undefined) return await read();
  const now = Date.now();
  if (isOver(deadline, now)) throw new Error(DEADLINE_REACHED);
  const left = deadline.at - now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // the race holds a handler of the read until it ends, so that a read that is given up on and fails later is nobody's error
  const pending = Promise.resolve().then(read);
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => {
            // a timer that was cut at the longest wait has not run out the time that was given: only one that was
            // armed for all of what was left says that the time is over
            if (left <= TIMER_MAX) deadline.fired = true;
            reject(new Error(DEADLINE_REACHED));
          },
          Math.min(left, TIMER_MAX)
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** What the search works from, read once from the input as members that the input has itself. */
interface ReadInput {
  id: unknown;
  realm: unknown;
  checks: SecurityCheck[];
  policy: Record<string, unknown>;
  deployment: SecurityDeployment;
  limits: Partial<SecurityLocateLimits> | undefined;
  timeoutMs: unknown;
}

const DEPLOYMENTS: readonly string[] = ['cloud', 'forgeops', 'classic'];

/**
 * The input of a search as data. Only the members that the input has itself, as
 * data, are read (a getter is never run and a member that only a prototype
 * holds is not there), each once, and the checks, the policy and the deployment
 * must be what they are typed as. An input that cannot be read, a proxy that
 * throws included, is `undefined`: the search refuses it and never rejects.
 */
function readInput(input: unknown): ReadInput | undefined {
  try {
    if (input === null || typeof input !== 'object') return undefined;
    const checks = securityOwnMember(input, 'checks');
    const policy = securityOwnMember(input, 'policy');
    const deployment = securityOwnMember(input, 'deployment');
    const limits = securityOwnMember(input, 'limits');
    if (
      !Array.isArray(checks) ||
      types.isProxy(checks) ||
      policy === null ||
      typeof policy !== 'object' ||
      Array.isArray(policy) ||
      typeof deployment !== 'string' ||
      !DEPLOYMENTS.includes(deployment)
    )
      return undefined;
    return {
      id: securityOwnMember(input, 'id'),
      realm: securityOwnMember(input, 'realm'),
      checks: checks as SecurityCheck[],
      policy: policy as Record<string, unknown>,
      deployment: deployment as SecurityDeployment,
      limits:
        limits !== null && typeof limits === 'object' && !types.isProxy(limits)
          ? (limits as Partial<SecurityLocateLimits>)
          : undefined,
      timeoutMs: securityOwnMember(input, 'timeoutMs'),
    };
  } catch {
    return undefined;
  }
}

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
 * Two pairs can share the short form of an id. Both are candidates (when only
 * the short form was typed), and each has the `longId` that the scan gives it
 * when both are findings. That is a guess: whether a pair is a finding is not
 * known here. A caller that evaluates the candidates, and the `partners` that
 * share the short form when more was typed, numbers the findings that it really
 * has with `extendCollidingSecurityIds`, and never prints `longId ?? id` as the
 * id of a finding.
 *
 * The search never rejects: an input that cannot be read, or has no policy or
 * no deployment, is refused with the reason `input`, as an id that is not an id
 * is refused, and nothing is read.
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
  const given = readInput(input);
  const typed = shownTypedId(given?.id);
  const result: SecurityLocateResult = {
    status: 'refused',
    typed,
    candidates: [],
    partners: [],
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
  if (given === undefined) return refuse('input');
  const parsed = parseSecurityFindingId(given.id);
  if (!parsed) return refuse('malformed');
  const { family, digits } = parsed;
  let checks: SecurityCheck[];
  try {
    const ofFamily = given.checks.filter((check) => check.family === family);
    if (!ofFamily.length) return refuse('unknown-family');
    checks = ofFamily.filter(
      (check) =>
        check.applies.deployments.includes(given.deployment) &&
        securityComponentOfSource(check.read) !== undefined
    );
  } catch {
    // a catalogue that cannot be read is not one that can be searched
    return refuse('input');
  }
  if (!checks.length) return refuse('no-checks');
  const needsRealm = checks.some(
    (check) => securityComponentOfSource(check.read) === 'am'
  );
  let realms: string[] = [];
  if (needsRealm) {
    if (given.realm !== undefined) {
      // an empty text is refused: for a scan it is no realm at all (the default realm of the deployment), and the search does not guess which realm was meant. White space only is the root realm, as it is for a scan.
      if (
        typeof given.realm !== 'string' ||
        given.realm === '' ||
        given.realm.length > REALM_MAX_LENGTH ||
        securityRealmProblem(given.realm) !== null
      )
        return refuse('realm');
      realms = [canonicalSecurityRealm(given.realm)];
    } else if (typeof dependencies.readRealms !== 'function')
      return refuse('no-realm');
  }

  const policy = given.policy;
  const subjectBound = limitOf(given.limits, 'subjects');
  const realmBound = limitOf(given.limits, 'realms');
  const pairBound = limitOf(given.limits, 'pairs');
  const deadline: SearchDeadline | undefined =
    typeof given.timeoutMs === 'number' &&
    Number.isSafeInteger(given.timeoutMs) &&
    given.timeoutMs > 0
      ? { at: Date.now() + given.timeoutMs, fired: false }
      : undefined;
  if (needsRealm && given.realm === undefined) {
    let listed: ReturnType<typeof usableRealms>;
    let failure: string | undefined;
    try {
      listed = usableRealms(
        await within(() => dependencies.readRealms?.(), deadline),
        realmBound
      );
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

  /** The digest of a check on one subject id, or `undefined` when the pair cannot be hashed. */
  const digestOfPair = (
    check: SecurityCheck,
    realm: string | undefined,
    subject: { type: string; id: string }
  ): string | undefined => {
    try {
      return securityFindingDigest({
        component: securityComponentOfSource(check.read) as SecurityComponent,
        check: check.id,
        realm,
        subjectType: subject.type,
        subjectId: subject.id,
      });
    } catch {
      return undefined;
    }
  };

  /**
   * Whether an id of a list could be a subject that the typed id names, for one
   * of the checks that read the list: what a lister may keep of it.
   */
  const keepOf =
    (siblings: SecurityCheck[], realm: string | undefined) =>
    (id: string): boolean => {
      // A read that was given up on at the deadline goes on in the background, and what it asks the tenant for is nobody's answer. A lister that asks for a subject (the library's own does, for every client) is ended here, so that the pages stop at the one that is in flight.
      if (deadline !== undefined && isOver(deadline))
        throw new Error(DEADLINE_REACHED);
      return siblings.some((check) => {
        try {
          const subject = securityCheckSubject({
            check,
            element: { _id: id },
            realm,
            policy,
          });
          return digestOfPair(check, realm, subject)?.startsWith(head) ?? false;
        } catch {
          return false;
        }
      });
    };

  /** The subjects of one list, read once for a realm: a source that has no lister, or whose read failed, has none. */
  const listOf = async (
    source: SecuritySourceName,
    realm: string | undefined,
    siblings: SecurityCheck[]
  ): Promise<string[] | undefined> => {
    const read: SecurityLocateRead = {
      source,
      ...(realm === undefined ? {} : { realm }),
      status: 'no-lister',
      subjects: 0,
      complete: false,
    };
    result.read.push(read);
    try {
      // read inside the try: a revoked proxy or a proxy that throws, given as the listers, is a read that failed and never a rejection
      const lister = securityOwnMember(dependencies.listers, source);
      if (typeof lister !== 'function') return undefined;
      const list = usableList(
        await within(
          () => lister({ realm, keep: keepOf(siblings, realm) }),
          deadline
        ),
        subjectBound
      );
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
      let elements: Array<{ _id: string } | undefined> = [undefined];
      if (check.evaluate.type === 'each') {
        if (!lists.has(check.read))
          lists.set(
            check.read,
            await listOf(
              check.read,
              realm,
              inRealm.filter(
                (other) =>
                  other.read === check.read && other.evaluate.type === 'each'
              )
            )
          );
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
        const digest = digestOfPair(check, realm, subject);
        if (digest === undefined) {
          // a check or subject type that cannot be hashed is a check that cannot be searched
          unsearched.add(check.id);
          break;
        }
        pairs++;
        searchedChecks.add(check.id);
        if (!digest.startsWith(head)) continue;
        shared.push({
          check: check.id,
          source: check.read,
          family,
          component: securityComponentOfSource(check.read) as SecurityComponent,
          ...(realm === undefined ? {} : { realm }),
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
  const partners = new Set<SecurityFindingCandidate>();
  for (const candidate of shared) {
    if (!candidate.digest.startsWith(digits)) continue;
    const realm = candidate.realm ?? onlyRealm;
    const run = shared.filter(
      (other) => other.realm === undefined || other.realm === realm
    );
    for (const other of run)
      if (!other.digest.startsWith(digits)) partners.add(other);
    if (run.length > 1) {
      const ids = extendCollidingSecurityIds(
        run.map((other) => ({ id: other.id, digest: () => other.digest }))
      );
      candidates.push({ ...candidate, longId: ids[run.indexOf(candidate)] });
    } else candidates.push(candidate);
  }

  const reads = result.read;
  // a source that does not exist on the deployment has a whole (empty) list; a list that failed, was cut or has no lister is not whole
  const complete =
    reads.every((read) => read.complete) && !cut && unsearched.size === 0;
  return {
    ...result,
    status: candidates.length ? 'found' : 'not-found',
    candidates,
    partners: [...partners],
    searched: { realms: searchedRealms, checks: [...searchedChecks], pairs },
    unsearched: [...unsearched],
    complete,
  };
}

/** What the real listers read with; a test injects its own. */
export interface SecuritySubjectReaders {
  readJourneys: typeof readJourneys;
  readOAuth2ClientPages: typeof readOAuth2ClientPages;
  /** The library's own read of the access rules when left out. */
  readIdmAccess?: typeof readIdmAccessSecuritySource;
  /** The library's own read of the environment certificates when left out. */
  readEnvCertificates?: typeof readEnvCertificatesSecuritySource;
  /** The library's own read of the published keys when left out. */
  readPublishedKeys?: typeof readPublishedKeysSecuritySource;
  /** The library's own read of the list of the SAML providers when left out. */
  readSamlStubs?: typeof readSaml2ProviderStubs;
  /** The library's own read of the secret mappings when left out. */
  readSecretMappings?: typeof readSecretMappingsSecuritySource;
}

/**
 * What the real listers keep of the reads that they make, for the evaluation
 * of the candidates: the answer of the read of the journeys of each realm, and,
 * of the OAuth 2.0 clients of each realm, the ones that the search asked to
 * keep. The realm is its canonical form. Nothing in it is part of a result: it can hold the whole
 * configuration of a client, which a finding never shows.
 */
export interface SecuritySubjectHold {
  /** The answer of the read of the journeys, by realm. */
  journeys: Map<string, unknown[]>;
  /**
   * The clients that the search asked to keep, by realm: one list for each page
   * of the read that kept a client, in the order of the pages, and in each the
   * clients in the order in which they were listed. The evaluation of a scan
   * looks at one page after the other, and the id that a finding gets when
   * another finding shares its first 12 digits depends on that order, so a
   * search that evaluates what it kept gives it the pages again.
   */
  clients: Map<string, unknown[][]>;
  /** The access rules of Identity Management, which belong to no realm. */
  idmAccess?: unknown[];
  /** The certificates of the Cloud Environment, which belong to no realm. */
  certificates?: unknown[];
  /** The records of the published keys, by realm. */
  publishedKeys?: Map<string, unknown[]>;
  /** The records of the secret mappings, by realm. */
  secretMappings?: Map<string, unknown[]>;
}

/** An empty hold, for {@link createSecuritySubjectListers}. */
export const createSecuritySubjectHold = (): SecuritySubjectHold => ({
  journeys: new Map(),
  clients: new Map(),
  publishedKeys: new Map(),
  secretMappings: new Map(),
});

/** The most OAuth 2.0 client ids that the lister of the clients collects. */
const MAX_LISTED_CLIENTS = 100_000;

/**
 * The listers of the sources that have a list of subjects: the journeys, which
 * are the trees that the scan reads first (one request, none for a node), the
 * OAuth 2.0 clients, which are the pages that the scan reads, and the access
 * rules of Identity Management and the certificates of the Cloud Environment,
 * which have no realm (one request each). The published keys and the secret
 * mappings of a realm are listed by the read that the scan makes, and the
 * hosted SAML entities by the list of providers alone, so that no configuration
 * of an entity is read to list it. A realm is
 * read through a view of the state, as the scan reads it, so that the
 * authenticated state is never changed. A read that the deployment refuses in
 * the root realm of Cloud is reported as not offered, as the scan reports it.
 * The sources of the settings have no list: the subject is made from the realm.
 *
 * With a hold, a lister keeps what the evaluation of the candidates needs of
 * the read, so that the list is read once: the answer of the journeys, and of
 * the clients the ones for which the search's `keep` answers true. A read that
 * failed keeps nothing.
 *
 * @internal
 * @param options - The authenticated state, and the time that a date of a source is judged at (now when left out).
 * @param readers - The reads; the library's own when left out.
 * @param hold - Where the listers keep what they read; nothing is kept when it is left out.
 * @returns The listers, to give to {@link locateSecurityFinding}.
 */
export function createSecuritySubjectListers(
  { state, now }: { state: State; now?: Date },
  readers: SecuritySubjectReaders = { readJourneys, readOAuth2ClientPages },
  hold?: SecuritySubjectHold
): SecuritySubjectListers {
  const viewOf = (realm: string | undefined): State =>
    realm === undefined ? state : deriveState(state, { getRealm: () => realm });
  // the two sources of the secret mappings have the same subjects, so the mappings are listed once for a realm
  const mappingsOf: SecuritySubjectLister = async ({ realm }) => {
    const mappings =
      (realm === undefined ? undefined : hold?.secretMappings?.get(realm)) ??
      (await (readers.readSecretMappings ?? readSecretMappingsSecuritySource)({
        state: viewOf(realm),
      }));
    if (realm !== undefined) hold?.secretMappings?.set(realm, mappings);
    return {
      ids: mappings.map((mapping) => (mapping as { _id: string })._id),
    };
  };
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
      if (hold && realm !== undefined) hold.journeys.set(realm, trees);
      return {
        ids: trees
          .map((tree) => securityOwnMember(tree, '_id'))
          .filter((id): id is string => typeof id === 'string'),
      };
    },
    'oauth2-clients': async ({ realm, keep }) => {
      const ids: string[] = [];
      const kept: unknown[][] = [];
      for await (const clients of readers.readOAuth2ClientPages({
        state: viewOf(realm),
      })) {
        const ofPage: unknown[] = [];
        for (const client of clients) {
          const id = securityOwnMember(client, '_id');
          if (typeof id !== 'string') continue;
          ids.push(id);
          // asked also when nothing is held: `keep` is what ends this read when the time of the search is over
          const wanted = typeof keep === 'function' && keep(id);
          if (hold && wanted) ofPage.push(client);
        }
        if (ofPage.length) kept.push(ofPage);
        // more than the bound is cut; exactly the bound is whole
        if (ids.length > MAX_LISTED_CLIENTS) {
          if (hold && realm !== undefined) hold.clients.set(realm, kept);
          return { ids: ids.slice(0, MAX_LISTED_CLIENTS), complete: false };
        }
      }
      if (hold && realm !== undefined) hold.clients.set(realm, kept);
      return { ids };
    },
    'idm-access': async () => {
      const rules = await (
        readers.readIdmAccess ?? readIdmAccessSecuritySource
      )({ state });
      if (hold) hold.idmAccess = rules;
      return { ids: rules.map((rule) => rule._id) };
    },
    'env-certificates': async () => {
      const certificates = await (
        readers.readEnvCertificates ?? readEnvCertificatesSecuritySource
      )({ state, now });
      if (hold) hold.certificates = certificates;
      return { ids: certificates.map((certificate) => certificate._id) };
    },
    'oauth2-jwks': async ({ realm }) => {
      const keys = await (
        readers.readPublishedKeys ?? readPublishedKeysSecuritySource
      )({ state: viewOf(realm) });
      if (realm !== undefined) hold?.publishedKeys?.set(realm, keys);
      return { ids: keys.map((key) => key._id) };
    },
    'saml-entities': async ({ realm }) => {
      const view = viewOf(realm);
      let stubs: unknown;
      try {
        stubs = await (readers.readSamlStubs ?? readSaml2ProviderStubs)({
          state: view,
        });
      } catch (error) {
        throw (
          securityNotApplicable(error, view) ??
          securityReadFailure('Error reading security SAML entities', error)
        );
      }
      return { ids: samlSubjectsOf(stubs) };
    },
    'secret-mappings': mappingsOf,
    'secret-mapping-targets': mappingsOf,
  };
}
