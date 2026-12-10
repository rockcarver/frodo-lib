/**
 * What the tests say about the size of the bundled security catalogue, in one place.
 *
 * Each capability states the library version that first ships it, and a check
 * asks for the highest version of the capabilities it uses, so the number of
 * checks that a library loads depends on its version. The numbers are written
 * out here, not counted from the catalogue, so that a check that is added or
 * dropped shows up as a failing test that names these constants. Cutting the
 * release that carries the journeys source changes `NEWEST_VERSION` and nothing else.
 */
import { SECURITY_CAPABILITIES } from '../../ops/security/Catalogue';
import { securityVersionAtLeast } from '../../ops/security/Version';

/** The first library version with the catalogue. */
export const BASELINE_VERSION = SECURITY_CAPABILITIES.baseline;
/** The library version that ships the newest capability (a placeholder until that release is cut). */
export const NEWEST_VERSION = '5.0.0-72';
/** The checks that need nothing newer than the baseline. */
export const BASELINE_CHECKS = 13;
/** Every bundled check. */
export const BUNDLED_CHECKS = 22;

/** How many bundled checks a library at this version does not load. */
export const notLoadedAt = (lib: string): number =>
  securityVersionAtLeast(lib, NEWEST_VERSION)
    ? 0
    : securityVersionAtLeast(lib, BASELINE_VERSION)
      ? BUNDLED_CHECKS - BASELINE_CHECKS
      : BUNDLED_CHECKS;

/** The version that a not loaded bundled check names, by the position of the check in the catalogue. */
export const neededBy = (index: number): string =>
  index < BASELINE_CHECKS ? BASELINE_VERSION : NEWEST_VERSION;
