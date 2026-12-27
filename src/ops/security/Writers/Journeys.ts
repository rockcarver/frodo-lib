import { types } from 'node:util';
import { getTree, putTree, type TreeSkeleton } from '../../../api/TreeApi';
import type { State } from '../../../shared/State';
import { isPlainId } from '../../../utils/RequestPathUtils';
import { FrodoError } from '../../FrodoError';
import { readJourneys } from '../../JourneyOps';
import { boundedSecurityText, securityOwnMember } from '../Safety';
import type { SecuritySubject } from '../SecurityTypes';
import { readJourneysSecuritySource } from '../Sources/Journeys';
import type { SecurityElementSource, SecurityElementWriter } from './index';

/** The flags of a journey that a mitigation can change, and that must be true, false or not there. */
const FLAGS = ['enabled', 'innerTreeOnly', 'noSession'] as const;

const NOT_A_JOURNEY = 'The journey was not answered as a journey of that name';
const NOT_A_FLAG =
  'A flag of the journey is neither true nor false, so the journey is not changed';

/**
 * The name of the journey that an element of the view of the journeys, or a
 * stored tree, has itself, when a request can name it as it is: one segment of
 * a path, with no `;`, `?`, `#`, `%`, slash or control character in it, so that
 * no request for the name can reach another journey. Anything else is
 * `undefined`.
 */
function journeyNameOf(holder: unknown): string | undefined {
  try {
    if (types.isProxy(holder)) return undefined;
    const name = securityOwnMember(holder, '_id');
    return isPlainId(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Why a stored tree may not be changed and sent back, as a fixed text, or
 * `undefined` when it may: it is an object whose flags are each true, false or
 * not there. A flag that holds anything else is refused, never read as one of
 * the two.
 */
function refusalOfTree(whole: unknown): string | undefined {
  if (
    whole === null ||
    typeof whole !== 'object' ||
    Array.isArray(whole) ||
    types.isProxy(whole)
  )
    return NOT_A_JOURNEY;
  return FLAGS.some(
    (flag) =>
      Object.hasOwn(whole, flag) &&
      typeof securityOwnMember(whole, flag) !== 'boolean'
  )
    ? NOT_A_FLAG
    : undefined;
}

/**
 * The writer of one journey, by its name: the tree of the journey as Access
 * Management stores it, read with one request and sent back whole with one
 * request. What is read must be the tree of that very name. The revision of the
 * tree is left out of what is sent, as the library does to disable a journey,
 * and no `If-Match` is sent: the platform was seen to accept a write with a
 * stale one, so a change that someone else makes between the read and the write
 * is lost, and is not seen.
 */
function journeyWriter(
  name: string,
  element: unknown,
  state: State
): SecurityElementWriter {
  return {
    subjectId: name,
    async read() {
      const tree = (await getTree({ id: name, state })) as unknown;
      if (securityOwnMember(tree, '_id') !== name)
        throw new FrodoError(NOT_A_JOURNEY);
      return tree;
    },
    refuse: refusalOfTree,
    async write(whole: unknown): Promise<void> {
      const problem =
        refusalOfTree(whole) ??
        (journeyNameOf(whole) === name ? undefined : NOT_A_JOURNEY);
      if (problem) throw new FrodoError(problem);
      const tree = structuredClone(whole) as TreeSkeleton;
      delete tree._rev;
      // the answer of the platform is not trusted: a read follows
      await putTree({ treeId: name, treeData: tree, state });
    },
    element(stored: unknown): unknown {
      const flag = (member: string) => securityOwnMember(stored, member);
      return {
        ...(element as Record<string, unknown>),
        enabled: flag('enabled') !== false,
        innerTreeOnly: flag('innerTreeOnly') === true,
        noSession: flag('noSession') === true,
      };
    },
  };
}

/**
 * The writer of the security source `journeys`: what the plan is made from is
 * the derived record of every journey of the realm, and what is written is the
 * stored tree of the one journey that the record names. The tree is found by
 * the name that the record read itself, never by the cut and masked text of a
 * subject. A revert has only the subject of a journal entry, which holds that
 * text, so it lists the journeys and takes the one whose name reads as the
 * subject, and refuses when there is not exactly one.
 *
 * @internal
 * @param options - The state, already set to the realm.
 * @returns The writer of the source.
 */
export function createJourneysWriter({
  state,
}: {
  state: State;
}): SecurityElementSource {
  return {
    view: () => readJourneysSecuritySource({ state }),
    locate(element: unknown) {
      const name = journeyNameOf(element);
      return name === undefined
        ? undefined
        : journeyWriter(name, element, state);
    },
    async find(subject: SecuritySubject) {
      const wanted = securityOwnMember(subject, 'id');
      if (securityOwnMember(subject, 'type') !== 'journey') return undefined;
      const trees = (await readJourneys({ state })) as unknown[];
      const matching = trees.filter((tree) => {
        const name = securityOwnMember(tree, '_id');
        return typeof name === 'string' && boundedSecurityText(name) === wanted;
      });
      if (matching.length !== 1) return undefined;
      const name = journeyNameOf(matching[0]);
      return name === undefined
        ? undefined
        : journeyWriter(name, matching[0], state);
    },
  };
}
