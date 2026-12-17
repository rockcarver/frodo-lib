import type { SecurityComponent, SecuritySourceName } from './SecurityTypes';

/**
 * The components a finding can be about, with the label a person reads. A
 * lookup goes through a `Map`, never through an object, so that a name such as
 * `__proto__`, `constructor` or `toString` is not a component.
 */
const COMPONENT_LABELS: ReadonlyMap<SecurityComponent, string> = new Map([
  ['am', 'AM'],
  ['idm', 'IDM'],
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
