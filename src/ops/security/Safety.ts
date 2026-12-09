import type { SecuritySourceName } from './SecurityTypes';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

/** Longest regular expression a catalogue check may carry. */
export const SECURITY_REGEX_MAX_LENGTH = 200;
/** Longest piece of tenant data a regular expression is run against; longer text is cut. */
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
    'trees.authenticationTreeCookieHttpOnly',
    'security.keyAlias',
  ]),
  'session-service': new Set(['maxIdleTime', 'maxSessionTime']),
  'oauth2-provider': new Set(['advancedOAuth2Config.codeVerifierEnforced']),
  'oauth2-clients': new Set([
    'advancedOAuth2ClientConfig.grantTypes',
    'coreOAuth2ClientConfig.redirectionUris',
    'coreOAuth2ClientConfig.scopes',
    'signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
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
};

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
 * conservative subset, because it is run on tenant data. A catastrophic
 * backtracking pattern could otherwise hang a scan. The subset is: at most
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
 * to text and cut to {@link SECURITY_VALUE_MAX_LENGTH} characters first.
 *
 * @param expression - A compiled expression from {@link compileSecurityRegex}.
 * @param value - The tenant value to test.
 * @returns True when the (cut) text matches.
 */
export function securityRegexTest(expression: RegExp, value: unknown): boolean {
  return expression.test(String(value).slice(0, SECURITY_VALUE_MAX_LENGTH));
}

/** Mask the user info (`user:password@`) of every URL in a text. */
function maskUserInfo(text: string): string {
  return text.replace(
    /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/?#@]*@/,
    (_, prefix: string) => `${prefix}***@`
  );
}

/**
 * Keep finding evidence to scalar values and arrays of scalar values. Text is
 * cut to {@link SECURITY_VALUE_MAX_LENGTH} characters and the user info of a
 * URL is masked; a list nests at most {@link SECURITY_EVIDENCE_MAX_DEPTH}
 * levels and holds at most 1000 items, the rest is omitted.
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
  if (typeof value === 'string')
    return maskUserInfo(value.slice(0, SECURITY_VALUE_MAX_LENGTH));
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
 * evidence: text is cut to {@link SECURITY_VALUE_MAX_LENGTH} characters and
 * the user info of a URL is masked; a list or an object nests at most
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
          key.slice(0, SECURITY_VALUE_MAX_LENGTH),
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
