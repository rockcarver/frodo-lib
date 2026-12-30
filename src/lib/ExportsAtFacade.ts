/**
 * The secrets of a classic export and import, at the facade. What an `export*` function of the facade returns, and what it hands
 * to a result callback, has its secrets encrypted with frodo's key (`utils/secrets/ExportSecrets.ts`); an `import*` function has
 * every encrypted entry of its arguments opened before it runs. The library's own code calls the functions of the ops modules,
 * which are not wrapped, so that pulls, pushes and security reads see what the tenant answers. In a call of the MCP tool runtime
 * nothing is encrypted or opened, and no key is read. An entry is bound to the place of its value, so this says how the objects
 * that a function hands on or takes are read, where they are no export document.
 */
import { FrodoError } from '../ops/FrodoError';
import { State } from '../shared/State';
import { printMessage, verboseMessage } from '../utils/Console';
import {
  exportOpeningKeys,
  exportSealer,
  type ExportKey,
} from '../utils/ExportKeys';
import {
  areSecretsAsGiven,
  withUnopenedOutcome,
  type UnopenedOutcome,
} from '../utils/secrets/ExportContext';
import { refusalMessage } from '../utils/secrets/ExportRefusal';
import {
  hasExportMetadata,
  type Reading,
} from '../utils/secrets/ExportSecretPlace';
import {
  createOpener,
  openExportSecrets,
  sealExportSecrets,
  type ExportOpener,
  type NotOpened,
} from '../utils/secrets/ExportSecrets';
import { placeInWords } from '../utils/secrets/KeepStored';

/** The `export*` functions of the facade whose results are written as the tenant answers them. */
export const EXPORTS_NOT_ENCRYPTED: ReadonlySet<string> = new Set([
  // the raw configuration that `config-manager pull raw` writes, a pull
  'rawConfig.exportRawConfig',
]);

/**
 * The section of the objects that an `export*` function hands to its callback, so that a secret of one opens in an export
 * document that holds it. The functions that are not named here hand documents, or objects that no document holds.
 */
const CALLBACK_SECTIONS: ReadonlyMap<string, string> = new Map([
  ['exportAdminFederationProviders', 'idp'],
  ['exportApplications', 'managedApplication'],
  ['exportCIMDProfiles', 'cimdProfile'],
  ['exportConfigEntities', 'idm'],
  ['exportOAuth2Clients', 'application'],
  ['exportOAuth2TrustedJwtIssuers', 'trustedJwtIssuer'],
  ['exportPolicies', 'policy'],
  ['exportPoliciesByPolicySet', 'policy'],
  ['exportPolicySets', 'policyset'],
  ['exportScripts', 'script'],
  ['exportScriptTypes', 'scripttype'],
  ['exportSecretStores', 'secretstore'],
  ['exportServers', 'server'],
  ['exportServices', 'service'],
  ['exportSocialIdentityProviders', 'idp'],
  ['exportSoftwarePublishers', 'softwarePublisher'],
]);

/** The functions whose data is a full export or an AM configuration export, with a global part and realms. */
const FULL_EXPORTS: ReadonlySet<string> = new Set([
  'exportAmConfigEntities',
  'exportFullConfiguration',
  'importAmConfigEntities',
  'importFullConfiguration',
]);

/** How the data of an export or import function is read: the function says it, never the data. */
const documentOf = (name: string): Reading =>
  FULL_EXPORTS.has(name) ? 'full' : 'document';

/**
 * How the data of an import is read. Two functions do not take an export document: a raw configuration object, of which no
 * export writes a secret, and a part of a configuration entity of IDM, of which an export writes one only for a managed
 * object definition.
 * @param {string} name the name of the function
 * @param {unknown[]} args its arguments
 * @returns {Reading} how its data is read
 */
function readingOfImport(name: string, args: unknown[]): Reading {
  if (name === 'importRawConfig') return 'none';
  if (name === 'importSubConfigEntity') {
    return args[0] === 'managed' ? { section: 'managedObject' } : 'none';
  }
  return documentOf(name);
}

/** Set on a function of the facade that is wrapped here. */
export const WRAPPED = Symbol('secrets of exports and imports');

type Func = (...args: unknown[]) => unknown;

/** The ids of the keys that a warning about the key was given for, so that it is said once for each in a process. */
const explained = new Set<string>();

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

/** The key that the secrets are encrypted with, in words. */
function keyInWords(key: ExportKey): string {
  if (key.source === 'export key') return 'the export key';
  return key.path
    ? `the frodo key of this machine (${key.path})`
    : "frodo's master key";
}

/** Say what was encrypted, never a value. */
function sayEncrypted(
  counts: Map<string, number>,
  key: ExportKey,
  keyId: string,
  state: State
): void {
  const warn = (message: string) =>
    printMessage({ message, type: 'warn', state });
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const sections = [...counts]
    .map(([section, count]) =>
      section ? `${count} in ${section}` : `${count}`
    )
    .join(', ');
  warn(
    `Encrypted ${plural(total, 'secret')} of the export (${sections}) with ${keyInWords(key)}.`
  );
  if (key.created) {
    warn(
      `A new master key file was made at ${key.path}. Back it up: without it the encrypted secrets of this export cannot be recovered.`
    );
  }
  if (!explained.has(keyId)) {
    explained.add(keyId);
    warn(
      'Only that key opens them: an import without it leaves the secrets of the tenant as they are. Keep the key, above all on a machine that is thrown away.'
    );
  }
}

/** Encrypts the values of one call of an export function, and says at the end what was encrypted. */
function sealing(state: State, name: string) {
  let key: ExportKey;
  let keyId: string;
  const fromCallbacks = new Map<string, number>();
  const sealer = () => {
    const made = exportSealer(state);
    key = made.key;
    keyId = made.sealer.keyId;
    return made.sealer;
  };
  const seal = <T>(data: T, reading?: Reading) => {
    try {
      return sealExportSecrets(data, sealer, reading);
    } catch (error) {
      throw new FrodoError(
        'The export holds secrets and they cannot be encrypted, so nothing is exported in the clear',
        error as Error
      );
    }
  };
  return {
    handed<T>(data: T, section: string | undefined): T {
      const oneObject = section !== undefined && !hasExportMetadata(data);
      const sealed = seal(data, oneObject ? { section } : undefined);
      for (const [section, count] of sealed.counts) {
        fromCallbacks.set(section, (fromCallbacks.get(section) ?? 0) + count);
      }
      return sealed.data;
    },
    // what an export function returns is an export document
    returned<T>(data: T): T {
      const sealed = seal(data, documentOf(name));
      const counts = sealed.counts.size > 0 ? sealed.counts : fromCallbacks;
      if (counts.size > 0) sayEncrypted(counts, key, keyId, state);
      return sealed.data;
    },
  };
}

/** An export function whose result, and what it hands to its callbacks, has its secrets encrypted. */
function encrypting(method: Func, state: State, name: string): Func {
  const section = CALLBACK_SECTIONS.get(name);
  return async function (this: unknown, ...args: unknown[]) {
    if (areSecretsAsGiven()) return method.apply(this, args);
    const call = sealing(state, name);
    const wrapped = args.map((argument) =>
      typeof argument === 'function'
        ? (...results: unknown[]) =>
            (argument as Func)(
              ...results.map((result, index) =>
                index === 0 ? result : call.handed(result, section)
              )
            )
        : argument
    );
    return call.returned(await method.apply(this, wrapped));
  };
}

/** Why secrets cannot be opened, in words. */
const WHY: Readonly<Record<NotOpened, string>> = {
  'no key': 'there is no key to open them with here',
  'other key': 'they are encrypted with another key',
  altered: 'they were changed after the export',
  'earlier version':
    'an earlier version of frodo encrypted them in a format that is no longer opened, export them again',
  'newer version': 'a newer version of frodo encrypted them',
  'too many salts': 'the data holds entries of too many salts',
};

/** Say what the import did with the secrets that it could not open. */
function sayOutcome(outcome: UnopenedOutcome, state: State): void {
  const { kept, left, unchanged } = outcome;
  if (kept + left + unchanged === 0) return;
  printMessage({
    message: `Secrets that could not be opened: ${plural(kept, 'value')} of the tenant kept, ${plural(left, 'value')} left out, ${plural(unchanged, 'object')} left unchanged.`,
    type: 'warn',
    state,
  });
}

/** An import function whose arguments have their encrypted entries opened. */
function opening(method: Func, state: State, name: string): Func {
  return async function (this: unknown, ...args: unknown[]) {
    if (areSecretsAsGiven()) return method.apply(this, args);
    let opener: ExportOpener;
    const keys = () => (opener ??= createOpener(exportOpeningKeys(state)));
    let opened = 0;
    const reasons = new Map<NotOpened, number>();
    const reading = readingOfImport(name, args);
    const read = args.map((argument) => {
      const result = openExportSecrets(argument, keys, reading);
      if ('malformed' in result) {
        throw new FrodoError(
          `The data holds the member "$frodoSecret" in an object that is no encrypted entry, at ${placeInWords(result.malformed)}. Nothing was imported.`
        );
      }
      if ('refused' in result) {
        throw new FrodoError(
          `${refusalMessage(result.refused, result.why)} Nothing was imported.`
        );
      }
      opened += result.opened;
      for (const { why } of result.unopened) {
        reasons.set(why, (reasons.get(why) ?? 0) + 1);
      }
      return result.data;
    });
    if (opened > 0) {
      verboseMessage({
        message: `Decrypted ${plural(opened, 'secret')} of the data to import.`,
        state,
      });
    }
    if (reasons.size === 0) return method.apply(this, read);
    for (const [why, count] of reasons) {
      printMessage({
        message: `${plural(count, 'encrypted secret')} cannot be opened: ${WHY[why]}. Where the tenant has a value, it is kept.`,
        type: 'warn',
        state,
      });
    }
    return withUnopenedOutcome(async (outcome) => {
      try {
        return await method.apply(this, read);
      } finally {
        sayOutcome(outcome, state);
      }
    });
  };
}

/** A wrapper that shows the name and the parameters of the function that it wraps, to whoever reads them. */
function asItWas(wrapper: Func, method: Func): Func {
  return Object.defineProperties(wrapper, {
    [WRAPPED]: { value: true },
    name: { value: method.name },
    length: { value: method.length },
    toString: { value: () => method.toString() },
  });
}

/**
 * Wrap every `export*` and `import*` function of a facade, or of a part of it, so that the secrets of exports are encrypted and
 * those of imports opened. The objects of the facade are changed in place, once.
 * @param {object} facade the facade, or a part of it such as the IDM operations
 * @param {State} state the state of the facade, for the key and the messages
 * @param {string} path Optional. Where the part stands on the facade, with a dot at the end
 */
export function protectExportsAndImports(
  facade: object,
  state: State,
  path = ''
): void {
  for (const [name, member] of Object.entries(facade)) {
    if (typeof member === 'function') {
      const full = `${path}${name}`;
      const wrap = name.startsWith('export')
        ? !EXPORTS_NOT_ENCRYPTED.has(full) && encrypting
        : name.startsWith('import') && opening;
      if (!wrap || (member as { [WRAPPED]?: boolean })[WRAPPED]) continue;
      (facade as Record<string, unknown>)[name] = asItWas(
        wrap(member as Func, state, name),
        member as Func
      );
    } else if (
      member !== null &&
      typeof member === 'object' &&
      name !== 'state' &&
      name !== 'constants'
    ) {
      protectExportsAndImports(member, state, `${path}${name}.`);
    }
  }
}
