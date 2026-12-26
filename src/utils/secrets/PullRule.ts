/**
 * The rule of a pull for the secrets of one object (see `index.ts` of this folder for the whole of the rules): what may stand at
 * a name or a shape of a secret is left as it is, everything else there gets a variable in its place, and what no variable can
 * stand for keeps the object out of the file set. The names, the shapes and the places are the ones of this folder. Pure: it
 * reads no tenant and no file, keeps no state outside the namer that the caller makes for one pull, and prints nothing. The
 * engines of the file sets apply it for the types whose rule says so (core record 0032, every pull of a type says what it does
 * about secrets).
 */
import { isSensitiveHeaderName } from '../SensitiveDataUtils';
import { holdsSecretKeySet, SECRET_JWK_MEMBERS } from './KeySets';
import { headerPairName } from './MaskResults';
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
import { isResultSecretName } from './SecretNames';
import {
  isAttributeMapKey,
  isEntryName,
  isHeaderMapName,
  isLabel,
  isPropertyDefinition,
  isSecretMappingDefault,
  SCHEMA_VALUE_MEMBERS,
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
  SCHEME_AND_REFERENCE,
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

/**
 * A whole text that can be base64, long enough to hold a key, as the source of a script is read. A count and then a `*` and not
 * `{64,}`, which runs the engine out of stack on a text of some megabytes.
 */
const WHOLE_BASE64 = /^[A-Za-z0-9+/\r\n]{64}[A-Za-z0-9+/\r\n]*={0,2}$/;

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

/**
 * Whether a text that stands where a secret is holds none: nothing, or only the name of a value that is filled in later, with
 * or without the scheme of a header.
 */
const holdsNothing = (text: string): boolean =>
  text === '' ||
  WHOLE_REFERENCE.test(text) ||
  SCHEME_AND_REFERENCE.test(text) ||
  STOCK_REFERENCES.includes(text);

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
  /** true at and below the object of a SAML entity provider, whose maps name their entries with `key` */
  provider: boolean;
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

/** The name of the member that holds the object of a step: the entries of a list have that of the list. */
function parentOf(step: Step): string {
  for (let next = step.above; next?.above; next = next.above) {
    if (typeof next.name === 'string') return next.name;
  }
  return '';
}

/** Whether a name says that its member holds a secret: the narrow list, and the names that the results of the AI tools hide. */
const namesSecret = (name: string, value: unknown): boolean =>
  isSecretMemberName(name) || isResultSecretName(name, value);

/**
 * Whether the member of a step holds a secret by the place where it stands, although its own name says nothing: a header that
 * carries a credential (in a map of headers, or beside its name), the default that the definition of a property or a mapping
 * gives a secret.
 */
function isSecretByPlace(holder: object, step: Step): boolean {
  const name = String(step.name);
  const parent = parentOf(step);
  if (isHeaderMapName(parent) && isSensitiveHeaderName(name)) return true;
  if (
    name === 'value' &&
    headerPairName(holder as Record<string, unknown>, parent) !== undefined
  ) {
    return true;
  }
  if (isSecretMappingDefault(holder, name)) return true;
  // the definition of a property that is called like a secret may give it a value
  const definition = step.above;
  return (
    SCHEMA_VALUE_MEMBERS.has(name) &&
    typeof definition?.name === 'string' &&
    definition.above?.name === 'properties' &&
    namesSecret(definition.name, holder) &&
    isPropertyDefinition('properties', holder)
  );
}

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
  if (!namesSecret(name, step.value)) return isSecretByPlace(holder, step);
  // the name of the header of a pair of a name and a value is no secret, although the pair calls it `key`
  const parent = parentOf(step);
  if (headerPairName(holder as Record<string, unknown>, parent) === name) {
    return false;
  }
  return !(
    isLabel(holder, parent, name) ||
    isAttributeMapKey(lastOf(step, 3)) ||
    isEntryName(name, parent, step.provider) ||
    isPropertyDefinition(parent, step.value)
  );
}

/** Whether a value is the wrapper that AM puts around a property: only the members `inherited` and `value`. */
const isWrapper = (value: unknown): value is { value: unknown } =>
  isObject(value) &&
  Object.hasOwn(value, 'value') &&
  Object.keys(value).every((name) => name === 'inherited' || name === 'value');

/** What a key set of an object or a list is, without the wrappers that AM puts around a property. */
function unwrappedKeySet(value: unknown): unknown {
  let inner = value;
  const seen = new Set<unknown>();
  while (isWrapper(inner) && !seen.has(inner)) {
    seen.add(inner);
    inner = inner.value;
  }
  return inner;
}

/** A value of a member of a key that the walk can judge: a text, a number, a boolean or a list of texts. */
const isPlainKeyValue = (value: unknown): boolean =>
  typeof value !== 'object' ||
  value === null ||
  (Array.isArray(value) && value.every((entry) => typeof entry === 'string'));

/**
 * Whether the private material of a key set can be replaced member by member: it is a key, a list of keys or `{ keys }`, every
 * key is an object with a text `kty` whose members hold texts, numbers, booleans or lists of texts, and at least one private
 * member is there, spelled as RFC 7517 writes it. A private member anywhere else would be written as it is.
 */
function holdsKeysToSplit(value: unknown): boolean {
  const keys = Array.isArray(value)
    ? value
    : isObject(value) &&
        Object.hasOwn(value, 'keys') &&
        Array.isArray(value.keys)
      ? Object.keys(value).length === 1
        ? value.keys
        : undefined
      : [value];
  if (keys === undefined) return false;
  let found = false;
  for (const key of keys) {
    if (!isObject(key) || typeof key.kty !== 'string') return false;
    for (const [name, member] of Object.entries(key)) {
      const secret = SECRET_JWK_MEMBERS.includes(name);
      if (!secret && SECRET_JWK_MEMBERS.includes(name.toLowerCase())) {
        return false;
      }
      if (!isPlainKeyValue(member)) return false;
      found ||= secret;
    }
  }
  return found;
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
      provider: above.provider,
    }));
  }
  const object = holder as Record<string, unknown>;
  const provider =
    above.provider ||
    ['identityProvider', 'serviceProvider'].some(
      (role) => Object.hasOwn(object, role) && isObject(object[role])
    );
  const isJwk = Object.hasOwn(object, 'kty') && typeof object.kty === 'string';
  return Object.keys(holder)
    .sort()
    .map((name) => {
      const step: Step = {
        value: object[name],
        name,
        above,
        secret: false,
        provider,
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
 * - it is a text at a member whose name holds a secret (the narrow list and the names that the results of the AI tools hide,
 *   by the whole name), at the shared secret of the authentication settings, at a private member of a JWK, at a header that
 *   carries a credential (in a map of headers, or as the `value` beside its name), at the default that the definition of a
 *   property with such a name or a mapping of one gives it, or anywhere below such a member, and it is not empty, a whole
 *   reference (`&{name}` or `${name}`) or the stock reference of ForgeOps; or
 * - it is, as a whole, a private key (PEM, also in base64, or a JWK as a JSON text), a key set (`jwkSet`, `jwks`) that holds
 *   private or secret key material or cannot be read, or an address with a password.
 * `null`, a boolean, an empty object or list and an encrypted value of the shape that IDM writes (`$crypto`) stay. A member that
 * says password or key and names something else stays (`headerPassword`, the words of a translation, the `key` of a SAML
 * attribute map or of the encryption of a property, the definition of a property that is called like a secret). No variable can
 * stand for a number that is a secret, or for a secret that is a part of a text (a private key or an address with a password
 * inside a script), or for a key set of objects whose private material cannot be replaced member by member: the first of these
 * refuses the object.
 * @param {unknown} data the object; it is not changed
 * @param {boolean} options.escaped Optional. True when every `${` of the object was escaped for a file (`\${`), so that a reference that
 * the tenant holds is read as the reference it is. Default: false
 * @returns {PulledSecrets} the places of the values that get a variable, in the order of the walk (the members of an object by
 * name, the entries of a list by place), or why the object cannot be written
 */
export function findPulledSecrets(
  data: unknown,
  options: { escaped?: boolean } = {}
): PulledSecrets {
  const escaped = Object.hasOwn(options, 'escaped') && options.escaped === true;
  const places: SecretPath[] = [];
  // the objects that were walked, and whether each was walked below a name of a secret: one that is reached that way after it
  // was reached another way is walked again, so that the way it was first reached does not decide
  const seen = new Map<object, boolean>();
  // the root holds each member of a step itself, so that nothing on `Object.prototype` is read for one
  const stack: Step[] = [
    {
      value: data,
      name: undefined,
      above: undefined,
      secret: false,
      provider: false,
    },
  ];
  for (let step = stack.pop(); step; step = stack.pop()) {
    const { value, name } = step;
    let { secret } = step;
    const refused = (reason: string): PulledSecrets => ({
      refused: { path: pathOf(step), reason },
    });
    if (typeof value === 'string') {
      // as the tenant holds it: the `${` of a file are escaped
      const text = escaped ? value.replaceAll('\\${', '${') : value;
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
    // a key set that AM holds as a text in a wrapper is replaced as that text is; one of objects only when every private member
    // of it can be replaced
    if (!secret && typeof name === 'string' && holdsSecretKeySet(name, value)) {
      const inner = unwrappedKeySet(value);
      if (typeof inner === 'string') {
        secret = step.secret = true;
      } else if (!holdsKeysToSplit(inner)) {
        return refused(
          'is a key set that may hold private key material that cannot be told apart'
        );
      }
    }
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
    // one by one: a spread of a very wide object runs the engine out of stack
    const steps = stepsOf(value, step);
    for (let next = steps.length - 1; next >= 0; next -= 1) {
      stack.push(steps[next]);
    }
  }
  return { places };
}

/**
 * The namer of the variables of one pull: it gives no name twice, so that two secrets never share a variable, and gives the same
 * place of the same object the same name again, so that an object that two files hold (a node of two journeys) names one
 * variable (see `createReferenceNamer`, which this is, with `_` for the separator and checksums in capitals).
 * @returns {ReferenceNamer} the namer
 */
export function createVariableNames(): ReferenceNamer {
  const namer = createReferenceNamer({
    separator: '_',
    checksum: (text, length) => checksumOf(text, length).toUpperCase(),
  });
  const given = new Map<string, string>();
  return {
    nameOf: (base, original) => {
      const earlier = given.get(original);
      if (earlier !== undefined) return earlier;
      const name = namer.nameOf(base, original);
      given.set(original, name);
      return name;
    },
  };
}

/** How many hexadecimal characters of a checksum a name that does not say the exact name ends with. */
const CHECKSUM_LENGTH = 8;

/** A realm or an object name that the words of a variable say exactly: no other one gives the same words. */
const SAID_AS_IT_IS = /^[a-z0-9]+$/;

/**
 * The name of the variable that stands for a secret of an object, `<TYPE>_<REALM>_<OBJECT>_<MEMBER>` (no realm for a type that
 * lives once for the tenant, no object for a type that has one). The name depends on the object and the place alone, never on
 * what else is pulled, so that a value that a person keeps for a variable never goes to another object: a realm and an object
 * name of lower-case letters and digits, with members of letters, digits, hyphens and underscores, stay readable (written in
 * capitals, each hyphen as an underscore). Anything else could give the words of another object (`a-b` and `a.b`, `Zion` and
 * `zion`, an object `a` with `b.password` and an object `a-b` with `password`), so it is written with its other characters as
 * underscores and ends with the checksum of the exact names. A name that is longer than `ESV_NAME_LIMIT` characters is cut and
 * ends with one.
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
    (!realm || SAID_AS_IT_IS.test(realm)) &&
    (!name || SAID_AS_IT_IS.test(name)) &&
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
