/**
 * What a person is told about an encrypted entry of an export that refuses the data (see `ExportSecrets.ts`): where it stands
 * and what to do, never a value. Pure.
 */
import type { Path } from './ExportSecretPlace';
import { MAX_SALTS, type Refusal } from './ExportSecrets';
import { placeInWords } from './KeepStored';

const WHY: Readonly<Record<Exclude<Refusal, 'too many salts'>, string>> = {
  altered:
    'it does not stand where the export wrote it, or it was changed after the export (an object whose id or type changed counts as another place)',
  misplaced: 'an export does not write an encrypted secret there',
};

/**
 * The message of a refusal.
 * @param {Path} path where the entry stands
 * @param {Refusal} why why it refuses the data
 * @returns {string} the message, which ends with a full stop
 */
export function refusalMessage(path: Path, why: Refusal): string {
  if (why === 'too many salts') {
    return `The data holds encrypted secrets of more than ${MAX_SALTS} salts, the first beyond them at ${placeInWords(path)}. An import derives keys for no more. Import the files in parts, or export again.`;
  }
  return `The encrypted secret at ${placeInWords(path)} cannot be opened there: ${WHY[why]}. Export again, or put the secret itself in the place of the entry.`;
}
