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

/** The refusal of layers that are not a list of catalogue layers; it repeats nothing of what was given. */
export const SECURITY_LAYERS_NOT_A_LIST =
  'The layers must be a list of catalogue layers that holds no hole and no accessor';

/**
 * Whether the layers of a call are a list that holds its entries itself. A
 * value that is not a list, a list with a hole or an accessor in it (never run),
 * a revoked proxy and a proxy that throws are refused with a fixed sentence
 * before anything is read, and not with the error of whatever read them first.
 * The length is read once. What a layer holds is the business of the loader,
 * which reports it as a problem of that layer.
 */
function assertSecurityLayers(layers: unknown): void {
  try {
    if (Array.isArray(layers)) {
      const length = layers.length;
      let whole = Number.isSafeInteger(length);
      for (let index = 0; whole && index < length; index++) {
        const entry = Object.getOwnPropertyDescriptor(layers, index);
        whole = entry !== undefined && Object.hasOwn(entry, 'value');
      }
      if (whole) return;
    }
  } catch {
    // a revoked proxy, a trap that throws
  }
  throw new FrodoError(SECURITY_LAYERS_NOT_A_LIST);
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
  assertSecurityLayers(layers);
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
