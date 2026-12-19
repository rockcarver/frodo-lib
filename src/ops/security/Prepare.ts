import Constants from '../../shared/Constants';
import type { State } from '../../shared/State';
import { FrodoError } from '../FrodoError';
import { canonicalSecurityRealm } from './Baseline';
import { loadSecurityCatalogue, resolveSecurityVersions } from './Catalogue';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { deepMergeSecurityPolicy, securityPolicyProblems } from './Evaluate';
import type { ScanSecurityOptions } from './SecurityOps';
import type { SecurityDeployment } from './SecurityTypes';

/**
 * The policy of a call: the defaults of the catalogue with the overrides of the
 * caller merged in.
 *
 * @internal
 * @param override - The overrides of the caller.
 * @returns The merged policy.
 * @throws FrodoError if the overrides cannot be merged.
 */
export function mergePolicy(
  override: Record<string, unknown> | undefined
): Record<string, unknown> {
  try {
    return deepMergeSecurityPolicy(
      policyDefaultsJson as Record<string, unknown>,
      override ?? {}
    );
  } catch (error) {
    throw new FrodoError('Invalid security policy', error);
  }
}

/**
 * What a scan, a plan and a search for a finding by its id all start from: the
 * deployment, the realm, the versions, the merged and checked policy, and the
 * loaded catalogue. One function, so that they cannot drift.
 *
 * @internal
 */
export function prepareSecurity({
  realm,
  policy: policyOverride,
  layers = [],
  versions,
  allowCustomAutomatic = false,
  state,
}: Pick<
  ScanSecurityOptions,
  'realm' | 'policy' | 'layers' | 'versions' | 'allowCustomAutomatic'
> & { state: State }) {
  const deployment = (state.getDeploymentType() ||
    'cloud') as SecurityDeployment;
  const requestedRealm =
    realm || Constants.DEPLOYMENT_TYPE_REALM_MAP[deployment] || '/';
  const targetRealm = canonicalSecurityRealm(requestedRealm);
  const runtimeVersions = resolveSecurityVersions(versions);
  const policy = mergePolicy(policyOverride);
  const policyProblems = securityPolicyProblems(
    policy,
    policyDefaultsJson as Record<string, unknown>
  );
  if (policyProblems.length)
    throw new FrodoError(
      `Invalid security policy: ${policyProblems.join('; ')}`
    );
  const loaded = loadSecurityCatalogue({
    layers,
    policy,
    versions: runtimeVersions,
    allowCustomAutomatic,
  });
  return { deployment, targetRealm, runtimeVersions, policy, loaded };
}
