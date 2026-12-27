import { types } from 'node:util';
import { FrodoError } from '../FrodoError';
import type { SecurityComponent, SecuritySourceName } from './SecurityTypes';

/**
 * The components a finding can be about, with the label a person reads. A
 * lookup goes through a `Map`, never through an object, so that a name such as
 * `__proto__`, `constructor` or `toString` is not a component.
 */
const COMPONENT_LABELS: ReadonlyMap<SecurityComponent, string> = new Map([
  ['am', 'AM'],
  ['idm', 'IDM'],
  ['cloud', 'Cloud Environment'],
]);

/**
 * The component of each source: every check belongs to the component of the
 * source it reads, so the component is not written in a check. A source that
 * has no row here cannot produce a finding.
 */
const SOURCE_COMPONENTS: ReadonlyMap<SecuritySourceName, SecurityComponent> =
  new Map([
    ['authn-settings', 'am'],
    ['session-service', 'am'],
    ['oauth2-provider', 'am'],
    ['oauth2-clients', 'am'],
    ['password-policy', 'am'],
    ['journeys', 'am'],
    ['idm-access', 'idm'],
    ['env-certificates', 'cloud'],
    ['oauth2-jwks', 'am'],
    ['saml-entities', 'am'],
    ['secret-mappings', 'am'],
    ['secret-mapping-targets', 'am'],
  ]);

/**
 * Whether a value is one of the components. Only text can be one.
 *
 * @internal
 * @param value - The value to inspect.
 * @returns Whether it is a component.
 */
export function isSecurityComponent(
  value: unknown
): value is SecurityComponent {
  return typeof value === 'string' && COMPONENT_LABELS.has(value as never);
}

/**
 * The label of a component, as a person reads it.
 *
 * @internal
 * @param component - A component.
 * @returns Its label.
 */
export function securityComponentLabel(component: SecurityComponent): string {
  return COMPONENT_LABELS.get(component);
}

/**
 * The component of a source, or `undefined` when the value is not a source that
 * has a component.
 *
 * @internal
 * @param source - The name of a source.
 * @returns The component of the source.
 */
export function securityComponentOfSource(
  source: unknown
): SecurityComponent | undefined {
  return typeof source === 'string'
    ? SOURCE_COMPONENTS.get(source as SecuritySourceName)
    : undefined;
}

/** The most entries that a list of components may have: a list longer than that is not one that anyone wrote to name components. */
const MAX_COMPONENT_ENTRIES = 16;

const COMPONENTS_NOT_A_LIST = 'The components are not a list';
const COMPONENTS_CANNOT_BE_READ = 'The components cannot be read';
const COMPONENTS_TOO_LONG = `The list of components has more than ${MAX_COMPONENT_ENTRIES} entries`;
const COMPONENTS_EMPTY = 'The list of components is empty';
const COMPONENT_UNKNOWN = 'The components name a component that does not exist';

/**
 * Every component, in the order that a report names them.
 *
 * @internal
 * @returns A new list of all components.
 */
export function securityComponents(): SecurityComponent[] {
  return [...COMPONENT_LABELS.keys()];
}

/**
 * The components that a caller selected, as one list in the order of
 * {@link securityComponents}, each component once. A selector that is left out
 * selects every component. It is data from a caller, so it is copied once, as
 * entries that the list holds itself as data (a getter is never called, so
 * what is checked is what is used), and anything else is refused with a fixed
 * text that names no value: a value that is not a list, a proxy, a list with a
 * hole or a getter in it, a list of more than 16 entries, an empty list, and
 * an entry that is not exactly the word of a component (`am`, `idm` and
 * `cloud`; no trimming and no change of case).
 *
 * @internal
 * @param value - What the caller gave, or `undefined`.
 * @returns The selected components.
 * @throws FrodoError if the value is not a usable selection.
 */
export function resolveSecurityComponents(value: unknown): SecurityComponent[] {
  if (value === undefined) return securityComponents();
  let isList: boolean;
  try {
    // a revoked proxy throws when it is asked what it is, so a proxy is refused first
    if (types.isProxy(value)) throw new Error('a proxy');
    isList = Array.isArray(value);
  } catch {
    throw new FrodoError(COMPONENTS_CANNOT_BE_READ);
  }
  if (!isList) throw new FrodoError(COMPONENTS_NOT_A_LIST);
  const entries: unknown[] = [];
  try {
    const length = (value as unknown[]).length;
    if (!Number.isSafeInteger(length) || length < 0)
      throw new Error('not a length');
    if (length > MAX_COMPONENT_ENTRIES)
      throw new FrodoError(COMPONENTS_TOO_LONG);
    for (let position = 0; position < length; position++) {
      const slot = Object.getOwnPropertyDescriptor(value, position);
      // a hole, or a getter: neither is a value that the caller gave
      if (slot === undefined || !Object.hasOwn(slot, 'value'))
        throw new Error('not a datum');
      entries.push(slot.value);
    }
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(COMPONENTS_CANNOT_BE_READ);
  }
  if (entries.length === 0) throw new FrodoError(COMPONENTS_EMPTY);
  if (!entries.every(isSecurityComponent))
    throw new FrodoError(COMPONENT_UNKNOWN);
  const chosen = new Set<unknown>(entries);
  return securityComponents().filter((component) => chosen.has(component));
}
