/** What one name is, in the words of a message: what `isRequestSegment` accepts. The messages of the checks that use it say it with this text. */
export const REQUEST_SEGMENT_RULES =
  'not empty, not "." or "..", not starting with ";", ".;" or "..;", with or without blanks before the ";", no slash, backslash, "?", "#", "%", control character or lone surrogate, and no blank at either end';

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
 * Whether a value is the id of an IDM configuration entity: one name, or two names joined by one `/`, where a name is what
 * `isRequestSegment` accepts. A configuration entity is one document of the IDM `config` endpoint, and the platform keeps the
 * ids of its entities as `sync` or `managed` (one name) and as `ui/themerealm`, `endpoint/xyz`, `emailTemplate/welcome` or
 * `provisioner.openicf/x` (two names): the recordings of the library and of the CLI hold no id with a third name. A third name,
 * an empty one (`a//b`, `/a`, `a/`) and a `.` or `..` are refused, so the request layer cannot resolve the id to another object.
 * @param {string} value the id, as it is about to be put into the path `config/<id>`
 * @returns {boolean} true if the value is one name, or two names joined by one slash
 */
export function isConfigEntityId(value: string): boolean {
  if (typeof value !== 'string') return false;
  const names = value.split('/');
  return names.length <= 2 && names.every((name) => isRequestSegment(name));
}

/** What one name is, in the words of a message. The message says which value is wrong and never holds it. */
const NOT_ONE_NAME_RULE =
  '(it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or has no name before a `;` (`;x`, `.;x`, `..;x`), or starts or ends with a blank, also before a `;`)';

/**
 * Refuse a value that a function is about to put into the path of a request, and that is not one name. The api modules of the
 * managed objects and of the managed system objects call it before they send a request. A request layer resolves `..` and cuts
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
