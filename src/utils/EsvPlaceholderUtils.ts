/**
 * An ESV placeholder that script text names, `&{esv.example.name}` (see `findEsvPlaceholders`).
 */
export type EsvPlaceholder = {
  /** The reference as written between `&{` and the end of the name, for example `esv.example.name` (the name is `[A-Za-z0-9_.-]+` after `esv.`) */
  name: string;
  /** The id of the ESV that the name maps to, for example `esv-example-name` (see `placeholderNameToEsvId`) */
  esvId: string;
  /** True if every occurrence of the id has a default, `&{esv.example.name|default}`: such a placeholder resolves without the ESV */
  withDefault: boolean;
  /** True if every occurrence of the id is written inside the default of another placeholder: it is part of a value that resolves without the ESV */
  insideDefault: boolean;
};

const START = '&{esv.';
const LF = 10;
const CR = 13;
const PIPE = 124;
const OPEN = 123;
const CLOSE = 125;

/**
 * Is the character one of `[A-Za-z0-9_.-]`, the characters of the name of a placeholder?
 * @param {number} code the char code
 * @returns {boolean} true if it can be part of a name
 */
function isNameCode(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 || // _
    code === 46 || // .
    code === 45 // -
  );
}

/**
 * The id of the ESV that a placeholder names: a `.` of the name is a `-` of the id, so `esv.a.b` is `esv-a-b`.
 * Whether `_`, upper case and an existing `-` map the same way is not established; the name is only rewritten, not judged.
 * @param {string} name the name of the placeholder, as in `esv.example.name`
 * @returns {string} the id of the ESV, as in `esv-example-name`
 */
export function placeholderNameToEsvId(name: string): string {
  return name.replaceAll('.', '-');
}

/**
 * Find the ESV placeholders `&{esv.<name>}` that a text names.
 *
 * @remarks
 * Pure: text in, list out; it reads no state and makes no request. The whole text is read, comments and strings
 * included: the platform reads them too, and a placeholder in a comment is as unresolved as one in code. Only the
 * namespace `esv.` is looked for, and only the plain form `&{esv.name}` and the form with a default
 * `&{esv.name|default}`; a placeholder of another namespace (`&{openidm.x}`), a bare `esv.x`, `${esv.x}`, `&{ESV.x}`,
 * `&{ esv.x}` and a name that is empty or ends in another character than `}` or `|` are not placeholders of this kind
 * and are not reported.
 *
 * A default ends at its closing brace, counted by depth (so `&{esv.a|{x}}` ends at the second `}`), or at the end of
 * its line when it was not closed. A placeholder that is written inside a default is reported with `insideDefault`.
 *
 * The list holds each id once, in the order of its first occurrence. An id that is written in a form that needs the
 * ESV anywhere is reported as needing it: `withDefault` and `insideDefault` are true only if every occurrence of the
 * id has the property, so a later plain `&{esv.a}` is not hidden by an earlier `&{esv.a|x}`. A caller that needs the
 * ESV to exist is a caller of the entries for which both are false.
 * @param {string} text the text, for example the source of a script
 * @returns {EsvPlaceholder[]} the placeholders, empty if there is none (or if the text is not a string)
 */
export function findEsvPlaceholders(text: string): EsvPlaceholder[] {
  if (typeof text !== 'string' || !text.includes(START)) return [];
  const found = new Map<string, EsvPlaceholder>();
  const length = text.length;
  // the open braces of the outermost default that is being read, 0 outside a default
  let depth = 0;
  let i = 0;
  while (i < length) {
    const code = text.charCodeAt(i);
    if (code === LF || code === CR) {
      // an unclosed default ends with its line
      depth = 0;
      i++;
      continue;
    }
    if (code === 38 /* & */ && text.startsWith(START, i)) {
      const nameStart = i + 2;
      let end = nameStart + 4; // `esv.` is part of the name
      while (end < length && isNameCode(text.charCodeAt(end))) end++;
      const terminator = end < length ? text.charCodeAt(end) : -1;
      const named = end > nameStart + 4;
      if (depth > 0) depth++; // the brace of this placeholder is inside the default that is being read
      if (named && (terminator === CLOSE || terminator === PIPE)) {
        const name = text.slice(nameStart, end);
        const esvId = placeholderNameToEsvId(name);
        const withDefault = terminator === PIPE;
        const insideDefault = depth > 0;
        const known = found.get(esvId);
        if (!known) {
          found.set(esvId, { name, esvId, withDefault, insideDefault });
        } else {
          // an occurrence that needs the ESV makes the entry need it, and names it as it was written
          if (known.withDefault || known.insideDefault) {
            if (!withDefault && !insideDefault) known.name = name;
          }
          known.withDefault = known.withDefault && withDefault;
          known.insideDefault = known.insideDefault && insideDefault;
        }
        if (terminator === PIPE && depth === 0) depth = 1;
        i = terminator === PIPE ? end + 1 : end;
        continue;
      }
      // not a placeholder of this kind: go on after its name, the character that ended it is read as usual
      i = end;
      continue;
    }
    if (depth > 0) {
      if (code === OPEN) depth++;
      else if (code === CLOSE) depth--;
    }
    i++;
  }
  return [...found.values()];
}
