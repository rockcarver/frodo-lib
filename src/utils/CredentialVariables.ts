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
 * Whether the process has a variable of exactly this name (Windows takes the case of a name for the same). Asking the
 * process for a name is not enough: the system does not always take the name as it is written (it can stop at a NUL or
 * an `=`), and then answers with another variable than the one that was judged by its name. The list of the variables
 * also leaves out what the object of the environment inherits, such as `constructor`.
 * @param {string} name the name
 * @returns {boolean} true if the process lists a variable of that name
 */
function isNameOfAVariable(name: string): boolean {
  const names = Object.keys(process.env);
  if (process.platform !== 'win32') return names.includes(name);
  const wanted = String(name).toUpperCase();
  return names.some((held) => held.toUpperCase() === wanted);
}

/**
 * The variable of the process for a name that a file holds. Only a name that is exactly the name of a variable of the
 * process is read, and a credential variable, of Frodo or of a platform, is never read this way.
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
  return isNameOfAVariable(name) ? process.env[name] : undefined;
}
