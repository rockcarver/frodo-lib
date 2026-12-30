/**
 * What names a journey, as the library reads it before it changes the journey:
 * the facts that a plan shows, that an approval is bound to, and that can make
 * the library refuse the change. The module is internal to the security module
 * and is not part of the facade.
 */
import { types } from 'node:util';
import { deriveState, type State } from '../../shared/State';
import {
  findJourneyReferences,
  JOURNEY_REFERENCE_SOURCES,
} from '../JourneyOps';
import { boundedSecurityText, securityOwnMember } from './Safety';
import type { SecurityResolvedWrite } from './SecurityTypes';

/** The answer when what names the journey cannot be read in full. */
export const SECURITY_REFERENCES_UNREADABLE =
  'What names the journey could not be read, so nothing is changed';

/** The answer for a change that would disable the default or administrator journey of the realm, or make it a journey without a session. */
export const SECURITY_REFERENCES_DEFAULT_JOURNEY =
  'The journey is the default journey or the administrator journey of the realm, so it is not disabled and not made a journey without a session: change that setting first';

/** The answer for a change that would make a journey an inner journey only, while something that is not a journey needs it. */
export const SECURITY_REFERENCES_DIRECT_HOLDER =
  'Something that is not a journey needs this journey, so it is not made an inner journey only: change that first';

/** The reasons that a plan is refused for, because of what names the journey; apply tells these as they are. */
export const SECURITY_REFERENCES_REASONS: readonly string[] = [
  SECURITY_REFERENCES_DEFAULT_JOURNEY,
  SECURITY_REFERENCES_DIRECT_HOLDER,
];

/** What a plan says when nothing that is read names the journey. */
export const SECURITY_REFERENCES_NONE =
  'Nothing that the library reads names this journey.';

/**
 * What every plan of a change to a journey says, whatever was found: what the
 * library reads is not everything that can start a journey.
 */
export const SECURITY_REFERENCES_BLIND_SPOT =
  'This is what the library can read, not proof that nothing else starts the journey: applications, SDKs and links that start a journey by its name, a journey that a script picks at run time and a journey name inside a text are not seen. Check recent sign-ins before you approve.';

/** The most ids that the confirmations of a plan list, over all types of holder; the rest are counted. */
export const SECURITY_REFERENCES_MAX_LISTED = 20;
/** The most characters of an id that a confirmation shows. */
export const SECURITY_REFERENCES_MAX_ID_LENGTH = 100;

type HolderSource =
  (typeof JOURNEY_REFERENCE_SOURCES)[keyof typeof JOURNEY_REFERENCE_SOURCES];

/**
 * What a confirmation calls the holders of each type, in the order that they are
 * listed: the ones that need the journey to be started by name first, the
 * journeys that evaluate it next and the themes, which work without it, last.
 */
export const SECURITY_REFERENCES_LABELS: Record<HolderSource, string> = {
  [JOURNEY_REFERENCE_SOURCES.authenticationSettings]:
    'Default journey settings of the realm that name it',
  [JOURNEY_REFERENCE_SOURCES.selfServiceTrees]:
    'Self-service journey settings that name it',
  [JOURNEY_REFERENCE_SOURCES.oauth2Provider]:
    'OAuth 2.0 provider settings that name it',
  [JOURNEY_REFERENCE_SOURCES.oauth2Client]: 'OAuth 2.0 clients that name it',
  [JOURNEY_REFERENCE_SOURCES.saml2Provider]:
    'SAML service providers that name it',
  [JOURNEY_REFERENCE_SOURCES.aiAgent]: 'AI agents that name it',
  [JOURNEY_REFERENCE_SOURCES.agentGroup]: 'Agent groups that name it',
  [JOURNEY_REFERENCE_SOURCES.cimdProfile]: 'CIMD profiles that name it',
  [JOURNEY_REFERENCE_SOURCES.policy]: 'Policies that name it',
  [JOURNEY_REFERENCE_SOURCES.journey]: 'Journeys that name it',
  [JOURNEY_REFERENCE_SOURCES.theme]: 'Themes that link it',
};

/** One thing that names a journey, read from a reference of the library. */
export interface SecurityReferenceHolder {
  source: HolderSource;
  /** `hard` when the holder stops working without the journey. */
  dependency: 'hard' | 'soft';
  /** What the holder is called in a confirmation: a journey name, a setting, an id. */
  id: string;
  /** Every member that tells this holder from another one, as one text. */
  key: string;
}

/** Characters that could move a cursor, set a colour, end a line or turn text around. */
const NOT_PRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu;

/** A text that a tenant gave, as a confirmation shows it: masked, cut and quoted, with nothing in it that a terminal acts on. */
function shownId(id: string): string {
  const masked = Array.from(boundedSecurityText(id));
  const cut =
    masked.length > SECURITY_REFERENCES_MAX_ID_LENGTH
      ? `${masked.slice(0, SECURITY_REFERENCES_MAX_ID_LENGTH).join('')}...`
      : masked.join('');
  return JSON.stringify(cut).replace(
    NOT_PRINTABLE,
    (character) => `\\u{${(character.codePointAt(0) as number).toString(16)}}`
  );
}

/** One reference of the library, or `undefined` for one that does not say what a holder says. */
function holderOf(reference: unknown): SecurityReferenceHolder | undefined {
  if (
    reference === null ||
    typeof reference !== 'object' ||
    Array.isArray(reference) ||
    types.isProxy(reference)
  )
    return undefined;
  const text = (name: string): string | undefined => {
    const value = securityOwnMember(reference, name);
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const source = text('source') as HolderSource | undefined;
  const dependency = securityOwnMember(reference, 'dependency');
  if (
    source === undefined ||
    !Object.hasOwn(SECURITY_REFERENCES_LABELS, source) ||
    (dependency !== 'hard' && dependency !== 'soft')
  )
    return undefined;
  const journeyId = text('journeyId');
  const nodeId = text('nodeId');
  const innerNodeId = text('innerNodeId');
  const objectId = text('id');
  const applicationName = text('applicationName');
  const from = text('from');
  // what a confirmation calls it: a journey for a node of a journey, the field for a setting, the id for the rest
  const id =
    source === JOURNEY_REFERENCE_SOURCES.journey
      ? journeyId
      : source === JOURNEY_REFERENCE_SOURCES.authenticationSettings ||
          source === JOURNEY_REFERENCE_SOURCES.selfServiceTrees ||
          source === JOURNEY_REFERENCE_SOURCES.oauth2Provider
        ? from
        : objectId === undefined || applicationName === undefined
          ? objectId
          : `${applicationName}/${objectId}`;
  if (id === undefined) return undefined;
  return {
    source,
    dependency,
    id,
    key: JSON.stringify([
      source,
      dependency,
      journeyId ?? '',
      nodeId ?? '',
      innerNodeId ?? '',
      objectId ?? '',
      applicationName ?? '',
      from ?? '',
      securityOwnMember(reference, 'inherited') === true,
    ]),
  };
}

/** Sort texts by their code units: the same order on every machine. */
const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * The holders that a read of the references of a journey answered, or
 * `undefined` when the answer is not a list of references that can be read in
 * full: not a list, a Proxy, a hole, a member that a getter holds, a holder of a
 * source that the library does not know, or a holder with no name. A list that
 * cannot be read in full is never taken for a shorter one.
 *
 * @internal
 * @param answer - What the read of the references answered.
 * @returns The holders, in the order of their keys, or `undefined`.
 */
export function securityReferenceHolders(
  answer: unknown
): SecurityReferenceHolder[] | undefined {
  try {
    if (types.isProxy(answer) || !Array.isArray(answer)) return undefined;
    const holders: SecurityReferenceHolder[] = [];
    for (let index = 0; index < answer.length; index++) {
      const slot = Object.getOwnPropertyDescriptor(answer, index);
      if (slot === undefined || !Object.hasOwn(slot, 'value')) return undefined;
      const holder = holderOf(slot.value);
      if (!holder) return undefined;
      holders.push(holder);
    }
    return holders.sort((left, right) => byCodeUnit(left.key, right.key));
  } catch {
    return undefined;
  }
}

/**
 * The confirmations that say what names the journey: one for each type of holder
 * with its count and the first ids, at most {@link SECURITY_REFERENCES_MAX_LISTED}
 * ids in all, then what the library cannot see. A journey that names the journey
 * in two nodes is one holder of the count.
 *
 * @internal
 * @param holders - What names the journey.
 * @returns The sentences, in the order that a plan shows them.
 */
export function securityReferenceMessages(
  holders: SecurityReferenceHolder[]
): string[] {
  const messages: string[] = [];
  let left = SECURITY_REFERENCES_MAX_LISTED;
  for (const source of Object.keys(
    SECURITY_REFERENCES_LABELS
  ) as HolderSource[]) {
    const ids = [
      ...new Set(
        holders
          .filter((holder) => holder.source === source)
          .map((holder) => holder.id)
      ),
    ].sort(byCodeUnit);
    if (!ids.length) continue;
    const listed = ids.slice(0, left);
    left -= listed.length;
    const more = ids.length - listed.length;
    const names = listed.map(shownId).join(', ');
    const rest = !more
      ? ''
      : listed.length
        ? ` and ${more} more`
        : 'none listed';
    messages.push(
      `${SECURITY_REFERENCES_LABELS[source]} (${ids.length}): ${names}${rest}`
    );
  }
  if (!messages.length) messages.push(SECURITY_REFERENCES_NONE);
  messages.push(SECURITY_REFERENCES_BLIND_SPOT);
  return messages;
}

/**
 * Why what names the journey forbids the writes of a plan, or `undefined` when it
 * does not. The rule follows the property that is written, not the level:
 *
 * - `innerTreeOnly`: nothing that is not a journey may need the journey, since
 *   it would be left with a journey that it cannot start;
 * - `enabled` and `noSession`: the journey may not be the default or the
 *   administrator journey of the realm.
 *
 * A write of any other property of a journey is held to both rules, so that a
 * property that the library does not know is never written for a holder that it
 * could break.
 *
 * @internal
 * @param holders - What names the journey.
 * @param writes - The writes of the plan.
 * @returns A fixed reason, or `undefined`.
 */
export function securityReferenceRefusal(
  holders: SecurityReferenceHolder[],
  writes: SecurityResolvedWrite[]
): string | undefined {
  const paths = writes.filter((write) => write.writes).map(({ path }) => path);
  const unknown = paths.some(
    (path) =>
      path !== 'innerTreeOnly' && path !== 'enabled' && path !== 'noSession'
  );
  if (
    (unknown || paths.includes('innerTreeOnly')) &&
    holders.some(
      (holder) =>
        holder.dependency === 'hard' &&
        holder.source !== JOURNEY_REFERENCE_SOURCES.journey
    )
  )
    return SECURITY_REFERENCES_DIRECT_HOLDER;
  if (
    (unknown || paths.includes('enabled') || paths.includes('noSession')) &&
    holders.some(
      (holder) =>
        holder.source === JOURNEY_REFERENCE_SOURCES.authenticationSettings
    )
  )
    return SECURITY_REFERENCES_DEFAULT_JOURNEY;
  return undefined;
}

/**
 * The reader of what names a journey in one realm, for the code that plans and
 * the code that writes: every source of
 * `frodo.authn.journey.findJourneyReferences`, read once, which fails when any
 * of them cannot be read.
 *
 * @internal
 * @param options - The state and the canonical realm.
 * @returns The reader of one journey.
 */
export function createSecurityReferenceReader({
  state,
  realm,
}: {
  state: State;
  realm: string;
}): (journey: string) => Promise<unknown> {
  return (journey) =>
    findJourneyReferences({
      journeyId: journey,
      state: deriveState(state, { getRealm: () => realm }),
    });
}
