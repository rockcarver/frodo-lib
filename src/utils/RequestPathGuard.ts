/**
 * The rules of the request path guard: what a request path may not do before the library sends the request.
 *
 * A function of the api layer builds the URL of a request from a template and values that a caller gave (an id, a name, a
 * type). A request layer resolves `..` and cuts a query and a fragment off, and a server may read more than one name in a
 * value that holds a slash, decode an escape, cut the path parameters off a segment and trim a blank, so a value that the
 * caller meant as one name can address another object than the one it names: `../managed/svcacct/x` as the id of a
 * reconciliation run is the managed system object `x`. The guard reads the URL that is about to be sent, in one place for every
 * request of the library, and says whether the path of it leaves what the library meant. It reads the path, and two things of
 * the whole URL (a `#` wherever it is, and a blank or a control character at either end): the authority, the query and the body
 * are not read, and a redirect that a server answers is not a request that the library built. A URL that is not text (an
 * object, an array, a URL object) is read as the adapter reads it, as the text that it writes.
 *
 * What it refuses on every path (the rules are the forms that no name can have and no caller builds on purpose):
 * - a segment that is `.` or `..` after the percent escapes of the ASCII range are decoded (at most three rounds, so that
 *   `%252e%252e` is read as the server that decodes twice reads it), the part after the first `;` is cut off (a server cuts
 *   the path parameters off a segment: `..;x`), and the blanks and control characters at both ends are trimmed (`.. `),
 * - a backslash, raw or as `%5c` (the URL parser of the request layer reads a backslash as a slash),
 * - a slash that was written as `%2f` (a server that decodes the path before it routes sees a boundary), except in the
 *   positions that a row of the table allows (below),
 * - a control character, raw or as `%00` to `%1f` and `%7f`, and a tab, a line feed or a carriage return in the path (the URL
 *   parser deletes them, so `.<TAB>.` is `..`),
 * - a fragment (`#`: the library builds none, and the parser cuts everything after it off),
 * - a URL that starts or ends with a blank or a control character (the parser strips them, so `.../a ` is `.../a`).
 *
 * What it leaves alone, on purpose: a trailing slash and an empty segment (a host that ends with a slash gives `am//json`, and
 * a path that ends with a slash is the path of 498 recorded requests), a `?` in a value (it starts the query and is not seen as
 * a part of the path), a `;` after a name, the letters that a server may fold (U+FF0E, U+2024, overlong UTF-8), a segment that
 * only looks like a path in a route that no row names (a sideways `/` in an id of a route without a row). A row of the table
 * says more for the routes that it names. The record of the library that names the guard lists what stays open.
 *
 * Plain functions, no import: they work on strings.
 */

/** The identity of a rule, and the `rule` of the error that refuses a request. Never renamed or reused. */
export type RequestPathRule =
  | 'url-edge-blank'
  | 'control-character'
  | 'fragment'
  | 'backslash'
  | 'dot-segment'
  | 'encoded-slash'
  | 'route-empty-name'
  | 'route-depth';

/** The verdict on a URL that is refused: the rule, and the id of the row of the table when a row refused it. */
export type RequestPathVerdict = { rule: RequestPathRule; row?: string };

/**
 * What a rule says, in the words of a message: a fixed text that never holds the URL, a value or the name of a slot, because
 * the value is text that the caller or a tenant gave (it can hold characters that change what a terminal shows) and the caller
 * knows it. The text of a rule of a row is the `why` of the row.
 */
export const REQUEST_PATH_RULE_TEXT: Record<
  Exclude<RequestPathRule, 'route-empty-name' | 'route-depth'>,
  string
> = {
  'url-edge-blank':
    'the URL starts or ends with a blank or a control character',
  'control-character':
    'its path holds a control character (also written as %00 or %0a)',
  fragment: 'the URL holds a fragment ("#")',
  backslash: 'its path holds a backslash (also written as %5c)',
  'dot-segment':
    'a segment of its path is "." or ".." (also written as %2e, ..;x, or with blanks around it)',
  'encoded-slash':
    'a segment of its path holds a slash that is written as %2f inside the segment',
};

/**
 * A route that says more than the rules for every path do. A row names the segments that start the route and what may
 * follow them. It is data: a new route is one more row, and the test of the table builds its boundary cases from the row.
 */
export type RequestPathRow = {
  /** a name of the row, in the verdict and in the test */
  id: string;
  /**
   * Where `match` starts. `idm`: after the first segment `openidm` of the path, and after any remote proxy prefix
   * (`external/idm/<proxy>`, repeated) and any empty segment (a host that ends with a slash gives `openidm//config`). `any`:
   * at any position of the path, the first one that matches.
   */
  at: 'idm' | 'any';
  /** the segments of the route, each compared as it is after the escapes are decoded and the part after a `;` is cut off, case matters; `*` is any one segment */
  match: string[];
  /**
   * What may follow `match`: at most `max` names (one empty name at the very end, the trailing slash, is not counted unless
   * `noEmpty` is set), and with `noEmpty` no empty name at all.
   */
  tail?: { max: number; noEmpty?: boolean };
  /** the positions of the tail, counted from 0, whose segment may hold a slash that is written as `%2f` */
  encodedSlash?: { from: number; to: number };
  /** what the row refuses, in the words of a message (the text of the rules `route-empty-name` and `route-depth`); no value */
  why: string;
};

/**
 * The routes with a row. A row is one fact about a route, with the evidence that makes it safe: a rule that refuses a path
 * that a platform accepts is worse than the gap it closes.
 *
 * `idm-config`: the id of a configuration entity is one name, or two names joined by one slash. RECORDED: 4,640 requests of
 * the library and of the command line to `openidm/config` (a walk over 4,085 recordings that hold 61,091 requests), depth 0 (the
 * list), 1 and 2 (232, 1,290 and 3,118), never 3, and one artifact with an empty name (`config//OrgPrivileges`, an older command line, answered 400 by the tenant). SEEN LIVE: 62 and 94 ids of a
 * development tenant, one or two names, none with three. DOCUMENTED: `/openidm/config/{pid}` and
 * `/openidm/config/{factoryPid}/{instance}`.
 *
 * `idm-recon`: the id of a reconciliation run is one name. DOCUMENTED strength: `/openidm/recon/{id}`, one run seen live
 * (`<uuid>-<number>`), no recording. The row is a maximum depth, which cannot refuse a path that has less.
 *
 * `idm-system`: a system object is `system/<system>/<type>/<id>`. DOCUMENTED strength and 34 recorded requests (depth 0 to 3,
 * never 4), five queries seen live; no source says that nothing is deeper. The row is a maximum depth, which cannot refuse a
 * path that has less.
 *
 * `env-feature`: the id of a feature of the environment is one name. DOCUMENTED: `POST /environment/feature/{id}?_action=install`
 * (the page of the remote MCP server names `remote-mcp`). SEEN LIVE: the 49 ids of a Cloud development tenant, every one a
 * single name made of letters, digits and hyphens, none with a slash; the list `GET /environment/feature` is the route
 * itself (depth 0). No recording of the library holds the route. The route has no trailing or empty name. The row is a
 * maximum depth and refuses an empty name; it cannot refuse a path that has less. The ids of the IDM features
 * (`/openidm/feature/{id}`, up to four names, for example `audit/activity/watchedFields/wildcard`) are a different route
 * and have no row: a path below them is not an escape of the route.
 *
 * `cimd-profile-id`: the id of a CIMD profile is a URL, sent as one encoded segment (`encodeCIMDProfileId`).
 *
 * `service-next-descendent`: the type and the id of the next descendent of a service are encoded into one segment each
 * (`deleteServiceNextDescendent`), and the id of a global service may hold one slash (`federation/common`).
 */
export const REQUEST_PATH_ROWS: readonly RequestPathRow[] = [
  {
    id: 'idm-config',
    at: 'idm',
    match: ['config'],
    tail: { max: 2, noEmpty: true },
    why: 'the path of an IDM configuration entity has more than two names or an empty name',
  },
  {
    id: 'idm-recon',
    at: 'idm',
    match: ['recon'],
    tail: { max: 1 },
    why: 'the path of an IDM reconciliation run has more than one name',
  },
  {
    id: 'idm-system',
    at: 'idm',
    match: ['system'],
    tail: { max: 3 },
    why: 'the path of an IDM system object has more than three names',
  },
  {
    id: 'env-feature',
    at: 'any',
    match: ['environment', 'feature'],
    tail: { max: 1, noEmpty: true },
    why: 'the path of a feature of the environment has more than one name or an empty name',
  },
  {
    id: 'cimd-profile-id',
    at: 'any',
    match: ['realm-config', 'agents', 'CIMDProfile'],
    encodedSlash: { from: 0, to: 0 },
    why: 'the id of a CIMD profile is one segment',
  },
  {
    id: 'service-next-descendent',
    at: 'any',
    match: ['services', '*'],
    encodedSlash: { from: 0, to: 2 },
    why: 'the type and the id of a next descendent of a service are one segment each',
  },
];

/** How many times an escape inside an escape is decoded: `%252e` is `%2e` is `.`. */
const MAX_DECODE_ROUNDS = 3;

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const ASCII_ESCAPE = /%([0-7][0-9A-Fa-f])/g;
const TAB_OR_NEWLINE = /[\t\n\r]/;
const BLANK = /^[\p{Z}\p{Cc}]$/u;

/** Whether a text holds a character of the C0 block or DEL. By index, so that no pattern holds a control character. */
function holdsControl(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Cut a URL into its path as a URL parser of a special scheme (`http`, `https`) does: after `scheme:` a run of slashes and
 * backslashes, then the authority up to the first of `/`, `\`, `?` and `#`, then the path up to the first of `?` and `#`.
 * @param {string} text the URL
 * @returns {{ path: string } | undefined} the path (it may be empty), or undefined for a scheme that is not examined
 */
function pathOf(text: string): { path: string } | undefined {
  const scheme = SCHEME.exec(text);
  let end: number;
  let index = 0;
  if (scheme) {
    const name = scheme[0].slice(0, -1).toLowerCase();
    if (name !== 'http' && name !== 'https') return undefined;
    index = scheme[0].length;
    while (text[index] === '/' || text[index] === '\\') index++;
    while (index < text.length && !'/\\?#'.includes(text[index])) index++;
  }
  const start = index;
  for (end = start; end < text.length; end++) {
    if (text[end] === '?' || text[end] === '#') break;
  }
  return { path: text.slice(start, end) };
}

/**
 * The value of a segment after its escapes are decoded, one round at a time. Only the ASCII range is decoded (`%2e`, `%2f`,
 * `%5c`, `%00`): a multibyte sequence is a letter of a name, and an overlong one is left alone.
 * @param {string} segment the segment of a path
 * @returns {string[]} the segment as it is, then after each round that changed it, at most MAX_DECODE_ROUNDS rounds
 */
function decodedStates(segment: string): string[] {
  const states = [segment];
  let current = segment;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round++) {
    if (!current.includes('%')) break;
    const next = current.replace(ASCII_ESCAPE, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (next === current) break;
    states.push(next);
    current = next;
  }
  return states;
}

/**
 * The part of a segment that names something: what is before the first `;` (a server cuts the path parameters off), without
 * the blanks and control characters at both ends. Done by index, not by a pattern, so that a text of a million blanks costs
 * one pass.
 * @param {string} part a segment, or what is between two decoded slashes
 * @returns {string} the name
 */
function nameOf(part: string): string {
  const cut = part.indexOf(';');
  const text = cut < 0 ? part : part.slice(0, cut);
  let from = 0;
  let to = text.length;
  while (from < to && BLANK.test(text[from])) from++;
  while (to > from && BLANK.test(text[to - 1])) to--;
  return text.slice(from, to);
}

/** Whether a decoded segment is, in any part between decoded slashes, `.` or `..`. */
function holdsDotSegment(text: string): boolean {
  const parts = text.includes('/') ? text.split('/') : [text];
  return parts.some((part) => {
    const name = nameOf(part);
    return name === '.' || name === '..';
  });
}

/** The segments that start the route of a row, in a list of names of a path: the index of the first name after them, or -1. */
function tailStart(row: RequestPathRow, names: string[]): number {
  const fits = (from: number) =>
    row.match.every(
      (segment, offset) =>
        names[from + offset] !== undefined &&
        (segment === '*'
          ? names[from + offset] !== ''
          : names[from + offset] === segment)
    );
  if (row.at === 'any') {
    for (let from = 0; from + row.match.length <= names.length; from++) {
      if (fits(from)) return from + row.match.length;
    }
    return -1;
  }
  // after the first `openidm`, any empty segment and any remote proxy prefix
  let index = names.indexOf('openidm');
  if (index < 0) return -1;
  index++;
  for (;;) {
    while (names[index] === '') index++;
    if (
      names[index] === 'external' &&
      names[index + 1] === 'idm' &&
      names[index + 2]
    ) {
      index += 3;
      continue;
    }
    break;
  }
  return fits(index) ? index + row.match.length : -1;
}

/**
 * Say whether the path of a URL leaves what the library meant, before the request is sent.
 * @param {unknown} url the URL of the request as it will be sent: `baseURL`, `url` and `params` joined, as the request layer joins them. A value that is not text is read as the adapter reads it, as `String(value)` (`new URL(value)` writes an object, an array or a URL object as text): an object that writes a dot segment is refused as a text is
 * @returns {RequestPathVerdict | null} the verdict that refuses it, or null if the request may go out. `undefined` and `null` (no URL: the adapter fails by itself) and a URL of a scheme other than `http` and `https` are not examined
 */
export function checkRequestPath(url: unknown): RequestPathVerdict | null {
  if (url === undefined || url === null) return null;
  return checkText(typeof url === 'string' ? url : String(url));
}

/**
 * The rules, for the text of a URL.
 * @param {string} url the URL as text
 * @returns {RequestPathVerdict | null} the verdict that refuses it, or null
 */
function checkText(url: string): RequestPathVerdict | null {
  // a URL parser deletes a tab, a line feed and a carriage return wherever they are, and strips the controls and blanks at both ends
  const clean = TAB_OR_NEWLINE.test(url) ? url.replace(/[\t\n\r]/g, '') : url;
  const found = pathOf(clean);
  if (!found) return null;
  if (
    url.length > 0 &&
    (url.charCodeAt(0) <= 0x20 || url.charCodeAt(url.length - 1) <= 0x20)
  ) {
    return { rule: 'url-edge-blank' };
  }
  if (clean !== url) {
    // what was deleted must not have been in the path, or in the scheme
    const raw = pathOf(url);
    if (!raw || TAB_OR_NEWLINE.test(raw.path)) {
      return { rule: 'control-character' };
    }
  }
  if (clean.includes('#')) return { rule: 'fragment' };

  const segments = found.path.split('/');
  const states = segments.map(decodedStates);
  const slashAt: boolean[] = [];
  for (let index = 0; index < segments.length; index++) {
    const own = states[index];
    slashAt[index] = false;
    for (let round = 0; round < own.length; round++) {
      const text = own[round];
      if (text.includes('\\')) return { rule: 'backslash' };
      if (holdsControl(text)) return { rule: 'control-character' };
      if (round > 0 && text.includes('/')) slashAt[index] = true;
      if (holdsDotSegment(text)) return { rule: 'dot-segment' };
    }
  }

  // the names of the path as the rows read them: decoded, without the part after a `;`
  const names = states.map((own) => {
    const last = own[own.length - 1];
    const cut = last.indexOf(';');
    return cut < 0 ? last : last.slice(0, cut);
  });

  const allowedSlash = new Set<number>();
  for (const row of REQUEST_PATH_ROWS) {
    const start = tailStart(row, names);
    if (start < 0) continue;
    if (row.encodedSlash) {
      for (
        let index = start + row.encodedSlash.from;
        index <= start + row.encodedSlash.to;
        index++
      ) {
        allowedSlash.add(index);
      }
    }
    if (row.tail) {
      const tail = names.slice(start);
      if (row.tail.noEmpty && tail.includes('')) {
        return { rule: 'route-empty-name', row: row.id };
      }
      const counted =
        tail.length > 0 && tail[tail.length - 1] === ''
          ? tail.length - 1
          : tail.length;
      if (counted > row.tail.max) return { rule: 'route-depth', row: row.id };
    }
  }
  for (let index = 0; index < slashAt.length; index++) {
    if (slashAt[index] && !allowedSlash.has(index)) {
      return { rule: 'encoded-slash' };
    }
  }
  return null;
}
