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
  type SecuritySecretFamily,
  type SecuritySecretPurpose,
} from './SecretLabels';

/** The most secret stores of a realm and mappings of a store that the source reads. */
const MAX_STORES = 500;
const MAX_MAPPINGS = 5000;
/** The longest id of a store or of its type, and the longest label. */
const MAX_NAME = 256;
const MAX_LABEL = 1024;

const READ_ERROR = 'Error reading security secret mappings';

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
}

/** The reads of the source, replaced in tests. */
export interface SecretMappingReaders {
  readStores: typeof readSecretStores;
  readMappings: typeof readSecretStoreMappings;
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
function derived<T>(derive: () => T): T {
  try {
    return derive();
  } catch (error) {
    throw new FrodoError(
      error instanceof MappingProblem
        ? `${READ_ERROR}: ${error.message}`
        : `${READ_ERROR}: the answer cannot be read`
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
  const asked = async <T>(read: () => Promise<T>): Promise<T> => {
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
  const records = new Map<string, SecuritySecretMapping>();
  for (const store of stores) {
    if (!canSecretStoreHaveMappings(store.type)) continue;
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
        const label = textOf(
          mapping,
          'secretId',
          `secret mapping ${index + 1}`,
          MAX_LABEL
        );
        const _id = `${store.id}/${label}`;
        if (!records.has(_id))
          records.set(_id, {
            _id,
            label,
            store: store.id,
            ...classifySecretLabel(label),
          });
      }
    });
  }
  const read = [...records.values()];
  tell(
    onUnknownLabels,
    read.filter(
      (record) => record.family === 'unknown' && record.purpose !== 'other'
    ).length
  );
  return read;
}
