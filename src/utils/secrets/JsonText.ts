/**
 * Reading and writing a JSON object or list that stands in a text, as the content of a file of a file set does (see `index.ts`
 * of this folder). Pure.
 */

/**
 * A text that holds a JSON object or list, as the content of a file of a file set does.
 * @param {string} text the text
 * @returns {object | undefined} what it holds, or undefined when it holds none
 */
export function readJsonContainer(text: string): object | undefined {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A JSON value as a text, laid out as the text that it was read from: with its indentation and its final line break.
 * @param {unknown} value the value
 * @param {string} like the text that it was read from
 * @returns {string} the text
 */
export function writeJsonLike(value: unknown, like: string): string {
  const indent = /\n([ \t]+)/.exec(like)?.[1];
  return `${JSON.stringify(value, null, indent)}${like.endsWith('\n') ? '\n' : ''}`;
}
