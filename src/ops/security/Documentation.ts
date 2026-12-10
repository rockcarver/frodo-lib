import guidesJson from './catalogue/guides.json' with { type: 'json' };
import type { SecurityDocumentation } from './SecurityTypes';

const guides = guidesJson as Record<
  string,
  Omit<SecurityDocumentation, 'reference'>
>;

/** Resolve a catalogued documentation key locally, without any network access. */
export function resolveSecurityDocumentation(
  reference: string
): SecurityDocumentation {
  return { reference, ...guides[reference] };
}
