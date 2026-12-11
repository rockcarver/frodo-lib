import {
  applySecurityWrites,
  interpretSecurityScript,
  resolveSecurityParameters,
  runSecurityChecks,
  securityAssertionsHold,
  securityFindingIdMatches,
  type SecurityFindingCapture,
} from './Evaluate';
import type {
  SecurityCheck,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityResolvedWrite,
  SecuritySourceReader,
  SecurityWritePlan,
} from './SecurityTypes';

type DataObject = Record<string, unknown>;

export interface ResolveSecurityWritePlansOptions {
  /** The findings to plan. Only the id, the check, the realm and the fingerprint of each are used. */
  findings: SecurityFinding[];
  /** The catalogue the checks of the findings come from. */
  loaded: SecurityLoadedCatalogue;
  policy: DataObject;
  deployment: SecurityDeployment;
  /** The canonical realm of the findings. */
  realm: string;
  readSource: SecuritySourceReader;
  params?: Record<string, Record<string, unknown>>;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Why the catalogue has no loaded check of this id. */
function notLoadedReason(id: string, loaded: SecurityLoadedCatalogue): string {
  const entry = loaded.notLoaded.find(
    (item) => item.id === id && item.scope === 'check'
  );
  if (entry) return `The check ${id} is not loaded: ${entry.reason}`;
  const disabled = loaded.disabled.find((item) => item.id === id);
  if (disabled)
    return `The check ${id} is switched off by the layer ${disabled.layer}`;
  return `The check ${id} is not known`;
}

/**
 * Apply raw writes to a copy of the live data and ask the check again, on that
 * copy only: for a check that looks at each element of a list, the list of the
 * one element, so that the answer is about this element and not about the first
 * element that has the same cut id. The writes themselves are copied first, so
 * that the simulation cannot change them.
 */
async function simulateOnLiveData({
  check,
  data,
  writes,
  policy,
  deployment,
  realm,
  params,
}: {
  check: SecurityCheck;
  data: unknown;
  writes: SecurityResolvedWrite[];
  policy: DataObject;
  deployment: SecurityDeployment;
  realm: string;
  params: Record<string, Record<string, unknown>>;
}): Promise<NonNullable<SecurityWritePlan['simulation']>> {
  const copy = structuredClone(data);
  applySecurityWrites(copy, structuredClone(writes));
  const after = await runSecurityChecks({
    checks: [check],
    policy,
    deployment,
    realm,
    params,
    readSource: () => (check.evaluate.type === 'each' ? [copy] : copy),
  });
  const remaining = after.findings.length;
  const assertsOk = securityAssertionsHold(writes, copy, policy);
  return {
    // A copy that could not be evaluated is not a copy without the finding.
    clears:
      after.evaluatedChecks.includes(check.id) && remaining === 0 && assertsOk,
    remaining,
    assertsOk,
  };
}

/**
 * Plan the mitigation of findings on the data that is there now. Each source of
 * the findings' checks is read once, and only the checks of the findings are
 * run, so a request for a finding of one source reads nothing else. Nothing is
 * written anywhere.
 *
 * The finding that a caller passes in is trusted for its id, its check, its
 * realm and its fingerprint, and for nothing else: the mitigation, the subject
 * and the evidence of what the caller holds are never read.
 *
 * @param options - The findings, the catalogue, the policy, the deployment, the realm and the source reader.
 * @returns One plan for each finding, in the order of the findings.
 */
export async function resolveSecurityWritePlans({
  findings,
  loaded,
  policy,
  deployment,
  realm,
  readSource,
  params = {},
}: ResolveSecurityWritePlansOptions): Promise<SecurityWritePlan[]> {
  const plans: SecurityWritePlan[] = [];
  const pending: { index: number; id: string; check: SecurityCheck }[] = [];
  const refuse = (
    index: number,
    id: string,
    reason: string,
    check?: SecurityCheck
  ): void => {
    plans[index] = {
      findingId: id,
      status: 'refused',
      ...(check ? { source: check.read } : {}),
      writes: [],
      reason,
    };
  };
  for (const [index, finding] of findings.entries()) {
    const check = loaded.checks.find((item) => item.id === finding.check);
    if (!check) {
      refuse(index, finding.id, notLoadedReason(finding.check, loaded));
      continue;
    }
    try {
      resolveSecurityParameters(check, params, policy);
    } catch (error) {
      refuse(index, finding.id, errorText(error), check);
      continue;
    }
    pending.push({ index, id: finding.id, check });
  }
  if (!pending.length) return plans;

  // Only the checks of the findings run, so only their sources are read.
  const requested = [...new Set(pending.map((item) => item.check))];
  const captured: SecurityFindingCapture[] = [];
  const result = await runSecurityChecks({
    checks: requested,
    policy,
    deployment,
    realm,
    readSource,
    params,
    onFinding: (capture) => {
      // Only the findings that were asked for keep their live data.
      if (
        pending.some((item) =>
          securityFindingIdMatches(
            item.id,
            capture.check.family,
            capture.digest
          )
        )
      )
        captured.push(capture);
    },
  });

  for (const { index, id, check } of pending) {
    const failure = result.unreadable.find(
      (item) =>
        item.source === check.read && (!item.check || item.check === check.id)
    );
    if (failure) {
      plans[index] = {
        findingId: id,
        status: 'unreadable',
        source: check.read,
        writes: [],
        reason: failure.error,
      };
      continue;
    }
    const notApplicable = result.notApplicable.find(
      (item) => item.check === check.id
    );
    if (notApplicable) {
      refuse(index, id, notApplicable.reason, check);
      continue;
    }
    if (!result.evaluatedChecks.includes(check.id)) {
      refuse(
        index,
        id,
        `The check ${check.id} does not apply to this deployment`,
        check
      );
      continue;
    }
    const capture = captured.find((item) =>
      securityFindingIdMatches(id, item.check.family, item.digest)
    );
    if (!capture) {
      plans[index] = {
        findingId: id,
        status: 'gone',
        source: check.read,
        writes: [],
        reason: 'The finding is not there any more',
      };
      continue;
    }
    const fresh = capture.finding;
    const known = {
      findingId: id,
      source: check.read,
      subject: { ...fresh.subject },
      fingerprint: fresh.fingerprint,
    };
    if (fresh.fingerprint !== findings[index].fingerprint) {
      plans[index] = {
        ...known,
        status: 'changed',
        writes: [],
        reason: 'What the finding shows is not what it showed before',
      };
      continue;
    }
    const report = structuredClone(fresh.mitigation);
    if (check.mitigation.strategy === 'manual') {
      plans[index] = { ...known, status: 'manual', writes: [], report };
      continue;
    }
    let writes: SecurityResolvedWrite[];
    try {
      writes = interpretSecurityScript(
        check.mitigation.script ?? [],
        capture.data,
        { policy, param: structuredClone(capture.params) },
        true
      );
    } catch (error) {
      plans[index] = {
        ...known,
        status: 'refused',
        writes: [],
        report,
        reason: errorText(error),
      };
      continue;
    }
    const changing = writes.filter((step) => step.writes);
    if (!changing.length || changing.some((step) => step.to === undefined)) {
      plans[index] = {
        ...known,
        status: 'refused',
        writes: [],
        report,
        reason: changing.length
          ? 'A step has no value to write'
          : 'The mitigation resolves to no write on this data',
      };
      continue;
    }
    const simulation = await simulateOnLiveData({
      check,
      data: capture.data,
      writes,
      policy,
      deployment,
      realm,
      params,
    });
    plans[index] = {
      ...known,
      status: simulation.clears ? 'ready' : 'refused',
      writes: simulation.clears ? writes : [],
      report,
      simulation,
      ...(simulation.clears
        ? {}
        : { reason: 'The writes do not make the finding go away' }),
    };
  }
  return plans;
}
