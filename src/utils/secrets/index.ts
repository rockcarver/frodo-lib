/**
 * What counts as a secret, in this one place, and what is done with one (`frodo.utils.secrets`).
 *
 * The rules are data beside this file: the names (`SecretNames.ts`), the shapes of values (`SecretShapes.ts`), the places where
 * a name alone says the wrong thing (`SecretPlaces.ts`) and the key sets (`KeySets.ts`). Every output and every pull of the
 * library reads them there; `SecretRulesGuard.unit.test.ts` fails on a list of secret names anywhere else. A secret is never
 * written to a file in the clear (core record 0033, secrets are never exported in the clear): a pull writes a variable or a
 * reference for it, and a classic export encrypts it (`ExportSecrets.ts`), bound to the place where it stands
 * (`ExportSecretPlace.ts`).
 */
import { FrodoError } from '../../ops/FrodoError';
import { State } from '../../shared/State';
import { printMessage } from '../Console';
import { redactDebugMessage } from '../ErrorSerializationUtils';
import { exportOpeningKeys, exportSealer } from '../ExportKeys';
import { redactRecordedSecrets } from '../RecordingSecrets';
import { refusalMessage } from './ExportRefusal';
import {
  createOpener,
  openExportSecrets,
  sealExportSecrets,
} from './ExportSecrets';
import { placeInWords } from './KeepStored';
import {
  holdsSecretKeySet,
  redactKeySets,
  type RedactedKeySet,
} from './KeySets';
import {
  createReferenceNamer,
  replaceSecrets as replaceSecretMembers,
  type ReplacedSecret,
} from './ReplaceSecrets';
import { isAttributeMapKey, isLabel } from './SecretPlaces';
import { FILE_PEM_PRIVATE_KEY } from './SecretShapes';

export type { ReplacedSecret };

/** A key set that was not written to a file: the property that held it and the variable that stands for it. */
export type ReplacedKeySet = RedactedKeySet;

/** An object whose key sets are safe to write to a file, and what was replaced in it. */
export type SafeKeySets = {
  /** a copy of the object with a placeholder in the place of every key set that holds private or secret key material */
  data: Record<string, unknown>;
  /** the property of each replaced key set and the variable that stands for it; never a part of a key */
  replaced: ReplacedKeySet[];
};

/** An object that is safe to write to a file, and what was replaced in it. */
export type SafeObject = {
  /** a copy of the object with a reference in the place of every secret */
  data: Record<string, unknown>;
  /** where each secret was and the reference that stands there; never a value */
  replaced: ReplacedSecret[];
};

export type Secrets = {
  /**
   * A value as a person or a log may read it: the values of members whose names say that they are secrets, and what is a secret
   * by its shape (a password of a URL, a token, a private key), are replaced by `<redacted>`, in a text as in an object, and an
   * error is written as a plain object with its secrets replaced. The value is never changed; one that holds no secret is
   * handed back as it is, and one that cannot be read (it holds itself, for example) becomes `<redacted>`. The names are the
   * broad list: a value that is hidden by mistake does no harm in what is only read, so do not write the result back.
   * @param {unknown} value the value
   * @returns {unknown} the value without its secrets
   */
  maskSecrets(value: unknown): unknown;
  /**
   * A text as a person or a log may read it, by the rules of {@link Secrets.maskSecrets}: `password=...`, `"clientSecret":"..."`,
   * `Authorization: Bearer ...`, tokens, private keys and the like are replaced by `<redacted>`, and the rest stays.
   * @param {string} text the text
   * @returns {string} the text without its secrets
   */
  maskSecretText(text: string): string;
  /**
   * An object as a file may hold it: every member whose name holds a secret (the narrow list, by the whole name), every private
   * key and every key set with private or secret key material gets a reference `&{esv.<type>.<name>.<member>}` in its place, so
   * that a person puts the value into the ESV of that name. A reference stays as it is, and so does a member that says password
   * or key and names something else (`headerPassword`, the words of a translation, the `key` of a SAML attribute map). The
   * object is not changed: the result holds a copy of what `JSON.stringify` reads from it.
   * @param {{ data: Record<string, unknown>, type: string, name: string }} options the object, the word of its type and its name, which the references are named after (`connector` and `ldap` give `&{esv.connector.ldap.password}`)
   * @returns {SafeObject} the copy and what was replaced
   */
  replaceSecrets(options: {
    data: Record<string, unknown>;
    type: string;
    name: string;
  }): SafeObject;
  /**
   * An agent, a trusted JWT issuer, an OAuth2 client or a CIMD profile as a file may hold it: a key set (`jwkSet`, also in
   * `signEncOAuth2ClientConfig`) that holds private or secret key material, or that is a text which cannot be read as a key
   * set, gets the placeholder `${<ID>_JWKSET}` in its place; a push fills it from the variable of that name. The pulls of the
   * file sets know the realm and name it `APP_<REALM>_<ID>_JWKSET`. A set of public keys, one that is not set and a
   * placeholder stay. The object is not changed: the result holds a copy of what
   * `JSON.stringify` reads from it.
   * @param {{ data: Record<string, unknown>, id: string, variable?: string }} options the object, its id, which names the variable, and optionally the name of the variable for a caller with names of its own
   * @returns {SafeKeySets} the copy and what was replaced
   */
  replaceKeySets(options: {
    data: Record<string, unknown>;
    id: string;
    variable?: string;
  }): SafeKeySets;
  /**
   * Replace, in place, every secret of one entry of a HAR recording: in the headers, the cookies, the URL, the query, the
   * redirect URL and the bodies of the request and of the response. It is the rule that record mode applies, for the check of
   * committed recordings.
   * @param {unknown} entry an entry of the `log.entries` of a HAR document
   * @returns {string[]} where something was replaced, and what kind; never a value. Empty for an entry that holds no secret
   */
  maskRecordingSecrets(entry: unknown): string[];
  /**
   * The data of an export with its secrets encrypted, as the `export*` functions of the library return it: every value that a
   * pull would write a variable or a reference for, and every value that no variable can stand for, has an entry
   * `{ "$frodoSecret": ... }` in its place. An entry is bound to the place of its value: the section of the export, the id
   * the object stands under and the path to the value, with the ids, names and types on the way, not the realm or the host.
   * So pass an export document or one object in the shape in which it will be opened: an entry that was encrypted in one
   * object does not open in another. The key is the export key of the process environment when one is set, else frodo's
   * master key, which is made when there is none. A reference, an empty value, an encrypted value of the tenant (`$crypto`) and an entry that is there
   * already stay, so that a call on the result of an export changes nothing. What is given is not changed. Call it on data that
   * was read and not exported, before it is written to a file.
   * @param {T} data an export document, with its `meta`, or one object
   * @returns {T} the data with its secrets encrypted, or the data itself when it holds none
   */
  encryptSecrets<T>(data: T): T;
  /**
   * The data of an export with every encrypted entry opened, for a caller that reads what an `export*` function of the library
   * returned. It is opened with whichever of the export key, the master key of the environment and the master key file
   * matches; none is made. An object that an export function handed to its callback is opened in the export document that
   * holds it, such as `{ application: { [client._id]: client } }`. An entry is opened only where an export would write it, at the place that it is bound to (see
   * `encryptSecrets`). The address fields of an object, such as a host or a URL, are not part of that place, so review changes
   * to them in an export that others can edit. What is given is not changed. The `import*` functions of the library do this
   * themselves.
   * @param {T} data the data: an export document, or one object
   * @returns {T} the data in the clear, or the data itself when it holds no entry
   * @throws {FrodoError} when an entry cannot be opened, stands where it was not written, or an object holds the member
   * `$frodoSecret` and is no entry
   */
  decryptSecrets<T>(data: T): T;
};

export default (state: State): Secrets => ({
  encryptSecrets<T>(data: T): T {
    return encryptSecrets(data, state);
  },
  decryptSecrets<T>(data: T): T {
    return decryptSecrets(data, state);
  },
  maskSecrets(value: unknown): unknown {
    return maskSecrets(value);
  },
  maskSecretText(text: string): string {
    return maskSecretText(text);
  },
  replaceSecrets(options: {
    data: Record<string, unknown>;
    type: string;
    name: string;
  }): SafeObject {
    return replaceSecrets(options);
  },
  maskRecordingSecrets(entry: unknown): string[] {
    return maskRecordingSecrets(entry);
  },
  replaceKeySets(options: {
    data: Record<string, unknown>;
    id: string;
    variable?: string;
  }): SafeKeySets {
    return replaceKeySets(options);
  },
});

/** See {@link Secrets.maskSecrets}. */
export function maskSecrets(value: unknown): unknown {
  return redactDebugMessage(value as string | object);
}

/** See {@link Secrets.maskSecretText}. */
export function maskSecretText(text: string): string {
  return redactDebugMessage(String(text)) as string;
}

/** The name of the member that holds the object that a member stands in; the entries of a list have that of the list. */
function parentOf(path: (string | number)[]): string {
  const above = path.slice(0, -1).filter((step) => typeof step === 'string');
  return (above.at(-1) as string | undefined) ?? '';
}

/** See {@link Secrets.replaceSecrets}. */
export function replaceSecrets({
  data,
  type,
  name,
}: {
  data: Record<string, unknown>;
  type: string;
  name: string;
}): SafeObject {
  const copy = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  const replaced = replaceSecretMembers({
    data: copy,
    typeWord: type,
    objectName: name,
    namer: createReferenceNamer(),
    isSecretValue: (member, value) =>
      holdsSecretKeySet(member, value) ||
      (typeof value === 'string' && FILE_PEM_PRIVATE_KEY.test(value)),
    isNoSecret: (holder, path) =>
      isLabel(holder, parentOf(path), String(path.at(-1))) ||
      isAttributeMapKey(path),
  });
  return { data: copy, replaced };
}

/** See {@link Secrets.replaceKeySets}. */
export function replaceKeySets({
  data,
  id,
  variable,
}: {
  data: Record<string, unknown>;
  id: string;
  variable?: string;
}): SafeKeySets {
  const copy = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  return { data: copy, replaced: redactKeySets(copy, id, variable) };
}

/** See {@link Secrets.maskRecordingSecrets}. */
export function maskRecordingSecrets(entry: unknown): string[] {
  return redactRecordedSecrets(entry);
}

/** See {@link Secrets.encryptSecrets}. */
export function encryptSecrets<T>(data: T, state: State): T {
  return sealExportSecrets(data, () => {
    const { sealer, key } = exportSealer(state);
    if (key.created) {
      printMessage({
        message: `A new master key file was made at ${key.path}. Back it up: without it the encrypted secrets cannot be recovered.`,
        type: 'warn',
        state,
      });
    }
    return sealer;
  }).data;
}

/** See {@link Secrets.decryptSecrets}. */
export function decryptSecrets<T>(data: T, state: State): T {
  const opened = openExportSecrets(data, () =>
    createOpener(exportOpeningKeys(state))
  );
  if ('malformed' in opened) {
    throw new FrodoError(
      `The data holds the member "$frodoSecret" in an object that is no encrypted entry, at ${placeInWords(opened.malformed)}`
    );
  }
  if ('refused' in opened) {
    throw new FrodoError(refusalMessage(opened.refused, opened.why));
  }
  if (opened.unopened.length > 0) {
    const { path, why } = opened.unopened[0];
    throw new FrodoError(
      `${opened.unopened.length} encrypted secrets cannot be opened, the first at ${placeInWords(path)}: ${why}`
    );
  }
  return opened.data;
}
