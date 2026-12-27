import {
  SECURITY_UNREPORTED_WRITABILITY_SENTENCE,
  securityDeploymentIsUnreported,
} from './Environment';
import {
  applySecurityWrites,
  interpretSecurityScript,
  resolveSecurityParameters,
  runSecurityChecks,
  securityAssertionsHold,
  securityFindingIdMatches,
  securityMitigationPlansOf,
  type SecurityFindingCapture,
} from './Evaluate';
import {
  SECURITY_HARD_STOP_BY_WORD,
  SECURITY_NO_MITIGATION_AT_LEVEL,
  securityLevelChoiceOf,
  securityLevelsOf,
  securityMitigationEntryAt,
  securityPlanAtLevel,
  type SecurityLevelChoice,
} from './Levels';
import {
  SECURITY_REFERENCES_UNREADABLE,
  securityReferenceHolders,
  securityReferenceMessages,
  securityReferenceRefusal,
  type SecurityReferenceHolder,
} from './References';
import { securityOwnMember, securityOwnText } from './Safety';
import type {
  SecurityCheck,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityPrecondition,
  SecurityResolvedWrite,
  SecuritySourceReader,
  SecurityWritePlan,
} from './SecurityTypes';
import { securityWritesDigest } from './WriteApproval';

type DataObject = Record<string, unknown>;

/**
 * What `resolveSecurityWritePlans` needs. A helper of this module and of
 * `SecurityOps`: it is not part of the facade.
 *
 * @internal
 */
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
  /** The level to plan, for every finding of the call: a level from 1 to 5, or `hard-stop`. Level 1 when it is left out, and never another. The hard stop is asked for by its word and never by its number: a number that names it is refused. */
  level?: SecurityLevelChoice;
  /**
   * The reader of what names a journey, asked for every plan that would write a
   * journey. It is not the reader of the sources: the facts are asked of the
   * deployment even when the data of the findings comes from elsewhere. Without
   * one, or with one that fails, a journey is not written.
   */
  readReferences?: (journey: string) => Promise<unknown>;
}

/**
 * What a plan was resolved from, for the code that writes: the plan itself, and
 * for a plan that is `ready` the check of the library's catalogue that the live
 * finding belongs to, the live object of the source that the plan was resolved
 * and proven on, and the resolved parameters. The object is the live one: copy
 * it before you change it. The public plan result holds only `plan`.
 *
 * @internal
 */
export interface ResolvedSecurityWritePlan {
  plan: SecurityWritePlan;
  /** The check of the loaded catalogue that the live finding belongs to; present when the plan is `ready`. */
  check?: SecurityCheck;
  /** The data that the plan was resolved from (the whole answer of the source, or the one element of an `each` check); present when the plan is `ready`. */
  data?: unknown;
  /** The resolved parameters of the mitigation; present when the plan is `ready`. */
  params?: Record<string, unknown>;
  /** Everything that names the object of the plan, one text each, which its digest covers; present when the plan is `ready` and the library read it, as it does for a journey. */
  references?: string[];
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

type Simulation = NonNullable<SecurityWritePlan['simulation']>;

const COPY_NOT_EVALUATED =
  'The copy of the live data with the writes applied cannot be evaluated';
const FINDING_REMAINS = 'The writes do not make the finding go away';
const ASSERTION_FAILS =
  'An assertion of the mitigation does not hold on the copy';
const AMBIGUOUS_ID =
  'The id of the finding matches more than one finding of its check now';
const ID_NOT_OF_CHECK = 'The id of the finding does not belong to its check';

/**
 * Apply raw writes to a copy of the live data and ask the check again, on that
 * copy only: for a check that looks at each element of a list, the list of the
 * one element, so that the answer is about this element and not about the first
 * element that has the same cut id. The writes themselves are copied first, so
 * that the simulation cannot change them.
 *
 * Whatever goes wrong on the copy (data that the writes do not fit, a re-run
 * that cannot be evaluated) is an answer of this finding, never an error of the
 * call: the reason says which cause it is, and never names a live value.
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
}): Promise<{ simulation: Simulation; reason?: string }> {
  try {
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
    // A copy that could not be evaluated is not a copy without the finding.
    const evaluated = after.evaluatedChecks.includes(check.id);
    const clears = evaluated && remaining === 0 && assertsOk;
    return {
      simulation: { clears, remaining, assertsOk },
      ...(clears
        ? {}
        : {
            reason: !evaluated
              ? COPY_NOT_EVALUATED
              : remaining > 0
                ? FINDING_REMAINS
                : ASSERTION_FAILS,
          }),
    };
  } catch {
    // The reason is a fixed text: an error from the copy can name a path or a key.
    return {
      simulation: { clears: false, remaining: 0, assertsOk: false },
      reason: COPY_NOT_EVALUATED,
    };
  }
}

/**
 * What names the journey that a plan is for, or `undefined` when it cannot be
 * read in full: the data names no journey, there is no reader, the read fails
 * or its answer is not a list of references. A journey is never written on a
 * read that did not answer, and a failed read is never no references.
 */
async function journeyHoldersOf(
  data: unknown,
  readReferences: ((journey: string) => Promise<unknown>) | undefined
): Promise<SecurityReferenceHolder[] | undefined> {
  const journey = securityOwnText(data, '_id');
  if (journey === undefined || !readReferences) return undefined;
  try {
    return securityReferenceHolders(await readReferences(journey));
  } catch {
    return undefined;
  }
}

/** The confirmations that the library adds to a plan, each as a condition of the plan. */
const confirmations = (messages: string[]): SecurityPrecondition[] =>
  messages.map((message) => ({ kind: 'confirm' as const, message }));

/** The first eight characters of the digest that the tail of a finding id starts with. */
const digestHead = (id: string): string => {
  const cut = id.lastIndexOf('-') + 1;
  return id.slice(cut, cut + 8);
};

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
export async function resolveSecurityWritePlans(
  options: ResolveSecurityWritePlansOptions
): Promise<SecurityWritePlan[]> {
  return (await resolveSecurityWritePlansDetailed(options)).map(
    ({ plan }) => plan
  );
}

/**
 * The same resolution as {@link resolveSecurityWritePlans}, one code path, that
 * also hands back, for each plan that is `ready`, what the plan was resolved
 * from: the check of the loaded catalogue, the live data and the parameters.
 * The code that writes builds its request from them and from nothing that a
 * caller passed in. The plans are the same objects that the public function
 * returns.
 *
 * @internal
 * @param options - The findings, the catalogue, the policy, the deployment, the realm and the source reader.
 * @returns One result for each finding, in the order of the findings.
 * @throws FrodoError if the raw writes of a plan cannot be written out to take their digest.
 */
export async function resolveSecurityWritePlansDetailed({
  findings,
  loaded,
  policy,
  deployment,
  realm,
  readSource,
  params = {},
  level,
  readReferences,
}: ResolveSecurityWritePlansOptions): Promise<ResolvedSecurityWritePlan[]> {
  // what is asked for is checked before anything is read
  const choice = securityLevelChoiceOf(level);
  const plans: SecurityWritePlan[] = [];
  const details = new Map<number, Omit<ResolvedSecurityWritePlan, 'plan'>>();
  const resolved = (): ResolvedSecurityWritePlan[] =>
    plans.map((plan, index) => ({ plan, ...details.get(index) }));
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
    if (!finding.id.startsWith(`SEC-${check.family}-`)) {
      refuse(index, finding.id, ID_NOT_OF_CHECK, check);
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
  if (!pending.length) return resolved();

  // Only the checks of the findings run, so only their sources are read.
  const requested = [...new Set(pending.map((item) => item.check))];
  // Findings are kept by the first eight characters of their digest, and only
  // those that a requested id can match.
  const wanted = new Set(pending.map((item) => digestHead(item.id)));
  const captured = new Map<string, SecurityFindingCapture[]>();
  const result = await runSecurityChecks({
    checks: requested,
    policy,
    deployment,
    realm,
    readSource,
    params,
    onFinding: (capture) => {
      const head = capture.digest.slice(0, 8);
      if (!wanted.has(head)) return;
      const kept = captured.get(head);
      if (kept) kept.push(capture);
      else captured.set(head, [capture]);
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
    // Every live finding that the id can stand for, of any requested check.
    const matching = (captured.get(digestHead(id)) ?? []).filter((item) =>
      securityFindingIdMatches(id, item.check.family, item.digest)
    );
    const own = matching.filter((item) => item.check.id === check.id);
    if (own.length > 1) {
      refuse(index, id, AMBIGUOUS_ID, check);
      continue;
    }
    if (!own.length && matching.length) {
      refuse(index, id, ID_NOT_OF_CHECK, check);
      continue;
    }
    const [capture] = own;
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
    // the plans of the finding at every level it has, and the one that was asked for
    const freshPlans = securityMitigationPlansOf(fresh);
    const chosen = securityPlanAtLevel(freshPlans, choice);
    const levelAsked =
      chosen?.level ?? (typeof choice === 'number' ? choice : undefined);
    const known = {
      findingId: id,
      source: check.read,
      subject: { ...fresh.subject },
      fingerprint: fresh.fingerprint,
      ...(levelAsked === undefined ? {} : { level: levelAsked }),
      levels: securityLevelsOf(freshPlans),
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
    // the hard stop is asked for by its word, never by its number: a number that names it is refused
    const named =
      typeof choice === 'number'
        ? securityMitigationEntryAt(check, choice)
        : undefined;
    if (named && securityOwnMember(named, 'hardStop') === true) {
      plans[index] = {
        ...known,
        status: 'refused',
        writes: [],
        reason: SECURITY_HARD_STOP_BY_WORD,
      };
      continue;
    }
    // a finding that has no plan at the level that was asked for is never given another
    const mitigation = chosen
      ? securityMitigationEntryAt(check, chosen.level)
      : undefined;
    if (!chosen || !mitigation) {
      plans[index] = {
        ...known,
        status: 'refused',
        writes: [],
        reason: SECURITY_NO_MITIGATION_AT_LEVEL,
      };
      continue;
    }
    const report = structuredClone(chosen);
    if (mitigation.strategy === 'manual') {
      plans[index] = { ...known, status: 'manual', writes: [], report };
      continue;
    }
    let writes: SecurityResolvedWrite[];
    try {
      writes = interpretSecurityScript(
        mitigation.script ?? [],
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
    const simulated = await simulateOnLiveData({
      check,
      data: capture.data,
      writes,
      policy,
      deployment,
      realm,
      params,
    });
    // members that the answer has itself: a member that it lacks is not one that a prototype can give
    const { simulation } = simulated;
    const reason = securityOwnMember(simulated, 'reason') as string | undefined;
    // what the library adds to the confirmations of a plan that would write: what names the journey, and what the deployment cannot say
    let references: string[] | undefined;
    if (simulation.clears) {
      const added: string[] = [];
      let refusal: string | undefined;
      if (check.read === 'journeys') {
        const holders = await journeyHoldersOf(capture.data, readReferences);
        if (!holders) {
          plans[index] = {
            ...known,
            status: 'unreadable',
            writes: [],
            report,
            reason: SECURITY_REFERENCES_UNREADABLE,
          };
          continue;
        }
        added.push(...securityReferenceMessages(holders));
        refusal = securityReferenceRefusal(holders, writes);
        references = holders.map((holder) => holder.key);
      }
      if (securityDeploymentIsUnreported(deployment))
        added.push(SECURITY_UNREPORTED_WRITABILITY_SENTENCE);
      if (added.length)
        report.preconditions = [
          ...(report.preconditions ?? []),
          ...confirmations(added),
        ];
      if (refusal) {
        plans[index] = {
          ...known,
          status: 'refused',
          writes: [],
          report,
          simulation,
          reason: refusal,
        };
        continue;
      }
    }
    // the digest is worked out first: for writes that cannot be written out it throws a FrodoError
    const writesDigest = simulation.clears
      ? securityWritesDigest(
          writes,
          report.preconditions,
          chosen.level,
          references
        )
      : undefined;
    if (simulation.clears)
      details.set(index, {
        check: capture.check,
        data: capture.data,
        params: capture.params,
        ...(references ? { references } : {}),
      });
    plans[index] = {
      ...known,
      status: simulation.clears ? 'ready' : 'refused',
      writes: simulation.clears ? writes : [],
      report,
      simulation,
      ...(reason ? { reason } : {}),
      ...(writesDigest ? { writesDigest } : {}),
    };
  }
  return resolved();
}
