/**
 * What a pull does with the values that a secret label supplies (`utils/secrets/LabelSupplied.ts` says which those are): it reads
 * the secret mappings of the realm and, where they map the label, takes the value out of the file, so that no variable is written
 * for it. It does so only where the mappings were read and map the label; anywhere else the value is written as every other
 * secret is. Internal: none of this is on the facade.
 */
import { type State } from '../../shared/State';
import { type LabelledValue } from '../../utils/secrets/LabelSupplied';
import { isObject } from '../../utils/secrets/ReplaceSecrets';
import { FrodoError } from '../FrodoError';
import {
  canSecretStoreHaveMappings,
  readSecretStoreMappings,
  readSecretStores,
} from '../SecretStoreOps';
import { ownMemberOf, statusWords } from './FileSetEngine';
import { describePlace } from './SecretReferences';

/** The labels that the realms map, by the folder of the realm; a realm that is not there maps none that is known. */
export type MappedLabels = ReadonlyMap<string, ReadonlySet<string>>;

/** The text that an object holds itself under a member, or the empty text. */
const textMemberOf = (value: unknown, member: string): string => {
  const held = isObject(value) ? ownMemberOf(value, member) : undefined;
  return typeof held === 'string' ? held : '';
};

/**
 * Take the values that a mapped label supplies out of the data of a file, and say each.
 * @param {Record<string, unknown>} data the data that holds the values; it is changed
 * @param {LabelledValue[]} values the values that a label replaces, with their places in the data
 * @param {ReadonlySet<string>} mapped Optional. The labels that the realm maps; none when it is left out
 * @param {string} of Optional. What holds the values, for the sentence: `of the node zion`
 * @returns {string[]} one sentence for each value that was taken out, with its place and its label and never the value
 */
export function takeOutSuppliedValues(
  data: Record<string, unknown>,
  values: LabelledValue[],
  mapped: ReadonlySet<string> | undefined,
  of?: string
): string[] {
  return values
    .filter(({ label }) => mapped?.has(label))
    .map(({ path, label }) => {
      const holder = path
        .slice(0, -1)
        .reduce<unknown>(
          (above, member) => ownMemberOf(above as object, member),
          data
        ) as Record<string, unknown>;
      delete holder[path[path.length - 1]];
      return `The value of ${describePlace(path)}${of ? ` ${of}` : ''} is not written: the secret label ${label}, which the realm maps, supplies it, so the file has no variable for it. A realm that the object is pushed to has to map the label too.`;
    });
}

/**
 * The labels that the secret stores of the realm of the state map. The global secret stores are not read.
 * @throws {FrodoError} if the stores or the mappings cannot be read
 */
export async function readMappedSecretLabels(
  state: State
): Promise<Set<string>> {
  const labels = new Set<string>();
  for (const store of await readSecretStores({ globalConfig: false, state })) {
    const type = textMemberOf(ownMemberOf(store, '_type'), '_id');
    if (!canSecretStoreHaveMappings(type)) continue;
    const mappings = await readSecretStoreMappings({
      secretStoreId: textMemberOf(store, '_id'),
      secretStoreTypeId: type,
      globalConfig: false,
      state,
    });
    // an answer that holds no list is not a store without mappings
    if (!Array.isArray(mappings)) {
      throw new FrodoError(
        'Error reading the secret mappings: the answer of the tenant holds no list'
      );
    }
    for (const mapping of mappings) {
      labels.add(textMemberOf(mapping, 'secretId'));
    }
  }
  return labels;
}

/**
 * The labels that the realm of the state maps, for a pull: a read that fails does not fail the pull, and no value is then taken
 * out.
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<{ labels: Set<string>; notice?: string }>} the labels; none, with what to tell, when they cannot be read
 */
export async function mappedSecretLabelsForPull(
  state: State
): Promise<{ labels: Set<string>; notice?: string }> {
  try {
    return { labels: await readMappedSecretLabels(state) };
  } catch (error) {
    return {
      labels: new Set(),
      notice: `the secret mappings of the realm could not be read${statusWords(error)}, so a value that a secret label may supply is written as a variable`,
    };
  }
}
