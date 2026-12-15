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

/** Freeze a value and everything in it, so that nothing can change the list while the library runs. */
const frozen = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') {
    for (const member of Object.values(value)) frozen(member);
    Object.freeze(value);
  }
  return value;
};

/**
 * Every write that the library makes to a tenant for a security finding, and
 * nothing else. A write that is not a row here is refused, whatever the plan
 * says. A new row needs its own review: the check, the one path, the two
 * values. The list is frozen when the module is loaded.
 *
 * @internal
 */
export const ALLOWED_SECURITY_WRITES: readonly SecurityAllowedWrite[] = frozen([
  {
    check: 'authn.tree-cookie-not-httponly',
    path: 'trees.authenticationTreeCookieHttpOnly',
    from: false,
    to: true,
  },
]);

/** Whether two values are the same, with no conversion of one into the other: `0` is not `false`, and `[]` is not `''`. */
const sameValue = (left: unknown, right: unknown): boolean =>
  securityReadBackDifferences(left, right).total === 0;

/** Whether a change is a row of the list: its path and both values are the row's. */
const isRow = (
  rows: readonly SecurityAllowedWrite[],
  change: { path?: unknown; from?: unknown; to?: unknown }
): boolean =>
  rows.some(
    (row) =>
      row.path === change.path &&
      sameValue(row.from, change.from) &&
      sameValue(row.to, change.to)
  );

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
 * @param options - The id and origin of the check of the finding, and the raw writes of its plan; `allowed` is a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityWritesProblem({
  check,
  origin,
  writes,
  allowed = ALLOWED_SECURITY_WRITES,
}: {
  check: string;
  origin: SecurityOrigin | undefined;
  writes: SecurityResolvedWrite[];
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  if (origin !== 'frodo')
    return 'A check of a customer layer is never written by the library';
  const rows = allowed.filter((row) => row.check === check);
  if (!rows.length)
    return 'The check is not on the list of checks that the library may write';
  const changing = writes.filter((write) => write.writes);
  if (!changing.length) return 'There is no write to make';
  const listed = (write: SecurityResolvedWrite): boolean =>
    write.op === 'set' &&
    write.list === undefined &&
    write.index === undefined &&
    isRow(rows, write);
  return changing.every(listed)
    ? null
    : 'A write is not on the list of writes that the library may make';
}

/**
 * Why the changes of a journal entry are not a revert that the library may
 * make, or null when they are. A journal is data that the caller hands back,
 * so that an entry is never taken for what it says: a revert writes the old
 * value back only for a change that is a row of the list of writes the library
 * may make (the check, the path, the value that the property had and the value
 * it was given), made for a check of the library and not of a customer layer.
 * An entry that a person edited, or that another program made, does not make
 * the library write what it names. The answer is a fixed text that names no
 * check, path or value.
 *
 * @internal
 * @param options - The id of the check of the entry, its origin as the loaded catalogue says it, and the changes of the entry; `allowed` is a list other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed reason, or null.
 */
export function securityRevertProblem({
  check,
  origin,
  changes,
  allowed = ALLOWED_SECURITY_WRITES,
}: {
  check: string;
  origin: SecurityOrigin | undefined;
  changes: { path: string; from: unknown; to: unknown }[];
  allowed?: readonly SecurityAllowedWrite[];
}): string | null {
  if (origin !== 'frodo')
    return 'A check of a customer layer is never reverted by the library';
  const rows = allowed.filter((row) => row.check === check);
  if (!rows.length)
    return 'The check of this entry is not on the list of checks that the library may write';
  if (!changes.length) return 'There is no change to revert';
  return changes.every((change) => isRow(rows, change))
    ? null
    : 'A change of this entry is not a write that is on the list of writes that the library may make';
}
