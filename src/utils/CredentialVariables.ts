import {
  CREDENTIAL_VARIABLES,
  PLATFORM_CREDENTIAL_VARIABLES,
} from './secrets/SecretNames';

/**
 * The environment variables that hold credentials are listed with the other names of secrets
 * (`secrets/SecretNames.ts`): Frodo's own (`CREDENTIAL_VARIABLES`) and those of CI systems, cloud providers and package
 * registries (`PLATFORM_CREDENTIAL_VARIABLES`).
 *
 * A name that comes from a file (a placeholder `${NAME}`, the id that the variable of a secret is named after) never
 * takes the value of one of them from the environment of the process: the file would copy a credential that the process
 * holds for itself into whatever it is pushed to. A value that the caller puts into the state under such a name is used
 * like any other, because the caller gave it.
 */

/**
 * Whether a name is one of Frodo's own credential variables. The case does not matter, because Windows reads a
 * variable of the process whatever the case of its name.
 * @param {string} name the name of the variable
 * @returns {boolean} true for a credential variable of Frodo
 */
export function isCredentialEnvironmentVariable(name: string): boolean {
  return CREDENTIAL_VARIABLES.has(String(name).toUpperCase());
}

/**
 * Whether a name is a credential variable of a CI system, a cloud provider or a package registry. The case does not
 * matter, as for Frodo's own.
 * @param {string} name the name of the variable
 * @returns {boolean} true for a credential variable of a platform
 */
export function isPlatformCredentialEnvironmentVariable(name: string): boolean {
  return PLATFORM_CREDENTIAL_VARIABLES.has(String(name).toUpperCase());
}

/**
 * The variable of the process for a name that a file holds. The process environment is an object that inherits from
 * `Object.prototype`, so only the variables the process itself has count: a name such as `constructor` is no variable.
 * A credential variable, of Frodo or of a platform, is never read this way.
 * @param {string} name the name of the variable
 * @returns {string | undefined} the value (an empty string is a value), or undefined if there is none to give
 */
export function readProcessEnvironment(name: string): string | undefined {
  if (
    isCredentialEnvironmentVariable(name) ||
    isPlatformCredentialEnvironmentVariable(name)
  ) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(process.env, name)
    ? process.env[name]
    : undefined;
}
