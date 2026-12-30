import Constants from '../../shared/Constants';
import type { State } from '../../shared/State';
import { FrodoError } from '../FrodoError';
import { canonicalSecurityRealm } from './Baseline';
import {
  loadSecurityCatalogue,
  resolveSecurityVersions,
  securityLayerContext,
} from './Catalogue';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityReadTime } from './Days';
import { deepMergeSecurityPolicy, securityPolicyProblems } from './Evaluate';
import {
  resolveSecurityProfile,
  securityEvaluationDay,
  securityProfileData,
  type ResolvedSecurityProfile,
} from './Profiles';
import { securityOwnMember } from './Safety';
import type { ScanSecurityOptions } from './SecurityOps';
import type {
  SecurityCatalogueInput,
  SecurityDeployment,
  SecurityPolicyChange,
  SecurityProfileInput,
  SecurityVersions,
} from './SecurityTypes';

/**
 * The policy of a call: the defaults of the catalogue with the values of the
 * profile merged in, and then the overrides of the caller.
 *
 * @internal
 * @param override - The overrides of the caller.
 * @param profilePolicy - The values of the profile in force.
 * @returns The merged policy.
 * @throws FrodoError if the overrides are not an object or cannot be merged.
 */
export function mergePolicy(
  override: Record<string, unknown> | undefined,
  profilePolicy: Record<string, unknown> = {}
): Record<string, unknown> {
  let notAnObject: boolean;
  try {
    // a number or an empty list would be ignored without a word, and the
    // positions of a list or of a text would be read as keys. In the `try`:
    // `Array.isArray` throws on a revoked proxy
    notAnObject =
      override !== undefined &&
      override !== null &&
      (typeof override !== 'object' || Array.isArray(override));
  } catch (error) {
    throw new FrodoError('Invalid security policy', error);
  }
  if (notAnObject)
    throw new FrodoError(
      'Invalid security policy: the policy must be an object'
    );
  try {
    return deepMergeSecurityPolicy(
      deepMergeSecurityPolicy(
        policyDefaultsJson as Record<string, unknown>,
        profilePolicy
      ),
      override ?? {}
    );
  } catch (error) {
    throw new FrodoError('Invalid security policy', error);
  }
}

/**
 * The entries of the lists of the default policy that the policy of a run does
 * not hold, list by list: a removed entry finds less, so it is reported.
 *
 * @internal
 * @param policy - The policy of the run, checked.
 * @param defaults - The shipped defaults.
 * @param prefix - The dotted path of the section; callers leave it out.
 * @returns The changes, in the order of the defaults.
 */
export function securityPolicyChanges(
  policy: Record<string, unknown>,
  defaults: Record<string, unknown> = policyDefaultsJson as Record<
    string,
    unknown
  >,
  prefix = ''
): SecurityPolicyChange[] {
  return Object.entries(defaults).flatMap(([key, expected]) => {
    const actual = policy[key];
    const path = `${prefix}${key}`;
    if (Array.isArray(expected)) {
      const removed = expected.filter(
        (item) => !(Array.isArray(actual) && actual.includes(item))
      );
      return removed.length ? [{ path, removed }] : [];
    }
    return expected !== null && typeof expected === 'object'
      ? securityPolicyChanges(
          (actual ?? {}) as Record<string, unknown>,
          expected as Record<string, unknown>,
          `${path}.`
        )
      : [];
  });
}

/**
 * The profile and the policy of a call: the profile in force, and the defaults
 * of the catalogue with its values and then the overrides of the caller merged
 * in, checked strictly. Every call that takes a policy asks here, so that none
 * reads the overrides of its caller as the whole policy.
 *
 * @internal
 * @param call - The overrides and the profile as the caller gave them, the layers (copied) and the versions; `quiet`
 * for a call that writes, whose refusals say nothing that the caller wrote.
 * @returns The profile as plain data, and the merged policy.
 * @throws FrodoError if the profile or the policy cannot be used.
 */
export function securityCallPolicy({
  override,
  profile,
  layers,
  versions,
  quiet = false,
}: {
  override: Record<string, unknown> | undefined;
  profile: unknown;
  layers: SecurityCatalogueInput[];
  versions: SecurityVersions;
  quiet?: boolean;
}): {
  profileData: SecurityProfileInput;
  policy: Record<string, unknown>;
} {
  // the profile first: its policy values are part of the policy
  const { checks, namespaces } = securityLayerContext(layers);
  let profileData: SecurityProfileInput;
  let inForce: ResolvedSecurityProfile;
  try {
    profileData = securityProfileData(profile) as SecurityProfileInput;
    inForce = resolveSecurityProfile(profileData, {
      checks,
      namespaces,
      versions,
    });
  } catch (error) {
    if (quiet) throw new FrodoError('The profile is not usable');
    throw error;
  }
  const policy = mergePolicy(override, inForce.policy);
  const problems = securityPolicyProblems(
    policy,
    policyDefaultsJson as Record<string, unknown>,
    { namespaces, nameKeys: !quiet }
  );
  if (problems.length)
    throw new FrodoError(`Invalid security policy: ${problems.join('; ')}`);
  return { profileData, policy };
}

/** The refusal of layers that are not a list of catalogue layers; it repeats nothing of what was given. */
const SECURITY_LAYERS_NOT_A_LIST =
  'The layers must be a list of catalogue layers that holds no hole and no accessor';

/**
 * A copy of the layers of a call, made once: the list that the caller handed
 * over is read here and never again, so that a list that answers differently
 * the second time (a proxy) cannot change what is checked and what is used. A
 * value that is not a list, a list with a hole or an accessor in it (never
 * run), a revoked proxy and a proxy that throws are refused with a fixed
 * sentence before anything is read, and not with the error of whatever read
 * them first. The length and every entry are read once, as an own data
 * property. What a layer holds is the business of the loader, which reports it
 * as a problem of that layer.
 *
 * @internal
 * @param layers - The layers as the caller wrote them.
 * @returns The same layers in a list of our own.
 * @throws FrodoError if the layers are not a list that holds its entries itself.
 */
export function copyOfSecurityLayers(
  layers: unknown
): SecurityCatalogueInput[] {
  try {
    if (Array.isArray(layers)) {
      const length: unknown = layers.length;
      if (typeof length === 'number' && Number.isSafeInteger(length)) {
        const copy: SecurityCatalogueInput[] = [];
        for (let index = 0; index < length; index++) {
          const entry = Object.getOwnPropertyDescriptor(layers, index);
          if (entry === undefined || !Object.hasOwn(entry, 'value')) break;
          copy.push(entry.value as SecurityCatalogueInput);
        }
        if (copy.length === length) return copy;
      }
    }
  } catch {
    // a revoked proxy, a trap that throws
  }
  throw new FrodoError(SECURITY_LAYERS_NOT_A_LIST);
}

/**
 * What a scan, a plan and a search for a finding by its id all start from: the
 * deployment, the realm, the versions, the evaluation day, the profile, the
 * merged and checked policy, and the loaded catalogue. One function, so that
 * they cannot drift.
 *
 * @internal
 */
export function prepareSecurity(
  options: Pick<
    ScanSecurityOptions,
    'realm' | 'policy' | 'layers' | 'versions'
  > & {
    profile?: SecurityProfileInput;
    asOf?: string;
    now?: Date;
    /** True for a call that writes: a refusal of the profile or the policy says nothing that the caller wrote. */
    quiet?: boolean;
    state: State;
  }
) {
  const {
    realm,
    policy: policyOverride,
    layers = [],
    versions,
    state,
  } = options;
  // read as own members: a prototype names no profile, no day and no clock
  const profile = securityOwnMember(options, 'profile');
  const asOf = securityOwnMember(options, 'asOf') as string | undefined;
  const now = securityOwnMember(options, 'now') as Date | undefined;
  const quiet = securityOwnMember(options, 'quiet') === true;
  // read once: what is checked is what is loaded
  const layersCopy = copyOfSecurityLayers(layers);
  const deployment = (state.getDeploymentType() ||
    'cloud') as SecurityDeployment;
  const requestedRealm =
    realm || Constants.DEPLOYMENT_TYPE_REALM_MAP[deployment] || '/';
  const targetRealm = canonicalSecurityRealm(requestedRealm);
  const runtimeVersions = resolveSecurityVersions(versions);
  const today = now ?? new Date();
  const { day: evaluatedOn, preview } = securityEvaluationDay(asOf, today);
  const { profileData, policy } = securityCallPolicy({
    override: policyOverride,
    profile,
    layers: layersCopy,
    versions: runtimeVersions,
    quiet,
  });
  const loaded = loadSecurityCatalogue({
    layers: layersCopy,
    policy,
    versions: runtimeVersions,
    profile: profileData,
    asOf,
    now: today,
  });
  return {
    deployment,
    targetRealm,
    runtimeVersions,
    policy,
    loaded,
    evaluatedOn,
    preview,
    readAt: securityReadTime(evaluatedOn, today),
  };
}
