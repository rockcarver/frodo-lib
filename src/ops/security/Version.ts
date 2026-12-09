export interface ParsedSecurityVersion {
  numbers: [number, number, number];
  prerelease: string[] | null;
}

function parseVersion(version: string): ParsedSecurityVersion {
  const match = String(version)
    .trim()
    .replace(/^v/, '')
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) throw new Error(`Not a semantic version: ${version}`);
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : null,
  };
}

/**
 * Check whether a value is a usable semantic version. Build metadata after a
 * plus sign (`5.0.0+build`) is accepted and ignored in comparisons.
 *
 * @param version - The value to inspect.
 * @returns True when the value is text that parses as a semantic version.
 */
export function isSecurityVersion(version: unknown): boolean {
  if (typeof version !== 'string') return false;
  try {
    parseVersion(version);
    return true;
  } catch {
    return false;
  }
}

/**
 * Compare two semantic versions, including numeric prerelease identifiers used
 * by Frodo prereleases (for example, 5.0.0-70).
 *
 * @param a - First version.
 * @param b - Second version.
 * @returns A negative number when a is older, zero when equal, or a positive
 * number when a is newer.
 */
export function compareSecurityVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (left.numbers[i] !== right.numbers[i])
      return left.numbers[i] < right.numbers[i] ? -1 : 1;
  }
  if (!left.prerelease && !right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  for (
    let i = 0;
    i < Math.max(left.prerelease.length, right.prerelease.length);
    i++
  ) {
    const leftPart = left.prerelease[i];
    const rightPart = right.prerelease[i];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric)
      return Number(leftPart) < Number(rightPart) ? -1 : 1;
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/**
 * Check whether a running version meets a minimum required version.
 *
 * @param have - Version of the running component.
 * @param need - Minimum required version.
 * @returns True when the running version is at least the required version.
 */
export function securityVersionAtLeast(have: string, need: string): boolean {
  return compareSecurityVersions(have, need) >= 0;
}
