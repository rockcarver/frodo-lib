/**
 * Two subject ids whose findings get the same short id, found by a search.
 *
 * A finding id is cut from a SHA-256 digest, so the tests of what happens when
 * two ids collide need two subjects whose digests start alike. Those subjects
 * depend on the recipe of the id, so they are searched for here, with the
 * function that makes the digest, instead of written down: a pair that was
 * written down stops colliding the day the recipe changes, and the test then
 * checks nothing. The search is deterministic (the candidates come in a fixed
 * order, so the same pair is found every time) and it fails loudly, never
 * quietly, when it finds none within its limit. The limit is about ten times
 * the number of candidates that a first match needs (the square root of the
 * number of short ids), so a miss is not a matter of luck.
 */

/** Candidates searched before the search gives up. */
const LIMIT = 800000;

/**
 * The first two candidates that have the same short text.
 *
 * @param shortOf - The short text of a candidate (the first characters of the digest of its finding).
 * @param candidateAt - The candidate at an index; the indexes are tried in order from 0.
 * @param limit - How many candidates to try at most.
 * @returns The two candidates, the one that came first first.
 * @throws Error if no two of the candidates collide.
 */
export function findShortCollision(
  shortOf: (candidate: string) => string,
  candidateAt: (index: number) => string,
  limit = LIMIT
): [string, string] {
  const seen = new Map<string, string>();
  for (let index = 0; index < limit; index++) {
    const candidate = candidateAt(index);
    const short = shortOf(candidate);
    const previous = seen.get(short);
    if (previous !== undefined) return [previous, candidate];
    seen.set(short, candidate);
  }
  throw new Error(`No two of ${limit} candidates have the same short text`);
}

/**
 * One candidate of each of two sets that have the same short text, for two
 * findings of two checks.
 *
 * @param shortOfLeft - The short text of a candidate of the left set.
 * @param shortOfRight - The short text of a candidate of the right set.
 * @param leftAt - The left candidate at an index.
 * @param rightAt - The right candidate at an index.
 * @param limit - How many indexes to try at most.
 * @returns The left and the right candidate.
 * @throws Error if no candidate of the left set collides with one of the right.
 */
export function findShortCollisionBetween(
  shortOfLeft: (candidate: string) => string,
  shortOfRight: (candidate: string) => string,
  leftAt: (index: number) => string,
  rightAt: (index: number) => string,
  limit = LIMIT
): [string, string] {
  const left = new Map<string, string>();
  const right = new Map<string, string>();
  for (let index = 0; index < limit; index++) {
    const l = leftAt(index);
    const r = rightAt(index);
    const shortLeft = shortOfLeft(l);
    const shortRight = shortOfRight(r);
    left.set(shortLeft, l);
    right.set(shortRight, r);
    if (right.has(shortLeft)) return [l, right.get(shortLeft)];
    if (left.has(shortRight)) return [left.get(shortRight), r];
  }
  throw new Error(
    `No candidate of ${limit} collides with one of the other set`
  );
}
