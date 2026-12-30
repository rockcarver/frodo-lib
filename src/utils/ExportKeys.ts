/**
 * The keys of the secrets of an export (`utils/secrets/ExportSecrets.ts`). An export is encrypted with the key in
 * `FRODO_EXPORT_KEY`, which is used for export files only, when the variable is set, and else with frodo's master key, which
 * protects the saved connections too. An import opens an export with whichever of these keys matches, and never creates one.
 */
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { readMasterKeyFile } from './DataProtection';
import { createSealer, type ExportSealer } from './secrets/ExportSecrets';

/** The key that an export is encrypted with: where it comes from, and whether the master key file was made for it. */
export type ExportKey = {
  key: string;
  source: 'export key' | 'master key';
  created: boolean;
  path?: string;
};

/** The value of a variable of the process; an empty one is none. */
const variable = (name: string): string | undefined =>
  process.env[name] || undefined;

/**
 * The key to encrypt the secrets of an export with. A master key file is made, owner-only, when there is none and no variable
 * gives a key; a key that cannot be had is an error, and nothing is then written in the clear.
 * @param {State} state the state, for the path of the master key
 * @returns {ExportKey} the key
 */
export function exportSealingKey(state: State): ExportKey {
  const exportKey = variable(Constants.FRODO_EXPORT_KEY_KEY);
  if (exportKey) {
    return { key: exportKey, source: 'export key', created: false };
  }
  const given = variable(Constants.FRODO_MASTER_KEY_KEY);
  if (given) return { key: given, source: 'master key', created: false };
  const file = readMasterKeyFile(state.getMasterKeyPath(), true);
  if (!file) throw new Error('The master key file is empty');
  return { ...file, source: 'master key' };
}

/**
 * The keys that may open the secrets of an export: `FRODO_EXPORT_KEY`, `FRODO_MASTER_KEY` and the master key file, as far as
 * they are there. Nothing is created, and a key file that cannot be read is none.
 * @param {State} state the state, for the path of the master key
 * @returns {string[]} the keys, none when there is none
 */
export function exportOpeningKeys(state: State): string[] {
  const keys = [
    variable(Constants.FRODO_EXPORT_KEY_KEY),
    variable(Constants.FRODO_MASTER_KEY_KEY),
  ];
  try {
    keys.push(readMasterKeyFile(state.getMasterKeyPath(), false)?.key);
  } catch {
    // an import does not fail for a key that it cannot read: it says that the secrets cannot be opened
  }
  return [...new Set(keys.filter((key) => key !== undefined))];
}

/** The sealer of the last key, so that a process derives the key once. */
let last: { key: string; sealer: ExportSealer } | undefined;

/**
 * The sealer of the key that an export is encrypted with now.
 * @param {State} state the state, for the path of the master key
 * @returns {{ sealer: ExportSealer, key: ExportKey }} the sealer and the key that it was made for
 */
export function exportSealer(state: State): {
  sealer: ExportSealer;
  key: ExportKey;
} {
  const key = exportSealingKey(state);
  if (last?.key !== key.key) {
    last = { key: key.key, sealer: createSealer(key.key) };
  }
  return { sealer: last.sealer, key };
}
