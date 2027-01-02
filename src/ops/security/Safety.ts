import {
  REPORT_AUTHORIZATION_VALUE,
  REPORT_CUT_AUTHORIZATION_VALUE,
  REPORT_NAMED_SECRET,
  REPORT_QUOTED_SECRET,
  REPORT_WEB_TOKEN,
  WHOLE_REFERENCE,
} from '../../utils/secrets/SecretShapes';
import { redactPrivateKeys } from '../../utils/SensitiveDataUtils';
import type { SecuritySourceName } from './SecurityTypes';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

/** Longest regular expression a catalogue check may carry. */
export const SECURITY_REGEX_MAX_LENGTH = 200;
/**
 * Longest text a catalogue regular expression is run against: a longer value
 * is matched on its first characters only (see {@link securityRegexTest}).
 * With one unbounded quantifier and a long continuation an accepted pattern
 * still costs time quadratic in the length of the text. At this length the
 * slowest accepted patterns take about 20 ms even on the first run; at 999
 * characters the same patterns take 500 ms and more, because V8 interprets a
 * regular expression the first time it runs on a text shorter than 1000
 * characters, and at 4096 characters they take 400 to 900 ms.
 */
export const SECURITY_REGEX_INPUT_MAX_LENGTH = 256;
/**
 * Longest text kept in evidence or in a plan value; longer text is cut. The cut
 * is exact on the input; masking can add a few characters per address.
 */
export const SECURITY_VALUE_MAX_LENGTH = 4096;
/** Deepest nesting of a list inside evidence; deeper lists are omitted. */
export const SECURITY_EVIDENCE_MAX_DEPTH = 8;
const SECURITY_EVIDENCE_MAX_ITEMS = 1000;
const SECURITY_REGEX_BOUNDED_PRODUCT_WITH_UNBOUNDED = 2;
const SECURITY_REGEX_BOUNDED_PRODUCT = 256;
/** Most paths the alternations of a pattern may open at one position. */
export const SECURITY_REGEX_ALTERNATION_PRODUCT = 8;

/** Safe property paths whose values are approved for security findings/plans. */
export const SAFE_SECURITY_PATHS: Record<
  SecuritySourceName,
  ReadonlySet<string>
> = {
  'authn-settings': new Set([
    'accountlockout.loginFailureLockoutMode',
    'accountlockout.loginFailureCount',
    'accountlockout.loginFailureDuration',
    'accountlockout.lockoutDuration',
    'accountlockout.storeInvalidAttemptsInDataStore',
    'accountlockout.lockoutWarnUserCount',
    'accountlockout.lockoutAttributeName',
    'accountlockout.lockoutAttributeValue',
    'trees.authenticationTreeCookieHttpOnly',
    'security.keyAlias',
    // derived by resolveDefaultJourneys (./Sources/DefaultJourneys) of the realm's
    // core.orgConfig, core.adminAuthModule and the OAuth2 provider's
    // passwordGrantAuthService: the worst named candidate, flattened to scalars
    'defaultJourneyUnprotected',
    'defaultJourneyDoubt',
    'defaultJourneySource',
    'defaultJourneyId',
    'defaultJourneyInnerId',
    'defaultJourneyPath',
    'defaultJourneyNotAssessed',
  ]),
  'session-service': new Set(['maxIdleTime', 'maxSessionTime']),
  'oauth2-provider': new Set([
    'advancedOAuth2Config.codeVerifierEnforced',
    'advancedOAuth2Config.tokenSigningAlgorithm',
    'coreOAuth2Config.statelessTokensEnabled',
    // derived from the client overrides of the realm
    'clientOverrides.statelessTokensEnabled',
  ]),
  // algorithm names, their switches and the address of a client's keys; never a key
  'oauth2-clients': new Set([
    'advancedOAuth2ClientConfig.grantTypes',
    'coreOAuth2ClientConfig.redirectionUris',
    'coreOAuth2ClientConfig.scopes',
    'signEncOAuth2ClientConfig.authorizationResponseEncryptionAlgorithm',
    'signEncOAuth2ClientConfig.idTokenEncryptionAlgorithm',
    'signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
    'signEncOAuth2ClientConfig.idTokenSignedResponseAlg',
    'signEncOAuth2ClientConfig.jwksUri',
    'signEncOAuth2ClientConfig.publicKeyLocation',
    'signEncOAuth2ClientConfig.requestParameterEncryptedAlg',
    'signEncOAuth2ClientConfig.tokenIntrospectionEncryptedResponseAlg',
    'signEncOAuth2ClientConfig.tokenIntrospectionResponseFormat',
    'signEncOAuth2ClientConfig.userinfoEncryptedResponseAlg',
    'signEncOAuth2ClientConfig.userinfoResponseFormat',
    // derived by resolveDefaultJourneys (./Sources/DefaultJourneys) of the
    // journey that the realm's password grant takes, the same for every client
    // of the realm that has the grant
    'passwordGrantJourneyNamed',
    'passwordGrantJourneySource',
    'passwordGrantJourneyId',
    'passwordGrantJourneyInnerId',
    'passwordGrantJourneyNotAssessed',
    'passwordGrantJourneyUnprotected',
    'passwordGrantJourneyDoubt',
    'passwordGrantJourneyPath',
  ]),
  'password-policy': new Set([
    'minPasswordLength',
    'validator',
    'validator.type',
    'validator.enabled',
    'validator.minPasswordLength',
    'type',
    'enabled',
  ]),
  // what the analysis derives of a journey: verdicts, flags, counts and a path of bounded, masked steps
  journeys: new Set([
    'verdict',
    'path',
    'identitySource',
    'createsAccount',
    'sessionBound',
    'denyReachesSuccess',
    'callers',
    'opaqueNodes',
    'enabled',
    'innerTreeOnly',
    'transactionalOnly',
    'noSession',
    'mustRun',
    // derived by analyzeLockoutUnlock and analyzeAccountChangeUngated of the same snapshot (./Journeys/UngatedAction)
    'lockoutUnlockReachable',
    'lockoutUnlockDoubt',
    'lockoutUnlockPath',
    'accountChangeUngated',
    'accountChangeDoubt',
    'accountChangePath',
    'accountChangeSessionBound',
    'passwordGate',
    'antiAutomationSignal',
    // derived by analyzeLockoutCoverage of the same snapshot (./Journeys/LockoutCoverage)
    'lockoutUnbounded',
    'lockoutUnboundedDoubt',
    'lockoutUnboundedPath',
    'lockoutRetryWithoutLock',
    'lockoutRetryWithoutLockDoubt',
    'lockoutRetryWithoutLockPath',
    'lockoutRetryWithoutLockReachesLock',
  ]),
  // what the source derives of each access rule: the pattern, the roles, the methods and the actions as lists of text, and whether the rule has a custom authorisation script (never the script)
  'idm-access': new Set([
    'pattern',
    'roles',
    'methods',
    'actions',
    'hasCustomAuthz',
  ]),
  // the metadata of a certificate of the environment; the platform never answers the certificate
  'env-certificates': new Set([
    'subject',
    'issuer',
    'expireTime',
    'validity',
    'active',
    'live',
  ]),
  // the use, the type and the size of a published key, never a key, a key id or a count
  'oauth2-jwks': new Set(['use', 'kty', 'bits', 'crv']),
  // the role of a hosted entity, the algorithms it names and the types of the keys of its certificates; never a certificate
  'saml-entities': new Set([
    'entityId',
    'role',
    'signingAlgorithms',
    'digestAlgorithms',
    'encryptionAlgorithms',
    'signingKeyTypes',
    'encryptionKeyTypes',
  ]),
  // the label of a mapping, its store and what the label says of the key; never an alias
  'secret-mappings': new Set([
    'label',
    'store',
    'purpose',
    'family',
    'keyTypes',
  ]),
  // the label of a mapping, its store and counts of its aliases; never an alias or the name of a secret
  'secret-mapping-targets': new Set([
    'label',
    'store',
    'aliasCount',
    'missingCount',
    'activeMissing',
  ]),
};

/**
 * The value of a member that an object has itself and holds as data. Any other
 * member reads as `undefined`: one that the object only inherits (from a
 * class, or from a polluted `Object.prototype`), and one that a getter holds
 * (the getter is never called). Anything that is not an object has no members.
 * The one way for the code that writes to read a member of an object that it
 * got from a caller or built with members that may be left out.
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns The value of the member, or `undefined`.
 */
export function securityOwnMember(value: unknown, member: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, member);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
    ? descriptor.value
    : undefined;
}

/**
 * The text that an object holds itself as data, read the way
 * {@link securityOwnMember} reads. Anything else is `undefined`: no text, an
 * empty one, and a value that throws when it is asked (a revoked proxy).
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns The text, or `undefined`.
 */
export function securityOwnText(
  value: unknown,
  member: string
): string | undefined {
  try {
    const text = securityOwnMember(value, member);
    return typeof text === 'string' && text !== '' ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The finite number that an object holds itself as data, read the way
 * {@link securityOwnMember} reads. Anything else is `undefined`: no such
 * member, one that is not a number, `NaN`, `Infinity`, and a value that
 * throws when it is asked (a revoked proxy).
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns The number, or `undefined`.
 */
export function securityOwnNumber(
  value: unknown,
  member: string
): number | undefined {
  try {
    const number = securityOwnMember(value, member);
    return typeof number === 'number' && Number.isFinite(number)
      ? number
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The boolean that an object holds itself as data, read the way
 * {@link securityOwnMember} reads. Anything else is `undefined`: no such
 * member, one that is not literally `true` or `false`, and a value that
 * throws when it is asked (a revoked proxy). Never coerced: a string `"true"`
 * or a number `1` reads as `undefined`, not as `true`.
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns The boolean, or `undefined`.
 */
export function securityOwnBoolean(
  value: unknown,
  member: string
): boolean | undefined {
  try {
    const flag = securityOwnMember(value, member);
    return typeof flag === 'boolean' ? flag : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The list of texts that an object holds itself as data. `undefined` when the
 * member is not a dense list of texts that can be read: a hole, a getter (never
 * called), an entry that is not a text and a value that throws when it is asked
 * (a revoked proxy) all make it unreadable, so that a list that cannot be read
 * is never taken for a shorter one.
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns A copy of the list, or `undefined`.
 */
export function securityOwnTexts(
  value: unknown,
  member: string
): string[] | undefined {
  try {
    const list = securityOwnMember(value, member);
    if (!Array.isArray(list)) return undefined;
    const texts: string[] = [];
    for (let index = 0; index < list.length; index++) {
      const entry = securityOwnMember(list, String(index));
      if (typeof entry !== 'string') return undefined;
      texts.push(entry);
    }
    return texts;
  } catch {
    return undefined;
  }
}

/**
 * Whether an object has a member itself. The test that stands where `'name' in
 * object` stood: it asks the object only, never its prototype chain, and it
 * narrows a union like `in` does.
 *
 * @internal
 * @param value - The object.
 * @param member - The name of the member.
 * @returns Whether the object has the member as its own.
 */
export function securityHasOwn<T extends object, K extends string>(
  value: T,
  member: K
): value is Extract<T, Record<K, unknown>> {
  return Object.hasOwn(value, member);
}

/** Reject path traversal outside owned data and prototype-mutating keys. */
export function securityPathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path.length)
    return 'a non-empty path is required';
  if (path === '.') return 'whole-object paths are not allowed';
  if (path.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment)))
    return `path contains a forbidden segment: ${path}`;
  return null;
}

/** Validate a property whose value may enter a finding or mitigation plan. */
export function safeSecurityPathProblem(
  source: SecuritySourceName,
  path: unknown
): string | null {
  const structural = securityPathProblem(path);
  if (structural) return structural;
  if (!SAFE_SECURITY_PATHS[source].has(path as string))
    return `path is not registered as safe for ${source}: ${path}`;
  return null;
}

/** Group prefixes a catalogue regular expression may use: plain, non-capturing and named. */
const GROUP_PREFIX = /^\?(?::|<[A-Za-z_$][\w$]*>)/;

/**
 * What the first thing a branch of an alternation can match, as one
 * character, or null when that cannot be said exactly (a class, a wildcard, an
 * escape such as `\d`, a group, an empty branch or an optional first atom).
 *
 * @param char - The character that starts the atom.
 * @returns The one character it matches, or null.
 */
function branchKey(char: string): string | null {
  return char === '$' ? '$' : /[\\^.{}\]]/.test(char) ? null : char;
}

/**
 * Validate a regular expression from a catalogue against a deliberately small,
 * conservative subset, because it is run on tenant data. A pattern that
 * backtracks without bound could otherwise hang a scan. Two limits work
 * together: this subset bounds the number of paths the engine can try, and
 * {@link securityRegexTest} bounds the length of the text, so that the work of
 * an accepted pattern is bounded too (at most quadratic in
 * {@link SECURITY_REGEX_INPUT_MAX_LENGTH}, which costs tens of milliseconds at most). The
 * subset is: at most
 * {@link SECURITY_REGEX_MAX_LENGTH} characters; it compiles; no backreference,
 * no lookaround and no modifier group; a repeated group holds no quantifier
 * and no alternation (so `(a+)+`, `(a|aa)+` and `(a*)*` are refused); at most
 * one unbounded quantifier (`*`, `+`, `{n,}`); and a combined budget for
 * everything else that can make the engine try several paths: every bounded
 * quantifier (`?`, `{n}`, `{n,m}`) multiplies the budget by its upper limit
 * plus one, and every alternation group whose branches could match the same
 * text multiplies it by its number of branches. A group is exempt only when
 * every branch starts with a different plain character (or the end anchor),
 * as in `(/|$)` or `(a|b)`, because then at most one branch can match at a
 * position. The budget is at most 256 (2 when an unbounded quantifier is
 * present, so one `?` or one two-branch group at most), and the alternation
 * factors alone are at most {@link SECURITY_REGEX_ALTERNATION_PRODUCT}, so
 * that `(a|a)(a|a)(a|a)(a|a)b` is refused. Character classes, anchors, escapes
 * and a top-level alternation are free.
 *
 * @param pattern - The regular expression text.
 * @returns The reason the pattern is refused, or null when it is accepted.
 */
export function securityRegexProblem(pattern: unknown): string | null {
  if (typeof pattern !== 'string') return 'a regular expression must be text';
  if (pattern.length > SECURITY_REGEX_MAX_LENGTH)
    return `a regular expression may have at most ${SECURITY_REGEX_MAX_LENGTH} characters`;
  try {
    new RegExp(pattern);
  } catch {
    return 'invalid regular expression';
  }
  interface Group {
    quantified: boolean;
    alternation: boolean;
    /** What each finished branch of the group starts with. */
    keys: (string | null)[];
    /** What the current branch starts with; undefined until its first atom. */
    key: string | null | undefined;
    /** The latest atom is the first of its branch. */
    fresh: boolean;
  }
  const stack: Group[] = [];
  let lastGroup: Group | null = null;
  let unbounded = 0;
  let product = 1;
  let alternations = 1;
  const startAtom = (key: string | null): void => {
    const top = stack[stack.length - 1];
    if (!top) return;
    top.fresh = top.key === undefined;
    if (top.fresh) top.key = key;
  };
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    const top = stack[stack.length - 1];
    if (char === '\\') {
      const next = pattern[index + 1];
      if ((next >= '1' && next <= '9') || next === 'k')
        return 'backreferences are not allowed in a regular expression';
      startAtom(/[A-Za-z0-9]/.test(next) ? null : next);
      index++;
      lastGroup = null;
    } else if (char === '[') {
      startAtom(null);
      index++;
      while (index < pattern.length && pattern[index] !== ']') {
        if (pattern[index] === '\\') index++;
        index++;
      }
      lastGroup = null;
    } else if (char === '(') {
      startAtom(null);
      if (pattern[index + 1] === '?') {
        const kind = pattern.slice(index + 2, index + 4);
        if (
          kind[0] === '=' ||
          kind[0] === '!' ||
          kind === '<=' ||
          kind === '<!'
        )
          return 'lookaround is not allowed in a regular expression';
        const prefix = GROUP_PREFIX.exec(pattern.slice(index + 1));
        if (!prefix)
          return 'only plain, (?:...) and named groups are allowed in a regular expression';
        index += prefix[0].length;
      }
      stack.push({
        quantified: false,
        alternation: false,
        keys: [],
        key: undefined,
        fresh: false,
      });
      lastGroup = null;
    } else if (char === ')') {
      const group = stack.pop();
      const parent = stack[stack.length - 1];
      if (group && parent) {
        parent.quantified ||= group.quantified;
        parent.alternation ||= group.alternation;
      }
      if (group?.alternation) {
        const keys = [...group.keys, group.key ?? null];
        const exclusive =
          keys.every((key) => key !== null) &&
          new Set(keys).size === keys.length;
        if (!exclusive) {
          product *= keys.length;
          alternations *= keys.length;
        }
      }
      lastGroup = group ?? null;
    } else if (char === '|') {
      if (top) {
        top.alternation = true;
        top.keys.push(top.key ?? null);
        top.key = undefined;
        top.fresh = false;
      }
      lastGroup = null;
    } else {
      let width = 0;
      let isUnbounded = false;
      let maximum = 0;
      if (char === '*' || char === '+') {
        width = 1;
        isUnbounded = true;
      } else if (char === '?') {
        width = 1;
        maximum = 1;
      } else if (char === '{') {
        const found = /^\{(\d+)(?:(,)(\d*))?\}/.exec(pattern.slice(index));
        if (found) {
          width = found[0].length;
          isUnbounded = found[2] === ',' && found[3] === '';
          maximum = Number(found[3] || found[1]);
        }
      }
      if (!width) {
        startAtom(branchKey(char));
        lastGroup = null;
        continue;
      }
      if (lastGroup && (lastGroup.quantified || lastGroup.alternation))
        return 'a repeated group in a regular expression may not contain a quantifier or an alternation';
      if (top) {
        top.quantified = true;
        // An optional or repeated first atom can be followed by the next one.
        if (top.fresh) top.key = null;
      }
      if (isUnbounded) unbounded++;
      else product *= maximum + 1;
      index += width - 1;
      if (pattern[index + 1] === '?') index++;
      lastGroup = null;
    }
  }
  if (unbounded > 1)
    return 'a regular expression may have at most one unbounded quantifier (*, + or {n,})';
  if (alternations > SECURITY_REGEX_ALTERNATION_PRODUCT)
    return 'a regular expression has too many alternations that can match the same text';
  if (
    product >
    (unbounded
      ? SECURITY_REGEX_BOUNDED_PRODUCT_WITH_UNBOUNDED
      : SECURITY_REGEX_BOUNDED_PRODUCT)
  )
    return 'a regular expression has too many bounded quantifiers';
  return null;
}

const compiledExpressions = new Map<string, RegExp>();

/**
 * Compile a catalogue regular expression that passed {@link securityRegexProblem}.
 *
 * @param pattern - The regular expression text.
 * @returns The compiled expression.
 * @throws Error if the pattern is outside the accepted subset.
 */
export function compileSecurityRegex(pattern: unknown): RegExp {
  const key = String(pattern);
  const cached = compiledExpressions.get(key);
  if (cached) return cached;
  const problem = securityRegexProblem(pattern);
  if (problem) throw new Error(`${problem}: ${key.slice(0, 40)}`);
  if (compiledExpressions.size > 256) compiledExpressions.clear();
  const expression = new RegExp(key);
  compiledExpressions.set(key, expression);
  return expression;
}

/**
 * Test a value against a catalogue regular expression. The value is converted
 * to text and cut to {@link SECURITY_REGEX_INPUT_MAX_LENGTH} characters first:
 * a longer value is matched on its first characters only, and what follows is
 * not looked at. A pattern that looks at the start of a value (`^openid`) is
 * not affected as long as what it looks at stands inside the window: the
 * redirect check `^\s*http://` needs the `http://` inside it, so 250 or more
 * leading blanks hide it (249 do not). A pattern that looks for a character
 * anywhere in the value (the `*` of the redirect check) does not see one after
 * the cut; an end anchor (`$`) matches at the end of the cut text, so a pattern
 * that ends with `$` can match a longer value whose first characters end the
 * way the pattern says (no bundled pattern can: `^openid(\||$)` needs the
 * text to be `openid` and nothing more, or `openid|` and more). This is the
 * only place where a catalogue pattern runs on tenant data.
 *
 * @param expression - A compiled expression from {@link compileSecurityRegex}.
 * @param value - The tenant value to test.
 * @returns True when the (cut) text matches.
 */
export function securityRegexTest(expression: RegExp, value: unknown): boolean {
  return expression.test(
    String(value).slice(0, SECURITY_REGEX_INPUT_MAX_LENGTH)
  );
}

/**
 * Mask the user info (`user:password@`) of every URL anywhere in a text, with
 * any scheme in any case and also in a URL without a scheme (`//user:secret@host`).
 * The user info ends at the last `@` before the first `/`, `?`, `#` or
 * whitespace after the two slashes, so a password that holds `@` or `:` is
 * masked whole. One linear pass: the pattern has no nested repetition.
 *
 * Two forms are not masked, on purpose or by the same rule: user info that
 * itself holds a blank (`http://u:pa ss@h`), because whitespace ends an address
 * (a sentence with a bare `//` and a mail address after it must stay as it is),
 * and the backslash form (`http:\\u:secret@h`), which has no `//`. AM validates
 * a redirect URI as a URI, which refuses both. Masking across blanks and the
 * backslash form are a follow-up.
 */
function maskUserInfo(text: string): string {
  return text.replace(/(\/\/)[^/?#\s]*@/g, '$1***@');
}

/**
 * Mask what looks like a bearer credential anywhere in a text: the token after
 * the word `Bearer` or `Basic`, and any token that starts like a JSON web
 * token (`eyJ`, the base64 of `{"`). A name or an id that a person typed can
 * hold a pasted credential, and a report goes to places the tenant does not.
 * The word after `Bearer` or `Basic` counts as a token only when it is shaped
 * like one: at least 8 characters of `[A-Za-z0-9._~+/=-]` that include a digit,
 * a `=`, a `.`, a `+` or a `/`. A name such as `Basic Login` or `Basic Web App`
 * is a name, not a credential, and stays as it is; so does a credential made
 * only of letters and hyphens, which is the price of that. One linear pass for
 * each pattern.
 */
function maskCredentials(text: string): string {
  return text
    .replace(
      REPORT_AUTHORIZATION_VALUE,
      (whole, word: string, blank: string, chunk: string) => {
        const run = /^[A-Za-z0-9._~+/=-]*/.exec(chunk)[0];
        return run.length >= 8 && /[0-9=.+/]/.test(run)
          ? `${word}${blank}***`
          : whole;
      }
    )
    .replace(REPORT_WEB_TOKEN, '***');
}

/** The quote at the start of a quoted value, also as a text in a string writes it. */
const OPENING_QUOTE = /^(\\?["'])/;

/** Whether a value that a secret name stands before holds nothing: it is empty, masked already or filled in later. */
function holdsNothing(value: string): boolean {
  return (
    value === '' ||
    value === '***' ||
    value === '<redacted>' ||
    WHOLE_REFERENCE.test(value)
  );
}

/** A quoted value without its quotes. */
function unquoted(value: string, quote: string): string {
  return value.slice(
    quote.length,
    value.endsWith(quote) ? -quote.length : undefined
  );
}

/**
 * Mask what a name says is a secret: the value of `name=value` and of a quoted
 * member `"name":"value"`, when the name is one of a secret. A value that is
 * empty, or that is filled in later as a whole (`&{esv.name}`, `${NAME}`),
 * stays; a reference with a default is not filled in later.
 */
function maskNamedSecrets(text: string): string {
  return text
    .replace(REPORT_NAMED_SECRET, (whole, name: string, value: string) => {
      const quote = OPENING_QUOTE.exec(value)?.[1];
      if (quote) {
        return holdsNothing(unquoted(value, quote))
          ? whole
          : `${name}${quote}***${quote}`;
      }
      // the closing braces of a text that stands around the pair are no part of a value that opens none
      let end = value.length;
      while (!value.includes('{') && value[end - 1] === '}') end -= 1;
      return holdsNothing(value.slice(0, end))
        ? whole
        : `${name}***${value.slice(end)}`;
    })
    .replace(REPORT_QUOTED_SECRET, (whole, name: string, value: string) => {
      const quote = OPENING_QUOTE.exec(value)[1];
      return holdsNothing(unquoted(value, quote))
        ? whole
        : `${name}${quote}***${quote}`;
    });
}

/**
 * Mask the user info of every URL, every bearer credential, every private key
 * and every value that a name says is a secret in a text.
 */
function maskSecrets(text: string): string {
  return maskNamedSecrets(
    redactPrivateKeys(maskCredentials(maskUserInfo(text)), undefined, '***')
  );
}

/**
 * Cut a text to {@link SECURITY_VALUE_MAX_LENGTH} characters and mask the user
 * info of every URL in it, every bearer credential (`Bearer <token>`, a
 * token that starts like a JSON web token), every PEM private key and the value
 * of `name=value` or `"name":"value"` for a name of a secret. A cut can end inside the user info of a URL, where
 * the closing `@` is already gone, so the unfinished address at the end of a
 * cut text is hidden too. Every text of tenant data that enters a report (the
 * subject id and the title of a finding as well) goes through this function.
 * A cut can also end inside a token, which is then too short to look like one:
 * whatever follows `Bearer` or `Basic` at the very end of a cut text is masked.
 * The cut is exact on the input; masking can add a few characters per address
 * (`//@` becomes `//***@`), so the result holds about
 * {@link SECURITY_VALUE_MAX_LENGTH} characters, not exactly that many.
 *
 * @param text - The text read from a source.
 * @returns The text, cut and masked.
 */
export function boundedSecurityText(text: string): string {
  if (text.length <= SECURITY_VALUE_MAX_LENGTH) return maskSecrets(text);
  return maskSecrets(text.slice(0, SECURITY_VALUE_MAX_LENGTH))
    .replace(/(\/\/)[^/?#\s]*$/, '$1***')
    .replace(REPORT_CUT_AUTHORIZATION_VALUE, '$1$2***');
}

/**
 * Keep finding evidence to scalar values and arrays of scalar values. Text is
 * cut to {@link SECURITY_VALUE_MAX_LENGTH} characters and the user info of
 * every URL in it is masked, wherever the URL is in the text; a list nests at
 * most {@link SECURITY_EVIDENCE_MAX_DEPTH} levels and holds at most 1000 items,
 * the rest is omitted.
 *
 * @param value - The value read from a source.
 * @param depth - The nesting level; callers leave it out.
 * @returns A value that is safe to place in a finding or a plan.
 */
export function safeSecurityEvidenceValue(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) {
    if (depth >= SECURITY_EVIDENCE_MAX_DEPTH) return '[object omitted]';
    return value
      .slice(0, SECURITY_EVIDENCE_MAX_ITEMS)
      .map((item) => safeSecurityEvidenceValue(item, depth + 1));
  }
  if (typeof value === 'string') return boundedSecurityText(value);
  if (
    value === null ||
    value === undefined ||
    ['number', 'boolean'].includes(typeof value)
  )
    return value;
  return '[object omitted]';
}

/**
 * Bound a value that a mitigation plan would write, with the same limits as
 * evidence: text (and the key of an object) is cut to
 * {@link SECURITY_VALUE_MAX_LENGTH} characters and the user info of every URL
 * in it is masked; a list or an object nests at most
 * {@link SECURITY_EVIDENCE_MAX_DEPTH} levels and holds at most 1000 items, the
 * rest is omitted. Unlike evidence, a plain object is kept, because a plan may
 * add a whole element.
 *
 * @param value - The value a step would write.
 * @param depth - The nesting level; callers leave it out.
 * @returns A value that is safe to place in a plan.
 */
export function safeSecurityPlanValue(value: unknown, depth = 0): unknown {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (depth >= SECURITY_EVIDENCE_MAX_DEPTH) return '[object omitted]';
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, SECURITY_EVIDENCE_MAX_ITEMS)
        .map(([key, item]) => [
          boundedSecurityText(key),
          safeSecurityPlanValue(item, depth + 1),
        ])
    );
  }
  if (Array.isArray(value)) {
    if (depth >= SECURITY_EVIDENCE_MAX_DEPTH) return '[object omitted]';
    return value
      .slice(0, SECURITY_EVIDENCE_MAX_ITEMS)
      .map((item) => safeSecurityPlanValue(item, depth + 1));
  }
  return safeSecurityEvidenceValue(value, depth);
}
