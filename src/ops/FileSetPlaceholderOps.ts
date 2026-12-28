import { type State } from '../shared/State';
import { FrodoError } from './FrodoError';
import { replaceWithValues } from './internal/FileSetEngine';

export type FileSetPlaceholders = {
  /**
   * Fill the placeholders of the text of a file as a push of a file set fills them, without pushing it, for a consumer that decides on what a push will read. `${NAME}` takes the value that the state holds for the name (`setEnv`, `setEnvs`) and, only when the state's switch is on (`setUseProcessEnvironmentForPlaceholders`), the variable of the process (never a credential variable of Frodo, of a CI system, of a cloud provider or of a package registry; the name of one that is taken is noted, see `state.getNamesTakenFromProcessEnvironment`); `${BASE64:NAME}` is decoded from Base64; an escaped `\\${NAME}` is written as `${NAME}` and not filled. A value whose placeholder stands inside a JSON string is put in as the content of that string, by the one rule of the imports and the exports: a value that is the content of a JSON string (escaped by hand, as an env file holds it: `ab\\"cd`, `line1\\nline2`, a key set with its quotes escaped) is read as escaped, and every other value is taken as it is (`ab"cd`, a line break, `C:\\zion`). So a value that is to hold a backslash that JSON would read as an escape writes it twice (`C:\\\\temp`). A value for a whole value, written without quotes, is put in as it is. A push reads more strictly than this fills: it takes a value without quotes only when it is one JSON value where a value stands, and refuses a placeholder in a member name and a member name that is written twice. `readJsonFile` reads a value by the same rule; it refuses the same for a value without quotes and a placeholder in a member name, and takes a member name that is written twice. The text is not parsed, so it need not be JSON. No request is made.
   * @param {string} content the text of the file, as it is written
   * @param {object} options Optional. `keySets`: no longer changes anything, because a key set (`"jwkSet": "${NAME}"`), escaped by hand or not, is read by the one rule like every value. It is still taken, so that a caller needs no change
   * @returns {string} the text with the placeholders filled; it holds the values, so it is as sensitive as they are
   * @throws {FrodoError} if a placeholder has no value (the error names it and shows no value), or `content` is not a string
   */
  fillFileSetPlaceholders(
    content: string,
    options?: { keySets?: boolean }
  ): string;
};

export default (state: State): FileSetPlaceholders => ({
  fillFileSetPlaceholders(content: string): string {
    return fillFileSetPlaceholders({ content, state });
  },
});

/**
 * Fill the placeholders of the text of a file as the file-set pushes do: `replaceWithValues` of the file-set engine.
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
  return replaceWithValues(content, state);
}
