/**
 * An ESV placeholder that script text names, `&{esv.example.name}` (see `findEsvPlaceholders`).
 */
export type EsvPlaceholder = {
  /** The reference as written between `&{` and the end of the name, for example `esv.example.name` (the name is `[A-Za-z0-9_.-]+` after `esv.`) */
  name: string;
  /** The id of the ESV that the name maps to, for example `esv-example-name` (see `placeholderNameToEsvId`) */
  esvId: string;
  /** True if every occurrence of the name has a default, `&{esv.example.name|default}`: such a placeholder resolves without the ESV */
  withDefault: boolean;
  /** True if every occurrence of the name is written inside the default of another placeholder that is closed: it is part of a value that resolves without the ESV */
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
 * The id of the ESV that a placeholder names: a `.` of the name is a `-` of the id, so `esv.a.b` is `esv-a-b`. That is the
 * only mapping the platform documents: case, `_` and a `-` that is typed in the name are left as they are, and the name is
 * only rewritten here, not judged (a name that types a `-` has no ESV, which the check decides; see
 * `assertEsvPlaceholdersBeforeWrite`).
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
  // the entries of the placeholders that were written inside the default that is being read, until it is known to be closed
  let inside: EsvPlaceholder[] = [];
  // the default that is being read ends without its closing brace: what was written inside it is not inside a default
  const leaveOpenDefault = () => {
    for (const entry of inside) entry.insideDefault = false;
    inside = [];
    depth = 0;
  };
  let i = 0;
  while (i < length) {
    const code = text.charCodeAt(i);
    if (code === LF || code === CR) {
      // an unclosed default ends with its line
      leaveOpenDefault();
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
        const withDefault = terminator === PIPE;
        const insideDefault = depth > 0;
        let entry = found.get(name);
        if (!entry) {
          entry = {
            name,
            esvId: placeholderNameToEsvId(name),
            withDefault,
            insideDefault,
          };
          found.set(name, entry);
        } else {
          entry.withDefault = entry.withDefault && withDefault;
          entry.insideDefault = entry.insideDefault && insideDefault;
        }
        if (insideDefault && entry.insideDefault) inside.push(entry);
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
      else if (code === CLOSE) {
        depth--;
        if (depth === 0) inside = []; // the default is closed: what was written inside it stays inside
      }
    }
    i++;
  }
  // the end of the text ends a default that was not closed
  if (depth > 0) leaveOpenDefault();
  return [...found.values()];
}

/**
 * Find the ESV placeholders `&{esv.<name>}` that the strings and the member names of an object name, at any depth and in lists.
 *
 * @remarks
 * Pure: data in, list out; it reads no state and makes no request, and it does not change what it is given. It reads every
 * string with {@link findEsvPlaceholders}, so what is a placeholder, what is a default and what is inside a default are the
 * rules of that scanner, and it reads every member name as a string as well: a name can hold a placeholder as a value can.
 * A member is read before its value, and the members in the order of the object. A number, a boolean, `null`, a function and
 * what is not an own, enumerable member of an object are not read. It never calls a function and never stringifies the data
 * (a line break would then be written as `\n`, which changes where the scanner ends a default that is not closed). The walk
 * uses a list of work to do and not the stack of calls, so that data of any depth is read, and an object that is reached again,
 * which a cycle does, is read once.
 *
 * The list holds each name once, in the order of its first place. As in {@link findEsvPlaceholders}, `withDefault` and
 * `insideDefault` are true only if every place of the name has the property, so a plain place is not hidden by an earlier
 * place with a default. A caller that needs the ESV to exist is a caller of the entries for which both are false.
 * @param {unknown} data the data, for example the object of a file that is about to be written
 * @returns {EsvPlaceholder[]} the placeholders, empty if there is none
 */
export function findEsvPlaceholdersInData(data: unknown): EsvPlaceholder[] {
  const found = new Map<string, EsvPlaceholder>();
  const seen = new Set<object>();
  const add = (text: string) => {
    for (const placeholder of findEsvPlaceholders(text)) {
      const entry = found.get(placeholder.name);
      if (entry) {
        entry.withDefault = entry.withDefault && placeholder.withDefault;
        entry.insideDefault = entry.insideDefault && placeholder.insideDefault;
      } else {
        found.set(placeholder.name, { ...placeholder });
      }
    }
  };
  // the work to do, the next one last: a member name is put on it after its value, so that it is read before it
  const work: unknown[] = [data];
  while (work.length > 0) {
    const node = work.pop();
    if (typeof node === 'string') {
      add(node);
    } else if (typeof node === 'object' && node !== null && !seen.has(node)) {
      seen.add(node);
      if (Array.isArray(node)) {
        for (let index = node.length - 1; index >= 0; index--) {
          work.push(node[index]);
        }
      } else {
        const names = Object.keys(node);
        for (let index = names.length - 1; index >= 0; index--) {
          work.push((node as Record<string, unknown>)[names[index]]);
          work.push(names[index]);
        }
      }
    }
  }
  return [...found.values()];
}
