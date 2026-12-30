/**
 * Whether a value is one segment of the path of a request: the test for an id that a push reads from the content of a file and
 * puts into a URL, where a library does not build the path from a name that it controls. A request layer, and the server behind
 * it, read more than one segment in a value that holds a slash or a backslash, a query in one that holds `?`, a fragment in one
 * that holds `#`, and an escape in one that holds `%` (`a%2fb` is read as `a/b` by a server that decodes the path), so none of
 * them is an id of an object: the value is a name, and a name is one segment.
 *
 * It is not the test for the name of a file (`isOneSafeSegment` in `FileSetPathUtils`): that one refuses `C:` anywhere,
 * because the library removes it from the path of a file after it is checked, and an id such as `ABC:x` is a good id, and it lets
 * `?`, `#`, `%` and a lone surrogate through, which a file name may hold and a request path must not (`encodeURIComponent`
 * throws for a lone surrogate).
 *
 * A value is one segment of a request path when it is text that
 * - is not empty, and is not `.` or `..` (a request layer resolves them, so the request goes to another object), and does not
 *   start with `;`, `.;` or `..;`, with or without blanks (below) before the `;` (`.. ;x`): a server may cut the path
 *   parameters off a segment before it resolves the dots, and a server that trims the blanks as well is left with no name, or
 *   a dot. The part before the first `;` is a name itself, so dots and blanks are no name,
 * - holds no `/`, no `\`, no `?`, no `#` and no `%`,
 * - holds no control character (the C0 and C1 blocks and DEL), and no lone surrogate (it is well formed text),
 * - does not start or end with a blank: a space or another separator of the Unicode categories Zs, Zl and Zp (the no-break
 *   space, the spaces of U+2000 to U+200A, U+3000 and the others). The URL parser of the request layer removes the spaces at the
 *   end of a whole URL, so the request for `fr ` is the request for `fr`, and the request for `.. ` is the request for `..`;
 *   the other blanks are refused for the same reason, because a server or a proxy may cut them too. A blank inside a name is
 *   part of the name (`My Schedule`).
 *
 * Every other character is part of a name, a colon, a dot inside the name (`..foo`, `a..b`) and a `;` after a name (`a;b`)
 * included. A format character (a zero-width space, a bidirectional control, the byte order mark) is part of a name too: the
 * request carries it percent-encoded, so it cannot retarget a request. A caller that refuses it for another reason, because
 * it shows the id and the character changes what is shown, has another rule, and this one does not replace it.
 * @param {string} value the id, or the part of the id that is to be one segment
 * @returns {boolean} true if the value is one segment of the path of a request
 */
export function isRequestSegment(value: string): boolean {
  return (
    typeof value === 'string' &&
    value !== '' &&
    value !== '.' &&
    value !== '..' &&
    !/^\.{0,2}\p{Z}*;/u.test(value) &&
    !/[/\\?#%\p{Cc}]/u.test(value) &&
    !/^\p{Z}|\p{Z}$/u.test(value) &&
    value.isWellFormed()
  );
}

/**
 * Whether a value is a plain id: the id of an object that the library puts into the path of a request, where the id is taken from
 * a list that the tenant gave or typed by a caller, and nothing about the object says that a `;` is part of it. It is one segment
 * of a request path (`isRequestSegment`) that holds no `;` anywhere: a server may cut the path parameters off a segment at a `;`
 * and then read the part before it as the id (`a;b` as `a`), and a `;` is no character of an id that a tenant lists. A `?` (the
 * query starts there, so `a?b` addresses `a`), a blank at the start or at the end, a slash, a backslash, `#`, `%` and a control
 * character are refused as `isRequestSegment` refuses them, and so is a value that is not text: it is never turned into text.
 *
 * It is the rule of the functions that delete by an id that a list gave, of the internal role functions and of the service
 * functions, and of the pull and the push of the telemetry exporters. It is not the rule of an id that the other pushes read from
 * a file (`isRequestSegment` and `assertOneName`, which take a `;` after a name, as the tests of those pushes say), and the length
 * of an id is not part of it: the request layer and the server limit it.
 * @param {unknown} value the id, as it was listed or given
 * @returns {boolean} true if the value is text that is one segment of a request path and holds no `;`
 */
export function isPlainId(value: unknown): value is string {
  return (
    typeof value === 'string' && isRequestSegment(value) && !value.includes(';')
  );
}

/**
 * Write an id as the one name of the path of a request that it is: every `%` as `%25`, as a server would read `a%41` as `aA`,
 * another object, and every `/` as `%2F`, as `a/b` would be a path below the object `a`. The request path guard refuses a `%2F`
 * on a route that does not take one, so nothing is sent for such an id there. Every other character stays as it is, so the
 * request for an id without a `%` and a `/` is the one that was always sent. A request that changes or deletes an object uses
 * `encodeTargetName`, which refuses more.
 * @param {string} value the id; a value that is not text is returned as it is
 * @returns {string} the id as the path of the request holds it
 */
export function encodePathName(value: string): string {
  return typeof value === 'string'
    ? value.replace(/%/g, '%25').replace(/\//g, '%2F')
    : value;
}

/**
 * Whether the path of a request can name the object that an id names, so that a request that changes or deletes it cannot reach
 * another one. No writing makes a `?` safe, which starts the query (`a?b` addresses `a`), a `;`, at which a server may cut the
 * path parameters off, or a lone surrogate, which is sent as another character. A `#` and what else leaves the route are refused
 * by the request path guard, and so are `..;x` and `.;x`, which are left to it and its error.
 * @param {unknown} value the id
 * @returns {boolean} false if the value is text that holds one of these
 */
export function isAddressableTarget(value: unknown): boolean {
  return (
    typeof value !== 'string' ||
    /^\.{1,2};/.test(value) ||
    (!/[?;]/.test(value) && value.isWellFormed())
  );
}

/**
 * Refuse an id that the path of a request cannot name (see `isAddressableTarget`), before anything is sent.
 * @param {unknown} value the id
 * @throws {Error} if the id cannot be addressed; the message never holds it
 */
export function assertAddressableTarget(value: unknown): void {
  if (!isAddressableTarget(value)) {
    throw new Error(
      'The id is not one that a request can address (it holds `?` or `;`, or is not well formed text).'
    );
  }
}

/**
 * Write the id of the object that a request changes or deletes: it is refused if the path cannot name it (see
 * `isAddressableTarget`), and written as `encodePathName` writes it otherwise.
 * @param {string} value the id; a value that is not text is returned as it is
 * @returns {string} the id as the path of the request holds it
 * @throws {Error} if the id cannot be addressed
 */
export function encodeTargetName(value: string): string {
  assertAddressableTarget(value);
  return encodePathName(value);
}

/**
 * Write the path of names of the object that a request changes or deletes, such as the id of a config entity
 * (`schedule/<name>`): as `encodeTargetName` does, but its slashes are part of the path and stay.
 * @param {string} value the path of names; a value that is not text is returned as it is
 * @returns {string} the path of names as the path of the request holds it
 * @throws {Error} if the path cannot be addressed
 */
export function encodeTargetPath(value: string): string {
  assertAddressableTarget(value);
  return typeof value === 'string' ? value.replace(/%/g, '%25') : value;
}

/**
 * Read one member of an object that a list of the tenant, or a caller, gave: the value of the own data property `key`, read once,
 * and `undefined` for everything else. The list is parsed JSON, so every entry has its members as own data properties; a member
 * that is inherited, a getter (it may answer another value the next time) or absent, a value that is not an object, and an object
 * that cannot be read (a revoked proxy) have none. Nothing here throws, and no code of the object runs apart from the traps of a
 * proxy.
 * @param {unknown} entity the object, for example one entry of a list that the tenant gave
 * @param {string} key the name of the member
 * @returns {unknown} the value of the member, or undefined if the object holds none that is an own data property
 */
export function ownValueOf(entity: unknown, key: string): unknown {
  try {
    if (entity === null || typeof entity !== 'object') return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(entity, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read the id (`_id`) that an object of a list of the tenant holds, to hand it to a function that checks it (`assertPlainId`):
 * the own data property `_id` (see `ownValueOf`), and `undefined` for everything else, which that check refuses.
 * @param {unknown} entity one entry of a list that the tenant gave
 * @returns {unknown} the `_id` of the entry, or undefined if it holds none that is an own data property
 */
export function listedIdOf(entity: unknown): unknown {
  return ownValueOf(entity, '_id');
}

/**
 * Whether a value is a text that is not empty and holds more than blanks.
 * @param {unknown} value the value
 * @returns {boolean} true if the value is such a text
 */
export function isFilledText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Refuse an id that a bulk delete took from a list and that a request cannot address as it is: one that is not a text, that is
 * empty or blank, or that holds a `?` (the query starts there, so `a?b` addresses `a`) or a `;` (a server may cut path
 * parameters off there). It is the check of the ids that may hold a `/` (a config entity `schedule/<name>`) or that no other
 * rule is made for: the request path guard refuses what leaves the route and leaves these alone.
 * @param {unknown} value the id, as it was listed
 * @param {string} what what the value is, in the words of the message (`journey id`): a fixed text, never the value
 * @throws {Error} if a request cannot address the value; the message never holds it, and nothing is requested then
 */
export function assertAddressableListedId(
  value: unknown,
  what: string
): asserts value is string {
  if (!isFilledText(value) || value.includes('?') || value.includes(';')) {
    throw new Error(
      `The ${what} is not one that a request can address (it is not a text, is empty or blank, or holds \`?\` or \`;\`).`
    );
  }
}

/** What a plain id is, in the words of a message. The message says which value is wrong and never holds it. */
const NOT_PLAIN_ID_RULE =
  '(it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank)';

/**
 * Refuse an id that a function is about to put into the path of a request and that is not a plain id (see `isPlainId`), before
 * any request is made. The message of this refusal holds what the id was meant to be and never the value, so that nothing that the
 * tenant listed (a control character, a bidirectional mark) reaches a terminal or a log through it, and it holds no request. The
 * messages of the functions that wrap this refusal may still name the object that they were deleting.
 * @param {unknown} value the id, as it was listed or given
 * @param {string} what what the value is, in the words of the message (`script id`): a fixed text, never the value
 * @throws {Error} if the value is not a plain id; nothing is requested then
 */
export function assertPlainId(
  value: unknown,
  what: string
): asserts value is string {
  if (!isPlainId(value)) {
    throw new Error(`The ${what} is not a plain id ${NOT_PLAIN_ID_RULE}.`);
  }
}

/** What one name is, in the words of a message. The message says which value is wrong and never holds it. */
const NOT_ONE_NAME_RULE =
  '(it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or has no name before a `;` (`;x`, `.;x`, `..;x`), or starts or ends with a blank, also before a `;`)';

/**
 * Refuse a value that a function is about to put into the path of a request, and that is not one name. Only the api module of the
 * managed objects calls it, for the type (`ManagedObjectApi.assertRegularManagedObjectType`), because a type that holds a `/` or a
 * `?` could address a managed system object type that the module refuses by name (the request path guard of `BaseApi` reads the
 * path of every request, and cannot know that). A request layer resolves `..` and cuts
 * a query and a fragment off, and a server may read more than one name in a value that holds a slash, `?`, `#` or `%`, decode
 * an escape and trim a blank at an end, so the request would go to another object than the one that is named: `../svcacct/x`
 * as the id of an object of a regular type is the object `x` of the type `svcacct`. A `;` ends the name for a server that cuts
 * the path parameters off, so the part before the first `;` has to be one name too (`a ;x` is refused: a blank at the end of
 * the name). A caller that compares the value with a list does so after this check, and with the part before the first `;`.
 * @param {unknown} value the type, the id, the name of a schema property or the name of a relationship, as it is given
 * @param {string} what what the value is, in the words of the message (`managed object id`): a fixed text, never the value
 * @throws {Error} if the value is not text that is one name; the message never holds the value, and nothing is requested then
 */
export function assertOneName(
  value: unknown,
  what: string
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !isRequestSegment(value) ||
    !isRequestSegment(value.split(';')[0])
  ) {
    throw new Error(`The ${what} is not one name ${NOT_ONE_NAME_RULE}.`);
  }
}
