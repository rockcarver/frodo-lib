/**
 * Makes a value that a caller typed (a name, an id) one string value inside a quoted string of a CREST `_queryFilter`, such as
 * `name eq "<value>"` or `entityId eq '<value>'`.
 *
 * In the filter grammar (https://docs.pingidentity.com/pingidm/8/crest/crest-query.html) the backslash is the escape character of a
 * string, and a quote of the type that opened the string, when it is not escaped, ends the string. A value that is put into the
 * filter as it is can therefore end the string early (`a"b` in `name eq "a"b"`), turn the quote that closes the string into text
 * (a value that ends in a backslash), and add filter text of its own (`x" or name pr or name eq "`). The documentation says to
 * escape the backslashes first and then the quotes
 * (https://docs.pingidentity.com/pingidm/8/objects-guide/queries.html, "Special characters in queries"). The function does both in
 * one pass, so that the backslash that it adds in front of a quote is not escaped again.
 *
 * Only the quote that the site uses is escaped: the other type of quote is plain text inside a string, and a filter that holds
 * the value of an ordinary name is the same text as before. The function does not URL encode the value: the request that
 * carries the filter does (`encodeURIComponent`), and the characters of a URL are no concern of the filter grammar. A control
 * character is left as it is. What is verified: the open source parser of the filter has no escape for a control character (it
 * drops a backslash and keeps the next character, so a line feed after a backslash is read as a line feed), and the
 * documentation points at RFC 7159, section 7, for the escape character. What is not verified: how a tenant reads a control
 * character, a backslash or an apostrophe escape in its own service (AM, IDM, and the governance service of IGA).
 *
 * It does not replace a comparison of the answer with the value that was typed: the answer of a lookup is still checked where the
 * caller acts on it (`keepExactMatches`), as a second line of defence.
 * @param {string} value the value that is put into the string; a value that is not text is written the way a template string writes it
 * @param {'"' | "'"} quote the quote that the site puts around the string, a double quote or an apostrophe
 * @returns {string} the text to put between the two quotes
 */
export function escapeFilterValue(value: string, quote: '"' | "'"): string {
  const special = quote === '"' ? /[\\"]/g : /[\\']/g;
  return `${value}`.replace(special, '\\$&');
}
