// a cycle with Baseline.ts, safe: both sides use the other only inside functions
import { canonicalSecurityRealm } from './Baseline';
import { securityOwnMember } from './Safety';
import type { SecurityBaselineFinding, SecurityFinding } from './SecurityTypes';

/**
 * The identity of a finding is what the finding is: its component, its check,
 * its realm (only a finding of the component `am` has one, in its canonical
 * form), the type of its subject and the id of its subject as the finding shows
 * it. The text that stands for it is a JSON list of those five, so that no text
 * in any of them can be taken for a separator, and a finding that has no realm
 * (`null`) is never the finding of the root realm (`"/"`). It is the one text
 * that a baseline compares to decide whether a record is about a finding, and
 * this is the only place that makes it: a second copy would be a second rule.
 * The id that a scan prints (`SEC-<family>-<8 hex>`) is a handle, a label for
 * a person to quote, and a baseline never reads it to decide anything.
 */
function identityText(
  component: string,
  check: string,
  realm: string | undefined,
  subjectType: string,
  subjectId: string
): string {
  return JSON.stringify([
    component,
    check,
    realm === undefined ? null : canonicalSecurityRealm(realm),
    subjectType,
    subjectId,
  ]);
}

/**
 * The identity of what an object says it is about, read only from members that
 * the object has itself and holds as data, never from a prototype, a getter or
 * a proxy. The answer is undefined when the object does not have a text
 * component, a text check, and a subject with a text type and a text id, or
 * when anything it is asked throws.
 */
function identityOf(value: unknown): string | undefined {
  try {
    const component = securityOwnMember(value, 'component');
    const check = securityOwnMember(value, 'check');
    const realm = securityOwnMember(value, 'realm');
    const subject = securityOwnMember(value, 'subject');
    const subjectType = securityOwnMember(subject, 'type');
    const subjectId = securityOwnMember(subject, 'id');
    if (
      typeof component !== 'string' ||
      typeof check !== 'string' ||
      typeof subjectType !== 'string' ||
      typeof subjectId !== 'string'
    )
      return undefined;
    return identityText(
      component,
      check,
      typeof realm === 'string' ? realm : undefined,
      subjectType,
      subjectId
    );
  } catch {
    return undefined;
  }
}

/**
 * The canonical text of the identity of a finding, or undefined when the
 * finding cannot be put in a baseline because it lacks a text component, check,
 * subject type or subject id. The subject id is the one the finding shows (cut
 * and with the user info of its URLs masked), so two findings that differ only
 * beyond the cut have one identity.
 *
 * @internal
 * @param finding - A finding of a scan.
 * @returns The text of its identity, or undefined.
 */
export function securityFindingIdentity(
  finding: SecurityFinding
): string | undefined {
  return identityOf(finding);
}

/**
 * The canonical text of the identity of a record of a baseline, made in the
 * same way as the identity of a finding, so that a record and a finding are
 * about one another exactly when their texts are equal. The key that the record
 * is filed under is never part of it.
 *
 * @internal
 * @param record - A record of a baseline.
 * @returns The text of its identity, or undefined when the record has no text component, check, subject type or subject id.
 */
export function securityRecordIdentity(
  record: SecurityBaselineFinding
): string | undefined {
  return identityOf(record);
}
