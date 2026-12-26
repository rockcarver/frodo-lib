/**
 * The format of the files that the library writes and reads: the JSON text of an export, the names of its files and
 * the placeholders in it. Everything here is a pure function (text from data, data from text, names from names): it
 * reads no file, no state and no clock, prints nothing and throws plain errors. `ExportImportUtils.ts` wraps these
 * functions with the file system and the state (and with `FrodoError`); a file set builds on them without the file
 * system.
 */
import slugify from 'slugify';

/** The key under which the export envelope (the metadata of an export) is kept. */
const META_KEY = 'meta';

/** The keys that `serializeExportJson` removes unless `keepRev` is set. */
const REV_KEYS = ['_rev'];

/** The keys that `serializeExportJson` removes unless `keepModifiedProperties` is set. */
export const MODIFIED_PROPERTY_KEYS = [
  'lastModifiedBy',
  'lastModifiedDate',
  'modified',
  'modifiedDate',
  'lastChangeDate',
  'lastChangedBy',
  'lastChanged',
  'createdBy',
  'creationDate',
  'createdDate',
  'lastUpdated',
  'updatedBy',
  'updatedByFullName',
];

/** The prefix of a placeholder name whose value is Base64 encoded: `${BASE64:NAME}`. */
const BASE64_PRE_ENCODED_PREFIX = 'BASE64:';

/**
 * Whether a value is the export envelope: the metadata of an export (it names the tool that wrote it), or the empty
 * `{}` placeholder that a caller puts in a file template before the envelope is filled in.
 * @param {unknown} value value to check
 * @returns {boolean} true if the value is an export envelope, false otherwise
 */
function isExportEnvelope(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as { exportTool?: unknown };
  return (
    Object.keys(candidate).length === 0 ||
    typeof candidate.exportTool === 'string'
  );
}

/**
 * A copy of an object with its keys in sorted order, so that the same data always gives the same text. Arrays and values
 * that are not objects are returned as they are (the keys of an array are its positions).
 * @param {unknown} value the value
 * @returns {unknown} the sorted copy of an object, any other value as it is
 */
function withSortedKeys(value: unknown): unknown {
  return value instanceof Object && !(value instanceof Array)
    ? Object.keys(value)
        .sort()
        .reduce((sorted, key) => {
          sorted[key] = value[key];
          return sorted;
        }, {})
    : value;
}

/**
 * The top level of the data as it is written: with `includeMeta`, the metadata is added unless the data already has a
 * `meta` that is not empty; without it, the export envelope is left out and any other `meta` stays. The data is not
 * changed: the top level is copied (an array has no envelope and is returned as it is).
 * @param {unknown} data the data
 * @param {object} metadata the metadata header to add
 * @param {boolean} includeMeta true to include the metadata header, false to remove the envelope
 * @returns {unknown} the top level to write
 */
function withEnvelope(
  data: unknown,
  metadata: object,
  includeMeta: boolean
): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const top: Record<string, unknown> = Object.fromEntries(Object.entries(data));
  if (includeMeta && !top[META_KEY]) {
    top[META_KEY] = metadata;
  }
  if (!includeMeta && isExportEnvelope(top[META_KEY])) {
    delete top[META_KEY];
  }
  return top;
}

/**
 * Turn data into the text of an export file: with the envelope handled, `_rev` and the modified properties left out at
 * every depth, the keys sorted at every depth, indented by two spaces, with one newline at the end. The data and the
 * metadata are never changed. The text is written in one pass: nothing is copied but the objects that are being sorted,
 * one at a time, as they are written, so a large export does not need a second copy of itself in memory.
 *
 * The envelope (the top level `meta` key): with `includeMeta`, the metadata given is added unless the data already has a
 * `meta` that is not empty (null, an empty string, zero and false count as empty); without `includeMeta`, a top level
 * `meta` is left out only if it is the export envelope (it has an `exportTool` that is a string, or it is the empty
 * object). Any other top level `meta` is data, for example the `meta` relationship configuration of an IGA managed
 * object, and stays.
 *
 * `_rev` is left out unless `keepRev` is set. These keys are left out unless `keepModifiedProperties` is set:
 * `lastModifiedBy`, `lastModifiedDate`, `modified`, `modifiedDate`, `lastChangeDate`, `lastChangedBy`, `lastChanged`,
 * `createdBy`, `creationDate`, `createdDate`, `lastUpdated`, `updatedBy` and `updatedByFullName`.
 * A key is left out when it equals one of these exactly, whatever its value, and its value goes with it.
 *
 * For data that is plain JSON (what a server sends and what a file holds) the text is what it always was. The two writers
 * of `ExportImportUtils.ts` used to remove the keys from the data itself before `toJSON` of a value ran and to turn a
 * function-valued property into `{}`: the keys are now left out of what `toJSON` returns, and a function-valued property is
 * still written as `{}`.
 * @param {object} data the data to write; not changed
 * @param {object} metadata the metadata header to add (origin, versions, date and so on); not changed
 * @param {boolean} includeMeta true to include the metadata header, false to remove the envelope. Default: true
 * @param {boolean} keepRev true to keep the `_rev` keys. Default: false
 * @param {boolean} keepModifiedProperties true to keep the modified properties. Default: false
 * @returns {string} the text of the file
 * @throws {TypeError} if the data holds a BigInt
 * @throws {RangeError} if the data holds a circular reference
 */
export function serializeExportJson({
  data,
  metadata,
  includeMeta = true,
  keepRev = false,
  keepModifiedProperties = false,
}: {
  data: object;
  metadata: object;
  includeMeta?: boolean;
  keepRev?: boolean;
  keepModifiedProperties?: boolean;
}): string {
  const leftOut = new Set([
    ...(keepRev ? [] : REV_KEYS),
    ...(keepModifiedProperties ? [] : MODIFIED_PROPERTY_KEYS),
  ]);
  let isTopLevel = true;
  const replacer = (key: string, value: unknown): unknown => {
    if (isTopLevel) {
      // the first call is the data itself, under the key ''
      isTopLevel = false;
      const top = withEnvelope(value, metadata, includeMeta);
      // as for any other object, one that has no prototype is not sorted (it is written in its own order)
      return value instanceof Object ? withSortedKeys(top) : top;
    }
    return leftOut.has(key) ? undefined : withSortedKeys(value);
  };
  return withTrailingNewline(JSON.stringify(data, replacer, 2));
}

/**
 * Turn the text of an export file into data. Placeholders are not touched: resolve them first with
 * {@link resolvePlaceholders} if they are to be filled.
 * @param {string} content the text of the file
 * @returns {object} the data
 * @throws {SyntaxError} if the text is not JSON
 */
export function parseExportJson(content: string): object {
  return JSON.parse(content);
}

/**
 * What a placeholder looks like in a text: `${`, up to the first `}` on the same line, with the backslashes in front of it
 * (none, one or more). A `${` that is not closed on its line is not a placeholder.
 */
const PLACEHOLDER_IN_TEXT = /\\*?\${.*?}/g;

/**
 * The value that the lookup gives for a placeholder: the name is what stands between `${` and `}`, and for `${BASE64:NAME}` the
 * value is decoded from Base64 (UTF-8).
 * @param {string} placeholder the text of the placeholder, as {@link PLACEHOLDER_IN_TEXT} finds it
 * @param {(name: string) => string | undefined} lookup gives the value for a name, or undefined if there is none
 * @returns {string} the value
 * @throws {Error} if the lookup gives no value; the message names the placeholder, never a value
 */
function valueOfPlaceholder(
  placeholder: string,
  lookup: (name: string) => string | undefined
): string {
  let placeholderName = placeholder.replace(/\${(.*)}/, '$1');
  let decodeValue = false;
  if (placeholderName.startsWith(BASE64_PRE_ENCODED_PREFIX)) {
    decodeValue = true;
    placeholderName = placeholderName.substring(
      BASE64_PRE_ENCODED_PREFIX.length
    );
  }
  const value = lookup(placeholderName);
  if (value === undefined) {
    throw new Error(`No value found for placeholder "${placeholderName}"`);
  }
  return decodeValue ? Buffer.from(value, 'base64').toString('utf-8') : value;
}

/**
 * A value as the content of a JSON string: what has to stand between the quotes of a string so that the JSON reads as the value,
 * character for character. A quote, a backslash, a control character and a lone surrogate are escaped, everything else stands
 * as it is. A value that a JavaScript caller gave that is not a text (a number, a boolean) is taken as its text, as a fill
 * takes it.
 * @param {string} value the value
 * @returns {string} the content of the string, without its quotes
 */
export function asJsonStringContent(value: string): string {
  return JSON.stringify(String(value)).slice(1, -1);
}

/**
 * What a value of a placeholder stands for, by the one rule of the imports, the pushes and the exports: a value that is the
 * content of a JSON string is read as escaped, as an env file often holds it (`ab\\"cd`, `line1\\nline2`, a key set with its
 * quotes escaped), and every other value is taken as it is (`ab"cd`, a line break, `C:\\zion`). An import and a push put in
 * what stands for it, and an export looks for it, so what was exported comes back as it was.
 * @param {string} value the value
 * @returns {{ meant: string; content: string }} the text that the value stands for, and the content of a JSON string that
 * reads as that text
 */
export function readValue(value: string): { meant: string; content: string } {
  const text = String(value);
  try {
    return { meant: JSON.parse(`"${text}"`) as string, content: text };
  } catch {
    return { meant: text, content: asJsonStringContent(text) };
  }
}

/**
 * Whether a JSON text is inside a string after a piece of it: a `"` opens or closes a string, and inside a string a backslash
 * takes the character behind it with it. Nothing else is checked, so the piece need not be JSON.
 * @param {string} piece the piece of the text
 * @param {boolean} inString true if the text before the piece is inside a string
 * @returns {boolean} true if the text is inside a string after the piece
 */
function isInStringAfter(piece: string, inString: boolean): boolean {
  let inside = inString;
  for (let at = 0; at < piece.length; at++) {
    if (inside && piece[at] === '\\') at++;
    else if (piece[at] === '"') inside = !inside;
  }
  return inside;
}

/**
 * The text of a JSON file as it is written, for a look at what the file says before its placeholders are filled: every
 * placeholder that stands for a whole value (outside a string) is read as `null`, and everything else stays as it is, byte for
 * byte, a placeholder inside a string and an escaped `\\${` included. Nothing is looked up. What is inside a string is told as
 * {@link resolvePlaceholders} tells it. The result is JSON when the file is JSON once each of those placeholders is one value
 * that stands where a value stands.
 * @param {string} content the text
 * @returns {string} the text, with `null` for every placeholder that stands for a whole value
 */
export function wholeValuePlaceholdersAsNull(content: string): string {
  let written = '';
  let from = 0;
  let inString = false;
  for (const found of content.matchAll(PLACEHOLDER_IN_TEXT)) {
    const placeholder = found[0];
    const before = content.slice(from, found.index);
    inString = isInStringAfter(before, inString);
    if (placeholder.startsWith('\\\\')) {
      // an escaped placeholder is text of the file like any other
      inString = isInStringAfter(placeholder, inString);
      written += before + placeholder;
    } else {
      written += before + (inString ? placeholder : 'null');
    }
    from = found.index + placeholder.length;
  }
  return written + content.slice(from);
}

/** A placeholder opener that no backslash stands before: the escaped `\\${` of a pull is text and not an opener. */
const BARE_PLACEHOLDER_OPENER = /(?<!\\)\$\{/;

/**
 * Whether a member name of a JSON text holds a placeholder. The name is looked at twice, so that neither way of writing hides
 * one: as the text writes it, which is what the fill reads (in `"\\u005c${X}"` the backslash is written as an escape, and the fill
 * fills `${X}`), and decoded, whatever it is written with (`"\\u0024{X}"`). An escaped `\\${` is text in both.
 * @param {string} json the text, which is JSON
 * @returns {boolean} true if a member name holds a placeholder
 */
function hasPlaceholderInAName(json: string): boolean {
  // every string, with the colon that makes it a name, as the text writes it
  return [...json.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?/g)].some(
    ([token, colon]) =>
      colon !== undefined &&
      (BARE_PLACEHOLDER_OPENER.test(token) ||
        BARE_PLACEHOLDER_OPENER.test(JSON.parse(token.slice(0, -colon.length))))
  );
}

/** What a refusal says of a file, after its path, for a value without quotes that is not one JSON value. */
export const NOT_ONE_JSON_VALUE =
  'holds a placeholder without quotes whose value is not one JSON value.';

/**
 * Whether a value is one JSON value and nothing else: what a placeholder without quotes may take, so that the value can
 * neither add a member nor follow a value.
 * @param {string} value the value
 * @returns {boolean} true if it is one JSON value
 */
export function isOneJsonValue(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    // the error of the parser holds a part of the value, so it is not kept
    return false;
  }
}

/**
 * Why the placeholders of a JSON file, as it is written, may not be filled: a placeholder without quotes has to stand where
 * a value stands (the text is JSON with each of them read as `null`, so none names a member or follows a value), and no
 * member name may hold a placeholder, however the name is written. No value is looked at.
 * @param {string} text the text of the file, as it is written
 * @returns {string | undefined} what a refusal says of the file, after its path, or undefined if it may be filled
 */
export function placeholderRefusal(text: string): string | undefined {
  const written = wholeValuePlaceholdersAsNull(text);
  try {
    JSON.parse(written);
  } catch {
    return 'holds a placeholder without quotes that does not stand where a value stands.';
  }
  return hasPlaceholderInAName(written)
    ? 'holds a placeholder in the name of a member.'
    : undefined;
}

/**
 * Fill the placeholders of a text. A placeholder is `${NAME}`: it is replaced by the value that the lookup gives for NAME. For
 * `${BASE64:NAME}` the lookup is asked for NAME and the value it gives is decoded from Base64 (UTF-8) before it is used. A
 * placeholder that is escaped with two backslashes in front (`\\${NAME}`) is not filled and is written without them (`${NAME}`). The
 * lookup is asked once for each placeholder, in the order they appear in the text, and not at all if the text has none. A `${`
 * that is never closed with a `}` on its line is not a placeholder and is left as it is; an escaped one (`\\${`) is written
 * without the backslashes whether or not the text holds a placeholder.
 *
 * The text is read once, from its start to its end, and every placeholder is replaced where it stands, so a file that holds
 * both `${NAME}` and the escaped `\\${NAME}` gets the value in the first and the text `${NAME}` in the second. A value is put in
 * as it is: it is not read again (a value that holds `${OTHER}` stays that text), the `$` in it is not a pattern of a text
 * replacement (`$&` and `$$` stay), and its backslashes are not unescaped.
 *
 * With `formatInString` the text is read as JSON: a placeholder that stands inside a string of the text, as the text is written,
 * gets what that function makes of its value (a filled value is not looked at, so it cannot open or close a string; an escaped
 * placeholder is text of the file like any other). A placeholder outside a string, one that stands for a whole value, gets the
 * value as it is. The function is not asked about a text that is not filled, and the text need not be JSON before it is filled.
 * @param {string} content the text
 * @param {(name: string) => string | undefined} lookup gives the value for a name, or undefined if there is none (an empty string is a value)
 * @param {(value: string, placeholder: string) => string} formatInString Optional. What a value becomes where its placeholder stands inside a string of the JSON text; it is told the placeholder as it is written. Default: none, and every value is put in as it is
 * @param {(value: string, placeholder: string) => string} formatOutsideString Optional. The same for a placeholder outside a string, one that stands for a whole value. Default: none, and the value is put in as it is
 * @returns {string} the text with the placeholders filled and the escaped placeholders unescaped
 * @throws {Error} if the lookup gives no value for a name; the message names the placeholder, never a value
 */
export function resolvePlaceholders({
  content,
  lookup,
  formatInString,
  formatOutsideString,
}: {
  content: string;
  lookup: (name: string) => string | undefined;
  formatInString?: (value: string, placeholder: string) => string;
  formatOutsideString?: (value: string, placeholder: string) => string;
}): string {
  // an escaped `${` is text all the same, whether or not a complete placeholder is anywhere in the text: a file that a pull wrote
  // holds `\\${` for every `${`, and one that is never closed on its line (every line of an indented file is `"key": "value"`)
  // is no placeholder, so the text between the placeholders is unescaped too
  let resolved = '';
  let from = 0;
  // whether the text of the file, up to `from`, is inside a string; read only for a caller that formats the values
  let inString = false;
  const readOn = (piece: string): void => {
    if (formatInString || formatOutsideString) {
      inString = isInStringAfter(piece, inString);
    }
  };
  for (const found of content.matchAll(PLACEHOLDER_IN_TEXT)) {
    const placeholder = found[0];
    const before = content.slice(from, found.index);
    readOn(before);
    resolved += unescapePlaceholders(before);
    if (placeholder.startsWith('\\\\')) {
      readOn(placeholder);
      resolved += unescapePlaceholders(placeholder);
    } else {
      const value = valueOfPlaceholder(placeholder, lookup);
      const format = inString ? formatInString : formatOutsideString;
      resolved += format ? format(value, placeholder) : value;
    }
    from = found.index + placeholder.length;
  }
  return resolved + unescapePlaceholders(content.slice(from));
}

/**
 * Fill the `${NAME}` of the names that are held into a text, once. Every other `${...}` stays as it is, and so do the
 * backslashes of the text. A value is not read again: a value that holds `${OTHER}` stays that text. In a JSON text (also one
 * with a placeholder for a whole value) a value inside a string is put in as the content of a string (`readValue`), so that
 * it can neither end the string nor add a member, and a value for a whole value is put in as it is. In a text that is not
 * JSON every value is put in as it is.
 * @param {string} text the text
 * @param {Record<string, string>} values the values by name
 * @returns {string} the text with the values filled
 */
export function fillHeldNames(
  text: string,
  values: Record<string, string>
): string {
  // the longest name first, so that a name that holds a `}` is not cut there
  const names = Object.keys(values).sort((a, b) => b.length - a.length);
  if (names.length === 0) return text;
  const held = new RegExp(
    `\\$\\{(${names
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})\\}`,
    'g'
  );
  let isJson = true;
  try {
    JSON.parse(wholeValuePlaceholdersAsNull(text));
  } catch {
    isJson = false;
  }
  let filled = '';
  let from = 0;
  let inside = false;
  for (const found of text.matchAll(held)) {
    const before = text.slice(from, found.index);
    inside = isInStringAfter(before, inside);
    const value = String(values[found[1]]);
    filled += before + (isJson && inside ? readValue(value).content : value);
    inside = isInStringAfter(found[0], inside);
    from = found.index + found[0].length;
  }
  return filled + text.slice(from);
}

/** A string of a JSON text, quotes included. */
const JSON_STRING = /"[^"\\]*(?:\\.[^"\\]*)*"/g;

/**
 * Put `${NAME}` in the place of texts in a text, in one pass and the longest first, so that a text that holds a shorter one is
 * named as a whole and nothing is looked for in a name that was put in. Of two names with one text the first is taken. An
 * empty text names nothing.
 * @param {string} text the text
 * @param {[string, string][]} sought each name with the text that it takes the place of
 * @returns {string} the text with the names
 */
function namedIn(text: string, sought: [string, string][]): string {
  const names = new Map<string, string>();
  for (const [name, value] of sought) {
    if (String(value) !== '' && !names.has(String(value))) {
      names.set(String(value), name);
    }
  }
  if (names.size === 0) return text;
  const held = new RegExp(
    [...names.keys()]
      .sort((a, b) => b.length - a.length)
      .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|'),
    'g'
  );
  return text.replace(held, (found) => `\${${names.get(found)}}`);
}

/**
 * What an export says of a variable whose value is read as escaped and was found as it is written (see
 * `nameValuesInStrings`). It names the variable and never the value.
 * @param {string} name the name of the variable
 * @returns {string} the sentence
 */
export function valueLeftAsWritten(name: string): string {
  return `The value of ${name} holds a backslash and is read as escaped. A text that holds it as it is written is not replaced. To have it replaced, give the value as JSON writes it: a backslash as two, and a quote with a backslash before it.`;
}

/**
 * Put `${NAME}` in the place of the values in the strings and member names of a JSON text. A value is looked for in what a
 * string holds, as the text that it stands for (`readValue`), so a value with a quote, a backslash or a line break is found
 * however JSON writes it. Nothing outside a string is replaced: a placeholder there would not be JSON. A value that is read
 * as escaped and that a string holds as it is written (`C:\\temp`, whose `\\t` is a tab) is left there, and told.
 * @param {string} json the text, which is JSON
 * @param {Record<string, string>} values the values by name
 * @param {(name: string) => void} onLeft Optional. Told the name of each value that a string holds as it is written
 * @returns {string} the text with the names; a string that holds no value stays as it is written
 */
export function nameValuesInStrings(
  json: string,
  values: Record<string, string>,
  onLeft?: (name: string) => void
): string {
  const sought: [string, string][] = [];
  // the values that stand for another text than the one that is written
  const written: [string, string][] = [];
  for (const [name, value] of Object.entries(values)) {
    const { meant } = readValue(value);
    sought.push([name, meant]);
    if (meant !== String(value)) written.push([name, String(value)]);
  }
  return json.replace(JSON_STRING, (token) => {
    const held = JSON.parse(token) as string;
    const named = namedIn(held, sought);
    for (const [name, value] of written) {
      if (named.includes(value)) onLeft?.(name);
    }
    return named === held ? token : JSON.stringify(named);
  });
}

/**
 * The reverse of `fillHeldNames`: put `${NAME}` in the place of the values in a text. In a JSON text a value inside a string
 * is looked for as `nameValuesInStrings` does, and outside a string every value is looked for as it is written, a number
 * and a part of a number too; in a text that is not JSON every value is looked for as it is written.
 * @param {string} text the text
 * @param {Record<string, string>} values the values by name
 * @param {(name: string) => void} onLeft Optional. As `nameValuesInStrings` tells it
 * @returns {string} the text with the names
 */
export function nameHeldValues(
  text: string,
  values: Record<string, string>,
  onLeft?: (name: string) => void
): string {
  try {
    JSON.parse(text);
  } catch {
    return namedIn(text, Object.entries(values));
  }
  return text
    .split(new RegExp(`(${JSON_STRING.source})`))
    .map((piece, at) =>
      // the pieces at the odd places are the strings
      at % 2 === 1
        ? nameValuesInStrings(piece, values, onLeft)
        : namedIn(piece, Object.entries(values))
    )
    .join('');
}

/**
 * Put a list of objects, or one object, into the envelope of an export file: `{ [type]: { [id]: object } }`, where the
 * id of an object is the value of its `identifier` key. An object without that key is put under the key `undefined`, and
 * a later object with the same id replaces an earlier one. The objects are not copied and not changed.
 * @param {string} type the type, the key of the envelope (`script`, `trees`, ...)
 * @param {object} data one object, or a list of objects
 * @param {string} identifier the key of an object that holds its id
 * @returns {Record<string, Record<string, object>>} the envelope, a new object
 */
export function buildExportEnvelope({
  type,
  data,
  identifier,
}: {
  type: string;
  data: object;
  identifier: string;
}): Record<string, Record<string, object>> {
  const exportData: Record<string, Record<string, object>> = {};
  exportData[type] = {};

  if (Array.isArray(data)) {
    data.forEach((element) => {
      exportData[type][element[identifier]] = element;
    });
  } else {
    exportData[type][data[identifier]] = data;
  }
  return exportData;
}

/**
 * Make sure a text ends with a newline: add one if it does not end with one, and add nothing if it does.
 * @param {string} text the text
 * @returns {string} the text, ending with a newline
 */
export function withTrailingNewline(text: string): string {
  return text + (text.endsWith('\n') ? '' : '\n');
}

/**
 * The name of the file for an object: `<name>.<type>.<suffix>`. The name is made a slug: an `http://` or `https://` at its
 * start is dropped, only letters, digits, whitespace and `$*_+~.()'"!-@` are kept, and whitespace becomes `-`.
 *
 * Two authentication modules whose names differ only in case, `Federation` and `federation`, must not meet on a file
 * system that ignores case. So for the type `authenticationModules`, and for these two spellings only, `Federation` gives
 * `federation.authenticationModules.json` and `federation` gives `federation_.authenticationModules.json`.
 * @param {string} name the name of the object
 * @param {string} type the type of the object
 * @param {string} suffix the suffix. Default: json
 * @returns {string} the file name
 */
export function getTypedFilename(
  name: string,
  type: string,
  suffix = 'json'
): string {
  // Special case: Handle both "Federation" and "federation" authentication modules
  // to avoid filename conflicts in case-insensitive filesystems
  if (type === 'authenticationModules' && name.toLowerCase() === 'federation') {
    if (name === 'Federation') {
      return `federation.${type}.${suffix}`;
    }
    if (name === 'federation') {
      return `federation_.${type}.${suffix}`;
    }
  }

  const slug = slugify(name.replace(/^http(s?):\/\//, ''), {
    remove: /[^\w\s$*_+~.()'"!\-@]+/g,
  });
  return `${slug}.${type}.${suffix}`;
}

/**
 * The file name as the library reads it after it has been built: every backslash is read as a slash, and every `C:` (a
 * capital C and a colon, anywhere in the name) is removed. What this function gives is what the file system sees, so a
 * check of a path has to be made on its result, not on the text before it (`..C:` becomes `..`).
 * @param {string} fileName the file name
 * @returns {string} the file name with slashes and without `C:`
 */
export function normalizeFilePath(fileName: string): string {
  return fileName.replaceAll('\\', '/').replaceAll('C:', '');
}

/**
 * Put the working directory in front of a file name: `<directory>/<fileName>`, with one trailing slash of the directory
 * dropped. Without a working directory (an empty string) the file name is the path.
 * @param {string} directory the working directory, or an empty string for none
 * @param {string} fileName the file name, as {@link normalizeFilePath} gives it
 * @returns {string} the path of the file
 */
export function joinWorkingDirectory(
  directory: string,
  fileName: string
): string {
  return directory ? `${directory.replace(/\/$/, '')}/${fileName}` : fileName;
}

/**
 * Escape any placeholders so they are not resolved as environment placeholders
 *
 * @param {object} content the object to escape placeholders in
 * @returns {object} a new object with all `${` sequences escaped
 */
export function escapePlaceholders(content: object): object {
  return JSON.parse(JSON.stringify(content).replace(/\$\{/g, '\\\\${'));
}

/**
 * Unescape any escaped placeholders back to their original form
 *
 * @param {string} content the raw content to unescape
 * @returns {string} the content with all escaped placeholders restored
 */
export function unescapePlaceholders(content: string): string {
  return content.replace(/\\\\\${/g, '${');
}
