/**
 * The secrets of what a tool of an MCP server answers with: each is shown as {@link MASKED_VALUE} (see `index.ts` of this
 * folder for the whole of the rules).
 *
 * The names are the narrow list, the one of a file, and a few unambiguous names that only a result hides, because an agent
 * writes back what it has read and a value that is hidden by mistake changes what it writes. A write that carries the mask
 * keeps the stored value (`KeepStored.ts`). Hidden are the values of members whose names say that they are secrets, the values
 * that are secrets by their place or their pair (a header and its value), private keys in any member, addresses that hold
 * user information, and, where something cannot be read, the whole of it. A value that holds nothing, a reference that is
 * filled in later and an encrypted value of the tenant (`$crypto`) stay as they are.
 */
import {
  holdsPemPrivateKey,
  isSensitiveHeaderName,
} from '../SensitiveDataUtils';
import { holdsSecretKeySet, SECRET_JWK_MEMBERS } from './KeySets';
import { isSecretMemberName } from './ReplaceSecrets';
import { isResultSecretName, isSettingSecretHeader } from './SecretNames';
import {
  esvNameOf,
  isAttributeMapKey,
  isEntryName,
  isHeaderMapName,
  isLabel,
  isPropertyDefinition,
  isSharedSecretPlace,
  SCHEMA_VALUE_MEMBERS,
  STOCK_REFERENCES,
} from './SecretPlaces';
import {
  BASE64_TEXT,
  FILE_KEY_TYPE,
  FILE_PRIVATE_KEY_MEMBER,
  PRESENCE_MARKER,
  REFERENCE_USER_INFO,
  SCHEME_AND_REFERENCE,
  URL_WITH_USER_INFO,
  WHOLE_REFERENCE,
} from './SecretShapes';

/** What stands in the place of a secret in a result of an MCP tool. */
export const MASKED_VALUE = '<frodo:masked>';

/** A result with its secrets hidden. */
export type MaskedResult = {
  /** the result; the value itself when nothing was hidden */
  data: unknown;
  /** how many values were hidden */
  masked: number;
};

/** The deepest a result is read; what is deeper than any configuration is hidden. */
const MAX_DEPTH = 256;

/** Where a value stands. */
type Place = {
  /** the names of the members and the places of the entries, from the top */
  path: (string | number)[];
  /** the value stands at, or below, a member that holds a secret */
  secret: boolean;
  /** the value stands in a SAML entity provider, where `key` names an entry */
  provider: boolean;
};

type Run = { masked: number; above: Set<object> };

/**
 * A text that holds a JSON object or list, as the content of a file of a file set does.
 * @param {string} text the text
 * @returns {object | undefined} what it holds, or undefined when it holds none
 */
export function readJsonContainer(text: string): object | undefined {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A JSON value as a text, laid out as the text that it was read from: with its indentation and its final line break.
 * @param {unknown} value the value
 * @param {string} like the text that it was read from
 * @returns {string} the text
 */
export function writeJsonLike(value: unknown, like: string): string {
  const indent = /\n([ \t]+)/.exec(like)?.[1];
  return `${JSON.stringify(value, null, indent)}${like.endsWith('\n') ? '\n' : ''}`;
}

function hide(run: Run): string {
  run.masked += 1;
  return MASKED_VALUE;
}

/** Whether a text is a private key: a PEM block, also in base64, as the source of a script is read. */
function isPrivateKeyText(text: string): boolean {
  if (text.includes('PRIVATE KEY')) return holdsPemPrivateKey(text);
  // a PEM block has at least this many characters in base64
  if (text.length < 64 || !BASE64_TEXT.test(text)) return false;
  const decoded = Buffer.from(text, 'base64').toString('latin1');
  return decoded.includes('PRIVATE KEY') && holdsPemPrivateKey(decoded);
}

/** Whether a text that stands where a secret is holds none. */
function holdsNothing(text: string): boolean {
  return (
    text === '' ||
    text === MASKED_VALUE ||
    WHOLE_REFERENCE.test(text) ||
    SCHEME_AND_REFERENCE.test(text) ||
    PRESENCE_MARKER.test(text) ||
    STOCK_REFERENCES.includes(text)
  );
}

/** Whether a text is an address that holds user information, which can be a password or a token. */
function isAddressWithUserInfo(text: string): boolean {
  const userInfo = URL_WITH_USER_INFO.exec(text)?.[1];
  return userInfo !== undefined && !REFERENCE_USER_INFO.test(userInfo);
}

function maskText(text: string, place: Place, run: Run): string {
  if (place.secret) return holdsNothing(text) ? text : hide(run);
  const json = readJsonContainer(text);
  if (json !== undefined) {
    const masked = maskValue(json, place, run);
    return masked === json ? text : writeJsonLike(masked, text);
  }
  if (isPrivateKeyText(text) || isAddressWithUserInfo(text)) return hide(run);
  if (FILE_KEY_TYPE.test(text) && FILE_PRIVATE_KEY_MEMBER.test(text)) {
    return hide(run);
  }
  return text;
}

function maskList(list: unknown[], place: Place, run: Run): unknown {
  // the lines of a script, of a certificate: a key is spread over them
  if (
    list.length > 1 &&
    list.every((line) => typeof line === 'string') &&
    isPrivateKeyText(list.join('\n'))
  ) {
    return hide(run);
  }
  let changed = false;
  const copy = list.map((entry, index) => {
    const masked = maskValue(
      entry,
      { ...place, path: [...place.path, index] },
      run
    );
    changed ||= masked !== entry;
    return masked;
  });
  return changed ? copy : list;
}

/** Whether a name says that its member holds a secret in a result. */
function namesSecret(name: string, value: unknown): boolean {
  return isSecretMemberName(name) || isResultSecretName(name, value);
}

/**
 * The member of an object that names a header which carries a credential, as `{ name: 'x-api-key', value }` does.
 * @param {Record<string, unknown>} object the object
 * @param {string} parent the name of the member that holds the object
 * @returns {string | undefined} the name of that member, if the object is such a pair
 */
export function headerPairName(
  object: Record<string, unknown>,
  parent: string
): string | undefined {
  if (!Object.hasOwn(object, 'value')) return undefined;
  // the headers of a list of headers are told by the words of a setting too
  const listed = isHeaderMapName(parent);
  return ['name', 'key', 'header'].find((member) => {
    const header = Object.hasOwn(object, member) ? object[member] : undefined;
    return (
      typeof header === 'string' &&
      (isSensitiveHeaderName(header) ||
        (listed && isSettingSecretHeader(header))) &&
      !isLabel(object, parent, header)
    );
  });
}

/** Whether the value of a member is a secret by the name of the member or by the place where it stands. */
function isSecretMember(
  holder: object,
  path: (string | number)[],
  value: unknown,
  provider: boolean
): boolean {
  if (isSharedSecretPlace(path)) return true;
  const name = String(path.at(-1));
  if (!namesSecret(name, value)) return false;
  const above = path.slice(0, -1).filter((step) => typeof step === 'string');
  const parent = (above.at(-1) as string | undefined) ?? '';
  return !(
    isLabel(holder, parent, name) ||
    isAttributeMapKey(path) ||
    isEntryName(name, parent, provider) ||
    isPropertyDefinition(parent, value)
  );
}

/** Whether a member of an object holds an object, as the roles of a SAML entity do. */
function isEntity(object: Record<string, unknown>, name: string): boolean {
  return (
    Object.hasOwn(object, name) &&
    object[name] !== null &&
    typeof object[name] === 'object'
  );
}

function maskObject(
  object: Record<string, unknown>,
  place: Place,
  run: Run
): unknown {
  const provider =
    place.provider ||
    isEntity(object, 'identityProvider') ||
    isEntity(object, 'serviceProvider');
  const isJwk = typeof object.kty === 'string';
  const isExporter = typeof object.endpoint === 'string';
  // the definition of a property that is called like a secret may give it a value
  const [schema, property] = place.path.slice(-2);
  const defines =
    schema === 'properties' &&
    typeof property === 'string' &&
    isPropertyDefinition(schema, object);
  const parent = place.path.findLast((step) => typeof step === 'string') ?? '';
  const pair = headerPairName(object, String(parent));
  let changed = false;
  const entries = Object.keys(object).map((name): [string, unknown] => {
    const value = object[name];
    let masked = value;
    if (value !== null && value !== undefined && typeof value !== 'boolean') {
      if (holdsSecretKeySet(name, value)) {
        masked = hide(run);
      } else {
        const path = [...place.path, name];
        const secret =
          place.secret ||
          (isJwk && SECRET_JWK_MEMBERS.includes(name)) ||
          // every header of an exporter is a credential of the place that it sends to
          (isExporter && name === 'headers') ||
          (defines &&
            SCHEMA_VALUE_MEMBERS.has(name) &&
            namesSecret(property as string, esvNameOf(value))) ||
          // a header that carries a credential, in a map of headers or beside its name
          (isHeaderMapName(String(parent)) &&
            (isSensitiveHeaderName(name) || isSettingSecretHeader(name))) ||
          (pair !== undefined && name === 'value') ||
          // the name of the header of such a pair is no secret, although it is called `key`
          (name !== pair && isSecretMember(object, path, value, provider));
        masked = maskValue(value, { path, secret, provider }, run);
      }
    }
    changed ||= masked !== value;
    return [name, masked];
  });
  // `fromEntries` defines members, so that no name is taken for the prototype
  return changed ? Object.fromEntries(entries) : object;
}

function maskValue(value: unknown, place: Place, run: Run): unknown {
  if (typeof value === 'string') return maskText(value, place, run);
  if (typeof value === 'number' || typeof value === 'bigint') {
    return place.secret ? hide(run) : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (place.path.length > MAX_DEPTH || run.above.has(value)) return hide(run);
  run.above.add(value);
  try {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      const written: unknown = toJSON.call(value);
      const masked = maskValue(written, place, run);
      return masked === written ? value : masked;
    }
    // the envelope of IDM holds ciphertext
    if (Object.hasOwn(value, '$crypto')) return value;
    return Array.isArray(value)
      ? maskList(value, place, run)
      : maskObject(value as Record<string, unknown>, place, run);
  } finally {
    run.above.delete(value);
  }
}

/**
 * A result with every secret shown as {@link MASKED_VALUE}. The result that is given is never changed. A result that cannot be
 * read (a member that throws, a revoked proxy) is hidden whole, so that nothing is passed on unread.
 * @param {unknown} result the result of a function of the library
 * @param {{ secret?: boolean }} options Optional. `secret`: the result is a secret as a whole (a secret value, a decrypted value, the tokens of a login), so that every text and number in it is hidden
 * @returns {MaskedResult} the result to answer with, and how many values it hides
 */
export function maskToolResult(
  result: unknown,
  { secret = false }: { secret?: boolean } = {}
): MaskedResult {
  const run: Run = { masked: 0, above: new Set() };
  try {
    const data = maskValue(result, { path: [], secret, provider: false }, run);
    return { data, masked: run.masked };
  } catch {
    return { data: MASKED_VALUE, masked: run.masked + 1 };
  }
}
