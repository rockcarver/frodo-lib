/**
 * The names of the variables that a pull writes in the place of the secret and of the key set of an agent (an OAuth2 client, and
 * every other agent type), which a push fills from the values of those names. Pure: no file, no output, no state.
 */
import { checksumOf, ESV_NAME_LIMIT } from '../../utils/secrets/ReplaceSecrets';

/**
 * The name of the variable that stands for the secret or the key set of an agent, `APP_<REALM>_<ID>_<SUFFIX>`: an OAuth2 client
 * on its own and as the client of an application alike (never by the name of the application), and for a key set every other
 * agent type too. AM keeps the agents of a realm in one namespace, so a realm and an id name one agent, and no other one gets
 * its variable. A realm folder of letters and digits and an id of letters, digits and hyphens stay readable: they are written
 * in upper case, each hyphen as an underscore. Any other realm or id, and a variable that would be longer than
 * `ESV_NAME_LIMIT` characters, ends with the checksum of the exact realm folder and id, so that two realms and ids do not give
 * one variable (`Zion HR`, `Zion.HR` and `Zion-HR` give three). Two ids that differ only in case give one variable when they
 * are readable, which the splits refuse. The variable depends on the realm and the id only, never on what else is read.
 * @param {string} realmFolder the folder of the realm
 * @param {string} id the id of the agent
 * @param {'CLIENT_SECRET' | 'JWKSET'} suffix what the variable stands for
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function; a test gives another one to make two names meet
 * @returns {string} the name of the variable
 */
export function agentVariableName(
  realmFolder: string,
  id: string,
  suffix: 'CLIENT_SECRET' | 'JWKSET',
  checksum: (text: string, length: number) => string = checksumOf
): string {
  if (/^[A-Za-z0-9]+$/.test(realmFolder) && /^[A-Za-z0-9-]+$/.test(id)) {
    const readable = `APP_${realmFolder}_${id}_${suffix}`
      .toUpperCase()
      .replace(/-/g, '_');
    if (readable.length <= ESV_NAME_LIMIT) return readable;
  }
  const words = (text: string) =>
    text
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
  // the checksum ends the variable, and a readable one ends with its suffix, so the two forms never meet
  const tail = `_${suffix}_${checksum(`${realmFolder}\u0000${id}`, 8).toUpperCase()}`;
  const start = ['APP', words(realmFolder), words(id)]
    .filter(Boolean)
    .join('_');
  return `${start.slice(0, ESV_NAME_LIMIT - tail.length).replace(/_$/, '')}${tail}`;
}
