import { getSecrets } from '../../../api/cloud/SecretsApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import {
  canSecretStoreHaveMappings,
  readSecretStoreMappings,
  readSecretStores,
} from '../../SecretStoreOps';
import { securityOwnMember } from '../Safety';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';
import {
  classifySecretLabel,
  secretKeyTypes,
  type SecuritySecretFamily,
  type SecuritySecretPurpose,
} from './SecretLabels';

/** The most secret stores of a realm and mappings of a store that the source reads. */
const MAX_STORES = 500;
const MAX_MAPPINGS = 5000;
/** The longest id of a store or of its type, and the longest label. */
const MAX_NAME = 256;
const MAX_LABEL = 1024;
/** The most ESV secrets of the environment and aliases of one mapping that the source of the targets reads. */
const MAX_SECRETS = 10000;
const MAX_ALIASES = 1000;

/** The type of the secret store of a realm of Cloud, the one whose aliases name ESV secrets. */
const ESV_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';

const READ_ERROR = 'Error reading security secret mappings';
const SECRETS_ERROR = 'Error reading security ESV secrets';

/**
 * What the source derives of one secret mapping of a store of a realm: its
 * label and what the label says of the mapped key. Never an alias, which names
 * the secret.
 */
export interface SecuritySecretMapping {
  /** `<store>/<label>`. */
  _id: string;
  label: string;
  store: string;
  purpose: SecuritySecretPurpose;
  family: SecuritySecretFamily;
  /** The types that the key pair of the label can be of (see {@link secretKeyTypes}). */
  keyTypes: string[];
}

/**
 * What the source derives of one mapping of the ESV secret store of a realm and
 * the ESV secrets that it names: counts, and never an alias or the name of a
 * secret.
 */
export interface SecuritySecretMappingTargets {
  /** `<store>/<label>`. */
  _id: string;
  label: string;
  store: string;
  /** How many aliases the mapping has. */
  aliasCount: number;
  /** How many of them name an ESV secret that does not exist. */
  missingCount: number;
  /** Whether the first alias, which names the active secret, is one of them. */
  activeMissing: boolean;
}

/** The reads of the source, replaced in tests. */
export interface SecretMappingReaders {
  readStores: typeof readSecretStores;
  readMappings: typeof readSecretStoreMappings;
}

/** The reads of the source of the targets, replaced in tests. */
export interface SecretMappingTargetReaders extends SecretMappingReaders {
  readSecrets: typeof getSecrets;
}

/** A reason that an answer cannot be used, which is a sentence that names no value. */
class MappingProblem extends Error {}

const refuse = (reason: string): never => {
  throw new MappingProblem(reason);
};

/** A dense copy of an answer that must be a list of at most `max` objects. */
function objectsOf(answer: unknown, what: string, max: number): object[] {
  const copy: unknown = structuredClone(answer);
  if (!Array.isArray(copy)) refuse(`the ${what}s are not a list`);
  const list = copy as unknown[];
  if (list.length > max) refuse(`there are more than ${max} ${what}s`);
  return Array.from({ length: list.length }, (_, index) => {
    const entry = securityOwnMember(list, String(index));
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
      refuse(`${what} ${index + 1} is not an object`);
    return entry as object;
  });
}

function textOf(
  holder: unknown,
  member: string,
  what: string,
  max: number
): string {
  const value = securityOwnMember(holder, member);
  if (typeof value !== 'string' || value === '' || value.length > max)
    refuse(`${what} has no usable ${member}`);
  return value as string;
}

/** An answer is derived or refused with a fixed text, never skipped. */
function derived<T>(derive: () => T, failure = READ_ERROR): T {
  try {
    return derive();
  } catch (error) {
    throw new FrodoError(
      error instanceof MappingProblem
        ? `${failure}: ${error.message}`
        : `${failure}: the answer cannot be read`
    );
  }
}

/** Tell an observer; one that is no function, throws or rejects changes nothing that was read. */
function tell(observer: unknown, count: number): void {
  try {
    if (typeof observer !== 'function') return;
    const told = observer(count) as unknown;
    if (told instanceof Promise) told.catch(() => {});
  } catch {
    // the observer is a caller's code: what it does is no part of the read
  }
}

/**
 * Read the mappings of the secret stores of the realm of the state and take what
 * a source needs of each, once for each store and label. `take` runs on a copy
 * of one mapping; what it refuses, like every answer that cannot be used, makes
 * the source unreadable. A store whose type `reads` turns down is left out.
 */
async function readRealmMappings<T>(
  state: State,
  readers: SecretMappingReaders,
  reads: (storeType: string) => boolean,
  take: (mapping: object, what: string) => T
): Promise<({ _id: string; label: string; store: string } & T)[]> {
  const asked = async <A>(read: () => Promise<A>): Promise<A> => {
    try {
      return await read();
    } catch (error) {
      throw (
        securityNotApplicable(error, state) ??
        securityReadFailure(READ_ERROR, error)
      );
    }
  };
  const answer = await asked(() =>
    readers.readStores({ globalConfig: false, state })
  );
  const stores = derived(() =>
    objectsOf(answer, 'secret store', MAX_STORES).map((store, index) => {
      const what = `secret store ${index + 1}`;
      return {
        id: textOf(store, '_id', what, MAX_NAME),
        type: textOf(securityOwnMember(store, '_type'), '_id', what, MAX_NAME),
      };
    })
  );
  const records = new Map<
    string,
    { _id: string; label: string; store: string } & T
  >();
  for (const store of stores) {
    if (!reads(store.type)) continue;
    const mappings = await asked(() =>
      readers.readMappings({
        secretStoreId: store.id,
        secretStoreTypeId: store.type,
        globalConfig: false,
        state,
      })
    );
    derived(() => {
      for (const [index, mapping] of objectsOf(
        mappings,
        'secret mapping',
        MAX_MAPPINGS
      ).entries()) {
        const what = `secret mapping ${index + 1}`;
        const label = textOf(mapping, 'secretId', what, MAX_LABEL);
        const _id = `${store.id}/${label}`;
        if (!records.has(_id))
          records.set(_id, {
            _id,
            label,
            store: store.id,
            ...take(mapping, what),
          });
      }
    });
  }
  return [...records.values()];
}

/**
 * The secret mappings of the stores of the realm of the state, as the security
 * source reads them: one record for each store and label. On Advanced Identity
 * Cloud the one store of a realm (`ESV`) is read; elsewhere every store of the
 * realm that can hold mappings. The global secret stores are not read. A store
 * list or a mapping list that cannot be read makes the source unreadable.
 *
 * @internal
 * @param options - The state view of the realm, and an observer of the number of mappings whose label the library cannot judge.
 * @param readers - The reads; the library's own when left out.
 * @returns One derived record for each store and label, in the order of the stores and their mappings.
 * @throws SecuritySourceNotApplicableError in the root realm of Cloud when the read is refused.
 * @throws FrodoError if the stores or their mappings cannot be read.
 */
export async function readSecretMappingsSecuritySource(
  {
    state,
    onUnknownLabels,
  }: { state: State; onUnknownLabels?: (count: number) => void },
  readers: SecretMappingReaders = {
    readStores: readSecretStores,
    readMappings: readSecretStoreMappings,
  }
): Promise<SecuritySecretMapping[]> {
  const read = (
    await readRealmMappings(
      state,
      readers,
      canSecretStoreHaveMappings,
      () => ({})
    )
  ).map((record) => {
    const said = classifySecretLabel(record.label);
    return { ...record, ...said, keyTypes: secretKeyTypes(said) };
  });
  tell(
    onUnknownLabels,
    read.filter(
      (record) => record.family === 'unknown' && record.purpose !== 'other'
    ).length
  );
  return read;
}

/** The aliases of a mapping, each the name of a secret. */
function aliasesOf(mapping: object, what: string): string[] {
  const aliases = securityOwnMember(mapping, 'aliases');
  if (!Array.isArray(aliases) || aliases.length > MAX_ALIASES)
    refuse(`${what} has no usable aliases`);
  const list = aliases as unknown[];
  return Array.from({ length: list.length }, (_, index) => {
    const alias = securityOwnMember(list, String(index));
    if (typeof alias !== 'string' || alias === '' || alias.length > MAX_NAME)
      refuse(`alias ${index + 1} of the ${what} is not a usable name`);
    return alias as string;
  });
}

/**
 * The names of the ESV secrets of the environment, from their list, which holds
 * what describes a secret and never a value. A list that was cut would report
 * secrets as missing that are there, so it is refused.
 */
async function readSecretNames(
  state: State,
  reader: typeof getSecrets
): Promise<Set<string>> {
  let answer: unknown;
  try {
    answer = await reader({ state });
  } catch (error) {
    throw securityReadFailure(SECRETS_ERROR, error);
  }
  return derived(() => {
    const page: unknown = structuredClone(answer);
    if (
      securityOwnMember(page, 'pagedResultsCookie') ||
      Number(securityOwnMember(page, 'remainingPagedResults')) > 0
    )
      refuse('the list was cut: more secrets remain');
    return new Set(
      objectsOf(
        securityOwnMember(page, 'result'),
        'ESV secret',
        MAX_SECRETS
      ).map((secret, index) =>
        textOf(secret, '_id', `ESV secret ${index + 1}`, MAX_NAME)
      )
    );
  }, SECRETS_ERROR);
}

/**
 * The mappings of the ESV secret store of the realm of the state and whether the
 * ESV secrets that they name exist, as the security source reads them (Advanced
 * Identity Cloud): one record for each label, with the number of aliases, the
 * number of those that name no ESV secret and whether the first alias, the
 * active one, is one of them. An alias names a secret by its whole id, the
 * prefix `esv-` included, as the platform looks it up: an alias that differs from
 * an id in any way names no secret. The mappings are read first, then the list of the ESV
 * secrets; either list that cannot be read makes the source unreadable. No alias
 * and no name of a secret is part of a record or of a failure.
 *
 * @internal
 * @param options - The state view of the realm.
 * @param readers - The reads; the library's own when left out.
 * @returns One derived record for each label, in the order of the mappings.
 * @throws SecuritySourceNotApplicableError in the root realm of Cloud when the read of the mappings is refused.
 * @throws FrodoError if the mappings or the ESV secrets cannot be read.
 */
export async function readSecretMappingTargetsSecuritySource(
  { state }: { state: State },
  readers: SecretMappingTargetReaders = {
    readStores: readSecretStores,
    readMappings: readSecretStoreMappings,
    readSecrets: getSecrets,
  }
): Promise<SecuritySecretMappingTargets[]> {
  const mappings = await readRealmMappings(
    state,
    readers,
    (storeType) => storeType === ESV_STORE_TYPE,
    (mapping, what) => ({ aliases: aliasesOf(mapping, what) })
  );
  const secrets = await readSecretNames(state, readers.readSecrets);
  const missing = (alias: string) => !secrets.has(alias);
  return mappings.map(({ _id, label, store, aliases }) => ({
    _id,
    label,
    store,
    aliasCount: aliases.length,
    missingCount: aliases.filter(missing).length,
    activeMissing: aliases.length > 0 && missing(aliases[0]),
  }));
}
