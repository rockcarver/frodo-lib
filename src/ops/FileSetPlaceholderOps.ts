import { type State } from '../shared/State';
import { FrodoError } from './FrodoError';
import { keySetFillValues } from './internal/AgentKeySets';
import { replaceWithValues } from './internal/FileSetEngine';

export type FileSetPlaceholders = {
  /**
   * Fill the placeholders of the text of a file as a push of a file set fills them, without pushing it, for a consumer that decides on what a push will read. `${NAME}` takes the value that the state holds for the name (`setEnv`, `setEnvs`) and, only when the state's switch is on (`setUseProcessEnvironmentForPlaceholders`), the variable of the process (never one of Frodo's own credential variables); `${BASE64:NAME}` is decoded from Base64; an escaped `\\${NAME}` is written as `${NAME}` and not filled. A value whose placeholder stands inside a JSON string is put in as the content of that string, character for character; a value for a whole value, written without quotes, is put in as it is. A push reads more strictly than this fills: it takes a value without quotes only when it is one JSON value where a value stands, and refuses a placeholder in a member name and a member name that is written twice. The pushes of the types with key sets do one thing more: a key set that was escaped by hand for a whole `jwkSet` (`"jwkSet": "${NAME}"`) is not escaped a second time. Set `keySets` for a file of such a type, and for no other: agents (`pushAgentsConfig`, `pushAiAgentsConfig`, `pushSoftwarePublishersConfig`), CIMD profiles (`pushCimdProfilesConfig`) and trusted JWT issuers (`pushTrustedJwtIssuersConfig`). The text is not parsed, so it need not be JSON. No request is made. `readJsonFile` keeps one rule of its own for a value inside a string: a value that is the content of a JSON string (escaped by hand) is read as escaped. It refuses what a push refuses for a value without quotes and a placeholder in a member name, and takes a member name that is written twice.
   * @param {string} content the text of the file, as it is written
   * @param {object} options Optional. `keySets`: true for a file of a type with key sets. Default: false, the fill of every other push of a file set
   * @returns {string} the text with the placeholders filled; it holds the values, so it is as sensitive as they are
   * @throws {FrodoError} if a placeholder has no value (the error names it and shows no value), or `content` is not a string
   */
  fillFileSetPlaceholders(
    content: string,
    options?: { keySets?: boolean }
  ): string;
};

export default (state: State): FileSetPlaceholders => ({
  fillFileSetPlaceholders(
    content: string,
    options?: { keySets?: boolean }
  ): string {
    return fillFileSetPlaceholders({
      content,
      keySets: options?.keySets,
      state,
    });
  },
});

/**
 * Fill the placeholders of the text of a file as the file-set pushes do: `replaceWithValues` of the file-set engine and, with
 * `keySets`, the values that `keySetFillValues` gives for the text, as the list reads of the types with key sets take them.
 * @param {string} content the text of the file
 * @param {boolean} keySets true for a file of a type with key sets
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {string} the text with the placeholders filled
 * @throws {FrodoError} if a placeholder has no value, or `content` is not a string
 */
export function fillFileSetPlaceholders({
  content,
  keySets = false,
  state,
}: {
  content: string;
  keySets?: boolean;
  state: State;
}): string {
  if (typeof content !== 'string') {
    throw new FrodoError('The content to fill is not a string.');
  }
  return replaceWithValues(
    content,
    state,
    keySets === true ? keySetFillValues({ text: content, state }) : undefined
  );
}
