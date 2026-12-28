import {
  createVariableNames,
  findPulledSecrets,
  namePlaces,
  secretVariableName,
  type NamedPlace,
  type NamedPlaces,
  type PulledSecrets,
  type SecretPath,
} from '../../utils/secrets/PullRule';
import { type ReferenceNamer } from '../../utils/secrets/ReplaceSecrets';
import { NAMES_AN_ESV } from '../../utils/secrets/SecretShapes';
import { FrodoError } from '../FrodoError';
import { type ConfigTypeDescriptor } from '../OpsTypes';
import { describePlace } from './SecretReferences';

/**
 * The step of a pull for the secrets of one object, by the rule of its type (`SecretRule` of `OpsTypes.ts`, core record 0032:
 * every pull of a type says what it does about secrets). The engines of the file sets run it: after the overrides are merged in,
 * and, for a type that keeps texts in files of their own, on the object before the texts are cut out of it. The rule itself is
 * `utils/secrets/PullRule.ts`; what a pull does with it, and says of it, is here. A type whose rule is not `replace` is left as it
 * is. The functions here are internal: none is on the facade.
 */

/** A type as the step needs it: its key, which names the variables, its rule, and what the platform does with a reference. */
export type TypeSecrets = Pick<
  ConfigTypeDescriptor,
  'key' | 'secrets' | 'esvNotSubstituted'
>;

/**
 * What the step knows of one object.
 * @property {TypeSecrets} type the type of the object
 * @property {string} realm Optional. The folder of the realm of the object, for a type that is visited by realm
 * @property {string} name Optional. The name of the object, which its variables are named after; empty for the one object of a type
 * @property {string} part Optional. The part of the object that the data is, for an object of more than one file: it comes before the place in the variable, so that two parts never share one
 * @property {ReferenceNamer} names Optional. The namer of the variables of the pull, shared by the objects of one pull
 * @property {(notice: string) => void} tell Optional. Told one sentence for each variable that was written, which never holds a value. An object with a secret is not written when nothing can be told
 * @property {boolean} asAnswered Optional. True for data as the tenant answered it, where no `${` is escaped: only a whole reference stays, and any other text at the place of a secret is one
 */
export type SecretsOfObject = {
  type: TypeSecrets;
  realm?: string;
  name?: string;
  part?: string;
  names?: ReferenceNamer;
  tell?: (notice: string) => void;
  asAnswered?: boolean;
};

/** An object that the rule of its type for secrets keeps out of a file set: why, with the place and never a value. */
export class SecretRefusal extends FrodoError {
  constructor(reason: string) {
    super(`No file is written for it: ${reason}.`);
  }
}

/** The refusal of an object, which says the place and why. */
const refusalOf = ({ path, reason }: { path: SecretPath; reason: string }) =>
  new SecretRefusal(`the value of ${describePlace(path)} ${reason}`);

/** The places of a rule that refused nothing; a refusal is thrown. */
function placesOrRefusal(found: PulledSecrets): SecretPath[] {
  // own members only: a changed `Object.prototype` refuses nothing and names no place
  if (!Object.hasOwn(found, 'places')) {
    throw refusalOf(
      (found as Extract<PulledSecrets, { refused: unknown }>).refused
    );
  }
  return (found as Extract<PulledSecrets, { places: unknown }>).places;
}

/** The names of the places for the variables; a list entry that cannot be named is a refusal. */
function namedOrRefusal(found: NamedPlaces): NamedPlace[] {
  if (!Object.hasOwn(found, 'named')) {
    throw refusalOf(
      (found as Extract<NamedPlaces, { refused: unknown }>).refused
    );
  }
  return (found as Extract<NamedPlaces, { named: unknown }>).named;
}

/** The object or list that holds the value of a place. */
function holderAt(data: object, path: SecretPath): Record<string, unknown> {
  return path
    .slice(0, -1)
    .reduce(
      (holder, step) => (holder as Record<string, unknown>)[step] as object,
      data
    ) as Record<string, unknown>;
}

/**
 * Put a variable in the place of every secret of the data of a file, when the rule of the type is `replace`, and tell each.
 * @param {object} data the data of the file, with every `${` of the object escaped and the overrides merged in; it is changed
 * @param {SecretsOfObject} of what is known of the object
 * @throws {SecretRefusal} if the object holds a secret that no variable can stand for, or holds one and there is nothing to tell
 */
export function applySecretRule(data: object, of: SecretsOfObject): void {
  const { type, realm, name, names = createVariableNames(), tell } = of;
  // own members only: a changed `Object.prototype` names no part and takes no escaping away
  const part = Object.hasOwn(of, 'part') ? of.part : undefined;
  const escaped = !(Object.hasOwn(of, 'asAnswered') && of.asAnswered === true);
  if (type.secrets !== 'replace') return;
  // own members only: a changed `Object.prototype` says nothing of a type
  const esvNotSubstituted =
    Object.hasOwn(type, 'esvNotSubstituted') && type.esvNotSubstituted === true;
  const places = placesOrRefusal(
    findPulledSecrets(data, { escaped, esvNotSubstituted })
  );
  if (places.length > 0 && !tell) {
    throw new SecretRefusal(
      'it holds a secret, and this pull cannot say that it wrote a variable in its place'
    );
  }
  // named before a value is replaced: an entry of a list is named by what it holds
  const named = namedOrRefusal(namePlaces(data, places));
  for (const [index, path] of places.entries()) {
    const variable = secretVariableName(
      {
        type: type.key,
        realm,
        name,
        said: named[index].said,
        path:
          part === undefined ? named[index].path : [part, ...named[index].path],
      },
      names
    );
    const holder = holderAt(data, path);
    const value = holder[path.at(-1)];
    const unread =
      esvNotSubstituted &&
      typeof value === 'string' &&
      NAMES_AN_ESV.test(value);
    holder[path.at(-1)] = `\${${variable}}`;
    tell(
      `The value of ${describePlace(path)} is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name.${unread ? ' The tenant holds a reference to an ESV there, which is not substituted in this type of object: the variable has to hold the secret itself.' : ''}`
    );
  }
}

/**
 * The step on an object before texts are cut out of it into files of their own, which hold no variable: every secret has to stay
 * in the object that the JSON of the object is written from, and no text of a file of its own holds one. Nothing is changed.
 * @param {object} parameters the object before and after its texts are cut out, and the texts
 * @param {TypeSecrets} parameters.type the type of the object
 * @param {object} parameters.before the object as the tenant has it
 * @param {object} parameters.after the object that its JSON is written from, with the texts cut out
 * @param {string[]} parameters.texts the texts of the files of their own
 * @throws {SecretRefusal} if a secret of the object goes into a text, or a text holds one
 */
export function assertSecretsStayInObject({
  type,
  before,
  after,
  texts,
}: {
  type: TypeSecrets;
  before: object;
  after: object;
  texts: string[];
}): void {
  if (type.secrets !== 'replace') return;
  const places = placesOrRefusal(findPulledSecrets(before));
  for (const text of texts) {
    const found = findPulledSecrets({ text });
    if (!Object.hasOwn(found, 'places') || placesOrRefusal(found).length > 0) {
      throw new SecretRefusal(
        'a text that is written to a file of its own holds a secret (a private key, or an address with a password), which no variable can stand for there'
      );
    }
  }
  const kept = new Set(
    placesOrRefusal(findPulledSecrets(after)).map((path) =>
      JSON.stringify(path)
    )
  );
  const lost = places.find((path) => !kept.has(JSON.stringify(path)));
  if (lost) {
    throw new SecretRefusal(
      `the value of ${describePlace(lost)} is a secret and is written to a file of its own, where no variable can stand for it`
    );
  }
}
