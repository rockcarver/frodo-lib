import { securityReadBackDifferences } from '../ReadBack';
import type { SecurityOrigin, SecurityResolvedWrite } from '../SecurityTypes';

/**
 * What a writer of one source can do: read the whole object of the source, and
 * write the whole object back. It mirrors `SecuritySourceReader`, which only
 * reads. A writer is the only code that sends a change to a tenant, and it is
 * reached only through the list {@link ALLOWED_SECURITY_WRITES}.
 *
 * This is a type only: no writer implements it yet.
 *
 * @internal
 */
export interface SecuritySourceWriter {
  /** The whole object of the source, raw, as the platform answers now. */
  read(): Promise<unknown>;
  /** Replace the whole object of the source; the answer of the platform is not trusted, a read follows. */
  write(whole: unknown): Promise<void>;
}

/**
 * One write that the library may make: the bundled check that it mitigates,
 * the path of the property, the value it has (`from`) and the value it is given
 * (`to`). A row names no source: a check of another layer that reads the same
 * source cannot write the same path through it.
 *
 * @internal
 */
export interface SecurityAllowedWrite {
  /** The id of a bundled check. */
  check: string;
  /** The path of the one property that is written. */
  path: string;
  /** The value that the property must have for the write to be made. */
  from: unknown;
  /** The value that the property is given. */
  to: unknown;
}

/**
 * Every write that the library makes to a tenant for a security finding, and
 * nothing else. A write that is not a row here is refused, whatever the plan
 * says. A new row needs its own review: the check, the one path, the two
 * values.
 *
 * @internal
 */
export const ALLOWED_SECURITY_WRITES: readonly SecurityAllowedWrite[] = [
  {
    check: 'authn.tree-cookie-not-httponly',
    path: 'trees.authenticationTreeCookieHttpOnly',
    from: false,
    to: true,
  },
];

const sameValue = (left: unknown, right: unknown): boolean =>
  securityReadBackDifferences(left, right).total === 0;

/**
 * Why the writes of a plan are not on the list of writes the library may make,
 * or null when they are. Every step that changes something must be a `set` of
 * a row of the list for this check, with the value the property has now and the
 * value it is given; assertions are not writes and are left to the check. The
 * list is read by the id of a bundled check, the path and the two values, never
 * by the source, and a check of a customer layer (any `origin` but `frodo`) is
 * never written. The answer is a fixed text that names no check, path or value.
 *
 * @internal
 * @param options - The id and origin of the check of the finding, and the raw writes of its plan.
 * @returns A fixed reason, or null.
 */
export function securityWritesProblem({
  check,
  origin,
  writes,
}: {
  check: string;
  origin: SecurityOrigin | undefined;
  writes: SecurityResolvedWrite[];
}): string | null {
  if (origin !== 'frodo')
    return 'A check of a customer layer is never written by the library';
  const rows = ALLOWED_SECURITY_WRITES.filter((row) => row.check === check);
  if (!rows.length)
    return 'The check is not on the list of checks that the library may write';
  const changing = writes.filter((write) => write.writes);
  if (!changing.length) return 'There is no write to make';
  const listed = (write: SecurityResolvedWrite): boolean =>
    write.op === 'set' &&
    write.list === undefined &&
    write.index === undefined &&
    rows.some(
      (row) =>
        row.path === write.path &&
        sameValue(row.from, write.from) &&
        sameValue(row.to, write.to)
    );
  return changing.every(listed)
    ? null
    : 'A write is not on the list of writes that the library may make';
}
