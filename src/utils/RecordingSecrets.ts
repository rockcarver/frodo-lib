/**
 * What no recording may hold: any secret. Tokens, session values, passwords,
 * client secrets, API keys, private keys (PEM or JWK), ESV values and the
 * values of headers that the library does not set itself (header overrides).
 * There is one definition: the recorder (`PollyUtils.ts`) replaces what
 * {@link redactRecordedSecrets} finds, and the check of the committed
 * recordings (`src/recordingSecrets.test.ts`) fails on a recording in which it
 * still finds something.
 *
 * The names, shapes and places of secrets are those of `utils/secrets`; what a
 * recording does with them is here.
 *
 * frodo-cli keeps a copy of these rules for the check of its own recordings
 * (`test/utils/recordingSecrets.mjs`) until it asks the library instead
 * (`frodo.utils.secrets.maskRecordingSecrets`).
 */
import zlib from 'zlib';
import { SECRET_JWK_MEMBERS } from './secrets/KeySets';
import {
  CODE_PARAMETER,
  CREDENTIAL_HEADERS,
  NORMALIZED_AUTHORIZATION_HEADERS,
  NORMALIZED_COOKIE_HEADERS,
  PLAIN_REQUEST_HEADERS,
  SECRET_HEADER_WORD,
  SECRET_PARAMETERS,
} from './secrets/SecretNames';
import {
  isLabel,
  SECRET_READ_SCRIPT,
  VARIABLE_MEMBERS,
  VARIABLES_PATH,
} from './secrets/SecretPlaces';
import {
  AUTHORIZATION_PLACEHOLDER,
  BEARER_IN_TEXT,
  EMPTY_PEM_KEY,
  JWK_MEMBER_IN_TEXT,
  PARAMETER,
  PASSWORD_CALLBACK_TYPE,
  PEM_BEGIN,
  PEM_END,
  PEM_IN_BASE64,
  RECORDED_AUTHORIZATION_SCHEME,
  RECORDED_PLACEHOLDER,
  SESSION_VALUE,
  TOKEN_RUN,
} from './secrets/SecretShapes';
import {
  hideByPlace,
  isSensitiveFieldName,
  isSensitiveHeaderName,
  normalizeName,
  REDACTED,
  redactEncodedParameters,
  redactUrlPasswords,
  SECRET_MEMBER_NAMES,
} from './SensitiveDataUtils';

// what stands for a value that code reads as base64
const BASE64_REDACTED = Buffer.from(REDACTED).toString('base64');

// the value of a `Basic` header that the recorder has written
const PLACEHOLDER_LOGIN = Buffer.from('username:password').toString('base64');

type Found = string[];

const NONE: ReadonlySet<string> = new Set();

/** Replaces every text of an answer of the script that reads secrets. */
function redactEveryText(node: any, where: string, found: Found): void {
  if (!node || typeof node !== 'object') return;
  for (const [name, value] of Object.entries(node)) {
    if (typeof value === 'string') {
      if (name !== '_id' && !RECORDED_PLACEHOLDER.test(value)) {
        node[name] = REDACTED;
        found.push(`${where}: value read by a script`);
      }
    } else {
      redactEveryText(value, where, found);
    }
  }
}

function isSecretName(name: string): boolean {
  const key = normalizeName(name);
  return (
    isSensitiveFieldName(name) ||
    // `key` alone is a map of attributes or a list of settings far more often
    (key !== 'key' && SECRET_MEMBER_NAMES.has(key))
  );
}

function isValue(value: string): boolean {
  if (RECORDED_PLACEHOLDER.test(value) || value === BASE64_REDACTED)
    return false;
  // the two lines of a key with nothing of a key between them
  return !EMPTY_PEM_KEY.test(value.replace(/\\[rn]|<redacted>/g, ''));
}

function placeholderFor(name: string): string {
  return normalizeName(name) === 'valuebase64' ? BASE64_REDACTED : REDACTED;
}

/**
 * Replaces what stands between the begin and the end line of every PEM private
 * key. The lines stay, so that code that looks for a key still finds one. A
 * text with nothing of a key between them, as a form shows, is left as it is.
 */
function redactPemKeys(text: string): string {
  if (!text.includes('PRIVATE KEY-----')) return text;
  let written = '';
  let kept = 0;
  PEM_BEGIN.lastIndex = 0;
  for (let begin = PEM_BEGIN.exec(text); begin; begin = PEM_BEGIN.exec(text)) {
    const from = PEM_BEGIN.lastIndex;
    const end = text.indexOf(PEM_END, from);
    const to = end === -1 ? text.length : end;
    const material = text
      .slice(from, to)
      .replace(/\\[rn]|[^A-Za-z0-9+/=]/g, '');
    if (material.length >= 16) {
      written += `${text.slice(kept, from)}\n${REDACTED}\n`;
      kept = to;
    }
    PEM_BEGIN.lastIndex = to;
  }
  return written + text.slice(kept);
}

function redactKeys(text: string): string {
  return redactPemKeys(text)
    .replace(PEM_IN_BASE64, (encoded) =>
      Buffer.from(encoded, 'base64').toString('latin1').includes('PRIVATE KEY')
        ? BASE64_REDACTED
        : encoded
    )
    .replace(JWK_MEMBER_IN_TEXT, `$1${REDACTED}`);
}

function decoded(part: string): any {
  const text = Buffer.from(part, 'base64url').toString('utf8');
  if (!text.trimEnd().endsWith('}')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Replaces the tokens of a run that are written as JSON web tokens: the
 * encrypted ones, and the signed ones that expire, as access, id and refresh
 * tokens and assertions do. A signed one without an expiry is left: the link of
 * a picture carries such a one.
 */
function redactWebTokens(run: string): string {
  if (!run.includes('eyJ')) return run;
  const parts = run.split('.');
  let changed = false;
  for (let index = 0; index + 2 < parts.length; index++) {
    const at = parts[index].indexOf('eyJ');
    if (at === -1) continue;
    const header = decoded(parts[index].slice(at));
    if (!header) continue;
    if (!header.enc) {
      const claims = decoded(parts[index + 1]);
      if (claims && claims.exp === undefined) continue;
    }
    parts.splice(
      index,
      header.enc ? 5 : 3,
      `${parts[index].slice(0, at)}${REDACTED}`
    );
    changed = true;
  }
  return changed ? parts.join('.') : run;
}

// a signed JSON web token without an expiry
function isLinkToken(value: string): boolean {
  const [header, claims] = value.split('.').map(decoded);
  return !!header && !header.enc && !!claims && claims.exp === undefined;
}

function redactShapes(
  text: string,
  where: string,
  found: Found,
  parameters: ReadonlySet<string> = NONE
): string {
  const step = (next: string, kind: string, previous: string) => {
    if (next !== previous) found.push(`${where}: ${kind}`);
    return next;
  };
  let result = step(
    text.replace(SESSION_VALUE, '<token id>'),
    'session value',
    text
  );
  result = step(
    result.replace(TOKEN_RUN, redactWebTokens),
    'JSON web token',
    result
  );
  result = step(
    result.replace(BEARER_IN_TEXT, '$1 <bearer token>'),
    'bearer value',
    result
  );
  result = step(redactUrlPasswords(result), 'password of a URL', result);
  result = step(redactKeys(result), 'private key', result);
  result = result.replace(
    PARAMETER,
    (match, separator: string, name: string, value: string) => {
      if (
        !(
          isSecretName(name) ||
          SECRET_PARAMETERS.has(name.toLowerCase()) ||
          parameters.has(name.toLowerCase())
        ) ||
        !isValue(value)
      ) {
        return match;
      }
      // the signed link of a picture, which `redactWebTokens` leaves too
      if (value.startsWith('eyJ') && isLinkToken(value)) return match;
      found.push(`${where}: parameter ${name}`);
      return `${separator}${name}=${REDACTED}`;
    }
  );
  // a parameter that a URL holds percent-encoded: a nested URL is one that a sign-in redirects to, so its code is hidden
  return redactEncodedParameters(
    result,
    (name) =>
      isSecretName(name) ||
      SECRET_PARAMETERS.has(name) ||
      CODE_PARAMETER.has(name),
    (_value, name) => {
      const kind = `${where}: parameter ${name}`;
      if (!found.includes(kind)) found.push(kind);
    }
  );
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Replaces the value of one member if it is a secret by the name given. */
function redactValue(
  holder: any,
  member: string,
  name: string,
  where: string,
  found: Found,
  kind: string
): boolean {
  const value = holder[member];
  if (
    (typeof value === 'string' && isValue(value)) ||
    typeof value === 'number'
  ) {
    // a PEM key keeps its lines, so that code that looks for one finds it
    const lines = typeof value === 'string' ? redactPemKeys(value) : value;
    holder[member] = lines !== value ? lines : placeholderFor(name);
    found.push(`${where}: ${kind}`);
    return true;
  }
  return false;
}

/**
 * The values of a `headers` member of a body: those of an exporter (it has an
 * endpoint) are all secrets, of others those of a header whose name says so.
 */
function redactHeadersMember(
  headers: Record<string, any>,
  exporter: boolean,
  where: string,
  found: Found
): void {
  for (const header of Object.keys(headers)) {
    if (
      exporter ||
      (!PLAIN_REQUEST_HEADERS.has(normalizeName(header)) &&
        (isSensitiveHeaderName(header) || SECRET_HEADER_WORD.test(header)))
    ) {
      redactValue(headers, header, header, where, found, `header ${header}`);
    }
  }
}

/** Replaces the secrets of a parsed JSON value in place. */
function redactMembers(
  node: any,
  where: string,
  found: Found,
  parent = '',
  plain: ReadonlySet<string> = NONE
): void {
  if (!node || typeof node !== 'object') return;
  if (
    typeof node.type === 'string' &&
    PASSWORD_CALLBACK_TYPE.test(node.type) &&
    Array.isArray(node.input)
  ) {
    for (const input of node.input) {
      if (typeof input?.value === 'string' && isValue(input.value)) {
        input.value = REDACTED;
        found.push(`${where}: answer to a password callback`);
      }
    }
  }
  if (typeof node.kty === 'string') {
    for (const member of SECRET_JWK_MEMBERS) {
      const value: unknown = node[member];
      if (
        value !== undefined &&
        value !== null &&
        !(typeof value === 'string' && RECORDED_PLACEHOLDER.test(value))
      ) {
        node[member] = REDACTED;
        found.push(`${where}: private member of a JSON web key`);
      }
    }
  }
  // a header or a setting written as its name and its value
  if (typeof node.name === 'string' && typeof node.value === 'string') {
    if (isSensitiveHeaderName(node.name) || isSecretName(node.name)) {
      redactValue(
        node,
        'value',
        node.name,
        where,
        found,
        `value of ${node.name}`
      );
    }
  }
  for (const [name, value] of Object.entries(node)) {
    const secret =
      !Array.isArray(node) &&
      !plain.has(normalizeName(name)) &&
      !isLabel(node, parent, name) &&
      isSecretName(name);
    if (
      secret &&
      redactValue(node, name, name, where, found, `member ${name}`)
    ) {
      continue;
    }
    if (secret && Array.isArray(value)) {
      value.forEach((_item, index) =>
        redactValue(value, String(index), name, where, found, `member ${name}`)
      );
    }
    if (/^headers$/i.test(name) && isObject(node[name])) {
      redactHeadersMember(node[name], 'endpoint' in node, where, found);
    }
    // the key of a remote connector server, a secret by its place
    node[name] = hideByPlace(name, node[name], node[name], (hidden) => {
      if (typeof hidden === 'string' && RECORDED_PLACEHOLDER.test(hidden))
        return hidden;
      found.push(`${where}: key of a connector server`);
      return REDACTED;
    });
    if (typeof node[name] === 'string') {
      node[name] = redactString(node[name], where, found, plain);
    } else {
      // the entries of a list are members of the object that names the list
      redactMembers(
        node[name],
        where,
        found,
        Array.isArray(node) ? parent : name,
        plain
      );
    }
  }
}

function redactString(
  text: string,
  where: string,
  found: Found,
  plain: ReadonlySet<string> = NONE,
  parameters: ReadonlySet<string> = NONE
): string {
  if (/^\s*[{[]/.test(text)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return redactShapes(text, where, found, parameters);
    }
    const before = found.length;
    redactMembers(parsed, where, found, '', plain);
    return found.length > before ? JSON.stringify(parsed) : text;
  }
  return redactShapes(text, where, found, parameters);
}

function redactHeader(
  header: { name: string; value: unknown },
  where: string,
  found: Found
): void {
  if (Array.isArray(header.value)) {
    header.value = header.value.map((value) => {
      const one = { name: header.name, value };
      redactHeader(one, where, found);
      return one.value;
    });
    return;
  }
  if (typeof header.value !== 'string') return;
  const name = normalizeName(header.name);
  const value = header.value;
  if (CREDENTIAL_HEADERS.has(name)) {
    const written =
      NORMALIZED_AUTHORIZATION_HEADERS.has(name) &&
      (AUTHORIZATION_PLACEHOLDER.test(value) || value === PLACEHOLDER_LOGIN);
    if (!written && !RECORDED_PLACEHOLDER.test(value)) {
      const scheme = RECORDED_AUTHORIZATION_SCHEME.exec(value);
      header.value = scheme ? `${scheme[1]} ${REDACTED}` : REDACTED;
      found.push(`${where} ${header.name.toLowerCase()}`);
    }
    return;
  }
  if (
    !NORMALIZED_COOKIE_HEADERS.has(name) &&
    (where.startsWith('request')
      ? !PLAIN_REQUEST_HEADERS.has(name)
      : isSensitiveHeaderName(header.name))
  ) {
    if (!RECORDED_PLACEHOLDER.test(value)) {
      header.value = REDACTED;
      found.push(`${where} ${header.name.toLowerCase()}`);
    }
    return;
  }
  let result = value;
  if (NORMALIZED_COOKIE_HEADERS.has(name)) {
    result = result.replace(
      /(iPlanetDirectoryPro=)([^;<"]+)/gi,
      (_match, start: string) => `${start}<cookie>`
    );
    if (result !== value) found.push(`${where} ${header.name.toLowerCase()}`);
  }
  const place = `${where} ${header.name.toLowerCase()}`;
  header.value =
    name === 'location' || name === 'referer'
      ? redactShapes(result, place, found, CODE_PARAMETER)
      : redactString(result, place, found);
}

/**
 * The text of a response body and the way to write a changed one back in the
 * same form: a recording keeps a compressed body as chunks in base64.
 */
function openContent(
  content: { text: string; encoding?: string },
  headers: { name: string; value: string }[] = []
): { text: string; write: (text: string) => void } {
  const plain = {
    text: content.text,
    write: (text: string) => {
      content.text = text;
    },
  };
  if (content.encoding !== 'base64') return plain;
  let chunks: string[] = [content.text];
  let listed = false;
  try {
    const parsed = JSON.parse(content.text);
    if (Array.isArray(parsed)) {
      chunks = parsed;
      listed = true;
    }
  } catch {
    // one chunk that is not written as a list
  }
  const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c, 'base64')));
  const encoding = headers.find(
    (h) => h.name.toLowerCase() === 'content-encoding'
  )?.value;
  const codec = {
    br: [zlib.brotliDecompressSync, zlib.brotliCompressSync],
    gzip: [zlib.gunzipSync, zlib.gzipSync],
    deflate: [zlib.inflateSync, zlib.deflateSync],
  }[encoding as string];
  let text: string;
  try {
    text = (codec ? codec[0](bytes) : bytes).toString('utf8');
  } catch {
    return plain;
  }
  return {
    text,
    write: (next: string) => {
      const buffer = Buffer.from(next, 'utf8');
      const chunk = (codec ? codec[1](buffer) : buffer).toString('base64');
      content.text = listed ? JSON.stringify([chunk]) : chunk;
    },
  };
}

/**
 * Replaces, in place, every token, session value and password of one entry of
 * a recording: in the headers, the cookies, the URL, the query, the redirect
 * URL and the bodies of the request and of the response.
 * @param {any} entry an entry of a HAR document
 * @returns {string[]} where something was replaced, and what kind; never a value
 */
export function redactRecordedSecrets(entry: any): string[] {
  const found: string[] = [];
  const request = entry?.request;
  const response = entry?.response;

  if (typeof request?.url === 'string') {
    request.url = redactShapes(
      request.url,
      'request url',
      found,
      CODE_PARAMETER
    );
  }
  for (const parameter of request?.queryString ?? []) {
    const name = String(parameter.name);
    // the list holds the values decoded: one that is a URL is read for its code too
    const value = redactString(
      String(parameter.value),
      'request query',
      found,
      NONE,
      CODE_PARAMETER
    );
    if (
      (isSecretName(name) || CODE_PARAMETER.has(name.toLowerCase())) &&
      isValue(value)
    ) {
      parameter.value = REDACTED;
      found.push(`request query: parameter ${name}`);
    } else {
      parameter.value = value;
    }
  }
  for (const [message, side] of [
    [request, 'request'],
    [response, 'response'],
  ] as const) {
    for (const header of message?.headers ?? []) {
      redactHeader(header, `${side} header`, found);
    }
    for (const cookie of message?.cookies ?? []) {
      if (typeof cookie.value !== 'string') continue;
      if (
        /^iPlanetDirectoryPro$/i.test(cookie.name) &&
        !RECORDED_PLACEHOLDER.test(cookie.value)
      ) {
        cookie.value = '<cookie>';
        found.push(`${side} cookie ${cookie.name}`);
      } else {
        cookie.value = redactShapes(cookie.value, `${side} cookie`, found);
      }
    }
  }
  if (typeof request?.postData?.text === 'string') {
    const form = String(request.postData.mimeType).startsWith(
      'application/x-www-form-urlencoded'
    );
    request.postData.text = form
      ? redactShapes(
          request.postData.text,
          'request body',
          found,
          CODE_PARAMETER
        )
      : redactString(request.postData.text, 'request body', found);
  }
  for (const parameter of request?.postData?.params ?? []) {
    if (typeof parameter.value === 'string') {
      parameter.value = redactString(parameter.value, 'request body', found);
    }
  }
  if (typeof response?.redirectURL === 'string') {
    response.redirectURL = redactShapes(
      response.redirectURL,
      'response redirect URL',
      found,
      CODE_PARAMETER
    );
  }
  if (typeof response?.content?.text === 'string') {
    const content = openContent(response.content, response.headers);
    let next = content.text;
    const script =
      /\/openidm\/script\b/.test(String(request?.url)) &&
      SECRET_READ_SCRIPT.test(String(request?.postData?.text));
    if (script) {
      try {
        const answer = JSON.parse(next);
        const before = found.length;
        redactEveryText(answer, 'response body', found);
        if (found.length > before) next = JSON.stringify(answer);
      } catch {
        // no JSON: the rules below read it
      }
    }
    next = redactString(
      next,
      'response body',
      found,
      VARIABLES_PATH.test(String(request?.url)) ? VARIABLE_MEMBERS : NONE
    );
    if (next !== content.text) content.write(next);
  }
  return found;
}
