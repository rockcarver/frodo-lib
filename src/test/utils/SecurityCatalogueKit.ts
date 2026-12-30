/**
 * What the tests say about the size of the bundled security catalogue, in one place.
 *
 * Each capability states the library version that first ships it, and a check
 * asks for the highest version of the capabilities it uses, so the number of
 * checks that a library loads depends on its version. The counts come from the
 * catalogue itself, so that adding a check changes no line here; the tests of
 * the version policy (`Catalogue.unit.test.ts`) pin what each check asks for,
 * and `CatalogueStructure.unit.test.ts` pins the list of files and the manifest.
 * Cutting the release that carries the newest capability changes
 * `NEWEST_VERSION` and nothing else here.
 */
import {
  BUILTIN_SECURITY_CATALOGUE,
  SECURITY_CAPABILITIES,
} from '../../ops/security/Catalogue';
import { securityVersionAtLeast } from '../../ops/security/Version';

/** The first library version with the catalogue. */
export const BASELINE_VERSION = SECURITY_CAPABILITIES.baseline;
/** The library version that ships the newest capability (a placeholder until that release is cut). */
export const NEWEST_VERSION = '5.0.0-98';
/** Every bundled check. */
export const BUNDLED_CHECKS = BUILTIN_SECURITY_CATALOGUE.checks.length;

/** The bundled checks that a library at this version is new enough for. */
const loadedAt = (lib: string) =>
  BUILTIN_SECURITY_CATALOGUE.checks.filter((check) =>
    securityVersionAtLeast(lib, check.requires.lib)
  );

/** The checks that need nothing newer than the baseline. */
export const BASELINE_CHECKS = loadedAt(BASELINE_VERSION).length;

/** How many bundled checks a library at this version does not load. */
export const notLoadedAt = (lib: string): number =>
  BUNDLED_CHECKS - loadedAt(lib).length;

/** The version that a bundled check asks for, by its id. */
export const neededBy = (id: string): string =>
  BUILTIN_SECURITY_CATALOGUE.checks.find((check) => check.id === id).requires
    .lib;
