import { type State } from '../shared/State';
import { FrodoError } from './FrodoError';
import { keySetFillValues } from './internal/AgentKeySets';
import { replaceWithValues } from './internal/FileSetEngine';

export type FileSetPlaceholders = {
  /**
   * Fill the placeholders of the text of a file as a push of a file set fills them, without pushing it, for a consumer that decides on what a push will read. `${NAME}` takes the value that the state holds for the name (`setEnv`, `setEnvs`) and, only when the state's switch is on (`setUseProcessEnvironmentForPlaceholders`), the variable of the process; `${BASE64:NAME}` is decoded from Base64; an escaped `\\${NAME}` is written as `${NAME}` and not filled. A value whose placeholder stands inside a JSON string is put in as the content of that string, character for character; a value for a whole value, written without quotes, is put in as it is. For a whole `jwkSet` (`"jwkSet": "${NAME}"`) a key set that was escaped by hand is not escaped a second time, as in the pushes of the types with key sets. The text is not parsed, so it need not be JSON. No request is made, and the state holds the same values afterwards. `readJsonFile` keeps another rule: it puts every value in as it is.
   * @param {string} content the text of the file, as it is written
   * @returns {string} the text with the placeholders filled; it holds the values, so it is as sensitive as they are
   * @throws {FrodoError} if a placeholder has no value (the error names it and shows no value), or `content` is not a string
   */
  fillFileSetPlaceholders(content: string): string;
};

export default (state: State): FileSetPlaceholders => ({
  fillFileSetPlaceholders(content: string): string {
    return fillFileSetPlaceholders({ content, state });
  },
});

/**
 * Fill the placeholders of the text of a file with the fill of the file-set pushes, the step for key sets included.
 * @param {string} content the text of the file
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {string} the text with the placeholders filled
 * @throws {FrodoError} if a placeholder has no value, or `content` is not a string
 */
export function fillFileSetPlaceholders({
  content,
  state,
}: {
  content: string;
  state: State;
}): string {
  if (typeof content !== 'string') {
    throw new FrodoError('The content to fill is not a string.');
  }
  return replaceWithValues(
    content,
    state,
    keySetFillValues({ text: content, state })
  );
}
