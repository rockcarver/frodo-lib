import {
  getEnforcedContentSecurityPolicy as _getEnforcedContentSecurityPolicy,
  getReportOnlyContentSecurityPolicy as _getReportOnlyContentSecurityPolicy,
  setEnforcedContentSecurityPolicy as _setEnforcedContentSecurityPolicy,
  setReportOnlyContentSecurityPolicy as _setReportOnlyContentSecurityPolicy,
  ContentSecurityPolicy,
} from '../../api/cloud/EnvContentSecurityPolicyApi';
import { State } from '../../shared/State';
import {
  buildFileSet,
  type FileSetReader,
  type VirtualFile,
  type VirtualFileSet,
} from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from '../internal/EsvPlaceholderPrecondition';
import {
  fileOfObject,
  mergeSingleton,
  ownedFoldersOf,
  runPerObject,
  withoutRequest,
} from '../internal/FileSetEngine';
import { SecretRefusal } from '../internal/SecretRuleStep';
import {
  type ConfigTypeDescriptor,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '../OpsTypes';

export type EnvContentSecurityPolicy = {
  /**
   * Read enforced content security policy
   * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object
   */
  readEnforcedContentSecurityPolicy(): Promise<ContentSecurityPolicy>;
  /**
   * Update enforced content security policy
   * @param {ContentSecurityPolicy} policy ContentSecurityPolicy object
   * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
   */
  updateEnforcedContentSecurityPolicy(
    policy: ContentSecurityPolicy
  ): Promise<ContentSecurityPolicy>;
  /**
   * Read report-only content security policy
   * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object
   */
  readReportOnlyContentSecurityPolicy(): Promise<ContentSecurityPolicy>;
  /**
   * Update report-only content security policy
   * @param {ContentSecurityPolicy} policy ContentSecurityPolicy object
   * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
   */
  updateReportOnlyContentSecurityPolicy(
    policy: ContentSecurityPolicy
  ): Promise<ContentSecurityPolicy>;
  /**
   * Pull the content security policies of the environment, the enforced policy and the report-only policy, as a file set. The file set holds one file, `csp/csp.json`, which holds both policies under their names (`enforced` and `report-only`), and owns the folder `csp`. The pull reads the policies with `readEnforcedContentSecurityPolicy` and `readReportOnlyContentSecurityPolicy`, one request each, the enforced policy first, as the tenant has them, and splits them. The file is the JSON of the two policies with the keys in order and every `${` escaped, so that a push reads it as text. The overrides, if there are any, are merged into the two policies after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill: an object is merged key by key, the lists of the two are merged by position and never shortened, and any other value replaces what the policy has. The objects hold no `_id`, so the file holds none. Nothing is written: the caller writes the file set where it wants it.
   * @param {Record<string, unknown>} overrides Optional. The values to merge into the file, under the names `enforced` and `report-only`; it has to be a JSON object
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type: it has one file
   * @throws {FrodoError} if a policy cannot be read, or the overrides are not a JSON object
   */
  pullCspConfig(overrides?: Record<string, unknown>): Promise<PullResult>;
  /**
   * Push the content security policies of the environment from a file set: read the file `csp/csp.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write the enforced policy and then the report-only policy, with `updateEnforcedContentSecurityPolicy` and `updateReportOnlyContentSecurityPolicy`, one request (a PUT) each. The file holds no id, so none is compared: it is taken when it holds a JSON object, and a file that holds anything else (a list, a text, `null`, text that is not JSON) is refused and nothing is sent. A policy that the file does not hold, or that is not a JSON object, fails on its own and the other policy is still written. A `${NAME}` that the file holds escaped is sent as the text `${NAME}`. The name of the file is never read, and no other file of the reader is read or listed. The push changes what the browsers may load on the pages of the tenant. Whatever fails (a file that is not there or does not hold a JSON object, text that is not JSON, a placeholder that has no value, a policy that the file lacks, a refusal of the tenant) is the error of an outcome, and the push does not throw for it.
   * @param {FileSetReader} reader the reader of the file set
   * @param {'enforced' | 'report-only'} policy Optional. The name of the one policy to write; both are written when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each policy that was written, in the order they were written, each with the name of the policy (`enforced` or `report-only`) and the error, if there was one; one outcome with the path of the file and the error when the file could not be used
   * @throws {FrodoError} if the name of the policy is neither `enforced` nor `report-only`: nothing is read or sent then
   */
  pushCspConfig(
    reader: FileSetReader,
    policy?: 'enforced' | 'report-only'
  ): Promise<PushOutcome[]>;
};

export default (state: State): EnvContentSecurityPolicy => {
  return {
    async readEnforcedContentSecurityPolicy(): Promise<ContentSecurityPolicy> {
      return readEnforcedContentSecurityPolicy({ state });
    },
    async updateEnforcedContentSecurityPolicy(
      policy: ContentSecurityPolicy
    ): Promise<ContentSecurityPolicy> {
      return updateEnforcedContentSecurityPolicy({ policy, state });
    },
    async readReportOnlyContentSecurityPolicy(): Promise<ContentSecurityPolicy> {
      return readReportOnlyContentSecurityPolicy({ state });
    },
    async updateReportOnlyContentSecurityPolicy(
      policy: ContentSecurityPolicy
    ): Promise<ContentSecurityPolicy> {
      return updateReportOnlyContentSecurityPolicy({ policy, state });
    },
    async pullCspConfig(
      overrides?: Record<string, unknown>
    ): Promise<PullResult> {
      return pullCspConfig({ overrides, state });
    },
    async pushCspConfig(
      reader: FileSetReader,
      policy?: 'enforced' | 'report-only'
    ): Promise<PushOutcome[]> {
      return pushCspConfig({ reader, policy, state });
    },
  };
};

/**
 * Read enforced content security policy
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object
 */
export async function readEnforcedContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await _getEnforcedContentSecurityPolicy({ state });
    return policy;
  } catch (error) {
    throw new FrodoError(
      `Error reading enforced content security policy`,
      error
    );
  }
}

/**
 * Update enforced content security policy
 * @param {Object} params Parameters object.
 * @param {ContentSecurityPolicy} params.policy ContentSecurityPolicy object
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function updateEnforcedContentSecurityPolicy({
  policy,
  state,
}: {
  policy: ContentSecurityPolicy;
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const result = await _setEnforcedContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating enforced content security policy`,
      error
    );
  }
}

/**
 * Enable enforced content security policy
 * @param {Object} params Parameters object.
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function enableEnforcedContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await readEnforcedContentSecurityPolicy({ state });
    policy.active = true;
    const result = await _setEnforcedContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error enabling enforced content security policy`,
      error
    );
  }
}

/**
 * Enable enforced content security policy
 * @param {Object} params Parameters object.
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function disableEnforcedContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await readEnforcedContentSecurityPolicy({ state });
    policy.active = false;
    const result = await _setEnforcedContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error disabling enforced content security policy`,
      error
    );
  }
}

/**
 * Read report-only content security policy
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object
 */
export async function readReportOnlyContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await _getReportOnlyContentSecurityPolicy({ state });
    return policy;
  } catch (error) {
    throw new FrodoError(
      `Error reading report-only content security policy`,
      error
    );
  }
}

/**
 * Update report-only content security policy
 * @param {Object} params Parameters object.
 * @param {ContentSecurityPolicy} params.policy ContentSecurityPolicy object
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function updateReportOnlyContentSecurityPolicy({
  policy,
  state,
}: {
  policy: ContentSecurityPolicy;
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const result = await _setReportOnlyContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating report-only content security policy`,
      error
    );
  }
}

/**
 * Enable report-only content security policy
 * @param {Object} params Parameters object.
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function enableReportOnlyContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await readReportOnlyContentSecurityPolicy({ state });
    policy.active = true;
    const result = await _setReportOnlyContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error enabling report-only content security policy`,
      error
    );
  }
}

/**
 * Enable report-ony content security policy
 * @param {Object} params Parameters object.
 * @param {State} params.state State object.
 * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a ContentSecurityPolicy object.
 */
export async function disableReportOnlyContentSecurityPolicy({
  state,
}: {
  state: State;
}): Promise<ContentSecurityPolicy> {
  try {
    const policy = await readReportOnlyContentSecurityPolicy({ state });
    policy.active = false;
    const result = await _setReportOnlyContentSecurityPolicy({ policy, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error disabling report-only content security policy`,
      error
    );
  }
}

// ── The content security policies as a file set ─────────────────────────────────────────────────────────────────────
//
// One file, `csp/csp.json`, holds the two policies of the environment under their names, `enforced` and `report-only`. The
// type has no id: the file holds none, and the two policies are two objects of one run, written one after the other (the
// enforced policy first, as the command line wrote them), each with an outcome of its own. A pull takes overrides, which are
// merged in after the escaping, so that a placeholder in an override stays a placeholder. The API of the environment checks
// its own scope, `fr:idc:content-security-policy:*`, which is not the one of the IDM.

/** What the one object of the type is called when a merge needs a name: it holds no id of its own. */
const CSP_ID = 'csp';

/** The path of the file of the content security policies in a file set. */
const CSP_PATH = 'csp/csp.json';

/** The names of the two policies, in the order that a pull reads them and a push writes them. */
const CSP_POLICIES = ['enforced', 'report-only'] as const;

/** The overrides of a pull, as a JSON object that holds the values to merge in: anything else is refused. */
function assertOverrides(overrides: unknown): void {
  if (
    overrides !== undefined &&
    (typeof overrides !== 'object' ||
      overrides === null ||
      Array.isArray(overrides))
  ) {
    throw new FrodoError(
      'The overrides of the content security policies must be a JSON object.'
    );
  }
}

/**
 * Split the content security policies into a file set: one file, `csp/csp.json`, and the folder `csp` owned by the set. The
 * file keeps `_rev` and leaves out the modified properties, as the file that the command line wrote did; the overrides are merged
 * in after the escaping of `${`, so that a placeholder in an override stays a placeholder. Pure: it reads no tenant and no
 * file.
 * @param {{ enforced: ContentSecurityPolicy; 'report-only': ContentSecurityPolicy }} policies the two policies, as the tenant has them; they are not changed
 * @param {Record<string, unknown>} overrides Optional. The values to merge into the file, under the names of the policies; they are not changed
 * @returns {VirtualFileSet} the file set
 * @throws {FrodoError} if the overrides are not a JSON object
 */
export function splitCspConfig(
  policies: {
    enforced: ContentSecurityPolicy;
    'report-only': ContentSecurityPolicy;
  },
  overrides?: Record<string, unknown>
): VirtualFileSet {
  return buildFileSet({
    files: [cspFileOf(policies, overrides, () => undefined)],
    ownedFolders: ownedFoldersOf(CSP_PATH),
  });
}

/**
 * The file of the content security policies.
 * @param {{ enforced: ContentSecurityPolicy; 'report-only': ContentSecurityPolicy }} policies the two policies
 * @param {Record<string, unknown>} overrides Optional. The values to merge into the file
 * @param {(notice: string) => void} tell told what the rule for secrets replaced
 * @returns {VirtualFile} the file
 * @throws {FrodoError} if the overrides are not a JSON object
 * @throws {SecretRefusal} if the rule for secrets keeps the policies out of a file set
 */
function cspFileOf(
  policies: {
    enforced: ContentSecurityPolicy;
    'report-only': ContentSecurityPolicy;
  },
  overrides: Record<string, unknown> | undefined,
  tell: (notice: string) => void
): VirtualFile {
  assertOverrides(overrides);
  return fileOfObject({
    path: CSP_PATH,
    object: {
      enforced: policies.enforced,
      'report-only': policies['report-only'],
    },
    overrides,
    keepRev: true,
    keepModifiedProperties: false,
    type: cspConfigType,
    name: '',
    tell,
  });
}

/**
 * Merge a file set back into the content security policies: the object that the file `csp/csp.json` holds. Pure but for what the
 * reader reads: only that file is asked for. The file holds no id, so none is compared: it is taken as it is when it holds a
 * JSON object, and what the object holds under the two names is for the push to check, one policy at a time.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, unknown>>} the object of the file, with the placeholders filled
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file does not hold a JSON object
 */
export async function mergeCspConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<Record<string, unknown>> {
  return (await mergeSingleton({
    reader,
    path: CSP_PATH,
    id: CSP_ID,
    idKey: null,
    state,
  })) as Record<string, unknown>;
}

/**
 * Pull the content security policies: read the enforced policy and then the report-only policy, one request each, as the tenant
 * has them, and split them. A policy that cannot be read ends the pull: a file set with one policy of two would be written
 * over a file that holds both. The findings are empty: the type has one file.
 * @param {Record<string, unknown>} overrides Optional. The values to merge into the file, under the names of the policies
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if a policy cannot be read, or the overrides are not a JSON object (nothing is requested then)
 */
export async function pullCspConfig({
  overrides,
  state,
}: {
  overrides?: Record<string, unknown>;
  state: State;
}): Promise<PullResult> {
  assertOverrides(overrides);
  const enforced = await readEnforcedContentSecurityPolicy({ state });
  const reportOnly = await readReportOnlyContentSecurityPolicy({ state });
  const findings: PullFinding[] = [];
  try {
    const file = cspFileOf(
      { enforced, 'report-only': reportOnly },
      overrides,
      (message) => findings.push({ kind: 'notice', id: CSP_ID, message })
    );
    return {
      fileSet: buildFileSet({
        files: [file],
        ownedFolders: ownedFoldersOf(CSP_PATH),
      }),
      findings,
    };
  } catch (error) {
    if (!(error instanceof SecretRefusal)) throw error;
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'refused', id: CSP_ID, message: error.message }],
    };
  }
}

/**
 * Push the content security policies: merge the file `csp/csp.json`, then write the enforced policy and the report-only policy,
 * in that order, one request each. Each policy is one object of the run: one that the file does not hold, or that is not a JSON
 * object, is the error of its outcome, and the other is still written. A file that cannot be used is one outcome with its path.
 * The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {'enforced' | 'report-only'} policy Optional. The name of the one policy to write; both are written when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each policy, or one for the file when it could not be used
 * @throws {FrodoError} if the name of the policy is neither `enforced` nor `report-only` (nothing is read or sent then)
 */
export async function pushCspConfig({
  reader,
  policy,
  state,
}: {
  reader: FileSetReader;
  policy?: 'enforced' | 'report-only';
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(state);
  if (policy !== undefined && !CSP_POLICIES.includes(policy)) {
    throw new FrodoError(
      `The policy to push is '${CSP_POLICIES.join("' or '")}', not another name.`
    );
  }
  let policies: { id: string; name?: string; error?: Error }[];
  let file: Record<string, unknown> = {};
  try {
    file = await mergeCspConfig({ reader, state });
    policies = CSP_POLICIES.filter(
      (name) => policy === undefined || policy === name
    ).map((name) => ({ id: name, name }));
  } catch (error) {
    policies = [
      {
        id: CSP_PATH,
        error: error instanceof Error ? error : new Error(String(error)),
      },
    ];
  }
  return runPerObject({
    objects: policies,
    work: async ({ object }) => {
      if (object.error) throw object.error;
      const value = file[object.name as string];
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new FrodoError(
          `The file ${CSP_PATH} holds no policy named ${object.name} that is a JSON object.`
        );
      }
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: value,
          fromFiles: true,
          state,
        });
        return await (object.name === 'enforced'
          ? updateEnforcedContentSecurityPolicy({
              policy: value as ContentSecurityPolicy,
              state,
            })
          : updateReportOnlyContentSecurityPolicy({
              policy: value as ContentSecurityPolicy,
              state,
            }));
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which is the policy: the outcome
        // keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
  });
}

/**
 * The content security policies in the registry of the configuration types. The type is Cloud only: the environment API that
 * holds the policies is not in ForgeOps or in a classic deployment. The order numbers are the place of the type in the Cloud
 * list of the full pull (the 7th) and in the list of static types that the full static pull and push share (the 8th), in tens.
 */
export const cspConfigType: ConfigTypeDescriptor = {
  key: 'csp',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud'],
  exportOrder: 70,
  importOrder: 80,
  pull: pullCspConfig,
  push: pushCspConfig,
  secrets: 'none',
};
