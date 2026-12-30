import { createHash } from 'node:crypto';
import { FrodoError } from '../FrodoError';
import { securityOwnMember } from './Safety';
import type {
  SecurityPrecondition,
  SecurityResolvedWrite,
  SecurityWriteApproval,
  SecurityWritePlan,
} from './SecurityTypes';

const WRITES_NOT_WRITTEN_OUT =
  'The raw writes of a plan cannot be written out, so no approval can be bound to them';

/**
 * JSON text in which the members of every object are in sorted order, so that equal data gives equal text.
 *
 * @internal
 */
export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0
          )
        )
      : item
  );

/**
 * The digest that an approval is bound to: SHA-256, in lower case hexadecimal,
 * of the raw writes (assertions included) and of the messages of the `confirm`
 * preconditions that a person is shown, in order, for a plan of a level other
 * than the first of that level, and, for a plan that the library read facts
 * for, of every one of those facts (for a journey, everything that names it,
 * not only what a confirmation lists). The members of an object do not count in
 * their order, the items of a list do. Only the confirmations are part of it:
 * any other precondition of the plan is not. The level is part of the text only
 * from level 2 on, so that the digest of a plan of level 1 is the digest that
 * the plan had before there were levels, and an approval of one level is never
 * the approval of another.
 *
 * @internal
 * @param writes - The raw writes of a plan.
 * @param preconditions - The preconditions of the printable plan of the same finding.
 * @param level - The level of the plan; level 1 when it is left out.
 * @param references - Everything that names the object of the plan, one text each, when the library read that; left out when the plan has no such facts.
 * @returns The digest.
 * @throws FrodoError if the writes cannot be written out (a value that holds itself, that no stack can walk, or that JSON cannot hold): no approval can be bound to them. The message is fixed and holds none of the values.
 */
export function securityWritesDigest(
  writes: SecurityResolvedWrite[],
  preconditions: SecurityPrecondition[] | undefined,
  level = 1,
  references?: readonly string[]
): string {
  const confirm = (preconditions ?? [])
    .filter((precondition) => precondition.kind === 'confirm')
    .map((precondition) => precondition.message);
  let text: string;
  try {
    text = canonicalJson({
      v: 1,
      writes,
      confirm,
      ...(level === 1 ? {} : { level }),
      ...(references === undefined ? {} : { references }),
    });
  } catch {
    // never the cause: it can hold a value, and its class depends on the engine
    throw new FrodoError(WRITES_NOT_WRITTEN_OUT);
  }
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Whether an approval is an approval of this plan, as the plan comes from a
 * fresh read. It is, only when: there is an approval of a well formed shape;
 * it is for this finding; the plan is `ready`; the finding still shows what
 * the caller saw (the fingerprint of the fresh plan is the fingerprint that
 * the caller was given with the finding); and the digest of what the plan
 * would write and ask now is the digest that was approved. The digest is worked
 * out again from the writes of the plan and never read from its
 * `writesDigest`. Every refusal has a fixed text that names no value.
 *
 * The `fingerprint` that the caller passes is the one of the finding it was
 * given, never `plan.fingerprint`: that would compare the plan with itself.
 * `planMitigation` already answers `changed` when the finding that it is given
 * no longer shows what it showed, so this comparison is defence in depth, for
 * a caller that keeps a plan for longer than one call.
 *
 * @internal
 * @param options - The fresh plan, the approval the caller gave for the finding (if any), the fingerprint of the finding as the caller was given it, and, for a plan that the library read facts for, everything that it read on the fresh read.
 * @returns Whether the approval holds, else why not.
 */
export function checkSecurityWriteApproval({
  plan,
  approval,
  fingerprint,
  references,
}: {
  plan: SecurityWritePlan;
  approval: SecurityWriteApproval | undefined;
  fingerprint: string;
  references?: readonly string[];
}): { approved: true } | { approved: false; reason: string } {
  const refuse = (reason: string) => ({ approved: false as const, reason });
  if (approval === undefined || approval === null)
    return refuse('The finding has no approval');
  // the members are read as the approval has them itself: one that it only inherits is not there
  const approvedFinding = securityOwnMember(approval, 'findingId');
  const approvedDigest = securityOwnMember(approval, 'writesDigest');
  if (
    typeof approval !== 'object' ||
    typeof approvedFinding !== 'string' ||
    !approvedFinding ||
    typeof approvedDigest !== 'string' ||
    !approvedDigest
  )
    return refuse('The approval is not well formed');
  if (approvedFinding !== plan.findingId)
    return refuse('The approval is for another finding');
  if (plan.status !== 'ready')
    return refuse('The plan is not ready, so there is nothing to approve');
  if (
    typeof fingerprint !== 'string' ||
    !fingerprint ||
    plan.fingerprint !== fingerprint
  )
    return refuse(
      'What the finding shows is not what it showed when it was seen'
    );
  let digest: string;
  try {
    const preconditions = securityOwnMember(plan.report, 'preconditions');
    // a plan that names no level is a plan of level 1, as it was before there were levels
    const level = securityOwnMember(plan, 'level') ?? 1;
    if (typeof level !== 'number') throw new Error();
    digest = securityWritesDigest(
      plan.writes,
      Array.isArray(preconditions)
        ? (preconditions as SecurityPrecondition[])
        : undefined,
      level,
      references
    );
  } catch {
    // writes that cannot be written out (a cycle, a nest too deep for any stack) are not what was approved
    return refuse('What would be written is not what was approved');
  }
  if (approvedDigest !== digest)
    return refuse('What would be written is not what was approved');
  return { approved: true };
}
