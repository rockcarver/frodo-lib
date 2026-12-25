/**
 * The environment variables that hold Frodo's own credentials, in this one place.
 *
 * A name that comes from a file (a placeholder `${NAME}`, the id that the variable of a secret is named after) never
 * takes the value of one of them from the environment of the process: the file would copy the credential that Frodo
 * runs with into whatever it is pushed to. A value that the caller puts into the state under such a name is used like
 * any other, because the caller gave it.
 */
const CREDENTIAL_VARIABLES: ReadonlySet<string> = new Set([
  // the service account key and the passwords
  'FRODO_SA_JWK',
  'FRODO_PASSWORD',
  'FRODO_NEW_PASSWORD',
  // the Amster key and its passphrase
  'FRODO_AMSTER_PRIVATE_KEY',
  'FRODO_AMSTER_PASSPHRASE',
  // the key that the saved connections and tokens are encrypted with
  'FRODO_MASTER_KEY',
  // the log API key
  'FRODO_LOG_KEY',
  'FRODO_LOG_SECRET',
  // headers that a gateway in front of the tenant may ask for
  'FRODO_AUTHENTICATION_HEADER_OVERRIDES',
  'FRODO_CONFIGURATION_HEADER_OVERRIDES',
  // the token of the MCP server over HTTP
  'FRODO_MCP_AUTH_TOKEN',
  // the token of the release pipeline
  'FRODO_CI_PAT',
]);

/**
 * Whether a name is one of Frodo's own credential variables. The case does not matter, because Windows reads a
 * variable of the process whatever the case of its name.
 * @param {string} name the name of the variable
 * @returns {boolean} true for a credential variable
 */
export function isCredentialEnvironmentVariable(name: string): boolean {
  return CREDENTIAL_VARIABLES.has(String(name).toUpperCase());
}

/**
 * The variable of the process for a name that a file holds. The process environment is an object that inherits from
 * `Object.prototype`, so only the variables the process itself has count: a name such as `constructor` is no variable.
 * A credential variable of Frodo is never read this way.
 * @param {string} name the name of the variable
 * @returns {string | undefined} the value (an empty string is a value), or undefined if there is none to give
 */
export function readProcessEnvironment(name: string): string | undefined {
  if (isCredentialEnvironmentVariable(name)) return undefined;
  return Object.prototype.hasOwnProperty.call(process.env, name)
    ? process.env[name]
    : undefined;
}
