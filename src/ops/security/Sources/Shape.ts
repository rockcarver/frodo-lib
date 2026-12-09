/**
 * Decide whether an answer looks like the configuration a security source
 * reads: a plain object that holds at least one of the named sections as an
 * object. An empty object, a list, a text or a page of another service is not
 * a configuration, and reading it as one would let every check pass and a
 * pruning baseline comparison resolve the findings it holds.
 *
 * @param answer - What the reader returned.
 * @param sections - The names of the sections a real answer holds.
 * @returns True when the answer holds at least one of the sections.
 */
export function hasSecuritySection(
  answer: unknown,
  sections: readonly string[]
): boolean {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer))
    return false;
  return sections.some((name) => {
    const section = (answer as Record<string, unknown>)[name];
    return (
      Object.hasOwn(answer, name) &&
      !!section &&
      typeof section === 'object' &&
      !Array.isArray(section)
    );
  });
}
