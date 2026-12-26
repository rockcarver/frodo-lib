/**
 * The rule of a pull for the secrets of one object (see `index.ts` of this folder for the whole of the rules): what may stand at
 * a name or a shape of a secret is left as it is, everything else there gets a variable in its place, and what no variable can
 * stand for keeps the object out of the file set. The names, the shapes and the places are the ones of this folder. Pure: it
 * reads no tenant and no file, keeps no state outside the namer that the caller makes for one pull, and prints nothing. The
 * engines of the file sets apply it for the types whose rule says so (core record 0032, every pull of a type says what it does
 * about secrets).
 */
import { holdsSecretKeySet, SECRET_JWK_MEMBERS } from './KeySets';
import {
  checksumOf,
  createReferenceNamer,
  entryPlacesOf,
  ESV_NAME_LIMIT,
  isEncryptedValue,
  isObject,
  isSecretMemberName,
  type ReferenceNamer,
} from './ReplaceSecrets';
import {
  isAttributeMapKey,
  isLabel,
  SHARED_SECRET_PLACES,
  STOCK_REFERENCES,
} from './SecretPlaces';
import {
  BEFORE_THE_KEY,
  FILE_KEY_TYPE,
  FILE_PRIVATE_KEY_MEMBER,
  KEY_CONTENT,
  PEM_IN_BASE64,
  PRIVATE_KEY_BEGIN,
  URL_PASSWORD,
  WHOLE_REFERENCE,
} from './SecretShapes';

/** Where a value stands, from the top of the object: the names of the members, and the place of an entry of a list as a number. */
export type SecretPath = (string | number)[];

/**
 * What the rule finds in an object: the places of the values that a variable stands for, or the first value that keeps the object
 * out of a file set, with why. Neither holds a value.
 */
export type PulledSecrets =
  { places: SecretPath[] } | { refused: { path: SecretPath; reason: string } };

/** What a value is by its shape: no secret, a secret as a whole, or a text that holds one beside other text. */
type Shape = { kind: 'none' } | { kind: 'whole' | 'inside'; what: string };

const NO_SECRET: Shape = { kind: 'none' };

/** A whole text that is one PEM file, or a chain of them. */
const WHOLE_PEM = /^-----BEGIN [\s\S]*-----END [A-Z0-9 ]*-----$/;

/** A text that is one address: no blank in it. */
const ONE_ADDRESS = /^\S+$/;

/** A whole text that can be base64, long enough to hold a key, as the source of a script is read. */
const WHOLE_BASE64 = /^[A-Za-z0-9+/\r\n]{64,}={0,2}$/;

/** Whether a text holds the first line of a private key with the key behind it: a text that only names that line holds none. */
function holdsPrivateKey(text: string): boolean {
  for (const begin of text.matchAll(PRIVATE_KEY_BEGIN)) {
    let at = begin.index + begin[0].length;
    BEFORE_THE_KEY.lastIndex = at;
    while (BEFORE_THE_KEY.test(text)) at = BEFORE_THE_KEY.lastIndex;
    KEY_CONTENT.lastIndex = at;
    if (KEY_CONTENT.test(text)) return true;
  }
  return false;
}

/** Whether a text is, as a whole, a JSON object or list. */
function isJsonContainer(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** What a text is by its shape: a private key (PEM, as it is or in base64, or JWK), or an address with a password. */
function shapeOf(text: string): Shape {
  const whole = text.trim();
  const keyFile = (pem: string): Shape => ({
    kind: WHOLE_PEM.test(pem.trim()) ? 'whole' : 'inside',
    what: 'a private key',
  });
  if (holdsPrivateKey(text)) return keyFile(whole);
  // the whole text as base64, or a part of it that is a PEM file in base64
  const encodings = WHOLE_BASE64.test(whole) ? [whole] : [];
  for (const [encoded] of text.matchAll(PEM_IN_BASE64)) {
    encodings.push(encoded);
  }
  for (const encoded of encodings) {
    const decoded = Buffer.from(encoded, 'base64').toString('latin1');
    if (!holdsPrivateKey(decoded)) continue;
    return encoded === whole
      ? keyFile(decoded)
      : { kind: 'inside', what: 'a private key' };
  }
  if (FILE_KEY_TYPE.test(text) && FILE_PRIVATE_KEY_MEMBER.test(text)) {
    return {
      kind: isJsonContainer(text) ? 'whole' : 'inside',
      what: 'a private key',
    };
  }
  for (const [, , password] of text.matchAll(URL_PASSWORD)) {
    if (!WHOLE_REFERENCE.test(password.replace(/^\\/, ''))) {
      return {
        kind: ONE_ADDRESS.test(whole) ? 'whole' : 'inside',
        what: 'an address with a password',
      };
    }
  }
  return NO_SECRET;
}

/** Whether a text that stands where a secret is holds none: nothing, or only the name of a value that is filled in later. */
const holdsNothing = (text: string): boolean =>
  text === '' || WHOLE_REFERENCE.test(text) || STOCK_REFERENCES.includes(text);

/**
 * One value that the walk has still to look at: what it is called, the step of what holds it, and whether it stands at or below a
 * name of a secret. A place is told by the chain of the steps, so that the walk of a deep object costs its size and not the
 * square of its depth.
 */
type Step = {
  value: unknown;
  name?: string | number;
  above?: Step;
  secret: boolean;
};

/** The last names of the place of a step, from the top of them down, at most `length` of them. */
function lastOf(step: Step, length: number): SecretPath {
  const names: SecretPath = [];
  for (let next = step; next.above && names.length < length;) {
    names.push(next.name);
    next = next.above;
  }
  return names.reverse();
}

/** The place of a step, from the top. */
const pathOf = (step: Step): SecretPath => lastOf(step, Infinity);

/** Whether the member of a step holds a secret by its name or by the place where it stands. */
function isSecretMember(holder: object, step: Step): boolean {
  const name = String(step.name);
  if (
    SHARED_SECRET_PLACES.some((place) => {
      const last = lastOf(step, place.length);
      return (
        last.length === place.length &&
        place.every((member, index) => last[index] === member)
      );
    })
  ) {
    return true;
  }
  if (!isSecretMemberName(name)) return false;
  // the name of the member that holds the object: the entries of a list have that of the list
  let parent = '';
  for (let next = step.above; next?.above; next = next.above) {
    if (typeof next.name === 'string') {
      parent = next.name;
      break;
    }
  }
  return !(isLabel(holder, parent, name) || isAttributeMapKey(lastOf(step, 3)));
}

/** Whether a member of a key set, at any depth, is one that only a private or a symmetric key has. */
function hasPrivateMember(value: object): boolean {
  const left: unknown[] = [value];
  const seen = new Set<unknown>();
  while (left.length > 0) {
    const next = left.pop();
    if (next === null || typeof next !== 'object' || seen.has(next)) continue;
    seen.add(next);
    for (const [name, member] of Object.entries(next)) {
      if (SECRET_JWK_MEMBERS.includes(name)) return true;
      left.push(member);
    }
  }
  return false;
}

/** The members of an object, or the entries of a list, as steps of the walk, in the order that the walk takes them. */
function stepsOf(holder: object, above: Step): Step[] {
  const { secret } = above;
  if (Array.isArray(holder)) {
    return entryPlacesOf(holder).map((place) => ({
      value: holder[place],
      name: place,
      above,
      secret,
    }));
  }
  const isJwk = typeof (holder as Record<string, unknown>).kty === 'string';
  return Object.keys(holder)
    .sort()
    .map((name) => {
      const step: Step = {
        value: (holder as Record<string, unknown>)[name],
        name,
        above,
        secret: false,
      };
      step.secret =
        secret ||
        (isJwk && SECRET_JWK_MEMBERS.includes(name)) ||
        isSecretMember(holder, step);
      return step;
    });
}

/**
 * Find the secrets of an object that a pull writes. A value is one that a variable has to stand for when
 * - it is a text at a member whose name holds a secret (the narrow list, by the whole name), at the shared secret of the
 *   authentication settings, at a private member of a JWK, or anywhere below such a member, and it is not empty, a whole
 *   reference (`&{name}` or `${name}`) or the stock reference of ForgeOps; or
 * - it is, as a whole, a private key (PEM, also in base64, or a JWK as a JSON text), a key set (`jwkSet`, `jwks`) that holds
 *   private or secret key material or cannot be read, or an address with a password.
 * `null`, a boolean, an empty object or list and an encrypted value of the shape that IDM writes (`$crypto`) stay. A member that
 * says password or key and names something else stays (`headerPassword`, the words of a translation, the `key` of a SAML
 * attribute map). No variable can stand for a number that is a secret, or for a secret that is a part of a text (a private key
 * or an address with a password inside a script), or for a key set object that holds private material that cannot be told member
 * by member: the first of these refuses the object.
 * @param {unknown} data the object; it is not changed
 * @param {boolean} escaped Optional. True when every `${` of the object was escaped for a file (`\${`), so that a reference that
 * the tenant holds is read as the reference it is. Default: false
 * @returns {PulledSecrets} the places of the values that get a variable, in the order of the walk (the members of an object by
 * name, the entries of a list by place), or why the object cannot be written
 */
export function findPulledSecrets(
  data: unknown,
  { escaped = false }: { escaped?: boolean } = {}
): PulledSecrets {
  const places: SecretPath[] = [];
  // the objects that were walked, and whether each was walked below a name of a secret: one that is reached that way after it
  // was reached another way is walked again, so that the way it was first reached does not decide
  const seen = new Map<object, boolean>();
  const stack: Step[] = [{ value: data, secret: false }];
  for (let step = stack.pop(); step; step = stack.pop()) {
    const { value, name, secret } = step;
    const refused = (reason: string): PulledSecrets => ({
      refused: { path: pathOf(step), reason },
    });
    if (typeof value === 'string') {
      const text = escaped && value.startsWith('\\${') ? value.slice(1) : value;
      if (holdsNothing(text)) continue;
      const shape = shapeOf(text);
      const isKeySet =
        typeof name === 'string' && holdsSecretKeySet(name, text);
      if (secret || isKeySet || shape.kind === 'whole') {
        places.push(pathOf(step));
      } else if (shape.kind === 'inside') {
        return refused(
          `holds ${shape.what} inside a text, which no variable can stand for`
        );
      }
      continue;
    }
    if (typeof value === 'number' || typeof value === 'bigint') {
      if (secret) {
        return refused(
          'is a number, and a variable cannot stand for a secret that is a number'
        );
      }
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    const before = seen.get(value);
    if (before === true || (before === false && !secret)) continue;
    if (isEncryptedValue(value)) continue;
    seen.set(value, secret);
    if (
      Array.isArray(value) &&
      value.length > 1 &&
      value.every((line) => typeof line === 'string') &&
      holdsPrivateKey(value.join('\n'))
    ) {
      return refused(
        'holds a private key in its lines, which no variable can stand for'
      );
    }
    if (
      isObject(value) &&
      typeof name === 'string' &&
      holdsSecretKeySet(name, value) &&
      !hasPrivateMember(value)
    ) {
      return refused(
        'is a key set that may hold private key material that cannot be told apart'
      );
    }
    stack.push(...stepsOf(value, step).reverse());
  }
  return { places };
}

/**
 * The namer of the variables of one pull: it gives no name twice, so that two secrets never share a variable (see
 * `createReferenceNamer`, which this is, with `_` for the separator and checksums in capitals).
 * @returns {ReferenceNamer} the namer
 */
export function createVariableNames(): ReferenceNamer {
  return createReferenceNamer({
    separator: '_',
    checksum: (text, length) => checksumOf(text, length).toUpperCase(),
  });
}

/** How many hexadecimal characters of a checksum a name that does not say the exact name ends with. */
const CHECKSUM_LENGTH = 8;

/**
 * The name of the variable that stands for a secret of an object, `<TYPE>_<REALM>_<OBJECT>_<MEMBER>` (no realm for a type that
 * lives once for the tenant, no object for a type that has one). A realm of letters and digits, an object name of letters, digits
 * and hyphens and members of letters, digits, hyphens and underscores stay readable: they are written in capitals, each hyphen
 * as an underscore. Anything else is written with its other characters as underscores and ends with the checksum of the exact
 * names, so that two places do not give one variable. A name that the namer has given already gets a checksum, and a name that
 * is longer than `ESV_NAME_LIMIT` characters is cut and ends with one.
 * @param {object} parts what the variable stands for
 * @param {string} parts.type the key of the type
 * @param {string} parts.realm Optional. The folder of the realm of the object
 * @param {string} parts.name Optional. The name of the object; none for the one object of a type
 * @param {SecretPath} parts.path the place of the secret in the object
 * @param {ReferenceNamer} names the namer of the pull
 * @returns {string} the name of the variable
 */
export function secretVariableName(
  {
    type,
    realm,
    name,
    path,
  }: { type: string; realm?: string; name?: string; path: SecretPath },
  names: ReferenceNamer
): string {
  const parts = [type, realm ?? '', name ?? '', ...path.map(String)];
  const exact = JSON.stringify(parts);
  const readable =
    (!realm || /^[A-Za-z0-9]+$/.test(realm)) &&
    (!name || /^[A-Za-z0-9-]+$/.test(name)) &&
    path.every((member) => /^[A-Za-z0-9_-]+$/.test(String(member)));
  const words = parts
    .map((part) =>
      part
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
    )
    .filter(Boolean)
    .join('_');
  const base = readable
    ? words
    : `${words.slice(0, ESV_NAME_LIMIT - CHECKSUM_LENGTH - 1).replace(/_$/, '')}_${checksumOf(exact, CHECKSUM_LENGTH).toUpperCase()}`;
  return names.nameOf(base, exact);
}
