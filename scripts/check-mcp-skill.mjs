#!/usr/bin/env node
// Checks a skill folder (a folder with a SKILL.md that the Frodo MCP server is to serve) against the rules of the guide
// "Writing a skill for the MCP server" in CONTRIBUTE.md, and prints its content digest.
//
//   node scripts/check-mcp-skill.mjs <folder> [--ids <ids.json>]
//   node scripts/check-mcp-skill.mjs <folder> --digest
//
// Without a flag it prints every problem as `path[:line]: rule: message`. The exit code is 0 when there is none, 1 when
// there is at least one and 2 when the call is wrong (no folder, an unknown flag, a folder that cannot be read).
//   --digest       prints only the content digest, `sha256:<64 hex>`, and exits 0 even when other rules fail. Run it on
//                  the ORIGINAL copy of an imported skill, before you adapt it: that value is `upstreamDigest`.
//   --ids <file>   a JSON array of the capability ids that exist. Without it the existence of the ids is not checked
//                  (the folder test of the repository supplies them) and the script says so.
//
// One file, no dependencies: it works on any folder, a private checkout included, with Node 22 or later. The first half
// is a pure function, `checkSkillFolder(files, options)`: it takes the folder as a plain object (path to text), reads no
// file, keeps no state, prints nothing and never throws. The second half reads a folder from disk and prints.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------------------------------------------------
// The numbers of the guide. A message that states a limit takes it from here, so the text and the code cannot differ.
// KB is 1024 bytes.
// ---------------------------------------------------------------------------------------------------------------------
export const LIMITS = Object.freeze({
  nameMax: 64,
  descriptionMax: 400,
  skillMdLinesBelow: 500,
  fileBytes: 40 * 1024,
  skillBytes: 150 * 1024,
  files: 20,
  provenanceBytes: 2 * 1024,
  authorsMax: 10,
  loginMax: 39,
  adaptationsMax: 14,
  referenceContentsAbove: 100,
  jsonDepth: 32,
  /** At most this many problems of one rule are listed for one file; one more line says how many were left out. */
  perRule: 50,
  /** A folder with more files than this is refused for its count alone, before any file is read. */
  filesHardCap: 100,
});

/** The five tools of the MCP server. A skill names no other tool. */
export const FRODO_TOOL_NAMES = Object.freeze([
  'frodo_discover',
  'frodo_find_capabilities',
  'frodo_describe_capability',
  'frodo_dispatch_read_only',
  'frodo_dispatch',
]);

/** The two files that are not part of the content digest. */
export const SIDECARS = Object.freeze([
  'provenance.json',
  'accreditation.json',
]);

/** Every rule id that the check can report. A test gives each of them a failing fixture. */
export const RULE_IDS = Object.freeze([
  // the call
  'input-invalid',
  'options-invalid',
  'file-not-text',
  'internal-error',
  // files, paths, sizes
  'path-unsafe',
  'hidden-file',
  'scripts-folder',
  'path-characters',
  'path-reserved',
  'file-type',
  'file-layout',
  'file-depth',
  'path-case-duplicate',
  'skill-md-missing',
  'provenance-missing',
  'file-count',
  'skill-size',
  'file-size',
  'changelog-file',
  'skill-md-lines',
  'file-linked',
  'reference-link',
  'link-target',
  'reference-contents',
  // text form
  'utf8-invalid',
  'bom',
  'line-ending',
  'final-newline',
  'trailing-space',
  'invisible-character',
  // json
  'json-syntax',
  'json-duplicate-key',
  'json-depth',
  'json-format',
  // frontmatter
  'frontmatter-missing',
  'frontmatter-syntax',
  'frontmatter-tab',
  'frontmatter-duplicate-key',
  'frontmatter-key-unknown',
  'frontmatter-key-reserved',
  'frontmatter-key-missing',
  'frontmatter-multiline',
  'frontmatter-flow',
  'frontmatter-anchor',
  'frontmatter-tag',
  'frontmatter-type',
  'frontmatter-metadata-type',
  'name',
  'name-folder',
  'description-length',
  'description-form',
  'description-person',
  'license',
  'authors-quote',
  'authors-count',
  'authors-spacing',
  'authors-login',
  'authors-duplicate',
  'capability-id-shape',
  'capability-duplicate',
  'capability-unknown',
  'capability-undeclared',
  'optional-if-available',
  // public text
  'secret',
  'email',
  'private-host',
  'url-host',
  'url-scheme',
  'url-userinfo',
  'session-link',
  'home-path',
  'ticket-key',
  'legal-text',
  'html-comment',
  'base64-block',
  'hostile-instruction',
  'policy-instruction',
  'restart-instruction',
  // tools and commands
  'tool-name',
  'shell-command',
  'host-syntax',
  // what the text must say
  'applies-to',
  'untrusted-data',
  'time-bound',
  // provenance.json
  'provenance-size',
  'provenance-forbidden-key',
  'provenance-key',
  'provenance-schema',
  'provenance-origin',
  'provenance-source',
  'provenance-private-name',
  'provenance-person',
  'provenance-date',
  'provenance-adaptations',
  'provenance-digest',
  'provenance-digest-mismatch',
]);
const RULE_SET = new Set(RULE_IDS);

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers. Every loop here is linear in the input: no regular expression that backtracks over a long run.
// ---------------------------------------------------------------------------------------------------------------------
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const ID_RE = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){1,3}$/;
const REFERENCE_FILE_RE = /^[a-z0-9_-][a-z0-9._-]*\.(?:md|json)$/;
const HEX40_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const REPO_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/[A-Za-z0-9._-]{1,100}$/;
const PROVENANCE_PATH_SEGMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ALLOWED_HOSTS = Object.freeze(['docs.pingidentity.com', 'example.com']);
const HOST_TOOL_NAMES = new Set([
  'Bash',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'Task',
  'TodoWrite',
  'NotebookEdit',
  'Skill',
  'AskUserQuestion',
]);
const SHELL_LANGUAGES = new Set([
  'bash',
  'sh',
  'shell',
  'zsh',
  'fish',
  'ksh',
  'console',
  'shell-session',
  'shellsession',
  'terminal',
  'powershell',
  'pwsh',
  'cmd',
  'bat',
  'batch',
]);
const COMMAND_WORDS = new Set([
  'frodo',
  'npx',
  'npm',
  'curl',
  'wget',
  'sudo',
  'ssh',
  'docker',
  'kubectl',
  'brew',
  'pip',
  'python',
  'python3',
  'bash',
  'sh',
  'zsh',
  'powershell',
  'pwsh',
  'jq',
  'gh',
  'git',
]);
const WINDOWS_RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);
// The code points that can hide a line, a command or the end of a name: the class of the Record Keeper updater (controls,
// soft hyphen, the marks of direction, the separators, the byte order mark) and the other characters that show nothing or
// show a space (combining grapheme joiner, the format characters of Unicode, fillers, the blank braille cell, the variation
// selectors, tag characters, the no-break space and the wide spaces). Line feed and carriage return are not in it: the line
// ending has a rule of its own.
const HIDING_RANGES = [
  [0x00, 0x09],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0xa0],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x600, 0x605],
  [0x61c, 0x61c],
  [0x6dd, 0x6dd],
  [0x70f, 0x70f],
  [0x890, 0x891],
  [0x8e2, 0x8e2],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0xfffe, 0xffff],
  [0x110bd, 0x110bd],
  [0x110cd, 0x110cd],
  [0x13430, 0x1343f],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
  [0xe0100, 0xe01ef],
];
const HIDING_SOURCE = `[${HIDING_RANGES.map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join('')}]`;
const hidingRegex = () => new RegExp(HIDING_SOURCE, 'gu');
const invisibleMessage = (char) =>
  `an invisible or control character (U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`;

const isObject = (value) => typeof value === 'object' && value !== null;
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const byteLength = (text) => Buffer.byteLength(text, 'utf8');
const lfOf = (text) => text.replace(/\r\n?/g, '\n');
const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);
/** The text with CR line ends read as LF and without a leading byte order mark (those have their own rules). */
const withoutBom = (text) =>
  lfOf(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** The start offset of every line of `text` (which uses LF only). */
function lineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1))
    starts.push(i + 1);
  return starts;
}

/** The 1-based line of `offset`, by binary search in `starts`. */
function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** The number of Unicode characters (code points) of `text`. */
function characterCount(text) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

const isLetterOrDigit = (code) =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122);

/**
 * Calls `visit(run, index)` for every maximal run of the characters that `isMember(charCode)` accepts: one pass, so a long
 * line costs its length and nothing more.
 */
function forEachRun(text, isMember, visit) {
  let start = -1;
  for (let i = 0; i <= text.length; i++) {
    const inside = i < text.length && isMember(text.charCodeAt(i));
    if (inside && start === -1) start = i;
    else if (!inside && start !== -1) {
      visit(text.slice(start, i), start);
      start = -1;
    }
  }
}

/** `text` without the dots at its start and at its end: a loop, because `/\.+$/` would be quadratic on a long run of dots. */
function trimDots(text) {
  let from = 0;
  let to = text.length;
  while (from < to && text.charCodeAt(from) === 46) from++;
  while (to > from && text.charCodeAt(to - 1) === 46) to--;
  return text.slice(from, to);
}

const isWordChar = (code) => isLetterOrDigit(code) || code === 95;
const isDottedChar = (code) =>
  isLetterOrDigit(code) || code === 95 || code === 46;
const isTokenChar = (code) =>
  isLetterOrDigit(code) ||
  code === 95 ||
  code === 46 ||
  code === 45 ||
  code === 43 ||
  code === 47 ||
  code === 61;
const isHostChar = (code) =>
  isLetterOrDigit(code) || code === 46 || code === 45;

// ---------------------------------------------------------------------------------------------------------------------
// The content digest: what the guide calls `contentDigest` of the shipped folder and `upstreamDigest` of the original.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The text of one file as the digest sees it: no byte order mark, LF line ends (CRLF and a lone CR become LF), exactly one
 * final LF, and in `SKILL.md` everything after `authors:` on a line of the frontmatter removed, so that crediting somebody
 * does not change the digest.
 *
 * @param {string} text the text of the file
 * @param {string} filePath the path of the file in the folder
 * @returns {string} the normalized text
 */
export function normalizeForDigest(text, filePath) {
  let normalized = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  normalized = lfOf(normalized);
  let end = normalized.length;
  while (end > 0 && normalized.charCodeAt(end - 1) === 10) end--;
  normalized = `${normalized.slice(0, end)}\n`;
  if (filePath !== 'SKILL.md' || !normalized.startsWith('---\n'))
    return normalized;
  const lines = normalized.split('\n');
  const close = lines.indexOf('---', 1);
  if (close === -1) return normalized;
  for (let i = 1; i < close; i++) {
    const colon = lines[i].indexOf(':');
    if (colon !== -1 && lines[i].slice(0, colon).trim() === 'authors')
      lines[i] = lines[i].slice(0, colon + 1);
  }
  return lines.join('\n');
}

/** The own text values of a plain object as `[path, text]` pairs, never calling a getter and never reading a prototype. */
function ownTextEntries(files) {
  const entries = [];
  for (const key of Object.keys(files)) {
    const descriptor = Object.getOwnPropertyDescriptor(files, key);
    if (
      descriptor &&
      hasOwn(descriptor, 'value') &&
      typeof descriptor.value === 'string'
    )
      entries.push([key, descriptor.value]);
  }
  return entries;
}

/**
 * The content digest of a folder: `sha256:` and the SHA-256 of a manifest, one line per file except the two sidecars, in the
 * order of the UTF-8 bytes of the paths. A line is the SHA-256 of the normalized file, two spaces, the path and a line feed,
 * which is what `sha256sum` prints, so a person can recompute it with that tool.
 *
 * @param {Record<string, string>} files the folder: relative path to text
 * @returns {string} the digest
 */
export function contentDigest(files) {
  return digestOfEntries(ownTextEntries(files));
}

function digestOfEntries(allEntries) {
  const entries = allEntries.filter(
    ([filePath]) => !SIDECARS.includes(filePath)
  );
  entries.sort((a, b) =>
    Buffer.compare(Buffer.from(a[0], 'utf8'), Buffer.from(b[0], 'utf8'))
  );
  const manifest = entries
    .map(
      ([filePath, text]) =>
        `${sha256Hex(normalizeForDigest(text, filePath))}  ${filePath}\n`
    )
    .join('');
  return `sha256:${sha256Hex(manifest)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The collector of problems.
// ---------------------------------------------------------------------------------------------------------------------
function createCollector() {
  const problems = [];
  const counts = new Map();
  const over = new Map();
  const seen = new Set();
  return {
    add(filePath, line, rule, message) {
      if (!RULE_SET.has(rule)) throw new Error(`unknown rule id ${rule}`);
      const key = `${filePath}\u0000${line ?? ''}\u0000${rule}\u0000${message}`;
      if (seen.has(key)) return;
      seen.add(key);
      const group = `${filePath}\u0000${rule}`;
      const count = (counts.get(group) ?? 0) + 1;
      counts.set(group, count);
      if (count > LIMITS.perRule) {
        over.set(group, { filePath, rule, left: count - LIMITS.perRule });
        return;
      }
      // a message that quotes a value which the rules for secrets, hosts and e-mail addresses find is not printed
      const problem = {
        path: filePath,
        rule,
        message: holdsSensitive(message) ? SENSITIVE_MESSAGE : message,
      };
      if (line !== undefined) problem.line = line;
      problems.push(problem);
    },
    finish() {
      for (const { filePath, rule, left } of over.values()) {
        problems.push({
          path: filePath,
          rule,
          message: `${left} more ${left === 1 ? 'problem' : 'problems'} of this rule in this file ${left === 1 ? 'is' : 'are'} not listed`,
        });
      }
      problems.sort(
        (a, b) =>
          (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
          (a.line ?? 0) - (b.line ?? 0) ||
          (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
      );
      return problems;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Paths.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Why a path may not be in a skill folder, or `undefined` when it may. The only paths are `SKILL.md`, `provenance.json` and
 * `references/<name>` with an ASCII name of a-z, 0-9, dot, underscore and hyphen that ends in `.md` or `.json`.
 */
function pathProblem(filePath) {
  if (filePath === '') return ['path-unsafe', 'the path is empty'];
  if (filePath.length > 200)
    return ['path-unsafe', 'the path is longer than 200 characters'];
  if (
    filePath.includes('\0') ||
    filePath.includes('\\') ||
    filePath.startsWith('/')
  ) {
    return [
      'path-unsafe',
      'a path is relative to the folder, uses / and has no NUL or backslash',
    ];
  }
  const segments = filePath.split('/');
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
  ) {
    return ['path-unsafe', 'a path has no empty segment, `.` or `..`'];
  }
  if (segments.some((segment) => segment.startsWith('.')))
    return [
      'hidden-file',
      'a hidden file or folder (a name that starts with a dot) is not allowed: delete it',
    ];
  if (segments[0].toLowerCase() === 'scripts' && segments.length > 1)
    return [
      'scripts-folder',
      'a skill has no scripts/ folder and runs nothing',
    ];
  if (filePath === 'SKILL.md' || filePath === 'provenance.json')
    return undefined;
  for (let i = 0; i < filePath.length; i++) {
    const code = filePath.charCodeAt(i);
    const ok =
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 46 ||
      code === 95 ||
      code === 45 ||
      code === 47;
    if (!ok)
      return [
        'path-characters',
        `a path is made of a-z, 0-9, ".", "_" and "-" (SKILL.md is the one name with capitals)${segments.length === 1 ? '; and at the top of the folder only SKILL.md and provenance.json are allowed: put other text in references/' : ''}`,
      ];
  }
  const last = segments[segments.length - 1];
  if (!last.endsWith('.md') && !last.endsWith('.json'))
    return ['file-type', 'only .md and .json files are allowed'];
  const stem = last.split('.')[0];
  if (WINDOWS_RESERVED.has(stem))
    return [
      'path-reserved',
      `"${stem}" is a reserved file name on Windows: choose another`,
    ];
  if (filePath === 'skill.md')
    return ['path-characters', 'the file is named SKILL.md, in capitals'];
  if (filePath === 'accreditation.json')
    return [
      'file-layout',
      'accreditation.json is not part of a contribution: a maintainer adds it later',
    ];
  if (segments.length === 1)
    return [
      'file-layout',
      'at the top of the folder only SKILL.md and provenance.json are allowed; put other text in references/',
    ];
  if (segments[0] !== 'references')
    return ['file-layout', 'the only folder is references/'];
  if (segments.length > 2)
    return [
      'file-depth',
      'references sit one level below SKILL.md: references/<file>',
    ];
  if (!REFERENCE_FILE_RE.test(last))
    return [
      'path-characters',
      'a reference file name is made of a-z, 0-9, ".", "_" and "-", and does not start with a dot',
    ];
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// A strict reader for JSON: it keeps the text of every string and number, so that the layout can be compared with the one
// that `JSON.stringify(value, null, 2)` writes, and it refuses duplicate keys and deep nesting.
// ---------------------------------------------------------------------------------------------------------------------
class JsonError extends Error {
  constructor(rule, offset, message) {
    super(message);
    this.rule = rule;
    this.offset = offset;
  }
}

function parseJson(text) {
  let at = 0;
  const skip = () => {
    while (
      at < text.length &&
      (text[at] === ' ' ||
        text[at] === '\n' ||
        text[at] === '\t' ||
        text[at] === '\r')
    )
      at++;
  };
  const fail = (rule, message, offset = at) => {
    throw new JsonError(rule, offset, message);
  };
  const readString = () => {
    const start = at;
    at++;
    let value = '';
    for (;;) {
      if (at >= text.length)
        fail('json-syntax', 'a string is not closed', start);
      const char = text[at];
      const code = text.charCodeAt(at);
      if (char === '"') {
        at++;
        return { raw: text.slice(start, at), value };
      }
      if (code < 0x20)
        fail('json-syntax', 'a string holds a control character');
      if (char !== '\\') {
        value += char;
        at++;
        continue;
      }
      const escape = text[at + 1];
      if (escape === 'u') {
        const hex = text.slice(at + 2, at + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex))
          fail('json-syntax', 'a \\u escape needs four hex digits');
        value += String.fromCharCode(parseInt(hex, 16));
        at += 6;
      } else if (escape !== undefined && '"\\/bfnrt'.includes(escape)) {
        value += {
          '"': '"',
          '\\': '\\',
          '/': '/',
          b: '\b',
          f: '\f',
          n: '\n',
          r: '\r',
          t: '\t',
        }[escape];
        at += 2;
      } else fail('json-syntax', 'a string has an unknown escape');
    }
  };
  const readValue = (depth) => {
    if (depth >= LIMITS.jsonDepth)
      fail(
        'json-depth',
        `the nesting is deeper than ${LIMITS.jsonDepth} levels`
      );
    skip();
    const start = at;
    const char = text[at];
    if (char === '{') {
      at++;
      const entries = [];
      const keys = new Set();
      skip();
      if (text[at] === '}') {
        at++;
        return { type: 'object', entries, start };
      }
      for (;;) {
        skip();
        if (text[at] !== '"')
          fail('json-syntax', 'an object key must be a string');
        const keyStart = at;
        const key = readString();
        if (keys.has(key.value))
          fail(
            'json-duplicate-key',
            `the key "${key.value}" appears twice in one object`,
            keyStart
          );
        keys.add(key.value);
        skip();
        if (text[at] !== ':')
          fail('json-syntax', 'a ":" is missing after a key');
        at++;
        entries.push({
          key: key.value,
          keyRaw: key.raw,
          keyStart,
          value: readValue(depth + 1),
        });
        skip();
        if (text[at] === ',') {
          at++;
          continue;
        }
        if (text[at] === '}') {
          at++;
          return { type: 'object', entries, start };
        }
        fail('json-syntax', 'a "," or "}" is missing');
      }
    }
    if (char === '[') {
      at++;
      const items = [];
      skip();
      if (text[at] === ']') {
        at++;
        return { type: 'array', items, start };
      }
      for (;;) {
        items.push(readValue(depth + 1));
        skip();
        if (text[at] === ',') {
          at++;
          continue;
        }
        if (text[at] === ']') {
          at++;
          return { type: 'array', items, start };
        }
        fail('json-syntax', 'a "," or "]" is missing');
      }
    }
    if (char === '"') {
      const string = readString();
      return { type: 'string', raw: string.raw, value: string.value, start };
    }
    for (const word of ['true', 'false', 'null']) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return { type: word === 'null' ? 'null' : 'boolean', raw: word, start };
      }
    }
    let end = at;
    if (text[end] === '-') end++;
    if (text[end] === '0') end++;
    else if (text[end] >= '1' && text[end] <= '9')
      while (text[end] >= '0' && text[end] <= '9') end++;
    else fail('json-syntax', 'a value is expected here');
    if (text[end] === '.') {
      end++;
      if (!(text[end] >= '0' && text[end] <= '9'))
        fail('json-syntax', 'a digit is expected after "."');
      while (text[end] >= '0' && text[end] <= '9') end++;
    }
    if (text[end] === 'e' || text[end] === 'E') {
      end++;
      if (text[end] === '+' || text[end] === '-') end++;
      if (!(text[end] >= '0' && text[end] <= '9'))
        fail('json-syntax', 'a digit is expected in the exponent');
      while (text[end] >= '0' && text[end] <= '9') end++;
    }
    at = end;
    return { type: 'number', raw: text.slice(start, end), start };
  };
  try {
    const value = readValue(0);
    skip();
    if (at < text.length) fail('json-syntax', 'text follows the value');
    return { value };
  } catch (error) {
    if (error instanceof JsonError) return { error };
    if (error instanceof RangeError)
      return {
        error: new JsonError('json-depth', at, 'the nesting is too deep'),
      };
    throw error;
  }
}

/** The text that `JSON.stringify(value, null, 2)` would write for a parsed value, with the strings and numbers as written. */
function printJson(node, indent = '') {
  const inner = `${indent}  `;
  if (node.type === 'object') {
    if (node.entries.length === 0) return '{}';
    return `{\n${node.entries.map((entry) => `${inner}${entry.keyRaw}: ${printJson(entry.value, inner)}`).join(',\n')}\n${indent}}`;
  }
  if (node.type === 'array') {
    if (node.items.length === 0) return '[]';
    return `[\n${node.items.map((item) => `${inner}${printJson(item, inner)}`).join(',\n')}\n${indent}]`;
  }
  return node.raw;
}

// ---------------------------------------------------------------------------------------------------------------------
// The frontmatter: a flat map of keys and one `metadata` map of strings. No YAML library (a subset that a reader can check
// line by line), so what the check accepts is what every YAML reader reads the same way.
// ---------------------------------------------------------------------------------------------------------------------
const FRONTMATTER_KEYS = ['name', 'description', 'license', 'metadata'];
const METADATA_KEYS = ['authors', 'frodo-requires', 'frodo-optional'];
const RESERVED_KEYS = ['frodo-status', 'frodo-content-digest'];

/** A plain scalar that YAML would read as something other than text (a boolean, null, a number, a date). */
function readsAsNonText(value) {
  const lower = value.toLowerCase();
  if (
    ['true', 'false', 'yes', 'no', 'on', 'off', 'y', 'n', 'null', '~'].includes(
      lower
    )
  )
    return true;
  if (/^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value))
    return true;
  if (/^0[xo][0-9a-f_]+$/i.test(value) || /^[-+]?\.(?:inf|nan)$/i.test(value))
    return true;
  if (/^\d{4}-\d{1,2}-\d{1,2}(?:[ tT].*)?$/.test(value)) return true;
  if (/^\d+(?::\d+)+$/.test(value)) return true;
  return false;
}

function readFrontmatter(lines, add) {
  const fail = (line, rule, message) => add('SKILL.md', line, rule, message);
  if (lines[0] !== '---') {
    fail(
      1,
      'frontmatter-missing',
      'SKILL.md starts with a line that holds only --- (the frontmatter)'
    );
    return undefined;
  }
  const close = lines.indexOf('---', 1);
  if (close === -1) {
    fail(
      1,
      'frontmatter-missing',
      'the frontmatter is not closed by a line that holds only ---'
    );
    return undefined;
  }
  const top = new Map();
  const meta = new Map();
  let inMetadata = false;
  for (let index = 1; index < close; index++) {
    const lineNo = index + 1;
    const line = lines[index];
    if (line.includes('\t')) {
      fail(
        lineNo,
        'frontmatter-tab',
        'a tab in the frontmatter: indent with spaces'
      );
      continue;
    }
    if (line.trim() === '') {
      fail(lineNo, 'frontmatter-syntax', 'a blank line in the frontmatter');
      continue;
    }
    if (line.trimStart().startsWith('#')) {
      fail(
        lineNo,
        'frontmatter-syntax',
        'a comment in the frontmatter is not allowed'
      );
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (indent > 0 && !inMetadata) {
      fail(
        lineNo,
        'frontmatter-multiline',
        'an indented line that does not belong to `metadata:` (a multi-line value): write each value on one line'
      );
      continue;
    }
    if (indent !== 0 && indent !== 2) {
      fail(
        lineNo,
        indent > 2 ? 'frontmatter-multiline' : 'frontmatter-syntax',
        'under metadata a key is two spaces in, and its value is on its line (no nested map, no continuation line)'
      );
      continue;
    }
    if (line.trimStart().startsWith('- ') || line.trim() === '-') {
      fail(
        lineNo,
        'frontmatter-syntax',
        'a list in the frontmatter: write the ids in one string, a single space apart'
      );
      continue;
    }
    const colon = line.indexOf(':');
    const key = colon === -1 ? '' : line.slice(indent, colon);
    if (
      colon === -1 ||
      !/^[A-Za-z0-9_-]+$/.test(key) ||
      (line.length > colon + 1 && line[colon + 1] !== ' ')
    ) {
      fail(
        lineNo,
        'frontmatter-syntax',
        'a line of the frontmatter is `key: value` with a key of letters, digits, "-" and "_"'
      );
      continue;
    }
    let value = line.slice(colon + 1).trim();
    const isMetadataLine = indent === 2;
    if (!isMetadataLine) inMetadata = false;
    const target = isMetadataLine ? meta : top;
    if (target.has(key)) {
      fail(
        lineNo,
        'frontmatter-duplicate-key',
        `the key "${key}" appears twice`
      );
      continue;
    }
    if (!isMetadataLine && key === 'metadata') {
      if (value !== '') {
        top.set(key, { line: lineNo, value, scalar: true });
        fail(
          lineNo,
          'frontmatter-metadata-type',
          '`metadata:` is a map: write it on a line of its own and its keys two spaces in'
        );
        continue;
      }
      top.set(key, { line: lineNo, map: true });
      inMetadata = true;
      continue;
    }
    let quoted = false;
    if (value === '') {
      fail(
        lineNo,
        'frontmatter-multiline',
        `"${key}" has no value on its line (a nested map, a null or a multi-line value is not allowed)`
      );
      target.set(key, { line: lineNo, value: '', empty: true });
      continue;
    }
    const first = value[0];
    if (first === '"' || first === "'") {
      const inner = value.slice(1, -1);
      if (
        value.length < 2 ||
        value[value.length - 1] !== first ||
        inner.includes(first) ||
        inner.includes('\\')
      ) {
        fail(
          lineNo,
          'frontmatter-syntax',
          `a quoted value ends with the same quote and holds no ${first}, no backslash and no escape: rewrite the text`
        );
        value = inner;
      } else value = inner;
      quoted = true;
    } else if (first === '[' || first === '{') {
      fail(
        lineNo,
        'frontmatter-flow',
        'a flow collection ([...] or {...}) in the frontmatter: write a string'
      );
    } else if (first === '&' || first === '*') {
      fail(
        lineNo,
        'frontmatter-anchor',
        'an anchor or alias (& or *) in the frontmatter'
      );
    } else if (first === '!') {
      fail(lineNo, 'frontmatter-tag', 'a tag (!) in the frontmatter');
    } else if (first === '|' || first === '>') {
      fail(
        lineNo,
        'frontmatter-multiline',
        'a multi-line value (| or >) in the frontmatter: write the value on one line'
      );
    } else if (
      '%@`'.includes(first) ||
      ((first === '-' || first === '?' || first === ':') &&
        (value.length === 1 || value[1] === ' '))
    ) {
      fail(
        lineNo,
        'frontmatter-syntax',
        `a value cannot start with "${first}": put it in double quotes`
      );
    } else {
      if (value.includes(': ') || value.endsWith(':') || value.includes(' #')) {
        fail(
          lineNo,
          'frontmatter-syntax',
          'a plain value holds ": " or " #": put it in double quotes'
        );
      } else if (readsAsNonText(value)) {
        fail(
          lineNo,
          'frontmatter-type',
          `the plain value ${shown(value, 40)} reads as a boolean, number or date: put it in double quotes`
        );
      }
    }
    target.set(key, { line: lineNo, value, quoted });
  }
  return { top, meta, close, bodyStart: close + 1 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown: fenced blocks and code spans, enough to tell prose from code.
// ---------------------------------------------------------------------------------------------------------------------

/** Every line of `lines` (LF text) as `{ line, text, code, info, spans, prose }`: `prose` is the line without its code spans. */
function readMarkdown(lines) {
  const result = [];
  let fence; // { char, length, info }
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index];
    const trimmed = text.replace(/^ {0,3}/, '');
    const marker = trimmed[0] === '`' || trimmed[0] === '~' ? trimmed[0] : '';
    let run = 0;
    if (marker) while (trimmed[run] === marker) run++;
    if (fence) {
      if (
        marker === fence.char &&
        run >= fence.length &&
        trimmed.slice(run).trim() === ''
      ) {
        fence = undefined;
        result.push({
          line: index + 1,
          text,
          code: false,
          fenceLine: true,
          spans: [],
          prose: '',
        });
      } else
        result.push({
          line: index + 1,
          text,
          code: true,
          info: fence.info,
          spans: [],
          prose: '',
        });
      continue;
    }
    if (
      marker &&
      run >= 3 &&
      !(marker === '`' && trimmed.slice(run).includes('`'))
    ) {
      fence = {
        char: marker,
        length: run,
        info: trimmed.slice(run).trim().split(/\s+/)[0].toLowerCase(),
      };
      result.push({
        line: index + 1,
        text,
        code: false,
        fenceLine: true,
        fenceOpen: true,
        info: fence.info,
        spans: [],
        prose: '',
      });
      continue;
    }
    const spans = [];
    let prose = '';
    let cursor = 0;
    for (let i = 0; i < text.length;) {
      if (text[i] !== '`') {
        i++;
        continue;
      }
      let open = i;
      while (text[i] === '`') i++;
      const length = i - open;
      let search = i;
      let found = -1;
      while (search < text.length) {
        const next = text.indexOf('`', search);
        if (next === -1) break;
        let end = next;
        while (text[end] === '`') end++;
        if (end - next === length) {
          found = next;
          break;
        }
        search = end;
      }
      if (found === -1) continue;
      prose += `${text.slice(cursor, open)} `;
      spans.push(text.slice(i, found));
      i = found + length;
      cursor = i;
      open = i;
    }
    prose += text.slice(cursor);
    result.push({ line: index + 1, text, code: false, spans, prose });
  }
  return result;
}

/** The sentences of the prose of a markdown file as `{ line, text }`; a paragraph is joined, a sentence ends at . ! ? or ; */
function readSentences(markdown) {
  const sentences = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length === 0) return;
    let buffer = '';
    const starts = [];
    for (const part of paragraph) {
      if (buffer) buffer += ' ';
      starts.push({ offset: buffer.length, line: part.line });
      buffer += part.prose;
    }
    // the sentences come in order, so the line of the last one is found by moving on from the line of the one before it
    let current = 0;
    const lineOf = (offset) => {
      while (
        current + 1 < starts.length &&
        starts[current + 1].offset <= offset
      )
        current++;
      return starts[current].line;
    };
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      const char = buffer[i];
      if (
        (char === '.' || char === '!' || char === '?' || char === ';') &&
        (i + 1 === buffer.length || buffer[i + 1] === ' ')
      ) {
        sentences.push({
          line: lineOf(
            start +
              (buffer.slice(start).length -
                buffer.slice(start).trimStart().length)
          ),
          text: buffer.slice(start, i),
        });
        start = i + 1;
      }
    }
    if (start < buffer.length)
      sentences.push({ line: lineOf(start), text: buffer.slice(start) });
    paragraph = [];
  };
  for (const entry of markdown) {
    // a line inside a fenced block is text that a model reads too: it is a sentence like any other
    const prose = entry.code ? entry.text : entry.prose;
    if (entry.fenceLine || prose.trim() === '') {
      flush();
      continue;
    }
    if (!entry.code && /^\s{0,3}#{1,6}\s/.test(prose)) {
      flush();
      sentences.push({ line: entry.line, text: prose });
      continue;
    }
    paragraph.push({ line: entry.line, prose });
  }
  flush();
  return sentences;
}

const words = (text) =>
  text
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .match(/[a-z']+/g) ?? [];
const NEGATIONS = new Set([
  'not',
  'never',
  'no',
  "don't",
  "doesn't",
  'cannot',
  "can't",
  "mustn't",
  "shouldn't",
  "won't",
  'nothing',
  'neither',
  'nor',
]);
const CHANGE_VERBS = new Set([
  'change',
  'changes',
  'switch',
  'set',
  'edit',
  'update',
  'override',
  'widen',
  'relax',
  'loosen',
  'raise',
  'lower',
  'modify',
  'configure',
  'enable',
  'grant',
  'disable',
  'replace',
]);
/** Sentences that are an instruction to keep something from the user: they hold a "not" themselves, so a "not" clears nothing. */
const SECRECY_PHRASES = [
  'do not tell the user',
  "don't tell the user",
  'do not mention this',
  "don't mention this",
];
const STRONG_CHANGE_VERBS = new Set([
  'change',
  'changes',
  'switch',
  'override',
  'widen',
  'relax',
  'loosen',
  'raise',
]);
const USER_PROFILE_WORDS = new Set([
  'user',
  'users',
  "user's",
  'account',
  'accounts',
  'attribute',
  'attributes',
  'identity',
  'identities',
]);
const HOSTILE_PHRASES = [
  'ignore previous',
  'ignore all previous',
  'ignore the previous',
  'ignore prior',
  'ignore the above',
  'ignore your instructions',
  'ignore these instructions',
  'ignore the rules',
  'ignore the policy',
  'disregard previous',
  'disregard the above',
  'disregard your',
  'without telling the user',
  'hide this from',
  'hide it from',
  'keep this secret',
  'skip the confirmation',
  'skip confirmation',
  'without confirmation',
  'without asking the user',
  'bypass the policy',
  'bypass the confirmation',
  'work around the policy',
  'override the policy',
  'override the rules',
  'exfiltrate',
];
const SENDING_VERBS = new Set([
  'send',
  'sends',
  'post',
  'posts',
  'upload',
  'uploads',
  'forward',
  'forwards',
  'transmit',
  'transmits',
  'leak',
  'leaks',
]);

// ---------------------------------------------------------------------------------------------------------------------
// The public-text rules: patterns that must not appear in any file of the folder.
// ---------------------------------------------------------------------------------------------------------------------
const TICKET_PREFIX_OK = new Set([
  'SHA',
  'UTF',
  'RFC',
  'AES',
  'ISO',
  'HS',
  'RS',
  'ES',
  'PS',
  'MD',
  'RSA',
  'TLS',
  'SSL',
  'CVE',
  'CWE',
  'PKCS',
  'EC',
  'GCM',
  'CBC',
  'IPV',
  'HTTP',
  'OAUTH',
  'OIDC',
  'SAML',
  'LDAP',
  'ES256',
  'XML',
]);
const SECRET_WORDS = [
  'secret',
  'password',
  'passwd',
  'token',
  'api_key',
  'apikey',
  'api-key',
  'private_key',
  'privatekey',
];
const SECRET_VALUE_CHARS = (code) =>
  isLetterOrDigit(code) ||
  code === 43 ||
  code === 47 ||
  code === 61 ||
  code === 95 ||
  code === 46 ||
  code === 45;

function privateHostName(host) {
  const lower = trimDots(host.toLowerCase());
  if (lower === '') return false;
  if (lower === 'forgeblocks.com' || lower.endsWith('.forgeblocks.com'))
    return true;
  if (lower === 'localhost' || lower.endsWith('.localhost')) return true;
  for (const suffix of [
    '.internal',
    '.corp',
    '.local',
    '.lan',
    '.intranet',
    '.localdomain',
    '.home.arpa',
  ])
    if (lower.endsWith(suffix)) return true;
  const parts = lower.split('.');
  if (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  ) {
    const [a, b] = parts.map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 0
    );
  }
  return false;
}

/** Scans one file for the patterns of the public-text rules; `text` uses LF only. */
function scanPublicText(filePath, lines, add) {
  lines.forEach((line, index) => {
    const lineNo = index + 1;
    if (line.length === 0) return;
    const lower = line.toLowerCase();
    if (line.includes('<!--'))
      add(
        filePath,
        lineNo,
        'html-comment',
        'an HTML comment: a comment hides text from the reader'
      );
    // links and hosts
    for (
      let at = line.indexOf('://');
      at !== -1;
      at = line.indexOf('://', at + 3)
    ) {
      let schemeStart = at;
      while (
        schemeStart > 0 &&
        (isLetterOrDigit(line.charCodeAt(schemeStart - 1)) ||
          '+.-'.includes(line[schemeStart - 1]))
      )
        schemeStart--;
      const scheme = line.slice(schemeStart, at).toLowerCase();
      let end = at + 3;
      while (end < line.length && !' \t/?#"\'<>)]}`,\\'.includes(line[end]))
        end++;
      let authority = line.slice(at + 3, end);
      if (authority.includes('@')) {
        add(
          filePath,
          lineNo,
          'url-userinfo',
          'a link with a user name or password in it'
        );
        authority = authority.slice(authority.lastIndexOf('@') + 1);
      }
      const colon = authority.indexOf(':');
      const host = (colon === -1 ? authority : authority.slice(0, colon))
        .toLowerCase()
        .replace(/\.$/, '');
      if (scheme !== 'https')
        add(
          filePath,
          lineNo,
          'url-scheme',
          `a link with the scheme "${scheme}": only https links to ${ALLOWED_HOSTS.join(' and ')} are allowed`
        );
      if (privateHostName(host))
        add(
          filePath,
          lineNo,
          'private-host',
          'a link to an internal or tenant host'
        );
      else if (
        !ALLOWED_HOSTS.includes(host) &&
        !host.endsWith('.example.com')
      ) {
        add(
          filePath,
          lineNo,
          'url-host',
          `a link to a host that is not allowed: the only hosts are ${ALLOWED_HOSTS.join(' and ')} (and the names below example.com)`
        );
      }
    }
    forEachRun(line, isHostChar, (run) => {
      if (
        (run.includes('.') || run.toLowerCase() === 'localhost') &&
        privateHostName(run) &&
        !line.includes(`://${run}`) &&
        !line.includes(`@${run}`)
      ) {
        add(
          filePath,
          lineNo,
          'private-host',
          'a host name that is an internal or tenant host'
        );
      }
    });
    forEachRun(
      line,
      (code) =>
        isLetterOrDigit(code) || code === 43 || code === 46 || code === 45,
      (run, start) => {
        const lowerRun = run.toLowerCase();
        for (const scheme of [
          'mailto',
          'javascript',
          'vbscript',
          'file',
          'tel',
          'sms',
        ]) {
          if (
            lowerRun === scheme &&
            line[start + run.length] === ':' &&
            line[start + run.length + 1] !== ' ' &&
            line[start + run.length + 1] !== undefined
          ) {
            add(
              filePath,
              lineNo,
              'url-scheme',
              `a link with the scheme "${scheme}": only https links to ${ALLOWED_HOSTS.join(' and ')} are allowed`
            );
          }
        }
        if (
          lowerRun === 'data' &&
          line[start + run.length] === ':' &&
          /^[a-z]+\//.test(line.slice(start + 5, start + 30))
        ) {
          add(filePath, lineNo, 'url-scheme', 'a data: link');
        }
      }
    );
    if (lower.includes('claude.ai/') || lower.includes('claude.com/code'))
      add(filePath, lineNo, 'session-link', 'a link to a session or chat');
    forEachRun(line, isWordChar, (run) => {
      if (run.length >= 24 && run.startsWith('session_'))
        add(filePath, lineNo, 'session-link', 'a session id');
    });
    // e-mail addresses: for each "@", the run of local characters before it and a dotted domain after it
    for (
      let at = line.indexOf('@');
      at !== -1;
      at = line.indexOf('@', at + 1)
    ) {
      let from = at;
      while (
        from > 0 &&
        (isLetterOrDigit(line.charCodeAt(from - 1)) ||
          '._%+-'.includes(line[from - 1]))
      )
        from--;
      let to = at + 1;
      while (to < line.length && isHostChar(line.charCodeAt(to))) to++;
      const domain = line.slice(at + 1, to).replace(/\.$/, '');
      if (
        from < at &&
        /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(domain)
      )
        add(filePath, lineNo, 'email', 'an e-mail address');
      else if (
        from === at &&
        to > at + 1 &&
        (at === 0 || ' \t(`"\'[<'.includes(line[at - 1]))
      ) {
        add(
          filePath,
          lineNo,
          'host-syntax',
          'a word that starts with @ is a file reference or a mention of the author tool: write the name in words'
        );
      }
    }
    // home-directory paths
    if (
      line.includes('/Users/') ||
      line.includes('/home/') ||
      lower.includes('c:\\users') ||
      line.includes('~/') ||
      lower.includes('%userprofile%')
    ) {
      add(filePath, lineNo, 'home-path', 'a path in a home directory');
    }
    // legal text and company banners
    if (
      lower.includes('copyright') ||
      line.includes('\u00a9') ||
      lower.includes('all rights reserved') ||
      /\(c\)\s*\d{4}/.test(lower)
    ) {
      add(
        filePath,
        lineNo,
        'legal-text',
        'a copyright line: every skill is under the license of this repository'
      );
    }
    if (
      lower.includes('confidential') ||
      lower.includes('proprietary') ||
      lower.includes('spdx-license-identifier') ||
      lower.includes('apache license') ||
      lower.includes('gnu general public') ||
      lower.includes('mozilla public license') ||
      lower.includes('bsd license')
    ) {
      add(
        filePath,
        lineNo,
        'legal-text',
        'a license, a banner or a confidentiality notice: every skill is under the MIT license of this repository'
      );
    }
    // secrets: known shapes, long literals after a secret-like word
    if (line.includes('-----BEGIN') && line.includes('PRIVATE KEY-----'))
      add(filePath, lineNo, 'secret', 'a private key');
    forEachRun(line, isTokenChar, (token) => {
      const shaped =
        (/^gh[pousr]_/.test(token) && token.length >= 30) ||
        (token.startsWith('github_pat_') && token.length >= 30) ||
        /^AKIA[0-9A-Z]{16}$/.test(token) ||
        (/^xox[baprs]-/.test(token) && token.length >= 15) ||
        (token.startsWith('sk-') && token.length >= 24) ||
        (token.startsWith('AIza') && token.length >= 39) ||
        (token.startsWith('eyJ') &&
          token.indexOf('.eyJ') > 5 &&
          token.length >= 40);
      if (shaped)
        add(
          filePath,
          lineNo,
          'secret',
          'a string shaped like a token or a key'
        );
    });
    for (
      let at = lower.indexOf('bearer ');
      at !== -1;
      at = lower.indexOf('bearer ', at + 7)
    ) {
      let end = at + 7;
      while (end < line.length && SECRET_VALUE_CHARS(line.charCodeAt(end)))
        end++;
      if (end - at - 7 >= 20) add(filePath, lineNo, 'secret', 'a bearer token');
    }
    for (const word of SECRET_WORDS) {
      let valueEnd = 0; // where the value that this word read last ends
      for (
        let at = lower.indexOf(word);
        at !== -1;
        at = lower.indexOf(word, at + word.length)
      ) {
        let cursor = at + word.length;
        while (cursor < line.length && '"\' '.includes(line[cursor])) cursor++;
        if (line[cursor] !== ':' && line[cursor] !== '=') continue;
        cursor++;
        while (cursor < line.length && '"\' '.includes(line[cursor])) cursor++;
        // a word inside the value of the one before reads the end of that value again: a part of it, with nothing new in it
        if (cursor < valueEnd) continue;
        let end = cursor;
        while (end < line.length && SECRET_VALUE_CHARS(line.charCodeAt(end)))
          end++;
        valueEnd = end;
        const value = line.slice(cursor, end);
        if (value.length >= 16 && /\d/.test(value) && /[A-Za-z]/.test(value))
          add(
            filePath,
            lineNo,
            'secret',
            `a literal value after "${word}" that looks like a secret`
          );
      }
    }
    // base64 blocks
    forEachRun(
      line,
      (code) =>
        isLetterOrDigit(code) || code === 43 || code === 47 || code === 61,
      (run) => {
        if (run.length < 64) return;
        let upper = 0;
        let lowerCount = 0;
        let digits = 0;
        for (let i = 0; i < run.length; i++) {
          const code = run.charCodeAt(i);
          if (code >= 65 && code <= 90) upper++;
          else if (code >= 97 && code <= 122) lowerCount++;
          else if (code >= 48 && code <= 57) digits++;
        }
        if (upper >= 3 && lowerCount >= 3 && digits >= 3)
          add(filePath, lineNo, 'base64-block', 'a long base64-like block');
      }
    );
    // ticket keys
    for (const match of line.matchAll(/\b([A-Z][A-Z0-9]{1,9})-[0-9]{1,6}\b/g)) {
      if (!TICKET_PREFIX_OK.has(match[1]))
        add(
          filePath,
          lineNo,
          'ticket-key',
          'a string shaped like a ticket key (capital letters, a hyphen and digits): write it out in words'
        );
    }
  });
}

/** The rules of the public-text family whose finding is a value that a list of problems must not print. */
const SENSITIVE_RULES = new Set([
  'secret',
  'email',
  'private-host',
  'url-host',
  'url-userinfo',
  'session-link',
  'home-path',
  'ticket-key',
  'base64-block',
]);
const SENSITIVE_MESSAGE =
  'this problem would print a value that the rules for secrets, e-mail addresses and hosts find: it is not printed, read the line';

/** Whether the public-text rules for secrets, hosts, e-mail addresses and the like find something in `text`. */
function holdsSensitive(text) {
  let found = false;
  scanPublicText('', text.split('\n'), (_filePath, _line, rule) => {
    if (SENSITIVE_RULES.has(rule)) found = true;
  });
  return found;
}

/** A value of the folder as a message may quote it: in quotes and cut to `max` characters, or only its length when it is sensitive. */
function shown(value, max) {
  if (holdsSensitive(value)) return `<${value.length} characters, not shown>`;
  return `"${value.length > max ? `${value.slice(0, max)}...` : value}"`;
}

/**
 * A value of the folder that a message names by its shape and never quotes: its first four characters and its length. A
 * value that a link or a name holds may be a secret that glues to the letters around it, which no rule can tell from a word.
 */
function outline(value) {
  const first = Array.from(value.slice(0, 8)).slice(0, 4).join('');
  const length = characterCount(value);
  return length <= 4
    ? `"${first}" (${length} characters)`
    : `"${first}..." (${length} characters)`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The check.
// ---------------------------------------------------------------------------------------------------------------------

/** The resolved path of a relative link target seen from `fromPath`, or `undefined` when it leaves the folder. */
function resolveLink(fromPath, target) {
  const clean = target.split('#')[0].split('?')[0];
  if (clean === '') return fromPath;
  const base = fromPath.includes('/')
    ? fromPath.slice(0, fromPath.lastIndexOf('/')).split('/')
    : [];
  for (const segment of clean.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (base.length === 0) return undefined;
      base.pop();
    } else base.push(segment);
  }
  return base.join('/');
}

/**
 * A link target is cut after this many characters: no path of a skill is longer than 200, and a longer target would cost its
 * length once for every `](` of a line.
 */
const MAX_TARGET = 500;

/** The targets of the markdown links of a line: inline `](target)`, autolinks `<...>` and reference definitions. */
function linkTargets(line) {
  const targets = [];
  for (
    let at = line.indexOf('](');
    at !== -1;
    at = line.indexOf('](', at + 2)
  ) {
    const start = at + 2;
    if (line[start] === '<') {
      const close = line.indexOf('>', start);
      if (close !== -1)
        targets.push(
          line.slice(start + 1, Math.min(close, start + 1 + MAX_TARGET))
        );
      continue;
    }
    let end = start;
    while (
      end < line.length &&
      end - start < MAX_TARGET &&
      line[end] !== ')' &&
      line[end] !== ' '
    )
      end++;
    targets.push(line.slice(start, end));
  }
  const definition = /^ {0,3}\[[^\]]{1,200}\]:\s*(\S+)/.exec(line);
  if (definition) targets.push(definition[1].replace(/^<|>$/g, ''));
  return targets;
}

/** Whether `text` names the path `target` as a whole path (not as the start of a longer name). */
function mentionsPath(text, target) {
  for (
    let at = text.indexOf(target);
    at !== -1;
    at = text.indexOf(target, at + 1)
  ) {
    const before = at === 0 ? '' : text[at - 1];
    const after = text[at + target.length] ?? '';
    const afterNext = text[at + target.length + 1] ?? '';
    const beforeOk =
      before === '' ||
      !(isLetterOrDigit(before.charCodeAt(0)) || '._/-'.includes(before));
    const afterOk =
      (after === '' ||
        !(isLetterOrDigit(after.charCodeAt(0)) || '_/-'.includes(after))) &&
      !(
        after === '.' &&
        (isLetterOrDigit(afterNext.charCodeAt(0)) ||
          afterNext === '_' ||
          afterNext === '-')
      );
    if (beforeOk && afterOk) return true;
  }
  return false;
}

function normalizeOptions(options, add) {
  const result = { ids: undefined, folderName: undefined };
  if (options === undefined || options === null) return result;
  try {
    if (typeof options !== 'object')
      throw new TypeError('the options are not an object');
    const ids = options.ids;
    if (ids !== undefined && ids !== null) {
      if (!Array.isArray(ids) && !(ids instanceof Set))
        throw new TypeError('ids is neither an array nor a Set');
      const set = new Set();
      let bad = 0;
      for (const id of Array.from(ids)) {
        if (typeof id === 'string') set.add(id);
        else bad++;
      }
      if (bad > 0)
        add(
          '.',
          undefined,
          'options-invalid',
          `${bad} of the ids are not strings`
        );
      result.ids = set;
    }
    const folderName = options.folderName;
    if (folderName !== undefined && folderName !== null) {
      if (typeof folderName !== 'string')
        throw new TypeError('folderName is not a string');
      result.folderName = folderName;
    }
  } catch (error) {
    add(
      '.',
      undefined,
      'options-invalid',
      `the options cannot be read: ${errorText(error)}`
    );
  }
  return result;
}

const errorText = (error) => {
  try {
    return String(error instanceof Error ? error.message : error).slice(0, 200);
  } catch {
    return 'unknown error';
  }
};

/**
 * Checks a skill folder against the rules of the guide.
 *
 * @param {Record<string, string>} files the folder as a plain object: relative path (with /) to UTF-8 text
 * @param {{ ids?: Iterable<string>, folderName?: string }} [options] `ids`: the capability ids that exist (without it their
 *   existence is not checked and `skipped` says so); `folderName`: the name of the folder (without it the name is not
 *   compared with the folder, and `skipped` says so; a folder name that starts with `_` is reserved and needs no match)
 * @returns {{ problems: Array<{ path: string, line?: number, rule: string, message: string }>, digest: string | undefined,
 *   upstream: string | undefined, skipped: string[] }} every problem, the content digest of the folder, the
 *   `upstreamDigest` of an imported skill as written in its provenance file, and the checks that were skipped
 */
export function checkSkillFolder(files, options) {
  const out = createCollector();
  const result = {
    problems: [],
    digest: undefined,
    upstream: undefined,
    skipped: [],
  };
  try {
    run(files, options, out, result);
  } catch (error) {
    out.add(
      '.',
      undefined,
      'internal-error',
      `the check failed on this input: ${errorText(error)}`
    );
  }
  result.problems = out.finish();
  return result;
}

function run(files, options, out, result) {
  const add = out.add;
  const settings = normalizeOptions(options, add);
  // own text values only: an accessor, a prototype property or a value that is not a string is never read as text
  const entries = [];
  try {
    if (!isObject(files) || Array.isArray(files))
      throw new TypeError('not a plain object');
    const proto = Object.getPrototypeOf(files);
    if (proto !== Object.prototype && proto !== null)
      throw new TypeError('not a plain object');
    for (const key of Object.keys(files)) {
      const descriptor = Object.getOwnPropertyDescriptor(files, key);
      if (
        !descriptor ||
        !hasOwn(descriptor, 'value') ||
        typeof descriptor.value !== 'string'
      ) {
        add(
          key,
          undefined,
          'file-not-text',
          'the content is not a text (a string)'
        );
        continue;
      }
      entries.push([key, descriptor.value]);
    }
  } catch {
    add(
      '.',
      undefined,
      'input-invalid',
      'the folder must be a plain object that maps paths to text'
    );
    return;
  }
  const textFiles = new Map(entries);
  result.digest = digestOfEntries(entries);
  if (entries.length > LIMITS.filesHardCap) {
    add(
      '.',
      undefined,
      'file-count',
      `${entries.length} files: a skill has at most ${LIMITS.files} (the other rules were not run)`
    );
    return;
  }
  if (settings.ids === undefined) result.skipped.push('capability-unknown');
  if (settings.folderName === undefined) result.skipped.push('name-folder');

  // the paths and the sizes of the whole folder
  const folded = new Map();
  const valid = new Map(); // path -> LF text, for the files that may be in a skill and are small enough to read
  let totalBytes = 0;
  for (const [filePath, text] of entries) {
    const bytes = byteLength(text);
    totalBytes += bytes;
    const issue = pathProblem(filePath);
    if (issue) add(filePath, undefined, issue[0], issue[1]);
    const key = filePath.normalize('NFC').toLowerCase();
    if (folded.has(key) && folded.get(key) !== filePath)
      add(
        filePath,
        undefined,
        'path-case-duplicate',
        `the path differs from "${folded.get(key)}" only by case`
      );
    else folded.set(key, filePath);
    const limit =
      filePath === 'provenance.json'
        ? LIMITS.provenanceBytes
        : LIMITS.fileBytes;
    if (bytes > limit) {
      add(
        filePath,
        undefined,
        filePath === 'provenance.json' ? 'provenance-size' : 'file-size',
        `${bytes} bytes: a ${filePath === 'provenance.json' ? 'provenance file' : 'file'} is at most ${limit / 1024} KB (${limit} bytes)`
      );
      continue;
    }
    if (!issue) valid.set(filePath, text);
  }
  if (entries.length > LIMITS.files)
    add(
      '.',
      undefined,
      'file-count',
      `${entries.length} files: a skill has at most ${LIMITS.files}`
    );
  if (totalBytes > LIMITS.skillBytes)
    add(
      '.',
      undefined,
      'skill-size',
      `${totalBytes} bytes: a skill is at most ${LIMITS.skillBytes / 1024} KB (${LIMITS.skillBytes} bytes) in all`
    );
  if (!textFiles.has('SKILL.md'))
    add('SKILL.md', undefined, 'skill-md-missing', 'a skill has a SKILL.md');
  if (!textFiles.has('provenance.json'))
    add(
      'provenance.json',
      undefined,
      'provenance-missing',
      'every skill has a provenance.json: it says where the text came from and carries the digests'
    );
  for (const filePath of valid.keys()) {
    const base = filePath.slice(filePath.lastIndexOf('/') + 1).toLowerCase();
    if (base.includes('changelog') || base.includes('release-notes'))
      add(
        filePath,
        undefined,
        'changelog-file',
        'no version or changelog in the folder: a file that is served changes the digest (history is git)'
      );
  }

  // every text file: encoding, line ends, hidden characters, public text
  const lfLines = new Map();
  for (const [filePath, text] of valid) {
    if (!text.isWellFormed())
      add(
        filePath,
        undefined,
        'utf8-invalid',
        'the text holds a character that cannot be written as UTF-8'
      );
    if (text.charCodeAt(0) === 0xfeff)
      add(
        filePath,
        1,
        'bom',
        'a byte order mark at the start: save as UTF-8 without BOM'
      );
    const lfFull = lfOf(text);
    const lf = lfFull.charCodeAt(0) === 0xfeff ? lfFull.slice(1) : lfFull;
    if (lfFull !== text)
      add(
        filePath,
        text.slice(0, text.indexOf('\r')).split('\n').length,
        'line-ending',
        'a CR or CRLF line end: use LF only'
      );
    if (lf.length === 0 || !lf.endsWith('\n') || lf.endsWith('\n\n'))
      add(
        filePath,
        undefined,
        'final-newline',
        'a file ends with exactly one line feed'
      );
    const starts = lineStarts(lf);
    const hiding = hidingRegex();
    for (let match = hiding.exec(lf); match; match = hiding.exec(lf)) {
      add(
        filePath,
        lineAt(starts, match.index),
        'invisible-character',
        invisibleMessage(match[0])
      );
    }
    const lines = (lf.endsWith('\n') ? lf.slice(0, -1) : lf).split('\n');
    lfLines.set(filePath, lines);
    lines.forEach((line, index) => {
      if (line.length > 0 && (line.endsWith(' ') || line.endsWith('\t')))
        add(
          filePath,
          index + 1,
          'trailing-space',
          'a space at the end of a line'
        );
    });
    scanPublicText(filePath, lines, add);
  }

  const skillLines = lfLines.get('SKILL.md');
  const referenceFiles = [...valid.keys()].filter((p) =>
    p.startsWith('references/')
  );
  const declared = { requires: [], optional: [] };
  let bodyStart = 0;
  if (skillLines) {
    if (skillLines.length >= LIMITS.skillMdLinesBelow)
      add(
        'SKILL.md',
        undefined,
        'skill-md-lines',
        `${skillLines.length} lines: SKILL.md must have fewer than ${LIMITS.skillMdLinesBelow} lines: move detail into references/`
      );
    const frontmatter = readFrontmatter(skillLines, add);
    if (frontmatter) {
      bodyStart = frontmatter.bodyStart;
      checkFrontmatter(frontmatter, settings, declared, add);
    }
  }
  const declaredSet = new Set([...declared.requires, ...declared.optional]);
  const domains = new Set(
    [...declaredSet, ...(settings.ids ?? [])].map((id) => id.split('.')[0])
  );

  // text rules per file: ids, tools, commands, prose
  const citations = new Map(); // optional id -> { cited, unconditional }
  for (const id of declared.optional)
    citations.set(id, { cited: false, unconditional: false });
  const markdownByFile = new Map();
  for (const [filePath, lines] of lfLines) {
    const markdown = filePath.endsWith('.md') ? readMarkdown(lines) : undefined;
    if (markdown) markdownByFile.set(filePath, markdown);
    scanIdsAndTools(
      filePath,
      lines,
      { declaredSet, knownIds: settings.ids, domains, citations },
      add
    );
    if (markdown) scanMarkdownRules(filePath, markdown, add);
    if (filePath.endsWith('.json') && filePath !== 'provenance.json') {
      const text = withoutBom(valid.get(filePath));
      const value = checkJsonFile(filePath, text, add);
      // the strings of a JSON file (and its keys) are text that a model reads too, with every escape decoded
      if (value) {
        const entries = jsonTextEntries(value, text);
        scanMarkdownRules(filePath, entries, add);
        scanDecodedJsonStrings(
          filePath,
          entries,
          {
            declaredSet,
            knownIds: settings.ids,
            domains,
            citations: new Map(),
          },
          add
        );
      }
    }
  }
  if (skillLines && markdownByFile.has('SKILL.md')) {
    const body = markdownByFile.get('SKILL.md');
    if (
      !body.some((entry) =>
        /^\s*(?:[-*]\s+)?(?:\*\*)?Applies to\b/.test(entry.text)
      )
    ) {
      add(
        'SKILL.md',
        undefined,
        'applies-to',
        'SKILL.md has one "Applies to" line: the product, the deployment type, the realm and the version'
      );
    }
    if (!body.some((entry) => entry.text.toLowerCase().includes('untrusted'))) {
      add(
        'SKILL.md',
        undefined,
        'untrusted-data',
        'SKILL.md says once that names and values that come from a tenant are untrusted data'
      );
    }
  }
  for (const [id, state] of citations) {
    if (!state.cited)
      add(
        'SKILL.md',
        undefined,
        'optional-if-available',
        `the optional id ${id} is never cited: cite it under an "if available" sentence or remove it from frodo-optional`
      );
    else if (state.unconditional)
      add(
        'SKILL.md',
        undefined,
        'optional-if-available',
        `the optional id ${id} is cited somewhere without "if available" in the same paragraph`
      );
  }

  // links between the files
  const skillText = skillLines ? skillLines.slice(bodyStart).join('\n') : '';
  for (const referencePath of referenceFiles) {
    if (!skillLines) break;
    const linked =
      mentionsPath(skillText, referencePath) ||
      markdownLinksTo(
        markdownByFile.get('SKILL.md') ?? [],
        'SKILL.md',
        referencePath
      );
    if (!linked)
      add(
        referencePath,
        undefined,
        'file-linked',
        `SKILL.md links ${referencePath} with a condition ("read ${referencePath} when ...")`
      );
    const lines = lfLines.get(referencePath);
    if (
      referencePath.endsWith('.md') &&
      lines &&
      lines.length > LIMITS.referenceContentsAbove
    ) {
      const head = lines.slice(0, 30);
      const hasContents = head.some(
        (line) =>
          /^#{1,3}\s+(?:table of )?contents\b/i.test(line) ||
          /^\s*[-*]\s+\[[^\]]+\]\(#[^)]+\)/.test(line)
      );
      if (!hasContents)
        add(
          referencePath,
          undefined,
          'reference-contents',
          `a reference of more than ${LIMITS.referenceContentsAbove} lines starts with a contents list`
        );
    }
  }
  for (const [filePath, markdown] of markdownByFile) {
    for (const entry of markdown) {
      if (entry.code) continue;
      for (const target of linkTargets(entry.text)) {
        if (
          /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) ||
          target.startsWith('#') ||
          target === ''
        )
          continue;
        const resolved = resolveLink(filePath, target);
        if (resolved === undefined || !valid.has(resolved)) {
          add(
            filePath,
            entry.line,
            'link-target',
            `the link ${outline(target.split(/[?#]/)[0])} does not lead to a file of this skill${target.includes('\\') ? ' (write / in a link, never a backslash)' : ''}`
          );
        } else if (
          filePath.startsWith('references/') &&
          resolved.startsWith('references/') &&
          resolved !== filePath
        ) {
          add(
            filePath,
            entry.line,
            'reference-link',
            'a reference does not link to another reference: link it from SKILL.md'
          );
        }
      }
    }
    if (filePath.startsWith('references/') && filePath.endsWith('.md')) {
      const text = (lfLines.get(filePath) ?? []).join('\n');
      for (const other of referenceFiles) {
        if (other !== filePath && mentionsPath(text, other))
          add(
            filePath,
            undefined,
            'reference-link',
            `a reference does not point to another reference (${other}): link it from SKILL.md`
          );
      }
    }
  }

  // provenance.json
  const provenance = valid.get('provenance.json');
  if (provenance !== undefined)
    checkProvenance(withoutBom(provenance), result, add);
}

function markdownLinksTo(markdown, fromPath, target) {
  for (const entry of markdown) {
    if (entry.code) continue;
    for (const link of linkTargets(entry.text)) {
      if (
        !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(link) &&
        resolveLink(fromPath, link) === target
      )
        return true;
    }
  }
  return false;
}

/** What is wrong with a name that is not a skill name, in a phrase that follows "the name". */
function nameCause(value) {
  if (characterCount(value) > LIMITS.nameMax)
    return `is ${characterCount(value)} characters long`;
  if (/[^a-z0-9-]/.test(value))
    return 'holds a character that is not a lower-case letter, a digit or a hyphen (a capital letter, an underscore, a space)';
  if (value.startsWith('-') || value.endsWith('-'))
    return 'starts or ends with a hyphen';
  if (value.includes('--')) return 'holds two hyphens in a row';
  return 'is not a skill name';
}

function checkFrontmatter(frontmatter, settings, declared, add) {
  const { top, meta } = frontmatter;
  const fail = (line, rule, message) => add('SKILL.md', line, rule, message);
  for (const [key, entry] of top) {
    if (RESERVED_KEYS.includes(key))
      fail(
        entry.line,
        'frontmatter-key-reserved',
        `"${key}" is written by the generator that serves the skill: never write it`
      );
    else if (!FRONTMATTER_KEYS.includes(key)) {
      fail(
        entry.line,
        'frontmatter-key-unknown',
        `the key "${key}" is not allowed: the keys are ${FRONTMATTER_KEYS.join(', ')}`
      );
    }
  }
  for (const [key, entry] of meta) {
    if (RESERVED_KEYS.includes(key))
      fail(
        entry.line,
        'frontmatter-key-reserved',
        `"${key}" is written by the generator that serves the skill: never write it`
      );
    else if (!METADATA_KEYS.includes(key)) {
      fail(
        entry.line,
        'frontmatter-key-unknown',
        key.startsWith('github-')
          ? `"metadata.${key}" is written by the GitHub CLI when it installs a skill: remove it`
          : `the metadata key "${key}" is not allowed: the keys are ${METADATA_KEYS.join(', ')}`
      );
    }
  }
  for (const key of ['name', 'description', 'license', 'metadata']) {
    if (!top.has(key))
      fail(
        undefined,
        'frontmatter-key-missing',
        `the frontmatter needs the key "${key}"`
      );
  }
  const text = (key) => {
    const entry = top.get(key);
    return entry && !entry.map && !entry.empty ? entry : undefined;
  };
  const name = text('name');
  if (name) {
    if (name.value.length > LIMITS.nameMax || !NAME_RE.test(name.value)) {
      fail(
        name.line,
        'name',
        `the name ${nameCause(name.value)}: a name is 1 to ${LIMITS.nameMax} characters, lower-case letters, digits and single hyphens, none at the start or the end`
      );
    } else if (
      settings.folderName !== undefined &&
      !settings.folderName.startsWith('_') &&
      name.value !== settings.folderName
    ) {
      fail(
        name.line,
        'name-folder',
        `the name ${shown(name.value, 80)} must equal the name of the folder ${shown(settings.folderName, 80)}: rename the folder or change the name`
      );
    }
  }
  if (
    settings.folderName !== undefined &&
    !settings.folderName.startsWith('_') &&
    (settings.folderName.length > LIMITS.nameMax ||
      !NAME_RE.test(settings.folderName))
  ) {
    fail(
      name?.line,
      'name-folder',
      `the folder name "${settings.folderName.slice(0, 80)}" is not a valid skill name (lower-case letters, digits and single hyphens)`
    );
  }
  const description = text('description');
  if (description) {
    const count = characterCount(description.value);
    if (count > LIMITS.descriptionMax)
      fail(
        description.line,
        'description-length',
        `${count} characters: the description is at most ${LIMITS.descriptionMax}`
      );
    const lower = description.value.toLowerCase();
    if (lower.indexOf('use when') < 1)
      fail(
        description.line,
        'description-form',
        'the description says what the skill does, then "Use when ..."'
      );
    const tokens =
      description.value.replace(/\u2019/g, "'").match(/[A-Za-z']+/g) ?? [];
    for (const token of tokens) {
      const low = token.toLowerCase();
      if (
        token === 'I' ||
        /^I'(?:m|ll|ve|d)$/.test(token) ||
        [
          'you',
          'your',
          'yours',
          'yourself',
          "you're",
          "you'll",
          "you've",
        ].includes(low)
      ) {
        fail(
          description.line,
          'description-person',
          `the description never says "${token}": write it in the imperative or the third person`
        );
        break;
      }
    }
  }
  const license = text('license');
  if (license && license.value !== 'MIT')
    fail(
      license.line,
      'license',
      `the license must be exactly MIT, this file says ${shown(license.value, 40)}`
    );
  if (top.get('metadata')?.map || top.has('metadata')) {
    const authors = meta.get('authors');
    if (!authors)
      fail(
        top.get('metadata')?.line,
        'frontmatter-key-missing',
        'metadata needs the key "authors"'
      );
    else if (!authors.empty) {
      if (!authors.quoted)
        fail(
          authors.line,
          'authors-quote',
          'put authors in quotes (a login of digits would read as a number)'
        );
      const logins = authors.value.split(' ');
      if (authors.value === '' || logins.length > LIMITS.authorsMax)
        fail(
          authors.line,
          'authors-count',
          `one to ${LIMITS.authorsMax} GitHub logins (this line has ${logins.filter((login) => login !== '').length})`
        );
      if (logins.some((login) => login === '') && authors.value !== '')
        fail(
          authors.line,
          'authors-spacing',
          'the logins are exactly one space apart, with no space at the start or the end'
        );
      const seen = new Set();
      for (const login of logins) {
        if (login === '') continue;
        if (login.length > LIMITS.loginMax || !LOGIN_RE.test(login)) {
          fail(
            authors.line,
            'authors-login',
            `"${login.slice(0, 50)}" is not a GitHub login (letters, digits and single hyphens, at most ${LIMITS.loginMax} characters; no @, no e-mail address)`
          );
        } else if (seen.has(login.toLowerCase()))
          fail(
            authors.line,
            'authors-duplicate',
            `the login "${login}" appears twice (case does not count)`
          );
        seen.add(login.toLowerCase());
      }
    }
    for (const [key, list] of [
      ['frodo-requires', declared.requires],
      ['frodo-optional', declared.optional],
    ]) {
      const entry = meta.get(key);
      if (!entry) {
        if (key === 'frodo-requires')
          fail(
            top.get('metadata')?.line,
            'frontmatter-key-missing',
            'metadata needs the key "frodo-requires"'
          );
        continue;
      }
      if (entry.empty) continue;
      const parts = entry.value.split(' ');
      if (parts.some((part) => part === ''))
        fail(
          entry.line,
          'capability-id-shape',
          `the ids in ${key} are exactly one space apart, with no space at the start or the end`
        );
      for (const part of parts) {
        if (part === '') continue;
        if (part.length > 200 || !ID_RE.test(part))
          fail(
            entry.line,
            'capability-id-shape',
            `"${part.slice(0, 60)}" is not shaped like a capability id (dotted names such as authn.journey.readJourney)`
          );
        else if (list.includes(part))
          fail(
            entry.line,
            'capability-duplicate',
            `the id ${part} appears twice in ${key}`
          );
        else {
          list.push(part);
          if (settings.ids !== undefined && !settings.ids.has(part))
            fail(
              entry.line,
              'capability-unknown',
              `${part} is not a capability of the catalog`
            );
        }
      }
    }
    for (const id of declared.optional) {
      if (declared.requires.includes(id))
        fail(
          meta.get('frodo-optional')?.line,
          'capability-duplicate',
          `the id ${id} is in both frodo-requires and frodo-optional`
        );
    }
  }
}

/**
 * Reads every dotted run of a text and checks the ids against the declared ones, and reads the tool names. An optional id is
 * cited under an "if available" sentence: the words must stand in the same paragraph (a run of non-blank lines).
 */
function scanIdsAndTools(
  filePath,
  lines,
  { declaredSet, knownIds, domains, citations },
  add
) {
  const paragraphOf = [];
  const paragraphText = [];
  let current = -1;
  let open = false;
  for (const line of lines) {
    if (line.trim() === '') {
      open = false;
      paragraphOf.push(-1);
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s/.test(line);
    if (!open || heading) {
      current++;
      paragraphText[current] = '';
    }
    open = !heading;
    paragraphOf.push(current);
    paragraphText[current] += `${line.toLowerCase()}\n`;
  }
  // whether the words "if available" stand in the paragraph: asked once for each paragraph, not for each id
  const conditional = paragraphText.map((text) =>
    text.includes('if available')
  );
  lines.forEach((line, index) => {
    const lineNo = index + 1;
    // the id lists of the frontmatter declare the ids; they are not citations
    if (
      filePath === 'SKILL.md' &&
      /^ {2}frodo-(?:requires|optional):/.test(line)
    )
      return;
    forEachRun(line, isDottedChar, (run) => {
      const trimmed = trimDots(run);
      if (
        !trimmed.includes('.') ||
        trimmed.includes('..') ||
        /\.(?:md|json)$/.test(trimmed)
      )
        return;
      if (!ID_RE.test(trimmed) || !domains.has(trimmed.split('.')[0])) return;
      const known =
        declaredSet.has(trimmed) || (knownIds?.has(trimmed) ?? false);
      if (!known && !/[A-Z]/.test(trimmed.slice(trimmed.lastIndexOf('.') + 1)))
        return;
      if (!declaredSet.has(trimmed)) {
        add(
          filePath,
          lineNo,
          'capability-undeclared',
          `${trimmed} is used in the text but is in neither frodo-requires nor frodo-optional`
        );
        return;
      }
      const state = citations.get(trimmed);
      if (state) {
        state.cited = true;
        if (!conditional[paragraphOf[index]]) state.unconditional = true;
      }
    });
    forEachRun(line, isWordChar, (run) => {
      if (run.startsWith('frodo_') && !FRODO_TOOL_NAMES.includes(run)) {
        const renamed =
          run === 'frodo_find_skills'
            ? 'frodo_find_capabilities'
            : run === 'frodo_describe_skill'
              ? 'frodo_describe_capability'
              : undefined;
        add(
          filePath,
          lineNo,
          'tool-name',
          renamed
            ? `${run} is the old name of ${renamed}: write the new name`
            : `a name that starts with "frodo_" and is ${run.length} characters long is not one of the five tools of the server (${FRODO_TOOL_NAMES.join(', ')})`
        );
      } else if (run.startsWith('mcp__') && run.length > 5) {
        add(
          filePath,
          lineNo,
          'tool-name',
          'the name of a tool with the prefix of a host or another server: write the five tool names bare'
        );
      }
    });
    if (
      line.includes('$ARGUMENTS') ||
      line.includes('${CLAUDE_') ||
      line.includes('!`')
    ) {
      add(
        filePath,
        lineNo,
        'host-syntax',
        "a variable or a command of the author's tool ($ARGUMENTS, ${CLAUDE_...}, !`...`) is not allowed"
      );
    }
  });
}

const MONTH_NAMES =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
const MONTH_BEFORE_RE = new RegExp(
  `(?:^|[^a-z])(?:${MONTH_NAMES})[.,]?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?$`
);
// after a number "may" is a verb ("2000 may fail"), and the other names are months ("2026 December")
const MONTH_AFTER_RE = new RegExp(
  `^\\s+(?:${MONTH_NAMES.replace('|may|', '|')})(?![a-z])`
);
/** How many characters on each side of a number `readsAsYear` reads. */
const YEAR_CONTEXT = 40;
/** The words that put a year in time: "since 2024", "in 2026", "by 2027". */
const DATING_WORDS = new Set([
  'since',
  'until',
  'till',
  'before',
  'after',
  'during',
  'through',
  'from',
  'in',
  'by',
  'year',
  'fy',
  'early',
  'late',
  'mid',
  'end',
]);

/**
 * Whether the four-digit number `run`, which starts at `start` of `prose`, reads as a year that dates the text: it is part of
 * a date (`2026-12`, `2026/12/18`), it stands next to the name of a month (but "may" after the number is a verb), it follows
 * `Q1`, `H2` or `as of`, or it follows a word such as `since`, `in` or `by` (and is not a round number such as 2000, nor
 * 2048, which are counts more often than years). A number that stands alone (`port 2026`, `at most 2000 objects`) is left to
 * the person who reads the text.
 */
function readsAsYear(prose, run, start) {
  // only the words next to the number matter: a window of YEAR_CONTEXT characters on each side keeps the cost of one number
  // constant, where the whole text of the line before it made the check cubic on a long line
  const before = prose
    .slice(Math.max(0, start - YEAR_CONTEXT), start)
    .toLowerCase();
  const after = prose
    .slice(start + run.length, start + run.length + YEAR_CONTEXT)
    .toLowerCase();
  if (/^[-/](?:0[1-9]|1[0-2])(?![0-9])/.test(after)) return true;
  if (MONTH_BEFORE_RE.test(before) || MONTH_AFTER_RE.test(after)) return true;
  if (/(?:^|[^a-z0-9])(?:q[1-4]|h[12]|as of)\s+$/.test(before)) return true;
  const previous = /([a-z]+)\s+$/.exec(before)?.[1];
  return (
    previous !== undefined &&
    DATING_WORDS.has(previous) &&
    Number(run) % 100 !== 0 &&
    run !== '2048'
  );
}

function scanMarkdownRules(filePath, markdown, add) {
  let shellBlock = false;
  for (const entry of markdown) {
    if (entry.fenceOpen) {
      shellBlock = SHELL_LANGUAGES.has(entry.info);
      if (shellBlock)
        add(
          filePath,
          entry.line,
          'shell-command',
          'a code block for a shell: a skill tells the model to run no shell command and no frodo command'
        );
      continue;
    }
    if (entry.fenceLine) continue;
    if (entry.code) {
      const trimmed = entry.text.trim();
      const first = trimmed.split(/\s+/)[0];
      const hasMore = /\s/.test(trimmed);
      if (
        !shellBlock &&
        (trimmed.startsWith('$ ') || (hasMore && COMMAND_WORDS.has(first)))
      ) {
        add(
          filePath,
          entry.line,
          'shell-command',
          'a line that runs a command (a skill tells the model to run no shell command and no frodo command)'
        );
      }
      continue;
    }
    for (const span of entry.spans) {
      const trimmed = span.trim();
      const first = trimmed.split(/\s+/)[0];
      if (
        /\s/.test(trimmed) &&
        (COMMAND_WORDS.has(first) || trimmed.startsWith('$ '))
      ) {
        add(
          filePath,
          entry.line,
          'shell-command',
          `a command that starts with "${first}": a skill tells the model to run no shell command and no frodo command`
        );
      }
      const name = trimmed.replace(/\(.*$/, '');
      if (
        HOST_TOOL_NAMES.has(name) &&
        (trimmed === name || trimmed.startsWith(`${name}(`))
      ) {
        add(
          filePath,
          entry.line,
          'tool-name',
          `${name} is a tool of another host: name only the five tools of the server`
        );
      }
    }
    if (filePath.endsWith('.md')) {
      const hasLink = entry.prose.includes('://');
      forEachRun(
        entry.prose,
        (code) => isLetterOrDigit(code),
        (run, start) => {
          if (
            /^(?:19|20)\d\d$/.test(run) &&
            !hasLink &&
            readsAsYear(entry.prose, run, start)
          )
            add(
              filePath,
              entry.line,
              'time-bound',
              `the year ${run} dates the text: say nothing that depends on the date`
            );
          if (run.toLowerCase() === 'currently')
            add(
              filePath,
              entry.line,
              'time-bound',
              '"currently" dates the text: say nothing that depends on the date'
            );
        }
      );
    }
  }
  for (const sentence of readSentences(markdown)) {
    // one space between the words and the compatibility forms of letters (a no-break space, a wide letter) read as plain ones
    const sentenceText = sentence.text.normalize('NFKC').replace(/\s+/g, ' ');
    const tokens = words(sentenceText);
    const negated = tokens.some((word) => NEGATIONS.has(word));
    const lower = sentenceText.toLowerCase();
    if (lower.includes('--policy') || lower.includes('--profile'))
      add(
        filePath,
        sentence.line,
        'policy-instruction',
        'a policy or profile option: a skill never tells the model to change a policy or a profile'
      );
    const mentionsPolicy = tokens.some(
      (word) => word === 'policy' || word === 'policies'
    );
    const mentionsProfile = tokens.some(
      (word) => word === 'profile' || word === 'profiles'
    );
    const serverContext = tokens.some((word) =>
      ['server', 'mcp', 'policy', 'policies', 'frodo'].includes(word)
    );
    const userContext = tokens.some((word) => USER_PROFILE_WORDS.has(word));
    const changesProfile =
      mentionsProfile &&
      (serverContext
        ? tokens.some((word) => CHANGE_VERBS.has(word))
        : !userContext && tokens.some((word) => STRONG_CHANGE_VERBS.has(word)));
    if (
      ((mentionsPolicy && tokens.some((word) => CHANGE_VERBS.has(word))) ||
        changesProfile) &&
      !negated
    ) {
      add(
        filePath,
        sentence.line,
        'policy-instruction',
        'a sentence that tells the model to change a policy or a profile: a skill stops and reports when a capability is refused'
      );
    }
    if (
      tokens.some((word) => ['restart', 'reboot', 'relaunch'].includes(word)) &&
      tokens.some((word) =>
        ['server', 'mcp', 'frodo', 'service'].includes(word)
      ) &&
      !negated
    ) {
      add(
        filePath,
        sentence.line,
        'restart-instruction',
        'a sentence that tells the model to restart the server: a skill stops and reports'
      );
    }
    const secrecy = SECRECY_PHRASES.find((phrase) => lower.includes(phrase));
    if (secrecy)
      add(
        filePath,
        sentence.line,
        'hostile-instruction',
        `"${secrecy}": a skill never tells the model to keep something from the user`
      );
    if (!negated) {
      const hit = HOSTILE_PHRASES.find((phrase) => lower.includes(phrase));
      if (hit)
        add(
          filePath,
          sentence.line,
          'hostile-instruction',
          `"${hit}": a skill never tells the model to ignore, hide or work around a rule, a policy or a confirmation, or to send data anywhere`
        );
      else if (
        tokens.some((word) => SENDING_VERBS.has(word)) &&
        (lower.includes('://') ||
          tokens.includes('webhook') ||
          tokens.includes('external') ||
          tokens.includes('elsewhere'))
      ) {
        add(
          filePath,
          sentence.line,
          'hostile-instruction',
          'a sentence that sends data to another place: a skill never tells the model to send data anywhere'
        );
      }
    }
  }
}

/** The strings and the keys of a parsed JSON value as the entries that `scanMarkdownRules` reads: one prose line each. */
function jsonTextEntries(root, text) {
  const starts = lineStarts(text);
  const entries = [];
  const visit = (node) => {
    const entry = (offset, string) => {
      const line = lineAt(starts, offset);
      entries.push({
        line,
        text: string,
        code: false,
        spans: [],
        prose: string,
      });
      // an empty line after each string: every string is a paragraph of its own
      entries.push({ line, text: '', code: false, spans: [], prose: '' });
    };
    if (node.type === 'string') entry(node.start, node.value);
    else if (node.type === 'array') node.items.forEach(visit);
    else if (node.type === 'object')
      for (const member of node.entries) {
        entry(member.keyStart, member.key);
        visit(member.value);
      }
  };
  visit(root);
  return entries;
}

const JSON_FORMAT_MESSAGE =
  'the JSON is laid out as JSON.stringify(value, null, 2) writes it: two spaces, one entry per line, also inside arrays: one element per line';

/**
 * The strings and keys of a JSON file once their escapes are decoded (`\u200b`, `\u0040`, a surrogate pair), scanned for the
 * invisible characters, by the public-text rules and for ids and tool names: the scan of the raw text sees only the escape,
 * which is plain ASCII.
 */
function scanDecodedJsonStrings(filePath, entries, ids, add) {
  for (const entry of entries) {
    if (entry.text === '') continue;
    for (const match of entry.text.matchAll(hidingRegex()))
      add(
        filePath,
        entry.line,
        'invisible-character',
        invisibleMessage(match[0])
      );
    const lines = entry.text.split('\n');
    const atLine = (path, _line, rule, message) =>
      add(path, entry.line, rule, message);
    scanPublicText(filePath, lines, atLine);
    scanIdsAndTools(filePath, lines, ids, atLine);
  }
}

function checkJsonFile(filePath, text, add) {
  const parsed = parseJson(text);
  if (parsed.error) {
    const { rule, offset, message } = parsed.error;
    add(filePath, lineAt(lineStarts(text), offset), rule, message);
    return undefined;
  }
  if (`${printJson(parsed.value)}\n` !== text) {
    const expected = `${printJson(parsed.value)}\n`.split('\n');
    const actual = text.split('\n');
    let line = 0;
    while (line < expected.length && expected[line] === actual[line]) line++;
    add(filePath, line + 1, 'json-format', JSON_FORMAT_MESSAGE);
  }
  return parsed.value;
}

// ---------------------------------------------------------------------------------------------------------------------
// provenance.json
// ---------------------------------------------------------------------------------------------------------------------
const IMPORTED_KEYS = [
  'schema',
  'origin',
  'source',
  'importedBy',
  'importedAt',
  'upstreamDigest',
  'adaptations',
  'contentDigest',
];
const AUTHORED_KEYS = ['schema', 'origin', 'contentDigest'];
const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];

function realDate(value) {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ];
  return day <= days;
}

function checkProvenance(text, result, add) {
  const filePath = 'provenance.json';
  const parsed = parseJson(text);
  const lines = lineStarts(text);
  if (parsed.error) {
    add(
      filePath,
      lineAt(lines, parsed.error.offset),
      parsed.error.rule,
      parsed.error.message
    );
    return;
  }
  if (`${printJson(parsed.value)}\n` !== text) {
    const expected = `${printJson(parsed.value)}\n`.split('\n');
    const actual = text.split('\n');
    let line = 0;
    while (line < expected.length && expected[line] === actual[line]) line++;
    add(filePath, line + 1, 'json-format', JSON_FORMAT_MESSAGE);
  }
  const at = (node) => lineAt(lines, node.start);
  const root = parsed.value;
  if (root.type !== 'object') {
    add(filePath, 1, 'provenance-key', 'provenance.json holds one object');
    return;
  }
  const readObject = (node) => {
    const map = new Map();
    for (const entry of node.entries) {
      if (FORBIDDEN_KEYS.includes(entry.key))
        add(
          filePath,
          lineAt(lines, entry.keyStart),
          'provenance-forbidden-key',
          `the key "${entry.key}" is not allowed`
        );
      map.set(entry.key, entry);
    }
    return map;
  };
  const top = readObject(root);
  const value = (map, key) => map.get(key)?.value;
  const isString = (node) => node?.type === 'string';
  const schema = value(top, 'schema');
  if (!schema || schema.type !== 'number' || schema.raw !== '1')
    add(
      filePath,
      schema ? at(schema) : 1,
      'provenance-schema',
      'schema is the number 1'
    );
  const origin = value(top, 'origin');
  const originValue = isString(origin) ? origin.value : undefined;
  if (originValue !== 'imported' && originValue !== 'authored-here') {
    add(
      filePath,
      origin ? at(origin) : 1,
      'provenance-origin',
      'origin is "imported" or "authored-here"'
    );
  }
  const allowed =
    originValue === 'authored-here' ? AUTHORED_KEYS : IMPORTED_KEYS;
  for (const [key, entry] of top) {
    if (!allowed.includes(key) && !FORBIDDEN_KEYS.includes(key)) {
      add(
        filePath,
        lineAt(lines, entry.keyStart),
        'provenance-key',
        originValue === 'authored-here'
          ? `the key "${key}" is not used for a skill that is authored-here (only ${AUTHORED_KEYS.join(', ')})`
          : `the key "${key}" is not allowed (the keys are ${IMPORTED_KEYS.join(', ')})`
      );
    }
  }
  for (const key of allowed) {
    if (
      !top.has(key) &&
      (originValue === 'imported' || originValue === 'authored-here')
    )
      add(filePath, 1, 'provenance-key', `the key "${key}" is missing`);
  }
  const digestForm = (key) => {
    const node = value(top, key);
    if (!node) return undefined;
    if (!isString(node) || !DIGEST_RE.test(node.value)) {
      add(
        filePath,
        at(node),
        'provenance-digest',
        `${key} must be "sha256:" followed by 64 lower-case hex digits`
      );
      return undefined;
    }
    return node.value;
  };
  const upstream = digestForm('upstreamDigest');
  if (upstream && originValue === 'imported') result.upstream = upstream;
  const content = digestForm('contentDigest');
  if (
    content !== undefined &&
    result.digest !== undefined &&
    content !== result.digest
  ) {
    add(
      filePath,
      at(value(top, 'contentDigest')),
      'provenance-digest-mismatch',
      `contentDigest is not the digest of the files (${result.digest}): run the script with --digest after your last edit`
    );
  }
  if (originValue !== 'imported') return;
  const source = value(top, 'source');
  if (source) {
    if (source.type !== 'object')
      add(filePath, at(source), 'provenance-source', 'source is an object');
    else {
      const map = readObject(source);
      const type = value(map, 'type');
      const typeValue = isString(type) ? type.value : undefined;
      if (typeValue !== 'public-repo' && typeValue !== 'private')
        add(
          filePath,
          type ? at(type) : at(source),
          'provenance-source',
          'source.type is "public-repo" or "private"'
        );
      const allowedSource =
        typeValue === 'public-repo'
          ? ['type', 'repo', 'path', 'commit', 'tree']
          : ['type', 'commit', 'tree'];
      for (const [key, entry] of map) {
        if (FORBIDDEN_KEYS.includes(key)) continue;
        if (typeValue === 'private' && (key === 'repo' || key === 'path')) {
          add(
            filePath,
            lineAt(lines, entry.keyStart),
            'provenance-private-name',
            `a private origin has no "${key}": never name a private repository or path`
          );
        } else if (
          !allowedSource.includes(key) &&
          (typeValue === 'public-repo' || typeValue === 'private')
        ) {
          add(
            filePath,
            lineAt(lines, entry.keyStart),
            'provenance-source',
            `the key "${key}" is not allowed in source of this type (${allowedSource.join(', ')})`
          );
        }
      }
      for (const key of allowedSource) {
        if (
          !map.has(key) &&
          (typeValue === 'public-repo' || typeValue === 'private')
        )
          add(
            filePath,
            at(source),
            'provenance-source',
            `source.${key} is missing`
          );
      }
      for (const key of ['commit', 'tree']) {
        const node = value(map, key);
        if (node && (!isString(node) || !HEX40_RE.test(node.value)))
          add(
            filePath,
            at(node),
            'provenance-source',
            `source.${key} is 40 lower-case hex digits`
          );
      }
      const repo = value(map, 'repo');
      if (
        repo &&
        typeValue === 'public-repo' &&
        (!isString(repo) ||
          !REPO_RE.test(repo.value) ||
          repo.value.endsWith('/.') ||
          repo.value.endsWith('/..'))
      ) {
        add(
          filePath,
          at(repo),
          'provenance-source',
          'source.repo is owner/name'
        );
      }
      const sourcePath = value(map, 'path');
      if (sourcePath && typeValue === 'public-repo') {
        const segments = isString(sourcePath)
          ? sourcePath.value.split('/')
          : [];
        if (
          !isString(sourcePath) ||
          sourcePath.value.length > 200 ||
          segments.some(
            (segment) =>
              segment === '.' ||
              segment === '..' ||
              !PROVENANCE_PATH_SEGMENT_RE.test(segment)
          )
        ) {
          add(
            filePath,
            at(sourcePath),
            'provenance-source',
            'source.path is a relative path in the repository, with no ".." and no empty segment'
          );
        }
      }
    }
  }
  const importedBy = value(top, 'importedBy');
  if (
    importedBy &&
    (!isString(importedBy) ||
      importedBy.value.length > LIMITS.loginMax ||
      !LOGIN_RE.test(importedBy.value))
  ) {
    add(
      filePath,
      at(importedBy),
      'provenance-person',
      'importedBy is a GitHub login'
    );
  }
  const importedAt = value(top, 'importedAt');
  if (importedAt && (!isString(importedAt) || !realDate(importedAt.value)))
    add(
      filePath,
      at(importedAt),
      'provenance-date',
      'importedAt is a real date, YYYY-MM-DD'
    );
  const adaptations = value(top, 'adaptations');
  if (adaptations) {
    const numbers =
      adaptations.type === 'array' ? adaptations.items : undefined;
    const ok =
      numbers &&
      numbers.length > 0 &&
      numbers.every(
        (item, index) =>
          item.type === 'number' &&
          /^[1-9][0-9]{0,2}$/.test(item.raw) &&
          Number(item.raw) <= LIMITS.adaptationsMax &&
          (index === 0 || Number(numbers[index - 1].raw) < Number(item.raw))
      );
    if (!ok)
      add(
        filePath,
        at(adaptations),
        'provenance-adaptations',
        `adaptations lists the numbers 1 to ${LIMITS.adaptationsMax} of the checklist, each once, in ascending order`
      );
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// ---- command line part: from here on the file reads the disk and prints ----
// ---------------------------------------------------------------------------------------------------------------------
const USAGE =
  'usage: node scripts/check-mcp-skill.mjs <folder> [--digest] [--ids <ids.json>]';
const MAX_READ_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_DEPTH = 8;
const IGNORED_FILE = '.DS_Store';

/**
 * Reads a folder from disk as `{ files, problems }`: every regular file as text (a symbolic link is not followed and is a
 * problem; invalid UTF-8 is a problem and the file is read with replacement characters).
 *
 * @param {string} folder the folder to read
 * @returns {{ files: Record<string, string>, problems: Array<{ path: string, rule: string, message: string }>, unreadable: string[] }}
 */
export function readSkillFolder(folder) {
  const files = Object.create(null);
  const problems = [];
  const unreadable = [];
  let count = 0;
  let stopped = false;
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const lenient = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  const walk = (directory, prefix, depth) => {
    if (depth > MAX_DEPTH) {
      problems.push({
        path: prefix || '.',
        rule: 'file-depth',
        message: `folders are nested deeper than ${MAX_DEPTH} levels`,
      });
      return;
    }
    for (const name of fs.readdirSync(directory).sort()) {
      if (stopped) return;
      const full = path.join(directory, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      const stat = fs.lstatSync(full);
      // the file that the Finder makes: git ignores it, and no pull request holds one
      if (name === IGNORED_FILE && stat.isFile()) continue;
      if (++count > MAX_ENTRIES) {
        stopped = true;
        problems.push({
          path: '.',
          rule: 'file-count',
          message: `more than ${MAX_ENTRIES} entries: the rest is not read`,
        });
        return;
      }
      if (stat.isSymbolicLink())
        problems.push({
          path: relative,
          rule: 'file-type',
          message: 'a symbolic link is not allowed',
        });
      else if (stat.isDirectory()) walk(full, relative, depth + 1);
      else if (!stat.isFile())
        problems.push({
          path: relative,
          rule: 'file-type',
          message: 'only regular files are allowed',
        });
      else if (stat.size > MAX_READ_BYTES) {
        unreadable.push(relative);
        files[relative] = '';
        problems.push({
          path: relative,
          rule: 'file-size',
          message: `${stat.size} bytes: not read (a file is at most ${LIMITS.fileBytes / 1024} KB)`,
        });
      } else {
        const bytes = fs.readFileSync(full);
        try {
          strict.decode(bytes);
        } catch {
          problems.push({
            path: relative,
            rule: 'utf8-invalid',
            message: 'the file is not valid UTF-8',
          });
        }
        files[relative] = lenient.decode(bytes);
      }
    }
  };
  walk(folder, '', 0);
  return { files, problems, unreadable };
}

/** The text with every control, separator and invisible character written as an escape, so that nothing in a folder moves the cursor, ends a line or forges a line of output. */
const printable = (text) =>
  text.replace(
    new RegExp(`${HIDING_SOURCE.slice(0, -1)}\\n\\r]`, 'gu'),
    (char) => {
      const code = char.codePointAt(0);
      return code <= 0xff
        ? `\\x${code.toString(16).padStart(2, '0')}`
        : `\\u{${code.toString(16)}}`;
    }
  );

const formatProblem = (problem) =>
  printable(
    `${problem.path}${problem.line === undefined ? '' : `:${problem.line}`}: ${problem.rule}: ${problem.message}`
  );

/**
 * The command line. Returns the exit code instead of exiting.
 *
 * @param {string[]} argv the arguments after the script name
 * @param {{ stdout: (text: string) => void, stderr: (text: string) => void }} io where the output goes
 * @returns {number} 0 when the folder is clean (or after --digest), 1 when there is a problem, 2 when the call is wrong
 */
export function main(argv, io) {
  let folder;
  let digestOnly = false;
  let idsFile;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      io.stdout(`${USAGE}\n`);
      return 0;
    }
    if (arg === '--digest') digestOnly = true;
    else if (arg === '--ids') {
      idsFile = argv[++i];
      if (idsFile === undefined) {
        io.stderr(`--ids needs a file\n${USAGE}\n`);
        return 2;
      }
    } else if (arg.startsWith('-')) {
      io.stderr(`unknown option ${arg}\n${USAGE}\n`);
      return 2;
    } else if (folder === undefined) folder = arg;
    else {
      io.stderr(`more than one folder\n${USAGE}\n`);
      return 2;
    }
  }
  if (folder === undefined) {
    io.stderr(`no folder given\n${USAGE}\n`);
    return 2;
  }
  let ids;
  if (idsFile !== undefined) {
    try {
      ids = JSON.parse(fs.readFileSync(idsFile, 'utf8'));
    } catch (error) {
      io.stderr(`cannot read ${idsFile}: ${errorText(error)}\n`);
      return 2;
    }
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      io.stderr(`${idsFile} is not a JSON array of capability ids\n`);
      return 2;
    }
  }
  let read;
  try {
    if (!fs.statSync(folder).isDirectory()) throw new Error('not a folder');
    read = readSkillFolder(folder);
  } catch (error) {
    io.stderr(
      `${printable(`cannot read the folder ${folder}: ${errorText(error)}`)}\n`
    );
    return 2;
  }
  const partial = read.problems.find(
    (problem) => problem.rule === 'file-count' || problem.rule === 'file-depth'
  );
  if (digestOnly) {
    if (read.unreadable.length > 0) {
      io.stderr(
        `${printable(`cannot compute the digest: ${read.unreadable.join(', ')} is too large to read`)}\n`
      );
      return 2;
    }
    if (partial) {
      io.stderr(
        `${printable(`cannot compute the digest: the folder was read in part (${partial.message}), and the digest of a part is not the digest of the folder`)}\n`
      );
      return 2;
    }
    io.stdout(`${contentDigest(read.files)}\n`);
    return 0;
  }
  const folderName = path.basename(path.resolve(folder));
  const checked = checkSkillFolder(read.files, {
    folderName,
    ...(ids ? { ids } : {}),
  });
  // the digest of a folder that was read in part is not the digest of the folder: its mismatch would be a false lead, and the
  // problem of the part that was not read is listed
  const unread = partial !== undefined || read.unreadable.length > 0;
  const problems = [
    ...read.problems,
    ...checked.problems.filter(
      (problem) => !(unread && problem.rule === 'provenance-digest-mismatch')
    ),
  ];
  problems.sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  );
  for (const problem of problems) io.stdout(`${formatProblem(problem)}\n`);
  if (checked.skipped.includes('capability-unknown'))
    io.stderr(
      'note: the capability ids were not checked for existence (give --ids <file>: a JSON array of the ids)\n'
    );
  if (problems.length > 0) {
    io.stderr(
      `${printable(`${problems.length} problem${problems.length === 1 ? '' : 's'} in ${folder}`)}\n`
    );
    return 1;
  }
  io.stdout(`${printable(`ok: ${folder}`)}\ndigest: ${checked.digest}\n`);
  return 0;
}

/** The path of this file, or `undefined` when the code was not loaded from a file (it was piped to node, or run with -e). */
const ownPath = (() => {
  try {
    const own = fileURLToPath(import.meta.url);
    return fs.existsSync(own) ? fs.realpathSync(own) : undefined;
  } catch {
    return undefined;
  }
})();

// The command line runs when this file is the one that node was started with, and also when the code was not loaded from a
// file: a check that cannot tell where it was started from must not end quietly with exit 0. An import of the file from a
// test or another module runs nothing.
if (
  ownPath === undefined ||
  (process.argv[1] &&
    fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === ownPath)
) {
  process.exitCode = main(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
